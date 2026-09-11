export {
  BOLD_FONT,
  DARK,
  GREY,
  LIGHT_GRID,
  MAX_PDF_BYTES,
  REGULAR_FONT,
} from "./layout/constants.js";

export { createLayout, ensureRenderActive } from "./layout/create-layout.js";
export { addPage, ensureSpace } from "./layout/page.js";
export { sanitizeForPdf } from "./layout/text.js";
export { drawHeader } from "./layout/header.js";
export { drawTotalsBand } from "./layout/totals.js";
export { drawZebraRow } from "./layout/row.js";
export { bufferPdf } from "./layout/buffer.js";

export type {
  CreateLayoutOptions,
  HeaderOptions,
  PdfFont,
  PdfLayout,
  TotalsItem,
  ZebraRowOptions,
} from "./layout/types.js";
