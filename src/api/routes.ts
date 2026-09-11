import { Temporal } from "@js-temporal/polyfill";
import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type {
  AddonRequest,
  AddonResponse,
  RequestHandler,
} from "@apet97/clockify-addon-sdk";
import {
  createClockifyJsonResponse,
  isClockifyAdminRole,
  type ClockifyInstallationContext,
  type ClockifyInstallationStore,
  type ClockifySignatureParser,
} from "@apet97/clockify-addon-sdk/clockify";
import { ClockifyApiTimeoutError } from "clockify-sdk-ts-115";
import type { ClockifyClient } from "clockify-sdk-ts-115/create-client";
import {
  ClockifyAbortError,
  getErrorCode,
  getRequestIdFromError,
  isClockifyApiError,
  isConnectionError,
} from "clockify-sdk-ts-115/errors";

import { buildClockifyClient } from "../clockify/client.js";
import {
  RECEIPT_PHASE_TIMEOUT_REASON,
  collectApprovals,
  collectExpenseMetadata,
  collectTimesheetData,
  collectUserDirectory,
  createRecordCounter,
  downloadExpenseReceipts,
  isRawAbortError,
  type RecordCounter,
} from "../clockify/collect.js";
import { AppError, type AppErrorCode } from "../domain/errors.js";
import type { ApprovalCandidate } from "../domain/approvals.js";
import type { ReceiptResult, Selection, UserDirectory } from "../domain/model.js";
import { parseCalendarDate } from "../domain/time.js";
import type { Logger } from "../log.js";
import { renderExpensePdf } from "../pdf/expenses.js";
import { MAX_PDF_BYTES } from "../pdf/layout.js";
import { renderTimesheetPdf } from "../pdf/timesheet.js";
import { requireViewer, type Viewer, type ViewerRequestHandler } from "../platform/verify.js";
import {
  acquireAdmissionLock,
  getInstallationStatus,
  releaseAdmissionLock,
} from "../store.js";

export const USERS_API_PATH = "/api/users";
export const TIMESHEET_EXPORT_API_PATH = "/api/export/timesheet";
export const EXPENSE_EXPORT_API_PATH = "/api/export/expenses";

const DATA_TIMEOUT_MS = 90_000;
const RECEIPT_PHASE_TIMEOUT_MS = 240_000;
const OVERALL_TIMEOUT_MS = 300_000;
const ADMISSION_LOCK_TTL_MS = OVERALL_TIMEOUT_MS + 5_000;

const ERROR_STATUS: Readonly<Record<AppErrorCode, number>> = {
  INVALID_REQUEST: 400,
  UNAUTHORIZED: 401,
  NOT_INSTALLED: 401,
  FORBIDDEN: 403,
  ADDON_INACTIVE: 409,
  FEATURE_UNAVAILABLE: 409,
  DATA_INVALID: 422,
  DATA_LIMIT_EXCEEDED: 422,
  UNSUPPORTED_ENTRY_TYPE: 422,
  PDF_LIMIT_EXCEEDED: 422,
  UPSTREAM_AUTH_FAILED: 502,
  UPSTREAM_FAILED: 502,
  RATE_LIMITED: 503,
  EXPORT_BUSY: 503,
  EXPORT_TIMEOUT: 504,
  INTERNAL_ERROR: 500,
};

export interface ExportRouteDependencies {
  readonly buildClient: typeof buildClockifyClient;
  readonly collectUserDirectory: typeof collectUserDirectory;
  readonly collectApprovals: typeof collectApprovals;
  readonly collectTimesheetData: typeof collectTimesheetData;
  readonly collectExpenseMetadata: typeof collectExpenseMetadata;
  readonly downloadExpenseReceipts: typeof downloadExpenseReceipts;
  readonly renderTimesheetPdf: typeof renderTimesheetPdf;
  readonly renderExpensePdf: typeof renderExpensePdf;
}

export const defaultExportDependencies: ExportRouteDependencies = {
  buildClient: buildClockifyClient,
  collectUserDirectory,
  collectApprovals,
  collectTimesheetData,
  collectExpenseMetadata,
  downloadExpenseReceipts,
  renderTimesheetPdf,
  renderExpensePdf,
};

export interface ExportRouteAddon {
  registerHandler(path: string, method: string, handler: RequestHandler): void;
}

export interface ExportRouteContext {
  readonly addon: ExportRouteAddon;
  readonly parser: ClockifySignatureParser;
  readonly db: Database.Database;
  readonly installations: ClockifyInstallationStore;
  readonly logger: Logger;
  readonly dependencies: ExportRouteDependencies;
}

