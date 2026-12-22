/* =========================================================
   Admin → Expo passes (owner only): who paid ₹50, and entry check.
   The database enforces who can see this (supabase/expo.sql).
   ========================================================= */
import { membersCsv } from "./members.js";

const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const FILTERS = [
  ["valid", "Paid passes", (p) => p.status === "valid"],
  ["entered", "Entered", (p) => p.status === "valid" && p.checked_in_at],
  ["unpaid", "Not paid", (p) => ["created", "failed"].includes(p.payment_status)],
  ["all", "All", () => true],
];

async function loadPasses(sb) {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from("expo_passes").select("*").order("created_at", { ascending: false }).order("id").range(from, from + 999);
    if (error) throw error;
    all.push(...data);
    if (data.length < 1000) return all;
  }
}

function passesCsv(rows) {
  // reuse the members export format: same escaping, different columns
  return membersCsv(rows.map((r) => ({
    member_no: r.pass_no, name: r.name, mobile: r.mobile, email: "", district: "", taluka_village: r.address, cattle_count: "",
    message: r.checked_in_at ? `Entered ${when(r.checked_in_at)}` : "", payment_status: r.payment_status, razorpay_payment_id: r.razorpay_payment_id,
    paid_at: r.paid_at, status: r.status, admin_note: r.admin_note, mode: r.mode, created_at: r.created_at,
  })));
}

export async function renderPasses({ sb, state, main, esc, toast, busy, friendly }) {
  const active = () => state.tab === "passes";
  if (state.role !== "owner") { main.innerHTML = `<p class="empty">Only the owner can see Expo passes.</p>`; return; }
  let rows;
  try { rows = await loadPasses(sb); } catch (e) {
    if (active()) main.innerHTML = `<p class="empty">${/schema cache|does not exist|42P01/.test(`${e.message} ${e.code}`) ? "Expo passes are not set up yet. Run <code>supabase/expo.sql</code> in Supabase first." : esc(friendly(e))}</p>`;
    return;
  }
  if (!active()) return;
  let filter = "valid", query = "";
  const paid = rows.filter((r) => r.payment_status === "paid" && r.mode === "live");
  main.innerHTML = `
    <div class="panel-head">
      <div><h1>Expo passes</h1><p class="muted">${paid.length} paid live passes · ₹${(paid.reduce((s, r) => s + r.amount_paise, 0) / 100).toLocaleString("en-IN")} collected. At the gate: search the pass number or mobile, then tap “Mark entered”.</p></div>
      <button class="btn btn--outline btn--sm" type="button" data-csv>Download list (Excel)</button>
    </div>
    <div class="uploader" style="border-style:solid">
      <div class="field"><label for="x-search">Search</label><input id="x-search" type="search" placeholder="Pass number, name, mobile or payment number"></div>
      <div class="filters" style="margin:0"></div>
    </div>
    <ul class="item-list" aria-live="polite"></ul>`;
  const bar = main.querySelector(".filters"), list = main.querySelector(".item-list");
  const shown = () => {
    const q = query.trim().toLowerCase();
    return rows.filter(FILTERS.find((f) => f[0] === filter)[2])
      .filter((r) => !q || [r.pass_no, r.name, r.mobile, r.address, r.razorpay_payment_id].some((v) => String(v ?? "").toLowerCase().includes(q)));
  };
  const draw = () => {
    bar.innerHTML = FILTERS.map(([k, label, f]) => `<button class="filter" type="button" data-filter="${k}" aria-pressed="${k === filter}">${label} <small>${rows.filter(f).length}</small></button>`).join("");
    const out = shown();
    list.innerHTML = out.slice(0, 200).map((r) => `
      <li class="item item--member">
        <div>
          <div class="item__title">${esc(r.name)}${r.pass_no ? ` <span class="muted">· ${esc(r.pass_no)}</span>` : ""}</div>
          <div class="item__meta">
            ${r.mode === "test" ? `<span class="badge badge--draft">TEST</span>` : ""}
            <span class="badge ${r.payment_status === "paid" ? "badge--live" : "badge--draft"}">${r.payment_status === "paid" ? `Paid ₹${r.amount_paise / 100}` : r.payment_status === "refunded" ? "Refunded" : "Not paid"}</span>
            ${r.checked_in_at ? `<span class="badge badge--live">Entered ${esc(when(r.checked_in_at))}</span>` : ""}
          </div>
          <div class="item__meta"><a href="tel:+91${esc(r.mobile)}">${esc(r.mobile)}</a><span>${esc(r.address)}</span></div>
          <div class="item__meta"><span>Registered ${esc(when(r.created_at))}</span>${r.razorpay_payment_id ? `<span>${esc(r.razorpay_payment_id)}</span>` : ""}</div>
        </div>
        <div class="row-actions">
          ${r.status === "valid" && !r.checked_in_at ? `<button class="btn btn--sm btn--primary" type="button" data-in="${esc(r.id)}">Mark entered</button>` : ""}
          ${r.checked_in_at ? `<button class="btn btn--sm btn--outline" type="button" data-out="${esc(r.id)}">Undo entry</button>` : ""}
          <button class="btn btn--sm btn--outline" type="button" data-del="${esc(r.id)}">Delete</button>
        </div>
      </li>`).join("") || `<li class="empty">${rows.length ? "Nothing in this list." : "No registrations yet."}</li>`;
    if (out.length > 200) list.insertAdjacentHTML("beforeend", `<li class="empty">Showing the newest 200 of ${out.length}. Use search to find others.</li>`);
  };
  draw();
  main.querySelector("#x-search").addEventListener("input", (e) => { query = e.target.value; draw(); });

  main.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const d = b.dataset;
    if (d.filter) { filter = d.filter; return draw(); }
    if (d.csv !== undefined) {
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([passesCsv(shown())], { type: "text/csv;charset=utf-8" })), download: `pbfa-expo-passes-${new Date().toISOString().slice(0, 10)}.csv` });
      document.body.appendChild(a); a.click(); a.remove();
      return toast("List downloaded. Keep it private.");
    }
    const id = d.in || d.out || d.del;
    const r = rows.find((x) => x.id === id);
    if (!r) return;
    if (d.in || d.out) {
      await busy(b, async () => {
        const { data, error } = await sb.from("expo_passes").update({ checked_in_at: d.in ? new Date().toISOString() : null }).eq("id", id).select("*").single();
        if (error) return toast(friendly(error), true);
        rows = rows.map((x) => (x.id === id ? data : x));
        toast(d.in ? `${r.name} marked as entered.` : "Entry undone.");
      });
      return draw();
    }
    if (d.del) {
      if (!confirm(`Delete ${r.name}’s registration permanently?${r.payment_status === "paid" && r.mode === "live" ? " They have PAID – download the list first." : ""}`)) return;
      await busy(b, async () => {
        const { error } = await sb.from("expo_passes").delete().eq("id", id);
        if (error) return toast(friendly(error), true);
        rows = rows.filter((x) => x.id !== id);
        toast("Deleted.");
      });
      draw();
    }
  };
}
