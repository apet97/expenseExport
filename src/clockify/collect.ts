import type { ClockifyApi } from "clockify-sdk-ts-115";
import type { ClockifyClient } from "clockify-sdk-ts-115/create-client";
import {
  withResponse,
  type ResponseAwarePromise,
} from "clockify-sdk-ts-115/with-response";
import { AppError } from "../domain/errors.js";
import {
  buildApprovalContext,
  type ApprovalCandidate,
} from "../domain/approvals.js";
import {
  aggregateExpenseMoney,
  aggregateRateMoney,
  roundMoneyMinorUnits,
} from "../domain/money.js";
import type {
  ApprovalContext,
  ExpenseBundle,
  NormalizedExpense,
  NormalizedTimeEntry,
  ReceiptReference,
  ReceiptResult,
  Selection,
  TimesheetBundle,
  UserDirectory,
} from "../domain/model.js";
import { resolveInterval } from "../domain/time.js";
import { readPngOrJpegDimensions } from "../pdf/image-dimensions.js";
import {
  normalizeApproval,
  normalizeExpense,
  normalizeTimeEntry,
  normalizeUser,
  normalizeWorkspace,
  readApprovalId,
  readExpenseEnvelopeRows,
} from "./wire.js";

const PAGE_SIZE = 200;
const MAX_PAGES = 100;
const MAX_RECORDS = 20_000;
const MAX_TEXT_CODE_POINTS = 2_000_000;
const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_RECEIPT_BYTES = 20 * 1024 * 1024;
const RECEIPT_CONCURRENCY = 4;
const RECEIPT_ITEM_TIMEOUT_MS = 15_000;

type ApprovalKind = "timesheet" | "expense";
type LastPage = true | false;

function parseLastPage(headers: Headers): LastPage {
  const raw = headers.get("Last-Page");
  if (raw === null) {
    throw new AppError("UPSTREAM_FAILED");
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  throw new AppError("UPSTREAM_FAILED");
}

async function collectBarePages<T>(
  fetchPage: (page: number) => ResponseAwarePromise<T[]>,
  accept: (item: T) => void,
): Promise<void> {
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { data, headers } = await withResponse(fetchPage(page));
    if (!Array.isArray(data)) throw new AppError("UPSTREAM_FAILED");
    const lastPage = parseLastPage(headers);
    for (const item of data) accept(item);
    if (lastPage) return;
    if (data.length === 0) throw new AppError("UPSTREAM_FAILED");
    if (page === MAX_PAGES) throw new AppError("DATA_LIMIT_EXCEEDED");
  }
}

function incrementRecordCount(current: number): number {
  const next = current + 1;
  if (next > MAX_RECORDS) throw new AppError("DATA_LIMIT_EXCEEDED");
  return next;
}

function addUniqueId(ids: Set<string>, id: string): void {
  if (ids.has(id)) throw new AppError("UPSTREAM_FAILED");
  ids.add(id);
}

function selectedUser(directory: UserDirectory, userId: string) {
  const matches = directory.users.filter((user) => user.id === userId);
  if (matches.length !== 1) throw new AppError("INVALID_REQUEST");
  return matches[0]!;
}

function codePointCount(value: string): number {
  return Array.from(value).length;
}

function countBundleText(values: readonly string[]): void {
  let total = 0;
  for (const value of values) {
    total += codePointCount(value);
    if (total > MAX_TEXT_CODE_POINTS) throw new AppError("DATA_LIMIT_EXCEEDED");
  }
}

function approvalText(context: ApprovalContext): string[] {
  return [...context.exactApprovalHistory, ...context.overlappingApprovals].flatMap((item) => [
    item.updatedByUserName,
    item.note,
  ]);
}

async function collectApprovals(
  client: ClockifyClient,
  workspaceId: string,
  userId: string,
  kind: ApprovalKind,
  selection: Selection,
  timeZone: string,
  signal: AbortSignal,
): Promise<ApprovalContext> {
  const candidates: ApprovalCandidate[] = [];
  const ids = new Set<string>();
  let count = 0;
  const types: ClockifyApi.ApprovalRequestType[] =
    kind === "timesheet"
      ? ["TIMESHEET", "TIMESHEET_AND_EXPENSE"]
      : ["EXPENSE", "TIMESHEET_AND_EXPENSE"];
  const statuses: readonly ClockifyApi.ApprovalRequestFilterState[] = [
    "PENDING",
    "APPROVED",
    "WITHDRAWN_APPROVAL",
  ];

  for (const status of statuses) {
    await collectBarePages(
      (page) =>
        client.approvals.list(
          {
            workspaceId,
            status,
            types,
            "sort-column": "UPDATED_AT",
            "sort-order": "DESCENDING",
            page,
            "page-size": PAGE_SIZE,
          },
          { abortSignal: signal },
        ),
      (raw) => {
        count = incrementRecordCount(count);
        const id = readApprovalId(raw);
        if (id !== null) addUniqueId(ids, id);
        candidates.push(normalizeApproval(raw));
      },
    );
  }

  return buildApprovalContext(candidates, {
    userId,
    allowedTypes: types,
    startDate: selection.startDate,
    endDate: selection.endDate,
    timeZone,
  });
}

