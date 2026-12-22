/* =========================================================
   PBFA – entry point (loaded as an ES module on every page)
   ========================================================= */
import { renderLayout } from "./components/layout.js";
import { renderSections } from "./components/sections.js";
import { initGalleryPage, initLightboxTriggers } from "./components/gallery.js";
import { initForms } from "./components/forms.js?v=5";
import { initPayment } from "./components/payment.js?v=6";
import { initExpoPass } from "./components/expo-pass.js?v=6";
import { initLang, refreshLinks } from "./lib/i18n.js";

function initReveal() {
  const els = document.querySelectorAll(".reveal:not(.is-visible)");
  if (!("IntersectionObserver" in window)) { els.forEach((el) => el.classList.add("is-visible")); return; }
  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add("is-visible"); io.unobserve(en.target); } });
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
  els.forEach((el) => io.observe(el));
}

renderLayout();
const rendering = Promise.all([renderSections(), initGalleryPage()]);
initLightboxTriggers();
initPayment();
initExpoPass();
initForms();
initLang();      // rewrites links for the chosen language…
initReveal();
rendering.then(refreshLinks); // …and again once database content has arrived
