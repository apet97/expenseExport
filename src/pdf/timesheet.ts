import { Temporal } from "@js-temporal/polyfill";
import { formatMoney } from "../domain/money.js";
import { formatDurationMs } from "../domain/time.js";
import type {
  ApprovalContext,
  ApprovalItem,
  MoneyAggregate,
  TimesheetBundle,
} from "../domain/model.js";
import {
  buildProjectDonutData,
  buildStackedChartData,
  layoutStackedBars,
} from "./charts.js";
import {
  bufferPdf,
  createLayout,
  drawHeader,
  drawTotalsBand,
  drawZebraRow,
  ensureRenderActive,
  ensureSpace,
  sanitizeForPdf,
} from "./layout.js";

interface RenderOptions {
  readonly generatedAt: string;
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
}

type Layout = ReturnType<typeof createLayout>;

const REGULAR_FONT = "DejaVuSans";
const BOLD_FONT = "DejaVuSans-Bold";
const DARK = "#0e1116";
const GREY = "#666666";
const LIGHT_GRID = "#dbe3e8";

function approvalState(state: ApprovalItem["state"]): string {
  if (state === "PENDING") return "Pending";
  if (state === "APPROVED") return "Approved";
  if (state === "REJECTED") return "Rejected";
  return "Withdrawn";
}

function exactApprovalLine(context: ApprovalContext): string {
  if (!context.approvalsAvailable) {
    return "Approval data unavailable because Approvals is not enabled.";
  }
  const latest = context.exactApprovalHistory[0];
  return latest === undefined
    ? "No exact approval request found for this period."
    : `Latest exact approval: ${approvalState(latest.state)}`;
}

function writeText(
  layout: Layout,
  text: string,
  options: {
    readonly bold?: boolean;
    readonly size?: number;
    readonly color?: string;
    readonly gapAfter?: number;
  } = {},
): void {
  ensureRenderActive(layout);
  const font = options.bold ? "bold" : "regular";
  layout.doc.font(options.bold ? BOLD_FONT : REGULAR_FONT).fontSize(options.size ?? 9);
  const safe = sanitizeForPdf(layout, text, font);
  const height = layout.doc.heightOfString(safe, { width: layout.contentWidth });
  ensureSpace(layout, height + (options.gapAfter ?? 3));
  layout.doc
    .fillColor(options.color ?? DARK)
    .text(safe, layout.left, layout.doc.y, { width: layout.contentWidth });
  layout.doc.y += options.gapAfter ?? 3;
}

function approvalDescription(item: ApprovalItem, prefix: string): string {
  const updated = item.updatedAt ?? "update time unavailable";
  const actor = item.updatedByUserName === "" ? "actor unavailable" : item.updatedByUserName;
  return `${prefix}: ${item.startDate} — ${item.endDate} — ${approvalState(item.state)} — ${updated} — ${actor}`;
}

function drawApprovalContext(layout: Layout, context: ApprovalContext): void {
  writeText(layout, "Approval context", { bold: true, size: 12, gapAfter: 5 });
  if (!context.approvalsAvailable) {
    writeText(layout, "Approval data unavailable because Approvals is not enabled.");
    return;
  }
  if (context.exactApprovalHistory.length === 0) {
    writeText(layout, "No exact approval request found for this period.");
  }
  context.exactApprovalHistory.forEach((item, index) => {
    ensureRenderActive(layout);
    writeText(
      layout,
      approvalDescription(item, index === 0 ? "Latest observed exact submission" : "Exact submission"),
    );
    if (item.note !== "") writeText(layout, `Note: ${item.note}`, { color: GREY });
  });
  for (const item of context.overlappingApprovals) {
    ensureRenderActive(layout);
    writeText(layout, approvalDescription(item, "Overlapping submission"));
    if (item.note !== "") writeText(layout, `Note: ${item.note}`, { color: GREY });
  }
  writeText(layout, "Rejected approval history can be incomplete.", { color: GREY });
  if (context.invalidApprovalCount > 0) {
    writeText(
      layout,
      `${context.invalidApprovalCount} invalid approval context item(s) were omitted.`,
      { color: GREY },
    );
  }
}

function displaySeconds(value: number | null): string {
  return value === null ? "—" : formatDurationMs(value * 1_000);
}

function moneyLines(value: MoneyAggregate): string {
  if (!value.available || value.totals.length === 0) return "—";
  return value.totals.map(formatMoney).join("\n");
}

