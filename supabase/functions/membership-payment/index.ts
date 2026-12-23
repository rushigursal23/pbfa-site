// =====================================================================
// PBFA – "membership-payment" Edge Function (runs on Supabase's servers)
//
//   create   → saves the application and opens a Razorpay order for ₹1,100
//   verify   → checks Razorpay's signature after the visitor pays
//   webhook  → Razorpay tells us directly, even if the visitor closed the page
//   resume   → a visitor who left the page midway gets their pass / membership back
//   recheck  → (owner) asks Razorpay about registrations that still say "Not paid"
//   pass_link → (owner) a private link that opens one visitor's pass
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

/* Registrations in the last hour: a limit for one mobile number, and a high one for everybody together. */
async function tooMany(table, mobile, perMobile, total) {
  const since = new Date(Date.now() - 3600_000).toISOString();
  const mine = must(await db.from(table).select("id").eq("mobile", mobile).gte("created_at", since).limit(perMobile));
  if (mine.length >= perMobile) return true;
  const { count, error } = await db.from(table).select("id", { count: "exact", head: true }).gte("created_at", since);
  if (error) throw new Error(`Database: ${error.message}`);
  return count >= total;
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

/* Ask Razorpay whether an order was paid, for when nobody told us. */
async function settleOrder(orderId) {
  const items = (await razorpay(`/orders/${orderId}/payments`)).items || [];
  const p = ["captured", "authorized", "refunded"].map((s) => items.find((x) => x.status === s)).find(Boolean);
  return p ? await recordPayment(p.id) : "none";
}

/* A private code for one order. Only the visitor's own browser (or an owner) gets it. */
const resumeToken = async (orderId) => (await hmacHex(KEY_SECRET, `resume|${orderId}`)).slice(0, 40);

/* What a visitor receives once their order is paid. */
async function paidResult(table, orderId) {
  if (table === "expo_passes") { // everything the pass PDF shows
    const pass = must(await db.from("expo_passes")
      .select("id,pass_no,name,mobile,address,amount_paise,paid_at,payment_method,razorpay_payment_id,razorpay_order_id,status,mode")
      .eq("razorpay_order_id", orderId).maybeSingle());
    return [200, { paid: true, status: "captured", pass }];
  }
  const row = must(await db.from("members").select("id,member_no,name,mobile,paid_at,razorpay_payment_id,payment_status,status,mode").eq("razorpay_order_id", orderId).maybeSingle());
  // Members enter the Expo free: their own record is the pass (it is never added to expo_passes)
  const member_pass = row?.member_no && row.status === "approved" && row.payment_status === "paid"
    ? { member: true, id: row.id, pass_no: row.member_no, name: row.name, mobile: row.mobile, paid_at: row.paid_at, status: "valid", mode: row.mode } : null;
  return [200, { paid: true, status: "captured", member_no: row?.member_no || null, payment_id: row?.razorpay_payment_id || null, group_link: GROUP_LINK, member_pass }];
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
  if (await tooMany("expo_passes", mobile, 15, 30000)) return [429, { error: "too_many" }];

  const row = must(await db.from("expo_passes").insert({ ...a, mode: MODE, amount_paise: PASS_PAISE }).select("id").single());
  const order = await razorpay("/orders", { amount: PASS_PAISE, currency: "INR", receipt: row.id, notes: { pass_id: row.id, purpose: "PBFA Expo 2026 visitor pass" } });
  must(await db.from("expo_passes").update({ razorpay_order_id: order.id }).eq("id", row.id));
  return [200, { key_id: KEY_ID, mode: MODE, order_id: order.id, resume: await resumeToken(order.id), amount: PASS_PAISE, currency: "INR", mobile }];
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
  // Paid earlier but closed the page? Find that payment instead of taking the fee twice.
  const open = must(await db.from("members").select("razorpay_order_id").eq("mobile", mobile).eq("mode", MODE).in("payment_status", ["created", "failed"])
    .order("created_at", { ascending: false }).limit(3)).filter((r) => r.razorpay_order_id);
  for (const r of open) if (await settleOrder(r.razorpay_order_id).catch(() => "") === "captured") return [409, { error: "already_paid" }];

  // Slow down repeated submissions
  if (await tooMany("members", mobile, 6, 3000)) return [429, { error: "too_many" }];

  const row = must(await db.from("members").insert({ ...a, mode: MODE, amount_paise: FEE_PAISE }).select("id").single());
  const order = await razorpay("/orders", { amount: FEE_PAISE, currency: "INR", receipt: row.id, notes: { application_id: row.id, purpose: "PBFA membership" } });
  must(await db.from("members").update({ razorpay_order_id: order.id }).eq("id", row.id));
  return [200, { key_id: KEY_ID, mode: MODE, order_id: order.id, resume: await resumeToken(order.id), amount: FEE_PAISE, currency: "INR", mobile }];
}

async function verify(b) {
  const order = String(b.razorpay_order_id || ""), payment = String(b.razorpay_payment_id || "");
  if (!/^order_\w{6,40}$/.test(order) || !/^pay_\w{6,40}$/.test(payment)) return [400, { error: "invalid" }];
  if (!sameText(await hmacHex(KEY_SECRET, `${order}|${payment}`), String(b.razorpay_signature || ""))) return [400, { error: "signature" }];
  const status = await recordPayment(payment);
  if (status !== "captured") return [200, { paid: false, status }];
  const found = await findOrder(order);
  return found ? await paidResult(found.table, order) : [200, { paid: false, status: "gone" }];
}

async function resume(b) {
  const order = String(b.order_id || "");
  if (!/^order_\w{6,40}$/.test(order)) return [400, { error: "invalid" }];
  if (!sameText(await resumeToken(order), String(b.token || ""))) return [400, { error: "signature" }];
  let found = await findOrder(order);
  if (found && ["created", "failed"].includes(found.row.payment_status)) {
    await settleOrder(order);
    found = await findOrder(order);
  }
  if (found?.row.payment_status === "paid") return await paidResult(found.table, order);
  return [200, { paid: false, status: found?.row.payment_status || "gone" }];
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

/* ---------- Owner only ---------- */
async function isOwner(req) { // owner + 2-step verification, decided by the database
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const asCaller = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), { global: { headers: { Authorization: auth } } });
  const { data, error } = await asCaller.rpc("is_owner");
  return !error && data === true;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
async function recheck(b) { // up to 20 registrations per call; the admin page repeats it
  const table = b.table === "members" ? "members" : "expo_passes";
  const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter((id) => UUID.test(id)).slice(0, 20);
  if (!ids.length) return [400, { error: "invalid" }];
  const rows = must(await db.from(table).select("id,razorpay_order_id").in("id", ids).eq("mode", MODE).in("payment_status", ["created", "failed"]))
    .filter((r) => r.razorpay_order_id);
  const paid = [];
  let errors = 0;
  for (let i = 0; i < rows.length; i += 5) { // five at a time: gentle on Razorpay's limits
    await Promise.all(rows.slice(i, i + 5).map(async (r) => {
      try { if (await settleOrder(r.razorpay_order_id) === "captured") paid.push(r.id); }
      catch (e) { errors++; console.error(String(e?.message || e)); }
    }));
  }
  return [200, { checked: rows.length - errors, paid, errors }];
}

async function passLink(b) {
  if (!UUID.test(String(b.id || ""))) return [400, { error: "invalid" }];
  const member = b.table === "members";
  const row = must(await db.from(member ? "members" : "expo_passes").select("razorpay_order_id,status").eq("id", b.id).maybeSingle());
  if (row?.status !== (member ? "approved" : "valid") || !row.razorpay_order_id) return [404, { error: "not_valid" }];
  // After "#", so the code never reaches server logs
  return [200, { link: `${siteOrigin}/${member ? "membership" : "expo-pass"}#pass=${row.razorpay_order_id}.${await resumeToken(row.razorpay_order_id)}` }];
}

const OWNER = { group_link: async () => [200, { group_link: GROUP_LINK }], recheck, pass_link: passLink };
const PUBLIC = { create, create_pass: createPass, contact, verify, resume };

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
      if (Object.hasOwn(PUBLIC, b.action)) result = await PUBLIC[b.action](b);
      else if (Object.hasOwn(OWNER, b.action)) result = await isOwner(req) ? await OWNER[b.action](b) : [403, { error: "owner" }];
      else result = [400, { error: "action" }];
    }
  } catch (e) {
    console.error(String(e?.message || e)); // visible only in Supabase → Edge Functions → Logs
    result = [500, { error: "server" }];     // Razorpay retries webhooks that get a 500
  }
  return new Response(JSON.stringify(result[1]), { status: result[0], headers });
});
