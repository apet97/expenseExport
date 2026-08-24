import { formatMoney, roundMoneyMinorUnits } from "../domain/money.js";
import type { ExpenseBundle, ReceiptResult } from "../domain/model.js";
import {
  BOLD_FONT,
  DARK,
  GREY,
  LIGHT_GRID,
  addPage,
  bufferPdf,
  createLayout,
  drawHeader,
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

function drawDayHeading(layout: PdfLayout, date: string, total: string): void {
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

function drawExpenseTable(layout: PdfLayout, bundle: ExpenseBundle): void {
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

// The 0.8/0.2 split keeps the amount flush with the expense table's Amount column.
function drawGrandTotalRow(layout: PdfLayout, amount: string): void {
  ensureRenderActive(layout);
  const { doc } = layout;
  doc.font(BOLD_FONT).fontSize(8);
  const safeAmount = sanitizeForPdf(layout, amount, "bold");
  const amountWidth = layout.contentWidth * 0.2;
  const labelWidth = layout.contentWidth - amountWidth;
  const rowHeight = doc.heightOfString(safeAmount, { width: amountWidth - 8 }) + 10;
  ensureSpace(layout, rowHeight + 4);
  const y = doc.y;
  doc
    .strokeColor(LIGHT_GRID)
    .lineWidth(0.5)
    .moveTo(layout.left, y)
    .lineTo(layout.right, y)
    .stroke();
  doc
    .fillColor(DARK)
    .text("Grand total", layout.left + 4, y + 5, { width: labelWidth - 8, align: "right" })
    .text(safeAmount, layout.left + labelWidth + 4, y + 5, { width: amountWidth - 8, align: "right" });
  doc.x = layout.left;
  doc.y = y + rowHeight + 4;
}

function drawReceipt(layout: PdfLayout, result: ReceiptResult): void {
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
    drawGrandTotalRow(layout, formatMoney(bundle.grandTotal));

    for (const receipt of [...receipts].sort(
      (left, right) => left.reference.stableIndex - right.reference.stableIndex,
    )) {
      drawReceipt(layout, receipt);
    }
  });
}
