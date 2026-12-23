-- =====================================================================
-- PBFA – Free Expo pass for paid members
-- Run ONCE in Supabase (SQL Editor → New query → paste → Run),
-- after gate-links.sql. Safe to re-run. If you ever run gate-links.sql
-- again, run this file after it.
--
--   • The member's own record is the pass, so members never appear in the
--     list of paid Expo passes or in its total.
--   • One member = one entry for the whole Expo, like every other pass.
-- =====================================================================

alter table public.members add column if not exists checked_in_at timestamptz;
alter table public.members add column if not exists checked_in_by text check (char_length(checked_in_by) <= 60);
grant update (checked_in_at) on public.members to authenticated; -- owners only, by the row rules in payments.sql

-- Same rules as before; now also finds members (QR code or member number).
create or replace function public.gate_decide(p_code text, p_mark boolean, p_by text, p_last4 text, p_need_last4 boolean) returns json
language plpgsql security definer set search_path = public as $$
declare
  v public.expo_passes;
  m public.members;
  code text := regexp_replace(upper(trim(coalesce(p_code, ''))), '^PBFA:', '');
  is_qr boolean;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  expo_start constant timestamptz := '2026-12-25 00:00:00+05:30';
begin
  is_qr := code ~ '^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$';
  -- "for update": two gates scanning the same pass take turns
  if is_qr then
    select * into v from public.expo_passes where id = code::uuid for update;
    if v.id is null then
      select * into m from public.members where id = code::uuid for update;
    end if;
  else
    select * into v from public.expo_passes where pass_no = code for update;
    if v.id is null then
      select * into m from public.members where member_no = code for update;
    end if;
    -- A typed number is easy to guess, so gate staff must also give the mobile's last 4 digits.
    if p_need_last4 and right(coalesce(v.mobile, m.mobile), 4) is distinct from trim(coalesce(p_last4, '')) then
      return json_build_object('result', 'not_found');
    end if;
  end if;

  -- ---------- PBFA member (free) ----------
  if m.id is not null then
    if m.status <> 'approved' or m.payment_status <> 'paid' then
      return json_build_object('result', 'invalid', 'member', true, 'pass_no', m.member_no, 'name', m.name, 'status', m.status, 'payment', m.payment_status);
    end if;
    if m.checked_in_at >= expo_start or (m.checked_in_at at time zone 'Asia/Kolkata')::date = today then
      return json_build_object('result', 'already', 'member', true, 'pass_no', m.member_no, 'name', m.name, 'address', m.district, 'mode', m.mode,
                               'entered_at', m.checked_in_at, 'entered_by', m.checked_in_by);
    end if;
    if p_mark then
      update public.members set checked_in_at = now(), checked_in_by = p_by where id = m.id;
    end if;
    return json_build_object('result', 'ok', 'member', true, 'pass_no', m.member_no, 'name', m.name, 'address', m.district, 'mode', m.mode,
                             'entered_before', m.checked_in_at);
  end if;

  -- ---------- Paid visitor pass ----------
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
