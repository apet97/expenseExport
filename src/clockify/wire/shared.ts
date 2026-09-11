import { Temporal } from "@js-temporal/polyfill";

import { AppError } from "../../domain/errors.js";
import { CALENDAR_DATE, startOfDay } from "../../domain/time.js";
import type {
  ApprovalRequestType,
  ApprovalState,
  WeekStart,
} from "../../domain/model.js";

const RFC3339_INSTANT =
  /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$/;
const WEEK_STARTS = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
] as const;
const APPROVAL_TYPES: readonly ApprovalRequestType[] = [
  "TIMESHEET",
  "EXPENSE",
  "TIMESHEET_AND_EXPENSE",
];
const APPROVAL_STATES: readonly ApprovalState[] = [
  "PENDING",
  "APPROVED",
  "WITHDRAWN_SUBMISSION",
  "WITHDRAWN_APPROVAL",
  "REJECTED",
];

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function dataInvalid(): never {
  throw new AppError("DATA_INVALID");
}

export function requireRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    return dataInvalid();
  }
  return value;
}

export function optionalRecord(value: unknown): Record<string, unknown> | null {
  if (value === undefined || value === null) {
    return null;
  }
  return requireRecord(value);
}

export function requireNonemptyString(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return dataInvalid();
  }
  return value;
}

export function requireString(value: unknown): string {
  if (typeof value !== "string") {
    return dataInvalid();
  }
  return value;
}

export function requireFiniteNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return dataInvalid();
  }
  return value;
}

export function requireBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") {
    return dataInvalid();
  }
  return value;
}

export function parseInstant(
  value: unknown,
  timeZone?: string,
): Temporal.Instant {
  if (typeof value !== "string") {
    return dataInvalid();
  }
  if (RFC3339_INSTANT.test(value)) {
    try {
      return Temporal.Instant.from(value);
    } catch {
      return dataInvalid();
    }
  }
  if (timeZone !== undefined && CALENDAR_DATE.test(value)) {
    try {
      return startOfDay(Temporal.PlainDate.from(value), timeZone);
    } catch {
      return dataInvalid();
    }
  }
  return dataInvalid();
}

export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value }).format(0);
    return true;
  } catch {
    return false;
  }
}

export function isWeekStart(value: unknown): value is WeekStart {
  return (
    typeof value === "string" &&
    WEEK_STARTS.some((candidate) => candidate === value)
  );
}

export function isApprovalType(value: unknown): value is ApprovalRequestType {
  return (
    typeof value === "string" &&
    APPROVAL_TYPES.some((candidate) => candidate === value)
  );
}

export function isApprovalState(value: unknown): value is ApprovalState {
  return (
    typeof value === "string" &&
    APPROVAL_STATES.some((candidate) => candidate === value)
  );
}

export function optionalNullableString(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return requireString(value);
}

export function sparseName(value: unknown, fallback: string): string {
  const object = optionalRecord(value);
  if (object === null || object.name === undefined || object.name === null) {
    return fallback;
  }
  const name = requireString(object.name);
  return name.trim().length === 0 ? fallback : name;
}

export function optionalEntityId(value: unknown): string | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  return requireNonemptyString(value);
}

export function optionalFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
