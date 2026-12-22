/* Owner only: private scan links for gate staff (table gate_links, see supabase/gate-links.sql). */
import { organization as org } from "../assets/js/data/organization.js";

const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const linkOf = (g) => `${org.site.url}/gate#k=${g.token}`; // after "#", so it never reaches server logs
const message = (g) => `PBFA Expo 2026 – गेट स्कॅन / Gate scan (${g.label})\n\nही लिंक उघडा, "Start camera" दाबा आणि पासचा QR कोड स्कॅन करा.\nOpen this link, tap "Start camera" and scan the QR code on each pass:\n${linkOf(g)}\n\nही लिंक फक्त तुमच्यासाठी आहे. कोणालाही पाठवू नका. / This link is only for you. Please do not forward it.`;

export async function renderGateLinks({ sb, state, main, esc, toast, busy, friendly }) {
  const active = () => state.tab === "gate";
  const box = document.createElement("section");
  box.className = "gate-links";
  main.appendChild(box);
  let rows;
  const load = async () => {
    const { data, error } = await sb.from("gate_links").select("*").order("created_at");
    if (error) throw error;
    rows = data;
  };
  try { await load(); } catch (e) {
    if (active()) box.innerHTML = `<h2>Gate staff links</h2><p class="empty">${/schema cache|does not exist|42P01|PGRST205/.test(`${e.message} ${e.code}`) ? "Not set up yet. Run <code>supabase/gate-links.sql</code> in Supabase first." : esc(friendly(e))}</p>`;
    return;
  }
  if (!active()) return;

  const draw = () => {
    box.innerHTML = `
      <h2>Gate staff links</h2>
      <p class="muted">Gate staff can scan with a private link – no login. Make one link for each person, so you can turn off just one.</p>
      <form class="uploader gate__manual" style="border-style:solid">
        <div class="field"><label for="gl-label">Person or gate</label><input id="gl-label" placeholder="Gate 1 – Suresh" maxlength="60" minlength="2" required autocomplete="off"></div>
        <button class="btn btn--primary" type="submit">Make link</button>
      </form>
      <ul class="item-list">${rows.map((g) => {
        const expired = new Date(g.expires_at) < new Date();
        return `
        <li class="item item--member"><div>
          <div class="item__title">${esc(g.label)}</div>
          <div class="item__meta"><span class="badge ${g.active && !expired ? "badge--live" : "badge--draft"}">${expired ? "Expired" : g.active ? "On" : "Off"}</span><span>${g.entries} ${g.entries === 1 ? "entry" : "entries"}</span>${g.last_used_at ? `<span>Last ${esc(when(g.last_used_at))}</span>` : ""}</div>
        </div><div class="row-actions">
          ${g.active && !expired ? `<a class="btn btn--sm btn--dark" href="https://wa.me/?text=${encodeURIComponent(message(g))}" target="_blank" rel="noopener">Send on WhatsApp</a>
          <button class="btn btn--sm btn--outline" type="button" data-copy="${esc(g.id)}">Copy link</button>` : ""}
          ${expired ? "" : `<button class="btn btn--sm btn--outline" type="button" data-toggle="${esc(g.id)}">${g.active ? "Turn off" : "Turn on"}</button>`}
          <button class="btn btn--sm btn--outline" type="button" data-remove="${esc(g.id)}">Delete</button>
        </div></li>`; }).join("") || `<li class="empty">No links yet.</li>`}</ul>`;
  };
  draw();

  box.addEventListener("submit", async (e) => {
    e.preventDefault();
    const label = box.querySelector("#gl-label").value.trim();
    if (label.length < 2) return toast("Please type a name.", true);
    await busy(e.target.querySelector("button"), async () => {
      const { error } = await sb.from("gate_links").insert({ label });
      if (error) return toast(friendly(error), true);
      await load(); draw(); toast("Link made. Send it on WhatsApp.");
    });
  });
  box.addEventListener("click", async (e) => {
    const b = e.target.closest("button[type=button]");
    if (!b) return;
    const g = rows.find((r) => r.id === (b.dataset.copy || b.dataset.toggle || b.dataset.remove));
    if (!g) return;
    if (b.dataset.copy) {
      try { await navigator.clipboard.writeText(linkOf(g)); toast("Link copied."); } catch { prompt("Copy this link:", linkOf(g)); }
      return;
    }
    if (b.dataset.remove && !confirm(`Delete the link for ${g.label}? It stops working at once.`)) return;
    await busy(b, async () => {
      const q = sb.from("gate_links");
      const { error } = b.dataset.remove ? await q.delete().eq("id", g.id) : await q.update({ active: !g.active }).eq("id", g.id);
      if (error) return toast(friendly(error), true);
      await load();
      toast(b.dataset.remove ? "Deleted." : g.active ? "Link turned off." : "Link turned on.");
    });
    draw();
  });
}
