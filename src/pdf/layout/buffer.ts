import { AppError } from "../../domain/errors.js";

import { MAX_PDF_BYTES } from "./constants.js";
import { ensureRenderActive } from "./create-layout.js";
import { drawFooter } from "./footer.js";
import type { PdfLayout } from "./types.js";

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
