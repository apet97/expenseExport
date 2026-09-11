import { AppError } from "../../domain/errors.js";
import type {
  ApprovalContext,
  NormalizedUser,
  UserDirectory,
} from "../../domain/model.js";

const MAX_TEXT_CODE_POINTS = 2_000_000;

export function addUniqueId(ids: Set<string>, id: string): void {
  if (ids.has(id)) throw new AppError("UPSTREAM_FAILED");
  ids.add(id);
}

export function selectedUser(
  directory: UserDirectory,
  userId: string,
): NormalizedUser {
  const matches = directory.users.filter((user) => user.id === userId);
  if (matches.length !== 1) throw new AppError("INVALID_REQUEST");
  return matches[0]!;
}

function codePointCount(value: string): number {
  return Array.from(value).length;
}

export function countBundleText(values: readonly string[]): void {
  let total = 0;
  for (const value of values) {
    total += codePointCount(value);
    if (total > MAX_TEXT_CODE_POINTS) throw new AppError("DATA_LIMIT_EXCEEDED");
  }
}

export function approvalTextForBudget(context: ApprovalContext): string[] {
  return [...context.exactApprovalHistory, ...context.overlappingApprovals].flatMap((item) => [
    item.updatedByUserName,
    item.note,
  ]);
}
