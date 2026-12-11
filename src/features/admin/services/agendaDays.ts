import { getAvailableTimesForBarber } from '@/shared/config/barbers';
import { shopToday } from '@/shared/config/shopCalendar';
import { addDays, format } from 'date-fns';

// The agenda resolves "today" from the shop calendar (Argentina time).
// Re-exported so admin consumers keep importing their date helpers from here.
export { shopToday };

/** 30-min slots 08:00–20:00 — the widest window any barber schedule can span. */
export const BASE_TIMES = Array.from({ length: 25 }, (_, i) => {
  const h = Math.floor(i / 2) + 8;
  const m = i % 2 === 0 ? '00' : '30';
  return `${String(h).padStart(2, '0')}:${m}`;
});

export const AGENDA_DAYS_AHEAD = 14;

/** Availability-panel views: rolling 14-day window or December 2026 in full. */
export type AvailabilityView = 'next14' | 'december';

/** December 2026 view: Dec 9 through Dec 31, inclusive. */
const DECEMBER_2026_START = new Date(2026, 11, 9);
const DECEMBER_2026_DAYS = 23;

/** December 2026 personal read: the WHOLE month, not just the visible window. */
const DECEMBER_2026_FIRST_DAY = '2026-12-01';
const DECEMBER_2026_LAST_DAY = '2026-12-31';

export interface AgendaQueryRange {
  from: string;
  through: string;
}

/**
 * Dates the personal agenda READS from `appointments`.
 *
 * - 'december': always 2026-12-01..2026-12-31. The view starts on Dec 9 and
 *   the barber must still see every turno of the month (S7): showing a month
 *   while querying only the visible window silently hides turns.
 * - 'next14': unchanged previous behavior — today through today + 14 days.
 *
 * "Today" comes from the shop calendar, so a UTC runtime never reads the
 * wrong day.
 */
export function agendaQueryRange(
  view: AvailabilityView,
  from: Date = shopToday()
): AgendaQueryRange {
  if (view === 'december') {
    return { from: DECEMBER_2026_FIRST_DAY, through: DECEMBER_2026_LAST_DAY };
  }
  return {
    from: format(from, 'yyyy-MM-dd'),
    through: format(addDays(from, AGENDA_DAYS_AHEAD), 'yyyy-MM-dd'),
  };
}

/**
 * First day and length of the availability panel window.
 *
 * - 'next14': today through +13 days (unchanged behavior).
 * - 'december': 2026-12-09 through 2026-12-31, regardless of `from` —
 *   the owner asked for the whole month, past days included.
 */
export function viewWindow(
  view: AvailabilityView,
  from: Date = new Date()
): {
  start: Date;
  days: number;
} {
  if (view === 'december') {
    return { start: DECEMBER_2026_START, days: DECEMBER_2026_DAYS };
  }
  return { start: from, days: AGENDA_DAYS_AHEAD };
}

/**
 * Returns the dates the agenda must render: every day the barber works within
 * the window, plus every date that already holds an appointment.
 *
 * Working days are included even when they hold zero appointments. The
 * free-slot chips that create a booking live inside the day section, so a day
 * that never renders can never receive its first turno — which left permanently
 * empty days (e.g. a barber's Wednesday) impossible to book into.
 *
 * @param barberName       - display name matching a key in BARBERS_CONFIG
 * @param appointmentDates - dates ("YYYY-MM-DD") that already have appointments
 * @param from             - first day of the window (inclusive)
 * @param daysAhead        - window length in days
 */
export function buildAgendaDates(
  barberName: string,
  appointmentDates: string[],
  from: Date = new Date(),
  daysAhead: number = AGENDA_DAYS_AHEAD
): string[] {
  const dates = new Set(appointmentDates);

  for (let i = 0; i < daysAhead; i++) {
    const date = addDays(from, i);
    if (getAvailableTimesForBarber(barberName, date, BASE_TIMES).length > 0) {
      dates.add(format(date, 'yyyy-MM-dd'));
    }
  }

  return [...dates].sort();
}

/**
 * Dates the availability panel renders for a view. The December view leaves
 * Sundays out (the shop never opens on Sunday); other closed days still render
 * so the panel can label them as closed. The 14-day view keeps every day.
 */
export function viewDates(view: AvailabilityView, from: Date = new Date()): Date[] {
  const { start, days } = viewWindow(view, from);
  const dates = Array.from({ length: days }, (_, i) => addDays(start, i));
  return view === 'december' ? dates.filter((d) => d.getDay() !== 0) : dates;
}

/** Days per page of the December availability panel (20 open days -> 3 pages). */
export const AVAILABILITY_PAGE_SIZE = 7;

/** Number of pages for `total` items; always at least 1. */
export function pageCount(total: number, size: number = AVAILABILITY_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / size));
}

/** Items of a page; an out-of-range page is clamped instead of returning nothing. */
export function pageSlice<T>(items: T[], page: number, size: number = AVAILABILITY_PAGE_SIZE): T[] {
  const safe = Math.min(Math.max(page, 0), pageCount(items.length, size) - 1);
  return items.slice(safe * size, safe * size + size);
}

/**
 * Page that holds today, or the next open day when today is not listed (Sunday).
 * Before the first date it is the first page; after the last date, the last page.
 */
export function pageForToday(
  dates: Date[],
  today: Date,
  size: number = AVAILABILITY_PAGE_SIZE
): number {
  const key = format(today, 'yyyy-MM-dd');
  const idx = dates.findIndex((d) => format(d, 'yyyy-MM-dd') >= key);
  return idx === -1 ? pageCount(dates.length, size) - 1 : Math.floor(idx / size);
}
