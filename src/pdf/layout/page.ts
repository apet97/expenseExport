import { AppError } from "../../domain/errors.js";

import { ensureRenderActive } from "./create-layout.js";
import { drawFooter } from "./footer.js";
import { MAX_PAGES, PAGE_MARGIN } from "./shared.js";
import type { PdfLayout } from "./types.js";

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
