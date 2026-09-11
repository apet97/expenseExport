import { Temporal } from "@js-temporal/polyfill";

import { AppError } from "../../domain/errors.js";
import {
  dataInvalid,
  isApprovalState,
  isApprovalType,
  isRecord,
  optionalFiniteNumber,
  parseInstant,
} from "./shared.js";
import type {
  ApprovalDurationField,
  ApprovalNormalization,
} from "./types.js";

function readApprovalTextField(value: unknown): string | null {
  if (value === undefined || value === null) {
    return "";
  }
  return typeof value === "string" ? value : null;
}

function approvalDuration(
  source: Record<string, unknown>,
  field: ApprovalDurationField,
): string | null {
  const value = source[field];
  if (typeof value !== "string") {
    return null;
  }
  return value;
}

export function readApprovalId(raw: unknown): string | null {
  if (!isRecord(raw) || !isRecord(raw.approvalRequest)) {
    return null;
  }
  const id = raw.approvalRequest.id;
  return typeof id === "string" && id.trim().length > 0 ? id : null;
}

export function normalizeApproval(raw: unknown): ApprovalNormalization {
  if (!isRecord(raw) || !isRecord(raw.approvalRequest)) {
    return { kind: "invalid" };
  }
  const source = raw;
  const approval = raw.approvalRequest;
  const id = readApprovalId(raw);
  if (
    id === null ||
    !isRecord(approval.owner) ||
    typeof approval.owner.userId !== "string" ||
    approval.owner.userId.trim().length === 0 ||
    !isApprovalType(approval.type) ||
    !isRecord(approval.dateRange) ||
    !isRecord(approval.status) ||
    !isApprovalState(approval.status.state)
  ) {
    return { kind: "invalid" };
  }

  let rangeStart: Temporal.Instant;
  let rangeEnd: Temporal.Instant;
  try {
    rangeStart = parseInstant(approval.dateRange.start);
    rangeEnd = parseInstant(approval.dateRange.end);
  } catch (error) {
    if (error instanceof AppError && error.code === "DATA_INVALID") {
      return { kind: "invalid" };
    }
    throw error;
  }
  if (Temporal.Instant.compare(rangeEnd, rangeStart) < 0) {
    return { kind: "invalid" };
  }

  const actor = readApprovalTextField(approval.status.updatedByUserName);
  const note = readApprovalTextField(approval.status.note);
  if (actor === null || note === null) {
    return { kind: "invalid" };
  }

  let updatedAt: string | null = null;
  let updatedAtInvalid = false;
  if (approval.status.updatedAt === undefined || approval.status.updatedAt === null) {
    updatedAtInvalid = true;
  } else {
    try {
      updatedAt = parseInstant(approval.status.updatedAt).toString();
    } catch (error) {
      if (error instanceof AppError && error.code === "DATA_INVALID") {
        updatedAtInvalid = true;
      } else {
        throw error;
      }
    }
  }

  const trackedTime = approvalDuration(source, "trackedTime");
  const approvedTime = approvalDuration(source, "approvedTime");
  const billableTime = approvalDuration(source, "billableTime");
  const breakTime = approvalDuration(source, "breakTime");

  return {
    kind: "valid",
    approval: {
      id,
      ownerUserId: approval.owner.userId,
      type: approval.type,
      rangeStart: rangeStart.toString(),
      rangeEnd: rangeEnd.toString(),
      state: approval.status.state,
      updatedAt,
      updatedAtInvalid,
      actor,
      note,
      trackedTime,
      approvedTime,
      billableTime,
      breakTime,
      billableAmount: optionalFiniteNumber(source.billableAmount),
      costAmount: optionalFiniteNumber(source.costAmount),
      expenseTotal: optionalFiniteNumber(source.expenseTotal),
    },
  };
}
