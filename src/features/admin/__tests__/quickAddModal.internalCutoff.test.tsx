/**
 * QuickAddModal — internal 15:00 cutoff on 24/12 and 31/12 (S5).
 *
 * Both dates are closed to the public but staff still load their OWN shifts
 * through the internal modal, and those shifts must FINISH by 15:00 (last 30
 * min start 14:30, last 60 min start 14:00). The modal used to offer a
 * hardcoded 08:00–20:00 list, so anyone could submit 16:00.
 *
 * These are component-level tests against the real submit path: supabase is
 * mocked at the client boundary, so an accepted booking is proved by the insert
 * payload and a rejected one by an UNCHANGED insert count.
 *
 * No network, no credentials.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QuickAddModal } from '../components/QuickAddModal';

const mock = vi.hoisted(() => {
  const inserts: Record<string, unknown>[] = [];
  const services = [
    { id: 'svc-30', name: 'Corte', price: 16000, duration_min: 30 },
    { id: 'svc-60', name: 'Corte + Barba', price: 22000, duration_min: 60 },
  ];

  // Every table the modal/appointmentService touch during a submit.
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
        order: () => query,
        eq: (column: string, value: string) => {
          if (column === 'id') id = value;
          return query;
        },
        // Server-side duration lookup of createAppointment().
        single: () => {
          const found = services.find((svc) => svc.id === id);
          return Promise.resolve({
            data: found ? { duration_min: found.duration_min } : null,
            error: null,
          });
        },
        // The modal loads the service catalog with .select().order().
        then: (
          onFulfilled: (value: unknown) => unknown,
          onRejected?: (reason: unknown) => unknown
        ) => Promise.resolve({ data: services, error: null }).then(onFulfilled, onRejected),
      };
      return query;
    }

    // vip_clients (VIP discount lookup) and anything else: no rows.
    const query: Record<string, unknown> = {
      select: () => query,
      eq: () => query,
      order: () => query,
      single: () => Promise.resolve({ data: null, error: null }),
      then: (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(onFulfilled, onRejected),
    };
    return query;
  }

  return { inserts, services, from };
});

vi.mock('@/shared/lib/supabase-client', () => ({
  supabase: { from: mock.from },
}));

const SANTI = { id: 'barber-001', name: 'Santi Ducca' };
const FEDE = { id: 'barber-002', name: 'Fede Diaz' };

interface SubmitOptions {
  barber: { id: string; name: string };
  date: string;
  time: string;
  service?: 'Corte' | 'Corte + Barba';
}

async function submitQuickAdd({ barber, date, time, service = 'Corte' }: SubmitOptions) {
  const view = render(
    <QuickAddModal barber={barber} isOpen onClose={vi.fn()} onSuccess={vi.fn()} />
  );

  if (service === 'Corte + Barba') {
    fireEvent.click(await screen.findByRole('button', { name: /Corte \+ Barba/ }));
    await waitFor(() => expect(screen.getByText(/22\.000/)).toBeInTheDocument());
  } else {
    // The first service is preselected once the catalog loads.
    await screen.findByRole('button', { name: /^Corte \$/ });
  }

  fireEvent.change(screen.getByPlaceholderText('Ej: Juan Pérez'), {
    target: { value: 'Cliente Ficticio' },
  });

  const dateInput = view.container.querySelector('input[type="date"]');
  if (!dateInput) throw new Error('Falta el input de fecha');
  fireEvent.change(dateInput, { target: { value: date } });

  const timeSelect = view.container.querySelector('select');
  if (!timeSelect) throw new Error('Falta el selector de hora');
  fireEvent.change(timeSelect, { target: { value: time } });

  fireEvent.click(screen.getByRole('button', { name: 'Confirmar turno' }));

  return view;
}

beforeEach(() => {
  mock.inserts.length = 0;
});

describe('QuickAddModal — 24/12 y 31/12 cierran a las 15:00 (S5)', () => {
  it('rechaza un turno después de las 15:00 sin insertar nada (Santi, 16:00, 30min)', async () => {
    await submitQuickAdd({ barber: SANTI, date: '2026-12-24', time: '16:00' });

    expect(
      await screen.findByText(/Ese día los turnos van dentro del horario/)
    ).toBeInTheDocument();
    expect(mock.inserts).toHaveLength(0);
  });

  it('rechaza 15:00 con 30min porque termina 15:30 (Fede)', async () => {
    await submitQuickAdd({
      barber: FEDE,
      date: '2026-12-31',
      time: '15:00',
      service: 'Corte',
    });

    expect(
      await screen.findByText(/Ese día los turnos van dentro del horario/)
    ).toBeInTheDocument();
    expect(mock.inserts).toHaveLength(0);
  });

  it('permite 14:30 con 30min para ambos barberos (termina 15:00)', async () => {
    await submitQuickAdd({ barber: SANTI, date: '2026-12-24', time: '14:30' });
    await waitFor(() => expect(mock.inserts).toHaveLength(1));

    await submitQuickAdd({ barber: FEDE, date: '2026-12-24', time: '14:30' });
    await waitFor(() => expect(mock.inserts).toHaveLength(2));

    expect(mock.inserts[0]).toMatchObject({
      barber_id: SANTI.id,
      appointment_date: '2026-12-24',
      appointment_time: '14:30',
    });
    expect(mock.inserts[1]).toMatchObject({
      barber_id: FEDE.id,
      appointment_date: '2026-12-24',
      appointment_time: '14:30',
    });
  });

  it('permite 14:00 con 60min pero rechaza 14:30 con 60min', async () => {
    await submitQuickAdd({
      barber: SANTI,
      date: '2026-12-31',
      time: '14:00',
      service: 'Corte + Barba',
    });
    await waitFor(() => expect(mock.inserts).toHaveLength(1));

    await submitQuickAdd({
      barber: SANTI,
      date: '2026-12-31',
      time: '14:30',
      service: 'Corte + Barba',
    });

    expect(
      await screen.findByText(/Ese día los turnos van dentro del horario/)
    ).toBeInTheDocument();
    expect(mock.inserts).toHaveLength(1);
  });

  it('conserva la apertura interna de cada barbero (Fede 09:00 sí, Santi 09:30 no)', async () => {
    await submitQuickAdd({ barber: FEDE, date: '2026-12-31', time: '09:00' });
    await waitFor(() => expect(mock.inserts).toHaveLength(1));

    await submitQuickAdd({ barber: SANTI, date: '2026-12-31', time: '09:30' });

    expect(
      await screen.findByText(/Ese día los turnos van dentro del horario/)
    ).toBeInTheDocument();
    expect(mock.inserts).toHaveLength(1);
  });

  it('no restringe otros días: 16:00 del 10/12 se sigue cargando igual', async () => {
    await submitQuickAdd({ barber: FEDE, date: '2026-12-10', time: '16:00' });

    await waitFor(() => expect(mock.inserts).toHaveLength(1));
    expect(mock.inserts[0]).toMatchObject({
      barber_id: FEDE.id,
      appointment_date: '2026-12-10',
      appointment_time: '16:00',
    });
  });
});
