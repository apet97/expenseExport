import { describe, expect, it } from "vitest";
import {
  createClockifyAesGcmTokenCodec,
  wrapClockifyInstallationStoreWithEncryption,
} from "@apet97/clockify-addon-sdk/clockify";
import {
  createSqliteInstallationStore,
  getInstallationStatus,
  importEncryptionKey,
  openDatabase,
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
