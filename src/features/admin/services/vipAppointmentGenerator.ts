import { supabaseAdmin as supabase } from '@/shared/lib/supabase-admin';

/**
 * VIP ("Coronita") recurring appointment generator — GitHub issue #15.
 *
 * Reads `vip_clients` (fixed recurring VIP slots) and materializes concrete
 * `appointments` rows for the next 15-day window, so a VIP client with a
 * fixed weekly/biweekly slot doesn't need to book manually every time.
 *
 * Called from the Vercel Cron route at
 * src/app/api/cron/generate-vip-appointments/route.ts.
 *
 * Uses the service-role admin client (not the anon browser client) because
 * `vip_clients` RLS only grants `authenticated` role access — a cron
 * request has no user session, so the anon key would silently see 0 rows.
 */

export type VipGenerationError = {
  clientName: string;
  date: string;
  time: string | null;
  message: string;
};

export type VipGenerationSummary = {
  created: number;
  skippedExisting: number;
  skippedIncomplete: { count: number; clientNames: string[] };
  errors: VipGenerationError[];
};

type VipClientRow = {
  id: string;
  client_name: string;
  client_phone: string | null;
  barber_id: string | null;
  service_id: string | null;
  day_of_week: number | null;
  slot_time: string | null;
  frequency: 'weekly' | 'biweekly' | null;
  discount_percent: number | null;
  active: boolean;
};

type ExistingAppointmentRow = {
  barber_id: string | null;
  appointment_date: string;
  appointment_time: string;
};

type ServiceRow = {
  id: string;
  price: number;
};

// A `qr_hash like 'VIP-%'` row: materialized by this generator (or a previous
// run of it), on the VIP barber/weekday/slot it was created for.
type VipAnchorRow = {
  barber_id: string | null;
  appointment_date: string;
  appointment_time: string;
  // Chain origin (2026-12-11): the VIP row and the cadence date this turn was
  // generated for. Kept when the barber moves or cancels the turn, so the
  // chain neither regenerates that date nor shifts its biweekly anchor.
  // Null on legacy rows created before the column existed.
  vip_client_id?: string | null;
  vip_slot_date?: string | null;
};

function chainKey(vipClientId: string, date: string): string {
  return `${vipClientId}|${date}`;
}

const WINDOW_DAYS = 15;
// Cadence of a `'biweekly'` VIP slot anchored on its last materialized
// appointment (GitHub issue #50).
const BIWEEKLY_DAYS = 14;

// Builds a YYYY-MM-DD string from the local calendar date. Deliberately NOT
// using date.toISOString() here: that converts to UTC first, which can shift
// the calendar date by +/-1 day depending on the server's local timezone
// offset (e.g. any UTC+ timezone at local midnight rolls back to the
// previous day in UTC). We want the *local* day, matching how day_of_week
// (via getDay()) is computed.
function toIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

function normalizeTime(time: string): string {
  return time.slice(0, 5);
}

function slotKey(barberId: string | null, date: string, time: string): string {
  return `${barberId ?? ''}|${date}|${normalizeTime(time)}`;
}

/**
 * Same rounding formula used by Confirmation.tsx (computeFinalPrice) and
 * QuickAddModal.tsx (computeDiscountedPrice) — kept in sync intentionally,
 * do not diverge.
 */
export function computeFinalPrice(price: number, discountPercent: number): number {
  return Math.round((price * (1 - discountPercent / 100)) / 100) * 100;
}

// Reads the calendar weekday of a YYYY-MM-DD string in local time. Deliberately
// NOT `new Date('YYYY-MM-DD')` (parsed as UTC midnight, so in a UTC- timezone
// getDay() would return the previous day) and not toIsoDate's inverse.
function weekdayFromIsoDate(iso: string): number {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day).getDay();
}

/**
 * Identity of a VIP slot: barber + weekday + start time. Deliberately not the
 * client name: `vip_clients.client_name` is free text, the same person shows up
 * with variants in `appointments` (e.g. "Juli Bustos" vs "Juli bustos sabado
 * fijo cada 15 dias"), and the slot is what the row actually owns. A row
 * without barber is not anchored (null would collide across clients).
 */
function vipSlotKey(
  barberId: string | null,
  dayOfWeek: number | null,
  time: string | null
): string | null {
  if (!barberId || dayOfWeek === null || !time) return null;
  return `${barberId}|${dayOfWeek}|${normalizeTime(time)}`;
}