type ExportKind = "timesheet" | "expenses";

function errorResponse(error: AppError): AddonResponse {
  return createClockifyJsonResponse(
    { code: error.code, error: error.message },
    { status: ERROR_STATUS[error.code] },
  );
}

function classifyError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof ClockifyApiTimeoutError) {
    return new AppError("EXPORT_TIMEOUT", { cause: error });
  }
  if (isConnectionError(error) || error instanceof ClockifyAbortError) {
    return new AppError("UPSTREAM_FAILED", { cause: error });
  }
  if (isClockifyApiError(error)) {
    const upstreamCode = getErrorCode(error);
    if (error.statusCode === 401 || error.statusCode === 403) {
      return new AppError("UPSTREAM_AUTH_FAILED", { cause: error });
    }
    if (error.statusCode === 429) {
      return new AppError("RATE_LIMITED", { cause: error });
    }
    if (
      upstreamCode === "1000" ||
      upstreamCode === "4003" ||
      upstreamCode === "4017"
    ) {
      return new AppError("UPSTREAM_AUTH_FAILED", { cause: error });
    }
    return new AppError("UPSTREAM_FAILED", { cause: error });
  }
  if (isRawAbortError(error)) {
    return new AppError("UPSTREAM_FAILED", { cause: error });
  }
  return new AppError("INTERNAL_ERROR", { cause: error });
}

function withStableErrors(
  route: string,
  logger: Logger,
  handler: RequestHandler,
): RequestHandler {
  return async (request) => {
    try {
      return await handler(request);
    } catch (error) {
      const mapped = classifyError(error);
      const requestId = getRequestIdFromError(error);
      const fields: Record<string, unknown> = {
        route,
        code: mapped.code,
        status: ERROR_STATUS[mapped.code],
      };
      if (requestId !== undefined) fields.requestId = requestId;
      logger.error("API route failed", fields);
      return errorResponse(mapped);
    }
  };
}

function assertAdmin(viewer: Viewer): void {
  if (!isClockifyAdminRole(viewer.workspaceRole)) {
    throw new AppError("FORBIDDEN");
  }
}

