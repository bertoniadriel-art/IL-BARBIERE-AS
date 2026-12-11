import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { format } from 'date-fns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const today = format(new Date(), 'yyyy-MM-dd');
const row = {
  id: 'a1',
  status: 'confirmed',
  deposit_paid: false,
  final_price: null,
  client_name: 'Cliente Demo',
  client_phone: '3400000000',
  appointment_date: today,
  appointment_time: '23:30:00',
  qr_hash: 'h',
  barber_id: 'b1',
  services: { name: 'Corte', duration_min: 30 },
  is_fixed_weekly: false,
};

// Chainable query stub: every builder method returns itself; awaiting resolves the rows.
function query(data: unknown) {
  const q: any = new Proxy(
    {},
    {
      get: (_t, prop) =>
        prop === 'then' ? (res: (v: unknown) => void) => res({ data, error: null }) : () => q,
    }
  );
  return q;
}

vi.mock('@/shared/lib/supabase', () => ({
  supabase: {
    from: (table: string) => query(table === 'appointments' ? [row] : []),
    channel: () => ({
      on: function () {
        return this;
      },
      subscribe: function () {
        return this;
      },
    }),
    removeChannel: vi.fn(),
  },
}));

vi.mock('@/features/admin/services/appointmentService', () => ({
  updateAppointmentStatus: vi.fn().mockResolvedValue({ error: null }),
  confirmAppointment: vi.fn(),
  moveAppointment: vi.fn(),
  // BlockTurnModal (rendered through AgendaView) ahora usa la ventana interna.
  internalBookingTimes: (_name: string, _date: string, _duration: number | null, base: string[]) =>
    base,
}));

vi.mock('@/features/booking/services/availabilityService', () => ({
  expandSlots: vi.fn(() => []),
  getBlockedSlotsForDay: vi.fn().mockResolvedValue([]),
  getBookedSlots: vi.fn().mockResolvedValue([]),
}));

import { AgendaView } from '../components/AgendaView';

// Only Date is faked (timers stay real so findBy/waitFor keep polling).
// Thu 2026-12-11 12:00 in Buenos Aires: the December pager opens on page 1.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-11T12:00:00-03:00'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

const dayChips = () => screen.queryAllByRole('button', { name: /\b\d{1,2} dic\b/i });

describe('AvailabilityBar collapse (mobile panel)', () => {
  it('starts collapsed, opens and collapses again from the header arrow', async () => {
    render(<AgendaView barber={{ id: 'b1', name: 'Fede Diaz' }} />);
    const header = await screen.findByRole('button', { name: /disponibilidad/i });

    // Collapsed by default: no view selector, no day chips.
    expect(screen.queryByRole('button', { name: /^diciembre$/i })).toBeNull();

    fireEvent.click(header);
    fireEvent.click(await screen.findByRole('button', { name: /^diciembre$/i }));
    // Dec 9-31 without Sundays = 20 days, paged 7 per page: page 1 shows 7.
    await waitFor(() => expect(dayChips().length).toBe(7));
    expect(header.textContent).toMatch(/disponibilidad diciembre/i);
    expect(header.textContent).not.toMatch(/completo/i);

    fireEvent.click(header);
    expect(screen.queryByRole('button', { name: /^diciembre$/i })).toBeNull();
    expect(dayChips()).toHaveLength(0);
  });
});

describe('AvailabilityBar December pager (mobile)', () => {
  async function openDecember() {
    render(<AgendaView barber={{ id: 'b1', name: 'Fede Diaz' }} />);
    fireEvent.click(await screen.findByRole('button', { name: /disponibilidad/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^diciembre$/i }));
    await waitFor(() => expect(dayChips().length).toBe(7));
  }
  const hasDay = (d: number) =>
    screen.queryAllByRole('button', { name: new RegExp(`\\b${d} dic\\b`, 'i') }).length > 0;

  it('shows pages 1, 2, 3 and opens on the page that holds today', async () => {
    await openDecember();
    for (const n of [1, 2, 3]) {
      expect(screen.getByRole('button', { name: `Página ${n}` })).toBeTruthy();
    }
    expect(screen.queryByRole('button', { name: 'Página 4' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Página 1' }).getAttribute('aria-current')).toBe(
      'page'
    );
    expect(hasDay(11)).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Página anterior' }) as HTMLButtonElement).disabled
    ).toBe(true);
  });

  it('arrows and numbers move between pages and the last page ends on Dec 31', async () => {
    await openDecember();
    fireEvent.click(screen.getByRole('button', { name: 'Página siguiente' }));
    expect(screen.getByRole('button', { name: 'Página 2' }).getAttribute('aria-current')).toBe(
      'page'
    );
    expect(dayChips()).toHaveLength(7);

    fireEvent.click(screen.getByRole('button', { name: 'Página 3' }));
    expect(dayChips()).toHaveLength(6);
    expect(hasDay(31)).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Página siguiente' }) as HTMLButtonElement).disabled
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Página anterior' }));
    expect(screen.getByRole('button', { name: 'Página 2' }).getAttribute('aria-current')).toBe(
      'page'
    );
  });

  it('the 14-day view has no pager', async () => {
    render(<AgendaView barber={{ id: 'b1', name: 'Fede Diaz' }} />);
    fireEvent.click(await screen.findByRole('button', { name: /disponibilidad/i }));
    await screen.findByRole('button', { name: /^diciembre$/i });
    expect(screen.queryByRole('navigation', { name: /páginas de diciembre/i })).toBeNull();
  });
});
