-- =====================================================================
-- PBFA – Expo 2026 visitor passes (₹50, paid with Razorpay)
-- Run ONCE in Supabase (SQL Editor → New query → paste → Run), after payments.sql.
-- Safe to re-run.
--
--   • Public visitors: no access at all to this table.
--   • Registrations and payment results are written only by the
--     "membership-payment" Edge Function on the server.
--   • Only OWNERS signed in with 2-step verification can see passes.
--     They can mark a visitor as entered and add a note, nothing else.
-- =====================================================================

create table if not exists public.expo_passes (
  id                  uuid primary key default gen_random_uuid(),
  mode                text not null default 'test' check (mode in ('test', 'live')),
  name                text not null check (char_length(name) between 2 and 120),
  mobile              text not null check (mobile ~ '^[6-9][0-9]{9}$'),
  address             text not null check (char_length(address) between 5 and 300),
  consent_at          timestamptz not null default now(),
  amount_paise        int not null check (amount_paise > 0),
  razorpay_order_id   text unique,
  razorpay_payment_id text unique,
  payment_method      text check (char_length(payment_method) <= 30),
  payment_status      text not null default 'created' check (payment_status in ('created', 'paid', 'failed', 'refunded')),
  paid_at             timestamptz,
  pass_no             text unique,
  status              text not null default 'pending' check (status in ('pending', 'valid', 'cancelled')),
  checked_in_at       timestamptz,
  admin_note          text check (char_length(admin_note) <= 1000),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists expo_passes_created_idx on public.expo_passes (created_at desc);
create index if not exists expo_passes_mobile_idx on public.expo_passes (mobile, created_at desc);

create sequence if not exists public.expo_pass_live_seq;
create sequence if not exists public.expo_pass_test_seq;

-- A confirmed payment makes the pass valid and gives it a number
-- (EXPO26-0001; TEST-EXPO-0001 for test payments). A refund cancels it.
create or replace function public.expo_passes_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if new.payment_status is distinct from old.payment_status then
    if new.payment_status = 'paid' and new.status = 'pending' then
      new.status := 'valid';
    elsif new.payment_status = 'refunded' then
      new.status := 'cancelled';
    end if;
  end if;
  if new.status = 'valid' and new.pass_no is null then
    if new.mode = 'live' then
      new.pass_no := 'EXPO26-' || to_char(nextval('public.expo_pass_live_seq'), 'FM0000');
    else
      new.pass_no := 'TEST-EXPO-' || to_char(nextval('public.expo_pass_test_seq'), 'FM0000');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists expo_passes_before_update on public.expo_passes;
create trigger expo_passes_before_update before update on public.expo_passes
  for each row execute function public.expo_passes_before_update();

-- ---------- Access ----------
alter table public.expo_passes enable row level security;
revoke all on public.expo_passes from anon, authenticated;
grant select, delete on public.expo_passes to authenticated;
grant update (checked_in_at, admin_note) on public.expo_passes to authenticated;

drop policy if exists "expo_passes: owner read" on public.expo_passes;
drop policy if exists "expo_passes: owner update" on public.expo_passes;
drop policy if exists "expo_passes: owner delete" on public.expo_passes;
create policy "expo_passes: owner read"   on public.expo_passes for select to authenticated using (public.is_owner());
create policy "expo_passes: owner update" on public.expo_passes for update to authenticated using (public.is_owner()) with check (public.is_owner());
create policy "expo_passes: owner delete" on public.expo_passes for delete to authenticated using (public.is_owner());

grant select, insert, update, delete on public.expo_passes to service_role;