function assertNoQuery(request: AddonRequest): void {
  if (request.query !== undefined && request.query.size !== 0) {
    throw new AppError("INVALID_REQUEST");
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function readSelection(body: unknown): Selection {
  if (!isPlainRecord(body)) throw new AppError("INVALID_REQUEST");
  const keys = Reflect.ownKeys(body);
  if (
    keys.length !== 3 ||
    !keys.every(
      (key) =>
        typeof key === "string" &&
        (key === "userId" || key === "startDate" || key === "endDate"),
    )
  ) {
    throw new AppError("INVALID_REQUEST");
  }

  const { userId, startDate, endDate } = body;
  if (
    typeof userId !== "string" ||
    userId.trim() === "" ||
    Array.from(userId).length > 128 ||
    typeof startDate !== "string" ||
    typeof endDate !== "string"
  ) {
    throw new AppError("INVALID_REQUEST");
  }
  const start = parseCalendarDate(startDate);
  const end = parseCalendarDate(endDate);
  if (Temporal.PlainDate.compare(start, end) > 0) {
    throw new AppError("INVALID_REQUEST");
  }
  return { userId, startDate, endDate };
}

async function loadInstallation(
  context: ExportRouteContext,
  viewer: Viewer,
): Promise<ClockifyInstallationContext> {
  const status = getInstallationStatus(context.db, viewer.workspaceId, viewer.addonId);
  if (status === undefined) throw new AppError("NOT_INSTALLED");
  if (status !== "ACTIVE") throw new AppError("ADDON_INACTIVE");
  const installation = await context.installations.load(viewer.workspaceId, viewer.addonId);
  if (installation === null) throw new AppError("NOT_INSTALLED");
  return installation;
}

function assertInstallationStillActive(context: ExportRouteContext, viewer: Viewer): void {
  if (getInstallationStatus(context.db, viewer.workspaceId, viewer.addonId) !== "ACTIVE") {
    throw new AppError("ADDON_INACTIVE");
  }
}

interface Deadline {
  /** Frozen per-request reason; deadline ownership is decided by identity, never by message. */
  readonly reason: Error;
  readonly deadlineAt: number;
  readonly signal: AbortSignal;
  /** Arms the timer. Call as the first statement of the try block whose finally calls clear(). */
  start(): void;
  /** Aborts with the own reason once the wall clock passes the deadline. Never throws. */
  expire(): void;
  /** expire(), then rethrow whatever aborted this deadline. */
  check(): void;
  clear(): void;
}

function createDeadline(name: string, deadlineAt: number): Deadline {
  const reason = Object.freeze(new Error(name));
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const expire = (): void => {
    if (!controller.signal.aborted && Date.now() >= deadlineAt) controller.abort(reason);
  };
  return {
    reason,
    deadlineAt,
    signal: controller.signal,
    start() {
      if (timer !== undefined) return;
      timer = setTimeout(() => controller.abort(reason), Math.max(0, deadlineAt - Date.now()));
      timer.unref?.();
    },
    expire,
    check() {
      expire();
      if (controller.signal.aborted) throw controller.signal.reason;
    },
    clear() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}

function throwOwnedDeadline(error: unknown, reasons: readonly Error[]): never {
  if (reasons.some((reason) => error === reason)) {
    throw new AppError("EXPORT_TIMEOUT", { cause: error });
  }
  throw error;
}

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

async function handleUsers(
  request: AddonRequest,
  viewer: Viewer,
  context: ExportRouteContext,
): Promise<AddonResponse> {
  assertAdmin(viewer);
  assertNoQuery(request);
  const installation = await loadInstallation(context, viewer);

  const data = createDeadline("DATA_DEADLINE", Date.now() + DATA_TIMEOUT_MS);
  try {
    data.start();
    const client = context.dependencies.buildClient(installation);
    data.check();
    const directory = await context.dependencies.collectUserDirectory(
      client,
      viewer.workspaceId,
      data.signal,
    );
    data.check();
    assertInstallationStillActive(context, viewer);
    return createClockifyJsonResponse({
      viewerUserId: viewer.userId,
      users: directory.users.map(({ id, name, timeZone, weekStart }) => ({
        id,
        name,
        timeZone,
        weekStart,
      })),
      capabilities: {
        approvals: directory.capabilities.approvals,
        expenses: directory.capabilities.expenses,
      },
    });
  } catch (error) {
    return throwOwnedDeadline(error, [data.reason]);
  } finally {
    data.clear();
  }
}

/** Everything an export branch needs after the shared admission and directory phase. */
interface ExportRun {
  readonly viewer: Viewer;
  readonly selection: Selection;
  readonly client: ClockifyClient;
  readonly directory: UserDirectory;
  readonly overall: Deadline;
  readonly data: Deadline;
  readonly metadataSignal: AbortSignal;
  readonly recordCounter: RecordCounter;
  readonly approvalCandidates?: ApprovalCandidate[];
  readonly admittedAt: number;
  readonly renderOptions: {
    readonly generatedAt: string;
    readonly signal: AbortSignal;
    readonly deadlineAt: number;
  };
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

async function handleExport(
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
    const client = context.dependencies.buildClient(installation);
    const recordCounter = createRecordCounter();
    overall.check();
    data.check();
    const directory = await context.dependencies.collectUserDirectory(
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

export function registerExportRoutes(context: ExportRouteContext): void {
  const processId = randomUUID();
  let activeExportCount = 0;

  function acquireAdmission(workspaceId: string): () => void {
    if (activeExportCount >= 2) {
      throw new AppError("EXPORT_BUSY");
    }
    const result = acquireAdmissionLock(
      context.db,
      workspaceId,
      processId,
      ADMISSION_LOCK_TTL_MS,
    );
    if (result === "busy") {
      throw new AppError("EXPORT_BUSY");
    }
    activeExportCount += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      activeExportCount -= 1;
      try {
        releaseAdmissionLock(context.db, workspaceId, processId);
      } catch (error) {
        context.logger.error("releaseAdmissionLock failed", { workspaceId, error });
      }
    };
  }

  function register(
    path: string,
    method: "GET" | "POST",
    handler: ViewerRequestHandler,
  ): void {
    const authenticated = requireViewer(context.parser, handler);
    context.addon.registerHandler(
      path,
      method,
      withStableErrors(`${method} ${path}`, context.logger, authenticated),
    );
  }

  register(USERS_API_PATH, "GET", (request, viewer) =>
    handleUsers(request, viewer, context),
  );
  register(TIMESHEET_EXPORT_API_PATH, "POST", (request, viewer) =>
    handleExport("timesheet", request, viewer, context, acquireAdmission),
  );
  register(EXPENSE_EXPORT_API_PATH, "POST", (request, viewer) =>
    handleExport("expenses", request, viewer, context, acquireAdmission),
  );
}
