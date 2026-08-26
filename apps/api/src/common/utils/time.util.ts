import { addDays, addMinutes, setHours, setMinutes, setSeconds, startOfDay } from 'date-fns';
import { fromZonedTime, toZonedTime } from 'date-fns-tz';
import { TimeWindow } from '@prisma/client';
import { TIMEZONE, WINDOW_BOOKING_CUTOFF_MINUTES, WINDOW_HOURS } from '../business-rules';

/**
 * All scheduling maths happens in Asia/Amman local time and is stored in UTC.
 * Jordan abolished DST in 2022 (permanently UTC+3), but we still go through
 * a tz library so a future policy change is a data problem, not a code problem.
 */

export function nowInAmman(): Date {
  return toZonedTime(new Date(), TIMEZONE);
}

/** Local calendar day (Asia/Amman) that a UTC instant belongs to. */
export function ammanDayStart(utcInstant: Date): Date {
  return startOfDay(toZonedTime(utcInstant, TIMEZONE));
}

/**
 * Resolve the concrete UTC start/end of a window on a given local service date.
 *
 * NIGHT (00:00–06:00) belongs to the calendar day it *starts* on: a "Tuesday
 * night" job runs in the small hours of Tuesday, not Tuesday→Wednesday. This
 * matches how dispatchers and customers actually talk about the shift.
 */
export function resolveWindowUtc(
  localServiceDate: Date,
  window: TimeWindow,
): { startUtc: Date; endUtc: Date } {
  const { startHour, endHour } = WINDOW_HOURS[window];
  const localDay = startOfDay(localServiceDate);

  const localStart = setSeconds(setMinutes(setHours(localDay, startHour), 0), 0);
  const localEnd = setSeconds(setMinutes(setHours(localDay, endHour), 0), 0);

  return {
    startUtc: fromZonedTime(localStart, TIMEZONE),
    endUtc: fromZonedTime(localEnd, TIMEZONE),
  };
}

/** Is there still time to book into this window? */
export function isWindowBookable(startUtc: Date, window: TimeWindow, now = new Date()): boolean {
  const cutoff = addMinutes(startUtc, -WINDOW_BOOKING_CUTOFF_MINUTES[window]);
  return now < cutoff;
}

/**
 * Next N occurrences of a weekday in local time, as UTC window starts.
 * Used to materialise subscription slots.
 */
export function nextWeeklyOccurrences(
  fromUtc: Date,
  dayOfWeek: number,
  window: TimeWindow,
  count: number,
): Date[] {
  const localFrom = toZonedTime(fromUtc, TIMEZONE);
  let cursor = startOfDay(localFrom);

  // Advance to the first matching weekday strictly after `fromUtc`.
  while (cursor.getDay() !== dayOfWeek || resolveWindowUtc(cursor, window).startUtc <= fromUtc) {
    cursor = addDays(cursor, 1);
  }

  const out: Date[] = [];
  for (let i = 0; i < count; i++) {
    out.push(resolveWindowUtc(cursor, window).startUtc);
    cursor = addDays(cursor, 7);
  }
  return out;
}

/** Human "in 2h 15m" used by the app countdown. */
export function humanizeUntil(target: Date, now = new Date()): string {
  const mins = Math.max(0, Math.floor((target.getTime() - now.getTime()) / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}
