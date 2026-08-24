import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it } from "vitest";

import {
  dateKeyForInstant,
  dayOfWeekIndex,
  formatDurationMs,
  inclusiveMonthCount,
  inclusiveYearCount,
  parseCalendarDate,
  resolveInterval,
  formatCalendarDateShort,
  formatInstantReadable,
} from "../src/domain/time.js";
import type { WeekStart } from "../src/domain/model.js";

describe("calendar dates and intervals", () => {
  it.each(["2026-1-01", "2026-01-1", "2026-02-29", "2026-02-30", "not-a-date"])(
    "rejects invalid calendar date %s",
    (value) => {
      expect(() => parseCalendarDate(value)).toThrowError(
        expect.objectContaining({ code: "INVALID_REQUEST" }),
      );
    },
  );

  it("accepts a canonical leap-day calendar date", () => {
    expect(parseCalendarDate("2028-02-29").toString()).toBe("2028-02-29");
  });

  it("resolves an inclusive range to a half-open UTC interval", () => {
    const interval = resolveInterval(
      { userId: "user", startDate: "2026-01-30", endDate: "2026-02-01" },
      "UTC",
      "MONDAY",
    );

    expect(interval).toMatchObject({
      startDate: "2026-01-30",
      endDate: "2026-02-01",
      timeZone: "UTC",
      weekStart: "MONDAY",
      startInstant: "2026-01-30T00:00:00Z",
      endExclusiveInstant: "2026-02-02T00:00:00Z",
      calendarDayCount: 3,
    });
    expect(interval.endExclusiveEpochMilliseconds - interval.startEpochMilliseconds).toBe(
      72 * 60 * 60 * 1_000,
    );
  });

  it("preserves the 25-hour Europe/Belgrade fall-back day", () => {
    const interval = resolveInterval(
      { userId: "user", startDate: "2026-10-25", endDate: "2026-10-25" },
      "Europe/Belgrade",
      "MONDAY",
    );

    expect(interval.startInstant).toBe("2026-10-24T22:00:00Z");
    expect(interval.endExclusiveInstant).toBe("2026-10-25T23:00:00Z");
    expect(interval.endExclusiveEpochMilliseconds - interval.startEpochMilliseconds).toBe(
      25 * 60 * 60 * 1_000,
    );
    expect(interval.calendarDayCount).toBe(1);
  });

  it("preserves the 23-hour Europe/Belgrade spring-forward day", () => {
    const interval = resolveInterval(
      { userId: "user", startDate: "2026-03-29", endDate: "2026-03-29" },
      "Europe/Belgrade",
      "SUNDAY",
    );

    expect(interval.endExclusiveEpochMilliseconds - interval.startEpochMilliseconds).toBe(
      23 * 60 * 60 * 1_000,
    );
    expect(interval.calendarDayCount).toBe(1);
  });

  it("rejects a reversed selection before collection", () => {
    expect(() =>
      resolveInterval(
        { userId: "user", startDate: "2026-02-02", endDate: "2026-02-01" },
        "UTC",
        "MONDAY",
      ),
    ).toThrowError(expect.objectContaining({ code: "INVALID_REQUEST" }));
  });

  it("fails closed for an invalid target timezone", () => {
    expect(() =>
      resolveInterval(
        { userId: "user", startDate: "2026-02-01", endDate: "2026-02-01" },
        "Invalid/Timezone",
        "MONDAY",
      ),
    ).toThrowError(expect.objectContaining({ code: "DATA_INVALID" }));
  });
});

