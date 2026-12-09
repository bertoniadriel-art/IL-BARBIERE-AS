import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAvailableTimesForBarber } from '../barbers';

// Agenda de diciembre 2026 (decisión de Adriel, 09/12/2026).
// Grilla de reserva: 30 min de 09:00 a 20:00 (igual que TimeSelector).
const BASE_TIMES = Array.from({ length: 23 }, (_, i) => {
  const h = Math.floor(i / 2) + 9;
  return `${String(h).padStart(2, '0')}:${i % 2 === 0 ? '00' : '30'}`;
});

// Mediodía local: evita corrimientos por UTC.
const d = (iso: string) => new Date(`${iso}T12:00:00`);
const slots = (barber: string, iso: string, duration = 30) =>
  getAvailableTimesForBarber(barber, d(iso), BASE_TIMES, duration);
const last = (a: string[]) => a[a.length - 1];

// Enero 2027 no tiene feriados cargados: holidays.ts avisa por console.warn.
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('Fede Diaz — cierre 19:30 de martes a viernes en diciembre 2026', () => {
  it.each([
    '2026-12-10',
    '2026-12-11',
    '2026-12-15',
    '2026-12-16',
    '2026-12-17',
    '2026-12-18',
    '2026-12-22',
    '2026-12-23',
    '2026-12-29',
    '2026-12-30',
  ])('%s: abre 09:00 y el último turno de 30 min es 19:00', (iso) => {
    const r = slots('Fede Diaz', iso);
    expect(r[0]).toBe('09:00');
    expect(last(r)).toBe('19:00');
  });

  it.each(['2026-12-10', '2026-12-22', '2026-12-30'])(
    '%s: Corte + Barba (60 min) tiene como último inicio 18:30 (termina 19:30)',
    (iso) => {
      const r = slots('Fede Diaz', iso, 60);
      expect(last(r)).toBe('18:30');
      expect(r).not.toContain('19:00');
    }
  );

  it('nunca ofrece 19:30 como inicio (cerraría 20:00)', () => {
    expect(slots('Fede Diaz', '2026-12-22')).not.toContain('19:30');
  });
});

describe('Fede Diaz — fechas que NO cambian', () => {
  it('lunes 21/12 sigue cerrado', () => {
    expect(slots('Fede Diaz', '2026-12-21')).toEqual([]);
  });

  it('lunes 14/12 sigue cerrado (la apertura del 28 no se filtra)', () => {
    expect(slots('Fede Diaz', '2026-12-14')).toEqual([]);
  });

  it('sábados 19/12 y 26/12 siguen 09:00–16:00 (último turno 15:30)', () => {
    for (const iso of ['2026-12-19', '2026-12-26']) {
      const r = slots('Fede Diaz', iso);
      expect(r[0]).toBe('09:00');
      expect(last(r)).toBe('15:30');
    }
  });

  it('24/12 y 31/12 conservan el cierre habitual 19:00 (último turno 18:30)', () => {
    for (const iso of ['2026-12-24', '2026-12-31']) {
      expect(last(slots('Fede Diaz', iso))).toBe('18:30');
    }
  });

  it('25/12 sigue bloqueado por feriado', () => {
    expect(slots('Fede Diaz', '2026-12-25')).toEqual([]);
  });

  it('el 19:30 no se filtra a enero: martes 05/01/2027 cierra 19:00', () => {
    expect(last(slots('Fede Diaz', '2027-01-05'))).toBe('18:30');
  });
});

describe('Fede Diaz — lunes 28/12 abierto', () => {
  it('abre 09:00 y el último turno de 30 min es 19:00', () => {
    const r = slots('Fede Diaz', '2026-12-28');
    expect(r[0]).toBe('09:00');
    expect(last(r)).toBe('19:00');
  });

  it('Corte + Barba (60 min) termina a las 19:30 como máximo (último inicio 18:30)', () => {
    expect(last(slots('Fede Diaz', '2026-12-28', 60))).toBe('18:30');
  });
});

describe('Fede Diaz — sábado 02/01/2027 cerrado solo esa fecha', () => {
  it('sábado 02/01/2027 no ofrece turnos', () => {
    expect(slots('Fede Diaz', '2027-01-02')).toEqual([]);
  });

  it('no se repite: sábado 09/01/2027 y sábado 02/01/2028 siguen abiertos', () => {
    expect(last(slots('Fede Diaz', '2027-01-09'))).toBe('15:30');
    expect(last(slots('Fede Diaz', '2028-01-01'))).toBe('15:30');
  });

  it('no cierra a Santi ese día (sábado 10:00–14:00)', () => {
    const r = slots('Santi Ducca', '2027-01-02');
    expect(r[0]).toBe('10:00');
    expect(last(r)).toBe('13:30');
  });
});

describe('Santi Ducca — lunes 21/12 trabaja como martes a viernes', () => {
  it('abre 10:00 y el último turno de 30 min es 18:30 (cierre 19:00)', () => {
    const r = slots('Santi Ducca', '2026-12-21');
    expect(r[0]).toBe('10:00');
    expect(last(r)).toBe('18:30');
  });

  it('Corte + Barba (60 min) tiene como último inicio 18:00', () => {
    expect(last(slots('Santi Ducca', '2026-12-21', 60))).toBe('18:00');
  });

  it('es solo esa fecha: lunes 14/12 y 28/12 siguen cerrados', () => {
    expect(slots('Santi Ducca', '2026-12-14')).toEqual([]);
    expect(slots('Santi Ducca', '2026-12-28')).toEqual([]);
  });

  it('martes 22/12 y 24/12 y 31/12 no cambian (10:00–19:00)', () => {
    for (const iso of ['2026-12-22', '2026-12-24', '2026-12-31']) {
      const r = slots('Santi Ducca', iso);
      expect(r[0]).toBe('10:00');
      expect(last(r)).toBe('18:30');
    }
  });

  it('sábado 26/12 no ofrece nada desde las 15:00 (cierra 14:00)', () => {
    const r = slots('Santi Ducca', '2026-12-26');
    expect(r.some((t) => t >= '15:00')).toBe(false);
    expect(last(r)).toBe('13:30');
  });
});
