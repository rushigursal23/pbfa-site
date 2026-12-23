/* =========================================================
   Membership payment with Razorpay Checkout.
   - Public visitors see it only when organization.membership.onlinePayment
     is true. Until then, open  /membership?paytest=1  to test it.
   - The fee and the result are decided on the server (Supabase function
     "membership-payment"); this file only opens Razorpay's window.
   ========================================================= */
import { organization as org } from "../data/organization.js";
import { expo } from "../data/events.js?v=4";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../config.js";
import { $, $$, bi, esc, icon } from "../lib/dom.js";
import { currentLang } from "../lib/i18n.js";
import { addPending, dropPending, listPending, markPaid } from "../lib/pending.js";

const isLive = org.membership.onlinePayment === true;
export const paymentEnabled = isLive || new URLSearchParams(location.search).get("paytest") === "1";

const M = {
  wait: { en: "Please wait…", mr: "कृपया थांबा…" },
  checking: { en: "Checking your payment… please do not close this page.", mr: "पेमेंट तपासत आहोत… कृपया हे पान बंद करू नका." },
  unsure: {
    en: "We could not confirm your payment yet. Please do NOT pay again. Contact PBFA with this payment number: ",
    mr: "आपल्या पेमेंटची पुष्टी अद्याप झाली नाही. कृपया पुन्हा पैसे भरू नका. या पेमेंट क्रमांकासह PBFA शी संपर्क साधा: ",
  },
  closed: {
    en: "The payment was not completed. If money was deducted, do NOT pay again – open this page again on this phone after a few minutes and it will be checked automatically. Otherwise you can try again.",
    mr: "पेमेंट पूर्ण झाले नाही. पैसे कापले गेले असल्यास पुन्हा भरू नका – काही मिनिटांनी याच फोनवर हे पान पुन्हा उघडा, पेमेंट आपोआप तपासले जाईल. अन्यथा पुन्हा प्रयत्न करू शकता.",
  },
  mobile: { en: "Please enter a correct 10-digit mobile number.", mr: "कृपया अचूक 10 अंकी मोबाईल नंबर लिहा." },
  email: { en: "Please check the e-mail address.", mr: "कृपया ई-मेल पत्ता तपासा." },
  invalid: { en: "Please check the details you entered.", mr: "कृपया भरलेली माहिती तपासा." },
  already_paid: { en: "The fee has already been paid for this mobile number. Please contact PBFA.", mr: "या मोबाईल नंबरसाठी शुल्क आधीच भरले आहे. कृपया PBFA शी संपर्क साधा." },
  too_many: { en: "Too many attempts. Please try again after an hour.", mr: "खूप वेळा प्रयत्न झाले. कृपया एका तासाने पुन्हा प्रयत्न करा." },
  error: {
    en: `Online payment could not be started. You have not been charged. Please try again, or e-mail ${org.contact.email}.`,
    mr: `ऑनलाइन पेमेंट सुरू करता आले नाही. आपले पैसे कापलेले नाहीत. पुन्हा प्रयत्न करा किंवा ${org.contact.email} वर ई-मेल करा.`,
  },
};

/** Show the payment wording instead of the "request only" wording. */
export function initPayment() {
  if (!paymentEnabled) return;
  $$("[data-pay]").forEach((el) => { el.hidden = el.dataset.pay !== "on"; });
  $$("[data-paytest]").forEach((el) => { el.hidden = isLive; });
  restoreWelcome();
}

