/* =========================================================
   PBFA admin panel
   Security note: everything here is convenience UI. The real protection
   is in the database (Row Level Security + storage policies, see
   supabase/schema.sql): a non-admin, or an admin without 2-step
   verification, cannot change anything even with modified code.
   ========================================================= */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../assets/js/config.js";
import { mediaUrl } from "../assets/js/lib/content.js";
import { renderMembers } from "./members.js";
import { renderPasses } from "./passes.js";
import { renderGate, stopGate } from "./gate.js";
import { renderGateLinks } from "./gate-links.js";
import { renderMessages } from "./messages.js";

/* ---------- tiny helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
const adminSrc = (p) => (p && p.startsWith("assets/") ? `../${p}` : mediaUrl(p));
const isStoragePath = (p) => typeof p === "string" && /^[a-z]+\/[0-9a-f-]{36}(-thumb)?\.(webp|jpg|png)$/.test(p);
const today = () => new Date().toISOString().slice(0, 10);

function show(view) {
  $$("[data-view]").forEach((v) => (v.hidden = v.dataset.view !== view));
  const first = $(`[data-view="${view}"] input:not([type=hidden])`);
  if (first) setTimeout(() => first.focus(), 30);
}
function msg(form, text, ok = false) {
  const el = $(".form-msg", form);
  el.textContent = text || "";
  el.classList.toggle("ok", ok);
}
let toastTimer;
function toast(text, isError = false) {
  const t = $(".toast");
  t.textContent = text;
  t.classList.toggle("is-error", isError);
  t.classList.add("is-on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("is-on"), isError ? 6000 : 3000);
}
function friendly(err) {
  const m = (err && (err.message || err.error_description)) || String(err || "");
  if (/row-level security|permission denied|42501|not authorized/i.test(m)) return "Permission denied. Please sign out and sign in again with your 2-step code.";
  if (/check constraint|violates/i.test(m)) return "Something is not valid – text may be too long, or a link does not start with https://";
  if (/JWT|expired|session/i.test(m)) return "Your session expired. Please sign in again.";
  if (/Failed to fetch|NetworkError/i.test(m)) return "No internet connection. Please try again.";
  return m || "Something went wrong.";
}
async function busy(btn, fn) {
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = "Please wait…";
  try { return await fn(); } finally { btn.disabled = false; btn.innerHTML = label; }
}

/* ---------- start ---------- */
const state = { user: null, role: null, factorId: null, tab: "events", lockUntil: 0, fails: 0 };
const hash = new URLSearchParams(location.hash.slice(1));
const linkType = hash.get("type");                  // "invite" | "recovery" | null
const linkError = hash.get("error_description");
let sb; // Supabase client

/* Called once, at the very end of this file, after everything is defined. */
function boot() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !window.supabase) show("setup");
  else init();
}

function init() {
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit" },
  });
  wireAuthForms();
  route().catch((e) => { toast(friendly(e), true); show("login"); });
}

async function route() {
  const { data: { session } } = await sb.auth.getSession();
  if (linkError) { show("login"); msg($("#login-form"), `${linkError}. Ask for a new link.`); history.replaceState(null, "", location.pathname); return; }
  if (!session) return show("login");
  state.user = session.user;

  if (linkType === "invite" || linkType === "recovery") {
    history.replaceState(null, "", location.pathname);
    state.pendingPassword = true;
  }
  if (state.pendingPassword) return show("set-password");

  const { data: role, error } = await sb.rpc("my_admin_role");
  if (error) throw error;
  if (!role) return show("not-admin");
  state.role = role;

  const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === "aal2") return openApp();

  const { data: factors } = await sb.auth.mfa.listFactors();
  const totp = (factors?.all || []).filter((f) => f.factor_type === "totp");
  const verified = totp.filter((f) => f.status === "verified");
  if (!verified.length) return startEnroll(totp);
  state.factorId = verified[0].id;
  show("mfa-verify");
}

async function signOut() {
  await sb.auth.signOut().catch(() => {});
  state.user = state.role = null;
  show("login");
}

