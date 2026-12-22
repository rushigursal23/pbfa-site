// =====================================================================
// PBFA – "membership-payment" Edge Function (runs on Supabase's servers)
//
//   create   → saves the application and opens a Razorpay order for ₹1,100
//   verify   → checks Razorpay's signature after the visitor pays
//   webhook  → Razorpay tells us directly, even if the visitor closed the page
//
//   group_link → gives a signed-in owner the WhatsApp group link (admin panel)
//   create_pass → saves an Expo 2026 visitor registration and opens a ₹50 order
//   (verify and the webhook handle both memberships and passes)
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

/* Which of our tables an order belongs to: a membership or an Expo pass. */
const TABLES = ["members", "expo_passes"];
async function findOrder(orderId) {
  for (const table of TABLES) {
    const row = must(await db.from(table).select("id,amount_paise,payment_status").eq("razorpay_order_id", orderId).maybeSingle());
    if (row) return { table, row };
  }
  return null;
}

/* Record what Razorpay says about a payment. Safe to run many times. */
async function recordPayment(paymentId) {
  let p = await razorpay(`/payments/${paymentId}`);
  if (!p.order_id) return "ignored";
  const found = await findOrder(p.order_id);
  if (!found || p.currency !== "INR" || p.amount < found.row.amount_paise) return "ignored"; // not one of ours
  const { table, row } = found;
  const extra = table === "expo_passes" ? { payment_method: text(p.method, 30) || null } : {};

  if (p.status === "authorized") { // collect it, whatever the dashboard's capture setting is
    try { p = await razorpay(`/payments/${paymentId}/capture`, { amount: p.amount, currency: "INR" }); }
    catch { p = await razorpay(`/payments/${paymentId}`); }
  }
  if (p.status === "captured") {
    must(await db.from(table).update({ payment_status: "paid", razorpay_payment_id: p.id, paid_at: new Date((p.created_at || Date.now() / 1000) * 1000).toISOString(), ...extra })
      .eq("id", row.id).in("payment_status", ["created", "failed"]));
  } else if (p.status === "refunded") {
    must(await db.from(table).update({ payment_status: "refunded", razorpay_payment_id: p.id }).eq("id", row.id));
  } else if (p.status === "failed") {
    must(await db.from(table).update({ payment_status: "failed" }).eq("id", row.id).eq("payment_status", "created"));
  }
  return p.status;
}

/* ---------- Expo 2026 visitor pass ---------- */
const PASS_PAISE = 5000; // ₹50 (from 22 Dec 2026; earlier passes were ₹30)
const PASS_SALES_END = Date.parse("2026-12-28T23:59:59+05:30"); // last day of the Expo

async function createPass(b) {
  if (b["bot-field"]) return [400, { error: "invalid" }];
  if (Date.now() > PASS_SALES_END) return [410, { error: "closed" }];
  const mobile = String(b.mobile ?? "").replace(/\D/g, "").replace(/^(0|91)(?=\d{10}$)/, "");
  const a = { name: text(b.name, 120), mobile, address: text(b.address, 300) };
  if (a.name.length < 2 || a.address.length < 5 || b.consent !== "yes") return [400, { error: "invalid" }];
  if (!/^[6-9]\d{9}$/.test(mobile)) return [400, { error: "mobile" }];

  // Several passes on one number are allowed (families); slow down repeats
  const since = new Date(Date.now() - 3600_000).toISOString();
  const recent = must(await db.from("expo_passes").select("mobile").gte("created_at", since).limit(1000));
  if (recent.length >= 1000 || recent.filter((r) => r.mobile === mobile).length >= 15) return [429, { error: "too_many" }];

  const row = must(await db.from("expo_passes").insert({ ...a, mode: MODE, amount_paise: PASS_PAISE }).select("id").single());
  const order = await razorpay("/orders", { amount: PASS_PAISE, currency: "INR", receipt: row.id, notes: { pass_id: row.id, purpose: "PBFA Expo 2026 visitor pass" } });
  must(await db.from("expo_passes").update({ razorpay_order_id: order.id }).eq("id", row.id));
  return [200, { key_id: KEY_ID, mode: MODE, order_id: order.id, amount: PASS_PAISE, currency: "INR", mobile }];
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
  const found = await findOrder(order);
  if (found?.table === "expo_passes") { // everything the pass PDF shows
    const pass = must(await db.from("expo_passes")
      .select("id,pass_no,name,mobile,address,amount_paise,paid_at,payment_method,razorpay_payment_id,razorpay_order_id,status,mode")
      .eq("razorpay_order_id", order).maybeSingle());
    return [200, { paid: true, status, pass }];
  }
  const row = must(await db.from("members").select("member_no").eq("razorpay_order_id", order).maybeSingle());
  return [200, { paid: true, status, member_no: row?.member_no || null, group_link: GROUP_LINK }];
}

/* ---------- Contact form (saved for owners to read in the admin panel) ---------- */
const TOPICS = ["General", "Membership", "Expo 2026", "Seminar"];
async function contact(b) {
  if (b["bot-field"]) return [200, { ok: true }]; // quietly ignore bots
  const mobile = String(b.mobile ?? "").replace(/\D/g, "").replace(/^(0|91)(?=\d{10}$)/, "");
  const m = {
    name: text(b.name, 120), mobile, email: text(b.email, 200) || null,
    topic: TOPICS.includes(b.topic) ? b.topic : "General", message: String(b.message ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, " ").trim().slice(0, 3000),
  };
  if (m.name.length < 2 || m.message.length < 2) return [400, { error: "invalid" }];
  if (!/^[6-9]\d{9}$/.test(mobile)) return [400, { error: "mobile" }];
  if (m.email && !/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(m.email)) return [400, { error: "email" }];
  const since = new Date(Date.now() - 3600_000).toISOString();
  const recent = must(await db.from("contact_messages").select("mobile").gte("created_at", since).limit(500));
  if (recent.length >= 500 || recent.filter((r) => r.mobile === mobile).length >= 5) return [429, { error: "too_many" }];
  must(await db.from("contact_messages").insert(m));
  return [200, { ok: true }];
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
      result = b.action === "create" ? await create(b) : b.action === "create_pass" ? await createPass(b) : b.action === "contact" ? await contact(b) : b.action === "verify" ? await verify(b) : b.action === "group_link" ? await groupLink(req) : [400, { error: "action" }];
    }
  } catch (e) {
    console.error(String(e?.message || e)); // visible only in Supabase → Edge Functions → Logs
    result = [500, { error: "server" }];     // Razorpay retries webhooks that get a 500
  }
  return new Response(JSON.stringify(result[1]), { status: result[0], headers });
});
