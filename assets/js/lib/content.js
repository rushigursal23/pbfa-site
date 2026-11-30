/* =========================================================
   Content loader for the PUBLIC pages.
   - Reads published events / news / gallery from Supabase (read-only REST,
     no library needed, ~0 KB extra).
   - Falls back to the built-in data files when Supabase is not configured,
     unreachable, slow (>4 s) or empty – so the site never shows blank.
   - Preview mode (?preview=1): if an admin is signed in on this browser,
     their session is used so drafts are shown too (the database decides).
   ========================================================= */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../config.js";
import { news as fallbackNews } from "../data/news.js";
import { gallery as fallbackGallery } from "../data/gallery.js";
import { pastSeminars as fallbackPastSeminars } from "../data/events.js";

export const backendEnabled = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
export const previewMode = new URLSearchParams(location.search).get("preview") === "1";

/** Public URL for an image path stored in the DB (site asset or storage object). */
export function mediaUrl(path) {
  if (!path) return "";
  if (/^assets\//.test(path)) return path;                              // bundled with the site
  if (!backendEnabled || !/^[a-z]+\/[0-9a-f-]{36}(-thumb)?\.(webp|jpg|png)$/.test(path)) return "";
  return `${SUPABASE_URL}/storage/v1/object/public/media/${path}`;
}

/** Signed-in admin session saved by the admin panel (only used in preview mode). */
function adminAccessToken() {
  try {
    const ref = new URL(SUPABASE_URL).hostname.split(".")[0];
    const raw = localStorage.getItem(`sb-${ref}-auth-token`);
    const token = raw && JSON.parse(raw)?.access_token;
    return typeof token === "string" ? token : null;
  } catch { return null; }
}

async function select(table, query) {
  if (!backendEnabled) return null;
  const headers = { apikey: SUPABASE_ANON_KEY, Accept: "application/json" };
  if (previewMode) {
    const t = adminAccessToken();
    if (t) headers.Authorization = `Bearer ${t}`;
  }
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${query}`, { headers, signal: ctrl.signal, credentials: "omit" });
    clearTimeout(timer);
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) ? rows : null;
  } catch { return null; }
}

const pair = (en, mr) => ({ en: en || "", mr: mr || en || "" });
const isHttps = (u) => typeof u === "string" && /^https:\/\/[^\s<>"]+$/.test(u);
const isInternal = (u) => typeof u === "string" && /^[a-z0-9-]+\.html(#[a-z0-9-]+)?$/.test(u);

// Published only, unless an admin previews (then RLS also returns drafts).
const pubFilter = () => (previewMode ? "" : "&published=eq.true");

/* ---------- News ---------- */
export async function getNews(limit = 6) {
  const rows = await select("news", `select=*${pubFilter()}&order=news_date.desc,created_at.desc&limit=${limit}`);
  if (!rows || !rows.length) return { items: fallbackNews, source: "fallback" };
  return {
    source: "db",
    items: rows.map((r) => ({
      href: isInternal(r.link_url) || isHttps(r.link_url) ? r.link_url : null,
      external: isHttps(r.link_url),
      thumb: mediaUrl(r.image_path) || null,
      tag: pair(r.tag_en, r.tag_mr),
      title: pair(r.title_en, r.title_mr),
      text: pair(r.body_en, r.body_mr),
      draft: !r.published,
    })),
  };
}

/* ---------- Gallery ---------- */
export async function getGallery() {
  const rows = await select("gallery", `select=*${pubFilter()}&order=sort_order.asc,created_at.asc`);
  if (!rows || !rows.length) return { items: fallbackGallery, source: "fallback" };
  return {
    source: "db",
    items: rows
      .map((r) => ({
        category: r.category,
        src: mediaUrl(r.image_path),
        thumb: mediaUrl(r.thumb_path) || mediaUrl(r.image_path),
        width: r.width, height: r.height,
        contain: r.contain,
        caption: pair(r.caption_en, r.caption_mr),
        draft: !r.published,
      }))
      .filter((g) => g.src),
  };
}

/* ---------- Events / seminars ---------- */
export async function getEvents() {
  const rows = await select("events", `select=*${pubFilter()}&order=event_date.asc.nullslast`);
  if (!rows) return { upcoming: [], past: fallbackPastSeminars, source: "fallback" };
  const today = new Date().toISOString().slice(0, 10);
  const items = rows.map((r) => ({
    id: r.id,
    title: pair(r.title_en, r.title_mr),
    description: pair(r.description_en, r.description_mr),
    venue: pair(r.venue_en, r.venue_mr),
    date: r.event_date,
    time: r.event_time || "",
    poster: mediaUrl(r.poster_path),
    registration: isHttps(r.registration_url) ? r.registration_url : null,
    // an "upcoming" event whose date has passed is shown as past automatically
    isPast: r.status === "past" || (r.event_date && r.event_date < today),
    draft: !r.published,
  }));
  return {
    source: "db",
    upcoming: items.filter((e) => !e.isPast),
    past: items.filter((e) => e.isPast).reverse(),
  };
}
