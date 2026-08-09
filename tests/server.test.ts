import { afterEach, describe, expect, it } from "vitest";
import type Database from "better-sqlite3";
import {
  buildInstalledPayload,
  createTestComponentRequest,
  createTestLifecycleRequest,
  generateTestKeys,
  signTestToken,
} from "@apet97/clockify-addon-sdk/testing";
import { createApp } from "../src/server.js";

let database: Database.Database | undefined;

afterEach(() => database?.close());

describe("server skeleton", () => {
  it("serves a valid manifest and a database-backed health check", async () => {
    const app = await createApp({
      port: 8790,
      publicBaseUrl: "https://example.invalid",
      clockifyParentOrigin: "https://developer.clockify.me",
      databasePath: ":memory:",
      addonKey: "approval-pdf-export",
      tokenEncryptionKeyHex: "22".repeat(32),
      logLevel: "error",
    });
    database = app.db;
    const manifest = await app.addon.handle({ method: "GET", path: "/manifest", headers: {} });
    const health = await app.addon.handle({ method: "GET", path: "/healthz", headers: {} });
    const component = await app.addon.handle({
      method: "GET",
      path: "/component/sidebar",
      headers: {},
    });
    expect(manifest.status).toBe(200);
    expect(manifest.body).toMatchObject({ schemaVersion: "1.5" });
    expect(health).toMatchObject({ status: 200, body: { status: "ok", database: "ok" } });
    expect(component.status).toBe(401);
  });

  it("stores, disables, and deletes a signed installation", async () => {
    const keys = await generateTestKeys();
    const addonKey = "approval-pdf-export";
    const workspaceId = "workspace-test";
    const addonId = "addon-test";
    const app = await createApp(
      {
        port: 8790,
        publicBaseUrl: "https://example.invalid",
        clockifyParentOrigin: "https://developer.clockify.me",
        databasePath: ":memory:",
        addonKey,
        tokenEncryptionKeyHex: "33".repeat(32),
        logLevel: "error",
      },
      { publicKey: keys.publicKey },
    );
    database = app.db;
    const lifecycleToken = await signTestToken(keys.privateKey, addonKey, {
      workspaceId,
      addonId,
    });
    const componentToken = await signTestToken(keys.privateKey, addonKey, {
      workspaceId,
      addonId,
      user: "viewer-test",
      workspaceRole: "ADMIN",
    });

    const installed = await app.addon.handle(
      createTestLifecycleRequest(
        lifecycleToken,
        buildInstalledPayload({ workspaceId, addonId }),
        { path: "/lifecycle/installed" },
      ),
    );
    expect(installed.status).toBe(204);

    const activeComponent = await app.addon.handle(
      createTestComponentRequest(componentToken, { path: "/component/sidebar" }),
    );
    expect(activeComponent.status).toBe(200);

    const disabled = await app.addon.handle(
      createTestLifecycleRequest(
        lifecycleToken,
        { workspaceId, addonId, status: "INACTIVE" },
        { path: "/lifecycle/status-changed" },
      ),
    );
    expect(disabled.status).toBe(204);
    expect(
      (
        await app.addon.handle(
          createTestComponentRequest(componentToken, { path: "/component/sidebar" }),
        )
      ).status,
    ).toBe(409);

    const deleted = await app.addon.handle(
      createTestLifecycleRequest(
        lifecycleToken,
        { workspaceId, addonId, asUser: "viewer-test" },
        { path: "/lifecycle/deleted" },
      ),
    );
    expect(deleted.status).toBe(204);
    expect(app.db.prepare("SELECT COUNT(*) FROM installations").pluck().get()).toBe(0);
  });
});
