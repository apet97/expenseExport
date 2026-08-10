import { formatMoney, roundMoneyMinorUnits } from "../domain/money.js";
import type {
  ApprovalContext,
  ApprovalItem,
  ExpenseBundle,
  ReceiptResult,
} from "../domain/model.js";
import {
  addPage,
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

function drawWarnings(layout: Layout, warnings: readonly string[]): void {
  if (warnings.length === 0) return;
  writeText(layout, "Warnings", { bold: true, size: 11 });
  for (const warning of warnings) {
    ensureRenderActive(layout);
    writeText(layout, `• ${warning}`, { color: GREY });
  }
}

function drawDayHeading(layout: Layout, date: string, total: string): void {
  ensureRenderActive(layout);
  const { doc } = layout;
  const dateWidth = layout.contentWidth * 0.55;
  const totalWidth = layout.contentWidth - dateWidth;
  doc.font(BOLD_FONT).fontSize(11);
  const safeDate = sanitizeForPdf(layout, date, "bold");
  const safeTotal = sanitizeForPdf(layout, total, "bold");
  const height = Math.max(
    doc.heightOfString(safeDate, { width: dateWidth }),
    doc.heightOfString(safeTotal, { width: totalWidth }),
  );
  ensureSpace(layout, height + 3);
  const y = doc.y;
  doc
    .fillColor(DARK)
    .text(safeDate, layout.left, y, {
      width: dateWidth,
      lineBreak: false,
      ellipsis: true,
    })
    .text(safeTotal, layout.left + dateWidth, y, {
      width: totalWidth,
      align: "right",
      lineBreak: false,
      ellipsis: true,
    });
  doc.x = layout.left;
  doc.y = y + height + 3;
}

function drawExpenseTable(layout: Layout, bundle: ExpenseBundle): void {
  if (bundle.expenses.length === 0) {
    writeText(layout, "No expenses in this period", { bold: true, size: 12 });
    return;
  }

  let rowIndex = 0;
  const tableHeader = {
    columns: ["Project", "Category", "Note", "Amount"],
    alignments: ["left", "left", "left", "right"],
  } as const;
  for (const day of bundle.dayTotals) {
    ensureRenderActive(layout);
    ensureSpace(layout, 44);
    drawDayHeading(layout, day.date, formatMoney({
      currency: bundle.defaultExpenseCurrency,
      minorUnits: day.minorUnits,
    }));
    drawZebraRow(layout, {
      columns: tableHeader.columns,
      widths: [0.26, 0.2, 0.34, 0.2],
      rowIndex: 0,
      header: true,
      alignments: tableHeader.alignments,
    });
    for (const expense of bundle.expenses.filter((item) => item.localDate === day.date)) {
      ensureRenderActive(layout);
      drawZebraRow(layout, {
        columns: [
          expense.projectName,
          expense.categoryName,
          expense.notes,
          formatMoney({
            currency: bundle.defaultExpenseCurrency,
            minorUnits: roundMoneyMinorUnits(expense.total),
          }),
        ],
        widths: [0.26, 0.2, 0.34, 0.2],
        rowIndex,
        alignments: tableHeader.alignments,
        repeatHeader: tableHeader,
      });
      rowIndex += 1;
    }
  }
}

function drawReceipt(layout: Layout, result: ReceiptResult): void {
  ensureRenderActive(layout);
  addPage(layout);
  const caption = `${result.reference.date} — ${result.reference.projectName} — ${result.reference.categoryName} — ${formatMoney(result.reference.amount)}`;
  writeText(layout, "Receipt appendix", { bold: true, size: 16, gapAfter: 8 });
  writeText(layout, caption, { bold: true, size: 10, gapAfter: 12 });
  if (result.status === "omitted") {
    writeText(layout, result.reason, { color: GREY });
    return;
  }

  ensureRenderActive(layout);
  const image = Buffer.from(result.bytes.buffer, result.bytes.byteOffset, result.bytes.byteLength);
  const availableHeight = layout.bottom - layout.doc.y;
  if (availableHeight <= 0) {
    addPage(layout);
  }
  layout.doc.image(image, layout.left, layout.doc.y, {
    fit: [layout.contentWidth, Math.max(1, layout.bottom - layout.doc.y)],
    align: "center",
  });
}

export async function renderExpensePdf(
  bundle: ExpenseBundle,
  receipts: readonly ReceiptResult[],
  options: RenderOptions,
): Promise<Uint8Array> {
  const layout = createLayout({
    generatedAt: options.generatedAt,
    timeZone: bundle.interval.timeZone,
    totalsSource: "Expense totals use primary expenses and the workspace default currency.",
    signal: options.signal,
    deadlineAt: options.deadlineAt,
  });

  return bufferPdf(layout, () => {
    ensureRenderActive(layout);
    drawHeader(layout, {
      title: "Expense export",
      lines: [
        `User: ${bundle.user.name}`,
        `Period: ${bundle.selection.startDate} — ${bundle.selection.endDate}`,
        `Timezone: ${bundle.interval.timeZone}`,
        exactApprovalLine(bundle.approvalContext),
      ],
    });
    drawApprovalContext(layout, bundle.approvalContext);
    drawWarnings(layout, bundle.warnings);
    drawExpenseTable(layout, bundle);
    drawTotalsBand(layout, [
      { label: "Grand total", value: formatMoney(bundle.grandTotal) },
    ]);

    for (const receipt of [...receipts].sort(
      (left, right) => left.reference.stableIndex - right.reference.stableIndex,
    )) {
      drawReceipt(layout, receipt);
    }
  });
}
