import { Temporal } from "@js-temporal/polyfill";

import { AppError } from "../domain/errors.js";
import { CALENDAR_DATE, startOfDay } from "../domain/time.js";
import type {
  ApprovalRequestType,
  ApprovalState,
  Capabilities,
  NormalizedExpense,
  NormalizedProject,
  NormalizedTask,
  NormalizedTimeEntry,
  NormalizedUser,
  NormalizedWorkspace,
  WeekStart,
  WorkspaceCurrency,
} from "../domain/model.js";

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

export interface ExpectedClockifyIds {
  readonly userId: string;
  readonly workspaceId: string;
}

export interface UserNormalization {
  readonly user: NormalizedUser;
  readonly warning?: string;
}

export interface WorkspaceNormalization {
  readonly workspace: NormalizedWorkspace;
  readonly capabilities: Capabilities;
}

export type TimeEntryNormalization =
  | { readonly kind: "running"; readonly id: string }
  | { readonly kind: "entry"; readonly entry: NormalizedTimeEntry };

export interface WireApproval {
  readonly id: string;
  readonly ownerUserId: string;
  readonly type: ApprovalRequestType;
  readonly rangeStart: string;
  readonly rangeEnd: string;
  readonly state: ApprovalState;
  readonly updatedAt: string | null;
  readonly updatedAtInvalid: boolean;
  readonly actor: string;
  readonly note: string;
  readonly trackedTime: string | null;
  readonly approvedTime: string | null;
  readonly billableTime: string | null;
  readonly breakTime: string | null;
  readonly billableAmount: number | null;
  readonly costAmount: number | null;
  readonly expenseTotal: number | null;
}

type ApprovalDurationField =
  | "trackedTime"
  | "approvedTime"
  | "billableTime"
  | "breakTime";

export type ApprovalNormalization =
  | { readonly kind: "valid"; readonly approval: WireApproval }
  | { readonly kind: "invalid" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function dataInvalid(): never {
  throw new AppError("DATA_INVALID");
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    return dataInvalid();
  }
  return value;
}

function optionalRecord(value: unknown): Record<string, unknown> | null {
  if (value === undefined || value === null) {
    return null;
  }
  return requireRecord(value);
}

function requireNonemptyString(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return dataInvalid();
  }
  return value;
}

function requireString(value: unknown): string {
  if (typeof value !== "string") {
    return dataInvalid();
  }
  return value;
}

function requireFiniteNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return dataInvalid();
  }
  return value;
}

function requireBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") {
    return dataInvalid();
  }
  return value;
}

function parseInstant(value: unknown, timeZone?: string): Temporal.Instant {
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

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value }).format(0);
    return true;
  } catch {
    return false;
  }
}

function isWeekStart(value: unknown): value is WeekStart {
  return typeof value === "string" && WEEK_STARTS.some((candidate) => candidate === value);
}

function isApprovalType(value: unknown): value is ApprovalRequestType {
  return typeof value === "string" && APPROVAL_TYPES.some((candidate) => candidate === value);
}

function isApprovalState(value: unknown): value is ApprovalState {
  return typeof value === "string" && APPROVAL_STATES.some((candidate) => candidate === value);
}

function optionalNullableString(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return requireString(value);
}

function sparseName(value: unknown, fallback: string): string {
  const object = optionalRecord(value);
  if (object === null || object.name === undefined || object.name === null) {
    return fallback;
  }
  const name = requireString(object.name);
  return name.trim().length === 0 ? fallback : name;
}

function optionalEntityId(value: unknown): string | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  return requireNonemptyString(value);
}

function normalizedProject(
  value: unknown,
  declaredId: unknown,
): NormalizedProject | null {
  const project = optionalRecord(value);
  const fallbackId = optionalEntityId(declaredId);
  if (project === null && fallbackId === null) {
    return null;
  }
  if (project === null) {
    return { id: fallbackId, name: "Unknown project", color: null };
  }
  const id = project.id === undefined || project.id === null ? fallbackId : optionalEntityId(project.id);
  const name =
    project.name === undefined || project.name === null
      ? "Unknown project"
      : requireString(project.name);
  const color = optionalNullableString(project.color);
  return {
    id,
    name: name.trim().length === 0 ? "Unknown project" : name,
    color: color ?? null,
  };
}

