// =====================================================================
// PBFA – "membership-payment" Edge Function (runs on Supabase's servers)
//
//   create   → saves the application and opens a Razorpay order for ₹1,100
//   verify   → checks Razorpay's signature after the visitor pays
//   webhook  → Razorpay tells us directly, even if the visitor closed the page
//
//   group_link → gives a signed-in owner the WhatsApp group link (admin panel)
//
// The amount is fixed here, never taken from the visitor's browser.
//
// Deploy: Edge Functions → Deploy a new function → Via Editor →
//         name it  membership-payment  → paste this file → Deploy.
//         Then turn OFF "Verify JWT" for this function: visitors and Razorpay
//         are not logged in. The checks below protect it instead.
// Secrets: SITE_URL, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET,
//          WHATSAPP_GROUP_LINK (https://chat.whatsapp.com/...)
// =====================================================================
import { createClient } from "jsr:@supabase/supabase-js@2";

const FEE_PAISE = 110000; // ₹1,100
const env = (k) => (Deno.env.get(k) || "").trim();
const KEY_ID = env("RAZORPAY_KEY_ID");
const KEY_SECRET = env("RAZORPAY_KEY_SECRET");
const WEBHOOK_SECRET = env("RAZORPAY_WEBHOOK_SECRET");
// The group link is given only after a confirmed payment, never in the website code.
const GROUP_LINK = /^https:\/\/chat\.whatsapp\.com\/[\w?=&-]+$/.test(env("WHATSAPP_GROUP_LINK")) ? env("WHATSAPP_GROUP_LINK") : null;
const MODE = KEY_ID.startsWith("rzp_live_") ? "live" : "test";

const siteOrigin = (() => { try { return new URL(env("SITE_URL")).origin; } catch { return ""; } })();
const allowedOrigins = [siteOrigin, "http://localhost:8080"].filter(Boolean);
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

