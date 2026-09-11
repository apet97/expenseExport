import { Temporal } from "@js-temporal/polyfill";
import {
  applyClockifyLanguage,
  applyClockifyTheme,
} from "@apet97/clockify-addon-sdk/ui";
import { createExportApi } from "../api.js";
import { setupBridge, type AppBridge } from "../bridge.js";
import { readAuthToken } from "./auth.js";
import { createScreen, installScreenBehavior, populateUsers } from "./screen.js";
import { renderFatal, safeMessage, finishLoading, RELOAD_MESSAGE } from "./messages.js";
import type { AppWindow, BootOptions } from "./types.js";

/** Boots the one-screen iframe application and returns an idempotent bridge disposer. */
export async function boot(options: BootOptions): Promise<() => void> {
  const target = options.window;
  const document = target.document;
  let token: string;
  try {
    token = readAuthToken(target);
  } catch {
    renderFatal(document, RELOAD_MESSAGE);
    return () => undefined;
  }

  const root = document.getElementById("app");
  if (root === null) return () => undefined;

  const parentOrigin = document.body.dataset.parentOrigin?.trim();
  if (parentOrigin === undefined || parentOrigin === "") {
    renderFatal(document, RELOAD_MESSAGE);
    return () => undefined;
  }

  const theme = document.body.dataset.theme === "DARK" ? "DARK" : "DEFAULT";
  applyClockifyTheme(theme, document.documentElement);
  applyClockifyLanguage(document.body.dataset.language, document.documentElement);

  let appBridge: AppBridge;
  try {
    appBridge = (options.bridgeFactory ?? setupBridge)(target, parentOrigin, token);
  } catch {
    renderFatal(document, RELOAD_MESSAGE);
    return () => undefined;
  }

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    target.removeEventListener("pagehide", dispose);
    appBridge.dispose();
  };
  target.addEventListener("pagehide", dispose);

  const screen = createScreen(document, root);
  const api =
    options.apiFactory?.(appBridge.auth) ??
    (options.fetchImpl === undefined
      ? createExportApi(appBridge.auth)
      : createExportApi(appBridge.auth, { fetchImpl: options.fetchImpl }));

  try {
    const response = await api.loadUsers();
    const now = options.now ?? Temporal.Now.instant();
    populateUsers(screen, response, now);
    installScreenBehavior(screen, response, api, appBridge, now);
  } catch (error) {
    const message = safeMessage(error);
    finishLoading(screen);
    screen.status.classList.add("status-error");
    screen.status.textContent = message;
    screen.timesheetButton.disabled = true;
    screen.expenseButton.disabled = true;
    appBridge.bridge.showToast("error", message);
  }

  return dispose;
}
