import { readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { fileURLToPath, URL as NodeURL } from "node:url";
import {
  buildClockifySecurityHeaders,
  createClockifyAesGcmTokenCodec,
  createClockifyHtmlResponse,
  createClockifySignatureParser,
  createValidatedClockifyAddon,
  isClockifyAdminRole,
  wrapClockifyInstallationStoreWithEncryption,
  withClockifyDeletedLifecycleRequest,
  withClockifyInstalledLifecycleRequest,
  withClockifyStatusChangedLifecycleRequest,
  withClockifyVerifiedComponentRequest,
  type ClockifyPublicKeyInput,
} from "@apet97/clockify-addon-sdk/clockify";
import { createNodeHttpAddonServer } from "@apet97/clockify-addon-sdk/adapters/node";
import { defaultExportDependencies, registerExportRoutes } from "./api/routes.js";
import { loadConfig, type AppConfig } from "./config.js";
import { createLogger } from "./log.js";
import {
  buildManifest,
  componentDescriptors,
  ICON_PATH,
  lifecycleDescriptors,
  STATIC_APP_CSS_PATH,
  STATIC_APP_JS_PATH,
} from "./manifest.js";
import {
  createSqliteInstallationStore,
  getInstallationStatus,
  importEncryptionKey,
  openDatabase,
  updateInstallationStatus,
  type PersistedInstallationContext,
} from "./store.js";
import { componentHtml } from "./views.js";

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5" fill="#03a9f4"/><path d="M7 5h8l3 3v11H7z" fill="#fff"/><path d="M15 5v4h4M9 13h7M9 16h5" fill="none" stroke="#03a9f4" stroke-width="1.4"/></svg>`;

function staticText(path: string): string | undefined {
  try {
    return readFileSync(fileURLToPath(new NodeURL(path, import.meta.url)), "utf8");
  } catch {
    return undefined;
  }
}

export interface CreateAppOptions {
  readonly publicKey?: ClockifyPublicKeyInput;
}

// Node folds repeated Authorization headers into the first value before the SDK adapter sees
// them. Restoring the full list lets requireViewer (platform/verify.ts) reject any request that
// carries more than one bearer token instead of silently authenticating with the first.
function restoreRepeatedAuthorizationValues(request: IncomingMessage): void {
  const values: string[] = [];
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    if (request.rawHeaders[index]?.toLowerCase() !== "authorization") continue;
    const value = request.rawHeaders[index + 1];
    if (value !== undefined) values.push(value);
  }
  if (values.length <= 1) return;

  const headers: Record<string, string | string[] | undefined> = request.headers;
  headers.authorization = values;
}

export function createAddonHttpServer(
  addon: Parameters<typeof createNodeHttpAddonServer>[0],
  options: Parameters<typeof createNodeHttpAddonServer>[1] = {},
): ReturnType<typeof createNodeHttpAddonServer> {
  const server = createNodeHttpAddonServer(addon, options);
  server.prependListener("request", restoreRepeatedAuthorizationValues);
  return server;
}

