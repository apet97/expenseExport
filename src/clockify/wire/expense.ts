import { AppError } from "../../domain/errors.js";
import type { NormalizedExpense } from "../../domain/model.js";
import {
  dataInvalid,
  isRecord,
  optionalEntityId,
  optionalNullableString,
  optionalRecord,
  parseInstant,
  requireFiniteNumber,
  requireNonemptyString,
  requireRecord,
  requireString,
  sparseName,
} from "./shared.js";
import type { ExpectedClockifyIds } from "./types.js";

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
