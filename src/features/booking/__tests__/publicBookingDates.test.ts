import { format } from 'date-fns';
import { describe, expect, it } from 'vitest';
import {
  PUBLIC_CLOSED_DATES,
  getPublicBookingDates,
  isPublicHolidayReservation,
} from '../services/publicBookingDates';

// Public booking contract (December 2026). The window and the closed dates are
// read from the shop calendar (America/Argentina/Buenos_Aires), never from the
// browser/server UTC date.
describe('getPublicBookingDates — ventana pública de diciembre 2026', () => {
  const keys = (now: Date | string) =>
    getPublicBookingDates(new Date(now)).map((d) => format(d, 'yyyy-MM-dd'));

  it('va desde hoy hasta el 31/12/2026 inclusive', () => {
    const dates = keys('2026-12-09T12:00:00Z');
    expect(dates).toHaveLength(23);
    expect(dates[0]).toBe('2026-12-09');
    expect(dates.at(-1)).toBe('2026-12-31');
  });

  it('usa el calendario argentino: no adelanta el día por UTC', () => {
    // 2026-12-10T02:30Z todavía es 2026-12-09 23:30 en Buenos Aires.
    const dates = keys('2026-12-10T02:30:00Z');
    expect(dates[0]).toBe('2026-12-09');
    expect(dates.at(-1)).toBe('2026-12-31');
    expect(dates).toHaveLength(23);
  });

  it('el 31/12/2026 es el último día: no ofrece enero', () => {
    expect(keys('2026-12-20T12:00:00Z').some((key) => key.startsWith('2027-'))).toBe(false);
  });

  it('24/12 y 31/12 siguen visibles pero cerrados para el público', () => {
    const dates = keys('2026-12-09T12:00:00Z');
    for (const closed of PUBLIC_CLOSED_DATES) {
      expect(dates).toContain(closed);
      expect(isPublicHolidayReservation(closed)).toBe(true);
    }
    expect(isPublicHolidayReservation(new Date('2026-12-24T12:00:00'))).toBe(true);
  });

  it('el resto de los días visibles queda abierto al público', () => {
    for (const open of ['2026-12-21', '2026-12-23', '2026-12-26', '2026-12-28', '2026-12-30']) {
      expect(isPublicHolidayReservation(open)).toBe(false);
    }
  });
});

describe('PUBLIC_CLOSED_DATES — contrato compartido con la base', () => {
  it('son exactamente 24/12 y 31/12 (el servidor rechaza las mismas fechas)', () => {
    expect([...PUBLIC_CLOSED_DATES]).toEqual(['2026-12-24', '2026-12-31']);
  });
});
