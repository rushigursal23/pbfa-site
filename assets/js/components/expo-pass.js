/* =========================================================
   Expo 2026 visitor pass (₹50): form → Razorpay → PDF pass.
   - Visible to everyone only when expo.passOnline is true
     (assets/js/data/events.js). Until then:  /expo-pass?passtest=1
   - The amount and the result are decided on the server.
   - The pass is drawn on a canvas (so Marathi is shaped correctly)
     and saved as a one-page PDF with a QR code for the gate scanner.
   ========================================================= */
import { expo } from "../data/events.js?v=4";
import { organization as org } from "../data/organization.js";
import { call, loadCheckout } from "./payment.js?v=7";
import { addPending, dropPending, listPending, markPaid } from "../lib/pending.js";
import { canvasToPdf, downloadBlob } from "../lib/pdf.js";
import qrcode from "../../vendor/qrcode-generator-2.0.4.js";
import { $, $$, bi, esc, icon, formatPhone } from "../lib/dom.js";
import { currentLang } from "../lib/i18n.js";

const preview = new URLSearchParams(location.search).get("passtest") === "1";
const SAVED = "pbfa-expo-passes";

const T = {
  wait: { en: "Please wait…", mr: "कृपया थांबा…" },
  checking: { en: "Checking your payment… please do not close this page.", mr: "पेमेंट तपासत आहोत… कृपया हे पान बंद करू नका." },
  unsure: { en: "We could not confirm your payment yet. Please do NOT pay again. Contact PBFA with this payment number: ", mr: "आपल्या पेमेंटची पुष्टी अद्याप झाली नाही. कृपया पुन्हा पैसे भरू नका. या पेमेंट क्रमांकासह PBFA शी संपर्क साधा: " },
  closed: { en: "The payment was not completed. If money was deducted, do NOT pay again – open this page again on this phone after a few minutes and it will be checked automatically. Otherwise you can try again.", mr: "पेमेंट पूर्ण झाले नाही. पैसे कापले गेले असल्यास पुन्हा भरू नका – काही मिनिटांनी याच फोनवर हे पान पुन्हा उघडा, पेमेंट आपोआप तपासले जाईल. अन्यथा पुन्हा प्रयत्न करू शकता." },
  mobile: { en: "Please enter a correct 10-digit mobile number.", mr: "कृपया अचूक 10 अंकी मोबाईल नंबर लिहा." },
  invalid: { en: "Please fill in your name, mobile number and address, and tick the box.", mr: "कृपया नाव, मोबाईल नंबर व पत्ता भरा आणि चौकटीत खूण करा." },
  too_many: { en: "Too many attempts. Please try again after an hour.", mr: "खूप वेळा प्रयत्न झाले. कृपया एका तासाने पुन्हा प्रयत्न करा." },
  closed_sales: { en: "Registration has closed.", mr: "नोंदणी बंद झाली आहे." },
  error: { en: `Online payment could not be started. You have not been charged. Please try again, or e-mail ${org.contact.email}.`, mr: `ऑनलाइन पेमेंट सुरू करता आले नाही. आपले पैसे कापलेले नाहीत. पुन्हा प्रयत्न करा किंवा ${org.contact.email} वर ई-मेल करा.` },
};
const t = (k) => (T[k] || T.error)[currentLang()];

/* ---------- saved passes on this device ---------- */
const saved = () => { try { return JSON.parse(localStorage.getItem(SAVED)) || []; } catch { return []; } };
function savePass(proof) {
  try {
    const list = saved().filter((p) => p.razorpay_payment_id !== proof.razorpay_payment_id);
    localStorage.setItem(SAVED, JSON.stringify([proof, ...list].slice(0, 20)));
  } catch { /* private browsing */ }
}

/* ---------- drawing the pass ---------- */
const W = 1240, H = 2080; // 150 dpi; taller than A4 so the QR code is large enough to scan from a phone screen
export const PDF_SIZE = { widthPt: 595.28, heightPt: Math.round(595.28 * H / W * 100) / 100 };

