import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it } from "vitest";

import type { NormalizedProject, NormalizedTimeEntry, WeekStart } from "../src/domain/model.js";
import { resolveInterval } from "../src/domain/time.js";
import {
  BILLABLE_CHART_COLOR,
  NON_BILLABLE_CHART_COLOR,
  WIDE_RANGE_OMISSION,
  buildProjectDonutData,
  buildStackedChartData,
  layoutStackedBars,
  normalizeProjectColor,
  type PopulatedStackedChartData,
} from "../src/pdf/charts.js";

function interval(startDate: string, endDate: string, weekStart: WeekStart = "MONDAY") {
  return resolveInterval({ userId: "user", startDate, endDate }, "UTC", weekStart);
}

function dayRange(dayCount: number, weekStart: WeekStart = "MONDAY") {
  const startDate = Temporal.PlainDate.from("2026-01-01");
  return interval(startDate.toString(), startDate.add({ days: dayCount - 1 }).toString(), weekStart);
}

function entry(
  id: string,
  localDate: string,
  durationMs: number,
  overrides: Partial<NormalizedTimeEntry> = {},
): NormalizedTimeEntry {
  return {
    id,
    userId: "user",
    workspaceId: "workspace",
    type: "REGULAR",
    billable: false,
    description: "",
    startInstant: `${localDate}T00:00:00Z`,
    endInstant: `${localDate}T01:00:00Z`,
    startEpochMilliseconds: Date.parse(`${localDate}T00:00:00Z`),
    endEpochMilliseconds: Date.parse(`${localDate}T01:00:00Z`),
    durationMs,
    localDate,
    project: null,
    task: null,
    hourlyRate: null,
    costRate: null,
    ...overrides,
  };
}

function populatedChart(
  result: ReturnType<typeof buildStackedChartData>,
): PopulatedStackedChartData {
  expect(result.kind).toBe("chart");
  if (result.kind !== "chart") throw new Error("Expected populated chart data.");
  return result;
}

describe("stacked chart bucket selection", () => {
  it.each([
    [31, "day"],
    [32, "week"],
    [93, "week"],
    [94, "month"],
  ] as const)("uses %s-day boundary scale %s", (dayCount, expectedScale) => {
    const range = dayRange(dayCount);
    const chart = populatedChart(
      buildStackedChartData(range, [entry("tracked", range.startDate, 3_600_000)]),
    );
    expect(chart.scale).toBe(expectedScale);
    if (expectedScale === "day") expect(chart.buckets).toHaveLength(dayCount);
  });

  it("uses months through exactly 120 intersecting calendar months", () => {
    const range = interval("2017-01-01", "2026-12-31");
    const chart = populatedChart(
      buildStackedChartData(range, [entry("tracked", range.startDate, 1_000)]),
    );
    expect(chart.scale).toBe("month");
    expect(chart.buckets).toHaveLength(120);
    expect(chart.buckets[0]?.label).toBe("2017-01");
    expect(chart.buckets.at(-1)?.label).toBe("2026-12");
  });

  it("switches from 121 intersecting months to calendar years", () => {
    const range = interval("2016-12-01", "2026-12-31");
    const chart = populatedChart(
      buildStackedChartData(range, [entry("tracked", range.startDate, 1_000)]),
    );
    expect(chart.scale).toBe("year");
    expect(chart.buckets).toHaveLength(11);
  });

  it("uses exactly 120 intersecting years and omits 121 years", () => {
    const supported = interval("1907-01-01", "2026-12-31");
    const chart = populatedChart(
      buildStackedChartData(supported, [entry("tracked", supported.startDate, 1_000)]),
    );
    expect(chart.scale).toBe("year");
    expect(chart.buckets).toHaveLength(120);

    const tooWide = interval("1906-01-01", "2026-12-31");
    expect(buildStackedChartData(tooWide, [entry("tracked", tooWide.startDate, 1_000)])).toEqual({
      kind: "omitted",
      reason: WIDE_RANGE_OMISSION,
    });
  });

  it("returns empty without enumerating buckets when no entries exist", () => {
    expect(buildStackedChartData(interval("1906-01-01", "2026-12-31"), [])).toEqual({
      kind: "empty",
    });
  });
});

