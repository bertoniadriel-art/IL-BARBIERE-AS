/**
 * Shop calendar — America/Argentina/Buenos_Aires.
 *
 * The shop runs on Argentine wall-clock time, but the browser (or a Vercel
 * server) can be in any timezone. Both the public booking window
 * (features/booking/services/publicBookingDates) and the staff agenda
 * (features/admin/services/agendaDays) resolve "today" from this one place, so
 * a UTC date never shifts the shop's day by one.
 */
const shopCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Argentina/Buenos_Aires',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Today's shop date as a local `Date` at noon.
 *
 * Noon keeps `format`/`addDays` date math stable regardless of the runtime
 * timezone, which is the same convention the rest of the app uses for
 * date-only values.
 */
export function shopToday(now: Date = new Date()): Date {
  const parts = shopCalendar.formatToParts(now);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return new Date(value('year'), value('month') - 1, value('day'), 12);
}
