import { connect } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type Database from "better-sqlite3";
import {
  buildInstalledPayload,
  createTestComponentRequest,
  createTestLifecycleRequest,
  generateTestKeys,
  signTestToken,
} from "@apet97/clockify-addon-sdk/testing";
import {
  EXPENSE_EXPORT_API_PATH,
  TIMESHEET_EXPORT_API_PATH,
  USERS_API_PATH,
} from "../src/api/routes.js";
import { createAddonHttpServer, createApp } from "../src/server.js";
import { createLogger } from "../src/log.js";
import { componentHtml } from "../src/views.js";
import type { PersistedInstallationContext } from "../src/store.js";

let database: Database.Database | undefined;

afterEach(() => database?.close());

function sendRawRequest(port: number, request: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    let response = "";
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(request));
    socket.on("data", (chunk) => {
      response += chunk;
    });
    socket.on("close", () => resolve(response));
    socket.on("error", reject);
  });
}

function responseJson(response: string): unknown {
  const separator = response.indexOf("\r\n\r\n");
  if (separator < 0) throw new Error("HTTP response has no header separator.");
  return JSON.parse(response.slice(separator + 4));
}

describe("server skeleton", () => {
  it("redacts direct secret fields and JWT values from structured logs", () => {
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const jwt = "eyJhbGciOiJub25lIn0.eyJzdWIiOiJmaXh0dXJlIn0.signature";

    try {
      createLogger("debug").error("API route failed", {
        authorization: "Bearer authorization-fixture",
        authToken: "installation-token-fixture",
        apiKey: "api-key-fixture",
        detail: `upstream ${jwt}`,
        route: "POST /api/export/timesheet",
        code: "UPSTREAM_FAILED",
      });

      const line = String(write.mock.calls[0]?.[0]);
      expect(line).not.toContain("authorization-fixture");
      expect(line).not.toContain("installation-token-fixture");
      expect(line).not.toContain("api-key-fixture");
      expect(line).not.toContain(jwt);
      expect(JSON.parse(line)).toMatchObject({
        level: "error",
        message: "API route failed",
        authorization: "[REDACTED]",
        authToken: "[REDACTED]",
        apiKey: "[REDACTED]",
        detail: "upstream [REDACTED]",
        route: "POST /api/export/timesheet",
        code: "UPSTREAM_FAILED",
      });
    } finally {
      write.mockRestore();
    }
  });

  it("escapes component data attributes and accepts only the supported themes", () => {
    const escaped = componentHtml({
      parentOrigin: `https://clockify.example/?a=1&b=<tag>"'`,
      theme: "DARK",
      language: `EN<&>"'`,
    });

    expect(escaped).toContain(
      'data-parent-origin="https://clockify.example/?a=1&amp;b=&lt;tag&gt;&quot;&#39;"',
    );
    expect(escaped).toContain('data-theme="DARK"');
    expect(escaped).toContain('data-language="EN&lt;&amp;&gt;&quot;&#39;"');
    expect(componentHtml({ parentOrigin: "https://clockify.example", theme: "dark" })).toContain(
      'data-theme="DEFAULT"',
    );
    expect(componentHtml({ parentOrigin: "https://clockify.example", theme: "LIGHT" })).toContain(
      'data-theme="DEFAULT"',
    );
  });

  it("uses only external script and stylesheet resources in the component shell", () => {
    const html = componentHtml({ parentOrigin: "https://developer.clockify.me" });

    expect(html).toContain('<script src="/static/app.js"></script>');
    expect(html).toContain('<link rel="stylesheet" href="/static/app.css">');
    expect(html).not.toMatch(/<script(?:\s|>)(?![^>]*\bsrc=)/i);
    expect(html).not.toMatch(/<style(?:\s|>)/i);
    expect(html).not.toMatch(/\sstyle\s*=/i);
    expect(html).not.toMatch(/<script[^>]+type=["']application\/json["']/i);
  });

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
    const users = await app.addon.handle({
      method: "GET",
      path: USERS_API_PATH,
      headers: {},
    });
    expect(manifest.status).toBe(200);
    expect(manifest.body).toMatchObject({ schemaVersion: "1.5" });
    expect(health).toMatchObject({ status: 200, body: { status: "ok", database: "ok" } });
    expect(component.status).toBe(401);
    expect(users).toMatchObject({
      status: 401,
      body: { code: "UNAUTHORIZED", error: "Authentication is required." },
    });
    expect(app.addon.getRegisteredRequests()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: USERS_API_PATH, method: "GET" }),
        expect.objectContaining({ path: TIMESHEET_EXPORT_API_PATH, method: "POST" }),
        expect.objectContaining({ path: EXPENSE_EXPORT_API_PATH, method: "POST" }),
      ]),
    );
    expect(app.addon.getRegisteredRequests().some(({ path }) => path.includes("ticket"))).toBe(
      false,
    );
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
      theme: "DARK",
      language: "SR_LATN",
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
    expect(activeComponent.headers).toMatchObject({
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    });
    const cspValue = activeComponent.headers?.["content-security-policy"];
    const csp = typeof cspValue === "string" ? cspValue : cspValue?.join(";");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(
      csp
        ?.split(";")
        .map((directive) => directive.trim())
        .filter((directive) => directive.startsWith("frame-ancestors ")),
    ).toEqual(["frame-ancestors https://developer.clockify.me"]);
    expect(activeComponent.body).toEqual(
      expect.stringContaining(
        '<body data-parent-origin="https://developer.clockify.me" data-theme="DARK" data-language="SR_LATN">',
      ),
    );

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

  it("stores the signed backendUrl claim with the installed payload", async () => {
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
        tokenEncryptionKeyHex: "77".repeat(32),
        logLevel: "error",
      },
      { publicKey: keys.publicKey },
    );
    database = app.db;
    const backendUrl = "https://api.clockify.me/api";
    const lifecycleToken = await signTestToken(keys.privateKey, addonKey, {
      workspaceId,
      addonId,
      backendUrl,
    });

    const installed = await app.addon.handle(
      createTestLifecycleRequest(
        lifecycleToken,
        buildInstalledPayload({ workspaceId, addonId, apiUrl: "https://developer.clockify.me/api" }),
        { path: "/lifecycle/installed" },
      ),
    );
    expect(installed.status).toBe(204);

    const stored = await app.installations.load(workspaceId, addonId);
    expect(stored).not.toBeNull();
    if (stored !== null) {
      expect((stored as PersistedInstallationContext).backendUrl).toBe(backendUrl);
    }
  });

  it("preserves apiUrl and omits backendUrl when the lifecycle token has no backendUrl claim", async () => {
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
        tokenEncryptionKeyHex: "88".repeat(32),
        logLevel: "error",
      },
      { publicKey: keys.publicKey },
    );
    database = app.db;
    const apiUrl = "https://api.clockify.me/api";
    const lifecycleToken = await signTestToken(keys.privateKey, addonKey, {
      workspaceId,
      addonId,
    });

    const installed = await app.addon.handle(
      createTestLifecycleRequest(
        lifecycleToken,
        buildInstalledPayload({ workspaceId, addonId, apiUrl }),
        { path: "/lifecycle/installed" },
      ),
    );
    expect(installed.status).toBe(204);

    const stored = await app.installations.load(workspaceId, addonId);
    expect(stored).not.toBeNull();
    if (stored !== null) {
      const persisted = stored as PersistedInstallationContext;
      expect(persisted).not.toHaveProperty("backendUrl");
      expect(persisted.apiUrl).toBe(apiUrl);
    }
  });

  it("rejects repeated raw Authorization lines before the SDK drops the duplicate", async () => {
    const keys = await generateTestKeys();
    const addonKey = "approval-pdf-export";
    const app = await createApp(
      {
        port: 8790,
        publicBaseUrl: "https://example.invalid",
        clockifyParentOrigin: "https://developer.clockify.me",
        databasePath: ":memory:",
        addonKey,
        tokenEncryptionKeyHex: "44".repeat(32),
        logLevel: "error",
      },
      { publicKey: keys.publicKey },
    );
    database = app.db;
    const token = await signTestToken(keys.privateKey, addonKey, {
      workspaceId: "workspace-test",
      addonId: "addon-test",
      user: "viewer-test",
      workspaceRole: "ADMIN",
    });
    const server = createAddonHttpServer(app.addon);

    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      if (address === null || typeof address === "string") {
        throw new Error("HTTP server did not expose a TCP address.");
      }

      const repeated = await sendRawRequest(
        address.port,
        [
          `GET ${USERS_API_PATH} HTTP/1.1`,
          "Host: localhost",
          `aUtHoRiZaTiOn: Bearer ${token}`,
          "AUTHORIZATION: Bearer dummy",
          "Connection: close",
          "",
          "",
        ].join("\r\n"),
      );
      expect(repeated).toMatch(/^HTTP\/1\.1 401 Unauthorized\r\n/);
      expect(responseJson(repeated)).toEqual({
        code: "UNAUTHORIZED",
        error: "Authentication is required.",
      });

      const single = await sendRawRequest(
        address.port,
        [
          `GET ${USERS_API_PATH} HTTP/1.1`,
          "Host: localhost",
          `Authorization: Bearer ${token}`,
          "Connection: close",
          "",
          "",
        ].join("\r\n"),
      );
      expect(responseJson(single)).toEqual({
        code: "NOT_INSTALLED",
        error: "This add-on is not installed.",
      });
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      });
    }
  });
});
