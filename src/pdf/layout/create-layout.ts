import PDFDocument from "pdfkit";

import { AppError } from "../../domain/errors.js";
import { formatInstantReadable } from "../../domain/time.js";

import { BOLD_FONT, DARK, REGULAR_FONT } from "./constants.js";
import {
  BOLD_FONT_PATH,
  FOOTER_HEIGHT,
  MAX_PAGES,
  PAGE_MARGIN,
  REGULAR_FONT_PATH,
} from "./shared.js";
import type { CreateLayoutOptions, PdfLayout } from "./types.js";

export function createLayout(options: CreateLayoutOptions): PdfLayout {
  const documentTimestamp = new Date(options.generatedAt);
  if (Number.isNaN(documentTimestamp.getTime())) throw new AppError("INTERNAL_ERROR");
  const doc = new PDFDocument({
    size: "A4",
    layout: "portrait",
    margin: PAGE_MARGIN,
    autoFirstPage: true,
    bufferPages: false,
    compress: true,
  });
  doc.info.CreationDate = documentTimestamp;
  doc.info.ModDate = documentTimestamp;
  doc.registerFont(REGULAR_FONT, REGULAR_FONT_PATH);
  doc.registerFont(BOLD_FONT, BOLD_FONT_PATH);
  doc.font(REGULAR_FONT).fontSize(9).fillColor(DARK);

  const layout: PdfLayout = {
    doc,
    left: PAGE_MARGIN,
    right: doc.page.width - PAGE_MARGIN,
    top: PAGE_MARGIN,
    bottom: doc.page.height - PAGE_MARGIN - FOOTER_HEIGHT,
    contentWidth: doc.page.width - PAGE_MARGIN * 2,
    generatedAt: options.generatedAt,
    generatedAtLabel: formatInstantReadable(options.generatedAt, options.timeZone),
    timeZone: options.timeZone,
    totalsSource: options.totalsSource,
    signal: options.signal,
    deadlineAt: options.deadlineAt,
    pageCount: 1,
    failure: null,
    footerDrawnForPage: 0,
  };
  doc.x = layout.left;
  doc.y = layout.top;
  doc.on("pageAdded", () => {
    layout.pageCount += 1;
    doc.x = layout.left;
    doc.y = layout.top;
    if (layout.pageCount > MAX_PAGES && layout.failure === null) {
      const error = new AppError("PDF_LIMIT_EXCEEDED");
      layout.failure = error;
      doc.destroy(error);
    }
  });
  return layout;
}

export function ensureRenderActive(layout: PdfLayout): void {
  if (layout.failure !== null) throw layout.failure;
  if (layout.signal.aborted) throw layout.signal.reason;
  if (Date.now() >= layout.deadlineAt) throw new AppError("EXPORT_TIMEOUT");
}
