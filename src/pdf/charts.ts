import { Temporal } from "@js-temporal/polyfill";

import { AppError } from "../domain/errors.js";
import type { NormalizedTimeEntry, ResolvedInterval } from "../domain/model.js";
import {
  dayOfWeekIndex,
  formatCalendarDateShort,
  formatDurationMs,
  inclusiveMonthCount,
  inclusiveYearCount,
  parseCalendarDate,
} from "../domain/time.js";

export const BILLABLE_CHART_COLOR = "#1976D2";
export const NON_BILLABLE_CHART_COLOR = "#64B5F6";
export const WIDE_RANGE_OMISSION = "Chart omitted for this very wide date range.";

// Validated categorical palette assigned by segment rank; Clockify project colors are ignored
// because similar or missing workspace colors made segments indistinguishable.
export const DONUT_PALETTE = [
  "#2a78d6",
  "#eb6834",
  "#1baf7a",
  "#eda100",
  "#e87ba4",
  "#008300",
  "#4a3aa7",
  "#e34948",
] as const;
const DONUT_TAIL_COLOR = "#8b949e";

const MONTH_LABELS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

export type ChartScale = "day" | "week" | "month" | "year";

export interface TimeChartBucket {
  readonly key: string;
  readonly label: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly billableMs: number;
  readonly nonBillableMs: number;
  readonly totalMs: number;
  readonly totalLabel: string;
}

export interface PopulatedStackedChartData {
  readonly kind: "chart";
  readonly scale: ChartScale;
  readonly buckets: readonly TimeChartBucket[];
  readonly axisMaxHours: number;
  readonly hourTicks: readonly number[];
  readonly billableColor: typeof BILLABLE_CHART_COLOR;
  readonly nonBillableColor: typeof NON_BILLABLE_CHART_COLOR;
}

export type StackedChartData =
  | { readonly kind: "empty" }
  | { readonly kind: "omitted"; readonly reason: typeof WIDE_RANGE_OMISSION }
  | PopulatedStackedChartData;

