import { Temporal } from "@js-temporal/polyfill";
import { AppError } from "./errors.js";
import type { ResolvedInterval, Selection, WeekStart } from "./model.js";

export const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

function invalidRequest(): never {
  throw new AppError("INVALID_REQUEST");
}

export function parseCalendarDate(value: string): Temporal.PlainDate {
  if (!CALENDAR_DATE.test(value)) return invalidRequest();
  try {
    const date = Temporal.PlainDate.from(value);
    if (date.toString() !== value) return invalidRequest();
    return date;
  } catch {
    return invalidRequest();
  }
}

export function startOfDay(date: Temporal.PlainDate, timeZone: string): Temporal.Instant {
  try {
    return date
      .toZonedDateTime({ timeZone, plainTime: Temporal.PlainTime.from("00:00") })
      .toInstant();
  } catch {
    throw new AppError("DATA_INVALID");
  }
}

export function resolveInterval(
  selection: Selection,
  timeZone: string,
  weekStart: WeekStart,
): ResolvedInterval {
  const startDate = parseCalendarDate(selection.startDate);
  const endDate = parseCalendarDate(selection.endDate);
  if (Temporal.PlainDate.compare(startDate, endDate) > 0) return invalidRequest();
  const endExclusiveDate = endDate.add({ days: 1 });
  const start = startOfDay(startDate, timeZone);
  const endExclusive = startOfDay(endExclusiveDate, timeZone);
  const calendarDayCount = startDate.until(endExclusiveDate, { largestUnit: "day" }).days;
  if (!Number.isSafeInteger(calendarDayCount) || calendarDayCount < 1) {
    throw new AppError("DATA_LIMIT_EXCEEDED");
  }
  return {
    startDate: startDate.toString(),
    endDate: endDate.toString(),
    timeZone,
    weekStart,
    startInstant: start.toString(),
    endExclusiveInstant: endExclusive.toString(),
    startEpochMilliseconds: start.epochMilliseconds,
    endExclusiveEpochMilliseconds: endExclusive.epochMilliseconds,
    calendarDayCount,
  };
}

export function dateKeyForInstant(value: string, timeZone: string): string {
  try {
    return Temporal.Instant.from(value).toZonedDateTimeISO(timeZone).toPlainDate().toString();
  } catch {
    throw new AppError("DATA_INVALID");
  }
}

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

/** Formats a calendar date as e.g. "Aug 24" for compact chart labels. */
export function formatCalendarDateShort(date: Temporal.PlainDate): string {
  return `${MONTH_NAMES[date.month - 1]} ${date.day}`;
}

/**
 * Formats an ISO instant as e.g. "Aug 24, 2026, 20:38" in the given zone.
 * ASCII month names are deterministic across ICU versions and safe in the embedded PDF fonts.
 */
export function formatInstantReadable(instant: string, timeZone: string): string {
  try {
    const zoned = Temporal.Instant.from(instant).toZonedDateTimeISO(timeZone);
    const hours = String(zoned.hour).padStart(2, "0");
    const minutes = String(zoned.minute).padStart(2, "0");
    return `${MONTH_NAMES[zoned.month - 1]} ${zoned.day}, ${zoned.year}, ${hours}:${minutes}`;
  } catch {
    throw new AppError("DATA_INVALID");
  }
}

export function formatDurationMs(milliseconds: number): string {
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 0) {
    throw new AppError("DATA_INVALID");
  }
  const seconds = Math.round(milliseconds / 1_000);
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const remainder = seconds % 60;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

export function dayOfWeekIndex(value: WeekStart): number {
  return (
    {
      MONDAY: 1,
      TUESDAY: 2,
      WEDNESDAY: 3,
      THURSDAY: 4,
      FRIDAY: 5,
      SATURDAY: 6,
      SUNDAY: 7,
    } as const
  )[value];
}

export function inclusiveMonthCount(startDate: string, endDate: string): number {
  const start = parseCalendarDate(startDate);
  const end = parseCalendarDate(endDate);
  return (end.year - start.year) * 12 + end.month - start.month + 1;
}

export function inclusiveYearCount(startDate: string, endDate: string): number {
  const start = parseCalendarDate(startDate);
  const end = parseCalendarDate(endDate);
  return end.year - start.year + 1;
}
