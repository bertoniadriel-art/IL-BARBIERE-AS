import { describe, expect, it } from 'vitest';

import { BASE_TIMES, viewWindow } from '../agendaDays';

describe('viewWindow (agenda vista diciembre)', () => {
  const today = new Date(2026, 11, 9); // Wed 2026-12-09

  it('next14: today through +13 days (unchanged behavior)', () => {
    const { start, days } = viewWindow('next14', today);
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(11);
    expect(start.getDate()).toBe(9);
    expect(days).toBe(14);
  });

  it('december: Dec 1 through Dec 31, 2026 inclusive, regardless of from', () => {
    const { start, days } = viewWindow('december', today);
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(11); // December (0-based)
    expect(start.getDate()).toBe(1);
    expect(days).toBe(31);
  });

  it('december: boundaries land exactly on Dec 1 and Dec 31', () => {
    const { start, days } = viewWindow('december', new Date(2027, 5, 1));
    const end = new Date(start);
    end.setDate(start.getDate() + days - 1);
    expect(`${start.toISOString().slice(0, 10)}`).toBe('2026-12-01');
    expect(`${end.toISOString().slice(0, 10)}`).toBe('2026-12-31');
  });

  it('BASE_TIMES unchanged: 08:00 through 20:00 (panel occupation reading)', () => {
    expect(BASE_TIMES).toHaveLength(25);
    expect(BASE_TIMES[0]).toBe('08:00');
    expect(BASE_TIMES[24]).toBe('20:00');
  });
});