/* QR code with a 4-module white margin, so phone cameras can read it. */
function drawQr(ctx, text, x, y, size) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), cell = Math.floor(size / (n + 8)), off = (size - cell * n) / 2;
  ctx.fillStyle = "#fff";
  ctx.beginPath(); ctx.roundRect(x, y, size, size, 18); ctx.fill();
  ctx.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(x + off + c * cell, y + off + r * cell, cell, cell);
}
const C = { green: "#0f3322", green2: "#1d5a3c", gold: "#e2c88e", saffron: "#b8480f", ink: "#1b211d", muted: "#5f6862", line: "#e3d5b6", cream: "#faf5ea" };
const SANS = 'Manrope, "Noto Sans Devanagari", "Noto Sans", sans-serif';
const SERIF = '"Playfair Display", "Noto Serif Devanagari", serif';
const loadImage = (src) => new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = fail; i.src = src; });

function wrap(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/), lines = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > maxWidth && line) { lines.push(line); line = w; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

const istDate = (iso) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
const METHODS = { upi: "UPI", card: "Card", netbanking: "Net banking", wallet: "Wallet", emi: "EMI", paylater: "Pay later" };

/* Draws normally; very long names/addresses are drawn again, tighter, so nothing hides under the footer. */
export async function drawPass(p) {
  const cv = await drawPassAt(p, 1);
  return Number(cv.dataset.contentEnd) <= H - 200 ? cv : drawPassAt(p, 0.86);
}

async function drawPassAt(p, k) {
  await Promise.all([
    document.fonts.load(`800 40px Manrope`, "PBFA 0123"), document.fonts.load(`600 40px "Noto Sans Devanagari"`, "पास"),
    document.fonts.load(`700 40px "Playfair Display"`, "Expo"), document.fonts.load(`600 40px "Noto Sans"`, "₹"),
  ]).catch(() => {});
  const logo = await loadImage("assets/images/logos/pbfa-logo-320.png").catch(() => null);
  const cv = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const ctx = cv.getContext("2d");
  ctx.fillStyle = "#fffdf7"; ctx.fillRect(0, 0, W, H);

  // Header band
  const g = ctx.createLinearGradient(0, 0, W, 360);
  g.addColorStop(0, C.green); g.addColorStop(1, C.green2);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, 360);
  if (logo) ctx.drawImage(logo, 70, 45, 220, 220 * logo.height / logo.width);
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = C.gold; ctx.font = `700 24px ${SANS}`;
  ctx.fillText("PROGRESSIVE BREEDER FARMERS ASSOCIATION · MAHARASHTRA", 330, 110, W - 330 - 60);
  ctx.fillStyle = "#fffdf7"; ctx.font = `700 56px ${SERIF}`;
  ctx.fillText("PBFA International", 330, 185);
  ctx.fillText("Dairy & Agri Expo 2026", 330, 255);
  ctx.fillStyle = C.gold; ctx.font = `700 38px ${SANS}`;
  ctx.fillText(p.member ? "MEMBER PASS  ·  सभासद पास" : "VISITOR PASS  ·  प्रवेश पास", 330, 322);

  // Pass number + QR code (scanned at the gate)
  let y = 410;
  const boxH = 480, qrSize = 420;
  ctx.fillStyle = C.cream; ctx.strokeStyle = C.line; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.roundRect(70, y, W - 140, boxH, 28); ctx.fill(); ctx.stroke();
  const left = 110, textMax = W - 140 - qrSize - 110;
  ctx.fillStyle = C.muted; ctx.font = `700 28px ${SANS}`;
  ctx.fillText(p.member ? "MEMBER NUMBER  ·  सभासद क्रमांक" : "PASS NUMBER  ·  पास क्रमांक", left, y + 75, textMax);
  ctx.fillStyle = C.green; ctx.font = `800 ${p.member ? 58 : 76}px ${SANS}`;
  ctx.fillText(p.pass_no || "—", left, y + 170, textMax);
  ctx.fillStyle = p.status === "valid" ? C.saffron : "#8a1c14"; ctx.font = `800 44px ${SANS}`;
  ctx.fillText(p.member ? "✓ FREE ENTRY · मोफत" : p.status === "valid" ? "✓ VALID · वैध" : "CANCELLED · रद्द", left, y + 255, textMax);
  ctx.fillStyle = C.muted; ctx.font = `600 27px ${SANS}`;
  ["Scan this QR code at the entrance.", "प्रवेशद्वारावर हा QR कोड स्कॅन करा."].forEach((l, i) => ctx.fillText(l, left, y + 345 + i * 42, textMax));
  ctx.fillStyle = C.saffron; ctx.font = `800 27px ${SANS}`;
  ctx.fillText("ONE ENTRY ONLY  ·  फक्त एकदा प्रवेश", left, y + 437, textMax);
  const qx = W - 70 - 30 - qrSize, qy = y + (boxH - qrSize) / 2;
  if (p.id) drawQr(ctx, `PBFA:${p.id}`, qx, qy, qrSize);
  else { ctx.fillStyle = C.muted; ctx.font = `600 26px ${SANS}`; ctx.fillText("QR not available", qx + 90, qy + qrSize / 2); }

  // Rows
  y += boxH + 65;
  const px = (n) => Math.round(n * k);
  const section = (title) => {
    ctx.fillStyle = C.saffron; ctx.font = `800 ${px(28)}px ${SANS}`;
    ctx.fillText(title, 70, y); y += px(14);
    ctx.fillStyle = C.line; ctx.fillRect(70, y, W - 140, 3); y += px(44);
  };
  const row = (label, value, opts = {}) => {
    ctx.fillStyle = C.muted; ctx.font = `600 ${px(25)}px ${SANS}`;
    ctx.fillText(label, 70, y);
    ctx.fillStyle = C.ink; ctx.font = `${opts.big ? 700 : 600} ${px(opts.big ? 34 : 29)}px ${SANS}`;
    const lines = wrap(ctx, value, W - 140 - 360).slice(0, 3);
    lines.forEach((l, i) => ctx.fillText(l, 430, y + i * px(40)));
    y += Math.max(1, lines.length) * px(40) + px(16);
  };

  section(p.member ? "PBFA MEMBER  ·  PBFA सभासद" : "VISITOR  ·  अभ्यागत");
  row("Name · नाव", p.name, { big: true });
  row("Mobile · मोबाईल", p.member ? `••••••${String(p.mobile).slice(-4)}` : `+91 ${formatPhone(p.mobile)}`);
  if (p.address) row("Address · पत्ता", p.address);

  y += 10; section("EVENT  ·  कार्यक्रम");
  row("Dates · दिनांक", `${expo.dateLabel.en}  ·  ${expo.dateLabel.mr}`);
  row("Venue · स्थळ", expo.venue.en);
  row("", expo.venue.mr);

  y += 10; section(p.member ? "ENTRY  ·  प्रवेश" : "PAYMENT  ·  पेमेंट");
  if (p.member) {
    row("Fee · शुल्क", "Free for PBFA members  ·  PBFA सभासदांसाठी मोफत");
    row("Entry · प्रवेश", "The member only, one time  ·  फक्त सभासदासाठी, एकदाच");
  } else {
    row("Amount · रक्कम", `₹${(p.amount_paise / 100).toLocaleString("en-IN")}  ·  Paid / भरले`);
    row("Paid on · दिनांक", p.paid_at ? `${istDate(p.paid_at)} IST` : "—");
    if (p.payment_method) row("Method · पद्धत", METHODS[p.payment_method] || p.payment_method);
    row("Payment ID", p.razorpay_payment_id || "—");
    row("Order ID", p.razorpay_order_id || "—");
  }

  cv.dataset.contentEnd = String(y); // must stay above the footer (H - 190)
  // Footer
  ctx.fillStyle = C.green; ctx.fillRect(0, H - 190, W, 190);
  ctx.fillStyle = "#fffdf7"; ctx.font = `700 30px ${SANS}`;
  ctx.fillText("Show this pass at the entrance. One pass per person.", 70, H - 120);
  ctx.font = `600 30px ${SANS}`;
  ctx.fillText("प्रवेशद्वारावर हा पास दाखवा. प्रत्येक व्यक्तीसाठी एक पास.", 70, H - 75);
  ctx.textAlign = "right"; ctx.fillStyle = C.gold; ctx.font = `700 28px ${SANS}`;
  ctx.fillText("pbfamaharashtra.com", W - 70, H - 120);
  ctx.fillText(`+91 ${formatPhone(org.contact.phone)}`, W - 70, H - 75);
  ctx.textAlign = "left";

  if (p.mode === "test") { // never let a test pass look real
    ctx.save(); ctx.translate(W / 2, H / 2); ctx.rotate(-Math.PI / 6);
    ctx.fillStyle = "rgba(184,72,15,.18)"; ctx.font = `800 200px ${SANS}`; ctx.textAlign = "center";
    ctx.fillText("TEST", 0, 0); ctx.restore();
  }
  return cv;
}

