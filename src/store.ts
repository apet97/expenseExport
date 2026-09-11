import { webcrypto } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import type {
  ClockifyInstallationContext,
  ClockifyInstallationDeleteInput,
  ClockifyInstallationDeleteResult,
  ClockifyInstallationStore,
} from "@apet97/clockify-addon-sdk/clockify";

type InstallationStatus = "ACTIVE" | "INACTIVE";

interface InstallationRow {
  readonly payload: string;
  readonly installed_at: number;
  readonly status: InstallationStatus;
}

export function openDatabase(databasePath: string): Database.Database {
  if (databasePath !== ":memory:") mkdirSync(dirname(databasePath), { recursive: true });
  const db = new Database(databasePath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.pragma("synchronous = NORMAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS installations (
      workspace_id TEXT NOT NULL,
      addon_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      installed_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
      PRIMARY KEY (workspace_id, addon_id)
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS admission_locks (
      workspace_id TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      process_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (workspace_id)
    );
    CREATE INDEX IF NOT EXISTS idx_admission_locks_expires_at ON admission_locks(expires_at);
  `);
  pruneAdmissionLocks(db, Date.now());
  return db;
}

export type PersistedInstallationContext = ClockifyInstallationContext & { backendUrl?: string };

export function createSqliteInstallationStore(db: Database.Database): ClockifyInstallationStore {
  const select = db.prepare<[string, string], InstallationRow>(
    "SELECT payload, installed_at, status FROM installations WHERE workspace_id = ? AND addon_id = ?",
  );
  const upsert = db.prepare(`
    INSERT INTO installations (workspace_id, addon_id, payload, installed_at, status)
    VALUES (@workspaceId, @addonId, @payload, @installedAt, 'ACTIVE')
    ON CONFLICT (workspace_id, addon_id) DO UPDATE SET
      payload = excluded.payload,
      installed_at = excluded.installed_at,
      status = 'ACTIVE'
    WHERE excluded.installed_at >= installations.installed_at
  `);
  const remove = db.prepare("DELETE FROM installations WHERE workspace_id = ? AND addon_id = ?");

  return {
    async load(workspaceId, addonId) {
      const row = select.get(workspaceId, addonId);
      return row === undefined ? null : (JSON.parse(row.payload) as PersistedInstallationContext);
    },
    async save(context) {
      upsert.run({
        workspaceId: context.workspaceId,
        addonId: context.addonId,
        payload: JSON.stringify(context),
        installedAt: context.installedAt,
      });
    },
    async delete(input: ClockifyInstallationDeleteInput): Promise<ClockifyInstallationDeleteResult> {
      const row = select.get(input.workspaceId, input.addonId);
      if (row === undefined) return "missing";
      if (input.installedAt !== undefined && input.installedAt !== row.installed_at) return "stale";
      remove.run(input.workspaceId, input.addonId);
      return "deleted";
    },
  };
}

export function updateInstallationStatus(
  db: Database.Database,
  workspaceId: string,
  addonId: string,
  status: InstallationStatus,
): boolean {
  return (
    db
      .prepare("UPDATE installations SET status = ? WHERE workspace_id = ? AND addon_id = ?")
      .run(status, workspaceId, addonId).changes === 1
  );
}

export function getInstallationStatus(
  db: Database.Database,
  workspaceId: string,
  addonId: string,
): InstallationStatus | undefined {
  return db
    .prepare<[string, string], { status: InstallationStatus }>(
      "SELECT status FROM installations WHERE workspace_id = ? AND addon_id = ?",
    )
    .get(workspaceId, addonId)?.status;
}

export async function importEncryptionKey(hex: string): Promise<webcrypto.CryptoKey> {
  return webcrypto.subtle.importKey("raw", Buffer.from(hex, "hex"), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

function isSqliteBusyOrConstraintError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof (error as { code: unknown }).code === "string" &&
    ((error as { code: string }).code === "SQLITE_BUSY" ||
      (error as { code: string }).code.startsWith("SQLITE_CONSTRAINT_"))
  );
}

export function pruneAdmissionLocks(db: Database.Database, now: number): number {
  return db.prepare("DELETE FROM admission_locks WHERE expires_at <= ?").run(now).changes;
}

export function acquireAdmissionLock(
  db: Database.Database,
  workspaceId: string,
  processId: string,
  ttlMs: number,
): "acquired" | "busy" {
  const insert = db.prepare(
    "INSERT INTO admission_locks (workspace_id, started_at, process_id, expires_at) VALUES (?, ?, ?, ?)",
  );
  const removeExpired = db.prepare(
    "DELETE FROM admission_locks WHERE workspace_id = ? AND expires_at <= ?",
  );
  const tryInsert = (now: number): void => {
    insert.run(workspaceId, now, processId, now + ttlMs);
  };

  const now = Date.now();
  try {
    tryInsert(now);
    return "acquired";
  } catch (error) {
    if (!isSqliteBusyOrConstraintError(error)) throw error;
    const retryNow = Date.now();
    removeExpired.run(workspaceId, retryNow);
    try {
      tryInsert(retryNow);
      return "acquired";
    } catch (retryError) {
      if (!isSqliteBusyOrConstraintError(retryError)) throw retryError;
      return "busy";
    }
  }
}

export function releaseAdmissionLock(
  db: Database.Database,
  workspaceId: string,
  processId: string,
): void {
  db.prepare("DELETE FROM admission_locks WHERE workspace_id = ? AND process_id = ?").run(
    workspaceId,
    processId,
  );
}
