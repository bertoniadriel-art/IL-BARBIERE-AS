/// <reference types="@testing-library/jest-dom" />
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { addDays, format } from 'date-fns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * AgendaView — S1 / issue #43 y S3 / issue #46
 *
 * #43: un turno confirmed/pending de un día pasado tiene que verse y poder
 * cerrarse desde el panel, sin que la vista de hoy cambie.
 * #46: si la escritura falla, el barbero ve un mensaje en español y el
 * cambio optimista se revierte.
 */

const TODAY = format(new Date(), 'yyyy-MM-dd');
const YESTERDAY = format(addDays(new Date(), -1), 'yyyy-MM-dd');
const LIMIT = format(addDays(new Date(), 14), 'yyyy-MM-dd');

const db = vi.hoisted(() => {
  const queries: Array<{ table: string; ops: Array<[string, string, unknown]> }> = [];
  const state = {
    vip: [] as unknown[],
    agenda: [] as unknown[],
    unclosed: [] as unknown[],
    unclosedError: null as unknown,
  };

  function chain(table: string) {
    const ops: Array<[string, string, unknown]> = [];
    queries.push({ table, ops });
    const builder: Record<string, unknown> = {};
    for (const op of ['eq', 'gte', 'lte', 'lt', 'in', 'not', 'order']) {
      builder[op] = (col: string, val: unknown) => {
        ops.push([op, col, val]);
        return builder;
      };
    }
    builder.then = (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) => {
      const isUnclosed = ops.some(([op, col]) => op === 'lt' && col === 'appointment_date');
      const data = table === 'vip_clients' ? state.vip : isUnclosed ? state.unclosed : state.agenda;
      const error = isUnclosed ? state.unclosedError : null;
      return Promise.resolve({ data, error }).then(onFulfilled, onRejected);
    };
    return builder;
  }

  return { queries, state, from: (table: string) => ({ select: () => chain(table) }) };
});

const shopClock = vi.hoisted(() => ({ today: null as Date | null }));

vi.mock('@/shared/lib/supabase', () => ({ supabase: { from: db.from } }));

// El día del local se fija solo en el test que lo necesita; el resto delega en
// el `shopToday()` real para no alterar el comportamiento de la agenda.
vi.mock('@/features/admin/services/agendaDays', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/admin/services/agendaDays')>();
  return { ...actual, shopToday: () => shopClock.today ?? actual.shopToday() };
});

const service = vi.hoisted(() => ({
  updateAppointmentStatus: vi.fn(),
  confirmAppointment: vi.fn(),
  moveAppointment: vi.fn(),
  // BlockTurnModal (rendered through AgendaView) ahora usa la ventana interna,
  // que no existía cuando se escribió este test: se pasa sin filtrar.
  internalBookingTimes: (_name: string, _date: string, _duration: number | null, base: string[]) =>
    base,
}));
vi.mock('@/features/admin/services/appointmentService', () => service);

vi.mock('@/features/booking/services/availabilityService', () => ({
  expandSlots: () => [],
  getBlockedSlotsForDay: async () => [],
  getBookedSlots: async () => [],
}));

import { CLOSING_MESSAGES } from '../lib/appointments-closing';
import { AgendaView } from './AgendaView';

function appointment(over: Record<string, unknown>) {
  return {
    id: 'a1',
    status: 'confirmed',
    deposit_paid: false,
    final_price: 14000,
    client_name: 'Cliente',
    client_phone: null,
    appointment_date: TODAY,
    appointment_time: '10:00:00',
    qr_hash: null,
    barber_id: 'b1',
    services: { name: 'Corte', duration_min: 30 },
    is_fixed_weekly: false,
    ...over,
  };
}

function renders() {
  return render(<AgendaView barber={{ id: 'b1', name: 'Santi' }} />);
}

/** Consulta de «Sin cerrar»: es la única que filtra la fecha con `lt`. */
function findUnclosedQuery() {
  return db.queries.find((q) =>
    q.ops.some(([op, col]) => op === 'lt' && col === 'appointment_date')
  );
}