function drawTimesheetTotals(layout: Layout, bundle: TimesheetBundle): void {
  const latest = bundle.approvalContext.exactApprovalHistory[0];
  const tracked =
    latest === undefined
      ? formatDurationMs(bundle.totals.time.trackedMs)
      : displaySeconds(latest.durations.trackedSeconds);
  const approved = displaySeconds(latest?.durations.approvedSeconds ?? null);
  const billable =
    latest === undefined
      ? formatDurationMs(bundle.totals.time.billableMs)
      : displaySeconds(latest.durations.billableSeconds);
  const breakTime = displaySeconds(latest?.durations.breakSeconds ?? null);
  drawTotalsBand(layout, [
    { label: "Tracked", value: tracked },
    { label: "Approved", value: approved },
    { label: "Billable", value: billable },
    { label: "Break", value: breakTime },
    { label: "Time off", value: formatDurationMs(bundle.totals.time.timeOffMs) },
    { label: "Amount", value: moneyLines(bundle.totals.amount) },
    { label: "Cost", value: moneyLines(bundle.totals.cost) },
  ]);
  if (!bundle.totals.amount.available && bundle.totals.amount.unavailableReason !== null) {
    writeText(layout, bundle.totals.amount.unavailableReason, { color: GREY });
  }
  if (!bundle.totals.cost.available && bundle.totals.cost.unavailableReason !== null) {
    writeText(layout, bundle.totals.cost.unavailableReason, { color: GREY });
  }
  writeText(layout, `Excluded running entries: ${bundle.excludedRunningCount}`, {
    color: GREY,
  });
}

function drawWarnings(layout: Layout, warnings: readonly string[]): void {
  if (warnings.length === 0) return;
  writeText(layout, "Warnings", { bold: true, size: 11 });
  for (const warning of warnings) {
    ensureRenderActive(layout);
    writeText(layout, `• ${warning}`, { color: GREY });
  }
}

function drawStackedChart(layout: Layout, bundle: TimesheetBundle): void {
  const chart = buildStackedChartData(bundle.interval, bundle.entries);
  if (chart.kind === "empty") return;
  writeText(layout, "Tracked time by period", { bold: true, size: 12, gapAfter: 5 });
  if (chart.kind === "omitted") {
    writeText(layout, chart.reason, { color: GREY });
    return;
  }

  ensureSpace(layout, 185);
  const plot = {
    x: layout.left + 34,
    y: layout.doc.y + 8,
    width: layout.contentWidth - 42,
    height: 110,
  };
  const geometry = layoutStackedBars(chart, plot);
  layout.doc.font(REGULAR_FONT).fontSize(6);
  for (const line of geometry.gridLines) {
    ensureRenderActive(layout);
    layout.doc
      .strokeColor(LIGHT_GRID)
      .lineWidth(0.5)
      .moveTo(plot.x, line.y)
      .lineTo(plot.x + plot.width, line.y)
      .stroke();
    layout.doc
      .fillColor(GREY)
      .text(`${line.hours} h`, layout.left, line.y - 3, { width: 30, align: "right", lineBreak: false });
  }
  geometry.bars.forEach((bar, index) => {
    ensureRenderActive(layout);
    if (bar.billable.height > 0) {
      layout.doc
        .rect(bar.billable.x, bar.billable.y, bar.billable.width, bar.billable.height)
        .fill(chart.billableColor);
    }
    if (bar.nonBillable.height > 0) {
      layout.doc
        .rect(bar.nonBillable.x, bar.nonBillable.y, bar.nonBillable.width, bar.nonBillable.height)
        .fill(chart.nonBillableColor);
    }
    const step = Math.max(1, Math.ceil(chart.buckets.length / 10));
    if (index % step === 0 || index === chart.buckets.length - 1) {
      const bucket = chart.buckets[index]!;
      const label = sanitizeForPdf(layout, bucket.label, "regular");
      layout.doc
        .fillColor(GREY)
        .text(label, bar.x - 12, plot.y + plot.height + 4, {
          width: bar.width + 24,
          align: "center",
          lineBreak: false,
          ellipsis: true,
      });
    }
  });
  layout.doc
    .font(REGULAR_FONT)
    .fontSize(7)
    .fillColor(chart.billableColor)
    .text("Billable", layout.left, plot.y + plot.height + 25, { continued: true })
    .fillColor(chart.nonBillableColor)
    .text("   Non-billable");
  layout.doc.y = plot.y + plot.height + 42;
  const bucketSummaries: string[] = [];
  for (const bucket of chart.buckets) {
    ensureRenderActive(layout);
    bucketSummaries.push(`${bucket.label}: ${bucket.totalLabel}`);
  }
  writeText(layout, bucketSummaries.join("  |  "), { size: 7, color: GREY });
}

function pointOnCircle(cx: number, cy: number, radius: number, angle: number) {
  return { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius };
}

