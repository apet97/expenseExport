import { connect } from "node:net";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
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
import { ICON_PATH, STATIC_APP_CSS_PATH, STATIC_APP_JS_PATH } from "../src/manifest.js";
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
  it("returns a close function that stops the server and database", async () => {
    const app = await createApp({
      port: 0,
      publicBaseUrl: "https://example.invalid",
      clockifyParentOrigin: "https://developer.clockify.me",
      databasePath: ":memory:",
      addonKey: "approval-pdf-export",
      tokenEncryptionKeyHex: "99".repeat(32),
      logLevel: "error",
    });
    database = app.db;
    expect(app.close).toBeTypeOf("function");

    await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", resolve));
    expect(app.server.listening).toBe(true);

    await app.close();
    expect(app.server.listening).toBe(false);
    expect(() => app.db.prepare("SELECT 1").get()).toThrow(
      "The database connection is not open",
    );

    // Idempotent: second close does not throw.
    await expect(app.close()).resolves.toBeUndefined();
  });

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

  it("adds browser security headers to icon, static assets, and the health check", async () => {
    const staticDir = new URL("../src/static/", import.meta.url);
    const staticDirExisted = existsSync(staticDir);
    const appJs = new URL("app.js", staticDir);
    const appCss = new URL("app.css", staticDir);
    const jsExisted = existsSync(appJs);
    const cssExisted = existsSync(appCss);

    const app = await createApp({
      port: 8790,
      publicBaseUrl: "https://example.invalid",
      clockifyParentOrigin: "https://developer.clockify.me",
      databasePath: ":memory:",
      addonKey: "approval-pdf-export",
      tokenEncryptionKeyHex: "55".repeat(32),
      logLevel: "error",
    });
    database = app.db;

    try {
      const missingIcon = await app.addon.handle({ method: "GET", path: ICON_PATH, headers: {} });
      const missingJs = await app.addon.handle({ method: "GET", path: STATIC_APP_JS_PATH, headers: {} });
      const missingCss = await app.addon.handle({ method: "GET", path: STATIC_APP_CSS_PATH, headers: {} });
      const missingHealth = await app.addon.handle({ method: "GET", path: "/healthz", headers: {} });

      expect(missingIcon.status).toBe(200);
      expect(missingHealth.status).toBe(200);
      expect(missingJs.status).toBe(500);
      expect(missingCss.status).toBe(500);

      for (const response of [missingIcon, missingJs, missingCss, missingHealth]) {
        expect(response.headers).toMatchObject({
          "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff",
        });
      }

      expect(missingJs.headers).toMatchObject({
        "content-type": "text/plain; charset=utf-8",
      });
      expect(missingCss.headers).toMatchObject({
        "content-type": "text/plain; charset=utf-8",
      });

      if (!staticDirExisted) mkdirSync(staticDir, { recursive: true });
      if (!jsExisted) writeFileSync(appJs, "/* app */", "utf8");
      if (!cssExisted) writeFileSync(appCss, "/* app */", "utf8");

      const icon = await app.addon.handle({ method: "GET", path: ICON_PATH, headers: {} });
      const js = await app.addon.handle({ method: "GET", path: STATIC_APP_JS_PATH, headers: {} });
      const css = await app.addon.handle({ method: "GET", path: STATIC_APP_CSS_PATH, headers: {} });
      const health = await app.addon.handle({ method: "GET", path: "/healthz", headers: {} });

      expect(icon.status).toBe(200);
      expect(js.status).toBe(200);
      expect(css.status).toBe(200);
      expect(health.status).toBe(200);

      for (const response of [icon, js, css, health]) {
        expect(response.headers).toMatchObject({
          "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
          "referrer-policy": "no-referrer",
          "x-content-type-options": "nosniff",
        });
      }

      expect(icon.headers).toMatchObject({
        "content-type": "image/svg+xml",
        "cache-control": "public, max-age=86400",
      });
      expect(js.headers).toMatchObject({
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "no-store",
      });
      expect(css.headers).toMatchObject({
        "content-type": "text/css; charset=utf-8",
        "cache-control": "no-store",
      });
      expect(health.headers).toMatchObject({
        "content-type": "application/json; charset=utf-8",
      });
    } finally {
      if (!jsExisted) rmSync(appJs, { force: true });
      if (!cssExisted) rmSync(appCss, { force: true });
      if (!staticDirExisted) rmSync(staticDir, { recursive: true, force: true });
    }
  });

  it("redacts nested secret fields and JWT values from structured logs", () => {
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const jwt = "eyJhbGciOiJub25lIn0.eyJzdWIiOiJmaXh0dXJlIn0.signature";

    try {
      createLogger("debug").error("nested failure", {
        user: { authToken: "installation-token", notes: `token ${jwt}` },
        scopes: [{ apiKey: "key-1" }, { secret: "key-2" }],
      });

      const line = String(write.mock.calls[0]?.[0]);
      expect(line).not.toContain("installation-token");
      expect(line).not.toContain("key-1");
      expect(line).not.toContain("key-2");
      expect(line).not.toContain(jwt);
      const parsed = JSON.parse(line);
      expect(parsed.user).toEqual({ authToken: "[REDACTED]", notes: "token [REDACTED]" });
      expect(parsed.scopes).toEqual([{ apiKey: "[REDACTED]" }, { secret: "[REDACTED]" }]);
    } finally {
      write.mockRestore();
    }
  });

  it("does not throw when logging circular or BigInt fields", () => {
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    try {
      const fields: Record<string, unknown> = { id: 123n, nested: { value: 456n } };
      fields.self = fields;

      createLogger("debug").error("circular or bigint", fields);

      expect(write).toHaveBeenCalled();
      const line = String(write.mock.calls[0]?.[0]);
      expect(line).toContain("circular or bigint");
      const parsed = JSON.parse(line);
      expect(parsed.message).toBe("circular or bigint");
      expect(parsed.fields).toContain("123n");
      expect(parsed.fields).toContain("[Circular]");
    } finally {
      write.mockRestore();
    }
  });

  it("does not throw and serializes a nested invalid Date as null", () => {
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    try {
      const fields: Record<string, unknown> = {
        user: { createdAt: new Date(NaN), name: "test" },
      };

      expect(() => createLogger("debug").error("invalid date", fields)).not.toThrow();

      const line = String(write.mock.calls[0]?.[0]);
      const parsed = JSON.parse(line);
      expect(parsed.message).toBe("invalid date");
      expect(parsed.user).toEqual({ createdAt: null, name: "test" });
    } finally {
      write.mockRestore();
    }
  });
});
