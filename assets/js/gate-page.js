/* =========================================================
   /gate – scan page for gate staff. No login: the private link sent
   by an owner (…/gate#k=<code>) is the key. The database function
   gate_scan() checks the key every time and marks the entry.
   ========================================================= */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
import { renderGate, stopGate } from "../../admin/gate.js";

const KEY = "pbfa-gate-key";
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
const main = document.querySelector("#gate-main"), who = document.querySelector("#who");

let memory = null;
const recall = () => { try { return localStorage.getItem(KEY); } catch { return memory; } };
const remember = (v) => { memory = v; try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* private browsing */ } };

async function scan(args) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/gate_scan`, {
    method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
    body: JSON.stringify({ p_token: recall(), ...args }), signal: AbortSignal.timeout?.(12000),
  });
  if (!res.ok) throw new Error("server");
  return res.json();
}

function closed(en, mr, retry) {
  stopGate();
  who.textContent = "";
  main.innerHTML = `<div class="gate__result gate--bad"><strong class="gate__title">${en}</strong><span class="gate__mr" lang="mr">${mr}</span>
    ${retry ? `<button class="btn btn--primary" type="button">Try again · पुन्हा प्रयत्न करा</button>` : ""}</div>`;
  main.querySelector("button")?.addEventListener("click", start);
}
const linkOff = () => { remember(null); closed("This scan link does not work", "ही स्कॅन लिंक चालू नाही. PBFA कडून नवीन लिंक घ्या. Ask PBFA for a new link."); };

async function start() {
  const m = location.hash.match(/^#k=([0-9a-f]{32})$/);
  if (m) { remember(m[1]); history.replaceState(null, "", location.pathname); } // keep the code out of the address bar
  if (!recall()) return linkOff();
  let hello;
  try { hello = await scan({}); } catch { return closed("No connection", "इंटरनेट तपासा व पुन्हा प्रयत्न करा.", true); }
  if (hello.result !== "ready") return linkOff();
  who.textContent = hello.label;
  renderGate({
    state: { tab: "gate" }, main, esc, staff: true,
    friendly: () => "Check the internet and scan again. · इंटरनेट तपासा व पुन्हा स्कॅन करा.",
    check: async (code, last4) => {
      const r = await scan({ p_code: code, p_last4: last4 || null });
      if (r.result === "link_off") linkOff();
      return r;
    },
  });
}
window.addEventListener("hashchange", start);
start();
