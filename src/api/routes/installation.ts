import type { ClockifyInstallationContext } from "@apet97/clockify-addon-sdk/clockify";
import { AppError } from "../../domain/errors.js";
import { getInstallationStatus } from "../../store.js";
import type { Viewer } from "../../platform/verify.js";
import type { ExportRouteContext } from "./types.js";

export async function loadInstallation(
  context: ExportRouteContext,
  viewer: Viewer,
): Promise<ClockifyInstallationContext> {
  const status = getInstallationStatus(context.db, viewer.workspaceId, viewer.addonId);
  if (status === undefined) throw new AppError("NOT_INSTALLED");
  if (status !== "ACTIVE") throw new AppError("ADDON_INACTIVE");
  const installation = await context.installations.load(viewer.workspaceId, viewer.addonId);
  if (installation === null) throw new AppError("NOT_INSTALLED");
  return installation;
}

export function assertInstallationStillActive(context: ExportRouteContext, viewer: Viewer): void {
  if (getInstallationStatus(context.db, viewer.workspaceId, viewer.addonId) !== "ACTIVE") {
    throw new AppError("ADDON_INACTIVE");
  }
}
