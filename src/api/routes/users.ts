import type { AddonRequest, AddonResponse } from "@apet97/clockify-addon-sdk";
import { createClockifyJsonResponse } from "@apet97/clockify-addon-sdk/clockify";
import type { ClockifyInstallationContext } from "@apet97/clockify-addon-sdk/clockify";
import { createDeadline, throwOwnedDeadline } from "./deadlines.js";
import { assertInstallationStillActive, loadInstallation } from "./installation.js";
import type { ExportRouteContext } from "./types.js";
import { assertAdmin, assertNoQuery } from "./validation.js";
import type { Viewer } from "../../platform/verify.js";
import { DATA_TIMEOUT_MS } from "./constants.js";

export async function handleUsers(
  request: AddonRequest,
  viewer: Viewer,
  context: ExportRouteContext,
): Promise<AddonResponse> {
  assertAdmin(viewer);
  assertNoQuery(request);
  const installation: ClockifyInstallationContext = await loadInstallation(context, viewer);

  const data = createDeadline("DATA_DEADLINE", Date.now() + DATA_TIMEOUT_MS);
  try {
    data.start();
    const client = context.dependencies.buildClient(installation);
    data.check();
    const directory = await context.dependencies.collectUserDirectory(
      client,
      viewer.workspaceId,
      data.signal,
    );
    data.check();
    assertInstallationStillActive(context, viewer);
    return createClockifyJsonResponse({
      viewerUserId: viewer.userId,
      users: directory.users.map(({ id, name, timeZone, weekStart }) => ({
        id,
        name,
        timeZone,
        weekStart,
      })),
      capabilities: {
        approvals: directory.capabilities.approvals,
        expenses: directory.capabilities.expenses,
      },
    });
  } catch (error) {
    return throwOwnedDeadline(error, [data.reason]);
  } finally {
    data.clear();
  }
}
