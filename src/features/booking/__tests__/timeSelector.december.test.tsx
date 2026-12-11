import { fireEvent, render, screen } from '@testing-library/react';
import { format } from 'date-fns';
import { afterEach, expect, it, vi } from 'vitest';
import { useBookingStore } from '../bookingStore';
import { TimeSelector } from '../components/TimeSelector';
import { getPublicBookingDates } from '../services/publicBookingDates';

vi.mock('../services/availabilityService', () => ({
  getBookedSlots: vi.fn().mockResolvedValue(['10:00']),
  getBlockedSlotsForDay: vi.fn().mockResolvedValue(['10:30']),
}));

afterEach(() => vi.useRealTimers());

it('shows dates through the 31st, keeps VIP dates closed, and loads actual choices for a later day', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T02:20:00Z'));
  useBookingStore.setState({
    barberId: 'santi-test',
    barberName: 'Santi Ducca',
    serviceDuration: 30,
  });
  render(<TimeSelector />);

  expect(screen.getByRole('button', { name: /09 dic$/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /24 dic/i })).toBeDisabled();
  expect(screen.getByRole('button', { name: /31 dic/i })).toBeDisabled();
  // El público lee «Cerrado» en las dos fechas que el local maneja por dentro.
  expect(screen.getByRole('button', { name: /24 dic/i })).toHaveTextContent('Cerrado');
  expect(screen.getByRole('button', { name: /31 dic/i })).toHaveTextContent('Cerrado');
  // Santi abre el lunes 28/12: el día queda reservable para el público.
  expect(screen.getByRole('button', { name: /28 dic/i })).toBeEnabled();
  expect(screen.queryByRole('button', { name: /1 ene/i })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /30 dic/i }));
  expect(await screen.findByRole('button', { name: '11:00' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '10:00' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '10:30' })).not.toBeInTheDocument();
});

it('goes back to the ordinary 14-day calendar after December 2026', () => {
  const days = getPublicBookingDates(new Date('2027-01-01T03:30:00Z'));
  expect(days).toHaveLength(14);
  expect(format(days[0], 'yyyy-MM-dd')).toBe('2027-01-01');
});
