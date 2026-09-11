import { Temporal } from "@js-temporal/polyfill";
import type { AddonRequest } from "@apet97/clockify-addon-sdk";
import { isClockifyAdminRole } from "@apet97/clockify-addon-sdk/clockify";
import { AppError } from "../../domain/errors.js";
import type { Selection } from "../../domain/model.js";
import { parseCalendarDate } from "../../domain/time.js";
import type { Viewer } from "../../platform/verify.js";

export function assertAdmin(viewer: Viewer): void {
  if (!isClockifyAdminRole(viewer.workspaceRole)) {
    throw new AppError("FORBIDDEN");
  }
}

export function assertNoQuery(request: AddonRequest): void {
  if (request.query !== undefined && request.query.size !== 0) {
    throw new AppError("INVALID_REQUEST");
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function readSelection(body: unknown): Selection {
  if (!isPlainRecord(body)) throw new AppError("INVALID_REQUEST");
  const keys = Reflect.ownKeys(body);
  if (
    keys.length !== 3 ||
    !keys.every(
      (key) =>
        typeof key === "string" &&
        (key === "userId" || key === "startDate" || key === "endDate"),
    )
  ) {
    throw new AppError("INVALID_REQUEST");
  }

  const { userId, startDate, endDate } = body;
  if (
    typeof userId !== "string" ||
    userId.trim() === "" ||
    Array.from(userId).length > 128 ||
    typeof startDate !== "string" ||
    typeof endDate !== "string"
  ) {
    throw new AppError("INVALID_REQUEST");
  }
  const start = parseCalendarDate(startDate);
  const end = parseCalendarDate(endDate);
  if (Temporal.PlainDate.compare(start, end) > 0) {
    throw new AppError("INVALID_REQUEST");
  }
  return { userId, startDate, endDate };
}