export async function call(body) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/membership-payment`, {
    method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "error"), { code: data.error });
  return data;
}

let scriptPromise = null;
export function loadCheckout() {
  return (scriptPromise ||= new Promise((resolve, reject) => {
    if (window.Razorpay) return resolve();
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = resolve;
    s.onerror = () => { scriptPromise = null; s.remove(); reject(new Error("checkout")); };
    document.head.appendChild(s);
  }));
}

/* The proof of payment is kept on the member's own device, so the group button
   is still there if they come back to this page. The server checks it again. */
const SAVED = "pbfa-membership-payment";
const remember = (v) => { try { v ? localStorage.setItem(SAVED, JSON.stringify(v)) : localStorage.removeItem(SAVED); } catch { /* private browsing */ } };
const recall = () => { try { return JSON.parse(localStorage.getItem(SAVED)); } catch { return null; } };

const isGroupLink = (u) => typeof u === "string" && /^https:\/\/chat\.whatsapp\.com\/[\w?=&-]+$/.test(u);

function showWelcome(result, paymentId, focus, openPass = false) {
  const panel = $("#apply");
  $$(".wa-float").forEach((a) => { a.hidden = true; }); // it would cover the member number
  panel.innerHTML = `
    <div class="welcome">
      <span class="welcome__tick">${icon("check")}</span>
      <h2>${bi({ en: "Welcome to PBFA!", mr: "PBFA मध्ये आपले स्वागत!" })}</h2>
      <p>${bi({ en: "Your payment of ₹1,100 was received and you are now a member for five years.", mr: "आपले ₹1,100 शुल्क मिळाले असून आपण आता पाच वर्षांसाठी सभासद आहात." })}</p>
      <dl>
        ${result.member_no ? `<div><dt>${bi({ en: "Member number", mr: "सभासद क्रमांक" })}</dt><dd>${esc(result.member_no)}</dd></div>` : ""}
        <div><dt>${bi({ en: "Payment number", mr: "पेमेंट क्रमांक" })}</dt><dd>${esc(paymentId)}</dd></div>
      </dl>
      ${isGroupLink(result.group_link)
        ? `<a class="btn btn--wa" href="${esc(result.group_link)}" target="_blank" rel="noopener">${icon("whatsapp", "icon--fill")}${bi({ en: "Request to join the WhatsApp group", mr: "WhatsApp ग्रुपसाठी विनंती पाठवा" })}</a>
           <p>${bi({ en: "Tap the button, then tap “Request to join” in WhatsApp. Please use the mobile number you registered with. You will be added when the group admin approves your request.", mr: "बटण दाबा आणि WhatsApp मध्ये “Request to join” दाबा. कृपया नोंदणी केलेल्या मोबाईल नंबरवरूनच विनंती पाठवा. ग्रुप ॲडमिनने विनंती मंजूर केल्यावर आपण ग्रुपमध्ये सामील व्हाल." })}</p>
           <p class="field__hint">${bi({ en: "This link is for members only – please do not share it. Other group members will see your number.", mr: "ही लिंक फक्त सभासदांसाठी आहे – कृपया इतरांना पाठवू नका. ग्रुपमधील इतर सभासदांना आपला नंबर दिसेल." })}</p>`
        : `<p>${bi({ en: "PBFA will send you the WhatsApp group link.", mr: "PBFA आपल्याला WhatsApp ग्रुपची लिंक पाठवेल." })}</p>`}
      ${result.member_pass && Date.now() < Date.parse(expo.end) ? `
        <button class="btn btn--primary btn--block" type="button" data-member-pass>${icon("download")}${bi({ en: "Get your free Expo 2026 pass", mr: "आपला मोफत एक्स्पो 2026 पास मिळवा" })}</button>
        <p class="field__hint">${bi({ en: "PBFA members enter the Expo free (25–28 December). The pass is for the member only and is valid for one entry.", mr: "PBFA सभासदांना एक्स्पोमध्ये (25–28 डिसेंबर) मोफत प्रवेश आहे. हा पास फक्त सभासदासाठी असून एकदाच प्रवेशासाठी वैध आहे." })}</p>
        <div data-pass-here hidden style="width:100%;text-align:left"></div>` : ""}
      <p class="field__hint">${bi({ en: "Please take a screenshot of this page.", mr: "कृपया या पानाचा स्क्रीनशॉट घ्या." })}</p>
    </div>`;
  const passBtn = $("[data-member-pass]", panel);
  const showPass = async (scroll) => {
    passBtn.disabled = true;
    try { // loaded only when needed: it draws the PDF and the QR code
      const { passCard } = await import("./expo-pass.js?v=9");
      await passCard(result.member_pass, scroll, $("[data-pass-here]", panel));
      passBtn.hidden = true;
    } catch { passBtn.disabled = false; }
  };
  passBtn?.addEventListener("click", () => showPass(true));
  if (openPass && passBtn) showPass(true);
  if (focus) { panel.tabIndex = -1; panel.focus({ preventScroll: true }); panel.scrollIntoView({ block: "start" }); }
}

/** A member who already paid on this device sees the group button again. */
async function restoreWelcome() {
  if (!$("#apply")) return;
  // A private link sent by PBFA:  /membership#pass=<order>.<code>
  const link = location.hash.match(/^#pass=(order_\w{6,40})\.([0-9a-f]{40})$/);
  if (link) {
    history.replaceState(null, "", location.pathname + location.search); // keep the code out of the address bar
    addPending("member", link[1], link[2]);
    if (await resumeMember({ order_id: link[1], token: link[2] }, true)) return;
  }
  const saved = recall();
  if (saved) {
    try {
      const r = await call({ action: "verify", ...saved });
      if (r.paid) return showWelcome(r, saved.razorpay_payment_id, false);
    } catch (e) { if (e.code === "signature") remember(null); }
  }
  if (await checkPending()) return;
  let last = Date.now();
  document.addEventListener("visibilitychange", () => { // back from the UPI app
    if (document.hidden || Date.now() - last < 4000 || $("#apply .welcome")) return;
    last = Date.now();
    checkPending();
  });
}

/** Asks the server whether an order was paid, even if this page never heard back. */
async function resumeMember(p, openPass = false) {
  try {
    const r = await call({ action: "resume", order_id: p.order_id, token: p.token });
    if (r.paid && !r.pass) { markPaid(p.order_id); if (!$("#apply .welcome")) showWelcome(r, r.payment_id || "", true, openPass); return true; }
  } catch (e) { if (e.code === "signature") dropPending(p.order_id); }
  return false;
}
async function checkPending() {
  for (const p of listPending("member")) if (await resumeMember(p)) return true;
  return false;
}

async function confirmPayment(response) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await call({ action: "verify", ...response });
      if (r.paid) return r;
    } catch (e) { if (e.code === "signature") return null; }
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  return null;
}

export async function payMembership(form) {
  const btn = form.querySelector('[type="submit"]');
  const status = form.querySelector(".form-status");
  const t = (k) => (M[k] || M.error)[currentLang()];
  const say = (msg, cls) => { status.textContent = msg; status.className = `form-status ${cls}`; status.tabIndex = -1; status.focus(); };
  const label = btn.innerHTML;
  const done = () => { btn.disabled = false; btn.innerHTML = label; };
  btn.disabled = true;
  btn.textContent = t("wait");
  status.className = "form-status";

  try {
    const data = Object.fromEntries(new FormData(form));
    const [order] = await Promise.all([call({ action: "create", ...data }), loadCheckout()]);
    // Never take test payments from real visitors, or real money on the test page
    if ((order.mode === "live") !== isLive) throw new Error("mode");

    addPending("member", order.order_id, order.resume); // before paying, in case they never come back to this page
    let finished = false;
    new window.Razorpay({
      key: order.key_id, order_id: order.order_id, amount: order.amount, currency: order.currency,
      name: "PBFA", description: "Membership for five years",
      image: `${org.site.url}/assets/images/logos/pbfa-seal-192.png`,
      prefill: { name: data.name, email: data.email || undefined, contact: `+91${order.mobile}` },
      theme: { color: "#0f3322" },
      handler: async (response) => {
        finished = true;
        say(t("checking"), "is-success");
        const proof = { razorpay_order_id: response.razorpay_order_id, razorpay_payment_id: response.razorpay_payment_id, razorpay_signature: response.razorpay_signature };
        remember(proof);
        const result = await confirmPayment(proof);
        if (result) { dropPending(order.order_id); return showWelcome(result, proof.razorpay_payment_id, true); }
        say(t("unsure") + proof.razorpay_payment_id, "is-error");
        done();
        btn.disabled = true; // avoid an accidental second payment
      },
      modal: { ondismiss: async () => {
        if (finished) return;
        say(t("checking"), "is-success");
        for (const pause of order.resume ? [0, 3000] : []) { // paid in the UPI app, then closed this window?
          await new Promise((r) => setTimeout(r, pause));
          if (finished || await resumeMember({ order_id: order.order_id, token: order.resume })) return;
        }
        if (!finished) { say(t("closed"), "is-error"); done(); }
      } },
    }).open();
  } catch (e) {
    say(t(e.code), "is-error");
    done();
  }
}