/**
 * Every anchored date of a biweekly slot inside [windowStart, windowEnd):
 * anchor + 14, anchor + 28, … (GitHub issue #50). The anchor is the last VIP
 * appointment already materialized for that slot, so the cadence does not
 * depend on where the 15-day window happens to start.
 */
function anchoredDates(anchorIso: string, windowStart: Date, windowEnd: Date): string[] {
  const [year, month, day] = anchorIso.split('-').map(Number);
  const anchor = new Date(year, month - 1, day);
  anchor.setHours(0, 0, 0, 0);

  const dates: string[] = [];
  for (let d = addDays(anchor, BIWEEKLY_DAYS); d < windowEnd; d = addDays(d, BIWEEKLY_DAYS)) {
    if (d >= windowStart) dates.push(toIsoDate(d));
  }
  return dates;
}

/**
 * Computes, for a single vip_clients row, every appointment_date that falls
 * inside the [windowStart, windowEnd) 15-day window and matches the row's
 * day_of_week.
 *
 * - 'weekly': every matching date in the window (can be 2, or even 3 when
 *   windowStart itself matches, occurrences in a 15-day window).
 * - 'biweekly': every date of the 14-day cadence anchored on the slot's last
 *   materialized VIP appointment (GitHub issue #50). An anchored cadence whose
 *   next date falls past the window yields nothing: the slot is already covered
 *   up to the horizon.
 * - 'biweekly' without any previous VIP appointment: only the first matching
 *   date in the window (unchanged behavior).
 */
function datesForRow(
  row: VipClientRow,
  windowStart: Date,
  windowEnd: Date,
  lastVipDate: string | null
): string[] {
  if (row.frequency === 'biweekly' && lastVipDate) {
    return anchoredDates(lastVipDate, windowStart, windowEnd);
  }

  const dates: string[] = [];
  for (let d = new Date(windowStart); d < windowEnd; d = addDays(d, 1)) {
    if (d.getDay() === row.day_of_week) {
      dates.push(toIsoDate(d));
      if (row.frequency === 'biweekly') break;
    }
  }
  return dates;
}

