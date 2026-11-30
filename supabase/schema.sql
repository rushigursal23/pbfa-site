-- =====================================================================
-- PBFA website – database, security rules and photo storage
-- Run ONCE in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- Safe to re-run: it uses "if not exists" / "or replace" where possible.
--
-- Security model
--   • Public visitors (anon role): may READ published rows only. Nothing else.
--   • Admins: listed in public.admins AND signed in with 2-step verification
--     (session level "aal2"). Only they may add / edit / delete.
--   • Owner: an admin with role 'owner'. Only owners manage other admins.
--   All of this is enforced by Postgres Row Level Security, not by the UI.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- Admins ----------
create table if not exists public.admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  email      text not null,
  role       text not null default 'editor' check (role in ('owner', 'editor')),
  created_at timestamptz not null default now()
);

-- Helper checks used by every policy. SECURITY DEFINER so they can read
-- public.admins regardless of the caller's own permissions.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid())
     and coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid() and role = 'owner')
     and coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

-- Lets the admin panel know whether a signed-in user is an admin at all
-- (before 2FA is completed), without revealing anything else.
create or replace function public.my_admin_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.admins where user_id = auth.uid();
$$;

revoke all on function public.is_admin(), public.is_owner(), public.my_admin_role() from public;
grant execute on function public.is_admin(), public.is_owner(), public.my_admin_role() to anon, authenticated;

-- Never allow the last owner to be removed or demoted.
create or replace function public.protect_last_owner() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (tg_op = 'DELETE' and old.role = 'owner')
     or (tg_op = 'UPDATE' and old.role = 'owner' and new.role <> 'owner') then
    if (select count(*) from public.admins where role = 'owner' and user_id <> old.user_id) = 0 then
      raise exception 'There must always be at least one owner.';
    end if;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists admins_protect_last_owner on public.admins;
create trigger admins_protect_last_owner before update or delete on public.admins
  for each row execute function public.protect_last_owner();

-- ---------- Shared: updated_at / updated_by ----------
create or replace function public.touch_row() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

-- ---------- Events / seminars ----------
create table if not exists public.events (
  id               uuid primary key default gen_random_uuid(),
  title_en         text not null check (char_length(title_en) between 1 and 200),
  title_mr         text check (char_length(title_mr) <= 200),
  description_en   text check (char_length(description_en) <= 5000),
  description_mr   text check (char_length(description_mr) <= 5000),
  venue_en         text check (char_length(venue_en) <= 300),
  venue_mr         text check (char_length(venue_mr) <= 300),
  event_date       date,
  event_time       text check (char_length(event_time) <= 40),
  poster_path      text check (char_length(poster_path) <= 300),
  registration_url text check (registration_url is null or registration_url ~ '^https://[^\s<>"]+$'),
  status           text not null default 'upcoming' check (status in ('upcoming', 'past')),
  published        boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  updated_by       uuid
);

-- ---------- News / announcements ----------
create table if not exists public.news (
  id          uuid primary key default gen_random_uuid(),
  title_en    text not null check (char_length(title_en) between 1 and 200),
  title_mr    text check (char_length(title_mr) <= 200),
  body_en     text check (char_length(body_en) <= 2000),
  body_mr     text check (char_length(body_mr) <= 2000),
  tag_en      text check (char_length(tag_en) <= 40),
  tag_mr      text check (char_length(tag_mr) <= 40),
  -- either a page on this site (e.g. events.html#expo) or an https:// link
  link_url    text check (link_url is null or link_url ~ '^(https://[^\s<>"]+|[a-z0-9-]+\.html(#[a-z0-9-]+)?)$'),
  image_path  text check (char_length(image_path) <= 300),
  news_date   date default current_date,
  published   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);

-- ---------- Gallery ----------
create table if not exists public.gallery (
  id          uuid primary key default gen_random_uuid(),
  image_path  text not null check (char_length(image_path) <= 300),
  thumb_path  text check (char_length(thumb_path) <= 300),
  width       int check (width between 1 and 10000),
  height      int check (height between 1 and 10000),
  caption_en  text check (char_length(caption_en) <= 300),
  caption_mr  text check (char_length(caption_mr) <= 300),
  category    text not null default 'events' check (category in ('posters', 'seminars', 'cattle', 'events')),
  contain     boolean not null default false,      -- show whole image (logos/posters) instead of cropping
  sort_order  int not null default 0,
  published   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);

do $$ declare t text; begin
  foreach t in array array['events', 'news', 'gallery'] loop
    execute format('drop trigger if exists %1$s_touch on public.%1$s', t);
    execute format('create trigger %1$s_touch before insert or update on public.%1$s for each row execute function public.touch_row()', t);
  end loop;
end $$;

-- ---------- Row Level Security ----------
alter table public.admins  enable row level security;
alter table public.events  enable row level security;
alter table public.news    enable row level security;
alter table public.gallery enable row level security;

-- Table privileges. Newer Supabase projects do NOT grant these automatically.
-- They only open the door; the RLS policies below decide which ROWS each role sees.
grant usage on schema public to anon, authenticated;
grant select on public.events, public.news, public.gallery to anon, authenticated;
grant insert, update, delete on public.events, public.news, public.gallery to authenticated;
grant select, update, delete on public.admins to authenticated;

-- Defence in depth: the public role can never write, whatever the policies say.
revoke insert, update, delete, truncate on public.admins, public.events, public.news, public.gallery from anon;
revoke all on public.admins from anon;

do $$ declare t text; begin
  foreach t in array array['events', 'news', 'gallery'] loop
    execute format('drop policy if exists "%1$s: read published" on public.%1$s', t);
    execute format('drop policy if exists "%1$s: admins insert" on public.%1$s', t);
    execute format('drop policy if exists "%1$s: admins update" on public.%1$s', t);
    execute format('drop policy if exists "%1$s: admins delete" on public.%1$s', t);
    execute format('create policy "%1$s: read published" on public.%1$s for select to anon, authenticated using (published or public.is_admin())', t);
    execute format('create policy "%1$s: admins insert" on public.%1$s for insert to authenticated with check (public.is_admin())', t);
    execute format('create policy "%1$s: admins update" on public.%1$s for update to authenticated using (public.is_admin()) with check (public.is_admin())', t);
    execute format('create policy "%1$s: admins delete" on public.%1$s for delete to authenticated using (public.is_admin())', t);
  end loop;
end $$;

drop policy if exists "admins: admins read" on public.admins;
drop policy if exists "admins: owner update" on public.admins;
drop policy if exists "admins: owner delete" on public.admins;
create policy "admins: admins read"   on public.admins for select to authenticated using (public.is_admin());
create policy "admins: owner update"  on public.admins for update to authenticated using (public.is_owner()) with check (public.is_owner());
create policy "admins: owner delete"  on public.admins for delete to authenticated using (public.is_owner() and user_id <> auth.uid());
-- New admins are added only by the "admin-users" Edge Function (it creates the login too).

-- ---------- Photo storage ----------
-- Public bucket = images can be shown on the website. Listing files is NOT allowed
-- (no select policy), uploads are limited to 5 MB and JPG / PNG / WebP only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "media: admins upload" on storage.objects;
drop policy if exists "media: admins update" on storage.objects;
drop policy if exists "media: admins delete" on storage.objects;
create policy "media: admins upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and public.is_admin()
              and name ~ '^(events|news|gallery)/[0-9a-f-]{36}(-thumb)?\.(webp|jpg|png)$');
