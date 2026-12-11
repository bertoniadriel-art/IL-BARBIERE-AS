import { format } from 'date-fns';
import { describe, expect, it } from 'vitest';

import { BASE_TIMES, agendaQueryRange, shopToday, viewDates, viewWindow } from '../agendaDays';

describe('viewWindow (agenda vista diciembre)', () => {
  const today = new Date(2026, 11, 9); // Wed 2026-12-09

  it('next14: today through +13 days (unchanged behavior)', () => {
    const { start, days } = viewWindow('next14', today);
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(11);
    expect(start.getDate()).toBe(9);
    expect(days).toBe(14);
  });

  it('december: Dec 9 through Dec 31, 2026 inclusive, regardless of from', () => {
    const { start, days } = viewWindow('december', new Date(2027, 5, 1));
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(11);
    expect(start.getDate()).toBe(9);
    expect(days).toBe(23);
  });

  it('viewDates december: Dec 9 to Dec 31 without Sundays', () => {
    const dates = viewDates('december', today);
    const keys = dates.map((d) => `${d.getMonth() + 1}-${d.getDate()}`);
    expect(keys[0]).toBe('12-9');
    expect(keys.at(-1)).toBe('12-31');
    expect(dates.some((d) => d.getDay() === 0)).toBe(false);
    expect(keys).not.toContain('12-13');
    expect(keys).not.toContain('12-20');
    expect(keys).not.toContain('12-27');
    // 23 days minus 3 Sundays (13, 20, 27)
    expect(dates).toHaveLength(20);
  });

  it('viewDates next14: keeps all 14 days, Sundays included', () => {
    const dates = viewDates('next14', today);
    expect(dates).toHaveLength(14);
    expect(dates.some((d) => d.getDay() === 0)).toBe(true);
  });

  it('BASE_TIMES unchanged: 08:00 through 20:00 (panel occupation reading)', () => {
    expect(BASE_TIMES).toHaveLength(25);
    expect(BASE_TIMES[0]).toBe('08:00');
    expect(BASE_TIMES[24]).toBe('20:00');
  });
});

describe('shopToday (calendario argentino)', () => {
  it('devuelve la fecha de Buenos Aires aunque en UTC ya sea el día siguiente', () => {
    expect(format(shopToday(new Date('2026-12-10T02:30:00Z')), 'yyyy-MM-dd')).toBe('2026-12-09');
  });

  it('mantiene la fecha en el mediodía argentino', () => {
    expect(format(shopToday(new Date('2026-12-10T12:00:00-03:00')), 'yyyy-MM-dd')).toBe(
      '2026-12-10'
    );
  });
});

describe('agendaQueryRange (lectura personal de la agenda)', () => {
  it('december: consulta el mes completo 01/12–31/12, no sólo la ventana visible', () => {
    expect(agendaQueryRange('december', new Date(2026, 11, 20))).toEqual({
      from: '2026-12-01',
      through: '2026-12-31',
    });
  });

  it('december: el mes completo no depende de la fecha de hoy', () => {
    expect(agendaQueryRange('december', new Date(2026, 10, 15))).toEqual({
      from: '2026-12-01',
      through: '2026-12-31',
    });
  });

  it('next14: conserva el comportamiento previo (hoy hasta hoy + 14 días)', () => {
    expect(agendaQueryRange('next14', new Date(2026, 11, 9))).toEqual({
      from: '2026-12-09',
      through: '2026-12-23',
    });
  });
});
