/* =========================================================
   Admin → Members (owner only): members and payments.
   The database enforces who can see this and what can be changed
   (see supabase/payments.sql); this file is only the screen.
   ========================================================= */
const PAY = { created: "Not paid", paid: "Paid", failed: "Payment failed", refunded: "Refunded" };
const STATUS = { pending: "Not a member yet", approved: "Member", rejected: "Cancelled" };
import { callPayments, isUnpaid, recheckPayments, recheckSummary } from "./recheck.js";

const FILTERS = [
  // Everyone who has paid, even if the database has not given a member number yet
  ["approved", "Members", (m) => m.status !== "rejected" && (m.status === "approved" || m.payment_status === "paid")],
  ["unpaid", "Not paid", (m) => ["created", "failed"].includes(m.payment_status)],
  ["cancelled", "Cancelled", (m) => m.status === "rejected"],
  ["all", "All", () => true],
];
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

/* ₹1,100 covers five years from the day of payment. */
export function validUntil(m) {
  if (m.payment_status !== "paid" || !m.paid_at) return "";
  const d = new Date(m.paid_at);
  d.setFullYear(d.getFullYear() + 5);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export async function loadMembers(sb) {
  const all = [];
  for (let from = 0; ; from += 1000) { // Supabase returns at most 1000 rows at a time
    const { data, error } = await sb.from("members").select("*").order("created_at", { ascending: false }).order("id").range(from, from + 999);
    if (error) throw error;
    all.push(...data);
    if (data.length < 1000) return all;
  }
}

export function whatsappLink(m, group) {
  const text = `नमस्कार ${m.name}, आपल्या PBFA सभासदत्वाची पुष्टी झाली आहे. सभासद क्रमांक: ${m.member_no}\n\n`
    + `Hello ${m.name}, your PBFA membership is confirmed. Member number: ${m.member_no}\n\n`
    + (group ? `WhatsApp ग्रुप / group: ${group}` : "https://pbfamaharashtra.com");
  return `https://wa.me/91${m.mobile}?text=${encodeURIComponent(text)}`;
}

function passMessage(m, link) {
  return `नमस्कार ${m.name}, PBFA सभासद म्हणून आपल्याला PBFA Expo 2026 (25–28 डिसेंबर) मध्ये मोफत प्रवेश आहे. सभासद क्रमांक: ${m.member_no}. आपला पास येथे उघडा:\n${link}\n\n`
    + `Hello ${m.name}, as a PBFA member you enter PBFA Expo 2026 (25–28 December) free. Member number: ${m.member_no}. Open your pass with the link above. It is only for you and valid for one entry – please do not share it.`;
}

export function membersCsv(rows) {
  const cols = [["member_no", "Member number"], ["name", "Name"], ["mobile", "Mobile"], ["email", "E-mail"], ["district", "District"], ["taluka_village", "Taluka / village"],
    ["cattle_count", "Cattle"], ["message", "Message"], ["payment_status", "Payment"], ["razorpay_payment_id", "Payment ID"], ["paid_at", "Paid on"], ["valid_until", "Valid until"], ["status", "Status"],
    ["admin_note", "Note"], ["mode", "Mode"], ["created_at", "Applied on"]];
  const cell = (v) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheets running text as a formula
    return `"${s.replace(/"/g, '""')}"`;
  };
  return "\ufeff" + [cols.map((c) => cell(c[1])), ...rows.map((r) => cols.map((c) => cell(c[0] === "valid_until" ? validUntil(r) : r[c[0]])))].map((l) => l.join(",")).join("\r\n");
}

