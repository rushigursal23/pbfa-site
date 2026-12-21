-- =====================================================================
-- PBFA – membership applications and Razorpay payments
-- Run ONCE in Supabase (SQL Editor → New query → paste → Run), after schema.sql.
-- Safe to re-run.
--
-- Security model
--   • Public visitors: no access at all to this table (cannot read OR write).
--   • New applications and payment results are written only by the
--     "membership-payment" Edge Function, on the server.
--   • Only OWNERS signed in with 2-step verification can see members. They can
--     change notes, never the payment details.
--   • Nobody approves by hand: a confirmed payment makes the person a member.
-- =====================================================================

create table if not exists public.members (
  id                  uuid primary key default gen_random_uuid(),
  mode                text not null default 'test' check (mode in ('test', 'live')),
  name                text not null check (char_length(name) between 2 and 120),
  mobile              text not null check (mobile ~ '^[6-9][0-9]{9}$'),
  email               text check (char_length(email) <= 200),
  district            text not null check (char_length(district) between 2 and 80),
  taluka_village      text check (char_length(taluka_village) <= 160),
  cattle_count        int check (cattle_count between 0 and 100000),
  message             text check (char_length(message) <= 1000),
  consent_at          timestamptz not null default now(),
  amount_paise        int not null check (amount_paise > 0),
  razorpay_order_id   text unique,
  razorpay_payment_id text unique,
  payment_status      text not null default 'created' check (payment_status in ('created', 'paid', 'failed', 'refunded')),
  paid_at             timestamptz,
  status              text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  member_no           text unique,
  decided_at          timestamptz,
  decided_by          uuid,
  admin_note          text check (char_length(admin_note) <= 1000),
  whatsapp_sent_at    timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists members_created_idx on public.members (created_at desc);
create index if not exists members_mobile_idx on public.members (mobile, created_at desc);

create sequence if not exists public.member_no_live_seq;
create sequence if not exists public.member_no_test_seq;

-- A confirmed payment makes the applicant a member straight away and gives the
-- member number (PBFA-2026-000001; TEST-0001 for test payments). A refund cancels it.
create or replace function public.members_before_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if new.payment_status is distinct from old.payment_status then
    if new.payment_status = 'paid' and new.status = 'pending' then
      new.status := 'approved';
    elsif new.payment_status = 'refunded' then
      new.status := 'rejected';
    end if;
  end if;
  if new.status is distinct from old.status then
    new.decided_at := now();
    new.decided_by := auth.uid();
    if new.status = 'approved' then
      if new.payment_status <> 'paid' then
        raise exception 'Only an application that has been paid can be approved.';
      end if;
      if new.member_no is null then
        if new.mode = 'live' then
          new.member_no := 'PBFA-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYY') || '-'
                           || to_char(nextval('public.member_no_live_seq'), 'FM000000');
        else
          new.member_no := 'TEST-' || to_char(nextval('public.member_no_test_seq'), 'FM0000');
        end if;
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists members_before_update on public.members;
create trigger members_before_update before update on public.members
  for each row execute function public.members_before_update();

-- Anyone who had already paid before this rule existed becomes a member now.
update public.members set status = 'approved' where payment_status = 'paid' and status = 'pending';

-- ---------- Access ----------
alter table public.members enable row level security;
revoke all on public.members from anon, authenticated;
grant select, delete on public.members to authenticated;
grant update (admin_note, whatsapp_sent_at) on public.members to authenticated;

drop policy if exists "members: owner read" on public.members;
drop policy if exists "members: owner update" on public.members;
drop policy if exists "members: owner delete" on public.members;
create policy "members: owner read"   on public.members for select to authenticated using (public.is_owner());
create policy "members: owner update" on public.members for update to authenticated using (public.is_owner()) with check (public.is_owner());
create policy "members: owner delete" on public.members for delete to authenticated using (public.is_owner());

-- The server functions. Newer Supabase projects do not grant these automatically.
grant usage on schema public to service_role;
grant select, insert, update, delete on public.members to service_role;
grant select, insert, update, delete on public.admins to service_role;
