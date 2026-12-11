// @vitest-environment node
/**
 * Server-side enforcement of the December 2026 booking contract (S5).
 *
 * The public wizard writes appointments directly to public.appointments with
 * the anon key (src/features/booking/components/Confirmation.tsx), and the
 * internal paths do the same with the staff session
 * (QuickAddModal, BlockTurnModal → appointmentService; CalendarView overbook
 * inserts directly). A client guard is NOT enforcement, so the enforcement
 * point is the migration below.
 *
 * LIMITATION — READ THIS BEFORE TRUSTING THE SUITE:
 * these are STATIC assertions over the migration SOURCE. There is no
 * PostgreSQL in this environment (and no DB writes are permitted), so this
 * suite does NOT prove that the policy compiles or that the deployed database
 * rejects a booking. A green run here only proves the source keeps the shape
 * and the numbers the contract needs. Deployed behaviour stays unverified
 * until a human applies the migration and exercises the insert path.
 *
 *  - RESTRICTIVE + `to anon`: it ANDs with the existing permissive INSERT
 *    policies instead of replacing them, so it does not depend on their names
 *    (production carries TEMP anon policies that schema.sql does not describe).
 *  - RESTRICTIVE + `to authenticated`: staff still load their own shifts on
 *    those two dates, but the shift has to start at that barber's existing
 *    internal opening, have a positive service duration, and FINISH by 15:00.
 *  - the closed dates and the per-barber opening are pinned against the
 *    client contract (PUBLIC_CLOSED_DATES and BARBERS_CONFIG.dateWindows), so
 *    the SQL cannot drift from what the UI offers without failing here.
 *
 * No credentials, no network: this suite only reads the migration source.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PUBLIC_CLOSED_DATES } from '@/features/booking/services/publicBookingDates';
import { BARBERS_CONFIG } from '@/shared/config/barbers';
import { describe, expect, it } from 'vitest';

const MIGRATION_PATH = resolve(
  __dirname,
  '../migrations/2026-12-09_public_booking_closed_dates.sql'
);

const sql = readFileSync(MIGRATION_PATH, 'utf-8');

/** Code lines only: the rollback block lives in comments and must not count. */
const code = sql
  .split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n');

/** Collapses whitespace so assertions do not depend on line breaks. */
const flat = code.replace(/\s+/g, ' ');

/**
 * The per-barber internal opening the SQL enforces, read from its VALUES list
 * (`('Santi Ducca', time '10:00')`).
 */
function sqlOpeningByName(): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of flat.matchAll(/\(\s*'([^']+)'\s*,\s*time\s*'(\d{2}:\d{2})'\s*\)/g)) {
    found.set(match[1], match[2]);
  }
  return found;
}