interface MutableBucket {
  readonly key: string;
  readonly label: string;
  readonly startDate: string;
  readonly endDate: string;
  billableMs: number;
  nonBillableMs: number;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function minDate(left: Temporal.PlainDate, right: Temporal.PlainDate): Temporal.PlainDate {
  return Temporal.PlainDate.compare(left, right) <= 0 ? left : right;
}

function maxDate(left: Temporal.PlainDate, right: Temporal.PlainDate): Temporal.PlainDate {
  return Temporal.PlainDate.compare(left, right) >= 0 ? left : right;
}

function periodLabel(scale: ChartScale, start: Temporal.PlainDate, end: Temporal.PlainDate): string {
  if (scale === "day") return formatCalendarDateShort(start);
  if (scale === "week") {
    return start.month === end.month && start.year === end.year
      ? `${formatCalendarDateShort(start)}–${end.day}`
      : `${formatCalendarDateShort(start)} – ${formatCalendarDateShort(end)}`;
  }
  if (scale === "month") return `${MONTH_LABELS[start.month - 1]} ${start.year}`;
  return String(start.year).padStart(4, "0");
}

function bucketKey(scale: ChartScale, periodStart: Temporal.PlainDate): string {
  if (scale === "day") return `day:${periodStart.toString()}`;
  if (scale === "week") return `week:${periodStart.toString()}`;
  if (scale === "month") {
    return `month:${String(periodStart.year).padStart(4, "0")}-${String(periodStart.month).padStart(2, "0")}`;
  }
  return `year:${String(periodStart.year).padStart(4, "0")}`;
}

function weekStartFor(date: Temporal.PlainDate, interval: ResolvedInterval): Temporal.PlainDate {
  const offset = (date.dayOfWeek - dayOfWeekIndex(interval.weekStart) + 7) % 7;
  return date.subtract({ days: offset });
}

function selectScale(interval: ResolvedInterval): ChartScale | "omitted" {
  if (interval.calendarDayCount <= 31) return "day";
  if (interval.calendarDayCount <= 93) return "week";
  if (inclusiveMonthCount(interval.startDate, interval.endDate) <= 120) return "month";
  if (inclusiveYearCount(interval.startDate, interval.endDate) <= 120) return "year";
  return "omitted";
}

function createBuckets(interval: ResolvedInterval, scale: ChartScale): MutableBucket[] {
  const selectionStart = parseCalendarDate(interval.startDate);
  const selectionEnd = parseCalendarDate(interval.endDate);
  const buckets: MutableBucket[] = [];

  if (scale === "day") {
    for (
      let date = selectionStart;
      Temporal.PlainDate.compare(date, selectionEnd) <= 0;
      date = date.add({ days: 1 })
    ) {
      const value = date.toString();
      buckets.push({
        key: bucketKey(scale, date),
        label: periodLabel(scale, date, date),
        startDate: value,
        endDate: value,
        billableMs: 0,
        nonBillableMs: 0,
      });
    }
    return buckets;
  }

  if (scale === "week") {
    for (
      let periodStart = weekStartFor(selectionStart, interval);
      Temporal.PlainDate.compare(periodStart, selectionEnd) <= 0;
      periodStart = periodStart.add({ days: 7 })
    ) {
      const visibleStart = maxDate(periodStart, selectionStart);
      const visibleEnd = minDate(periodStart.add({ days: 6 }), selectionEnd);
      buckets.push({
        key: bucketKey(scale, periodStart),
        label: periodLabel(scale, visibleStart, visibleEnd),
        startDate: visibleStart.toString(),
        endDate: visibleEnd.toString(),
        billableMs: 0,
        nonBillableMs: 0,
      });
    }
    return buckets;
  }

  if (scale === "month") {
    for (
      let periodStart = selectionStart.with({ day: 1 });
      Temporal.PlainDate.compare(periodStart, selectionEnd) <= 0;
      periodStart = periodStart.add({ months: 1 })
    ) {
      const visibleStart = maxDate(periodStart, selectionStart);
      const visibleEnd = minDate(periodStart.add({ months: 1 }).subtract({ days: 1 }), selectionEnd);
      buckets.push({
        key: bucketKey(scale, periodStart),
        label: periodLabel(scale, periodStart, visibleEnd),
        startDate: visibleStart.toString(),
        endDate: visibleEnd.toString(),
        billableMs: 0,
        nonBillableMs: 0,
      });
    }
    return buckets;
  }

  for (
    let periodStart = Temporal.PlainDate.from({ year: selectionStart.year, month: 1, day: 1 });
    Temporal.PlainDate.compare(periodStart, selectionEnd) <= 0;
    periodStart = periodStart.add({ years: 1 })
  ) {
    const visibleStart = maxDate(periodStart, selectionStart);
    const visibleEnd = minDate(periodStart.add({ years: 1 }).subtract({ days: 1 }), selectionEnd);
    buckets.push({
      key: bucketKey(scale, periodStart),
      label: periodLabel(scale, periodStart, visibleEnd),
      startDate: visibleStart.toString(),
      endDate: visibleEnd.toString(),
      billableMs: 0,
      nonBillableMs: 0,
    });
  }
  return buckets;
}

function entryBucketKey(
  entry: NormalizedTimeEntry,
  interval: ResolvedInterval,
  scale: ChartScale,
): string {
  const date = parseCalendarDate(entry.localDate);
  if (entry.localDate < interval.startDate || entry.localDate > interval.endDate) {
    throw new AppError("DATA_INVALID");
  }
  if (scale === "week") return bucketKey(scale, weekStartFor(date, interval));
  if (scale === "month") return bucketKey(scale, date.with({ day: 1 }));
  if (scale === "year") {
    return bucketKey(scale, Temporal.PlainDate.from({ year: date.year, month: 1, day: 1 }));
  }
  return bucketKey(scale, date);
}

function addDuration(current: number, durationMs: number): number {
  if (!Number.isSafeInteger(durationMs) || durationMs < 0) throw new AppError("DATA_INVALID");
  const total = current + durationMs;
  if (!Number.isSafeInteger(total)) throw new AppError("DATA_LIMIT_EXCEEDED");
  return total;
}

function niceAxis(maximumMs: number): { readonly maximum: number; readonly ticks: readonly number[] } {
  const requiredHours = Math.max(1, Math.ceil(maximumMs / 3_600_000));
  const roughStep = requiredHours / 5;
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, roughStep)));
  const normalized = roughStep / magnitude;
  const step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;
  const maximum = Math.ceil(requiredHours / step) * step;
  const ticks: number[] = [];
  for (let value = 0; value <= maximum; value += step) ticks.push(value);
  return { maximum, ticks };
}

export function buildStackedChartData(
  interval: ResolvedInterval,
  entries: readonly NormalizedTimeEntry[],
): StackedChartData {
  if (entries.length === 0) return { kind: "empty" };
  const scale = selectScale(interval);
  if (scale === "omitted") return { kind: "omitted", reason: WIDE_RANGE_OMISSION };

  const mutableBuckets = createBuckets(interval, scale);
  const byKey = new Map(mutableBuckets.map((bucket) => [bucket.key, bucket]));
  for (const entry of entries) {
    const target = byKey.get(entryBucketKey(entry, interval, scale));
    if (target === undefined) throw new AppError("DATA_INVALID");
    if (entry.billable) {
      target.billableMs = addDuration(target.billableMs, entry.durationMs);
    } else {
      target.nonBillableMs = addDuration(target.nonBillableMs, entry.durationMs);
    }
  }

  let maximumMs = 0;
  const buckets = mutableBuckets.map((bucket): TimeChartBucket => {
    const totalMs = addDuration(bucket.billableMs, bucket.nonBillableMs);
    maximumMs = Math.max(maximumMs, totalMs);
    return {
      ...bucket,
      totalMs,
      totalLabel: formatDurationMs(totalMs),
    };
  });
  const axis = niceAxis(maximumMs);
  return {
    kind: "chart",
    scale,
    buckets,
    axisMaxHours: axis.maximum,
    hourTicks: axis.ticks,
    billableColor: BILLABLE_CHART_COLOR,
    nonBillableColor: NON_BILLABLE_CHART_COLOR,
  };
}

