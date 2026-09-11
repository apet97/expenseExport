import type { ClockifyClient } from "clockify-sdk-ts-115/create-client";
import type { ReceiptReference, ReceiptResult } from "../../domain/model.js";
import { readPngOrJpegDimensions } from "../../pdf/image-dimensions.js";

const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_RECEIPT_BYTES = 20 * 1024 * 1024;
const RECEIPT_CONCURRENCY = 4;
const RECEIPT_ITEM_TIMEOUT_MS = 15_000;
const RECEIPT_TOTAL_LIMIT_REASON =
  "Receipt omitted because the 20 MiB receipt limit was reached.";

export const RECEIPT_PHASE_TIMEOUT_REASON =
  "Receipt omitted because the receipt phase timed out.";

type ReceiptAttempt =
  | { readonly kind: "bytes"; readonly reference: ReceiptReference; readonly bytes: Uint8Array }
  | { readonly kind: "omitted"; readonly reference: ReceiptReference; readonly reason: string };

function omitted(reference: ReceiptReference, reason: string): ReceiptAttempt {
  return { kind: "omitted", reference, reason };
}

function omitAll(references: readonly ReceiptReference[], reason: string): ReceiptResult[] {
  return references.map((reference) => ({ status: "omitted", reference, reason }));
}

/** True for a native AbortError anywhere in the cause chain, which the SDK may wrap. */
export function isRawAbortError(error: unknown): boolean {
  const seen = new Set<object>();
  let current: unknown = error;
  for (let depth = 0; depth < 4; depth += 1) {
    if (typeof current !== "object" || current === null || seen.has(current)) return false;
    seen.add(current);
    if ("name" in current && current.name === "AbortError") return true;
    if (!("cause" in current)) return false;
    current = current.cause;
  }
  return false;
}

async function downloadOneReceipt(
  client: ClockifyClient,
  workspaceId: string,
  reference: ReceiptReference,
  phaseSignal: AbortSignal,
  receiptPhaseDeadlineReason: Error,
): Promise<ReceiptAttempt> {
  const receiptItemDeadlineReason = Object.freeze(new Error("RECEIPT_ITEM_DEADLINE"));
  const itemController = new AbortController();
  const combinedSignal = AbortSignal.any([phaseSignal, itemController.signal]);
  const timer = setTimeout(
    () => itemController.abort(receiptItemDeadlineReason),
    RECEIPT_ITEM_TIMEOUT_MS,
  );
  timer.unref?.();
  try {
    const response = await client.expenses.downloadReceipt(
      {
        workspaceId,
        expenseId: reference.expenseId,
        fileId: reference.fileId,
      },
      { abortSignal: combinedSignal },
    );
    const bytes =
      response.bytes === undefined
        ? new Uint8Array(await response.arrayBuffer())
        : await response.bytes();
    if (bytes.byteLength > MAX_RECEIPT_BYTES) {
      return omitted(reference, "Receipt omitted because it exceeds 10 MiB.");
    }
    try {
      readPngOrJpegDimensions(bytes);
    } catch {
      return omitted(reference, "Receipt omitted because it is not a supported PNG or JPEG.");
    }
    return { kind: "bytes", reference, bytes };
  } catch (error) {
    if (combinedSignal.aborted && error === combinedSignal.reason) {
      if (combinedSignal.reason === receiptItemDeadlineReason) {
        return omitted(reference, "Receipt omitted because its download timed out.");
      }
      if (combinedSignal.reason === receiptPhaseDeadlineReason) {
        return omitted(reference, RECEIPT_PHASE_TIMEOUT_REASON);
      }
      throw error;
    }
    if (phaseSignal.aborted) throw error;
    if (isRawAbortError(error)) throw error;
    return omitted(reference, "Receipt omitted because it could not be downloaded.");
  } finally {
    clearTimeout(timer);
  }
}

function toReceiptResult(attempt: ReceiptAttempt): ReceiptResult {
  if (attempt.kind === "omitted") {
    return { status: "omitted", reference: attempt.reference, reason: attempt.reason };
  }
  const { bytes } = attempt;
  const dimensions = readPngOrJpegDimensions(bytes);
  return {
    status: "accepted",
    reference: attempt.reference,
    bytes,
    mediaType:
      bytes[0] === 0x89 && bytes[1] === 0x50 ? "image/png" : "image/jpeg",
    width: dimensions.width,
    height: dimensions.height,
  };
}

export async function downloadExpenseReceipts(
  client: ClockifyClient,
  workspaceId: string,
  receiptRefs: readonly ReceiptReference[],
  signal: AbortSignal,
  receiptPhaseDeadlineReason: Error,
): Promise<ReceiptResult[]> {
  const results: ReceiptResult[] = [];
  let acceptedBytes = 0;
  let totalLimitReached = false;

  for (let offset = 0; offset < receiptRefs.length; offset += RECEIPT_CONCURRENCY) {
    const batch = receiptRefs.slice(offset, offset + RECEIPT_CONCURRENCY);
    if (signal.aborted) {
      if (signal.reason !== receiptPhaseDeadlineReason) throw signal.reason;
      results.push(...omitAll(receiptRefs.slice(offset), RECEIPT_PHASE_TIMEOUT_REASON));
      break;
    }
    if (totalLimitReached) {
      results.push(...omitAll(batch, RECEIPT_TOTAL_LIMIT_REASON));
      continue;
    }

    const attempts = await Promise.all(
      batch.map((reference) =>
        downloadOneReceipt(
          client,
          workspaceId,
          reference,
          signal,
          receiptPhaseDeadlineReason,
        ),
      ),
    );
    for (const attempt of attempts) {
      if (attempt.kind === "bytes" && !totalLimitReached) {
        totalLimitReached = acceptedBytes + attempt.bytes.byteLength > MAX_TOTAL_RECEIPT_BYTES;
        if (!totalLimitReached) acceptedBytes += attempt.bytes.byteLength;
      }
      results.push(
        totalLimitReached
          ? { status: "omitted", reference: attempt.reference, reason: RECEIPT_TOTAL_LIMIT_REASON }
          : toReceiptResult(attempt),
      );
    }
  }

  return results;
}