export async function collectUserDirectory(
  client: ClockifyClient,
  workspaceId: string,
  signal: AbortSignal,
): Promise<UserDirectory> {
  const users: UserDirectory["users"][number][] = [];
  const userIds = new Set<string>();
  const warnings: string[] = [];
  let count = 0;

  await collectBarePages(
    (page) =>
      client.users.list(
        {
          workspaceId,
          status: "ALL",
          "include-roles": false,
          page,
          "page-size": PAGE_SIZE,
        },
        { abortSignal: signal },
      ),
    (raw) => {
      count = incrementRecordCount(count);
      const result = normalizeUser(raw);
      addUniqueId(userIds, result.user.id);
      users.push(result.user);
      if (result.warning !== undefined) warnings.push(result.warning);
    },
  );

  const rawWorkspace = await client.workspaces.get(
    { workspaceId },
    { abortSignal: signal },
  );
  const workspace = normalizeWorkspace(rawWorkspace, workspaceId);
  const directory: UserDirectory = {
    workspace: workspace.workspace,
    users,
    capabilities: workspace.capabilities,
    warnings,
  };
  countBundleText([
    directory.workspace.name,
    ...directory.users.map((user) => user.name),
    ...directory.warnings,
  ]);
  return directory;
}

export async function collectTimesheetData(
  client: ClockifyClient,
  workspaceId: string,
  directory: UserDirectory,
  selection: Selection,
  signal: AbortSignal,
): Promise<TimesheetBundle> {
  const user = selectedUser(directory, selection.userId);
  const interval = resolveInterval(selection, user.timeZone, user.weekStart);
  const entries: NormalizedTimeEntry[] = [];
  const entryIds = new Set<string>();
  let count = 0;
  let excludedRunningCount = 0;

  await collectBarePages(
    (page) =>
      client.timeEntries.listForUser(
        {
          workspaceId,
          userId: user.id,
          start: interval.startInstant,
          end: interval.endExclusiveInstant,
          hydrated: true,
          page,
          "page-size": PAGE_SIZE,
        },
        { abortSignal: signal },
      ),
    (raw) => {
      count = incrementRecordCount(count);
      const result = normalizeTimeEntry(raw, { userId: user.id, workspaceId }, user.timeZone);
      addUniqueId(entryIds, result.kind === "running" ? result.id : result.entry.id);
      if (result.kind === "running") {
        excludedRunningCount += 1;
        return;
      }
      if (
        result.entry.startEpochMilliseconds >= interval.startEpochMilliseconds &&
        result.entry.startEpochMilliseconds < interval.endExclusiveEpochMilliseconds
      ) {
        entries.push(result.entry);
      }
    },
  );
  entries.sort(
    (left, right) =>
      left.startEpochMilliseconds - right.startEpochMilliseconds || left.id.localeCompare(right.id),
  );

  const approvals = directory.capabilities.approvals
    ? await collectApprovals(
        client,
        workspaceId,
        user.id,
        "timesheet",
        selection,
        user.timeZone,
        signal,
      )
    : {
        approvalsAvailable: false,
        invalidApprovalCount: 0,
        exactApprovalHistory: [],
        overlappingApprovals: [],
        warnings: [],
      };
  const warnings = [...directory.warnings, ...approvals.warnings];
  const bundle: TimesheetBundle = {
    workspace: directory.workspace,
    user,
    selection,
    interval,
    capabilities: directory.capabilities,
    approvalContext: approvals,
    entries,
    excludedRunningCount,
    totals: aggregateRateMoney(entries, approvals.exactApprovalHistory[0]),
    warnings,
  };
  countBundleText([
    bundle.workspace.name,
    bundle.user.name,
    ...entries.flatMap((entry) => [
      entry.description,
      entry.project?.name ?? "No project",
      entry.task?.name ?? "",
    ]),
    ...approvalText(approvals),
    ...warnings,
  ]);
  return bundle;
}

