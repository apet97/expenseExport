import { AppError } from "../../domain/errors.js";
import type { ApprovalCandidate } from "../../domain/approvals.js";
import type { ReceiptResult, Selection, UserDirectory } from "../../domain/model.js";
import { MAX_PDF_BYTES } from "../../pdf/layout.js";
import type { ClockifyClient } from "clockify-sdk-ts-115/create-client";
import type { Viewer } from "../../platform/verify.js";
import { createRecordCounter, RECEIPT_PHASE_TIMEOUT_REASON } from "../../clockify/collect.js";
import { createDeadline, throwOwnedDeadline } from "./deadlines.js";
import { assertInstallationStillActive, loadInstallation } from "./installation.js";
import type { ExportKind, ExportRouteContext, ExportRun } from "./types.js";
import { assertAdmin, assertNoQuery, readSelection } from "./validation.js";
import {
  DATA_TIMEOUT_MS,
  OVERALL_TIMEOUT_MS,
  RECEIPT_PHASE_TIMEOUT_MS,
} from "./constants.js";
import type { AddonRequest, AddonResponse } from "@apet97/clockify-addon-sdk";

function sanitizeUserFragment(value: string): string {
  let sanitized = "";
  for (const codePoint of value) {
    const scalar = codePoint.codePointAt(0);
    sanitized +=
      codePoint === "/" ||
      codePoint === "\\" ||
      /\p{Cc}/u.test(codePoint) ||
      (scalar !== undefined && scalar >= 0xd800 && scalar <= 0xdfff)
        ? "-"
        : codePoint;
  }
  sanitized = sanitized.replaceAll("..", "-");
  sanitized = sanitized.replace(/^[. ]+|[. ]+$/g, "");
  sanitized = Array.from(sanitized).slice(0, 80).join("");
  sanitized = sanitized.replace(/^[. ]+|[. ]+$/g, "");
  return sanitized === "" ? "user" : sanitized;
}

