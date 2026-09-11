import type { ClockifyClient } from "clockify-sdk-ts-115/create-client";
import type { UserDirectory } from "../../domain/model.js";
import { normalizeUser, normalizeWorkspace } from "../wire.js";
import { collectBarePages, PAGE_SIZE } from "./pagination.js";
import { createRecordCounter, type RecordCounter } from "./record-counter.js";
import { addUniqueId, countBundleText } from "./shared.js";

export async function collectUserDirectory(
  client: ClockifyClient,
  workspaceId: string,
  signal: AbortSignal,
  recordCounter?: RecordCounter,
): Promise<UserDirectory> {
  const counter = recordCounter ?? createRecordCounter();
  const users: UserDirectory["users"][number][] = [];
  const userIds = new Set<string>();
  const warnings: string[] = [];

  await collectBarePages(
    (page) =>
      client.users.list(
        {
          workspaceId,
          status: "ALL",
          "include-roles": false,
          page,
          "page-size": PAGE_SIZE,
        },
        { abortSignal: signal },
      ),
    (raw) => {
      counter.increment();
      const result = normalizeUser(raw);
      addUniqueId(userIds, result.user.id);
      users.push(result.user);
      if (result.warning !== undefined) warnings.push(result.warning);
    },
  );

  const rawWorkspace = await client.workspaces.get(
    { workspaceId },
    { abortSignal: signal },
  );
  const workspace = normalizeWorkspace(rawWorkspace, workspaceId);
  const directory: UserDirectory = {
    workspace: workspace.workspace,
    users,
    capabilities: workspace.capabilities,
    warnings,
  };
  countBundleText([
    directory.workspace.name,
    ...directory.users.map((user) => user.name),
    ...directory.warnings,
  ]);
  return directory;
}