export async function collectExpenseMetadata(
  client: ClockifyClient,
  workspaceId: string,
  directory: UserDirectory,
  selection: Selection,
  signal: AbortSignal,
): Promise<ExpenseBundle> {
  const user = selectedUser(directory, selection.userId);
  const interval = resolveInterval(selection, user.timeZone, user.weekStart);
  const defaults = directory.workspace.currencies.filter((currency) => currency.isDefault);
  if (defaults.length !== 1 || defaults[0]!.code.trim() === "") {
    throw new AppError("DATA_INVALID");
  }
  const expenseCurrency = defaults[0]!.code;
  const expenses: NormalizedExpense[] = [];
  const expenseIds = new Set<string>();
  let count = 0;

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { data, headers } = await withResponse(
      client.expenses.list(
        { workspaceId, "user-id": user.id, page, "page-size": PAGE_SIZE },
        { abortSignal: signal },
      ),
    );
    const rows = readExpenseEnvelopeRows(data);
    const lastPage = parseLastPage(headers);
    for (const raw of rows) {
      count = incrementRecordCount(count);
      const expense = normalizeExpense(raw, { userId: user.id, workspaceId }, user.timeZone);
      addUniqueId(expenseIds, expense.id);
      if (
        expense.dateEpochMilliseconds >= interval.startEpochMilliseconds &&
        expense.dateEpochMilliseconds < interval.endExclusiveEpochMilliseconds
      ) {
        expenses.push(expense);
      }
    }
    if (lastPage) break;
    if (rows.length === 0) throw new AppError("UPSTREAM_FAILED");
    if (page === MAX_PAGES) throw new AppError("DATA_LIMIT_EXCEEDED");
  }
  expenses.sort((left, right) => right.localDate.localeCompare(left.localDate) || left.id.localeCompare(right.id));

  const approvals = directory.capabilities.approvals
    ? await collectApprovals(
        client,
        workspaceId,
        user.id,
        "expense",
        selection,
        user.timeZone,
        signal,
      )
    : {
        approvalsAvailable: false,
        invalidApprovalCount: 0,
        exactApprovalHistory: [],
        overlappingApprovals: [],
        warnings: [],
      };
  const money = aggregateExpenseMoney(expenses, expenseCurrency);
  const receiptReferences: ReceiptReference[] = expenses.flatMap((expense, inputIndex) =>
    expense.receiptId === null
      ? []
      : [
          {
            expenseId: expense.id,
            fileId: expense.receiptId,
            date: expense.localDate,
            projectName: expense.projectName,
            categoryName: expense.categoryName,
            amount: {
              currency: expenseCurrency,
              minorUnits: roundMoneyMinorUnits(expense.total),
            },
            stableIndex: inputIndex,
          },
        ],
  );
  const warnings = [...directory.warnings, ...approvals.warnings];
  const bundle: ExpenseBundle = {
    workspace: directory.workspace,
    user,
    selection,
    interval,
    capabilities: directory.capabilities,
    approvalContext: approvals,
    expenses,
    defaultExpenseCurrency: expenseCurrency,
    dayTotals: money.dayTotals,
    grandTotal: money.grandTotal,
    receiptReferences,
    warnings,
  };
  countBundleText([
    bundle.workspace.name,
    bundle.user.name,
    ...expenses.flatMap((expense) => [
      expense.projectName,
      expense.categoryName,
      expense.notes,
      expense.fileName,
    ]),
    ...approvalText(approvals),
    ...warnings,
  ]);
  return bundle;
}

interface ReceiptAttempt {
  readonly kind: "bytes" | "omitted";
  readonly reference: ReceiptReference;
  readonly bytes?: Uint8Array;
  readonly reason?: string;
}

function omitted(reference: ReceiptReference, reason: string): ReceiptAttempt {
  return { kind: "omitted", reference, reason };
}

function isRawAbortError(error: unknown): boolean {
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
        return omitted(reference, "Receipt omitted because the receipt phase timed out.");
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
    return {
      status: "omitted",
      reference: attempt.reference,
      reason: attempt.reason ?? "Receipt omitted.",
    };
  }
  const bytes = attempt.bytes;
  if (bytes === undefined) throw new AppError("INTERNAL_ERROR");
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
      for (const reference of receiptRefs.slice(offset)) {
        results.push({
          status: "omitted",
          reference,
          reason: "Receipt omitted because the receipt phase timed out.",
        });
      }
      break;
    }
    if (totalLimitReached) {
      for (const reference of batch) {
        results.push({
          status: "omitted",
          reference,
          reason: "Receipt omitted because the 20 MiB receipt limit was reached.",
        });
      }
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
      if (totalLimitReached) {
        results.push({
          status: "omitted",
          reference: attempt.reference,
          reason: "Receipt omitted because the 20 MiB receipt limit was reached.",
        });
        continue;
      }
      if (attempt.kind === "bytes" && attempt.bytes !== undefined) {
        if (acceptedBytes + attempt.bytes.byteLength > MAX_TOTAL_RECEIPT_BYTES) {
          totalLimitReached = true;
          results.push({
            status: "omitted",
            reference: attempt.reference,
            reason: "Receipt omitted because the 20 MiB receipt limit was reached.",
          });
          continue;
        }
        acceptedBytes += attempt.bytes.byteLength;
      }
      results.push(toReceiptResult(attempt));
    }
  }

  return results;
}
