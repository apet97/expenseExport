import type { ClockifyApi } from "clockify-sdk-ts-115";
import type { ClockifyClient } from "clockify-sdk-ts-115/create-client";
import type { ApprovalCandidate } from "../../domain/approvals.js";
import type { Selection } from "../../domain/model.js";
import { normalizeApproval, readApprovalId } from "../wire.js";
import { collectBarePages, PAGE_SIZE } from "./pagination.js";
import type { RecordCounter } from "./record-counter.js";
import { addUniqueId } from "./shared.js";

export async function collectApprovals(
  client: ClockifyClient,
  workspaceId: string,
  userId: string,
  selection: Selection,
  timeZone: string,
  signal: AbortSignal,
  recordCounter: RecordCounter,
  allowedTypes: readonly ClockifyApi.ApprovalRequestType[],
): Promise<ApprovalCandidate[]> {
  const candidates: ApprovalCandidate[] = [];
  const ids = new Set<string>();
  const types: ClockifyApi.ApprovalRequestType[] = [...allowedTypes];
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
        recordCounter.increment();
        const id = readApprovalId(raw);
        if (id !== null) addUniqueId(ids, id);
        candidates.push(normalizeApproval(raw));
      },
    );
  }

  return candidates;
}
