import { randomUUID } from "node:crypto";
import type { RequestHandler } from "@apet97/clockify-addon-sdk";
import { AppError } from "../../domain/errors.js";
import { acquireAdmissionLock, releaseAdmissionLock } from "../../store.js";
import { requireViewer, type ViewerRequestHandler } from "../../platform/verify.js";
import { withStableErrors } from "./errors.js";
import { handleExport } from "./export.js";
import { handleUsers } from "./users.js";
import {
  ADMISSION_LOCK_TTL_MS,
  EXPENSE_EXPORT_API_PATH,
  TIMESHEET_EXPORT_API_PATH,
  USERS_API_PATH,
} from "./constants.js";
import type { ExportRouteContext } from "./types.js";

export function registerExportRoutes(context: ExportRouteContext): void {
  const processId = randomUUID();
  let activeExportCount = 0;

  function acquireAdmission(workspaceId: string): () => void {
    if (activeExportCount >= 2) {
      throw new AppError("EXPORT_BUSY");
    }
    const result = acquireAdmissionLock(
      context.db,
      workspaceId,
      processId,
      ADMISSION_LOCK_TTL_MS,
    );
    if (result === "busy") {
      throw new AppError("EXPORT_BUSY");
    }
    activeExportCount += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      activeExportCount -= 1;
      try {
        releaseAdmissionLock(context.db, workspaceId, processId);
      } catch (error) {
        context.logger.error("releaseAdmissionLock failed", { workspaceId, error });
      }
    };
  }

  function register(
    path: string,
    method: "GET" | "POST",
    handler: ViewerRequestHandler,
  ): void {
    const authenticated = requireViewer(context.parser, handler);
    context.addon.registerHandler(
      path,
      method,
      withStableErrors(`${method} ${path}`, context.logger, authenticated),
    );
  }

  register(USERS_API_PATH, "GET", (request, viewer) =>
    handleUsers(request, viewer, context),
  );
  register(TIMESHEET_EXPORT_API_PATH, "POST", (request, viewer) =>
    handleExport("timesheet", request, viewer, context, acquireAdmission),
  );
  register(EXPENSE_EXPORT_API_PATH, "POST", (request, viewer) =>
    handleExport("expenses", request, viewer, context, acquireAdmission),
  );
}