describe("local date assignment", () => {
  it("uses the target timezone calendar day of the start instant", () => {
    const start = "2026-01-01T23:30:00Z";
    expect(dateKeyForInstant(start, "UTC")).toBe("2026-01-01");
    expect(dateKeyForInstant(start, "Europe/Belgrade")).toBe("2026-01-02");
    expect(dateKeyForInstant(start, "America/New_York")).toBe("2026-01-01");
  });

  it("assigns a cross-midnight entry wholly by its start", () => {
    const startDate = dateKeyForInstant("2026-06-10T21:30:00Z", "Europe/Belgrade");
    const endDate = dateKeyForInstant("2026-06-11T01:30:00Z", "Europe/Belgrade");

    expect(startDate).toBe("2026-06-10");
    expect(endDate).toBe("2026-06-11");
    expect(startDate).not.toBe(endDate);
  });

  it.each(["not-an-instant", "2026-01-01"])("rejects invalid instant %s", (value) => {
    expect(() => dateKeyForInstant(value, "UTC")).toThrowError(
      expect.objectContaining({ code: "DATA_INVALID" }),
    );
  });
});

describe("duration and arithmetic helpers", () => {
  it("rounds the summed milliseconds once and allows hours above 24", () => {
    expect(formatDurationMs(0)).toBe("0:00:00");
    expect(formatDurationMs(499)).toBe("0:00:00");
    expect(formatDurationMs(500)).toBe("0:00:01");
    expect(formatDurationMs(27 * 3_600_000 + 2 * 60_000 + 3_499)).toBe("27:02:03");
  });

  it("rejects negative, fractional, and unsafe millisecond totals", () => {
    for (const value of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => formatDurationMs(value)).toThrowError(
        expect.objectContaining({ code: "DATA_INVALID" }),
      );
    }
  });

  it("computes inclusive month and year spans arithmetically", () => {
    expect(inclusiveMonthCount("2026-01-31", "2026-01-31")).toBe(1);
    expect(inclusiveMonthCount("2026-01-31", "2026-02-01")).toBe(2);
    expect(inclusiveMonthCount("2020-12-31", "2029-01-01")).toBe(98);
    expect(inclusiveYearCount("2026-12-31", "2026-12-31")).toBe(1);
    expect(inclusiveYearCount("2026-12-31", "2027-01-01")).toBe(2);
    expect(inclusiveYearCount("1907-01-01", "2026-12-31")).toBe(120);
    expect(inclusiveYearCount("1906-12-31", "2026-01-01")).toBe(121);
  });

  it("maps all supported week starts to Temporal ISO weekday indexes", () => {
    const expected: Readonly<Record<WeekStart, number>> = {
      MONDAY: 1,
      TUESDAY: 2,
      WEDNESDAY: 3,
      THURSDAY: 4,
      FRIDAY: 5,
      SATURDAY: 6,
      SUNDAY: 7,
    };
    for (const [day, index] of Object.entries(expected)) {
      expect(dayOfWeekIndex(day as WeekStart)).toBe(index);
    }
  });
});

describe("readable instant formatting", () => {
  it("formats compact calendar-date labels", () => {
    expect(formatCalendarDateShort(Temporal.PlainDate.from("2026-08-24"))).toBe("Aug 24");
    expect(formatCalendarDateShort(Temporal.PlainDate.from("2026-01-01"))).toBe("Jan 1");
  });


  it("formats an instant in the requested zone with ASCII month names", () => {
    expect(formatInstantReadable("2026-08-10T00:00:00Z", "Europe/Belgrade")).toBe(
      "Aug 10, 2026, 02:00",
    );
    expect(formatInstantReadable("2026-10-26T08:00:00Z", "Europe/Belgrade")).toBe(
      "Oct 26, 2026, 09:00",
    );
  });

  it("handles the DST fall-back boundary", () => {
    expect(formatInstantReadable("2026-10-25T00:30:00Z", "Europe/Belgrade")).toBe(
      "Oct 25, 2026, 02:30",
    );
  });

  it("fails closed for invalid input", () => {
    expect(() => formatInstantReadable("not-an-instant", "Europe/Belgrade")).toThrowError(
      expect.objectContaining({ code: "DATA_INVALID" }),
    );
    expect(() => formatInstantReadable("2026-08-10T00:00:00Z", "Not/AZone")).toThrowError(
      expect.objectContaining({ code: "DATA_INVALID" }),
    );
  });
});
