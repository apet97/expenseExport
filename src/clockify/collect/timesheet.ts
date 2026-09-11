import type { ClockifyClient } from "clockify-sdk-ts-115/create-client";
import {
  buildApprovalContext,
  type ApprovalCandidate,
} from "../../domain/approvals.js";
import { aggregateRateMoney } from "../../domain/money.js";
import type {
  NormalizedTimeEntry,
  Selection,
  TimesheetBundle,
  UserDirectory,
} from "../../domain/model.js";
import { resolveInterval } from "../../domain/time.js";
import { normalizeTimeEntry } from "../wire.js";
import { collectApprovals } from "./approvals.js";
import { collectBarePages, PAGE_SIZE } from "./pagination.js";
import { createRecordCounter, type RecordCounter } from "./record-counter.js";
import {
  addUniqueId,
  approvalTextForBudget,
  countBundleText,
  selectedUser,
} from "./shared.js";

export async function collectTimesheetData(
  client: ClockifyClient,
  workspaceId: string,
  directory: UserDirectory,
  selection: Selection,
  signal: AbortSignal,
  recordCounter?: RecordCounter,
  approvalCandidates?: ApprovalCandidate[],
): Promise<TimesheetBundle> {
  const counter = recordCounter ?? createRecordCounter();
  const user = selectedUser(directory, selection.userId);
  const interval = resolveInterval(selection, user.timeZone, user.weekStart);
  const entries: NormalizedTimeEntry[] = [];
  const entryIds = new Set<string>();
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
      counter.increment();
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
            ["TIMESHEET", "TIMESHEET_AND_EXPENSE"] as const,
          )),
        {
          userId: user.id,
          allowedTypes: ["TIMESHEET", "TIMESHEET_AND_EXPENSE"] as const,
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
    totals: aggregateRateMoney(entries),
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
    ...approvalTextForBudget(approvals),
    ...warnings,
  ]);
  return bundle;
}
