/**
 * ScannerModule — S2 / issue #44
 *
 * RED first: el escáner debe distinguir "QR inválido" de "QR fuera de término"
 * y permitir el cierre tardío con confirmación explícita.
 */

/// <reference types="@testing-library/jest-dom" />
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const qr = vi.hoisted(() => ({
  scanFile: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
}));

vi.mock('html5-qrcode', () => ({
  Html5Qrcode: class {
    start = qr.start;
    stop = qr.stop;
    scanFile = qr.scanFile;
  },
}));

const api = vi.hoisted(() => {
  const rows: any[] = [];
  const updates: Array<{ values: any; filters: Array<[string, any]> }> = [];

  const matches = (filters: Array<[string, any]>, row: any) =>
    filters.every(([col, val]) => (Array.isArray(val) ? val.includes(row[col]) : row[col] === val));

  const chain = (filters: Array<[string, any]>) => {
    const builder: any = {
      eq: (col: string, val: any) => {
        filters.push([col, val]);
        return builder;
      },
      in: (col: string, val: any) => {
        filters.push([col, val]);
        return builder;
      },
      single: async () => {
        const found = rows.find((row) => matches(filters, row));
        return { data: found ?? null, error: found ? null : { message: 'no rows' } };
      },
      select: async () => {
        const values = (builder as any).__values;
        updates.push({ values, filters });
        const found = rows.filter((row) => matches(filters, row));
        for (const row of found) Object.assign(row, values);
        return { data: found.map((row) => ({ id: row.id })), error: null };
      },
    };
    return builder;
  };

  const client = {
    from: (_table: string) => ({
      select: (_cols?: string) => chain([]),
      update: (values: any) => {
        const builder: any = chain([]);
        (builder as any).__values = values;
        return builder;
      },
    }),
  };

  return { rows, updates, client };
});

vi.mock('@/shared/lib/supabase', () => ({ supabase: api.client }));

import { ScannerModule } from './ScannerModule';

const AHORA = new Date(2026, 5, 15, 12, 0, 0); // 2026-06-15 12:00 local
const BARBER_ID = 'barber-1';

function turno(overrides: Record<string, any> = {}) {
  return {
    id: 'apt-1',
    barber_id: BARBER_ID,
    client_name: 'Cliente Test',
    status: 'confirmed',
    appointment_date: '2026-06-15',
    appointment_time: '11:30:00',
    qr_hash: 'QR-1',
    ...overrides,
  };
}

async function escanear(texto: string) {
  qr.scanFile.mockResolvedValueOnce(texto);
  const { container } = render(<ScannerModule barberId={BARBER_ID} />);
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(['qr'], 'qr.png', { type: 'image/png' });
  fireEvent.change(input, { target: { files: [file] } });
  return container;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(AHORA);
  api.rows.length = 0;
  api.updates.length = 0;
  qr.scanFile.mockReset();
  qr.start.mockReset();
  qr.stop.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ScannerModule — S2/#44', () => {
  it('dentro de la ventana: registra el turno sin pedir confirmación', async () => {
    api.rows.push(turno());

    await escanear('QR-1');

    expect(await screen.findByText('Check-in exitoso')).toBeInTheDocument();
    expect(api.updates).toHaveLength(1);
    expect(api.updates[0].values).toEqual({ status: 'attended' });
    expect(api.rows[0].status).toBe('attended');
  });

  it('hoy pasadas las 2 h: ofrece cerrar con confirmación y no escribe en la DB', async () => {
    api.rows.push(turno({ appointment_time: '09:00:00' }));

    await escanear('QR-1');

    expect(await screen.findByText(/VÁLIDO POR 2 HORAS/)).toBeInTheDocument();
    expect(api.updates).toHaveLength(0);
    expect(api.rows[0].status).toBe('confirmed');
  });

  it('hoy pasadas las 2 h: al confirmar, corre el cierre normal', async () => {
    api.rows.push(turno({ appointment_time: '09:00:00' }));

    await escanear('QR-1');

    const confirmar = await screen.findByRole('button', { name: /cerrar turno igual/i });
    fireEvent.click(confirmar);

    expect(await screen.findByText('Check-in exitoso')).toBeInTheDocument();
    expect(api.updates).toHaveLength(1);
    expect(api.rows[0].status).toBe('attended');
  });

  it('turno de ayer: se trata como fuera de término, con confirmación', async () => {
    api.rows.push(turno({ appointment_date: '2026-06-14', appointment_time: '18:30:00' }));

    await escanear('QR-1');

    expect(await screen.findByText(/VÁLIDO POR 2 HORAS/)).toBeInTheDocument();
    expect(api.updates).toHaveLength(0);

    const confirmar = await screen.findByRole('button', { name: /cerrar turno igual/i });
    fireEvent.click(confirmar);

    expect(await screen.findByText('Check-in exitoso')).toBeInTheDocument();
    expect(api.rows[0].status).toBe('attended');
  });

  it('QR desconocido: lo rechaza como inválido y no escribe', async () => {
    await escanear('QR-FALSO');

    expect(await screen.findByText('TURNO NO ENCONTRADO O INVÁLIDO')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cerrar turno igual/i })).not.toBeInTheDocument();
    expect(api.updates).toHaveLength(0);
  });

  it('turno con fecha malformada: lo rechaza como inválido y no escribe', async () => {
    api.rows.push(turno({ appointment_date: '15/06/2026' }));

    await escanear('QR-1');

    expect(await screen.findByText(/NO ES VÁLIDO/i)).toBeInTheDocument();
    expect(api.updates).toHaveLength(0);
  });

  it('turno de un día futuro: lo rechaza como inválido y no escribe', async () => {
    api.rows.push(turno({ appointment_date: '2026-06-16' }));

    await escanear('QR-1');

    expect(await screen.findByText(/NO PARA HOY/i)).toBeInTheDocument();
    expect(api.updates).toHaveLength(0);
  });

  it('turno ya atendido: no vuelve a registrarlo', async () => {
    api.rows.push(turno({ status: 'attended', appointment_time: '09:00:00' }));

    await escanear('QR-1');

    expect(await screen.findByText('ESTE TURNO YA FUE REGISTRADO')).toBeInTheDocument();
    expect(api.updates).toHaveLength(0);
  });
});
