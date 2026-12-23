-- =====================================================================
-- PBFA – Private scan links for gate staff (no admin login needed)
-- Run ONCE in Supabase (SQL Editor → New query → paste → Run),
-- after gate-and-contact.sql. Safe to re-run – then run member-pass.sql again,
-- which replaces gate_decide() below with one that also accepts members.
--
--   • An owner makes one link per person in Admin → Gate scan.
--   • A link can only check a pass and mark the entry. It cannot list
--     visitors, or see mobile numbers, addresses or payments.
--   • The owner can turn a link off at any moment. All links stop
--     working by themselves after the Expo (28 Dec 2026).
-- =====================================================================

create table if not exists public.gate_links (
  id           uuid primary key default gen_random_uuid(),
  label        text not null check (char_length(label) between 2 and 60),
  token        text not null unique default replace(gen_random_uuid()::text, '-', ''),
  active       boolean not null default true,
  expires_at   timestamptz not null default '2026-12-29 00:00:00+05:30',
  entries      int not null default 0,
  last_used_at timestamptz,
  created_at   timestamptz not null default now()
);
alter table public.gate_links enable row level security;
revoke all on public.gate_links from anon, authenticated;
grant select, delete on public.gate_links to authenticated;
grant insert (label) on public.gate_links to authenticated;
grant update (active) on public.gate_links to authenticated;

drop policy if exists "gate_links: owner read" on public.gate_links;
drop policy if exists "gate_links: owner insert" on public.gate_links;
drop policy if exists "gate_links: owner update" on public.gate_links;
drop policy if exists "gate_links: owner delete" on public.gate_links;
create policy "gate_links: owner read"   on public.gate_links for select to authenticated using (public.is_owner());
create policy "gate_links: owner insert" on public.gate_links for insert to authenticated with check (public.is_owner());
create policy "gate_links: owner update" on public.gate_links for update to authenticated using (public.is_owner()) with check (public.is_owner());
create policy "gate_links: owner delete" on public.gate_links for delete to authenticated using (public.is_owner());

-- Which gate let the visitor in
alter table public.expo_passes add column if not exists checked_in_by text check (char_length(checked_in_by) <= 60);

-- ---------- The decision, shared by admins and gate staff ----------
-- Not callable from outside. "for update" makes two gates scanning the same
-- pass at the same moment take turns, so only one of them gets "ok".
-- One pass = one entry for the whole Expo. Scans before 25 December are tests:
-- they block the pass only for that day and never use up the real entry.
create or replace function public.gate_decide(p_code text, p_mark boolean, p_by text, p_last4 text, p_need_last4 boolean) returns json
language plpgsql security definer set search_path = public as $$
declare
  v public.expo_passes;
  code text := regexp_replace(upper(trim(coalesce(p_code, ''))), '^PBFA:', '');
  today date := (now() at time zone 'Asia/Kolkata')::date;
  expo_start constant timestamptz := '2026-12-25 00:00:00+05:30';
begin
  if code ~ '^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$' then
    select * into v from public.expo_passes where id = code::uuid for update;
  else
    select * into v from public.expo_passes where pass_no = code for update;
    -- A typed number is easy to guess, so gate staff must also give the mobile's last 4 digits.
    if v.id is not null and p_need_last4 and right(v.mobile, 4) is distinct from trim(coalesce(p_last4, '')) then
      return json_build_object('result', 'not_found');
    end if;
  end if;

  if v.id is null then
    return json_build_object('result', 'not_found');
  end if;
  if v.status <> 'valid' or v.payment_status <> 'paid' then
    return json_build_object('result', 'invalid', 'pass_no', v.pass_no, 'name', v.name, 'status', v.status, 'payment', v.payment_status);
  end if;
  if v.checked_in_at >= expo_start or (v.checked_in_at at time zone 'Asia/Kolkata')::date = today then
    return json_build_object('result', 'already', 'pass_no', v.pass_no, 'name', v.name, 'address', v.address, 'mode', v.mode,
                             'entered_at', v.checked_in_at, 'entered_by', v.checked_in_by);
  end if;
  if p_mark then
    update public.expo_passes set checked_in_at = now(), checked_in_by = p_by where id = v.id;
  end if;
  return json_build_object('result', 'ok', 'pass_no', v.pass_no, 'name', v.name, 'address', v.address, 'mode', v.mode,
                           'entered_before', v.checked_in_at);
end $$;
revoke all on function public.gate_decide(text, boolean, text, text, boolean) from public, anon, authenticated;

-- ---------- Admins (signed in with 2-step verification) ----------
create or replace function public.gate_check(p_code text, p_mark boolean default true) returns json
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return public.gate_decide(p_code, p_mark, 'Admin', null, false);
end $$;
revoke all on function public.gate_check(text, boolean) from public, anon;
grant execute on function public.gate_check(text, boolean) to authenticated;

-- ---------- Gate staff (private link) ----------
-- Without a code it only says whether the link works.
create or replace function public.gate_scan(p_token text, p_code text default null, p_last4 text default null) returns json
language plpgsql security definer set search_path = public as $$
declare
  g public.gate_links;
  r json;
begin
  select * into g from public.gate_links where token = coalesce(p_token, '') and active and expires_at > now();
  if g.id is null then
    return json_build_object('result', 'link_off');
  end if;
  if p_code is null then
    return json_build_object('result', 'ready', 'label', g.label);
  end if;
  r := public.gate_decide(p_code, true, g.label, p_last4, true);
  if r->>'result' = 'ok' then
    update public.gate_links set entries = entries + 1, last_used_at = now() where id = g.id;
  end if;
  return (r::jsonb - 'address')::json; -- staff need the name and number only
end $$;
revoke all on function public.gate_scan(text, text, text) from public;
grant execute on function public.gate_scan(text, text, text) to anon, authenticated;
