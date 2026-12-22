/* Admin → Messages (owner only): what visitors sent through the contact form. */
const when = (iso) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export async function renderMessages({ sb, state, main, esc, toast, busy, friendly }) {
  if (state.role !== "owner") { main.innerHTML = `<p class="empty">Only the owner can read messages.</p>`; return; }
  const { data, error } = await sb.from("contact_messages").select("*").order("created_at", { ascending: false }).limit(500);
  if (state.tab !== "messages") return;
  if (error) {
    main.innerHTML = `<p class="empty">${/schema cache|does not exist|42P01/.test(`${error.message} ${error.code}`) ? "Messages are not set up yet. Run <code>supabase/gate-and-contact.sql</code> in Supabase first." : esc(friendly(error))}</p>`;
    return;
  }
  let rows = data;
  const draw = () => {
    main.innerHTML = `
      <div class="panel-head"><div><h1>Messages</h1><p class="muted">${rows.filter((r) => !r.is_read).length} unread · from the Contact page</p></div></div>
      <ul class="item-list">${rows.map((r) => `
        <li class="item item--member" style="${r.is_read ? "" : "border-color:var(--saffron-500)"}">
          <div>
            <div class="item__title">${esc(r.name)} <span class="muted">· ${esc(r.topic || "General")}</span></div>
            <div class="item__meta"><a href="tel:+91${esc(r.mobile)}">${esc(r.mobile)}</a>${r.email ? `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ""}<span>${esc(when(r.created_at))}</span>${r.is_read ? "" : `<span class="badge badge--draft">New</span>`}</div>
            <p style="margin:.5rem 0 0;white-space:pre-line">${esc(r.message)}</p>
          </div>
          <div class="row-actions">
            <a class="btn btn--sm btn--dark" href="https://wa.me/91${esc(r.mobile)}" target="_blank" rel="noopener">WhatsApp</a>
            <button class="btn btn--sm btn--outline" type="button" data-read="${esc(r.id)}">${r.is_read ? "Mark unread" : "Mark read"}</button>
            <button class="btn btn--sm btn--outline" type="button" data-del="${esc(r.id)}">Delete</button>
          </div>
        </li>`).join("") || `<li class="empty">No messages yet.</li>`}</ul>`;
  };
  draw();
  main.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const id = b.dataset.read || b.dataset.del;
    const r = rows.find((x) => x.id === id);
    if (!r) return;
    if (b.dataset.read) {
      await busy(b, async () => {
        const { error } = await sb.from("contact_messages").update({ is_read: !r.is_read }).eq("id", id);
        if (error) return toast(friendly(error), true);
        r.is_read = !r.is_read;
      });
      return draw();
    }
    if (!confirm(`Delete the message from ${r.name}?`)) return;
    await busy(b, async () => {
      const { error } = await sb.from("contact_messages").delete().eq("id", id);
      if (error) return toast(friendly(error), true);
      rows = rows.filter((x) => x.id !== id);
      toast("Deleted.");
    });
    draw();
  };
}