/* ---------- auth forms ---------- */
function wireAuthForms() {
  document.addEventListener("click", (e) => {
    const go = e.target.closest("[data-go]");
    if (go) show(go.dataset.go);
    if (e.target.closest('[data-action="signout"]')) signOut();
  });

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const wait = Math.ceil((state.lockUntil - Date.now()) / 1000);
    if (wait > 0) return msg(f, `Too many attempts. Try again in ${wait} seconds.`);
    const email = $("#login-email").value.trim();
    const password = $("#login-password").value;
    if (!email || !password) return msg(f, "Please enter your e-mail and password.");
    await busy($("button[type=submit]", f), async () => {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error && /fetch|network|load failed/i.test(error.message || "") || error?.status === 0) {
        return msg(f, "Can’t reach the server. Check your internet connection and try again.");
      }
      if (error) {
        state.fails += 1;
        if (state.fails >= 5) { state.lockUntil = Date.now() + 60000 * Math.min(10, state.fails - 4); }
        return msg(f, /rate|too many/i.test(error.message) ? "Too many attempts. Please wait a few minutes." : "Wrong e-mail or password.");
      }
      state.fails = 0;
      $("#login-password").value = "";
      msg(f, "");
      await route();
    });
  });

  $("#reset-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const email = $("#reset-email").value.trim();
    if (!email) return msg(f, "Please enter your e-mail.");
    await busy($("button[type=submit]", f), async () => {
      await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      // Same answer whether or not the e-mail exists (don't reveal who is an admin)
      msg(f, "If this e-mail belongs to an admin, a reset link has been sent. Check your inbox (and spam).", true);
    });
  });

  $("#password-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const p1 = $("#new-password").value, p2 = $("#new-password2").value;
    if (p1.length < 10) return msg(f, "Use at least 10 characters.");
    if (p1 !== p2) return msg(f, "The two passwords are different.");
    await busy($("button[type=submit]", f), async () => {
      const { error } = await sb.auth.updateUser({ password: p1 });
      if (error) return msg(f, friendly(error));
      state.pendingPassword = false;
      f.reset();
      toast("Password saved.");
      await route();
    });
  });

  $("#enroll-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const code = $("#enroll-code").value.trim();
    if (!/^\d{6}$/.test(code)) return msg(f, "Enter the 6-digit code from the app.");
    await busy($("button[type=submit]", f), async () => {
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: state.factorId, code });
      if (error) return msg(f, "That code didn’t work. Check the time on your phone and try the newest code.");
      f.reset();
      toast("2-step verification is on.");
      await route();
    });
  });

  $("#verify-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const code = $("#verify-code").value.trim();
    if (!/^\d{6}$/.test(code)) return msg(f, "Enter the 6-digit code from the app.");
    await busy($("button[type=submit]", f), async () => {
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: state.factorId, code });
      if (error) return msg(f, /rate|too many/i.test(error.message) ? "Too many attempts. Please wait a minute." : "Wrong code. Try the newest code in the app.");
      f.reset();
      await route();
    });
  });
}

async function startEnroll(existingTotp) {
  // remove half-finished setups from earlier attempts
  for (const f of existingTotp.filter((x) => x.status !== "verified")) await sb.auth.mfa.unenroll({ factorId: f.id });
  const { data, error } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: `PBFA ${Date.now()}` });
  if (error) { toast(friendly(error), true); return show("login"); }
  state.factorId = data.id;
  $("#qr-img").src = data.totp.qr_code;              // data: URI (SVG) – no external service
  $("#qr-secret").textContent = data.totp.secret;
  show("mfa-enroll");
}

/* ---------- idle sign-out (30 min) ---------- */
let idleTimer;
function resetIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if (state.role) { signOut(); toast("Signed out after 30 minutes of inactivity."); } }, 30 * 60 * 1000);
}
["click", "keydown", "touchstart"].forEach((ev) => document.addEventListener(ev, resetIdle, { passive: true }));

/* =========================================================
   The app
   ========================================================= */
function openApp() {
  show("app");
  $("#who").textContent = `${state.user.email} · ${state.role === "owner" ? "Owner" : "Editor"}`;
  $$("[data-owner-only]").forEach((el) => (el.hidden = state.role !== "owner"));
  resetIdle();
  if (!openApp.wired) {
    openApp.wired = true;
    $(".tabs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-tab]");
      if (b) selectTab(b.dataset.tab);
    });
  }
  selectTab(state.tab);
}

