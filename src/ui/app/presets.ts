import { Temporal } from "@js-temporal/polyfill";
import type { DatePreset, DateRange } from "./types.js";
import { WEEK_STARTS } from "../api.js";
import type { ExportUser } from "../api.js";

/** Resolves an inclusive calendar range in the selected user's timezone. */
export function resolvePreset(
  preset: Exclude<DatePreset, "custom">,
  user: ExportUser,
  now: Temporal.Instant = Temporal.Now.instant(),
): DateRange {
  const today = now.toZonedDateTimeISO(user.timeZone).toPlainDate();

  if (preset === "this-week" || preset === "last-week") {
    const weekStartDay = WEEK_STARTS.indexOf(user.weekStart) + 1;
    const offset = (today.dayOfWeek - weekStartDay + 7) % 7;
    const thisWeekStart = today.subtract({ days: offset });
    const start =
      preset === "last-week" ? thisWeekStart.subtract({ days: 7 }) : thisWeekStart;
    return {
      startDate: start.toString(),
      endDate: start.add({ days: 6 }).toString(),
    };
  }

  const thisMonthStart = today.with({ day: 1 });
  const start =
    preset === "last-month" ? thisMonthStart.subtract({ months: 1 }) : thisMonthStart;
  return {
    startDate: start.toString(),
    endDate: start.add({ months: 1 }).subtract({ days: 1 }).toString(),
  };
}
