-- =====================================================================
-- PBFA – Expo gate check (QR scan) and contact-form messages
-- Run ONCE in Supabase (SQL Editor → New query → paste → Run), after expo.sql.
-- Safe to re-run.
-- =====================================================================

-- ---------- Gate check ----------
-- Any admin (owner or editor) signed in with 2-step verification can scan.
-- They see only what the gate needs: name, pass number, place, entry status.
-- NOTE: gate-links.sql replaces this function (one entry for the whole Expo).
-- If you ever run this file again, run gate-links.sql after it.
create or replace function public.gate_check(p_code text, p_mark boolean default true) returns json
language plpgsql security definer set search_path = public as $$
declare
  v public.expo_passes;
  code text := upper(trim(coalesce(p_code, '')));
  today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  code := regexp_replace(code, '^PBFA:', '');
  if code ~ '^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$' then
    select * into v from public.expo_passes where id = code::uuid;
  else
    select * into v from public.expo_passes where pass_no = code;
  end if;

  if v.id is null then
    return json_build_object('result', 'not_found');
  end if;
  if v.status <> 'valid' or v.payment_status <> 'paid' then
    return json_build_object('result', 'invalid', 'pass_no', v.pass_no, 'name', v.name, 'status', v.status, 'payment', v.payment_status);
  end if;
  if v.checked_in_at is not null and (v.checked_in_at at time zone 'Asia/Kolkata')::date = today then
    return json_build_object('result', 'already', 'pass_no', v.pass_no, 'name', v.name, 'address', v.address, 'mode', v.mode, 'entered_at', v.checked_in_at);
  end if;
  if p_mark then
    update public.expo_passes set checked_in_at = now() where id = v.id
      and (checked_in_at is null or (checked_in_at at time zone 'Asia/Kolkata')::date < today);
  end if;
  return json_build_object('result', 'ok', 'pass_no', v.pass_no, 'name', v.name, 'address', v.address, 'mode', v.mode,
                           'entered_before', v.checked_in_at);
end $$;
revoke all on function public.gate_check(text, boolean) from public, anon;
grant execute on function public.gate_check(text, boolean) to authenticated;

-- ---------- Contact-form messages ----------
-- Written only by the "membership-payment" Edge Function; read by owners.
create table if not exists public.contact_messages (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 2 and 120),
  mobile      text not null check (mobile ~ '^[6-9][0-9]{9}$'),
  email       text check (char_length(email) <= 200),
  topic       text check (char_length(topic) <= 40),
  message     text not null check (char_length(message) between 2 and 3000),
  is_read     boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists contact_messages_created_idx on public.contact_messages (created_at desc);

alter table public.contact_messages enable row level security;
revoke all on public.contact_messages from anon, authenticated;
grant select, delete on public.contact_messages to authenticated;
grant update (is_read) on public.contact_messages to authenticated;

drop policy if exists "contact_messages: owner read" on public.contact_messages;
drop policy if exists "contact_messages: owner update" on public.contact_messages;
drop policy if exists "contact_messages: owner delete" on public.contact_messages;
create policy "contact_messages: owner read"   on public.contact_messages for select to authenticated using (public.is_owner());
create policy "contact_messages: owner update" on public.contact_messages for update to authenticated using (public.is_owner()) with check (public.is_owner());
create policy "contact_messages: owner delete" on public.contact_messages for delete to authenticated using (public.is_owner());

grant select, insert, update, delete on public.contact_messages to service_role;