describe("partial periods and local start-date totals", () => {
  it("clips first and last target-week-start buckets to the selected dates", () => {
    const range = interval("2026-01-07", "2026-02-07", "MONDAY");
    const chart = populatedChart(
      buildStackedChartData(range, [
        entry("first", "2026-01-07", 3_600_000, { billable: true }),
        entry("last", "2026-02-07", 7_200_000),
      ]),
    );

    expect(chart.scale).toBe("week");
    expect(chart.buckets[0]).toMatchObject({
      key: "week:2026-01-05",
      label: "2026-01-07–2026-01-11",
      startDate: "2026-01-07",
      endDate: "2026-01-11",
      billableMs: 3_600_000,
      nonBillableMs: 0,
    });
    expect(chart.buckets.at(-1)).toMatchObject({
      key: "week:2026-02-02",
      label: "2026-02-02–2026-02-07",
      startDate: "2026-02-02",
      endDate: "2026-02-07",
      billableMs: 0,
      nonBillableMs: 7_200_000,
    });
  });

  it("aligns weeks to the selected user's non-Monday week start", () => {
    const range = interval("2026-01-07", "2026-02-07", "SUNDAY");
    const chart = populatedChart(
      buildStackedChartData(range, [entry("first", "2026-01-07", 1_000)]),
    );
    expect(chart.buckets[0]).toMatchObject({
      key: "week:2026-01-04",
      label: "2026-01-07–2026-01-10",
    });
    expect(chart.buckets.at(-1)).toMatchObject({
      key: "week:2026-02-01",
      label: "2026-02-01–2026-02-07",
    });
  });

  it("clips partial first and last month buckets", () => {
    const range = interval("2026-01-15", "2026-04-18");
    const chart = populatedChart(
      buildStackedChartData(range, [entry("tracked", "2026-04-18", 1_000)]),
    );
    expect(chart.scale).toBe("month");
    expect(chart.buckets[0]).toMatchObject({
      label: "2026-01",
      startDate: "2026-01-15",
      endDate: "2026-01-31",
    });
    expect(chart.buckets.at(-1)).toMatchObject({
      label: "2026-04",
      startDate: "2026-04-01",
      endDate: "2026-04-18",
      nonBillableMs: 1_000,
    });
  });

  it("keeps the full completed duration in the local day of its start", () => {
    const range = interval("2026-01-01", "2026-01-02");
    const chart = populatedChart(
      buildStackedChartData(range, [
        entry("cross-midnight", "2026-01-01", 4 * 3_600_000, { billable: true }),
      ]),
    );
    expect(chart.buckets[0]).toMatchObject({ billableMs: 14_400_000, totalMs: 14_400_000 });
    expect(chart.buckets[1]).toMatchObject({ billableMs: 0, totalMs: 0 });
  });

  it("fails closed if an entry's local start date is outside the resolved selection", () => {
    const range = interval("2026-01-01", "2026-01-02");
    expect(() =>
      buildStackedChartData(range, [entry("outside", "2026-01-03", 1_000)]),
    ).toThrowError(expect.objectContaining({ code: "DATA_INVALID" }));
  });
});

describe("stacked bar geometry", () => {
  it("produces deterministic billable/non-billable stacks and hour grid", () => {
    const range = interval("2026-01-01", "2026-01-01");
    const chart = populatedChart(
      buildStackedChartData(range, [
        entry("billable", "2026-01-01", 3_600_000, { billable: true }),
        entry("non-billable", "2026-01-01", 7_200_000),
      ]),
    );
    expect(chart).toMatchObject({
      axisMaxHours: 3,
      hourTicks: [0, 1, 2, 3],
      billableColor: BILLABLE_CHART_COLOR,
      nonBillableColor: NON_BILLABLE_CHART_COLOR,
    });

    const geometry = layoutStackedBars(chart, { x: 0, y: 0, width: 100, height: 60 });
    expect(geometry.bars).toHaveLength(1);
    expect(geometry.bars[0]).toEqual({
      bucketKey: "day:2026-01-01",
      x: 15,
      width: 70,
      billable: { x: 15, y: 40, width: 70, height: 20 },
      nonBillable: { x: 15, y: 0, width: 70, height: 40 },
    });
    expect(geometry.gridLines).toEqual([
      { hours: 0, y: 60 },
      { hours: 1, y: 40 },
      { hours: 2, y: 20 },
      { hours: 3, y: 0 },
    ]);
  });

  it("keeps a one-hour axis and zero-height bars for zero-duration entries", () => {
    const range = interval("2026-01-01", "2026-01-01");
    const chart = populatedChart(
      buildStackedChartData(range, [entry("zero", "2026-01-01", 0)]),
    );
    expect(chart.axisMaxHours).toBe(1);
    expect(chart.buckets[0]?.totalLabel).toBe("0:00:00");
    expect(layoutStackedBars(chart, { x: 10, y: 20, width: 50, height: 30 }).bars[0]).toMatchObject({
      billable: { height: 0 },
      nonBillable: { height: 0 },
    });
  });

  it.each([
    { x: 0, y: 0, width: 0, height: 1 },
    { x: 0, y: 0, width: 1, height: -1 },
    { x: Number.NaN, y: 0, width: 1, height: 1 },
  ])("rejects invalid chart bounds", (bounds) => {
    const chart = populatedChart(
      buildStackedChartData(dayRange(1), [entry("tracked", "2026-01-01", 1_000)]),
    );
    expect(() => layoutStackedBars(chart, bounds)).toThrowError(
      expect.objectContaining({ code: "DATA_INVALID" }),
    );
  });
});

