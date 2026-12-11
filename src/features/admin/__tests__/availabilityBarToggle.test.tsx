import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { format } from 'date-fns';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

afterEach(() => vi.clearAllMocks());

const dayChips = () => screen.queryAllByRole('button', { name: /\b\d{1,2} dic\b/i });

describe('AvailabilityBar collapse (mobile panel)', () => {
  it('starts collapsed, opens and collapses again from the header arrow', async () => {
    render(<AgendaView barber={{ id: 'b1', name: 'Fede Diaz' }} />);
    const header = await screen.findByRole('button', { name: /disponibilidad/i });

    // Collapsed by default: no view selector, no day chips.
    expect(screen.queryByRole('button', { name: /^diciembre$/i })).toBeNull();

    fireEvent.click(header);
    fireEvent.click(await screen.findByRole('button', { name: /^diciembre$/i }));
    await waitFor(() => expect(dayChips().length).toBe(20)); // Dec 9-31 without Sundays
    expect(header.textContent).toMatch(/disponibilidad diciembre/i);
    expect(header.textContent).not.toMatch(/completo/i);

    fireEvent.click(header);
    expect(screen.queryByRole('button', { name: /^diciembre$/i })).toBeNull();
    expect(dayChips()).toHaveLength(0);
  });
});