create policy "media: admins update" on storage.objects for update to authenticated
  using (bucket_id = 'media' and public.is_admin());
create policy "media: admins delete" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and public.is_admin());

-- ---------- Starting content (copied from the old data files) ----------
-- Only inserted when the tables are empty, so re-running never duplicates.
insert into public.news (title_en, title_mr, body_en, body_mr, tag_en, tag_mr, link_url, image_path, news_date, published)
select * from (values
  ('PBFA International Dairy & Agri Expo – 25 to 28 December 2026', 'PBFA International Dairy & Agri Expo – 25 ते 28 डिसेंबर 2026',
   'Nature Delight Dairy, Kalas, Indapur (Pune)', 'नेचर डिलाईट डेअरी, कळस, इंदापूर (पुणे)', 'Expo 2026', 'एक्स्पो 2026',
   'events.html#expo', null, date '2026-11-03', true),
  ('Monthly seminar timetable: October – December', 'मासिक चर्चासत्र वेळापत्रक: ऑक्टोबर – डिसेंबर',
   '12 districts across Maharashtra', 'महाराष्ट्रातील 12 जिल्हे', 'Seminars', 'चर्चासत्रे',
   'events.html#seminars', 'assets/images/posters/seminar-timetable-en-480.jpg', date '2026-11-02', true),
  ('PBFA Chhatrapati Sambhajinagar District', 'PBFA छत्रपती संभाजीनगर जिल्हा',
   'District office-bearers and contacts', 'जिल्हा पदाधिकारी व संपर्क', 'District chapter', 'जिल्हा कार्यकारिणी',
   'about.html#district', 'assets/images/posters/sambhajinagar-district-poster-480.jpg', date '2026-11-01', true)
) v
where not exists (select 1 from public.news);

insert into public.gallery (image_path, thumb_path, width, height, caption_en, caption_mr, category, contain, sort_order, published)
select * from (values
  ('assets/images/posters/sambhajinagar-district-poster.jpg', 'assets/images/posters/sambhajinagar-district-poster-480.jpg', 853, 1280,
   'PBFA Chhatrapati Sambhajinagar District – key objectives & contacts', 'PBFA छत्रपती संभाजीनगर जिल्हा – प्रमुख उद्दिष्टे व संपर्क', 'posters', false, 10, true),
  ('assets/images/posters/seminar-timetable-mr.jpg', 'assets/images/posters/seminar-timetable-mr-480.jpg', 793, 992,
   'Monthly seminar timetable (Marathi)', 'PBFA मासिक चर्चासत्र वेळापत्रक', 'posters', false, 20, true),
  ('assets/images/posters/seminar-timetable-en.jpg', 'assets/images/posters/seminar-timetable-en-480.jpg', 793, 992,
   'PBFA Monthly Seminar Timetable', 'PBFA Monthly Seminar Timetable (इंग्रजी)', 'posters', false, 30, true),
  ('assets/images/logos/pbfa-logo-640.png', 'assets/images/logos/pbfa-logo-320.png', 640, 785,
   'Official PBFA emblem', 'PBFA अधिकृत बोधचिन्ह', 'posters', true, 40, true)
) v
where not exists (select 1 from public.gallery);
