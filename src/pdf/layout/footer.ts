import { AppError } from "../../domain/errors.js";

import { GREY, LIGHT_GRID, REGULAR_FONT } from "./constants.js";
import { ensureRenderActive } from "./create-layout.js";
import { PAGE_MARGIN } from "./shared.js";
import { sanitizeForPdf } from "./text.js";
import type { PdfLayout } from "./types.js";

export function drawFooter(layout: PdfLayout): void {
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