describe('2026-12-09_public_booking_closed_dates.sql', () => {
  it('is wrapped in a transaction (begin/commit)', () => {
    expect(sql).toMatch(/^\s*begin;/im);
    expect(sql).toMatch(/^\s*commit;/im);
  });

  it('adds a RESTRICTIVE insert policy scoped to anon only', () => {
    expect(flat).toMatch(
      /create policy "Appointments: anon insert open dates" on public\.appointments as restrictive for insert to anon with check/i
    );
  });

  it.each(PUBLIC_CLOSED_DATES)('rejects the closed date %s in the WITH CHECK', (closed) => {
    expect(flat).toContain(`date '${closed}'`);
    expect(flat).toMatch(
      new RegExp(`appointment_date not in \\([^)]*date '${closed}'[^)]*\\)`, 'i')
    );
  });

  it('adds a RESTRICTIVE authenticated insert policy: own barber, closes 15:00', () => {
    expect(flat).toMatch(
      /create policy "Appointments: authenticated insert own festive cutoff" on public\.appointments as restrictive for insert to authenticated with check/i
    );
    // Own-barber identity mapping already used by the SELECT/UPDATE policies.
    expect(flat).toMatch(/auth_user_id = auth\.uid\(\)/i);
    // Duration is read from the services table, never trusted from the client.
    expect(flat).toMatch(/from public\.services s/i);
    expect(flat).toMatch(/where s\.id = service_id/i);
  });

  it('lets an admin load for any barber: is_admin() relaxes ONLY the own-barber check', () => {
    // Production grants admins everything through `appointments_admin_all`
    // (is_admin() = jwt role 'admin'). An admin is not a barber, so without
    // this exception the restrictive policy would reject every internal load
    // the owner makes on 24/12 and 31/12.
    expect(flat).toMatch(
      /\(\s*b\.auth_user_id = auth\.uid\(\) or \(\s*select public\.is_admin\(\)\s*\)\s*\)/i
    );
    // The exception lives inside the barber subquery, so the opening, the real
    // service and the 15:00 cutoff still apply to admins.
    const adminAt = flat.search(/public\.is_admin\(\)/i);
    const barbersAt = flat.search(/from public\.barbers b/i);
    const openingAt = flat.search(/appointment_time >= internal_opening\.starts_at/i);
    const cutoffAt = flat.search(/<=\s*15\s*\*\s*60/i);
    expect(adminAt).toBeGreaterThan(barbersAt);
    expect(adminAt).toBeLessThan(openingAt);
    expect(cutoffAt).toBeGreaterThan(openingAt);
    expect(flat.match(/is_admin\(\)/gi) ?? []).toHaveLength(1);
  });

  it('never lets an inner column shadow the inserted row (services.barber_id)', () => {
    // public.services HAS a barber_id column: an unqualified `barber_id` inside
    // a subquery that joins services would bind to the service row (NULL for the
    // general catalog) instead of the new appointment, rejecting every valid
    // internal load. The duration must live in its own subquery.
    expect(flat).not.toMatch(/s\.barber_id/i);
    expect(flat).not.toMatch(/join public\.services/i);
    // The barber subquery only touches barbers + the opening VALUES list.
    expect(flat).toMatch(/from public\.barbers b join \( values/i);
  });

  it('compares numeric minute totals: time + interval would wrap past midnight', () => {
    // `time '23:30' + interval '60 min'` is `time '00:30'`, which would pass a
    // naive `<= time '15:00'` check. The policy must sum minutes instead.
    expect(flat).not.toMatch(/appointment_time\s*\+\s*(make_)?interval/i);
    expect(flat).not.toMatch(/appointment_time\s*[+-]/i);
    expect(flat).toMatch(/extract\(hour from appointment_time\)\s*\*\s*60/i);
    expect(flat).toMatch(/extract\(minute from appointment_time\)/i);
    expect(flat).toMatch(/<=\s*15\s*\*\s*60/i);
  });

  it('requires a positive service duration (fail closed for a bogus service)', () => {
    expect(flat).toMatch(/s\.duration_min > 0/i);
  });

  it('enforces the existing internal opening of each barber (Santi 10:00, Fede 09:00)', () => {
    const opening = sqlOpeningByName();
    expect(opening.size).toBeGreaterThan(0);

    for (const [name, cfg] of Object.entries(BARBERS_CONFIG)) {
      // Both interior dates must carry a window in the client contract.
      for (const closed of PUBLIC_CLOSED_DATES) {
        const window = cfg.dateWindows?.[closed];
        expect(window, `${name} sin ventana el ${closed}`).toBeDefined();
        // The SQL pins the OPENING of that window; 15:00 is asserted separately.
        expect(opening.get(name), `${name} ausente de la policy`).toBe(window?.from);
      }
    }
  });

  it('pins the same 15:00 cutoff the client config uses', () => {
    for (const [name, cfg] of Object.entries(BARBERS_CONFIG)) {
      for (const closed of PUBLIC_CLOSED_DATES) {
        expect(cfg.dateWindows?.[closed]?.to, `${name} no cierra 15:00 el ${closed}`).toBe('15:00');
      }
    }
    expect(flat).toMatch(/<= 15 \* 60/i);
  });

  it('does not replace the existing permissive insert policies or the identity policies', () => {
    expect(flat).not.toMatch(/drop policy[^;]*"Appointments: public insert"/i);
    expect(flat).not.toMatch(/drop policy[^;]*"TEMP[^"]*"/i);
    expect(flat).not.toMatch(/drop policy[^;]*"Appointments: barber/i);
    // The only drops are the idempotent re-runs of this migration's own policies.
    const drops = flat.match(/drop policy if exists [^;]+/gi) ?? [];
    expect(drops).toHaveLength(2);
    for (const drop of drops) {
      expect(drop).toMatch(
        /"Appointments: (anon insert open dates|authenticated insert own festive cutoff)"/i
      );
    }
  });

  it('only scopes INSERT: existing moves and cancellations keep working', () => {
    expect(flat).not.toMatch(/for update/i);
    expect(flat).not.toMatch(/for delete/i);
  });

  it('is lexically sane: balanced parentheses and one statement per begin/commit', () => {
    const open = (code.match(/\(/g) ?? []).length;
    const close = (code.match(/\)/g) ?? []).length;
    expect(open).toBe(close);
    // Every policy block closes its WITH CHECK before the terminating semicolon.
    expect(flat.match(/with check \(/gi) ?? []).toHaveLength(2);
  });

  it('is idempotent: each policy is dropped before being created', () => {
    for (const policy of [
      'Appointments: anon insert open dates',
      'Appointments: authenticated insert own festive cutoff',
    ]) {
      const dropAt = flat.search(new RegExp(`drop policy if exists "${policy}"`, 'i'));
      const createAt = flat.search(new RegExp(`create policy "${policy}"`, 'i'));
      expect(dropAt).toBeGreaterThanOrEqual(0);
      expect(createAt).toBeGreaterThan(dropAt);
    }
  });
});
