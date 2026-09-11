import { AppError } from "../../domain/errors.js";

import { BOLD_FONT, DARK, LIGHT_GRID, REGULAR_FONT } from "./constants.js";
import { ensureRenderActive } from "./create-layout.js";
import { addPage, ensureSpace } from "./page.js";
import { LIGHT_BAND } from "./shared.js";
import { sanitizeForPdf } from "./text.js";
import type { PdfFont, PdfLayout, ZebraRowOptions } from "./types.js";

export function drawZebraRow(layout: PdfLayout, options: ZebraRowOptions): void {
  ensureRenderActive(layout);
  if (options.columns.length === 0 || options.columns.length !== options.widths.length) {
    throw new AppError("INTERNAL_ERROR");
  }
  const widthTotal = options.widths.reduce((sum, width) => sum + width, 0);
  if (!Number.isFinite(widthTotal) || widthTotal <= 0) throw new AppError("INTERNAL_ERROR");
  const { doc } = layout;
  const font = options.header === true ? BOLD_FONT : REGULAR_FONT;
  const fontChoice: PdfFont = options.header === true ? "bold" : "regular";
  const fontSize = options.header === true ? 7.5 : 7;
  const safeColumns = options.columns.map((column) => sanitizeForPdf(layout, column, fontChoice));
  let rowHeight = 22;
  safeColumns.forEach((column, index) => {
    const width = (layout.contentWidth * (options.widths[index] ?? 0)) / widthTotal;
    doc.font(font).fontSize(fontSize);
    rowHeight = Math.max(rowHeight, doc.heightOfString(column, { width: Math.max(1, width - 8) }) + 10);
  });
  const maxContentHeight = layout.bottom - layout.top;
  const repeatHeader = options.repeatHeader;
  let maxRowHeight = maxContentHeight;
  if (repeatHeader !== undefined) {
    const headerColumns = repeatHeader.columns.map((column) => sanitizeForPdf(layout, column, "bold"));
    doc.font(BOLD_FONT).fontSize(7.5);
    let repeatHeaderHeight = 22;
    headerColumns.forEach((column, index) => {
      const width = (layout.contentWidth * (options.widths[index] ?? 0)) / widthTotal;
      repeatHeaderHeight = Math.max(repeatHeaderHeight, doc.heightOfString(column, { width: Math.max(1, width - 8) }) + 10);
    });
    maxRowHeight = Math.max(22, maxContentHeight - repeatHeaderHeight);
  }
  if (rowHeight > maxRowHeight) rowHeight = maxRowHeight;
  if (doc.y + rowHeight > layout.bottom) {
    addPage(layout);
    if (repeatHeader !== undefined) {
      drawZebraRow(layout, {
        columns: repeatHeader.columns,
        widths: options.widths,
        rowIndex: 0,
        header: true,
        ...(repeatHeader.alignments === undefined ? {} : { alignments: repeatHeader.alignments }),
      });
    }
  }
  ensureSpace(layout, rowHeight);
  const y = doc.y;
  const background = options.header === true
    ? LIGHT_GRID
    : options.rowIndex % 2 === 0
      ? "#ffffff"
      : LIGHT_BAND;
  doc.rect(layout.left, y, layout.contentWidth, rowHeight).fill(background);
  let x = layout.left;
  safeColumns.forEach((column, index) => {
    ensureRenderActive(layout);
    const width = (layout.contentWidth * (options.widths[index] ?? 0)) / widthTotal;
    doc
      .font(font)
      .fontSize(fontSize)
      .fillColor(DARK)
      .text(column, x + 4, y + 5, {
        width: Math.max(1, width - 8),
        align: options.alignments?.[index] ?? "left",
        height: rowHeight - 10,
        ellipsis: true,
      });
    x += width;
  });
  doc.x = layout.left;
  doc.y = y + rowHeight;
}
