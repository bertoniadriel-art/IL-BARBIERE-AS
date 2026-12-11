/**
 * CalendarView — overbook ("Sobreturno") path (S5).
 *
 * Two contracts are pinned here:
 *
 * 1. ORDINARY DATE = PREVIOUS BEHAVIOUR, unchanged. The overbook insert has
 *    always gone out with NO service_id (the schema column is nullable) and
 *    without the barber choosing a service. That stays exactly as it was: no
 *    catalog read, no service select, no service_id in the payload, no added
 *    validation.
 * 2. 24/12 and 31/12 (closed to the public, staff loads own shifts until 15:00)
 *    = a service is required, and only there, because its real duration is the
 *    only trustworthy way to prove the shift ends by 15:00. No default service
 *    is invented: the barber picks a real catalog row.
 *
 * No network, no credentials: supabase is mocked at the client boundary.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarView } from '../components/CalendarView';

const mock = vi.hoisted(() => {
  const inserts: Record<string, unknown>[] = [];
  const services = [
    { id: 'svc-30', name: 'Corte', price: 16000, duration_min: 30 },
    { id: 'svc-60', name: 'Corte + Barba', price: 22000, duration_min: 60 },
  ];
  const catalogReads: string[] = [];

  function thenable(payload: { data: unknown; error: null }) {
    return {
      then: (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
        Promise.resolve(payload).then(onFulfilled, onRejected),
    };
  }

  function from(table: string) {
    if (table === 'appointments') {
      const query = {
        insert: (row: Record<string, unknown>) => {
          inserts.push(row);
          return Promise.resolve({ error: null });
        },
        select: () => query,
        eq: () => query,
        gte: () => query,
        lte: () => query,
        order: () => query,
        ...thenable({ data: [], error: null }),
      };
      return query;
    }

    if (table === 'services') {
      catalogReads.push(table);
      const query = {
        select: () => query,
        order: () => query,
        ...thenable({ data: services, error: null }),
      };
      return query;
    }

    const query = {
      select: () => query,
      order: () => query,
      ...thenable({ data: [], error: null }),
    };
    return query;
  }

  return { inserts, services, catalogReads, from };
});

vi.mock('@/shared/lib/supabase', () => ({ supabase: { from: mock.from } }));
vi.mock('@/shared/lib/supabase-client', () => ({ supabase: { from: mock.from } }));

vi.mock('../components/AppointmentCard', () => ({
  AppointmentCard: () => <div data-testid='appointment-card' />,
}));

function input(selector: string): HTMLInputElement {
  const el = document.querySelector(selector);
  if (!el) throw new Error(`Falta ${selector}`);
  return el as HTMLInputElement;
}

interface OverbookOptions {
  date: string;
  time: string;
  serviceId?: string;
}

async function fillOverbook({ date, time, serviceId }: OverbookOptions) {
  fireEvent.click(await screen.findByRole('button', { name: /Agregar Sobreturno/ }));
  await screen.findByText('Forzar turno manual');

  fireEvent.change(screen.getByPlaceholderText('Ej: Juan Pérez'), {
    target: { value: 'Cliente Ficticio' },
  });
  fireEvent.change(input('input[type="date"]'), { target: { value: date } });
  fireEvent.change(input('input[type="time"]'), { target: { value: time } });

  if (serviceId) {
    const serviceSelect = await screen.findByRole('combobox');
    await waitFor(() => expect(serviceSelect.querySelectorAll('option').length).toBeGreaterThan(1));
    fireEvent.change(serviceSelect, { target: { value: serviceId } });
  }
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: /Confirmar Sobreturno/ }));
}

beforeEach(() => {
  mock.inserts.length = 0;
  mock.catalogReads.length = 0;
});

describe('CalendarView sobreturno — días normales conservan el flujo sin servicio', () => {
  it('crea el sobreturno del 10/12 a las 16:00 sin elegir servicio y con el payload anterior', async () => {
    render(<CalendarView barber={{ id: 'barber-002', name: 'Fede Diaz' }} />);
    await fillOverbook({ date: '2026-12-10', time: '16:00' });

    // Sin selector de servicio y sin lectura del catálogo: nada nuevo se exige.
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(mock.catalogReads).toHaveLength(0);
    expect(screen.getByRole('button', { name: /Confirmar Sobreturno/ })).toBeEnabled();

    submit();

    await waitFor(() => expect(mock.inserts).toHaveLength(1));
    // Payload idéntico al anterior: sin service_id.
    expect(mock.inserts[0]).not.toHaveProperty('service_id');
    expect(mock.inserts[0]).toMatchObject({
      barber_id: 'barber-002',
      appointment_date: '2026-12-10',
      appointment_time: '16:00',
      status: 'confirmed',
      client_phone: '0000000000',
    });
  });

  it('no consulta el catálogo ni en un día normal pasado a fecha interna sin recargar', async () => {
    render(<CalendarView barber={{ id: 'barber-001', name: 'Santi Ducca' }} />);
    await fillOverbook({ date: '2026-12-11', time: '11:00' });

    expect(mock.catalogReads).toHaveLength(0);
    submit();
    await waitFor(() => expect(mock.inserts).toHaveLength(1));
    expect(mock.inserts[0]).not.toHaveProperty('service_id');
  });
});

describe('CalendarView sobreturno — corte interno de 15:00 (S5)', () => {
  it('en 24/12 exige un servicio real del catálogo (sin preselección)', async () => {
    render(<CalendarView barber={{ id: 'barber-001', name: 'Santi Ducca' }} />);
    await fillOverbook({ date: '2026-12-24', time: '10:00' });

    const serviceSelect = await screen.findByRole('combobox');
    await waitFor(() => expect(serviceSelect.querySelectorAll('option').length).toBeGreaterThan(1));
    expect((serviceSelect as HTMLSelectElement).value).toBe('');
    expect(screen.getByRole('button', { name: /Confirmar Sobreturno/ })).toBeDisabled();
    expect(mock.inserts).toHaveLength(0);
  });

  it('carga un turno propio a las 10:00 del 24/12 con el service_id real', async () => {
    render(<CalendarView barber={{ id: 'barber-001', name: 'Santi Ducca' }} />);
    await fillOverbook({ date: '2026-12-24', time: '10:00', serviceId: 'svc-30' });
    submit();

    await waitFor(() => expect(mock.inserts).toHaveLength(1));
    expect(mock.inserts[0]).toMatchObject({
      barber_id: 'barber-001',
      service_id: 'svc-30',
      appointment_date: '2026-12-24',
      appointment_time: '10:00',
      status: 'confirmed',
    });
  });

  it('permite 14:00 con 60min', async () => {
    render(<CalendarView barber={{ id: 'barber-001', name: 'Santi Ducca' }} />);
    await fillOverbook({ date: '2026-12-24', time: '14:00', serviceId: 'svc-60' });
    submit();

    await waitFor(() => expect(mock.inserts).toHaveLength(1));
    expect(mock.inserts[0]).toMatchObject({ appointment_time: '14:00', service_id: 'svc-60' });
  });

  it('rechaza 14:30 con 60min sin insertar (termina 15:30)', async () => {
    render(<CalendarView barber={{ id: 'barber-001', name: 'Santi Ducca' }} />);
    await fillOverbook({ date: '2026-12-24', time: '14:30', serviceId: 'svc-60' });
    submit();

    expect(await screen.findByText(/entrar en el horario del barbero/)).toBeInTheDocument();
    expect(mock.inserts).toHaveLength(0);
  });

  it('rechaza 16:00 del 31/12 sin insertar', async () => {
    render(<CalendarView barber={{ id: 'barber-002', name: 'Fede Diaz' }} />);
    await fillOverbook({ date: '2026-12-31', time: '16:00', serviceId: 'svc-30' });
    submit();

    expect(await screen.findByText(/entrar en el horario del barbero/)).toBeInTheDocument();
    expect(mock.inserts).toHaveLength(0);
  });

  it('rechaza 08:00 del 24/12: Santi abre 10:00 ese día', async () => {
    render(<CalendarView barber={{ id: 'barber-001', name: 'Santi Ducca' }} />);
    await fillOverbook({ date: '2026-12-24', time: '08:00', serviceId: 'svc-30' });
    submit();

    expect(await screen.findByText(/entrar en el horario del barbero/)).toBeInTheDocument();
    expect(mock.inserts).toHaveLength(0);
  });
});