/* ---------- sharing a pass ---------- */
/* The private link works only on devices that hold this order's code (saved before payment). */
function passLink(p) {
  const o = listPending("pass").find((x) => x.order_id === p.razorpay_order_id);
  return o ? `${org.site.url}/expo-pass#pass=${o.order_id}.${o.token}` : null;
}
function shareText(p, link) {
  return `PBFA Expo 2026 – प्रवेश पास / Visitor pass\n${p.name} · ${p.pass_no}\n\nपास उघडा व PDF डाउनलोड करा / Open the pass and download the PDF:\n${link}`;
}

/* ---------- showing a pass ---------- */
/* Also used on the membership page for a member's free pass (list = where to put it). */
export async function passCard(p, focus, list = $("#my-passes")) {
  const cv = await drawPass(p);
  const file = `PBFA-Expo-Pass-${p.pass_no || "pass"}.pdf`;
  const link = passLink(p), text = link && encodeURIComponent(shareText(p, link));
  const pdf = canvasToPdf(cv, PDF_SIZE); // ready before the tap: phones only allow sharing straight after it
  pdf.catch(() => {});
  let canShareFile = false;
  try { canShareFile = !!navigator.canShare?.({ files: [new File(["x"], file, { type: "application/pdf" })] }); } catch { /* not supported */ }
  const wrapEl = document.createElement("div");
  wrapEl.className = "pass-card";
  wrapEl.innerHTML = `
    <div class="pass-card__head">${icon("check-circle")}<div><strong>${bi({ en: "Your pass is ready", mr: "आपला पास तयार आहे" })}</strong>
      <span>${esc(p.pass_no || "")} · ${esc(p.name)}</span></div></div>
    <img class="pass-card__img" alt="Expo pass ${esc(p.pass_no || "")}" width="${W}" height="${H}">
    <div class="btn-row">
      <button class="btn btn--primary" type="button" data-pdf>${icon("download")}${bi({ en: "Download PDF pass", mr: "PDF पास डाउनलोड करा" })}</button>
      ${canShareFile ? `<button class="btn btn--outline" type="button" data-share>${bi({ en: "Share PDF file", mr: "PDF फाईल शेअर करा" })}</button>` : ""}
    </div>
    ${link ? `<div class="pass-card__share">
      <a class="btn btn--wa" href="https://wa.me/?text=${text}" target="_blank" rel="noopener">${icon("whatsapp")}WhatsApp</a>
      <a class="btn btn--outline" href="mailto:?subject=${encodeURIComponent(`PBFA Expo 2026 pass – ${p.pass_no}`)}&body=${text.replace(/%0A/g, "%0D%0A")}">${icon("mail")}${bi({ en: "Email", mr: "ई-मेल" })}</a>
    </div>
    <p class="field__hint">${bi({ en: "WhatsApp and Email send a link to this pass. It shows your name, mobile number and address, so share it only with people you trust.", mr: "WhatsApp व ई-मेलद्वारे या पासची लिंक पाठवली जाते. त्यात आपले नाव, मोबाईल नंबर व पत्ता दिसतो, म्हणून फक्त विश्वासू व्यक्तींनाच पाठवा." })}</p>` : ""}
    <p class="field__hint">${bi({ en: "Keep the PDF on your phone or print it, and show it at the entrance.", mr: "PDF फोनवर ठेवा किंवा प्रिंट काढा आणि प्रवेशद्वारावर दाखवा." })}</p>`;
  $("img", wrapEl).src = cv.toDataURL("image/jpeg", 0.85);
  $("[data-pdf]", wrapEl).addEventListener("click", async () => downloadBlob(await pdf, file));
  $("[data-share]", wrapEl)?.addEventListener("click", async () => {
    const blob = await pdf;
    try { await navigator.share({ files: [new File([blob], file, { type: "application/pdf" })] }); }
    catch (e) { if (e.name !== "AbortError") downloadBlob(blob, file); } // closed by the visitor: do nothing
  });
  list.hidden = false;
  list.prepend(wrapEl);
  if (focus) { wrapEl.tabIndex = -1; wrapEl.focus({ preventScroll: true }); wrapEl.scrollIntoView({ block: "start" }); }
  return { pdf, file };
}

