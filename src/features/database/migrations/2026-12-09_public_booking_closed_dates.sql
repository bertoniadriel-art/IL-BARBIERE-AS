-- Migration: 2026-12-09_public_booking_closed_dates.sql
-- Purpose: server-side enforcement of the December 2026 booking contract:
--          - the public (anonymous) booking flow is rejected on 24/12 and
--            31/12, where the shop only takes internal bookings;
--          - staff (authenticated) still load their OWN shifts those days, but
--            the shift has to start at that barber's existing internal opening,
--            carry a real service, and FINISH by 15:00;
--          - an admin (is_admin(): jwt role 'admin', the same check as
--            appointments_admin_all) may load for ANY barber, under the same
--            opening, service and 15:00 rules.
--
-- The public wizard writes appointments DIRECTLY to public.appointments with
-- the anon key (src/features/booking/components/Confirmation.tsx), and the
-- internal paths do the same with the staff session
-- (QuickAddModal, BlockTurnModal → appointmentService; CalendarView overbook
-- inserts directly). A client-side date guard is NOT enforcement, so both
-- write paths are enforced here.
--
-- Both policies are RESTRICTIVE, not permissive: they AND with the existing
-- permissive INSERT policies instead of replacing them, so they do not depend
-- on those policy names. Production carries TEMP anon policies that schema.sql
-- does not describe, and dropping a policy by the wrong name would silently
-- leave the hole open. The barber-scoped SELECT/UPDATE/DELETE identity policies
-- are untouched: moves and cancellations keep working.
--
-- Identity mapping: appointments.barber_id → public.barbers.id where
-- barbers.auth_user_id = auth.uid() (same mapping the SELECT/UPDATE policies
-- already use). There is no invented auth column. Admins are not barbers, so
-- the own-barber check also accepts public.is_admin(); only that check is
-- relaxed, never the opening, the service or the cutoff.
--
-- Requires: owner or service_role credentials.
-- NOTE: this file is migration SOURCE; it is not applied by this change.
-- Rollback: see the block at the end.

begin;

-- ==========================================
-- 1. PUBLIC (anon) — closed all day on 24/12 and 31/12
-- ==========================================

drop policy if exists "Appointments: anon insert open dates" on public.appointments;

create policy "Appointments: anon insert open dates"
  on public.appointments
  as restrictive
  for insert
  to anon
  with check (
    appointment_date not in (date '2026-12-24', date '2026-12-31')
  );

-- ==========================================
-- 2. INTERNAL (authenticated) — own shift, existing opening, finish by 15:00
-- ==========================================
-- Only constrains the two interior dates; every other date is unaffected.
--
-- Arithmetic is NUMERIC MINUTE TOTALS on purpose: `appointment_time +
-- make_interval(mins => ...)` returns a `time`, which WRAPS past midnight
-- (23:30 + 60 min = 00:30) and would slip through a `<= time '15:00'` check.
--
-- The service duration is read from public.services server-side (never trusted
-- from the client) and must be positive. Both subqueries fail CLOSED: an unknown
-- service_id, a null/non-positive duration or a barber without a known opening
-- leaves no matching row, so the closed date is rejected.
--
-- CAREFUL: public.services HAS a `barber_id` column. An unqualified `barber_id`
-- inside a subquery that joins services would bind to the service row (NULL for
-- the general catalog) instead of the inserted appointment and would reject
-- every valid load. That is why the barber subquery only touches public.barbers
-- plus the opening VALUES list, and the duration lives in its own subquery over
-- public.services (which has no service_id / appointment_time to shadow).
--
-- The per-barber opening duplicates BARBERS_CONFIG.dateWindows['2026-12-24' /
-- '2026-12-31'].from; the migration test asserts parity with the client config
-- so both cannot drift silently.

drop policy if exists "Appointments: authenticated insert own festive cutoff" on public.appointments;

create policy "Appointments: authenticated insert own festive cutoff"
  on public.appointments
  as restrictive
  for insert
  to authenticated
  with check (
    appointment_date not in (date '2026-12-24', date '2026-12-31')
    or (
      -- 1. Own barber (or an admin loading for any barber), starting at that
      --    barber's existing internal opening.
      exists (
        select 1
        from public.barbers b
        join (
          values
            -- Apertura interna vigente de cada barbero (BARBERS_CONFIG).
            ('Santi Ducca', time '10:00'),
            ('Fede Diaz', time '09:00')
        ) as internal_opening(name, starts_at) on internal_opening.name = b.name
        where b.id = barber_id
          and (b.auth_user_id = auth.uid() or (select public.is_admin()))
          and appointment_time >= internal_opening.starts_at
      )
      -- 2. Real service with a positive duration, ending by 15:00.
      and exists (
        select 1
        from public.services s
        where s.id = service_id
          and s.duration_min > 0
          and (
            extract(hour from appointment_time) * 60
            + extract(minute from appointment_time)
            + s.duration_min
          ) <= 15 * 60
      )
    )
  );

commit;

-- ==========================================
-- ROLLBACK (no data is touched either way)
-- ==========================================
-- drop policy if exists "Appointments: anon insert open dates" on public.appointments;
-- drop policy if exists "Appointments: authenticated insert own festive cutoff" on public.appointments;
