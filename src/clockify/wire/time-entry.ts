import { Temporal } from "@js-temporal/polyfill";

import { AppError } from "../../domain/errors.js";
import type {
  NormalizedProject,
  NormalizedTask,
  NormalizedTimeEntry,
} from "../../domain/model.js";
import {
  dataInvalid,
  isRecord,
  optionalEntityId,
  optionalNullableString,
  optionalRecord,
  parseInstant,
  requireBoolean,
  requireNonemptyString,
  requireRecord,
  requireString,
} from "./shared.js";
import type { ExpectedClockifyIds, TimeEntryNormalization } from "./types.js";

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
  const id =
    project.id === undefined || project.id === null
      ? fallbackId
      : optionalEntityId(project.id);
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
  const id =
    task.id === undefined || task.id === null ? fallbackId : optionalEntityId(task.id);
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