export async function generateVipAppointments(
  today: Date = new Date()
): Promise<VipGenerationSummary> {
  const summary: VipGenerationSummary = {
    created: 0,
    skippedExisting: 0,
    skippedIncomplete: { count: 0, clientNames: [] },
    errors: [],
  };

  if (!supabase) {
    throw new Error('Supabase no configurado');
  }

  const windowStart = new Date(today);
  windowStart.setHours(0, 0, 0, 0);
  const windowEnd = addDays(windowStart, WINDOW_DAYS);

  const { data: vipClientsData, error: vipError } = await supabase
    .from('vip_clients')
    .select('*')
    .eq('active', true);

  if (vipError) {
    throw new Error(`No se pudo consultar vip_clients: ${vipError.message}`);
  }

  const vipClients = (vipClientsData ?? []) as VipClientRow[];

  // Biweekly rows are anchored on their last materialized VIP appointment
  // (GitHub issue #50): `max(appointment_date)` per barber+weekday+slot of the
  // batch, over generator-created rows only. Weekly rows and the existing
  // window pre-check below are unaffected.
  const lastVipDateBySlot = new Map<string, string>();
  // Chain dates already served by a generated turn, whatever happened to it
  // afterwards (moved, cancelled, attended): never generated twice.
  const servedChainDates = new Set<string>();
  const lastChainDateByClient = new Map<string, string>();
  const barberIds = Array.from(
    new Set(
      vipClients
        .map((row) => row.barber_id)
        .filter((barberId): barberId is string => barberId !== null)
    )
  );

  if (barberIds.length > 0) {
    const { data: anchorData, error: anchorError } = await supabase
      .from('appointments')
      .select('barber_id, appointment_date, appointment_time, vip_client_id, vip_slot_date')
      .like('qr_hash', 'VIP-%')
      .in('barber_id', barberIds);

    // Fail safe: an anchor query failure must not drop the client (that would
    // leave a VIP without a turn). Fall back to the unanchored window behavior.
    if (!anchorError) {
      for (const anchor of (anchorData ?? []) as VipAnchorRow[]) {
        if (anchor.vip_client_id && anchor.vip_slot_date) {
          servedChainDates.add(chainKey(anchor.vip_client_id, anchor.vip_slot_date));
          const prev = lastChainDateByClient.get(anchor.vip_client_id);
          if (!prev || anchor.vip_slot_date > prev) {
            lastChainDateByClient.set(anchor.vip_client_id, anchor.vip_slot_date);
          }
          // A stamped row may have been moved: its current date/time say
          // nothing about the slot, so it never feeds the legacy slot anchor.
          continue;
        }
        const key = vipSlotKey(
          anchor.barber_id,
          weekdayFromIsoDate(anchor.appointment_date),
          anchor.appointment_time
        );
        if (!key) continue;
        const previous = lastVipDateBySlot.get(key);
        if (!previous || anchor.appointment_date > previous) {
          lastVipDateBySlot.set(key, anchor.appointment_date);
        }
      }
    }
  }

  type Planned = { row: VipClientRow; date: string };
  const planned: Planned[] = [];

  for (const row of vipClients) {
    if (!row.slot_time || !row.service_id || row.day_of_week === null) {
      summary.skippedIncomplete.count += 1;
      summary.skippedIncomplete.clientNames.push(row.client_name);
      continue;
    }

    const slot = vipSlotKey(row.barber_id, row.day_of_week, row.slot_time);
    const bySlot = slot ? (lastVipDateBySlot.get(slot) ?? null) : null;
    const byChain = lastChainDateByClient.get(row.id) ?? null;
    // Latest of the stamped chain date and the legacy (unstamped) slot anchor.
    const lastVipDate =
      bySlot && byChain ? (bySlot > byChain ? bySlot : byChain) : (bySlot ?? byChain);

    const dates = datesForRow(row, windowStart, windowEnd, lastVipDate);
    for (const date of dates) {
      planned.push({ row, date });
    }
  }

  if (planned.length === 0) {
    return summary;
  }

  // Idempotency pre-check: batch-fetch existing (non-cancelled) appointments
  // in the target window and skip combos that already exist.
  const { data: existingData, error: existingError } = await supabase
    .from('appointments')
    .select('barber_id, appointment_date, appointment_time')
    .gte('appointment_date', toIsoDate(windowStart))
    .lt('appointment_date', toIsoDate(windowEnd))
    .neq('status', 'cancelled');

  if (existingError) {
    throw new Error(`No se pudo consultar appointments existentes: ${existingError.message}`);
  }

  const existingKeys = new Set(
    ((existingData ?? []) as ExistingAppointmentRow[]).map((a) =>
      slotKey(a.barber_id, a.appointment_date, a.appointment_time)
    )
  );

  // Batch-fetch service prices for every service_id involved.
  const serviceIds = Array.from(new Set(planned.map((p) => p.row.service_id as string)));
  const { data: servicesData, error: servicesError } = await supabase
    .from('services')
    .select('id, price')
    .in('id', serviceIds);

  if (servicesError) {
    throw new Error(`No se pudo consultar services: ${servicesError.message}`);
  }

  const priceByServiceId = new Map<string, number>(
    ((servicesData ?? []) as ServiceRow[]).map((s) => [s.id, s.price])
  );

  for (const { row, date } of planned) {
    const time = row.slot_time as string;
    const key = slotKey(row.barber_id, date, time);

    if (existingKeys.has(key) || servedChainDates.has(chainKey(row.id, date))) {
      summary.skippedExisting += 1;
      continue;
    }

    const price = priceByServiceId.get(row.service_id as string);
    if (price === undefined) {
      summary.errors.push({
        clientName: row.client_name,
        date,
        time,
        message: `Servicio ${row.service_id} no encontrado`,
      });
      continue;
    }

    const finalPrice = computeFinalPrice(price, row.discount_percent ?? 0);
    const qrHash = `VIP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const { error: insertError } = await supabase.from('appointments').insert({
      barber_id: row.barber_id,
      service_id: row.service_id,
      client_name: row.client_name,
      client_phone: row.client_phone,
      appointment_date: date,
      appointment_time: time,
      qr_hash: qrHash,
      status: 'confirmed',
      is_fixed_weekly: true,
      vip_client_id: row.id,
      vip_slot_date: date,
      final_price: finalPrice,
      deposit_paid: true,
    });

    if (insertError) {
      // 23505 = unique_violation — a race inserted the same slot between our
      // pre-check and this insert. Treat exactly like a pre-checked skip;
      // must not abort the rest of the batch.
      if ((insertError as { code?: string }).code === '23505') {
        summary.skippedExisting += 1;
      } else {
        summary.errors.push({
          clientName: row.client_name,
          date,
          time,
          message: insertError.message,
        });
      }
      continue;
    }

    existingKeys.add(key);
    summary.created += 1;
  }

  return summary;
}
