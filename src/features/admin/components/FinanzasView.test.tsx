/// <reference types="@testing-library/jest-dom" />
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { addDays, format } from 'date-fns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * FinanzasView — S1 / issue #43 y S3 / issue #46
 *
 * #43: los turnos de días pasados que quedaron confirmed/pending tienen que
 * verse en «Sin cerrar» y poder cobrarse/fiarse desde el panel.
 * #46: si el cobro falla, se avisa en español y se revierte el cambio optimista.
 */

const TODAY = format(new Date(), 'yyyy-MM-dd');
const YESTERDAY = format(addDays(new Date(), -1), 'yyyy-MM-dd');

const db = vi.hoisted(() => {
  const queries: Array<{ table: string; ops: Array<[string, string, unknown]> }> = [];
  const state = { rows: [] as unknown[], unclosedRows: [] as unknown[] };

  function chain() {
    const ops: Array<[string, string, unknown]> = [];
    queries.push({ table: 'appointments', ops });
    const builder: Record<string, unknown> = {};
    for (const op of ['eq', 'gte', 'lte', 'lt', 'in', 'not', 'order']) {
      builder[op] = (col: string, val: unknown) => {
        ops.push([op, col, val]);
        return builder;
      };
    }
    builder.then = (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) => {
      const isUnclosed = ops.some(([op, col]) => op === 'lt' && col === 'appointment_date');
      const data = isUnclosed ? state.unclosedRows : state.rows;
      return Promise.resolve({ data, error: null }).then(onFulfilled, onRejected);
    };
    return builder;
  }

  return { queries, state, from: () => ({ select: () => chain() }) };
});

vi.mock('@/shared/lib/supabase', () => ({ supabase: { from: db.from } }));

const service = vi.hoisted(() => ({ registerPayment: vi.fn() }));
vi.mock('@/features/admin/services/appointmentService', () => service);

import { CLOSING_MESSAGES } from '../lib/appointments-closing';
import { FinanzasView } from './FinanzasView';

function appointment(over: Record<string, unknown>) {
  return {
    id: 'f1',
    status: 'confirmed',
    final_price: 14000,
    deposit_paid: false,
    client_name: 'Cliente',
    appointment_date: TODAY,
    appointment_time: '10:00:00',
    ...over,
  };
}