export interface ChartBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface StackedBarGeometry {
  readonly bucketKey: string;
  readonly x: number;
  readonly width: number;
  readonly billable: ChartBounds;
  readonly nonBillable: ChartBounds;
}

export interface ChartGridLine {
  readonly hours: number;
  readonly y: number;
}

export interface StackedChartGeometry {
  readonly bars: readonly StackedBarGeometry[];
  readonly gridLines: readonly ChartGridLine[];
}

function validBounds(bounds: ChartBounds): boolean {
  return (
    [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) &&
    bounds.width > 0 &&
    bounds.height > 0
  );
}

export function layoutStackedBars(
  chart: PopulatedStackedChartData,
  bounds: ChartBounds,
): StackedChartGeometry {
  if (!validBounds(bounds) || chart.buckets.length === 0 || chart.axisMaxHours <= 0) {
    throw new AppError("DATA_INVALID");
  }
  const slotWidth = bounds.width / chart.buckets.length;
  const barWidth = slotWidth * 0.7;
  const baseY = bounds.y + bounds.height;
  const axisMs = chart.axisMaxHours * 3_600_000;
  const bars = chart.buckets.map((bucket, index): StackedBarGeometry => {
    const billableHeight = (bucket.billableMs / axisMs) * bounds.height;
    const nonBillableHeight = (bucket.nonBillableMs / axisMs) * bounds.height;
    const x = bounds.x + index * slotWidth + (slotWidth - barWidth) / 2;
    return {
      bucketKey: bucket.key,
      x,
      width: barWidth,
      billable: {
        x,
        y: baseY - billableHeight,
        width: barWidth,
        height: billableHeight,
      },
      nonBillable: {
        x,
        y: baseY - billableHeight - nonBillableHeight,
        width: barWidth,
        height: nonBillableHeight,
      },
    };
  });
  const gridLines = chart.hourTicks.map((hours) => ({
    hours,
    y: baseY - (hours / chart.axisMaxHours) * bounds.height,
  }));
  return { bars, gridLines };
}

export interface ProjectDonutSegment {
  readonly key: string;
  readonly name: string;
  readonly color: string;
  readonly durationMs: number;
  readonly durationLabel: string;
  readonly fraction: number;
  readonly percentage: number;
  readonly startAngle: number;
  readonly endAngle: number;
}

export type ProjectDonutData =
  | { readonly kind: "empty" }
  | {
      readonly kind: "donut";
      readonly totalMs: number;
      readonly totalLabel: string;
      readonly segments: readonly ProjectDonutSegment[];
    };

interface ProjectGroup {
  readonly key: string;
  readonly name: string;
  durationMs: number;
}

function projectGroup(entry: NormalizedTimeEntry): Omit<ProjectGroup, "durationMs"> {
  if (entry.project === null) {
    return { key: "no-project", name: "No project" };
  }
  const key = entry.project.id === null
    ? `name:${entry.project.name}\u0000${entry.project.color ?? ""}`
    : `id:${entry.project.id}`;
  return { key, name: entry.project.name };
}

export function buildProjectDonutData(
  entries: readonly NormalizedTimeEntry[],
): ProjectDonutData {
  const groups = new Map<string, ProjectGroup>();
  let totalMs = 0;
  for (const entry of entries) {
    totalMs = addDuration(totalMs, entry.durationMs);
    const project = projectGroup(entry);
    const current = groups.get(project.key);
    if (current === undefined) {
      groups.set(project.key, { ...project, durationMs: entry.durationMs });
    } else {
      current.durationMs = addDuration(current.durationMs, entry.durationMs);
    }
  }
  if (totalMs === 0) return { kind: "empty" };

  const ordered = [...groups.values()].sort(
    (left, right) =>
      right.durationMs - left.durationMs ||
      compareText(left.name, right.name) ||
      compareText(left.key, right.key),
  );
  let angle = -Math.PI / 2;
  const segments = ordered.map((group, index): ProjectDonutSegment => {
    const fraction = group.durationMs / totalMs;
    const color = DONUT_PALETTE[index] ?? DONUT_TAIL_COLOR;
    const startAngle = angle;
    // The last segment ends exactly at the start angle so rounding cannot leave a gap.
    const endAngle = index === ordered.length - 1 ? (3 * Math.PI) / 2 : angle + fraction * 2 * Math.PI;
    angle = endAngle;
    return {
      ...group,
      color,
      durationLabel: formatDurationMs(group.durationMs),
      fraction,
      percentage: fraction * 100,
      startAngle,
      endAngle,
    };
  });
  return { kind: "donut", totalMs, totalLabel: formatDurationMs(totalMs), segments };
}