export async function createApp(
  configOverride?: AppConfig,
  options: CreateAppOptions = {},
) {
  const config = configOverride ?? loadConfig();
  const clockifySecurityHeaders = buildClockifySecurityHeaders({
    frameAncestors: [config.clockifyParentOrigin],
  });
  const logger = createLogger(config.logLevel);
  const db = openDatabase(config.databasePath);
  const rawStore = createSqliteInstallationStore(db);
  const key = await importEncryptionKey(config.tokenEncryptionKeyHex);
  const installations = wrapClockifyInstallationStoreWithEncryption(
    rawStore,
    createClockifyAesGcmTokenCodec(key),
    () => logger.error("installation token decode failed"),
  );
  const parser = createClockifySignatureParser(
    config.addonKey,
    options.publicKey === undefined ? {} : { publicKey: options.publicKey },
  );
  const addon = createValidatedClockifyAddon(
    buildManifest({ addonKey: config.addonKey, publicBaseUrl: config.publicBaseUrl }),
    undefined,
    { onError: () => logger.error("add-on handler failed") },
  );
  const server = createAddonHttpServer(addon, {
    onError: () => logger.error("HTTP adapter failed"),
  });

  const lifecycle = lifecycleDescriptors();
  addon.registerLifecycleEvent(
    lifecycle.installed,
    withClockifyInstalledLifecycleRequest(parser, async (_request, payload, claims) => {
      const context: PersistedInstallationContext = {
        ...payload,
        installedAt: Date.now(),
        ...(claims.backendUrl === undefined ? {} : { backendUrl: claims.backendUrl }),
      };
      await installations.save(context);
      logger.info("installation stored");
      return { status: 204 };
    }),
  );
  addon.registerLifecycleEvent(
    lifecycle.statusChanged,
    withClockifyStatusChangedLifecycleRequest(parser, async (_request, payload, claims) => {
      const updated = updateInstallationStatus(
        db,
        claims.workspaceId,
        claims.addonId,
        payload.status,
      );
      logger.info(updated ? "installation status updated" : "status for unknown installation");
      return { status: 204 };
    }),
  );
  addon.registerLifecycleEvent(
    lifecycle.deleted,
    withClockifyDeletedLifecycleRequest(parser, async (_request, _payload, claims) => {
      const result = await installations.delete({
        workspaceId: claims.workspaceId,
        addonId: claims.addonId,
      });
      logger.info("installation deleted", { result });
      return { status: 204 };
    }),
  );

  const componentHandler = withClockifyVerifiedComponentRequest(parser, async (_request, claims) => {
    if (!isClockifyAdminRole(claims.workspaceRole)) {
      return createClockifyHtmlResponse("Admin access is required.", {
        status: 403,
        frameAncestors: [config.clockifyParentOrigin],
      });
    }
    if (!claims.workspaceId || !claims.addonId) {
      return createClockifyHtmlResponse("The component token is incomplete.", {
        status: 401,
        frameAncestors: [config.clockifyParentOrigin],
      });
    }
    if (getInstallationStatus(db, claims.workspaceId, claims.addonId) !== "ACTIVE") {
      return createClockifyHtmlResponse("This add-on installation is not active.", {
        status: 409,
        frameAncestors: [config.clockifyParentOrigin],
      });
    }
    return createClockifyHtmlResponse(
      componentHtml({
        parentOrigin: config.clockifyParentOrigin,
        ...(claims.theme === undefined ? {} : { theme: claims.theme }),
        ...(claims.language === undefined ? {} : { language: claims.language }),
      }),
      {
        frameAncestors: [config.clockifyParentOrigin],
        contentSecurityPolicy: {
          "script-src": ["'self'"],
          "style-src": ["'self'"],
          "connect-src": ["'self'"],
        },
      },
    );
  });
  for (const descriptor of componentDescriptors()) {
    addon.registerComponent(descriptor, componentHandler);
  }

  registerExportRoutes({
    addon,
    parser,
    db,
    installations,
    logger,
    dependencies: defaultExportDependencies,
  });

  addon.registerHandler(ICON_PATH, "GET", async () => ({
    status: 200,
    headers: {
      ...clockifySecurityHeaders,
      "content-type": "image/svg+xml",
      "cache-control": "public, max-age=86400",
    },
    body: ICON,
  }));
  addon.registerHandler(STATIC_APP_JS_PATH, "GET", async () => {
    const body = staticText("./static/app.js");
    return body === undefined
      ? {
          status: 500,
          headers: { ...clockifySecurityHeaders, "content-type": "text/plain; charset=utf-8" },
          body: "Static bundle is missing.",
        }
      : {
          status: 200,
          headers: {
            ...clockifySecurityHeaders,
            "content-type": "text/javascript; charset=utf-8",
            "cache-control": "no-store",
          },
          body,
        };
  });
  addon.registerHandler(STATIC_APP_CSS_PATH, "GET", async () => {
    const body = staticText("./static/app.css");
    return body === undefined
      ? {
          status: 500,
          headers: { ...clockifySecurityHeaders, "content-type": "text/plain; charset=utf-8" },
          body: "Static stylesheet is missing.",
        }
      : {
          status: 200,
          headers: {
            ...clockifySecurityHeaders,
            "content-type": "text/css; charset=utf-8",
            "cache-control": "no-store",
          },
          body,
        };
  });
  addon.registerHandler("/healthz", "GET", async () => {
    try {
      db.prepare("SELECT 1").get();
      return {
        status: 200,
        headers: { ...clockifySecurityHeaders, "content-type": "application/json; charset=utf-8" },
        body: { status: "ok", database: "ok" },
      };
    } catch {
      return {
        status: 500,
        headers: { ...clockifySecurityHeaders, "content-type": "application/json; charset=utf-8" },
        body: { status: "error", database: "error" },
      };
    }
  });

  async function close() {
    try {
      if (server.listening) {
        await new Promise<void>((resolve, reject) => {
          server.close((error) => (error === undefined ? resolve() : reject(error)));
        });
      }
    } finally {
      db.close();
    }
  }

  return { addon, config, db, installations, logger, server, close };
}