function encodeRfc5987(value: string): string {
  return encodeURIComponent(value)
    .replace(/[!'()*]/g, (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
    )
    .replace(/%[0-9a-f]{2}/gi, (encoded) => encoded.toUpperCase());
}

function contentDisposition(
  kind: ExportKind,
  selection: Selection,
  userName: string,
): string {
  const ascii = `${kind}-${selection.startDate}-to-${selection.endDate}.pdf`;
  const display = `${kind}-${sanitizeUserFragment(userName)}-${selection.startDate}-to-${selection.endDate}.pdf`;
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeRfc5987(display)}`;
}

function pdfResponse(
  bytes: Uint8Array,
  kind: ExportKind,
  selection: Selection,
  userName: string,
): AddonResponse {
  return {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-length": String(bytes.byteLength),
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "content-disposition": contentDisposition(kind, selection, userName),
    },
    body: bytes,
  };
}

function ensurePdfSize(bytes: unknown): asserts bytes is Uint8Array {
  if (!(bytes instanceof Uint8Array)) throw new AppError("INTERNAL_ERROR");
  if (bytes.byteLength > MAX_PDF_BYTES) throw new AppError("PDF_LIMIT_EXCEEDED");
}

async function handleTimesheetExport(
  context: ExportRouteContext,
  run: ExportRun,
): Promise<AddonResponse> {
  const { dependencies } = context;
  const { viewer, selection, client, directory, overall, data, metadataSignal, recordCounter, approvalCandidates } = run;

  const bundle = await dependencies.collectTimesheetData(
    client,
    viewer.workspaceId,
    directory,
    selection,
    metadataSignal,
    recordCounter,
    approvalCandidates,
  );
  overall.check();
  data.check();
  data.clear();
  assertInstallationStillActive(context, viewer);

  const bytes = await dependencies.renderTimesheetPdf(bundle, run.renderOptions);
  overall.check();
  ensurePdfSize(bytes);
  assertInstallationStillActive(context, viewer);
  return pdfResponse(bytes, "timesheet", selection, bundle.user.name);
}

async function handleExpenseExport(
  context: ExportRouteContext,
  run: ExportRun,
): Promise<AddonResponse> {
  const { dependencies } = context;
  const { viewer, selection, client, directory, overall, data, metadataSignal, recordCounter, approvalCandidates } = run;
  if (!directory.capabilities.expenses) throw new AppError("FEATURE_UNAVAILABLE");

  const bundle = await dependencies.collectExpenseMetadata(
    client,
    viewer.workspaceId,
    directory,
    selection,
    metadataSignal,
    recordCounter,
    approvalCandidates,
  );
  overall.check();
  data.check();
  data.clear();
  assertInstallationStillActive(context, viewer);

  // The receipt phase is a soft cutoff: once it passes, remaining receipts are omitted
  // from the PDF rather than failing the export. Only the overall deadline is terminal here.
  const receiptPhase = createDeadline(
    "RECEIPT_PHASE_DEADLINE",
    run.admittedAt + RECEIPT_PHASE_TIMEOUT_MS,
  );
  let receipts: readonly ReceiptResult[];
  try {
    receiptPhase.start();
    receiptPhase.expire();
    receipts = await dependencies.downloadExpenseReceipts(
      client,
      viewer.workspaceId,
      bundle.receiptReferences,
      AbortSignal.any([overall.signal, receiptPhase.signal]),
      receiptPhase.reason,
    );
  } catch (error) {
    if (error !== receiptPhase.reason) throw error;
    receipts = bundle.receiptReferences.map((reference) => ({
      status: "omitted" as const,
      reference,
      reason: RECEIPT_PHASE_TIMEOUT_REASON,
    }));
  } finally {
    receiptPhase.clear();
  }
  overall.check();
  assertInstallationStillActive(context, viewer);

  const bytes = await dependencies.renderExpensePdf(bundle, receipts, run.renderOptions);
  overall.check();
  ensurePdfSize(bytes);
  assertInstallationStillActive(context, viewer);
  return pdfResponse(bytes, "expenses", selection, bundle.user.name);
}

export async function handleExport(
  kind: ExportKind,
  request: AddonRequest,
  viewer: Viewer,
  context: ExportRouteContext,
  acquireAdmission: (workspaceId: string) => () => void,
): Promise<AddonResponse> {
  assertAdmin(viewer);
  assertNoQuery(request);
  const selection = readSelection(request.body);
  const installation = await loadInstallation(context, viewer);
  const releaseAdmission = acquireAdmission(viewer.workspaceId);

  const admittedAt = Date.now();
  const overall = createDeadline("OVERALL_DEADLINE", admittedAt + OVERALL_TIMEOUT_MS);
  const data = createDeadline("DATA_DEADLINE", admittedAt + DATA_TIMEOUT_MS);
  try {
    data.start();
    overall.start();
    const metadataSignal = AbortSignal.any([overall.signal, data.signal]);
    const client: ClockifyClient = context.dependencies.buildClient(installation);
    const recordCounter = createRecordCounter();
    overall.check();
    data.check();
    const directory: UserDirectory = await context.dependencies.collectUserDirectory(
      client,
      viewer.workspaceId,
      metadataSignal,
      recordCounter,
    );
    overall.check();
    data.check();
    assertInstallationStillActive(context, viewer);

    if (kind === "expenses" && !directory.capabilities.expenses) {
      throw new AppError("FEATURE_UNAVAILABLE");
    }

    let approvalCandidates: ApprovalCandidate[] | undefined;
    if (directory.capabilities.approvals) {
      const selectedUser = directory.users.find((user) => user.id === selection.userId);
      if (selectedUser === undefined) throw new AppError("INVALID_REQUEST");
      const allowedTypes =
        kind === "timesheet"
          ? (["TIMESHEET", "TIMESHEET_AND_EXPENSE"] as const)
          : (["EXPENSE", "TIMESHEET_AND_EXPENSE"] as const);

      approvalCandidates = await context.dependencies.collectApprovals(
        client,
        viewer.workspaceId,
        selection.userId,
        selection,
        selectedUser.timeZone,
        metadataSignal,
        recordCounter,
        allowedTypes,
      );
    }

    const run: ExportRun = {
      viewer,
      selection,
      client,
      directory,
      overall,
      data,
      metadataSignal,
      recordCounter,
      admittedAt,
      renderOptions: {
        generatedAt: new Date(admittedAt).toISOString(),
        signal: overall.signal,
        deadlineAt: overall.deadlineAt,
      },
      ...(approvalCandidates !== undefined ? { approvalCandidates } : {}),
    };
    return kind === "timesheet"
      ? await handleTimesheetExport(context, run)
      : await handleExpenseExport(context, run);
  } catch (error) {
    return throwOwnedDeadline(error, [data.reason, overall.reason]);
  } finally {
    data.clear();
    overall.clear();
    releaseAdmission();
  }
}