function drawProjectDonut(layout: Layout, bundle: TimesheetBundle): void {
  const donut = buildProjectDonutData(bundle.entries);
  if (donut.kind === "empty") return;
  writeText(layout, "Project split", { bold: true, size: 12, gapAfter: 5 });
  ensureSpace(layout, 170);
  const radius = 55;
  const cx = layout.left + 75;
  const cy = layout.doc.y + radius + 5;
  for (const segment of donut.segments) {
    ensureRenderActive(layout);
    const start = pointOnCircle(cx, cy, radius, segment.startAngle);
    const end = pointOnCircle(cx, cy, radius, segment.endAngle);
    const angle = segment.endAngle - segment.startAngle;
    if (angle >= 2 * Math.PI - Number.EPSILON) {
      layout.doc.circle(cx, cy, radius).fill(segment.color);
    } else {
      const largeArc = angle > Math.PI ? 1 : 0;
      layout.doc
        .path(
          `M ${cx} ${cy} L ${start.x} ${start.y} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x} ${end.y} Z`,
        )
        .fill(segment.color);
    }
  }
  layout.doc.circle(cx, cy, radius * 0.48).fill("#ffffff");
  layout.doc
    .font(BOLD_FONT)
    .fontSize(9)
    .fillColor(DARK)
    .text(donut.totalLabel, cx - radius * 0.45, cy - 5, {
      width: radius * 0.9,
      align: "center",
      lineBreak: false,
    });

  let legendY = layout.doc.y;
  for (const segment of donut.segments) {
    ensureRenderActive(layout);
    if (legendY + 15 > layout.bottom) {
      layout.doc.y = legendY;
      ensureSpace(layout, 20);
      legendY = layout.doc.y;
    }
    layout.doc.rect(layout.left + 160, legendY + 2, 8, 8).fill(segment.color);
    const label = `${segment.name} — ${segment.durationLabel} — ${segment.percentage.toFixed(1)}%`;
    layout.doc
      .font(REGULAR_FONT)
      .fontSize(8)
      .fillColor(DARK)
      .text(sanitizeForPdf(layout, label, "regular"), layout.left + 174, legendY, {
        width: layout.contentWidth - 174,
      });
    legendY = Math.max(legendY + 15, layout.doc.y);
  }
  layout.doc.y = Math.max(cy + radius + 12, legendY + 4);
}

function localTime(instant: string, timeZone: string): string {
  return Temporal.Instant.from(instant)
    .toZonedDateTimeISO(timeZone)
    .toPlainTime()
    .toString({ smallestUnit: "second" });
}

function drawEntries(layout: Layout, bundle: TimesheetBundle): void {
  if (bundle.entries.length === 0) {
    writeText(layout, "No time tracked in this period", { bold: true, size: 12 });
    return;
  }
  writeText(layout, "Time entries", { bold: true, size: 12, gapAfter: 5 });
  const widths = [0.12, 0.15, 0.12, 0.19, 0.1, 0.1, 0.12, 0.1] as const;
  const tableHeader = {
    columns: ["Date", "Project", "Task", "Description", "Start", "End", "Duration", "Billable"],
    alignments: ["left", "left", "left", "left", "left", "left", "right", "center"],
  } as const;
  drawZebraRow(layout, {
    columns: tableHeader.columns,
    widths,
    rowIndex: 0,
    header: true,
    alignments: tableHeader.alignments,
  });
  bundle.entries.forEach((entry, rowIndex) => {
    ensureRenderActive(layout);
    drawZebraRow(layout, {
      columns: [
        entry.localDate,
        entry.project?.name ?? "No project",
        entry.task?.name ?? "",
        entry.description,
        localTime(entry.startInstant, bundle.interval.timeZone),
        localTime(entry.endInstant, bundle.interval.timeZone),
        formatDurationMs(entry.durationMs),
        entry.billable ? "Yes" : "No",
      ],
      widths,
      rowIndex,
      alignments: tableHeader.alignments,
      repeatHeader: tableHeader,
    });
  });
}

export async function renderTimesheetPdf(
  bundle: TimesheetBundle,
  options: RenderOptions,
): Promise<Uint8Array> {
  const layout = createLayout({
    generatedAt: options.generatedAt,
    timeZone: bundle.interval.timeZone,
    totalsSource: "Durations use approval context where available; money uses primary time entries.",
    signal: options.signal,
    deadlineAt: options.deadlineAt,
  });

  return bufferPdf(layout, () => {
    ensureRenderActive(layout);
    drawHeader(layout, {
      title: "Timesheet export",
      lines: [
        `User: ${bundle.user.name}`,
        `Period: ${bundle.selection.startDate} — ${bundle.selection.endDate}`,
        `Timezone: ${bundle.interval.timeZone}`,
        exactApprovalLine(bundle.approvalContext),
      ],
    });
    drawApprovalContext(layout, bundle.approvalContext);
    drawTimesheetTotals(layout, bundle);
    drawWarnings(layout, bundle.warnings);
    if (bundle.entries.length === 0) {
      drawEntries(layout, bundle);
      return;
    }
    drawStackedChart(layout, bundle);
    drawProjectDonut(layout, bundle);
    drawEntries(layout, bundle);
  });
}
