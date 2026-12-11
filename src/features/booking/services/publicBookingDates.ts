import { shopToday } from '@/shared/config/shopCalendar';
import { addDays, format } from 'date-fns';

/**
 * Dates the shop handles outside the public wizard: 24/12 and 31/12.
 *
 * The public calendar renders them as «Cerrado» all day, and the anonymous
 * appointment insert is rejected server-side by the same dates
 * (src/features/database/migrations/2026-12-09_public_booking_closed_dates.sql).
 * Staff still load their own shifts those days through the internal agenda,
 * capped at 15:00 by the barbers config.
 */
export const PUBLIC_CLOSED_DATES: ReadonlyArray<string> = ['2026-12-24', '2026-12-31'];

/**
 * Dates the public wizard can offer: today through 31/12/2026 inclusive
 * (whole month in December 2026), or the ordinary rolling 14 days otherwise.
 * "Today" comes from the shop calendar, never from the runtime timezone.
 */
export function getPublicBookingDates(now = new Date()): Date[] {
  const today = shopToday(now);
  const days = today.getFullYear() === 2026 && today.getMonth() === 11 ? 32 - today.getDate() : 14;

  return Array.from({ length: days }, (_, i) => addDays(today, i));
}

// Visible dates, but the shop handles these holidays outside the public wizard.
export function isPublicHolidayReservation(date: string | Date): boolean {
  const key = typeof date === 'string' ? date : format(date, 'yyyy-MM-dd');
  return PUBLIC_CLOSED_DATES.includes(key);
}