function selectTab(tab) {
  if (tab !== "gate") stopGate(); // switch the camera off when leaving the scanner
  state.tab = tab;
  $$(".tabs [data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
  const main = $("#app-main");
  main.innerHTML = `<p class="muted">Loading…</p>`;
  ({ events: renderList, news: renderList, gallery: renderGallery, admins: renderAdmins, members: () => renderMembers({ sb, state, main, esc, toast, busy, friendly }), passes: () => renderPasses({ sb, state, main, esc, toast, busy, friendly }), gate: () => { renderGate({ sb, state, main, esc, friendly }); if (state.role === "owner") renderGateLinks({ sb, state, main, esc, toast, busy, friendly }); }, messages: () => renderMessages({ sb, state, main, esc, toast, busy, friendly }), backup: renderBackup })[tab](tab);
}

/* ---------- image processing: resize + compress in the browser ---------- */
const ALLOWED = ["image/jpeg", "image/png", "image/webp"];
async function processImage(file) {
  if (!ALLOWED.includes(file.type)) throw new Error(`“${file.name}” is not a JPG, PNG or WebP image.`);
  if (file.size > 25 * 1024 * 1024) throw new Error(`“${file.name}” is larger than 25 MB.`);
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const encode = async (max, quality) => {
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);          // flatten transparency
    ctx.drawImage(bmp, 0, 0, w, h);
    let blob = await new Promise((r) => c.toBlob(r, "image/webp", quality));
    if (!blob || blob.type !== "image/webp") blob = await new Promise((r) => c.toBlob(r, "image/jpeg", quality)); // older Safari
    return { blob, w, h, ext: blob.type === "image/webp" ? "webp" : "jpg" };
  };
  const full = await encode(1600, 0.82);
  const thumb = await encode(600, 0.78);
  bmp.close?.();
  if (full.blob.size > 5 * 1024 * 1024) throw new Error(`“${file.name}” is still too large after compression.`);
  return { full, thumb };
}

async function uploadImage(folder, file) {
  const { full, thumb } = await processImage(file);
  const id = crypto.randomUUID();                               // random name – never the user's file name
  const path = `${folder}/${id}.${full.ext}`;
  const thumbPath = `${folder}/${id}-thumb.${thumb.ext}`;
  const opts = (b) => ({ contentType: b.type, cacheControl: "31536000", upsert: false });
  let r = await sb.storage.from("media").upload(path, full.blob, opts(full.blob));
  if (r.error) throw r.error;
  r = await sb.storage.from("media").upload(thumbPath, thumb.blob, opts(thumb.blob));
  if (r.error) { await sb.storage.from("media").remove([path]); throw r.error; }
  return { path, thumbPath, width: full.w, height: full.h };
}

async function removeFiles(...paths) {
  const list = paths.flat().filter(isStoragePath);
  for (const p of [...list]) if (!p.includes("-thumb")) list.push(p.replace(/\.(webp|jpg|png)$/, "-thumb.$1"));
  if (list.length) await sb.storage.from("media").remove([...new Set(list)]);
}

/* ---------- schemas for events & news ---------- */
const LINK_OPTIONS = [
  ["", "No link"], ["events.html", "Expo & Seminars page"], ["events.html#expo", "Expo 2026"], ["events.html#upcoming", "Upcoming events"],
  ["events.html#seminars", "Seminar timetable"], ["about.html", "About page"], ["membership.html", "Membership page"],
  ["gallery.html", "Gallery page"], ["contact.html", "Contact page"], ["__custom", "Another website (https://…)"],
];
const SCHEMAS = {
  events: {
    title: "Seminars & Events", single: "event", folder: "events", order: { col: "event_date", asc: false },
    preview: "../events.html?preview=1#upcoming",
    intro: "Upcoming events appear on the Expo & Seminars page. Events whose date has passed move to “Previous seminars” automatically.",
    fields: [
      { pair: [{ name: "title_en", label: "Title (English)", required: true, max: 200 }, { name: "title_mr", label: "शीर्षक (मराठी)", max: 200 }] },
      { pair: [{ name: "event_date", label: "Date", type: "date" }, { name: "event_time", label: "Time", max: 40, placeholder: "e.g. 10:00 AM – 2:00 PM" }] },
      { pair: [{ name: "venue_en", label: "Venue (English)", max: 300 }, { name: "venue_mr", label: "स्थळ (मराठी)", max: 300 }] },
      { pair: [{ name: "description_en", label: "Description (English)", type: "textarea", max: 5000 }, { name: "description_mr", label: "माहिती (मराठी)", type: "textarea", max: 5000 }] },
      { name: "poster_path", label: "Poster image", type: "image" },
      { name: "registration_url", label: "Registration link (optional)", type: "url", placeholder: "https://…", hint: "Must start with https://" },
      { name: "status", label: "Status", type: "select", options: [["upcoming", "Upcoming"], ["past", "Past"]] },
      { name: "published", label: "Published – visible on the public website", type: "switch" },
    ],
    meta: (r) => [r.event_date || "No date", r.status === "past" ? "Past" : "Upcoming"],
    thumb: (r) => r.poster_path,
  },
  news: {
    title: "News & Announcements", single: "announcement", folder: "news", order: { col: "news_date", asc: false },
    preview: "../index.html?preview=1#updates-title",
    intro: "The newest 4 published announcements are shown on the home page.",
    fields: [
      { pair: [{ name: "title_en", label: "Headline (English)", required: true, max: 200 }, { name: "title_mr", label: "मथळा (मराठी)", max: 200 }] },
      { pair: [{ name: "body_en", label: "Short text (English)", type: "textarea", max: 2000 }, { name: "body_mr", label: "थोडक्यात (मराठी)", type: "textarea", max: 2000 }] },
      { pair: [{ name: "tag_en", label: "Label (English)", max: 40, placeholder: "e.g. Seminar" }, { name: "tag_mr", label: "लेबल (मराठी)", max: 40, placeholder: "उदा. चर्चासत्र" }] },
      { pair: [{ name: "news_date", label: "Date", type: "date" }, { name: "link_url", label: "When clicked, open…", type: "link" }] },
      { name: "image_path", label: "Picture (optional)", type: "image" },
      { name: "published", label: "Published – visible on the public website", type: "switch" },
    ],
    meta: (r) => [r.news_date || "No date", r.tag_en || ""],
    thumb: (r) => r.image_path,
  },
};

