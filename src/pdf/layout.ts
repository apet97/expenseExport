import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import PDFDocument from "pdfkit";

import { AppError } from "../domain/errors.js";
import { formatInstantReadable } from "../domain/time.js";

export const DARK = "#0e1116";
export const GREY = "#666666";
export const LIGHT_GRID = "#dbe3e8";
export const REGULAR_FONT = "DejaVuSans";
export const BOLD_FONT = "DejaVuSans-Bold";

const PAGE_MARGIN = 40;
const PRIMARY_BLUE = "#03A9F4";
const LIGHT_BAND = "#f2f5f7";

const MAX_PAGES = 2_000;
export const MAX_PDF_BYTES = 50 * 1024 * 1024;
const FOOTER_HEIGHT = 34;
const REGULAR_FONT_PATH = fileURLToPath(
  new URL("../../assets/fonts/DejaVuSans.ttf", import.meta.url),
);
const BOLD_FONT_PATH = fileURLToPath(
  new URL("../../assets/fonts/DejaVuSans-Bold.ttf", import.meta.url),
);

interface FontkitFont {
  hasGlyphForCodePoint(codePoint: number): boolean;
}

interface FontkitModule {
  openSync(path: string): unknown;
}

function loadFontkit(): FontkitModule {
  const loaded: unknown = createRequire(import.meta.url)("fontkit");
  if (
    typeof loaded !== "object" ||
    loaded === null ||
    !("openSync" in loaded) ||
    typeof loaded.openSync !== "function"
  ) {
    throw new AppError("INTERNAL_ERROR");
  }
  const openSync = loaded.openSync;
  return {
    openSync(path: string): unknown {
      return openSync.call(loaded, path);
    },
  };
}

function openFont(path: string): FontkitFont {
  const opened = loadFontkit().openSync(path);
  if (
    typeof opened !== "object" ||
    opened === null ||
    !("hasGlyphForCodePoint" in opened) ||
    typeof opened.hasGlyphForCodePoint !== "function"
  ) {
    throw new AppError("INTERNAL_ERROR");
  }
  const hasGlyphForCodePoint = opened.hasGlyphForCodePoint;
  return {
    hasGlyphForCodePoint(codePoint: number): boolean {
      return Boolean(hasGlyphForCodePoint.call(opened, codePoint));
    },
  };
}

const regularGlyphs = openFont(REGULAR_FONT_PATH);
const boldGlyphs = openFont(BOLD_FONT_PATH);

export interface CreateLayoutOptions {
  readonly generatedAt: string;
  readonly timeZone: string;
  readonly totalsSource: string;
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
}

export interface PdfLayout {
  readonly doc: PDFKit.PDFDocument;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly contentWidth: number;
  readonly generatedAt: string;
  readonly generatedAtLabel: string;
  readonly timeZone: string;
  readonly totalsSource: string;
  readonly signal: AbortSignal;
  readonly deadlineAt: number;
  pageCount: number;
  failure: unknown | null;
  footerDrawnForPage: number;
}

export type PdfFont = "regular" | "bold";

export interface HeaderOptions {
  readonly title: string;
  readonly lines: readonly string[];
}

export interface TotalsItem {
  readonly label: string;
  readonly value: string;
}

type TextAlignment = "left" | "center" | "right" | "justify";

export interface ZebraRowOptions {
  readonly columns: readonly string[];
  readonly widths: readonly number[];
  readonly rowIndex: number;
  readonly header?: boolean;
  readonly alignments?: readonly TextAlignment[];
  readonly repeatHeader?: {
    readonly columns: readonly string[];
    readonly alignments?: readonly TextAlignment[];
  };
}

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

export function sanitizeForPdf(layout: PdfLayout, text: string, font: PdfFont): string {
  ensureRenderActive(layout);
  const glyphs = font === "bold" ? boldGlyphs : regularGlyphs;
  let result = "";
  for (const character of text) {
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined) continue;
    if (codePoint === 0x09 || codePoint === 0x0a || codePoint === 0x0d) {
      result += " ";
      continue;
    }
    if (
      (codePoint >= 0x00 && codePoint <= 0x08) ||
      (codePoint >= 0x0b && codePoint <= 0x0c) ||
      (codePoint >= 0x0e && codePoint <= 0x1f) ||
      (codePoint >= 0x7f && codePoint <= 0x9f)
    ) {
      continue;
    }
    result += glyphs.hasGlyphForCodePoint(codePoint) ? character : "\uFFFD";
  }
  return result;
}

function drawFooter(layout: PdfLayout): void {
  ensureRenderActive(layout);
  if (layout.footerDrawnForPage === layout.pageCount) return;
  const { doc } = layout;
  const previousX = doc.x;
  const previousY = doc.y;
  const footerY = layout.bottom + 8;
  doc
    .save()
    .strokeColor(LIGHT_GRID)
    .lineWidth(0.5)
    .moveTo(layout.left, footerY - 5)
    .lineTo(layout.right, footerY - 5)
    .stroke()
    .font(REGULAR_FONT)
    .fontSize(6.5)
    .fillColor(GREY)
    .text(
      sanitizeForPdf(
        layout,
        `Page ${layout.pageCount} | Generated ${layout.generatedAtLabel} | ${layout.timeZone}`,
        "regular",
      ),
      layout.left,
      footerY,
      { width: layout.contentWidth, align: "left", lineBreak: false },
    )
    .text(sanitizeForPdf(layout, layout.totalsSource, "regular"), layout.left, footerY + 10, {
      width: layout.contentWidth,
      align: "left",
      lineBreak: false,
      ellipsis: true,
    })
    .restore();
  doc.x = previousX;
  doc.y = previousY;
  layout.footerDrawnForPage = layout.pageCount;
}

