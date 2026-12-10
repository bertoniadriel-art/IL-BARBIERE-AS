import { addDays, format } from 'date-fns';

const shopCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Argentina/Buenos_Aires',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function getPublicBookingDates(now = new Date()): Date[] {
  const parts = shopCalendar.formatToParts(now);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const year = value('year');
  const month = value('month');
  const day = value('day');
  const today = new Date(year, month - 1, day, 12);
  const days = year === 2026 && month === 12 ? 32 - day : 14;

  return Array.from({ length: days }, (_, i) => addDays(today, i));
}

// Visible dates, but the shop handles these holidays outside the public wizard.
export function isPublicHolidayReservation(date: string | Date): boolean {
  const key = typeof date === 'string' ? date : format(date, 'yyyy-MM-dd');
  return key === '2026-12-24' || key === '2026-12-31';
}