export async function renderMembers({ sb, state, main, esc, toast, busy, friendly }) {
  const active = () => state.tab === "members";
  if (state.role !== "owner") { main.innerHTML = `<p class="empty">Only the owner can see members.</p>`; return; }
  let rows;
  try { rows = await loadMembers(sb); } catch (e) {
    if (active()) main.innerHTML = `<p class="empty">${/schema cache|does not exist|42P01/.test(`${e.message} ${e.code}`) ? "Members are not set up yet. Run <code>supabase/payments.sql</code> in Supabase first." : esc(friendly(e))}</p>`;
    return;
  }
  if (!active()) return;
  let filter = "approved", query = "", group = null;
  try { group = (await sb.functions.invoke("membership-payment", { body: { action: "group_link" } })).data?.group_link || null; } catch { /* message is sent without the link */ }
  if (!active()) return;

  main.innerHTML = `
    <div class="panel-head">
      <div><h1>Members</h1><p class="muted">Everyone who pays on the website becomes a member automatically. Personal details – please do not share this list.</p></div>
      <div class="row-actions"><button class="btn btn--primary btn--sm" type="button" data-recheck>Check payments</button><button class="btn btn--outline btn--sm" type="button" data-csv>Download list (Excel)</button></div>
    </div>
    <div class="uploader" style="border-style:solid">
      <div class="field"><label for="m-search">Search</label><input id="m-search" type="search" placeholder="Name, mobile, district, member or payment number"></div>
      <div class="filters" style="margin:0"></div>
    </div>
    <p class="empty" data-warn hidden></p>
    <ul class="item-list" aria-live="polite"></ul>`;
  const bar = main.querySelector(".filters"), list = main.querySelector(".item-list"), warn = main.querySelector("[data-warn]");

  const shown = () => {
    const q = query.trim().toLowerCase();
    return rows.filter(FILTERS.find((f) => f[0] === filter)[2])
      .filter((m) => !q || [m.name, m.mobile, m.district, m.taluka_village, m.member_no, m.razorpay_payment_id].some((v) => String(v ?? "").toLowerCase().includes(q)));
  };
  const draw = () => {
    bar.innerHTML = FILTERS.map(([k, label, f]) => `<button class="filter" type="button" data-filter="${k}" aria-pressed="${k === filter}">${label} <small>${rows.filter(f).length}</small></button>`).join("");
    const out = shown();
    const stuck = rows.filter((m) => m.payment_status === "paid" && m.status === "pending").length;
    warn.hidden = !stuck;
    warn.innerHTML = `<strong>${stuck} paid ${stuck === 1 ? "person has" : "people have"} no member number yet.</strong> Run <code>supabase/payments.sql</code> again in Supabase – it is safe and gives them their numbers.`;
    list.innerHTML = out.slice(0, 200).map((m) => `
      <li class="item item--member">
        <div>
          <div class="item__title">${esc(m.name)}${m.member_no ? ` <span class="muted">· ${esc(m.member_no)}</span>` : ""}</div>
          <div class="item__meta">
            ${m.mode === "test" ? `<span class="badge badge--draft">TEST</span>` : ""}
            <span class="badge ${m.payment_status === "paid" ? "badge--live" : "badge--draft"}">${PAY[m.payment_status]}${m.payment_status === "paid" ? ` ₹${(m.amount_paise / 100).toLocaleString("en-IN")}` : ""}</span>
            <span class="badge ${m.status === "approved" ? "badge--live" : "badge--draft"}">${STATUS[m.status]}</span>
            ${m.checked_in_at ? `<span class="badge badge--live">Entered Expo ${esc(when(m.checked_in_at))}${m.checked_in_by ? ` · ${esc(m.checked_in_by)}` : ""}</span>` : ""}
          </div>
          <div class="item__meta"><a href="tel:+91${esc(m.mobile)}">${esc(m.mobile)}</a><span>${esc([m.taluka_village, m.district].filter(Boolean).join(", "))}</span>${m.email ? `<span>${esc(m.email)}</span>` : ""}${m.cattle_count != null ? `<span>${esc(m.cattle_count)} cattle</span>` : ""}</div>
          <div class="item__meta"><span>Applied ${esc(when(m.created_at))}</span>${validUntil(m) ? `<span>Valid until ${esc(validUntil(m))}</span>` : ""}${m.razorpay_payment_id ? `<span>${esc(m.razorpay_payment_id)}</span>` : ""}${m.whatsapp_sent_at ? `<span>WhatsApp opened ${esc(when(m.whatsapp_sent_at))}</span>` : ""}</div>
          ${m.message ? `<p class="muted" style="margin:.4rem 0 0">${esc(m.message)}</p>` : ""}
        </div>
        <div class="row-actions">
          ${m.status === "approved" ? `<a class="btn btn--sm btn--dark" href="${esc(whatsappLink(m, group))}" target="_blank" rel="noopener" data-wa="${esc(m.id)}">Send group link</a>
          <button class="btn btn--sm btn--dark" type="button" data-send="${esc(m.id)}">Send free pass</button>` : ""}
          ${m.checked_in_at ? `<button class="btn btn--sm btn--outline" type="button" data-out="${esc(m.id)}">Undo entry</button>` : ""}
          <button class="btn btn--sm btn--outline" type="button" data-del="${esc(m.id)}">Delete</button>
        </div>
      </li>`).join("") || `<li class="empty">${rows.length ? "Nothing in this list." : "No applications yet."}</li>`;
    if (out.length > 200) list.insertAdjacentHTML("beforeend", `<li class="empty">Showing the newest 200 of ${out.length}. Use search to find others.</li>`);
  };
  draw();

  main.querySelector("#m-search").addEventListener("input", (e) => { query = e.target.value; draw(); });
  const save = async (id, patch) => {
    const { data, error } = await sb.from("members").update(patch).eq("id", id).select("*").single();
    if (error) { toast(friendly(error), true); return null; }
    rows = rows.map((r) => (r.id === id ? data : r));
    return data;
  };

  main.onclick = async (e) => {
    const b = e.target.closest("button, a[data-wa]");
    if (!b) return;
    const d = b.dataset;
    if (d.filter) { filter = d.filter; return draw(); }
    if (d.csv !== undefined) {
      const a = Object.assign(document.createElement("a"), {
        href: URL.createObjectURL(new Blob([membersCsv(shown())], { type: "text/csv;charset=utf-8" })), download: `pbfa-members-${new Date().toISOString().slice(0, 10)}.csv`,
      });
      document.body.appendChild(a); a.click(); a.remove();
      return toast("List downloaded. Keep it private.");
    }
    if (d.recheck !== undefined) {
      await busy(b, async () => {
        try {
          const result = await recheckPayments(sb, "members", rows, (text) => { b.textContent = text; });
          if (result.paid.length) { rows = await loadMembers(sb); filter = "approved"; }
          toast(recheckSummary(result), result.errors > 0);
        } catch (err) { toast(friendly(err), true); }
      });
      if (active()) draw();
      return;
    }
    if (d.wa) { if (await save(d.wa, { whatsapp_sent_at: new Date().toISOString() })) draw(); return; }
    const m = rows.find((r) => r.id === (d.del || d.send || d.out));
    if (!m) return;
    if (d.send) {
      const win = window.open("", "_blank"); // opened now, or the browser blocks it after the wait
      await busy(b, async () => {
        try {
          const { link } = await callPayments(sb, { action: "pass_link", table: "members", id: m.id });
          if (!link.includes("/membership#")) throw new Error("Please update the membership-payment function in Supabase first.");
          const url = `https://wa.me/91${m.mobile}?text=${encodeURIComponent(passMessage(m, link))}`;
          if (win) win.location.href = url; else location.href = url;
          await save(m.id, { whatsapp_sent_at: new Date().toISOString() });
        } catch (err) { win?.close(); toast(friendly(err), true); }
      });
      return draw();
    }
    if (d.out) {
      await busy(b, async () => { if (await save(m.id, { checked_in_at: null })) toast("Entry undone."); });
      return draw();
    }
    if (d.del) {
      if (!confirm(`Delete ${m.name}’s record permanently? This cannot be undone.${m.payment_status === "paid" && m.mode === "live" ? " They have PAID – download the list first." : isUnpaid(m) ? " Tap “Check payments” first – they may have paid." : ""}`)) return;
      await busy(b, async () => {
        const { error } = await sb.from("members").delete().eq("id", m.id);
        if (error) return toast(friendly(error), true);
        rows = rows.filter((r) => r.id !== m.id);
        toast("Deleted.");
      });
      draw();
    }
  };
}
