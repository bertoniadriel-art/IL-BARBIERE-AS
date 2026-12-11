/**
 * BlockTurnModal — internal cutoff on 24/12 and 31/12 (S5).
 *
 * BlockTurnModal is the other consumer of createAppointment (recurring /
 * blocked-turn generator). Because the shared write path now rejects a shift
 * that crosses 15:00 on those two dates, this modal must (a) not offer those
 * times and (b) report the cutoff instead of the misleading generic
 * "no se pudo crear ningún turno / horario ocupado" failure, while keeping its
 * previous behaviour on every ordinary date.
 *
 * No network, no credentials: supabase is mocked at the client boundary.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BlockTurnModal } from '../components/BlockTurnModal';

const mock = vi.hoisted(() => {
  const inserts: Record<string, unknown>[] = [];
  const services = [
    { id: 'svc-30', name: 'Corte', price: 16000, duration_min: 30 },
    { id: 'svc-60', name: 'Corte + Barba', price: 22000, duration_min: 60 },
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
        order: () => query,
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
        then: (
          onFulfilled: (value: unknown) => unknown,
          onRejected?: (reason: unknown) => unknown
        ) => Promise.resolve({ data: services, error: null }).then(onFulfilled, onRejected),
      };
      return query;
    }

    const query: Record<string, unknown> = {
      select: () => query,
      order: () => query,
      then: (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(onFulfilled, onRejected),
    };
    return query;
  }

  return { inserts, services, from };
});

vi.mock('@/shared/lib/supabase-client', () => ({ supabase: { from: mock.from } }));

const SANTI = { id: 'barber-001', name: 'Santi Ducca' };

interface SubmitOptions {
  date: string;
  time: string;
  service?: 'Corte' | 'Corte + Barba';
}

async function submitBlockTurn({ date, time, service = 'Corte' }: SubmitOptions) {
  const view = render(
    <BlockTurnModal barber={SANTI} isOpen onClose={vi.fn()} onSuccess={vi.fn()} />
  );

  if (service === 'Corte + Barba') {
    fireEvent.click(await screen.findByRole('button', { name: /Corte \+ Barba/ }));
  } else {
    await screen.findByRole('button', { name: /^Corte \$/ });
  }

  fireEvent.change(screen.getByPlaceholderText('Nombre del cliente'), {
    target: { value: 'Cliente Ficticio' },
  });

  const dateInput = view.container.querySelector('input[type="date"]');
  if (!dateInput) throw new Error('Falta el input de fecha');
  fireEvent.change(dateInput, { target: { value: date } });

  const timeSelect = view.container.querySelector('select');
  if (!timeSelect) throw new Error('Falta el selector de hora');
  fireEvent.change(timeSelect, { target: { value: time } });

  fireEvent.click(screen.getByRole('button', { name: 'Confirmar turno' }));
}

beforeEach(() => {
  mock.inserts.length = 0;
});

describe('BlockTurnModal — 24/12 y 31/12 cierran a las 15:00 (S5)', () => {
  it('reporta el corte y no inserta a las 16:00', async () => {
    await submitBlockTurn({ date: '2026-12-24', time: '16:00' });

    expect(await screen.findByText(/terminar hasta las 15:00/)).toBeInTheDocument();
    expect(mock.inserts).toHaveLength(0);
  });

  it('no confunde el corte con un horario ocupado', async () => {
    await submitBlockTurn({ date: '2026-12-31', time: '15:00' });

    expect(await screen.findByText(/terminar hasta las 15:00/)).toBeInTheDocument();
    expect(screen.queryByText(/horarios ya estén ocupados/)).not.toBeInTheDocument();
  });

  it('acepta 14:00 con 60min (termina 15:00) e inserta con la duración real', async () => {
    await submitBlockTurn({ date: '2026-12-24', time: '14:00', service: 'Corte + Barba' });

    await waitFor(() => expect(mock.inserts).toHaveLength(1));
    expect(mock.inserts[0]).toMatchObject({
      barber_id: SANTI.id,
      service_id: 'svc-60',
      appointment_date: '2026-12-24',
      appointment_time: '14:00',
    });
  });

  it('rechaza 14:30 con 60min (termina 15:30)', async () => {
    await submitBlockTurn({ date: '2026-12-24', time: '14:30', service: 'Corte + Barba' });

    expect(await screen.findByText(/terminar hasta las 15:00/)).toBeInTheDocument();
    expect(mock.inserts).toHaveLength(0);
  });

  it('conserva el comportamiento de un día normal: 16:00 del 10/12 se crea', async () => {
    await submitBlockTurn({ date: '2026-12-10', time: '16:00' });

    await waitFor(() => expect(mock.inserts).toHaveLength(1));
    expect(mock.inserts[0]).toMatchObject({
      appointment_date: '2026-12-10',
      appointment_time: '16:00',
    });
    expect(await screen.findByText(/1 turno creado/)).toBeInTheDocument();
  });
});