/* ---------- list view (events / news) ---------- */
async function renderList(table) {
  const S = SCHEMAS[table];
  const main = $("#app-main");
  const { data, error } = await sb.from(table).select("*").order(S.order.col, { ascending: S.order.asc, nullsFirst: false }).order("created_at", { ascending: false });
  if (state.tab !== table) return;
  if (error) { main.innerHTML = `<p class="empty">${esc(friendly(error))}</p>`; return; }
  main.innerHTML = `
    <div class="panel-head">
      <div><h1>${esc(S.title)}</h1><p class="muted">${esc(S.intro)}</p></div>
      <div class="row-actions">
        <a class="btn btn--outline btn--sm" href="${S.preview}" target="_blank" rel="noopener">Preview with drafts</a>
        <button class="btn btn--primary" type="button" data-new>+ Add ${esc(S.single)}</button>
      </div>
    </div>
    ${data.length ? `<ul class="item-list">${data.map((r) => `
      <li class="item">
        ${S.thumb(r) ? `<img class="item__thumb" src="${esc(adminSrc(S.thumb(r)))}" alt="" loading="lazy">` : `<span class="item__thumb"></span>`}
        <div>
          <div class="item__title">${esc(r.title_en)}${r.title_mr ? ` <span class="muted">· ${esc(r.title_mr)}</span>` : ""}</div>
          <div class="item__meta">
            <span class="badge ${r.published ? "badge--live" : "badge--draft"}">${r.published ? "Published" : "Draft"}</span>
            ${S.meta(r).filter(Boolean).map((m) => `<span>${esc(m)}</span>`).join(" · ")}
          </div>
        </div>
        <div class="row-actions">
          <button class="btn btn--sm btn--outline" type="button" data-edit="${esc(r.id)}">Edit</button>
          <button class="btn btn--sm btn--outline" type="button" data-toggle="${esc(r.id)}">${r.published ? "Unpublish" : "Publish"}</button>
          <button class="btn btn--sm btn--outline" type="button" data-delete="${esc(r.id)}">Delete</button>
        </div>
      </li>`).join("")}</ul>` : `<p class="empty">Nothing here yet. Click “+ Add ${esc(S.single)}”.</p>`}`;

  const byId = Object.fromEntries(data.map((r) => [r.id, r]));
  main.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.new !== undefined) return openEditor(table, null);
    if (b.dataset.edit) return openEditor(table, byId[b.dataset.edit]);
    if (b.dataset.toggle) {
      const r = byId[b.dataset.toggle];
      await busy(b, async () => {
        const { error } = await sb.from(table).update({ published: !r.published }).eq("id", r.id);
        if (error) return toast(friendly(error), true);
        toast(r.published ? "Moved to drafts." : "Published – now live on the website.");
        renderList(table);
      });
    }
    if (b.dataset.delete) {
      const r = byId[b.dataset.delete];
      if (!confirm(`Delete “${r.title_en}”? This cannot be undone.`)) return;
      await busy(b, async () => {
        const { error } = await sb.from(table).delete().eq("id", r.id);
        if (error) return toast(friendly(error), true);
        await removeFiles(S.thumb(r));
        toast("Deleted.");
        renderList(table);
      });
    }
  };
}