async function confirmPayment(proof) {
  for (let i = 0; i < 4; i++) {
    try { const r = await call({ action: "verify", ...proof }); if (r.paid && r.pass) return r.pass; }
    catch (e) { if (e.code === "signature") return null; }
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  return null;
}

/* Each pass is shown once, however many ways we learn that it was paid. */
const shownPasses = new Map(), shownOrders = new Set();
function showPass(pass, focus) {
  if (!shownPasses.has(pass.id)) {
    shownOrders.add(pass.razorpay_order_id);
    const card = passCard(pass, focus);
    card.catch(() => { shownPasses.delete(pass.id); shownOrders.delete(pass.razorpay_order_id); }); // allow another try
    shownPasses.set(pass.id, card);
  }
  return shownPasses.get(pass.id);
}

/** Asks the server whether an order was paid, even if this page never heard back. */
async function resumePass(p, focus) {
  try {
    const r = await call({ action: "resume", order_id: p.order_id, token: p.token });
    if (r.paid && r.pass) { markPaid(p.order_id); await showPass(r.pass, focus); return true; }
  } catch (e) { if (e.code === "signature") dropPending(p.order_id); }
  return false;
}

/* Back from the UPI app, or the page was reopened: look for payments that finished meanwhile. */
let checkingPending = false;
async function checkPending(focus) {
  if (checkingPending) return;
  checkingPending = true;
  try { for (const p of listPending("pass").reverse()) if (!shownOrders.has(p.order_id)) await resumePass(p, focus && !p.paid); }
  finally { checkingPending = false; }
}

/* A private link sent by PBFA:  /expo-pass#pass=<order>.<code>  */
async function openPassLink() {
  const m = location.hash.match(/^#pass=(order_\w{6,40})\.([0-9a-f]{40})$/);
  if (!m) return;
  history.replaceState(null, "", location.pathname + location.search); // keep the code out of the address bar
  addPending("pass", m[1], m[2]);
  if (await resumePass({ order_id: m[1], token: m[2] }, true)) return;
  const el = document.createElement("p");
  el.className = "form-status is-error";
  el.innerHTML = bi({ en: "This pass could not be opened. Check your internet and open the link again, or contact PBFA.", mr: "हा पास उघडता आला नाही. इंटरनेट तपासून लिंक पुन्हा उघडा किंवा PBFA शी संपर्क साधा." });
  $("#my-passes").hidden = false;
  $("#my-passes").prepend(el);
}

async function restorePasses() {
  await openPassLink();
  for (const proof of saved().reverse()) {
    try { const r = await call({ action: "verify", ...proof }); if (r.paid && r.pass) await showPass(r.pass, false); } catch { /* skip */ }
  }
  await checkPending(true);
  let last = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || Date.now() - last < 4000) return;
    last = Date.now();
    checkPending(true);
  });
}