describe("project donut data", () => {
  const alpha: NormalizedProject = { id: "alpha", name: "Alpha", color: "#123ABC" };
  const beta: NormalizedProject = { id: "beta", name: "Beta", color: "not-a-color" };

  it("groups tracked time deterministically and emits contiguous donut geometry", () => {
    const entries = [
      entry("beta", "2026-01-01", 3_600_000, { project: beta }),
      entry("alpha-1", "2026-01-01", 7_200_000, { project: alpha }),
      entry("none", "2026-01-01", 3_600_000),
      entry("alpha-2", "2026-01-01", 3_600_000, { project: alpha }),
    ];
    const donut = buildProjectDonutData(entries);
    expect(donut.kind).toBe("donut");
    if (donut.kind !== "donut") throw new Error("Expected donut data.");

    expect(donut).toMatchObject({ totalMs: 18_000_000, totalLabel: "5:00:00" });
    expect(donut.segments.map(({ name, durationLabel, percentage, color }) => ({
      name,
      durationLabel,
      percentage,
      color,
    }))).toEqual([
      { name: "Alpha", durationLabel: "3:00:00", percentage: 60, color: "#123ABC" },
      { name: "Beta", durationLabel: "1:00:00", percentage: 20, color: "#666" },
      { name: "No project", durationLabel: "1:00:00", percentage: 20, color: "#666" },
    ]);
    expect(donut.segments[0]?.startAngle).toBeCloseTo(-Math.PI / 2);
    expect(donut.segments.at(-1)?.endAngle).toBeCloseTo((3 * Math.PI) / 2);
    for (let index = 1; index < donut.segments.length; index += 1) {
      expect(donut.segments[index]?.startAngle).toBeCloseTo(
        donut.segments[index - 1]?.endAngle ?? Number.NaN,
      );
    }
    expect(donut.segments.reduce((sum, segment) => sum + segment.fraction, 0)).toBeCloseTo(1);
  });

  it("is independent of source entry order for distinct project groups", () => {
    const source = [
      entry("beta", "2026-01-01", 1_000, { project: beta }),
      entry("alpha", "2026-01-01", 2_000, { project: alpha }),
      entry("none", "2026-01-01", 500),
    ];
    expect(buildProjectDonutData(source)).toEqual(buildProjectDonutData([...source].reverse()));
  });

  it("keeps same-named projects with distinct internal IDs as distinct segments", () => {
    const donut = buildProjectDonutData([
      entry("one", "2026-01-01", 2_000, {
        project: { id: "one", name: "Shared", color: "#111111" },
      }),
      entry("two", "2026-01-01", 1_000, {
        project: { id: "two", name: "Shared", color: "#222222" },
      }),
    ]);
    expect(donut.kind).toBe("donut");
    if (donut.kind !== "donut") throw new Error("Expected donut data.");
    expect(donut.segments).toHaveLength(2);
    expect(donut.segments.map((segment) => segment.key)).toEqual(["id:one", "id:two"]);
  });

  it("omits the donut for empty or zero-total input", () => {
    expect(buildProjectDonutData([])).toEqual({ kind: "empty" });
    expect(buildProjectDonutData([entry("zero", "2026-01-01", 0)])).toEqual({ kind: "empty" });
  });

  it("accepts only exact six-digit project colors and otherwise uses fixed grey", () => {
    expect(normalizeProjectColor("#a1B2c3")).toBe("#a1B2c3");
    for (const value of [null, undefined, "#fff", " #123456", "#123456 ", "#GGGGGG", "red"] as const) {
      expect(normalizeProjectColor(value)).toBe("#666");
    }
  });

  it("fails closed on invalid or overflowing tracked durations", () => {
    expect(() => buildProjectDonutData([entry("negative", "2026-01-01", -1)])).toThrowError(
      expect.objectContaining({ code: "DATA_INVALID" }),
    );
    expect(() =>
      buildProjectDonutData([
        entry("large", "2026-01-01", Number.MAX_SAFE_INTEGER),
        entry("overflow", "2026-01-01", 1),
      ]),
    ).toThrowError(expect.objectContaining({ code: "DATA_LIMIT_EXCEEDED" }));
  });
});