function normalizedTask(value: unknown, declaredId: unknown): NormalizedTask | null {
  const task = optionalRecord(value);
  const fallbackId = optionalEntityId(declaredId);
  if (task === null && fallbackId === null) {
    return null;
  }
  if (task === null) {
    return { id: fallbackId, name: "Unknown task" };
  }
  const id = task.id === undefined || task.id === null ? fallbackId : optionalEntityId(task.id);
  const name =
    task.name === undefined || task.name === null ? "Unknown task" : requireString(task.name);
  return { id, name: name.trim().length === 0 ? "Unknown task" : name };
}

function normalizedRate(value: unknown): NormalizedTimeEntry["hourlyRate"] {
  if (!isRecord(value)) {
    return null;
  }
  if (
    typeof value.amount !== "number" ||
    !Number.isFinite(value.amount) ||
    typeof value.currency !== "string" ||
    value.currency.trim().length === 0
  ) {
    return null;
  }
  return { amount: value.amount, currency: value.currency };
}

function optionalFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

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

export function normalizeUser(raw: unknown): UserNormalization {
  const source = requireRecord(raw);
  const id = requireNonemptyString(source.id);
  const name = requireNonemptyString(source.name);
  const settings = optionalRecord(source.settings);
  const candidateTimeZone = settings?.timeZone;
  const validTimeZone =
    typeof candidateTimeZone === "string" &&
    candidateTimeZone.trim().length > 0 &&
    isValidTimeZone(candidateTimeZone);

  const user: NormalizedUser = {
    id,
    name,
    timeZone: validTimeZone ? candidateTimeZone : "UTC",
    weekStart: isWeekStart(settings?.weekStart) ? settings.weekStart : "MONDAY",
  };
  return validTimeZone
    ? { user }
    : { user, warning: `User ${name} has no valid timezone; UTC was used.` };
}

export function normalizeWorkspace(
  raw: unknown,
  expectedWorkspaceId: string,
): WorkspaceNormalization {
  const source = requireRecord(raw);
  const idValue = source.id;
  let id = expectedWorkspaceId;
  if (idValue !== undefined) {
    id = requireNonemptyString(idValue);
    if (id !== expectedWorkspaceId) {
      return dataInvalid();
    }
  }

  const name = requireNonemptyString(source.name);
  if (!Array.isArray(source.features) || !source.features.every((feature) => typeof feature === "string")) {
    return dataInvalid();
  }

  const rawCurrencies = source.currencies;
  if (rawCurrencies !== undefined && !Array.isArray(rawCurrencies)) {
    return dataInvalid();
  }
  const currencies: WorkspaceCurrency[] = [];
  if (Array.isArray(rawCurrencies)) {
    for (const currency of rawCurrencies) {
      if (!isRecord(currency)) {
        return dataInvalid();
      }
      if (currency.isDefault !== undefined && typeof currency.isDefault !== "boolean") {
        return dataInvalid();
      }
      const code = currency.code === undefined || currency.code === null ? "" : requireString(currency.code);
      currencies.push({ code, isDefault: currency.isDefault === true });
    }
  }

  return {
    workspace: { id, name, currencies },
    capabilities: {
      approvals: source.features.includes("APPROVAL"),
      expenses: source.features.includes("EXPENSES"),
    },
  };
}

