import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AgendaView } from '../components/AgendaView';

const { ranges } = vi.hoisted(() => ({ ranges: [] as string[][] }));
vi.mock('@/shared/lib/supabase', () => ({
  supabase: {
    from(table: string) {
      let from = '';
      let through = '';
      let barber = '';
      const q = {
        select: () => q,
        eq: (k: string, v: string) => {
          if (k === 'barber_id') barber = v;
          return q;
        },
        not: () => q,
        // El panel también pide los turnos pasados sin cerrar (#43):
        // este stub no filtra, sólo tiene que soportar la cadena.
        lt: () => q,
        in: () => q,
        gte: (_k: string, v: string) => {
          from = v;
          return q;
        },
        lte: (_k: string, v: string) => {
          through = v;
          return q;
        },
        order: () => q,
        then: (resolve: (value: { data: unknown[]; error: null }) => void) => {
          const date = '2026-12-31';
          if (table === 'appointments') ranges.push([barber, from, through]);
          resolve({
            error: null,
            data:
              table === 'appointments' && from <= date && through >= date
                ? [
                    {
                      id: 'mock-festive',
                      status: 'confirmed',
                      client_name: 'Turno ficticio',
                      barber_id: barber,
                      appointment_date: date,
                      appointment_time: '11:00:00',
                      services: { name: 'Corte ficticio', duration_min: 60 },
                    },
                  ]
                : [],
          });
        },
      };
      return q;
    },
  },
}));

vi.mock('@/features/booking/services/availabilityService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/booking/services/availabilityService')>()),
  getBlockedSlotsForDay: vi.fn().mockResolvedValue(['12:00']),
}));

afterEach(() => vi.useRealTimers());

it('reads the selected barber through December 31 and opens that day with free slots', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T12:00:00-03:00'));
  const scroll = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: scroll,
  });

  render(<AgendaView barber={{ id: 'fede-test', name: 'Fede Diaz' }} />);
  fireEvent.click(screen.getByRole('button', { name: /disponibilidad próximos 14 días/i }));
  fireEvent.click(screen.getByRole('button', { name: /^diciembre$/i }));
  // December is paged 7 days per page; Dec 31 lives on page 3.
  fireEvent.click(await screen.findByRole('button', { name: 'Página 3' }));

  const day = await screen.findByRole('button', { name: /31 dic/i });
  expect(day.textContent).toContain('1/12');
  // S7: la lectura personal trae todo diciembre, no sólo la ventana visible.
  expect(ranges).toContainEqual(['fede-test', '2026-12-01', '2026-12-31']);
  fireEvent.click(day);
  expect(scroll).toHaveBeenCalled();
  const header = screen.getByRole('button', { name: /31 de diciembre/i });
  const section = header.parentElement;
  if (!section) throw new Error('Falta el detalle del día');
  expect(within(section).getByText('Turno ficticio')).toBeInTheDocument();
  expect(within(section).getByRole('button', { name: '10:30' })).toBeInTheDocument();
  // S7: la franja bloqueada se ve como bloqueada, no como libre ni como ocupada.
  expect(within(section).getByText(/12:00/)).toBeInTheDocument();
  await waitFor(() => {
    expect(within(section).queryByRole('button', { name: '11:30' })).not.toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: '12:00' })).not.toBeInTheDocument();
  });
});
