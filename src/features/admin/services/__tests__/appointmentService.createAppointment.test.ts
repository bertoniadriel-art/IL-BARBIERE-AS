/**
 * createAppointment — December 2026 internal cutoff (S5).
 *
 * 24/12 and 31/12 are public-closed dates where staff load their own shifts
 * until 15:00. The authoritative enforcement is the RLS policy in
 * src/features/database/migrations/2026-12-09_public_booking_closed_dates.sql;
 * this suite pins the client write path so it never fires an insert the server
 * will reject, and so it fails CLOSED when the service duration is unknown.
 *
 * No network, no credentials: supabase is mocked at the client boundary.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const inserts: Record<string, unknown>[] = [];
  const services = [
    { id: 'svc-30', duration_min: 30 },
    { id: 'svc-60', duration_min: 60 },
  ];

  function from(table: string) {
    if (table === 'appointments') {
      return {
        insert: (row: Record<string, unknown>) => {
          inserts.push(row);
          return Promise.resolve({ error: null });
        },
      };
    }

    if (table === 'services') {
      let id: string | null = null;
      const query: Record<string, unknown> = {
        select: () => query,
        eq: (column: string, value: string) => {
          if (column === 'id') id = value;
          return query;
        },
        single: () => {
          const found = services.find((svc) => svc.id === id);
          return Promise.resolve({
            data: found ? { duration_min: found.duration_min } : null,
            error: null,
          });
        },
      };
      return query;
    }

    const query: Record<string, unknown> = {
      select: () => query,
      eq: () => query,
      single: () => Promise.resolve({ data: null, error: null }),
    };
    return query;
  }

  return { inserts, from };
});

vi.mock('@/shared/lib/supabase-client', () => ({
  supabase: { from: mocks.from },
}));

import {
  createAppointment,
  internalBookingTimes,
  internalCutoffError,
} from '../appointmentService';

function payload(overrides: Partial<Parameters<typeof createAppointment>[0]> = {}) {
  return {
    barber_id: 'barber-001',
    service_id: 'svc-30',
    client_name: 'Cliente Ficticio',
    client_phone: '3402000000',
    appointment_date: '2026-12-24',
    appointment_time: '14:00',
    final_price: 16000,
    deposit_paid: false,
    ...overrides,
  };
}

beforeEach(() => {
  mocks.inserts.length = 0;
});

describe('createAppointment — corte interno de 15:00 (S5)', () => {
  it('rechaza 14:30 con 60min: el turno terminaría 15:30', async () => {
    const { error, qr_hash } = await createAppointment(
      payload({ service_id: 'svc-60', appointment_time: '14:30' })
    );

    expect(error).toBeInstanceOf(Error);
    expect(error?.message).toMatch(/terminar hasta las 15:00/);
    expect(qr_hash).toBeNull();
    expect(mocks.inserts).toHaveLength(0);
  });

  it('rechaza cualquier turno a las 16:00 del 31/12', async () => {
    const { error } = await createAppointment(
      payload({ appointment_date: '2026-12-31', appointment_time: '16:00' })
    );

    expect(error).toBeInstanceOf(Error);
    expect(mocks.inserts).toHaveLength(0);
  });

  it('acepta 14:30 con 30min y 14:00 con 60min', async () => {
    const first = await createAppointment(payload({ appointment_time: '14:30' }));
    const second = await createAppointment(
      payload({ service_id: 'svc-60', appointment_time: '14:00' })
    );

    expect(first.error).toBeNull();
    expect(second.error).toBeNull();
    expect(mocks.inserts).toHaveLength(2);
    expect(mocks.inserts[0]).toMatchObject({ appointment_time: '14:30' });
    expect(mocks.inserts[1]).toMatchObject({ appointment_time: '14:00' });
  });

  it('falla cerrado cuando el servicio no existe (no se puede saber la duración)', async () => {
    const { error } = await createAppointment(
      payload({ service_id: 'svc-inexistente', appointment_time: '10:00' })
    );

    expect(error).toBeInstanceOf(Error);
    expect(error?.message).toMatch(/duración/i);
    expect(mocks.inserts).toHaveLength(0);
  });

  it('no toca otros días: 16:00 del 10/12 se sigue insertando', async () => {
    const { error } = await createAppointment(
      payload({ appointment_date: '2026-12-10', appointment_time: '16:00' })
    );

    expect(error).toBeNull();
    expect(mocks.inserts).toHaveLength(1);
    expect(mocks.inserts[0]).toMatchObject({
      appointment_date: '2026-12-10',
      appointment_time: '16:00',
    });
  });
});

const ALL_TIMES = [
  '09:00',
  '09:30',
  '10:00',
  '10:30',
  '13:30',
  '14:00',
  '14:30',
  '15:00',
  '16:00',
  '23:30',
];

describe('internalBookingTimes — horarios internos de 24/12 y 31/12 (S5)', () => {
  it('respeta la apertura de cada barbero y el cierre a las 15:00 con 60min', () => {
    const santi = internalBookingTimes('Santi Ducca', '2026-12-24', 60, ALL_TIMES);
    expect(santi).toContain('10:00');
    expect(santi).toContain('14:00');
    expect(santi).not.toContain('09:30');
    expect(santi).not.toContain('14:30');
    expect(santi).not.toContain('15:00');
    expect(santi).not.toContain('16:00');
  });

  it('Fede abre 09:00 y con 30min el último inicio es 14:30', () => {
    const fede = internalBookingTimes('Fede Diaz', '2026-12-31', 30, ALL_TIMES);
    expect(fede).toContain('09:00');
    expect(fede).toContain('14:30');
    expect(fede).not.toContain('15:00');
  });

  it('falla cerrado sin duración conocida', () => {
    expect(internalBookingTimes('Santi Ducca', '2026-12-24', null, ALL_TIMES)).toEqual([]);
  });

  it('no cambia nada en un día normal', () => {
    expect(internalBookingTimes('Santi Ducca', '2026-12-10', 30, ALL_TIMES)).toEqual(ALL_TIMES);
  });
});

describe('internalCutoffError — sin wrap de medianoche (S5)', () => {
  it('rechaza 23:30 con 60min: el cálculo no vuelve a 00:30', () => {
    expect(internalCutoffError('2026-12-24', '23:30', 60)).toBeInstanceOf(Error);
    expect(internalCutoffError('2026-12-31', '23:50', 30)).toBeInstanceOf(Error);
  });

  it('marca los errores de corte para que los consumidores los distingan', () => {
    expect(internalCutoffError('2026-12-24', '16:00', 30)?.name).toBe('InternalCutoffError');
  });
});
