import { Temporal } from "@js-temporal/polyfill";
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
import {
  ClockifyAbortError,
  getErrorCode,
  getRequestIdFromError,
  isClockifyApiError,
  isConnectionError,
} from "clockify-sdk-ts-115/errors";

import { buildClockifyClient } from "../clockify/client.js";
import {
  collectExpenseMetadata,
  collectTimesheetData,
  collectUserDirectory,
  downloadExpenseReceipts,
} from "../clockify/collect.js";
import { AppError, type AppErrorCode } from "../domain/errors.js";
import type { ReceiptResult, Selection } from "../domain/model.js";
import { parseCalendarDate } from "../domain/time.js";
import type { Logger } from "../log.js";
import { renderExpensePdf } from "../pdf/expenses.js";
import { renderTimesheetPdf } from "../pdf/timesheet.js";
import { requireViewer, type Viewer } from "../platform/verify.js";
import { getInstallationStatus } from "../store.js";

export const USERS_API_PATH = "/api/users";
export const TIMESHEET_EXPORT_API_PATH = "/api/export/timesheet";
export const EXPENSE_EXPORT_API_PATH = "/api/export/expenses";

const DATA_TIMEOUT_MS = 90_000;
const RECEIPT_PHASE_TIMEOUT_MS = 240_000;
const OVERALL_TIMEOUT_MS = 300_000;
const MAX_PDF_BYTES = 50 * 1024 * 1024;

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
  readonly collectTimesheetData: typeof collectTimesheetData;
  readonly collectExpenseMetadata: typeof collectExpenseMetadata;
  readonly downloadExpenseReceipts: typeof downloadExpenseReceipts;
  readonly renderTimesheetPdf: typeof renderTimesheetPdf;
  readonly renderExpensePdf: typeof renderExpensePdf;
}

export interface ExportRouteAddon {
  registerHandler(path: string, method: string, handler: RequestHandler): void;
}

export interface ExportRouteContext {
  readonly addon: ExportRouteAddon;
  readonly parser: ClockifySignatureParser;
  readonly db: Database.Database;
  readonly installations: ClockifyInstallationStore;
  readonly logger: Logger;
  readonly dependencies?: Partial<ExportRouteDependencies> | undefined;
}

type ExportKind = "timesheet" | "expenses";
type ViewerHandler = (
  request: AddonRequest,
  viewer: Viewer,
) => AddonResponse | Promise<AddonResponse>;

function resolveDependencies(
  overrides: Partial<ExportRouteDependencies> | undefined,
): ExportRouteDependencies {
  return {
    buildClient: overrides?.buildClient ?? buildClockifyClient,
    collectUserDirectory: overrides?.collectUserDirectory ?? collectUserDirectory,
    collectTimesheetData: overrides?.collectTimesheetData ?? collectTimesheetData,
    collectExpenseMetadata: overrides?.collectExpenseMetadata ?? collectExpenseMetadata,
    downloadExpenseReceipts:
      overrides?.downloadExpenseReceipts ?? downloadExpenseReceipts,
    renderTimesheetPdf: overrides?.renderTimesheetPdf ?? renderTimesheetPdf,
    renderExpensePdf: overrides?.renderExpensePdf ?? renderExpensePdf,
  };
}

function errorResponse(error: AppError): AddonResponse {
  return createClockifyJsonResponse(
    { code: error.code, error: error.message },
    { status: ERROR_STATUS[error.code] },
  );
}

