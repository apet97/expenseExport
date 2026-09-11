import { BOLD_FONT, DARK, GREY, REGULAR_FONT } from "./constants.js";
import { ensureRenderActive } from "./create-layout.js";
import { ensureSpace } from "./page.js";
import { LIGHT_BAND } from "./shared.js";
import { sanitizeForPdf } from "./text.js";
import type { PdfLayout, TotalsItem } from "./types.js";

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
