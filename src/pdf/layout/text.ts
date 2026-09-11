import { ensureRenderActive } from "./create-layout.js";
import { boldGlyphs, regularGlyphs } from "./shared.js";
import type { PdfFont, PdfLayout } from "./types.js";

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
