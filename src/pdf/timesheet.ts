import { Temporal } from "@js-temporal/polyfill";
import { formatMoney } from "../domain/money.js";
import { formatDurationMs } from "../domain/time.js";
import type { MoneyAggregate, TimesheetBundle } from "../domain/model.js";
import {
  buildProjectDonutData,
  buildStackedChartData,
  layoutStackedBars,
} from "./charts.js";
import {
  BOLD_FONT,
  DARK,
  GREY,
  LIGHT_GRID,
  REGULAR_FONT,
  bufferPdf,
  createLayout,
  drawHeader,
  drawTotalsBand,
  drawZebraRow,
  ensureRenderActive,
  ensureSpace,
  sanitizeForPdf,
  type PdfLayout,
} from "./layout.js";
import {
  drawApprovalContext,
  drawWarnings,
  exactApprovalLine,
  writeText,
  type RenderOptions,
} from "./sections.js";


function displaySeconds(value: number | null): string {
  return value === null ? "—" : formatDurationMs(value * 1_000);
}

function moneyLines(value: MoneyAggregate): string {
  if (!value.available || value.totals.length === 0) return "—";
  return value.totals.map(formatMoney).join("\n");
}

function drawTimesheetTotals(layout: PdfLayout, bundle: TimesheetBundle): void {
  writeText(layout, "Totals", { bold: true, size: 12, gapAfter: 5 });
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
  if (bundle.excludedRunningCount > 0) {
    writeText(layout, `Excluded running entries: ${bundle.excludedRunningCount}`, {
      color: GREY,
      gapAfter: 12,
    });
  } else {
    layout.doc.y += 9;
  }
}

function drawStackedChart(layout: PdfLayout, bundle: TimesheetBundle): void {
  const chart = buildStackedChartData(bundle.interval, bundle.entries);
  if (chart.kind === "empty") return;
  // Reserve room for the heading plus the plot so the heading never orphans at a page bottom.
  if (chart.kind === "chart") ensureSpace(layout, 205);
  writeText(layout, "Tracked time by period", { bold: true, size: 12, gapAfter: 5 });
  if (chart.kind === "omitted") {
    writeText(layout, chart.reason, { color: GREY });
    return;
  }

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
  // Exact bucket totals go above the bars instead of a separate text listing; they are
  // skipped when the bars are too narrow to carry a label without overlap.
  layout.doc.font(REGULAR_FONT).fontSize(6);
  const widestTotal = Math.max(
    ...chart.buckets.map((bucket) => layout.doc.widthOfString(bucket.totalLabel)),
  );
  const barWidth = geometry.bars[0]?.width ?? 0;
  const showBarTotals = widestTotal <= barWidth + 10;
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
    if (showBarTotals) {
      const tops = [bar.billable, bar.nonBillable]
        .filter((bounds) => bounds.height > 0)
        .map((bounds) => bounds.y);
      const barTop = tops.length === 0 ? plot.y + plot.height : Math.min(...tops);
      layout.doc
        .fillColor(GREY)
        .text(chart.buckets[index]!.totalLabel, bar.x - 5, barTop - 8, {
          width: bar.width + 10,
          align: "center",
          lineBreak: false,
        });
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
  const legendY = plot.y + plot.height + 25;
  layout.doc.font(REGULAR_FONT).fontSize(7);
  layout.doc.rect(layout.left, legendY, 8, 8).fill(chart.billableColor);
  layout.doc
    .fillColor(DARK)
    .text("Billable", layout.left + 12, legendY + 0.5, { lineBreak: false });
  const nonBillableX = layout.left + 12 + layout.doc.widthOfString("Billable") + 14;
  layout.doc.rect(nonBillableX, legendY, 8, 8).fill(chart.nonBillableColor);
  layout.doc
    .fillColor(DARK)
    .text("Non-billable", nonBillableX + 12, legendY + 0.5, { lineBreak: false });
  layout.doc.y = plot.y + plot.height + 44;
}

function pointOnCircle(cx: number, cy: number, radius: number, angle: number) {
  return { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius };
}

function drawProjectDonut(layout: PdfLayout, bundle: TimesheetBundle): void {
  const donut = buildProjectDonutData(bundle.entries);
  if (donut.kind === "empty") return;
  ensureSpace(layout, 190);
  writeText(layout, "Project split", { bold: true, size: 12, gapAfter: 5 });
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

function drawEntries(layout: PdfLayout, bundle: TimesheetBundle): void {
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
