/* =========================================================
   Forms on the public site.
   - contact     → saved in Supabase through the "membership-payment"
                   function (action "contact"); owners read it in
                   Admin → Messages.
   - membership  → online payment (payment.js).
   - expo-pass   → handled by expo-pass.js, not here.
   ========================================================= */
import { organization as org } from "../data/organization.js";
import { $ } from "../lib/dom.js";
import { currentLang } from "../lib/i18n.js";
import { paymentEnabled, payMembership, call } from "./payment.js?v=5";

const MSG = {
  success: { en: "Thank you! Your message has been received. PBFA will contact you soon.", mr: "धन्यवाद! आपला संदेश मिळाला आहे. PBFA लवकरच आपल्याशी संपर्क साधेल." },
  mobile: { en: "Please enter a correct 10-digit mobile number.", mr: "कृपया अचूक 10 अंकी मोबाईल नंबर लिहा." },
  too_many: { en: "Too many messages. Please try again after an hour.", mr: "खूप संदेश पाठवले गेले. कृपया एका तासाने पुन्हा प्रयत्न करा." },
  error: {
    en: `Sorry, the message could not be sent right now. Please e-mail us at ${org.contact.email}.`,
    mr: `क्षमस्व, सध्या संदेश पाठवता आला नाही. कृपया ${org.contact.email} वर ई-मेल करा.`,
  },
  sending: { en: "Sending…", mr: "पाठवत आहे…" },
};

function initContact(form) {
  const status = form.querySelector(".form-status");
  const btn = form.querySelector('[type="submit"]');
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!form.checkValidity()) { form.reportValidity(); return; }
    const lang = currentLang();
    const label = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = MSG.sending[lang];
    status.className = "form-status";
    try {
      await call({ action: "contact", ...Object.fromEntries(new FormData(form)) });
      status.textContent = MSG.success[lang];
      status.classList.add("is-success");
      form.reset();
    } catch (err) {
      status.textContent = (MSG[err.code] || MSG.error)[lang];
      status.classList.add("is-error");
    } finally {
      btn.disabled = false;
      btn.innerHTML = label;
      status.setAttribute("tabindex", "-1");
      status.focus();
    }
  });
}

export function initForms() {
  const contact = $('form[name="contact"]');
  if (contact) initContact(contact);
  const membership = $('form[name="membership"]');
  if (membership && paymentEnabled) {
    membership.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!membership.checkValidity()) { membership.reportValidity(); return; }
      payMembership(membership);
    });
  }
}