describe('AgendaView — S1/#43 turnos pasados sin cerrar', () => {
  beforeEach(() => {
    db.queries.length = 0;
    db.state.vip = [];
    db.state.agenda = [];
    db.state.unclosed = [];
    db.state.unclosedError = null;
    shopClock.today = null;
    service.updateAppointmentStatus.mockReset().mockResolvedValue({ error: null });
    service.confirmAppointment.mockReset();
  });

  afterEach(() => vi.restoreAllMocks());

  it('muestra un confirmed de ayer en «Sin cerrar» y lo cierra por el camino existente', async () => {
    db.state.unclosed = [
      appointment({ id: 'past-1', client_name: 'Juan de Ayer', appointment_date: YESTERDAY }),
    ];
    renders();

    expect(await screen.findByText('Sin cerrar (1)')).toBeInTheDocument();
    expect(screen.getByText('Juan de Ayer')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cobrar' }));

    await waitFor(() =>
      expect(service.updateAppointmentStatus).toHaveBeenCalledWith('past-1', 'attended')
    );
    // La fila desaparece recién cuando el servidor confirmó la escritura.
    await waitFor(() => expect(screen.queryByText(/Sin cerrar/)).not.toBeInTheDocument());
    expect(screen.queryByText('Juan de Ayer')).not.toBeInTheDocument();
  });

  it('mantiene la vista de hoy igual y acota «Sin cerrar» a fechas anteriores a hoy', async () => {
    db.state.agenda = [appointment({ id: 'today-1', client_name: 'Cliente de Hoy' })];
    renders();

    expect(await screen.findByText('Cliente de Hoy')).toBeInTheDocument();
    expect(screen.queryByText(/Sin cerrar/)).not.toBeInTheDocument();

    const agendaQuery = db.queries.find(
      (q) =>
        q.table === 'appointments' &&
        !q.ops.some(([op, col]) => op === 'lt' && col === 'appointment_date')
    );
    expect(agendaQuery?.ops).toContainEqual(['gte', 'appointment_date', TODAY]);
    expect(agendaQuery?.ops).toContainEqual(['lte', 'appointment_date', LIMIT]);

    // El filtro de «Sin cerrar» no puede volver a ser gte(today) a secas.
    const unclosedQuery = db.queries.find((q) =>
      q.ops.some(([op, col]) => op === 'lt' && col === 'appointment_date')
    );
    expect(unclosedQuery?.ops).toContainEqual(['lt', 'appointment_date', TODAY]);
    expect(unclosedQuery?.ops).toContainEqual(['in', 'status', ['pending', 'confirmed']]);
    expect(unclosedQuery?.ops).not.toContainEqual(['gte', 'appointment_date', TODAY]);
  });

  it('usa el día del local (shopToday) como corte, no la fecha del navegador', async () => {
    // Un día del local muy lejos del día del navegador: en cualquier zona
    // horaria `shopToday()` y `new Date()` formatean fechas distintas.
    const shopDay = addDays(new Date(), -400);
    const shopDate = format(shopDay, 'yyyy-MM-dd');
    shopClock.today = shopDay;
    db.state.unclosed = [
      appointment({
        id: 'past-shop',
        client_name: 'Cliente del Local',
        appointment_date: format(addDays(shopDay, -1), 'yyyy-MM-dd'),
      }),
    ];

    renders();

    expect(await screen.findByText('Sin cerrar (1)')).toBeInTheDocument();
    expect(screen.getByText('Cliente del Local')).toBeInTheDocument();
    // El mismo día que usa agendaQueryRange(view) para abrir la agenda.
    expect(findUnclosedQuery()?.ops).toContainEqual(['lt', 'appointment_date', shopDate]);
  });

  it('si falla la consulta de «Sin cerrar», avisa el error en vez de ocultarlo', async () => {
    db.state.agenda = [appointment({ id: 'today-err', client_name: 'Cliente de Hoy' })];
    db.state.unclosedError = { message: 'sin red' };

    renders();

    expect(await screen.findByText(/No se pudo verificar la agenda/)).toBeInTheDocument();
  });
});

describe('AgendaView — S3/#46 errores visibles', () => {
  beforeEach(() => {
    db.queries.length = 0;
    db.state.vip = [];
    db.state.unclosed = [];
    db.state.unclosedError = null;
    shopClock.today = null;
    service.updateAppointmentStatus.mockReset().mockResolvedValue({ error: null });
    service.confirmAppointment.mockReset();
  });

  afterEach(() => vi.restoreAllMocks());

  it('avisa y revierte el cambio optimista cuando falla el cierre, y reintenta sin duplicar', async () => {
    db.state.agenda = [appointment({ id: 'today-2', client_name: 'Cliente Fallido' })];
    service.updateAppointmentStatus.mockResolvedValueOnce({ error: new Error('sin red') });
    renders();

    fireEvent.click(await screen.findByRole('button', { name: 'Presente' }));

    expect(await screen.findByText(CLOSING_MESSAGES.close)).toBeInTheDocument();
    // Rollback: el chip vuelve a «Confirmado» en vez de quedar «Atendido».
    expect(screen.getByText('Confirmado')).toBeInTheDocument();
    expect(screen.queryByText('Atendido')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    await waitFor(() => expect(service.updateAppointmentStatus).toHaveBeenCalledTimes(2));
    expect(service.updateAppointmentStatus).toHaveBeenNthCalledWith(1, 'today-2', 'attended');
    expect(service.updateAppointmentStatus).toHaveBeenNthCalledWith(2, 'today-2', 'attended');
    await waitFor(() => expect(screen.getByText('Atendido')).toBeInTheDocument());
    expect(screen.queryByText(CLOSING_MESSAGES.close)).not.toBeInTheDocument();
  });

  it('avisa cuando falla la cancelación en vez de salir en silencio', async () => {
    db.state.agenda = [
      appointment({ id: 'today-3', client_name: 'Cliente Cancelado', client_phone: '3409998877' }),
    ];
    const tab = { opener: {}, location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    service.updateAppointmentStatus.mockResolvedValueOnce({ error: new Error('sin red') });
    renders();

    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));

    expect(await screen.findByText(CLOSING_MESSAGES.cancel)).toBeInTheDocument();
    // No se manda ningún WhatsApp de cancelación si la escritura falló.
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.href).not.toContain('wa.me');
    expect(service.updateAppointmentStatus).toHaveBeenCalledWith('today-3', 'cancelled');
  });
});