export function addPage(layout: PdfLayout): void {
  ensureRenderActive(layout);
  if (layout.pageCount >= MAX_PAGES) throw new AppError("PDF_LIMIT_EXCEEDED");
  drawFooter(layout);
  layout.doc.addPage({ size: "A4", layout: "portrait", margin: PAGE_MARGIN });
  ensureRenderActive(layout);
}

export function ensureSpace(layout: PdfLayout, height: number): void {
  ensureRenderActive(layout);
  if (!Number.isFinite(height) || height < 0) throw new AppError("INTERNAL_ERROR");
  if (layout.doc.y + height > layout.bottom) addPage(layout);
}

export function drawHeader(layout: PdfLayout, options: HeaderOptions): void {
  ensureRenderActive(layout);
  const { doc } = layout;
  doc.font(BOLD_FONT).fontSize(18);
  const title = sanitizeForPdf(layout, options.title, "bold");
  const titleHeight = doc.heightOfString(title, { width: layout.contentWidth });
  doc.font(REGULAR_FONT).fontSize(8.5);
  const lines = options.lines.map((line) => sanitizeForPdf(layout, line, "regular"));
  const linesHeight = lines.reduce(
    (total, line) => total + doc.heightOfString(line, { width: layout.contentWidth }),
    0,
  );
  ensureSpace(layout, titleHeight + linesHeight + 22);
  const startY = doc.y;
  doc
    .fillColor(PRIMARY_BLUE)
    .font(BOLD_FONT)
    .fontSize(18)
    .text(title, layout.left, startY, { width: layout.contentWidth });
  doc.y += 4;
  for (const line of lines) {
    ensureRenderActive(layout);
    doc
      .fillColor(DARK)
      .font(REGULAR_FONT)
      .fontSize(8.5)
      .text(line, layout.left, doc.y, { width: layout.contentWidth });
  }
  doc
    .strokeColor(PRIMARY_BLUE)
    .lineWidth(1)
    .moveTo(layout.left, doc.y + 5)
    .lineTo(layout.right, doc.y + 5)
    .stroke();
  doc.y += 13;
}

export function drawTotalsBand(layout: PdfLayout, items: readonly TotalsItem[]): void {
  ensureRenderActive(layout);
  if (items.length === 0) return;
  const { doc } = layout;
  const columnWidth = layout.contentWidth / items.length;
  const prepared = items.map((item) => ({
    label: sanitizeForPdf(layout, item.label, "bold"),
    valueLines: item.value.split("\n").map((line) =>
      sanitizeForPdf(layout, line, "regular")
    ),
  }));
  let contentHeight = 0;
  for (const { label, valueLines } of prepared) {
    ensureRenderActive(layout);
    doc.font(BOLD_FONT).fontSize(7);
    const labelHeight = doc.heightOfString(label, { width: columnWidth - 12 });
    doc.font(REGULAR_FONT).fontSize(8);
    const valueHeight = valueLines.reduce(
      (total, line) => total + doc.heightOfString(line, { width: columnWidth - 12 }),
      0,
    );
    contentHeight = Math.max(contentHeight, labelHeight + valueHeight + 4);
  }
  const bandHeight = Math.max(38, contentHeight + 14);
  ensureSpace(layout, bandHeight + 10);
  const y = doc.y;
  doc.rect(layout.left, y, layout.contentWidth, bandHeight).fill(LIGHT_BAND);
  prepared.forEach(({ label, valueLines }, index) => {
    ensureRenderActive(layout);
    const x = layout.left + index * columnWidth + 6;
    const width = columnWidth - 12;
    doc
      .font(BOLD_FONT)
      .fontSize(7)
      .fillColor(GREY)
      .text(label, x, y + 7, {
        width,
        align: "center",
      });
    let valueY = doc.y + 2;
    doc
      .font(REGULAR_FONT)
      .fontSize(8)
      .fillColor(DARK);
    for (const line of valueLines) {
      doc.text(line, x, valueY, { width, align: "center" });
      valueY = doc.y;
    }
  });
  doc.x = layout.left;
  doc.y = y + bandHeight + 10;
}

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

export async function bufferPdf(
  layout: PdfLayout,
  write: () => void | Promise<void>,
): Promise<Uint8Array> {
  const { doc } = layout;
  return new Promise<Uint8Array>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let byteCount = 0;
    let settled = false;

    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      layout.failure = error;
      doc.destroy(error instanceof Error ? error : undefined);
      reject(error);
    };

    doc.on("data", (chunk: Buffer) => {
      if (settled) return;
      byteCount += chunk.byteLength;
      if (byteCount > MAX_PDF_BYTES) {
        fail(new AppError("PDF_LIMIT_EXCEEDED"));
        return;
      }
      chunks.push(chunk);
    });
    doc.once("error", fail);
    doc.once("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, byteCount));
    });

    void Promise.resolve()
      .then(write)
      .then(() => {
        ensureRenderActive(layout);
        drawFooter(layout);
        ensureRenderActive(layout);
        doc.end();
      })
      .catch(fail);
  });
}
