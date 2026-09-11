import { withResponse } from "clockify-sdk-ts-115/with-response";
import type { ClockifyClient } from "clockify-sdk-ts-115/create-client";
import { AppError } from "../../domain/errors.js";
import {
  buildApprovalContext,
  type ApprovalCandidate,
} from "../../domain/approvals.js";
import {
  aggregateExpenseMoney,
  roundMoneyMinorUnits,
} from "../../domain/money.js";
import type {
  ExpenseBundle,
  NormalizedExpense,
  ReceiptReference,
  Selection,
  UserDirectory,
} from "../../domain/model.js";
import { resolveInterval } from "../../domain/time.js";
import { normalizeExpense, readExpenseEnvelopeRows } from "../wire.js";
import { collectApprovals } from "./approvals.js";
import { MAX_PAGES, PAGE_SIZE, parseLastPage } from "./pagination.js";
import { createRecordCounter, type RecordCounter } from "./record-counter.js";
import {
  addUniqueId,
  approvalTextForBudget,
  countBundleText,
  selectedUser,
} from "./shared.js";

export async function collectExpenseMetadata(
  client: ClockifyClient,
  workspaceId: string,
  directory: UserDirectory,
  selection: Selection,
  signal: AbortSignal,
  recordCounter?: RecordCounter,
  approvalCandidates?: ApprovalCandidate[],
): Promise<ExpenseBundle> {
  const counter = recordCounter ?? createRecordCounter();
  const user = selectedUser(directory, selection.userId);
  const interval = resolveInterval(selection, user.timeZone, user.weekStart);
  const defaults = directory.workspace.currencies.filter((currency) => currency.isDefault);
  if (defaults.length !== 1 || defaults[0]!.code.trim() === "") {
    throw new AppError("DATA_INVALID");
  }
  const expenseCurrency = defaults[0]!.code;
  const expenses: NormalizedExpense[] = [];
  const expenseIds = new Set<string>();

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
      counter.increment();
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
    ? buildApprovalContext(
        approvalCandidates ??
          (await collectApprovals(
            client,
            workspaceId,
            user.id,
            selection,
            user.timeZone,
            signal,
            counter,
            ["EXPENSE", "TIMESHEET_AND_EXPENSE"] as const,
          )),
        {
          userId: user.id,
          allowedTypes: ["EXPENSE", "TIMESHEET_AND_EXPENSE"] as const,
          startDate: selection.startDate,
          endDate: selection.endDate,
          timeZone: user.timeZone,
        },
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
    ...approvalTextForBudget(approvals),
    ...warnings,
  ]);
  return bundle;
}