function isRawAbort(error: unknown): boolean {
  return error instanceof DOMException && error.code === DOMException.ABORT_ERR;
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
  if (isRawAbort(error)) {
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

function createDeadlineTimer(
  controller: AbortController,
  reason: Error,
  deadlineAt: number,
): NodeJS.Timeout {
  const timer = setTimeout(
    () => controller.abort(reason),
    Math.max(0, deadlineAt - Date.now()),
  );
  timer.unref?.();
  return timer;
}

function abortIfExpired(
  controller: AbortController,
  reason: Error,
  deadlineAt: number,
): void {
  if (!controller.signal.aborted && Date.now() >= deadlineAt) {
    controller.abort(reason);
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw signal.reason;
}

function throwOwnedDeadline(
  error: unknown,
  reasons: readonly Error[],
): never {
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
  dependencies: ExportRouteDependencies,
): Promise<AddonResponse> {
  assertAdmin(viewer);
  const installation = await loadInstallation(context, viewer);
  assertNoQuery(request);

  const dataDeadlineReason = Object.freeze(new Error("DATA_DEADLINE"));
  const dataController = new AbortController();
  const deadlineAt = Date.now() + DATA_TIMEOUT_MS;
  const timer = createDeadlineTimer(dataController, dataDeadlineReason, deadlineAt);
  try {
    const client = dependencies.buildClient(installation);
    abortIfExpired(dataController, dataDeadlineReason, deadlineAt);
    throwIfAborted(dataController.signal);
    const directory = await dependencies.collectUserDirectory(
      client,
      viewer.workspaceId,
      dataController.signal,
    );
    abortIfExpired(dataController, dataDeadlineReason, deadlineAt);
    throwIfAborted(dataController.signal);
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
    return throwOwnedDeadline(error, [dataDeadlineReason]);
  } finally {
    clearTimeout(timer);
  }
}

async function handleExport(
  kind: ExportKind,
  request: AddonRequest,
  viewer: Viewer,
  context: ExportRouteContext,
  dependencies: ExportRouteDependencies,
  acquireAdmission: (workspaceId: string) => () => void,
): Promise<AddonResponse> {
  assertAdmin(viewer);
  const installation = await loadInstallation(context, viewer);
  assertNoQuery(request);
  const selection = readSelection(request.body);
  const releaseAdmission = acquireAdmission(viewer.workspaceId);

  const admittedAt = Date.now();
  const dataDeadlineAt = admittedAt + DATA_TIMEOUT_MS;
  const receiptPhaseDeadlineAt = admittedAt + RECEIPT_PHASE_TIMEOUT_MS;
  const overallDeadlineAt = admittedAt + OVERALL_TIMEOUT_MS;
  const dataDeadlineReason = Object.freeze(new Error("DATA_DEADLINE"));
  const receiptPhaseDeadlineReason = Object.freeze(
    new Error("RECEIPT_PHASE_DEADLINE"),
  );
  const overallDeadlineReason = Object.freeze(new Error("OVERALL_DEADLINE"));
  const dataController = new AbortController();
  const receiptPhaseController = new AbortController();
  const overallController = new AbortController();
  let dataTimer: NodeJS.Timeout | undefined;
  let receiptTimer: NodeJS.Timeout | undefined;
  let overallTimer: NodeJS.Timeout | undefined;

  try {
    const metadataSignal = AbortSignal.any([
      overallController.signal,
      dataController.signal,
    ]);
    const receiptSignal =
      kind === "expenses"
        ? AbortSignal.any([
            overallController.signal,
            receiptPhaseController.signal,
          ])
        : undefined;
    dataTimer = createDeadlineTimer(
      dataController,
      dataDeadlineReason,
      dataDeadlineAt,
    );
    if (receiptSignal !== undefined) {
      receiptTimer = createDeadlineTimer(
        receiptPhaseController,
        receiptPhaseDeadlineReason,
        receiptPhaseDeadlineAt,
      );
    }
    overallTimer = createDeadlineTimer(
      overallController,
      overallDeadlineReason,
      overallDeadlineAt,
    );
    const client = dependencies.buildClient(installation);
    abortIfExpired(overallController, overallDeadlineReason, overallDeadlineAt);
    abortIfExpired(dataController, dataDeadlineReason, dataDeadlineAt);
    throwIfAborted(metadataSignal);
    const directory = await dependencies.collectUserDirectory(
      client,
      viewer.workspaceId,
      metadataSignal,
    );
    abortIfExpired(overallController, overallDeadlineReason, overallDeadlineAt);
    abortIfExpired(dataController, dataDeadlineReason, dataDeadlineAt);
    throwIfAborted(metadataSignal);
    assertInstallationStillActive(context, viewer);

    if (kind === "expenses" && !directory.capabilities.expenses) {
      throw new AppError("FEATURE_UNAVAILABLE");
    }

    if (kind === "timesheet") {
      const bundle = await dependencies.collectTimesheetData(
        client,
        viewer.workspaceId,
        directory,
        selection,
        metadataSignal,
      );
      abortIfExpired(overallController, overallDeadlineReason, overallDeadlineAt);
      abortIfExpired(dataController, dataDeadlineReason, dataDeadlineAt);
      throwIfAborted(metadataSignal);
      clearTimeout(dataTimer);
      assertInstallationStillActive(context, viewer);
      abortIfExpired(overallController, overallDeadlineReason, overallDeadlineAt);
      throwIfAborted(overallController.signal);
      const bytes = await dependencies.renderTimesheetPdf(bundle, {
        generatedAt: new Date(admittedAt).toISOString(),
        signal: overallController.signal,
        deadlineAt: overallDeadlineAt,
      });
      abortIfExpired(overallController, overallDeadlineReason, overallDeadlineAt);
      throwIfAborted(overallController.signal);
      ensurePdfSize(bytes);
      assertInstallationStillActive(context, viewer);
      return pdfResponse(bytes, kind, selection, bundle.user.name);
    }

    const bundle = await dependencies.collectExpenseMetadata(
      client,
      viewer.workspaceId,
      directory,
      selection,
      metadataSignal,
    );
    abortIfExpired(overallController, overallDeadlineReason, overallDeadlineAt);
    abortIfExpired(dataController, dataDeadlineReason, dataDeadlineAt);
    throwIfAborted(metadataSignal);
    clearTimeout(dataTimer);
    assertInstallationStillActive(context, viewer);

    abortIfExpired(overallController, overallDeadlineReason, overallDeadlineAt);
    abortIfExpired(
      receiptPhaseController,
      receiptPhaseDeadlineReason,
      receiptPhaseDeadlineAt,
    );
    throwIfAborted(overallController.signal);
    if (receiptSignal === undefined) throw new AppError("INTERNAL_ERROR");
    let receipts: readonly ReceiptResult[];
    try {
      receipts = await dependencies.downloadExpenseReceipts(
        client,
        viewer.workspaceId,
        bundle.receiptReferences,
        receiptSignal,
        receiptPhaseDeadlineReason,
      );
    } catch (error) {
      if (error !== receiptPhaseDeadlineReason) throw error;
      receipts = bundle.receiptReferences.map((reference) => ({
        status: "omitted" as const,
        reference,
        reason: "Receipt omitted because the receipt phase timed out.",
      }));
    }
    abortIfExpired(overallController, overallDeadlineReason, overallDeadlineAt);
    throwIfAborted(overallController.signal);
    clearTimeout(receiptTimer);
    assertInstallationStillActive(context, viewer);

    const bytes = await dependencies.renderExpensePdf(bundle, receipts, {
      generatedAt: new Date(admittedAt).toISOString(),
      signal: overallController.signal,
      deadlineAt: overallDeadlineAt,
    });
    abortIfExpired(overallController, overallDeadlineReason, overallDeadlineAt);
    throwIfAborted(overallController.signal);
    ensurePdfSize(bytes);
    assertInstallationStillActive(context, viewer);
    return pdfResponse(bytes, kind, selection, bundle.user.name);
  } catch (error) {
    return throwOwnedDeadline(error, [
      dataDeadlineReason,
      overallDeadlineReason,
    ]);
  } finally {
    if (dataTimer !== undefined) clearTimeout(dataTimer);
    if (receiptTimer !== undefined) clearTimeout(receiptTimer);
    if (overallTimer !== undefined) clearTimeout(overallTimer);
    releaseAdmission();
  }
}

export function registerExportRoutes(context: ExportRouteContext): void {
  const dependencies = resolveDependencies(context.dependencies);
  const activeWorkspaces = new Set<string>();
  let activeExportCount = 0;

  function acquireAdmission(workspaceId: string): () => void {
    if (activeWorkspaces.has(workspaceId) || activeExportCount >= 2) {
      throw new AppError("EXPORT_BUSY");
    }
    activeWorkspaces.add(workspaceId);
    activeExportCount += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      activeWorkspaces.delete(workspaceId);
      activeExportCount -= 1;
    };
  }

  function register(
    path: string,
    method: "GET" | "POST",
    handler: ViewerHandler,
  ): void {
    const authenticated = requireViewer(context.parser, handler);
    context.addon.registerHandler(
      path,
      method,
      withStableErrors(`${method} ${path}`, context.logger, authenticated),
    );
  }

  register(USERS_API_PATH, "GET", (request, viewer) =>
    handleUsers(request, viewer, context, dependencies),
  );
  register(TIMESHEET_EXPORT_API_PATH, "POST", (request, viewer) =>
    handleExport(
      "timesheet",
      request,
      viewer,
      context,
      dependencies,
      acquireAdmission,
    ),
  );
  register(EXPENSE_EXPORT_API_PATH, "POST", (request, viewer) =>
    handleExport(
      "expenses",
      request,
      viewer,
      context,
      dependencies,
      acquireAdmission,
    ),
  );
}
