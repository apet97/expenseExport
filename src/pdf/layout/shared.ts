import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { AppError } from "../../domain/errors.js";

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

export const PAGE_MARGIN = 40;
export const PRIMARY_BLUE = "#03A9F4";
export const LIGHT_BAND = "#f2f5f7";

export const MAX_PAGES = 2_000;
export const FOOTER_HEIGHT = 34;
export const REGULAR_FONT_PATH = fileURLToPath(
  new URL("../../../assets/fonts/DejaVuSans.ttf", import.meta.url),
);
export const BOLD_FONT_PATH = fileURLToPath(
  new URL("../../../assets/fonts/DejaVuSans-Bold.ttf", import.meta.url),
);

export const regularGlyphs = openFont(REGULAR_FONT_PATH);
export const boldGlyphs = openFont(BOLD_FONT_PATH);
