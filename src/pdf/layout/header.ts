import { BOLD_FONT, DARK, REGULAR_FONT } from "./constants.js";
import { ensureRenderActive } from "./create-layout.js";
import { ensureSpace } from "./page.js";
import { PRIMARY_BLUE } from "./shared.js";
import { sanitizeForPdf } from "./text.js";
import type { HeaderOptions, PdfLayout } from "./types.js";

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
