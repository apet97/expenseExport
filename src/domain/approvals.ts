import type { ApprovalNormalization, WireApproval } from "../clockify/wire.js";
import type {
  ApprovalContext,
  ApprovalDurationScalars,
  ApprovalItem,
  ApprovalRequestType,
} from "./model.js";
import { dateKeyForInstant } from "./time.js";

const DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

export type ApprovalCandidate = ApprovalNormalization;

export interface ApprovalContextOptions {
  readonly userId: string;
  readonly allowedTypes: readonly ApprovalRequestType[];
  readonly startDate: string;
  readonly endDate: string;
  readonly timeZone: string;
}

export function parseApprovalDuration(value: string | null): number | null {
  if (value === null) return null;
  const match = DURATION.exec(value);
  if (match === null || match.slice(1).every((part) => part === undefined)) return null;
  const values = match.slice(1).map((part) => (part === undefined ? 0 : Number(part)));
  if (values.some((part) => !Number.isSafeInteger(part))) return null;
  const [days = 0, hours = 0, minutes = 0, seconds = 0] = values;
  const total = days * 86_400 + hours * 3_600 + minutes * 60 + seconds;
  return Number.isSafeInteger(total) ? total : null;
}

function durations(source: WireApproval, warnings: string[]): ApprovalDurationScalars {
  const trackedSeconds = parseApprovalDuration(source.trackedTime);
  const approvedSeconds = parseApprovalDuration(source.approvedTime);
  const billableSeconds = parseApprovalDuration(source.billableTime);
  const breakSeconds = parseApprovalDuration(source.breakTime);
  const invalid = [
    ["trackedTime", trackedSeconds],
    ["approvedTime", approvedSeconds],
    ["billableTime", billableSeconds],
    ["breakTime", breakSeconds],
  ] as const;
  for (const [field, parsed] of invalid) {
    if (parsed === null) warnings.push(`Approval ${field} is unavailable or invalid.`);
  }
  return { trackedSeconds, approvedSeconds, billableSeconds, breakSeconds };
}

function toItem(source: WireApproval, options: ApprovalContextOptions, warnings: string[]): ApprovalItem {
  const startDate = dateKeyForInstant(source.rangeStart, options.timeZone);
  const endDate = dateKeyForInstant(source.rangeEnd, options.timeZone);
  let updatedAtEpochMilliseconds: number | null = null;
  if (source.updatedAt !== null) {
    const value = Date.parse(source.updatedAt);
    if (Number.isFinite(value)) updatedAtEpochMilliseconds = value;
  }
  if (source.updatedAtInvalid || updatedAtEpochMilliseconds === null) {
    warnings.push("An approval update time is unavailable or invalid.");
  }
  return {
    id: source.id,
    ownerUserId: source.ownerUserId,
    type: source.type,
    startDate,
    endDate,
    state: source.state,
    updatedAt: source.updatedAt,
    updatedAtEpochMilliseconds,
    updatedByUserName: source.actor,
    note: source.note,
    durations: durations(source, warnings),
    comparisonMoney: {
      billableAmount: source.billableAmount,
      costAmount: source.costAmount,
      expenseTotal: source.expenseTotal,
    },
  };
}

function compareApproval(left: ApprovalItem, right: ApprovalItem): number {
  if (left.updatedAtEpochMilliseconds === null && right.updatedAtEpochMilliseconds !== null) return 1;
  if (left.updatedAtEpochMilliseconds !== null && right.updatedAtEpochMilliseconds === null) return -1;
  if (
    left.updatedAtEpochMilliseconds !== null &&
    right.updatedAtEpochMilliseconds !== null &&
    left.updatedAtEpochMilliseconds !== right.updatedAtEpochMilliseconds
  ) {
    return right.updatedAtEpochMilliseconds - left.updatedAtEpochMilliseconds;
  }
  return left.id.localeCompare(right.id);
}

function overlaps(item: ApprovalItem, options: ApprovalContextOptions): boolean {
  return item.startDate <= options.endDate && item.endDate >= options.startDate;
}

export function buildApprovalContext(
  candidates: readonly ApprovalCandidate[],
  options: ApprovalContextOptions,
): ApprovalContext {
  const exactApprovalHistory: ApprovalItem[] = [];
  const overlappingApprovals: ApprovalItem[] = [];
  const warnings: string[] = [];
  let invalidApprovalCount = 0;

  for (const candidate of candidates) {
    if (candidate.kind === "invalid") {
      invalidApprovalCount += 1;
      continue;
    }
    const source = candidate.approval;
    if (source.ownerUserId !== options.userId || !options.allowedTypes.includes(source.type)) {
      continue;
    }
    const item = toItem(source, options, warnings);
    if (item.startDate === options.startDate && item.endDate === options.endDate) {
      exactApprovalHistory.push(item);
    } else if (overlaps(item, options)) {
      overlappingApprovals.push(item);
    }
  }
  exactApprovalHistory.sort(compareApproval);
  overlappingApprovals.sort(compareApproval);
  if (invalidApprovalCount > 0) {
    warnings.push(`${invalidApprovalCount} invalid approval context item(s) were omitted.`);
  }
  return {
    approvalsAvailable: true,
    invalidApprovalCount,
    exactApprovalHistory,
    overlappingApprovals,
    warnings,
  };
}