describe('FinanzasView — S1/#43 turnos pasados sin cerrar', () => {
  beforeEach(() => {
    db.queries.length = 0;
    db.state.rows = [];
    db.state.unclosedRows = [];
    service.registerPayment.mockReset().mockResolvedValue({ error: null });
  });

  afterEach(() => vi.restoreAllMocks());

  it('pide aparte los turnos abiertos anteriores a la ventana mes ∪ semana', async () => {
    // -75 días queda siempre antes del inicio de mes, o sea fuera de la ventana
    // que usa fetchFinanzas() para las métricas.
    const oldDay = format(addDays(new Date(), -75), 'yyyy-MM-dd');
    db.state.unclosedRows = [
      appointment({ id: 'old-1', client_name: 'Deuda Vieja', appointment_date: oldDay }),
    ];
    render(<FinanzasView barber={{ id: 'b1' }} />);

    expect(await screen.findByText('Sin cerrar (1)')).toBeInTheDocument();
    expect(screen.getByText('Deuda Vieja')).toBeInTheDocument();

    const backlog = db.queries.find((q) =>
      q.ops.some(([op, col]) => op === 'lt' && col === 'appointment_date')
    );
    expect(backlog?.ops).toContainEqual(['lt', 'appointment_date', TODAY]);
    expect(backlog?.ops).toContainEqual(['in', 'status', ['pending', 'confirmed']]);
    // Las métricas siguen saliendo solo de la ventana mes ∪ semana.
    expect(backlog?.ops.some(([op, col]) => op === 'gte' && col === 'appointment_date')).toBe(
      false
    );
    expect(screen.getAllByText('0 turnos cobrados')).toHaveLength(3);

    fireEvent.click(screen.getByRole('button', { name: 'Cobrar' }));

    await waitFor(() => expect(service.registerPayment).toHaveBeenCalledWith('old-1', 'paid'));
    await waitFor(() => expect(screen.queryByText(/Sin cerrar/)).not.toBeInTheDocument());
  });

  it('lista un confirmed de ayer en «Sin cerrar» y lo cobra por el camino existente', async () => {
    db.state.rows = [
      appointment({ id: 'past-1', client_name: 'Juan de Ayer', appointment_date: YESTERDAY }),
    ];
    render(<FinanzasView barber={{ id: 'b1' }} />);

    expect(await screen.findByText('Sin cerrar (1)')).toBeInTheDocument();
    expect(screen.getByText('Juan de Ayer')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cobrar' }));

    await waitFor(() => expect(service.registerPayment).toHaveBeenCalledWith('past-1', 'paid'));
    await waitFor(() => expect(screen.queryByText(/Sin cerrar/)).not.toBeInTheDocument());
  });

  it('fiar un turno pasado tampoco lo deja «sin cerrar»', async () => {
    db.state.rows = [
      appointment({ id: 'past-2', client_name: 'Cliente Fiado', appointment_date: YESTERDAY }),
    ];
    render(<FinanzasView barber={{ id: 'b1' }} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Fiar' }));

    await waitFor(() => expect(service.registerPayment).toHaveBeenCalledWith('past-2', 'debt'));
    await waitFor(() => expect(screen.queryByText(/Sin cerrar/)).not.toBeInTheDocument());
  });

  it('mantiene la lista de cobros de hoy y no mete los turnos de hoy en «Sin cerrar»', async () => {
    db.state.rows = [
      appointment({ id: 'today-1', status: 'attended', client_name: 'Cliente de Hoy' }),
    ];
    render(<FinanzasView barber={{ id: 'b1' }} />);

    expect(await screen.findByText('Cliente de Hoy')).toBeInTheDocument();
    expect(screen.getByText('Cobrado ✓')).toBeInTheDocument();
    expect(screen.queryByText(/Sin cerrar/)).not.toBeInTheDocument();

    // La ventana de carga mes ∪ semana sigue igual que antes del cambio.
    const mainQuery = db.queries[0];
    expect(mainQuery?.ops).toContainEqual(['gte', 'appointment_date', expect.any(String)]);
    expect(mainQuery?.ops).toContainEqual(['lte', 'appointment_date', expect.any(String)]);
    expect(mainQuery?.ops).toContainEqual(['not', 'status', 'eq']);
    expect(
      mainQuery?.ops.some(
        ([op, col, val]) => op === 'gte' && col === 'appointment_date' && val === TODAY
      )
    ).toBe(false);
  });
});

describe('FinanzasView — S3/#46 errores visibles', () => {
  beforeEach(() => {
    db.queries.length = 0;
    db.state.rows = [];
    service.registerPayment.mockReset().mockResolvedValue({ error: null });
  });

  afterEach(() => vi.restoreAllMocks());

  it('avisa y revierte el cobro optimista cuando falla, y reintenta sin duplicar', async () => {
    db.state.rows = [
      appointment({ id: 'past-3', client_name: 'Cliente Fallido', appointment_date: YESTERDAY }),
    ];
    service.registerPayment.mockResolvedValueOnce({ error: new Error('sin red') });
    render(<FinanzasView barber={{ id: 'b1' }} />);

    expect(await screen.findByText('Sin cerrar (1)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar' }));

    expect(await screen.findByText(CLOSING_MESSAGES.charge)).toBeInTheDocument();
    // Rollback: la fila vuelve a «Sin cerrar» y ofrece Cobrar de nuevo.
    expect(screen.getByText('Sin cerrar (1)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cobrar' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    await waitFor(() => expect(service.registerPayment).toHaveBeenCalledTimes(2));
    expect(service.registerPayment).toHaveBeenNthCalledWith(1, 'past-3', 'paid');
    expect(service.registerPayment).toHaveBeenNthCalledWith(2, 'past-3', 'paid');
    await waitFor(() => expect(screen.queryByText(/Sin cerrar/)).not.toBeInTheDocument());
    expect(screen.queryByText(CLOSING_MESSAGES.charge)).not.toBeInTheDocument();
  });
});
