import { Temporal } from "@js-temporal/polyfill";
import { formatClockifyDate } from "@apet97/clockify-addon-sdk/ui";

/** Converts an ISO calendar date to a UTC-anchored Date so Intl cannot shift the day. */
function toUtcDate(isoDate: string): Date | undefined {
  try {
    const date = Temporal.PlainDate.from(isoDate);
    return new Date(Date.UTC(date.year, date.month - 1, date.day));
  } catch {
    return undefined;
  }
}

/** Formats an inclusive ISO date range for display, or undefined when either date is invalid. */
export function formatDateRange(
  startDate: string,
  endDate: string,
  locale: string,
): string | undefined {
  const start = toUtcDate(startDate);
  const end = toUtcDate(endDate);
  if (start === undefined || end === undefined) return undefined;
  const options: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeZone: "UTC" };
  return `${formatClockifyDate(start, locale, options)} – ${formatClockifyDate(end, locale, options)}`;
}
