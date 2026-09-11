import { describe, expect, it } from "vitest";
import {
  createClockifyAesGcmTokenCodec,
  wrapClockifyInstallationStoreWithEncryption,
} from "@apet97/clockify-addon-sdk/clockify";
import {
  acquireAdmissionLock,
  createSqliteInstallationStore,
  getInstallationStatus,
  importEncryptionKey,
  openDatabase,
  pruneAdmissionLocks,
  releaseAdmissionLock,
  updateInstallationStatus,
} from "../src/store.js";

describe("installation store", () => {
  it("encrypts tokens, preserves status, and deletes the installation", async () => {
    const db = openDatabase(":memory:");
    const store = wrapClockifyInstallationStoreWithEncryption(
      createSqliteInstallationStore(db),
      createClockifyAesGcmTokenCodec(await importEncryptionKey("11".repeat(32))),
    );
    const context = {
      workspaceId: "workspace",
      addonId: "addon",
      addonUserId: "user",
      asUser: "owner",
      apiUrl: "https://developer.clockify.me/api",
      authToken: "sensitive-installation-token",
      installedAt: 1,
    };
    await store.save(context);
    const raw = db.prepare("SELECT payload FROM installations").pluck().get() as string;
    expect(raw).not.toContain(context.authToken);
    await expect(store.load(context.workspaceId, context.addonId)).resolves.toEqual(context);
    expect(updateInstallationStatus(db, context.workspaceId, context.addonId, "INACTIVE")).toBe(
      true,
    );
    expect(getInstallationStatus(db, context.workspaceId, context.addonId)).toBe("INACTIVE");
    await expect(
      store.delete({ workspaceId: context.workspaceId, addonId: context.addonId }),
    ).resolves.toBe("deleted");
    await expect(store.load(context.workspaceId, context.addonId)).resolves.toBeNull();
    db.close();
  });

  it("configures busy_timeout and synchronous pragmas", () => {
    const db = openDatabase(":memory:");
    expect(db.pragma("busy_timeout", { simple: true })).toBe(5000);
    expect(db.pragma("synchronous", { simple: true })).toBe(1);
    db.close();
  });
});

describe("admission locks", () => {
  it("acquires and releases a lock", () => {
    const db = openDatabase(":memory:");
    try {
      expect(acquireAdmissionLock(db, "workspace", "process", 60_000)).toBe("acquired");
      releaseAdmissionLock(db, "workspace", "process");
      expect(
        db.prepare("SELECT * FROM admission_locks WHERE workspace_id = ?").get("workspace"),
      ).toBeUndefined();
    } finally {
      db.close();
    }
  });

  it("returns busy for a second acquisition of the same workspace", () => {
    const db = openDatabase(":memory:");
    try {
      expect(acquireAdmissionLock(db, "workspace", "process-a", 60_000)).toBe("acquired");
      expect(acquireAdmissionLock(db, "workspace", "process-b", 60_000)).toBe("busy");
    } finally {
      db.close();
    }
  });

  it("re-acquires an expired lock", async () => {
    const db = openDatabase(":memory:");
    try {
      expect(acquireAdmissionLock(db, "workspace", "process-a", 1)).toBe("acquired");
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(acquireAdmissionLock(db, "workspace", "process-b", 60_000)).toBe("acquired");
      const row = db
        .prepare("SELECT process_id FROM admission_locks WHERE workspace_id = ?")
        .get("workspace") as { process_id: string } | undefined;
      expect(row?.process_id).toBe("process-b");
    } finally {
      db.close();
    }
  });

  it("re-acquires a lock when expires_at equals the current time", () => {
    const db = openDatabase(":memory:");
    try {
      const now = Date.now();
      db.prepare(
        "INSERT INTO admission_locks (workspace_id, started_at, process_id, expires_at) VALUES (?, ?, ?, ?)",
      ).run("workspace", 1, "process-a", now);
      const originalDateNow = Date.now;
      Date.now = () => now;
      try {
        expect(acquireAdmissionLock(db, "workspace", "process-b", 60_000)).toBe("acquired");
      } finally {
        Date.now = originalDateNow;
      }
      const row = db
        .prepare("SELECT process_id FROM admission_locks WHERE workspace_id = ?")
        .get("workspace") as { process_id: string } | undefined;
      expect(row?.process_id).toBe("process-b");
    } finally {
      db.close();
    }
  });

  it("rethrows non-busy, non-constraint SQLite errors", () => {
    const db = openDatabase(":memory:");
    try {
      db.exec("DROP TABLE admission_locks");
      expect(() => acquireAdmissionLock(db, "workspace", "process", 60_000)).toThrow();
    } finally {
      db.close();
    }
  });

  it("acquires locks for different workspaces concurrently", () => {
    const db = openDatabase(":memory:");
    try {
      expect(acquireAdmissionLock(db, "workspace-a", "process", 60_000)).toBe("acquired");
      expect(acquireAdmissionLock(db, "workspace-b", "process", 60_000)).toBe("acquired");
      expect(acquireAdmissionLock(db, "workspace-a", "other", 60_000)).toBe("busy");
      releaseAdmissionLock(db, "workspace-a", "process");
      expect(acquireAdmissionLock(db, "workspace-a", "other", 60_000)).toBe("acquired");
    } finally {
      db.close();
    }
  });

  it("only releases a lock when the process id matches", () => {
    const db = openDatabase(":memory:");
    try {
      expect(acquireAdmissionLock(db, "workspace", "process-a", 60_000)).toBe("acquired");
      releaseAdmissionLock(db, "workspace", "process-b");
      expect(acquireAdmissionLock(db, "workspace", "process-b", 60_000)).toBe("busy");
      releaseAdmissionLock(db, "workspace", "process-a");
      expect(
        db.prepare("SELECT * FROM admission_locks WHERE workspace_id = ?").get("workspace"),
      ).toBeUndefined();
    } finally {
      db.close();
    }
  });

  it("prunes expired rows", () => {
    const db = openDatabase(":memory:");
    try {
      db.prepare(
        "INSERT INTO admission_locks (workspace_id, started_at, process_id, expires_at) VALUES (?, ?, ?, ?)",
      ).run("stale", 1, "process", 1);
      expect(pruneAdmissionLocks(db, Date.now())).toBe(1);
      expect(
        db.prepare("SELECT * FROM admission_locks WHERE workspace_id = ?").get("stale"),
      ).toBeUndefined();
    } finally {
      db.close();
    }
  });
});
