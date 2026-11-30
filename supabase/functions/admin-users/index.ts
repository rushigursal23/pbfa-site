// =====================================================================
// PBFA – "admin-users" Edge Function (runs on Supabase's servers)
// Owners use it to invite or remove admins. It is the ONLY code that uses
// the service-role key, which Supabase injects as an environment variable –
// it never appears in the website or in GitHub.
//
// Deploy: Supabase Dashboard → Edge Functions → Deploy a new function →
//         "Via Editor" → name it  admin-users  → paste this file → Deploy.
// Secret: Edge Functions → Secrets → add  SITE_URL = https://your-site.netlify.app
// =====================================================================
import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SITE_URL = (Deno.env.get("SITE_URL") || "").replace(/\/$/, "");

// Only the real website may call this function from a browser.
// Browsers send just the origin (e.g. https://rushigursal23.github.io), never the path.
const siteOrigin = (() => { try { return SITE_URL ? new URL(SITE_URL).origin : ""; } catch { return ""; } })();
const allowedOrigins = [siteOrigin, "http://localhost:8080"].filter(Boolean);

function cors(origin: string | null) {
  const allow = origin && allowedOrigins.includes(origin) ? origin : allowedOrigins[0] || "";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

const EMAIL_RE = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[a-z]{2,}$/i;

Deno.serve(async (req) => {
  const headers = { ...cors(req.headers.get("origin")), "Content-Type": "application/json" };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  // 1. Who is calling? Use THEIR token, so the database's own is_owner() check
  //    (owner + signed in with 2-step verification) decides.
  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return reply(401, { error: "Not signed in" });
  const asCaller = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
  const { data: userData } = await asCaller.auth.getUser();
  const { data: isOwner, error: ownerErr } = await asCaller.rpc("is_owner");
  if (ownerErr || isOwner !== true || !userData?.user) {
    return reply(403, { error: "Only an owner (signed in with 2-step verification) can manage admins." });
  }
  const callerId = userData.user.id;

  let body: { action?: string; email?: string; role?: string; user_id?: string };
  try { body = await req.json(); } catch { return reply(400, { error: "Invalid request" }); }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

  // 2. Invite a new admin
  if (body.action === "invite") {
    const email = String(body.email || "").trim().toLowerCase();
    const role = body.role === "owner" ? "owner" : "editor";
    if (!EMAIL_RE.test(email)) return reply(400, { error: "Please enter a valid e-mail address." });

    const { data: invited, error } = await admin.auth.admin.inviteUserByEmail(email, {
      redirectTo: `${SITE_URL}/admin/`,
    });
    if (error || !invited?.user) {
      return reply(400, { error: error?.message?.includes("already") ? "This e-mail already has an account." : "Could not send the invitation." });
    }
    const { error: insErr } = await admin.from("admins").insert({ user_id: invited.user.id, email, role });
    if (insErr) {
      await admin.auth.admin.deleteUser(invited.user.id); // undo half-finished invite
      return reply(400, { error: "Could not add the admin." });
    }
    return reply(200, { ok: true });
  }

  // 3. Remove an admin (deletes their login too)
  if (body.action === "remove") {
    const id = String(body.user_id || "");
    if (!/^[0-9a-f-]{36}$/.test(id)) return reply(400, { error: "Invalid admin." });
    if (id === callerId) return reply(400, { error: "You cannot remove yourself." });
    const { error: delErr } = await admin.from("admins").delete().eq("user_id", id);
    if (delErr) return reply(400, { error: delErr.message.includes("owner") ? "There must always be at least one owner." : "Could not remove the admin." });
    await admin.auth.admin.deleteUser(id);
    return reply(200, { ok: true });
  }

  return reply(400, { error: "Unknown action" });
});