/* ---------- helpers ---------- */
async function hmacHex(secret, text) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(text));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function sameText(a, b) { // constant-time comparison
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function razorpay(path, body) {
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Basic ${btoa(`${KEY_ID}:${KEY_SECRET}`)}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Razorpay ${path.split("/")[1]} ${res.status}: ${data?.error?.description || "error"}`);
  return data;
}
const must = ({ data, error }) => { if (error) throw new Error(`Database: ${error.message}`); return data; };
const text = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);

/* Record what Razorpay says about a payment. Safe to run many times. */
async function recordPayment(paymentId) {
  let p = await razorpay(`/payments/${paymentId}`);
  if (!p.order_id) return "ignored";
  const row = must(await db.from("members").select("id,amount_paise,payment_status").eq("razorpay_order_id", p.order_id).maybeSingle());
  if (!row || p.currency !== "INR" || p.amount < row.amount_paise) return "ignored"; // not one of our applications

  if (p.status === "authorized") { // collect it, whatever the dashboard's capture setting is
    try { p = await razorpay(`/payments/${paymentId}/capture`, { amount: p.amount, currency: "INR" }); }
    catch { p = await razorpay(`/payments/${paymentId}`); }
  }
  if (p.status === "captured") {
    must(await db.from("members").update({ payment_status: "paid", razorpay_payment_id: p.id, paid_at: new Date((p.created_at || Date.now() / 1000) * 1000).toISOString() })
      .eq("id", row.id).in("payment_status", ["created", "failed"]));
  } else if (p.status === "refunded") {
    must(await db.from("members").update({ payment_status: "refunded", razorpay_payment_id: p.id }).eq("id", row.id));
  } else if (p.status === "failed") {
    must(await db.from("members").update({ payment_status: "failed" }).eq("id", row.id).eq("payment_status", "created"));
  }
  return p.status;
}

/* ---------- actions ---------- */
async function create(b) {
  if (b["bot-field"]) return [400, { error: "invalid" }];
  const mobile = String(b.mobile ?? "").replace(/\D/g, "").replace(/^(0|91)(?=\d{10}$)/, "");
  const a = {
    name: text(b.name, 120), mobile, email: text(b.email, 200) || null, district: text(b.district, 80),
    taluka_village: text(b.taluka_village, 160) || null, message: text(b.message, 1000) || null,
    cattle_count: /^\d{1,5}$/.test(String(b.cattle_count ?? "")) ? Number(b.cattle_count) : null,
  };
  if (a.name.length < 2 || a.district.length < 2 || b.consent !== "yes") return [400, { error: "invalid" }];
  if (!/^[6-9]\d{9}$/.test(mobile)) return [400, { error: "mobile" }];
  if (a.email && !/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(a.email)) return [400, { error: "email" }];

  const paid = must(await db.from("members").select("id").eq("mobile", mobile).eq("mode", MODE).eq("payment_status", "paid").limit(1));
  if (paid.length) return [409, { error: "already_paid" }];

  // Slow down repeated submissions
  const since = new Date(Date.now() - 3600_000).toISOString();
  const recent = must(await db.from("members").select("mobile").gte("created_at", since).limit(300));
  if (recent.length >= 300 || recent.filter((r) => r.mobile === mobile).length >= 6) return [429, { error: "too_many" }];

  const row = must(await db.from("members").insert({ ...a, mode: MODE, amount_paise: FEE_PAISE }).select("id").single());
  const order = await razorpay("/orders", { amount: FEE_PAISE, currency: "INR", receipt: row.id, notes: { application_id: row.id, purpose: "PBFA membership" } });
  must(await db.from("members").update({ razorpay_order_id: order.id }).eq("id", row.id));
  return [200, { key_id: KEY_ID, mode: MODE, order_id: order.id, amount: FEE_PAISE, currency: "INR", mobile }];
}

async function verify(b) {
  const order = String(b.razorpay_order_id || ""), payment = String(b.razorpay_payment_id || "");
  if (!/^order_\w{6,40}$/.test(order) || !/^pay_\w{6,40}$/.test(payment)) return [400, { error: "invalid" }];
  if (!sameText(await hmacHex(KEY_SECRET, `${order}|${payment}`), String(b.razorpay_signature || ""))) return [400, { error: "signature" }];
  const status = await recordPayment(payment);
  if (status !== "captured") return [200, { paid: false, status }];
  const row = must(await db.from("members").select("member_no").eq("razorpay_order_id", order).maybeSingle());
  return [200, { paid: true, status, member_no: row?.member_no || null, group_link: GROUP_LINK }];
}

async function groupLink(req) {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return [401, { error: "login" }];
  const asCaller = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: auth } } });
  const { data: isOwner, error } = await asCaller.rpc("is_owner"); // owner + 2-step verification
  return error || isOwner !== true ? [403, { error: "owner" }] : [200, { group_link: GROUP_LINK }];
}

async function webhook(req) {
  const raw = await req.text();
  if (!WEBHOOK_SECRET || !sameText(await hmacHex(WEBHOOK_SECRET, raw), req.headers.get("x-razorpay-signature") || "")) return [401, { error: "signature" }];
  const id = JSON.parse(raw)?.payload?.payment?.entity?.id;
  if (/^pay_\w{6,40}$/.test(id || "")) await recordPayment(id);
  return [200, { ok: true }];
}

/* ---------- entry ---------- */
Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  const headers = {
    "Access-Control-Allow-Origin": allowedOrigins.includes(origin) ? origin : allowedOrigins[0] || "",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json",
    "Vary": "Origin",
  };
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return new Response('{"error":"method"}', { status: 405, headers });

  let result;
  try {
    if (!KEY_ID || !KEY_SECRET) result = [503, { error: "not_configured" }];
    else if (req.headers.has("x-razorpay-signature")) result = await webhook(req);
    else if (origin && !allowedOrigins.includes(origin)) result = [403, { error: "origin" }];
    else {
      const b = await req.json().catch(() => ({}));
      result = b.action === "create" ? await create(b) : b.action === "verify" ? await verify(b) : b.action === "group_link" ? await groupLink(req) : [400, { error: "action" }];
    }
  } catch (e) {
    console.error(String(e?.message || e)); // visible only in Supabase → Edge Functions → Logs
    result = [500, { error: "server" }];     // Razorpay retries webhooks that get a 500
  }
  return new Response(JSON.stringify(result[1]), { status: result[0], headers });
});