/* ---------- the form ---------- */
async function pay(form) {
  const btn = form.querySelector('[type="submit"]'), status = form.querySelector(".form-status");
  const say = (msg, cls) => { status.textContent = msg; status.className = `form-status ${cls}`; status.tabIndex = -1; status.focus(); };
  const label = btn.innerHTML;
  const done = () => { btn.disabled = false; btn.innerHTML = label; };
  btn.disabled = true; btn.textContent = t("wait"); status.className = "form-status";
  try {
    const data = Object.fromEntries(new FormData(form));
    const [order] = await Promise.all([call({ action: "create_pass", ...data }), loadCheckout()]);
    if (order.mode !== "live" && !preview) throw new Error("mode"); // no test payments from the public
    addPending("pass", order.order_id, order.resume); // before paying, in case they never come back to this page
    let finished = false;
    new window.Razorpay({
      key: order.key_id, order_id: order.order_id, amount: order.amount, currency: order.currency,
      name: "PBFA Expo 2026", description: "Visitor pass",
      image: `${org.site.url}/assets/images/logos/pbfa-seal-192.png`,
      prefill: { name: data.name, contact: `+91${order.mobile}` },
      theme: { color: "#0f3322" },
      handler: async (res) => {
        finished = true;
        say(t("checking"), "is-success");
        const proof = { razorpay_order_id: res.razorpay_order_id, razorpay_payment_id: res.razorpay_payment_id, razorpay_signature: res.razorpay_signature };
        savePass(proof);
        const pass = await confirmPayment(proof);
        if (!pass) { say(t("unsure") + proof.razorpay_payment_id, "is-error"); btn.disabled = true; btn.innerHTML = label; return; }
        status.className = "form-status"; form.reset(); done();
        markPaid(order.order_id); // kept: its code makes the link for WhatsApp and e-mail
        const { pdf, file } = await showPass(pass, true);
        downloadBlob(await pdf, file); // start the download straight away
      },
      modal: { ondismiss: async () => {
        if (finished) return;
        say(t("checking"), "is-success");
        const p = { order_id: order.order_id, token: order.resume };
        for (const pause of order.resume ? [0, 3000] : []) { // paid in the UPI app, then closed this window?
          await new Promise((r) => setTimeout(r, pause));
          if (finished) return;
          if (await resumePass(p, true)) { status.className = "form-status"; form.reset(); return done(); }
        }
        if (!finished) { say(t("closed"), "is-error"); done(); }
      } },
    }).open();
  } catch (e) {
    say(t(e.code === "closed" ? "closed_sales" : e.code), "is-error");
    done();
  }
}

export function initExpoPass() {
  const panel = $("#pass-panel");
  if (!panel) return;
  const state = Date.now() > Date.parse(expo.end) ? "ended" : expo.passOnline || preview ? "open" : "closed";
  $$("[data-pass]", panel).forEach((el) => { el.hidden = el.dataset.pass !== state; });
  const form = $("form", panel);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!form.checkValidity()) { form.reportValidity(); return; }
    pay(form);
  });
  restorePasses();
}