export function normalizeTimeEntry(
  raw: unknown,
  expected: ExpectedClockifyIds,
  timeZone: string,
): TimeEntryNormalization {
  const source = requireRecord(raw);
  const id = requireNonemptyString(source.id);
  const userId = requireNonemptyString(source.userId);
  const workspaceId = requireNonemptyString(source.workspaceId);
  if (userId !== expected.userId || workspaceId !== expected.workspaceId) {
    return dataInvalid();
  }

  const rawBillable = requireBoolean(source.billable);
  const description = requireString(source.description);
  const interval = requireRecord(source.timeInterval);
  const start = parseInstant(interval.start);

  if (interval.end === null) {
    return { kind: "running", id };
  }
  if (interval.end === undefined) {
    return dataInvalid();
  }
  const end = parseInstant(interval.end);
  if (Temporal.Instant.compare(end, start) < 0) {
    return dataInvalid();
  }

  if (typeof source.type !== "string") {
    return dataInvalid();
  }
  let billable = rawBillable;
  let type: NormalizedTimeEntry["type"];
  if (source.type === "REGULAR") {
    type = "REGULAR";
  } else if (source.type === "BREAK") {
    type = "BREAK";
    billable = false; // Breaks are tracked but never billable.
  } else if (source.type === "HOLIDAY") {
    type = "HOLIDAY";
  } else if (source.type === "TIME_OFF" || source.type === "TIMEOFF") {
    type = "TIME_OFF";
  } else {
    throw new AppError("UNSUPPORTED_ENTRY_TYPE");
  }

  const durationMs = end.epochMilliseconds - start.epochMilliseconds;
  if (!Number.isSafeInteger(durationMs)) {
    return dataInvalid();
  }

  let localDate: string;
  try {
    localDate = start.toZonedDateTimeISO(timeZone).toPlainDate().toString();
  } catch {
    return dataInvalid();
  }

  return {
    kind: "entry",
    entry: {
      id,
      userId,
      workspaceId,
      type,
      billable,
      description,
      startInstant: start.toString(),
      endInstant: end.toString(),
      startEpochMilliseconds: start.epochMilliseconds,
      endEpochMilliseconds: end.epochMilliseconds,
      durationMs,
      localDate,
      project: normalizedProject(source.project, source.projectId),
      task: normalizedTask(source.task, source.taskId),
      hourlyRate: normalizedRate(source.hourlyRate),
      costRate: normalizedRate(source.costRate),
    },
  };
}

export function normalizeExpense(
  raw: unknown,
  expected: ExpectedClockifyIds,
  timeZone: string,
): NormalizedExpense {
  const source = requireRecord(raw);
  const id = requireNonemptyString(source.id);
  const userId = requireNonemptyString(source.userId);
  if (userId !== expected.userId) {
    return dataInvalid();
  }

  let workspaceId: string | undefined;
  if (source.workspaceId !== undefined) {
    workspaceId = requireNonemptyString(source.workspaceId);
    if (workspaceId !== expected.workspaceId) {
      return dataInvalid();
    }
  }

  const instant = parseInstant(source.date, timeZone);
  let localDate: string;
  try {
    localDate = instant.toZonedDateTimeISO(timeZone).toPlainDate().toString();
  } catch {
    return dataInvalid();
  }
  const total = requireFiniteNumber(source.total);
  const notes = optionalNullableString(source.notes) ?? "";
  const fileName = optionalNullableString(source.fileName) ?? "";

  let receiptId: string | null = null;
  if (source.fileId !== undefined && source.fileId !== null && source.fileId !== "") {
    receiptId = requireNonemptyString(source.fileId);
  }

  const project = optionalRecord(source.project);
  const task = optionalRecord(source.task);
  const category = optionalRecord(source.category);
  const projectId = project === null ? null : optionalEntityId(project.id);
  const taskId = task === null ? null : optionalEntityId(task.id);
  const categoryId = category === null ? null : optionalEntityId(category.id);
  const projectColor =
    project === null ? null : (optionalNullableString(project.color) ?? null);

  return {
    id,
    userId,
    workspaceId: workspaceId ?? null,
    dateInstant: instant.toString(),
    dateEpochMilliseconds: instant.epochMilliseconds,
    localDate,
    total,
    projectId,
    projectName: sparseName(project, "Unknown project"),
    projectColor,
    taskId,
    taskName: sparseName(task, "Unknown task"),
    categoryId,
    categoryName: sparseName(category, "Unknown category"),
    notes,
    fileName,
    receiptId,
  };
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

export function readExpenseEnvelopeRows(raw: unknown): readonly unknown[] {
  if (
    !isRecord(raw) ||
    !isRecord(raw.expenses) ||
    !Array.isArray(raw.expenses.expenses)
  ) {
    throw new AppError("UPSTREAM_FAILED");
  }
  return raw.expenses.expenses;
}