/* ---------- editor dialog ---------- */
function fieldHtml(f, row) {
  const v = row ? row[f.name] : f.type === "date" ? today() : f.name === "status" ? "upcoming" : "";
  const id = `f-${f.name}`;
  const req = f.required ? " required" : "";
  const max = f.max ? ` maxlength="${f.max}"` : "";
  const ph = f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : "";
  const lang = /_mr$/.test(f.name) ? ' lang="mr"' : "";
  const hint = f.hint ? `<small>${esc(f.hint)}</small>` : "";
  const label = `<label for="${id}">${esc(f.label)}${f.required ? ' <span class="req">*</span>' : ""}</label>`;
  switch (f.type) {
    case "textarea": return `<div class="field">${label}<textarea id="${id}" name="${f.name}"${max}${req}${lang} rows="5">${esc(v)}</textarea>${hint}</div>`;
    case "select": return `<div class="field">${label}<select id="${id}" name="${f.name}">${f.options.map(([val, txt]) => `<option value="${val}"${v === val ? " selected" : ""}>${esc(txt)}</option>`).join("")}</select></div>`;
    case "switch": return `<label class="switch"><input type="checkbox" name="${f.name}"${row?.published ? " checked" : ""}> ${esc(f.label)}</label>`;
    case "image": return `<div class="field">${label}<div class="img-field">
        <img id="${id}-preview" alt="" ${v ? `src="${esc(adminSrc(v))}"` : "hidden"}>
        <div><input id="${id}" type="file" name="${f.name}" accept="image/jpeg,image/png,image/webp">
        <small>JPG, PNG or WebP. Large photos are resized automatically.</small>
        ${v ? `<label class="check" style="margin-top:.4rem"><input type="checkbox" name="${f.name}__remove"> Remove current picture</label>` : ""}</div>
      </div></div>`;
    case "link": {
      const known = LINK_OPTIONS.some(([val]) => val === (v || ""));
      const sel = known ? (v || "") : "__custom";
      return `<div class="field">${label}<select id="${id}" name="${f.name}__choice">${LINK_OPTIONS.map(([val, txt]) => `<option value="${val}"${sel === val ? " selected" : ""}>${esc(txt)}</option>`).join("")}</select>
        <input type="url" name="${f.name}__custom" placeholder="https://…" value="${known ? "" : esc(v)}" ${sel === "__custom" ? "" : "hidden"} aria-label="Custom link"></div>`;
    }
    default: return `<div class="field">${label}<input id="${id}" name="${f.name}" type="${f.type === "url" ? "url" : f.type === "date" ? "date" : "text"}" value="${esc(v)}"${max}${req}${ph}${lang}>${hint}</div>`;
  }
}

