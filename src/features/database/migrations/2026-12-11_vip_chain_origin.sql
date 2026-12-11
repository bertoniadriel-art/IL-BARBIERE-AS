-- Migration: 2026-12-11_vip_chain_origin.sql
-- Purpose: keep the VIP recurring chain intact when a barber moves or cancels
--          a generated turn (owner decision 2026-12-11: VIPs have priority,
--          even on closed days; the barber moves those turns from inside, and
--          the chain must keep regenerating cleanly).
--
-- Every turn the VIP generator creates is stamped with the vip_clients row and
-- the cadence date it was generated for. moveAppointment only changes
-- appointment_date/appointment_time and cancelling only changes status, so the
-- stamp survives both. The generator then:
--   - never regenerates a chain date that was already served (moved/cancelled);
--   - anchors biweekly chains on the chain date, not where the turn was moved.
--
-- Additive and backward compatible: the current app ignores both columns.
-- APPLY THIS BEFORE deploying the generator change (it inserts both columns).
-- Rollback: see the block at the end.

begin;

alter table public.appointments
  add column if not exists vip_client_id uuid references public.vip_clients (id) on delete set null;

alter table public.appointments
  add column if not exists vip_slot_date date;

create index if not exists appointments_vip_chain_idx
  on public.appointments (vip_client_id, vip_slot_date)
  where vip_client_id is not null;

-- Backfill generator rows (qr_hash 'VIP-%') that still sit on their slot:
-- barber + weekday + time match exactly ONE active vip_clients row. Rows that
-- match none (moved earlier, or slot of a former VIP) or several stay null and
-- keep the legacy slot-based anchoring.
update public.appointments a
set vip_client_id = v.id,
    vip_slot_date = a.appointment_date
from public.vip_clients v
where a.qr_hash like 'VIP-%'
  and a.vip_client_id is null
  and v.active
  and v.barber_id = a.barber_id
  and v.day_of_week = extract(dow from a.appointment_date)::int
  and v.slot_time = a.appointment_time
  and (
    select count(*)
    from public.vip_clients v2
    where v2.active
      and v2.barber_id = v.barber_id
      and v2.day_of_week = v.day_of_week
      and v2.slot_time = v.slot_time
  ) = 1;

commit;

-- ==========================================
-- ROLLBACK (the generator change must be reverted first)
-- ==========================================
-- drop index if exists public.appointments_vip_chain_idx;
-- alter table public.appointments drop column if exists vip_slot_date;
-- alter table public.appointments drop column if exists vip_client_id;