function openEditor(table, row) {
  const S = SCHEMAS[table];
  const dlg = $("#editor"), form = $("#editor-form");
  $("#editor-title").textContent = `${row ? "Edit" : "Add"} ${S.single}`;
  $("#editor-fields").innerHTML = S.fields.map((f) => (f.pair ? `<div class="pair">${f.pair.map((p) => fieldHtml(p, row)).join("")}</div>` : fieldHtml(f, row))).join("");
  msg(form, "");
  const all = S.fields.flatMap((f) => f.pair || [f]);

  // live preview of a chosen picture + custom link toggle
  form.onchange = (e) => {
    if (e.target.type === "file" && e.target.files[0]) {
      const img = $(`#${e.target.id}-preview`);
      img.src = URL.createObjectURL(e.target.files[0]); img.hidden = false;
    }
    if (e.target.name?.endsWith("__choice")) {
      form.querySelector(`[name="${e.target.name.replace("__choice", "__custom")}"]`).hidden = e.target.value !== "__custom";
    }
  };
  $$("[data-close]", dlg).forEach((b) => (b.onclick = () => dlg.close()));

  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const out = {};
    const oldFiles = [];
    for (const f of all) {
      if (f.type === "switch") { out[f.name] = fd.get(f.name) === "on"; continue; }
      if (f.type === "image") continue;
      if (f.type === "link") {
        const choice = fd.get(`${f.name}__choice`);
        out[f.name] = choice === "__custom" ? String(fd.get(`${f.name}__custom`) || "").trim() || null : choice || null;
        continue;
      }
      const val = String(fd.get(f.name) ?? "").trim();
      out[f.name] = val === "" ? null : val;
    }
    // client-side checks (the database checks again)
    for (const f of all) {
      if (f.required && !out[f.name]) return msg(form, `Please fill in “${f.label}”.`);
      if (f.max && out[f.name] && out[f.name].length > f.max) return msg(form, `“${f.label}” is too long (max ${f.max}).`);
    }
    for (const k of ["registration_url", "link_url"]) {
      if (out[k] && !/^(https:\/\/[^\s<>"]+|[a-z0-9-]+\.html(#[a-z0-9-]+)?)$/.test(out[k])) return msg(form, "Links must start with https://");
      if (k === "registration_url" && out[k] && !out[k].startsWith("https://")) return msg(form, "The registration link must start with https://");
    }

    await busy($('button[type="submit"]', form), async () => {
      try {
        for (const f of all.filter((x) => x.type === "image")) {
          const file = fd.get(f.name);
          const current = row?.[f.name] || null;
          if (file && file.size) {
            msg(form, "Resizing and uploading picture…", true);
            const up = await uploadImage(S.folder, file);
            out[f.name] = up.path;
            if (current) oldFiles.push(current);
          } else if (fd.get(`${f.name}__remove`) === "on") {
            out[f.name] = null;
            if (current) oldFiles.push(current);
          }
        }
        const q = row ? sb.from(table).update(out).eq("id", row.id) : sb.from(table).insert(out);
        const { error } = await q;
        if (error) throw error;
        await removeFiles(oldFiles);
        dlg.close();
        toast(out.published ? "Saved and published." : "Saved as draft.");
        renderList(table);
      } catch (err) {
        msg(form, friendly(err));
      }
    });
  };
  dlg.showModal();
}

/* ---------- gallery manager ---------- */
const CATEGORIES = [["events", "Events & Expo"], ["seminars", "Seminars"], ["cattle", "Cattle"], ["posters", "Posters & Notices"]];

async function renderGallery() {
  const main = $("#app-main");
  const { data, error } = await sb.from("gallery").select("*").order("sort_order").order("created_at");
  if (state.tab !== "gallery") return;
  if (error) { main.innerHTML = `<p class="empty">${esc(friendly(error))}</p>`; return; }

  main.innerHTML = `
    <div class="panel-head">
      <div><h1>Gallery</h1><p class="muted">Photos are resized and compressed automatically before upload.</p></div>
      <a class="btn btn--outline btn--sm" href="../gallery.html?preview=1" target="_blank" rel="noopener">Preview with drafts</a>
    </div>
    <form class="uploader" id="uploader">
      <div class="field"><label for="up-files">Choose photos (you can pick several)</label>
        <input id="up-files" type="file" accept="image/jpeg,image/png,image/webp" multiple required></div>
      <div class="uploader__row">
        <div class="field"><label for="up-cat">Category</label><select id="up-cat">${CATEGORIES.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join("")}</select></div>
        <div class="field"><label for="up-cap-en">Caption (English)</label><input id="up-cap-en" maxlength="300"></div>
        <div class="field"><label for="up-cap-mr">मथळा (मराठी)</label><input id="up-cap-mr" maxlength="300" lang="mr"></div>
      </div>
      <label class="switch"><input type="checkbox" id="up-publish"> Publish immediately (otherwise saved as draft)</label>
      <div class="row-actions"><button class="btn btn--primary" type="submit">Upload</button><span class="progress" aria-live="polite"></span></div>
    </form>
    ${data.length ? `<ul class="g-grid">${data.map((r, i) => `
      <li class="g-card">
        <img src="${esc(adminSrc(r.thumb_path || r.image_path))}" alt="" loading="lazy">
        <div class="g-card__body">
          <div class="g-card__cap">${esc(r.caption_en || r.caption_mr || "(no caption)")}</div>
          <div class="item__meta"><span class="badge ${r.published ? "badge--live" : "badge--draft"}">${r.published ? "Published" : "Draft"}</span><span>${esc((CATEGORIES.find(([v]) => v === r.category) || [, r.category])[1])}</span></div>
          <div class="row-actions">
            <button class="btn btn--sm btn--outline" type="button" data-up="${i}" aria-label="Move earlier" ${i === 0 ? "disabled" : ""}>↑</button>
            <button class="btn btn--sm btn--outline" type="button" data-down="${i}" aria-label="Move later" ${i === data.length - 1 ? "disabled" : ""}>↓</button>
            <button class="btn btn--sm btn--outline" type="button" data-gedit="${i}">Edit</button>
            <button class="btn btn--sm btn--outline" type="button" data-gtoggle="${i}">${r.published ? "Unpublish" : "Publish"}</button>
            <button class="btn btn--sm btn--outline" type="button" data-gdelete="${i}">Delete</button>
          </div>
        </div>
      </li>`).join("")}</ul>` : `<p class="empty">No photos yet.</p>`}`;

  // drag & drop onto the upload box
  const up = $("#uploader");
  ["dragover", "dragenter"].forEach((ev) => up.addEventListener(ev, (e) => { e.preventDefault(); up.classList.add("is-drag"); }));
  ["dragleave", "drop"].forEach((ev) => up.addEventListener(ev, () => up.classList.remove("is-drag")));
  up.addEventListener("drop", (e) => { e.preventDefault(); $("#up-files").files = e.dataTransfer.files; });

  up.addEventListener("submit", async (e) => {
    e.preventDefault();
    const files = [...$("#up-files").files];
    if (!files.length) return toast("Choose at least one photo.", true);
    const progress = $(".progress", up);
    let order = data.length ? Math.max(...data.map((r) => r.sort_order)) + 10 : 10;
    let ok = 0;
    await busy($('button[type="submit"]', up), async () => {
      for (const [n, file] of files.entries()) {
        progress.textContent = `Uploading ${n + 1} of ${files.length}…`;
        try {
          const img = await uploadImage("gallery", file);
          const { error } = await sb.from("gallery").insert({
            image_path: img.path, thumb_path: img.thumbPath, width: img.width, height: img.height,
            caption_en: $("#up-cap-en").value.trim() || null, caption_mr: $("#up-cap-mr").value.trim() || null,
            category: $("#up-cat").value, published: $("#up-publish").checked, sort_order: order,
          });
          if (error) { await removeFiles(img.path); throw error; }
          order += 10; ok += 1;
        } catch (err) { toast(friendly(err), true); }
      }
    });
    progress.textContent = "";
    if (ok) { toast(`${ok} photo${ok > 1 ? "s" : ""} uploaded.`); renderGallery(); }
  });

  main.onclick = async (e) => {
    const b = e.target.closest("button");
    if (!b || b.closest("#uploader")) return;
    const d = b.dataset;
    if (d.up || d.down) {
      const i = Number(d.up ?? d.down), j = d.up !== undefined ? i - 1 : i + 1;
      const list = [...data];
      [list[i], list[j]] = [list[j], list[i]];
      await busy(b, async () => {
        for (const [k, r] of list.entries()) {           // renumber 10, 20, 30… (only changed rows are saved)
          const want = (k + 1) * 10;
          if (r.sort_order !== want) {
            const { error } = await sb.from("gallery").update({ sort_order: want }).eq("id", r.id);
            if (error) return toast(friendly(error), true);
          }
        }
        renderGallery();
      });
    }
    if (d.gtoggle) {
      const r = data[d.gtoggle];
      await busy(b, async () => {
        const { error } = await sb.from("gallery").update({ published: !r.published }).eq("id", r.id);
        if (error) return toast(friendly(error), true);
        toast(r.published ? "Moved to drafts." : "Published.");
        renderGallery();
      });
    }
    if (d.gdelete) {
      const r = data[d.gdelete];
      if (!confirm("Delete this photo? This cannot be undone.")) return;
      await busy(b, async () => {
        const { error } = await sb.from("gallery").delete().eq("id", r.id);
        if (error) return toast(friendly(error), true);
        await removeFiles(r.image_path, r.thumb_path);
        toast("Photo deleted.");
        renderGallery();
      });
    }
    if (d.gedit) editPhoto(data[d.gedit]);
  };
}

function editPhoto(r) {
  const dlg = $("#editor"), form = $("#editor-form");
  $("#editor-title").textContent = "Edit photo";
  $("#editor-fields").innerHTML = `
    <img src="${esc(adminSrc(r.thumb_path || r.image_path))}" alt="" style="max-height:220px;width:auto;border-radius:12px">
    <div class="pair">
      <div class="field"><label for="g-cap-en">Caption (English)</label><input id="g-cap-en" maxlength="300" value="${esc(r.caption_en)}"></div>
      <div class="field"><label for="g-cap-mr">मथळा (मराठी)</label><input id="g-cap-mr" maxlength="300" lang="mr" value="${esc(r.caption_mr)}"></div>
    </div>
    <div class="field"><label for="g-cat">Category</label><select id="g-cat">${CATEGORIES.map(([v, t]) => `<option value="${v}"${r.category === v ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></div>
    <label class="check"><input type="checkbox" id="g-contain"${r.contain ? " checked" : ""}> Show the whole picture (for logos and posters – no cropping)</label>
    <label class="switch"><input type="checkbox" id="g-pub"${r.published ? " checked" : ""}> Published – visible on the public website</label>`;
  msg(form, "");
  form.onchange = null;
  $$("[data-close]", dlg).forEach((b) => (b.onclick = () => dlg.close()));
  form.onsubmit = async (e) => {
    e.preventDefault();
    await busy($('button[type="submit"]', form), async () => {
      const { error } = await sb.from("gallery").update({
        caption_en: $("#g-cap-en").value.trim() || null, caption_mr: $("#g-cap-mr").value.trim() || null,
        category: $("#g-cat").value, contain: $("#g-contain").checked, published: $("#g-pub").checked,
      }).eq("id", r.id);
      if (error) return msg(form, friendly(error));
      dlg.close(); toast("Saved."); renderGallery();
    });
  };
  dlg.showModal();
}

/* ---------- admins (owner only) ---------- */
async function renderAdmins() {
  const main = $("#app-main");
  if (state.role !== "owner") { main.innerHTML = `<p class="empty">Only the owner can manage admins.</p>`; return; }
  const { data, error } = await sb.from("admins").select("user_id,email,role,created_at").order("created_at");
  if (state.tab !== "admins") return;
  if (error) { main.innerHTML = `<p class="empty">${esc(friendly(error))}</p>`; return; }
  main.innerHTML = `
    <div class="panel-head"><div><h1>Admins</h1><p class="muted">Invited people get an e-mail to choose a password, then set up 2-step verification.</p></div></div>
    <form class="uploader" id="invite-form">
      <div class="uploader__row">
        <div class="field"><label for="inv-email">E-mail address</label><input id="inv-email" type="email" required></div>
        <div class="field"><label for="inv-role">Role</label><select id="inv-role"><option value="editor">Editor – manages content</option><option value="owner">Owner – also manages admins</option></select></div>
        <button class="btn btn--primary" type="submit">Send invitation</button>
      </div>
    </form>
    <table class="admins"><thead><tr><th>E-mail</th><th>Role</th><th>Added</th><th></th></tr></thead><tbody>
    ${data.map((a) => `<tr><td>${esc(a.email)}</td><td>${a.role === "owner" ? "Owner" : "Editor"}</td><td>${esc(a.created_at.slice(0, 10))}</td>
      <td>${a.user_id === state.user.id ? '<span class="muted">You</span>' : `<button class="btn btn--sm btn--outline" type="button" data-remove="${esc(a.user_id)}" data-email="${esc(a.email)}">Remove</button>`}</td></tr>`).join("")}
    </tbody></table>`;

  const call = async (body) => {
    const { data: res, error: fnErr } = await sb.functions.invoke("admin-users", { body });
    if (res?.error) throw new Error(res.error);
    if (fnErr) {
      let m = fnErr.message;
      try { m = (await fnErr.context.json()).error || m; } catch { /* keep generic */ }
      throw new Error(m);
    }
  };
  $("#invite-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("#inv-email").value.trim();
    if (!email) return;
    await busy($('button[type="submit"]', e.currentTarget), async () => {
      try { await call({ action: "invite", email, role: $("#inv-role").value }); toast(`Invitation sent to ${email}.`); renderAdmins(); }
      catch (err) { toast(friendly(err), true); }
    });
  });
  main.onclick = async (e) => {
    const b = e.target.closest("[data-remove]");
    if (!b) return;
    if (!confirm(`Remove ${b.dataset.email}? They will no longer be able to sign in.`)) return;
    await busy(b, async () => {
      try { await call({ action: "remove", user_id: b.dataset.remove }); toast("Admin removed."); renderAdmins(); }
      catch (err) { toast(friendly(err), true); }
    });
  };
}

/* ---------- backup ---------- */
function renderBackup() {
  const main = $("#app-main");
  main.innerHTML = `
    <div class="panel-head"><div><h1>Backup</h1><p class="muted">Download a copy of all website content. Do this once a month and keep the file safe (e.g. Google Drive).</p></div></div>
    <div class="card-note">
      <p>The backup file contains all events, news and gallery entries (including drafts) and the list of admins. Photos stay in Supabase Storage; the file lists their addresses.</p>
      <button class="btn btn--primary" type="button" id="do-backup">Download backup</button>
    </div>`;
  $("#do-backup").onclick = (e) => busy(e.currentTarget, async () => {
    const out = { exported_at: new Date().toISOString(), site: location.origin };
    for (const t of ["events", "news", "gallery"]) {
      const { data, error } = await sb.from(t).select("*");
      if (error) return toast(friendly(error), true);
      out[t] = data.map((r) => ({ ...r, ...(r.poster_path || r.image_path ? { image_url: mediaUrl(r.poster_path || r.image_path) } : {}) }));
    }
    const { data: admins } = await sb.from("admins").select("email,role,created_at");
    out.admins = admins || [];
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `pbfa-backup-${today()}.json` });
    document.body.appendChild(a); a.click(); a.remove();
    toast("Backup downloaded.");
  });
}

/* ---------- go ---------- */
boot();
