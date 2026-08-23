// @vitest-environment happy-dom

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Temporal } from "@js-temporal/polyfill";
import type {
  Element as HappyElement,
  HTMLAnchorElement as HappyAnchorElement,
  HTMLButtonElement as HappyButtonElement,
  HTMLFormElement as HappyFormElement,
  HTMLElement as HappyHTMLElement,
  HTMLInputElement as HappyInputElement,
  HTMLSelectElement as HappySelectElement,
} from "happy-dom";
import type {
  ClockifyBridge,
  ClockifyBrowserWindow,
} from "@apet97/clockify-addon-sdk/ui";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

type WeekStart =
  | "MONDAY"
  | "TUESDAY"
  | "WEDNESDAY"
  | "THURSDAY"
  | "FRIDAY"
  | "SATURDAY"
  | "SUNDAY";
type DatePreset = "this-week" | "last-week" | "this-month" | "last-month" | "custom";
interface ExportUser {
  readonly id: string;
  readonly name: string;
  readonly timeZone: string;
  readonly weekStart: WeekStart;
}
interface UsersResponse {
  readonly viewerUserId: string;
  readonly users: readonly ExportUser[];
  readonly capabilities: { readonly approvals: boolean; readonly expenses: boolean };
}
interface ExportSelection {
  readonly userId: string;
  readonly startDate: string;
  readonly endDate: string;
}
interface TokenAuthorityHandle {
  getToken(): string;
  refresh(): Promise<string | undefined>;
  dispose(): void;
}
interface AppBridge {
  readonly bridge: ClockifyBridge;
  readonly auth: TokenAuthorityHandle;
  dispose(): void;
}
interface ExportApi {
  loadUsers(): Promise<UsersResponse>;
  downloadTimesheet(selection: ExportSelection): Promise<string>;
  downloadExpenses(selection: ExportSelection): Promise<string>;
}

type Element = HappyElement;
type HTMLElement = HappyHTMLElement;
type HTMLFormElement = HappyFormElement;
type HTMLSelectElement = HappySelectElement;
type HTMLInputElement = HappyInputElement;
type HTMLButtonElement = HappyButtonElement;
type HTMLAnchorElement = HappyAnchorElement;
declare const window: any;
declare const document: any;
declare const HTMLAnchorElement: { readonly prototype: HTMLAnchorElement };

let RELOAD_MESSAGE: string;
let REQUEST_FAILED_MESSAGE: string;
let ExportApiError: new (message: string, status?: number, code?: string) => Error;
let boot: (options: Record<string, unknown>) => Promise<() => void>;
let readAuthToken: (target: {
  readonly location: { readonly href: string };
  readonly history: {
    replaceState(data: unknown, unused: string, url?: string | URL | null): void;
  };
}) => string;
let resolvePreset: (
  preset: Exclude<DatePreset, "custom">,
  user: ExportUser,
  now?: Temporal.Instant,
) => { readonly startDate: string; readonly endDate: string };
let createExportApi: (auth: TokenAuthorityHandle, options?: Record<string, unknown>) => ExportApi;
let normalizeMediaType: (value: string | null) => string;
let parseUsersResponse: (value: unknown) => UsersResponse;
let resolveDownloadFilename: (value: string | null, fallback: string) => string;
let safeDownloadFallback: (kind: "timesheet" | "expenses", value: ExportSelection) => string;
let createTokenAuthority: (
  bridge: ClockifyBridge,
  initialToken: string,
) => TokenAuthorityHandle;
let setupBridge: (
  target: ClockifyBrowserWindow,
  parentOrigin: string,
  initialToken: string,
) => AppBridge;
let formatDateRange: (
  startDate: string,
  endDate: string,
  locale: string,
) => string | undefined;

beforeAll(async () => {
  const appPath = "../src/ui/" + "app.js";
  const apiPath = "../src/ui/" + "api.js";
  const bridgePath = "../src/ui/" + "bridge.js";
  const formatPath = "../src/ui/" + "format.js";
  const appModule = (await import(/* @vite-ignore */ appPath)) as Record<string, any>;
  const apiModule = (await import(/* @vite-ignore */ apiPath)) as Record<string, any>;
  const bridgeModule = (await import(/* @vite-ignore */ bridgePath)) as Record<string, any>;
  const formatModule = (await import(/* @vite-ignore */ formatPath)) as Record<string, any>;
  formatDateRange = formatModule.formatDateRange;
  boot = appModule.boot;
  readAuthToken = appModule.readAuthToken;
  resolvePreset = appModule.resolvePreset;
  RELOAD_MESSAGE = apiModule.RELOAD_MESSAGE;
  REQUEST_FAILED_MESSAGE = apiModule.REQUEST_FAILED_MESSAGE;
  ExportApiError = apiModule.ExportApiError;
  createExportApi = apiModule.createExportApi;
  normalizeMediaType = apiModule.normalizeMediaType;
  parseUsersResponse = apiModule.parseUsersResponse;
  resolveDownloadFilename = apiModule.resolveDownloadFilename;
  safeDownloadFallback = apiModule.safeDownloadFallback;
  createTokenAuthority = bridgeModule.createTokenAuthority;
  setupBridge = bridgeModule.setupBridge;
});

const PARENT_ORIGIN = "https://developer.clockify.me";
const FIXED_NOW = Temporal.Instant.from("2026-03-01T00:30:00Z");
const SELECTION: ExportSelection = {
  userId: "user-1",
  startDate: "2026-02-01",
  endDate: "2026-02-28",
};

const MONDAY_USER: ExportUser = {
  id: "user-1",
  name: "Ana Markovic",
  timeZone: "America/New_York",
  weekStart: "MONDAY",
};

const SUNDAY_USER: ExportUser = {
  id: "user-2",
  name: "Kenji Sato",
  timeZone: "Asia/Tokyo",
  weekStart: "SUNDAY",
};

const USERS_RESPONSE: UsersResponse = {
  viewerUserId: MONDAY_USER.id,
  users: [MONDAY_USER, SUNDAY_USER],
  capabilities: { approvals: true, expenses: true },
};

interface BridgeDouble {
  readonly bridge: ClockifyBridge;
  readonly emit: (value: unknown) => void;
  readonly refreshAddonToken: Mock;
  readonly showToast: Mock;
  readonly unsubscribe: Mock;
}

function bridgeDouble(): BridgeDouble {
  let handler: ((value: unknown) => void) | undefined;
  const unsubscribe = vi.fn(() => {
    handler = undefined;
  });
  const refreshAddonToken = vi.fn();
  const showToast = vi.fn();
  const bridge: ClockifyBridge = {
    subscribe: vi.fn((_title, next) => {
      handler = next;
      return unsubscribe;
    }),
    dispatch: vi.fn(),
    refreshAddonToken,
    preview: vi.fn(),
    navigate: vi.fn(),
    showToast,
    dispose: vi.fn(),
  };
  return {
    bridge,
    emit: (value) => handler?.(value),
    refreshAddonToken,
    showToast,
    unsubscribe,
  };
}

function tokenAuthority(initial = "initial-token"): TokenAuthorityHandle {
  let token = initial;
  return {
    getToken: () => token,
    refresh: vi.fn(async () => {
      token = "refreshed-token";
      return token;
    }),
    dispose: vi.fn(),
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function pdfResponse(
  disposition?: string,
  contentType = "application/pdf; charset=binary",
): Response {
  const headers = new Headers({ "content-type": contentType });
  if (disposition !== undefined) headers.set("content-disposition", disposition);
  return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), { headers });
}

function setLocation(path: string): void {
  window.history.replaceState(null, "", path);
}

function mountAppShell(options: {
  readonly parentOrigin?: string;
  readonly theme?: string;
  readonly language?: string;
} = {}): HTMLElement {
  document.body.textContent = "";
  document.body.dataset.parentOrigin = options.parentOrigin ?? PARENT_ORIGIN;
  document.body.dataset.theme = options.theme ?? "DEFAULT";
  document.body.dataset.language = options.language ?? "EN";
  const app = document.createElement("main");
  app.id = "app";
  document.body.append(app);
  return app;
}

function element<T extends Element = HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`Missing test element #${id}.`);
  return found as unknown as T;
}

async function settle(): Promise<void> {
  for (let count = 0; count < 8; count += 1) await Promise.resolve();
}

function appDoubles(response: UsersResponse = USERS_RESPONSE): {
  readonly appBridge: AppBridge;
  readonly bridge: ClockifyBridge;
  readonly api: ExportApi;
  readonly loadUsers: Mock;
  readonly downloadTimesheet: Mock;
  readonly downloadExpenses: Mock;
  readonly dispose: Mock;
} {
  const bridge = bridgeDouble().bridge;
  const auth = tokenAuthority();
  const dispose = vi.fn(() => {
    auth.dispose();
    bridge.dispose();
  });
  const appBridge: AppBridge = { bridge, auth, dispose };
  const loadUsers = vi.fn(async () => response);
  const downloadTimesheet = vi.fn(async () => "timesheet.pdf");
  const downloadExpenses = vi.fn(async () => "expenses.pdf");
  return {
    appBridge,
    bridge,
    api: { loadUsers, downloadTimesheet, downloadExpenses },
    loadUsers,
    downloadTimesheet,
    downloadExpenses,
    dispose,
  };
}

async function bootWith(
  doubles: ReturnType<typeof appDoubles>,
  path = "/component/sidebar?auth_token=initial-token&keep=1#section",
): Promise<() => void> {
  mountAppShell();
  setLocation(path);
  return boot({
    window,
    now: FIXED_NOW,
    bridgeFactory: vi.fn(() => doubles.appBridge),
    apiFactory: vi.fn(() => doubles.api),
  });
}

beforeEach(() => {
  document.body.textContent = "";
  document.documentElement.lang = "en";
  setLocation("/");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("secure token boot", () => {
  it("captures the only token before cleanup and preserves the remaining query and hash", () => {
    const location = {
      href: "https://addon.example/component/sidebar?keep=one&auth_token=secret-token&keep=two#frag",
    };
    const replaceState = vi.fn((_data: unknown, _unused: string, value?: string | URL | null) => {
      location.href = new URL(String(value), "https://addon.example").href;
    });

    expect(readAuthToken({ location, history: { replaceState } })).toBe("secret-token");
    expect(replaceState).toHaveBeenCalledWith(
      null,
      "",
      "/component/sidebar?keep=one&keep=two#frag",
    );
    expect(location.href).not.toContain("auth_token");
  });

  it.each([
    ["missing", "https://addon.example/component?keep=1", "/component?keep=1"],
    [
      "repeated",
      "https://addon.example/component?auth_token=one&keep=1&auth_token=two#frag",
      "/component?keep=1#frag",
    ],
    ["blank", "https://addon.example/component?auth_token=%20%20&keep=1", "/component?keep=1"],
  ])("fails closed for a %s token and removes all token parameters", (_label, href, cleaned) => {
    const replaceState = vi.fn();
    expect(() =>
      readAuthToken({ location: { href }, history: { replaceState } }),
    ).toThrow(RELOAD_MESSAGE);
    expect(replaceState).toHaveBeenCalledWith(null, "", cleaned);
    expect(String(replaceState.mock.calls[0]?.[2])).not.toContain("auth_token");
  });

  it("cleans the URL before bridge creation, API creation, and the first API call", async () => {
    const doubles = appDoubles();
    const observedUrls: string[] = [];
    doubles.loadUsers.mockImplementation(async () => {
      observedUrls.push(`load:${window.location.pathname}${window.location.search}${window.location.hash}`);
      return USERS_RESPONSE;
    });
    mountAppShell();
    setLocation("/component/sidebar?keep=one&auth_token=captured-token&keep=two#frag");
    const bridgeFactory = vi.fn(
      (_target: unknown, parentOrigin: string, initialToken: string) => {
        observedUrls.push(
          `bridge:${window.location.pathname}${window.location.search}${window.location.hash}`,
        );
        expect(parentOrigin).toBe(PARENT_ORIGIN);
        expect(initialToken).toBe("captured-token");
        return doubles.appBridge;
      },
    );
    const apiFactory = vi.fn(() => {
      observedUrls.push(`api:${window.location.pathname}${window.location.search}${window.location.hash}`);
      return doubles.api;
    });

    const dispose = await boot({
      window,
      now: FIXED_NOW,
      bridgeFactory,
      apiFactory,
    });

    expect(observedUrls).toEqual([
      "bridge:/component/sidebar?keep=one&keep=two#frag",
      "api:/component/sidebar?keep=one&keep=two#frag",
      "load:/component/sidebar?keep=one&keep=two#frag",
    ]);
    expect(window.location.href).not.toContain("auth_token");
    dispose();
  });

  it.each([
    ["missing", "/component/sidebar?keep=1#frag"],
    ["repeated", "/component/sidebar?auth_token=one&keep=1&auth_token=two#frag"],
    ["blank", "/component/sidebar?auth_token=%20%20&keep=1#frag"],
  ])("renders the exact reload text when boot receives a %s token", async (_label, path) => {
    mountAppShell();
    setLocation(path);
    const bridgeFactory = vi.fn();

    await boot({ window, now: FIXED_NOW, bridgeFactory });

    expect(element("app").textContent).toBe(RELOAD_MESSAGE);
    expect(window.location.href).not.toContain("auth_token");
    expect(bridgeFactory).not.toHaveBeenCalled();
  });
});

describe("in-memory token authority", () => {
  it("updates only from a nonblank refresh reply and refreshes proactively every 25 minutes", () => {
    vi.useFakeTimers();
    const double = bridgeDouble();
    const auth = createTokenAuthority(double.bridge, "initial-token");

    expect(auth.getToken()).toBe("initial-token");
    double.emit("");
    double.emit({ token: "not-a-string" });
    expect(auth.getToken()).toBe("initial-token");
    double.emit("next-token");
    expect(auth.getToken()).toBe("next-token");

    vi.advanceTimersByTime(25 * 60 * 1_000 - 1);
    expect(double.refreshAddonToken).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(double.refreshAddonToken).toHaveBeenCalledOnce();

    auth.dispose();
    vi.advanceTimersByTime(25 * 60 * 1_000);
    expect(double.refreshAddonToken).toHaveBeenCalledOnce();
    expect(double.unsubscribe).toHaveBeenCalledOnce();
  });

  it("waits for an on-demand token reply and fails closed after five seconds", async () => {
    vi.useFakeTimers();
    const double = bridgeDouble();
    const auth = createTokenAuthority(double.bridge, "initial-token");

    const refreshed = auth.refresh();
    expect(double.refreshAddonToken).toHaveBeenCalledOnce();
    double.emit("fresh-token");
    await expect(refreshed).resolves.toBe("fresh-token");

    const timeout = auth.refresh();
    await vi.advanceTimersByTimeAsync(4_999);
    let settled = false;
    void timeout.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(timeout).resolves.toBeUndefined();
    auth.dispose();
  });

  it("accepts refresh messages only from the exact parent origin and source", async () => {
    vi.useFakeTimers();
    const listeners = new Set<
      (event: { readonly origin: string; readonly source: unknown; readonly data: unknown }) => void
    >();
    const parent = { postMessage: vi.fn() };
    const browserWindow: ClockifyBrowserWindow = {
      parent,
      addEventListener: (_name, listener) => listeners.add(listener),
      removeEventListener: (_name, listener) => listeners.delete(listener),
    };
    const appBridge = setupBridge(browserWindow, PARENT_ORIGIN, "initial-token");
    const pending = appBridge.auth.refresh();
    const deliver = (origin: string, source: unknown, body: string): void => {
      for (const listener of listeners) {
        listener({ origin, source, data: { title: "refreshAddonToken", body } });
      }
    };

    deliver("https://attacker.invalid", parent, "attacker-token");
    deliver(PARENT_ORIGIN, {}, "wrong-source-token");
    expect(appBridge.auth.getToken()).toBe("initial-token");
    deliver(PARENT_ORIGIN, parent, "trusted-token");
    await expect(pending).resolves.toBe("trusted-token");

    appBridge.dispose();
    expect(listeners.size).toBe(0);
  });
});

describe("API response validation and authorization", () => {
  it.each([
    ["Application/JSON ; charset=utf-8", "application/json"],
    [" application/pdf;charset=binary ", "application/pdf"],
    [null, ""],
  ])("normalizes media type %j", (value, expected) => {
    expect(normalizeMediaType(value)).toBe(expected);
  });

  it("accepts only the exact users response shape", () => {
    expect(parseUsersResponse(USERS_RESPONSE)).toEqual(USERS_RESPONSE);
    expect(() => parseUsersResponse({ ...USERS_RESPONSE, unexpected: true })).toThrow(
      REQUEST_FAILED_MESSAGE,
    );
    expect(() =>
      parseUsersResponse({
        ...USERS_RESPONSE,
        users: [{ ...MONDAY_USER, weekStart: "FUNDAY" }],
      }),
    ).toThrow(REQUEST_FAILED_MESSAGE);
    expect(() =>
      parseUsersResponse({
        ...USERS_RESPONSE,
        capabilities: { approvals: "yes", expenses: true },
      }),
    ).toThrow(REQUEST_FAILED_MESSAGE);
  });

  it("uses a relative no-store request with exactly one Authorization header", async () => {
    const auth = tokenAuthority();
    const fetchImpl = vi.fn(async () => jsonResponse(USERS_RESPONSE));
    const api = createExportApi(auth, { fetchImpl });

    await expect(api.loadUsers()).resolves.toEqual(USERS_RESPONSE);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledWith("/api/users", {
      method: "GET",
      cache: "no-store",
      headers: { Authorization: "Bearer initial-token" },
    });
  });

  it("preserves the default browser fetch receiver for the users request", async () => {
    let receiver: unknown;
    const defaultFetch = vi.fn(function (this: unknown): Promise<Response> {
      receiver = this;
      if (receiver !== globalThis) throw new TypeError("Illegal invocation");
      return Promise.resolve(jsonResponse(USERS_RESPONSE));
    });
    vi.stubGlobal("fetch", defaultFetch);

    await expect(createExportApi(tokenAuthority()).loadUsers()).resolves.toEqual(USERS_RESPONSE);
    expect(receiver).toBe(globalThis);
    expect(defaultFetch).toHaveBeenCalledWith("/api/users", {
      method: "GET",
      cache: "no-store",
      headers: { Authorization: "Bearer initial-token" },
    });
  });

  it("refreshes and retries exactly once on the first 401", async () => {
    let current = "old-token";
    const auth: TokenAuthorityHandle = {
      getToken: () => current,
      refresh: vi.fn(async () => {
        current = "new-token";
        return current;
      }),
      dispose: vi.fn(),
    };
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ code: "UNAUTHORIZED", error: "Authentication is required." }, 401))
      .mockResolvedValueOnce(jsonResponse(USERS_RESPONSE));

    await expect(createExportApi(auth, { fetchImpl }).loadUsers()).resolves.toEqual(USERS_RESPONSE);
    expect(auth.refresh).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls.map((call) => call[1]?.headers)).toEqual([
      { Authorization: "Bearer old-token" },
      { Authorization: "Bearer new-token" },
    ]);
  });

  it.each(["second 401", "failed refresh"])("uses the reload error after a %s", async (scenario) => {
    const auth = tokenAuthority();
    if (scenario === "failed refresh") {
      vi.mocked(auth.refresh).mockResolvedValueOnce(undefined);
    }
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ code: "UNAUTHORIZED", error: "Authentication is required." }, 401),
    );

    await expect(createExportApi(auth, { fetchImpl }).loadUsers()).rejects.toMatchObject({
      name: "ExportApiError",
      message: RELOAD_MESSAGE,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(scenario === "second 401" ? 2 : 1);
    expect(auth.refresh).toHaveBeenCalledOnce();
  });

  it("does not retry other failures and never exposes malformed response bodies", async () => {
    const auth = tokenAuthority();
    const fetchImpl = vi.fn(async () =>
      new Response("<script>secret upstream detail</script>", {
        status: 500,
        headers: { "content-type": "text/html" },
      }),
    );

    await expect(createExportApi(auth, { fetchImpl }).loadUsers()).rejects.toMatchObject({
      message: REQUEST_FAILED_MESSAGE,
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(auth.refresh).not.toHaveBeenCalled();
  });

  it("rejects malformed successful JSON", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ viewerUserId: 42, users: [] }));
    await expect(
      createExportApi(tokenAuthority(), { fetchImpl }).loadUsers(),
    ).rejects.toMatchObject({ message: REQUEST_FAILED_MESSAGE });
  });
});

describe("PDF filename and download contract", () => {
  const fallback = "timesheet-2026-02-01-to-2026-02-28.pdf";

  it("builds the exact safe fallback", () => {
    expect(safeDownloadFallback("timesheet", SELECTION)).toBe(fallback);
    expect(safeDownloadFallback("expenses", SELECTION)).toBe(
      "expenses-2026-02-01-to-2026-02-28.pdf",
    );
  });

  it.each([
    [
      "valid UTF-8 filename* before ASCII",
      "attachment; filename=ascii.pdf; filename*=UTF-8''timesheet-%C5%BDeljko.pdf",
      "timesheet-Željko.pdf",
    ],
    ["quoted ASCII", 'attachment; filename="quoted report.pdf"', "quoted report.pdf"],
    ["unquoted ASCII", "attachment; filename=plain-report.pdf", "plain-report.pdf"],
    ["missing", null, fallback],
    [
      "invalid UTF-8 falls through to ASCII",
      "attachment; filename=fallback.pdf; filename*=UTF-8''bad%FF.pdf",
      "fallback.pdf",
    ],
  ])("resolves a %s download name", (_label, value, expected) => {
    expect(resolveDownloadFilename(value, fallback)).toBe(expected);
  });

  it.each([
    ["control", "attachment; filename*=UTF-8''bad%0Aname.pdf"],
    ["slash", 'attachment; filename="folder/report.pdf"'],
    ["backslash", 'attachment; filename="folder\\report.pdf"'],
    ["dot", 'attachment; filename="."'],
    ["dot dot", 'attachment; filename=".."'],
    ["wrong suffix", 'attachment; filename="report.txt"'],
    ["non-ASCII legacy filename", 'attachment; filename="résumé.pdf"'],
  ])("rejects a %s filename", (_label, value) => {
    expect(resolveDownloadFilename(value, fallback)).toBe(fallback);
  });

  it("requires PDF media, appends/clicks/removes one anchor, and revokes after 1,000 ms", async () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn(() => "blob:download-1");
    const revokeObjectURL = vi.fn();
    let attachedAtClick = false;
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        attachedAtClick = document.body.contains(this);
      });
    const fetchImpl = vi.fn(async () =>
      pdfResponse("attachment; filename*=UTF-8''timesheet-%C5%BDeljko.pdf"),
    );
    const api = createExportApi(tokenAuthority(), {
      fetchImpl,
      document,
      url: { createObjectURL, revokeObjectURL },
      setTimeoutImpl: setTimeout,
    });

    await api.downloadTimesheet(SELECTION);
    expect(fetchImpl).toHaveBeenCalledWith("/api/export/timesheet", {
      method: "POST",
      cache: "no-store",
      headers: {
        Authorization: "Bearer initial-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(SELECTION),
    });
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect(attachedAtClick).toBe(true);
    expect(document.querySelector('a[download="timesheet-Željko.pdf"]')).toBeNull();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(999);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:download-1");
  });

  it("resolves the served download filename to the caller", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const fetchImpl = vi.fn(async () =>
      pdfResponse("attachment; filename*=UTF-8''timesheet-%C5%BDeljko.pdf"),
    );
    const api = createExportApi(tokenAuthority(), {
      fetchImpl,
      document,
      url: { createObjectURL: vi.fn(() => "blob:download-2"), revokeObjectURL: vi.fn() },
      setTimeoutImpl: vi.fn(),
    });

    await expect(api.downloadTimesheet(SELECTION)).resolves.toBe("timesheet-Željko.pdf");
  });

  it("rejects a non-PDF success before creating a download", async () => {
    const createObjectURL = vi.fn();
    const fetchImpl = vi.fn(async () => pdfResponse(undefined, "text/html"));
    const api = createExportApi(tokenAuthority(), {
      fetchImpl,
      document,
      url: { createObjectURL, revokeObjectURL: vi.fn() },
    });

    await expect(api.downloadTimesheet(SELECTION)).rejects.toMatchObject({
      message: REQUEST_FAILED_MESSAGE,
    });
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(document.querySelector("a")).toBeNull();
  });
});

describe("calendar presets", () => {
  const cases: readonly [
    string,
    ExportUser,
    Exclude<DatePreset, "custom">,
    string,
    string,
  ][] = [
    ["New York Monday this week", MONDAY_USER, "this-week", "2026-02-23", "2026-03-01"],
    ["New York Monday last week", MONDAY_USER, "last-week", "2026-02-16", "2026-02-22"],
    ["New York Monday this month", MONDAY_USER, "this-month", "2026-02-01", "2026-02-28"],
    ["New York Monday last month", MONDAY_USER, "last-month", "2026-01-01", "2026-01-31"],
    [
      "New York Sunday this week",
      { ...MONDAY_USER, weekStart: "SUNDAY" },
      "this-week",
      "2026-02-22",
      "2026-02-28",
    ],
    [
      "New York Sunday last week",
      { ...MONDAY_USER, weekStart: "SUNDAY" },
      "last-week",
      "2026-02-15",
      "2026-02-21",
    ],
    [
      "New York Sunday this month",
      { ...MONDAY_USER, weekStart: "SUNDAY" },
      "this-month",
      "2026-02-01",
      "2026-02-28",
    ],
    [
      "New York Sunday last month",
      { ...MONDAY_USER, weekStart: "SUNDAY" },
      "last-month",
      "2026-01-01",
      "2026-01-31",
    ],
    [
      "Tokyo Monday this week",
      { ...SUNDAY_USER, weekStart: "MONDAY" },
      "this-week",
      "2026-02-23",
      "2026-03-01",
    ],
    [
      "Tokyo Monday last week",
      { ...SUNDAY_USER, weekStart: "MONDAY" },
      "last-week",
      "2026-02-16",
      "2026-02-22",
    ],
    [
      "Tokyo Monday this month",
      { ...SUNDAY_USER, weekStart: "MONDAY" },
      "this-month",
      "2026-03-01",
      "2026-03-31",
    ],
    [
      "Tokyo Monday last month",
      { ...SUNDAY_USER, weekStart: "MONDAY" },
      "last-month",
      "2026-02-01",
      "2026-02-28",
    ],
    ["Tokyo Sunday this week", SUNDAY_USER, "this-week", "2026-03-01", "2026-03-07"],
    ["Tokyo Sunday last week", SUNDAY_USER, "last-week", "2026-02-22", "2026-02-28"],
    ["Tokyo Sunday this month", SUNDAY_USER, "this-month", "2026-03-01", "2026-03-31"],
    ["Tokyo Sunday last month", SUNDAY_USER, "last-month", "2026-02-01", "2026-02-28"],
  ];

  it.each(cases)("resolves %s", (_label, user, preset, startDate, endDate) => {
    expect(resolvePreset(preset, user, FIXED_NOW)).toEqual({ startDate, endDate });
  });
});

describe("date range formatting", () => {
  it("formats an inclusive range with medium dates in the requested locale", () => {
    expect(formatDateRange("2026-02-23", "2026-03-01", "en")).toBe(
      "Feb 23, 2026 – Mar 1, 2026",
    );
  });

  it("returns undefined when either date is invalid", () => {
    expect(formatDateRange("", "2026-03-01", "en")).toBeUndefined();
    expect(formatDateRange("2026-02-23", "not-a-date", "en")).toBeUndefined();
  });

  it("falls back to English for an invalid locale tag", () => {
    expect(formatDateRange("2026-02-23", "2026-03-01", "invalid locale!!")).toBe(
      "Feb 23, 2026 – Mar 1, 2026",
    );
  });
});

describe("one-screen behavior", () => {
  it("selects the viewer, falls back to the first user, and handles an empty directory", async () => {
    const viewer = appDoubles();
    const disposeViewer = await bootWith(viewer);
    expect(element<HTMLSelectElement>("user-select").value).toBe(MONDAY_USER.id);
    expect(viewer.loadUsers).toHaveBeenCalledOnce();
    disposeViewer();

    const fallback = appDoubles({ ...USERS_RESPONSE, viewerUserId: "not-present" });
    const disposeFallback = await bootWith(fallback);
    expect(element<HTMLSelectElement>("user-select").value).toBe(MONDAY_USER.id);
    disposeFallback();

    const empty = appDoubles({ ...USERS_RESPONSE, users: [] });
    const disposeEmpty = await bootWith(empty);
    expect(document.body.textContent).toContain("No workspace users are available.");
    expect(element<HTMLButtonElement>("timesheet-button").disabled).toBe(true);
    expect(element<HTMLButtonElement>("expense-button").disabled).toBe(true);
    disposeEmpty();
  });

  it("recalculates a non-Custom preset on user change and preserves Custom dates", async () => {
    const doubles = appDoubles();
    const dispose = await bootWith(doubles);
    const user = element<HTMLSelectElement>("user-select");
    const preset = element<HTMLSelectElement>("preset-select");
    const start = element<HTMLInputElement>("start-date");
    const end = element<HTMLInputElement>("end-date");

    expect(preset.value).toBe("this-week");
    expect([start.value, end.value]).toEqual(["2026-02-23", "2026-03-01"]);
    user.value = SUNDAY_USER.id;
    user.dispatchEvent(new window.Event("change"));
    expect([start.value, end.value]).toEqual(["2026-03-01", "2026-03-07"]);

    preset.value = "custom";
    preset.dispatchEvent(new window.Event("change"));
    start.value = "2025-12-20";
    end.value = "2025-12-25";
    user.value = MONDAY_USER.id;
    user.dispatchEvent(new window.Event("change"));
    expect([start.value, end.value]).toEqual(["2025-12-20", "2025-12-25"]);
    dispose();
  });

  it("shows capability notices and disables only the unavailable expense export", async () => {
    const doubles = appDoubles({
      ...USERS_RESPONSE,
      capabilities: { approvals: false, expenses: false },
    });
    const dispose = await bootWith(doubles);

    expect(element("approval-notice").textContent).toBe(
      "Approval context is unavailable because Approvals is not enabled.",
    );
    expect(element("expense-notice").textContent).toBe(
      "Expenses is not enabled for this workspace.",
    );
    expect(element<HTMLButtonElement>("timesheet-button").disabled).toBe(false);
    expect(element<HTMLButtonElement>("expense-button").disabled).toBe(true);
    dispose();
  });

  it("cleans up busy state and reports a safe error with showToast", async () => {
    let rejectExport: ((error: Error) => void) | undefined;
    const doubles = appDoubles();
    doubles.downloadTimesheet.mockImplementation(
      () =>
        new Promise<string>((_resolve, reject) => {
          rejectExport = reject;
        }),
    );
    const dispose = await bootWith(doubles);
    const form = document.querySelector("form.card") as HTMLFormElement | null;
    expect(form).not.toBeNull();
    const timesheet = element<HTMLButtonElement>("timesheet-button");
    const expense = element<HTMLButtonElement>("expense-button");

    timesheet.click();
    await settle();
    expect(doubles.downloadTimesheet).toHaveBeenCalledWith({
      userId: MONDAY_USER.id,
      startDate: "2026-02-23",
      endDate: "2026-03-01",
    });
    expect(timesheet.disabled).toBe(true);
    expect(expense.disabled).toBe(true);
    expect(form!.getAttribute("aria-busy")).toBe("true");
    expect(element("status").textContent).not.toBe("");

    rejectExport?.(new ExportApiError("The request failed."));
    await settle();
    expect(timesheet.disabled).toBe(false);
    expect(expense.disabled).toBe(false);
    expect(form!.getAttribute("aria-busy")).toBe("false");
    expect(doubles.bridge.showToast).toHaveBeenCalledWith("error", "The request failed.");
    dispose();
  });

  it("shows a localized date range that follows preset, user, and custom input changes", async () => {
    const doubles = appDoubles();
    const dispose = await bootWith(doubles);
    const range = element("date-range-display");
    expect(range.hidden).toBe(false);
    expect(range.textContent).toBe("Feb 23, 2026 – Mar 1, 2026");

    const user = element<HTMLSelectElement>("user-select");
    user.value = SUNDAY_USER.id;
    user.dispatchEvent(new window.Event("change"));
    expect(range.textContent).toBe("Mar 1, 2026 – Mar 7, 2026");

    const preset = element<HTMLSelectElement>("preset-select");
    preset.value = "custom";
    preset.dispatchEvent(new window.Event("change"));
    const start = element<HTMLInputElement>("start-date");
    const end = element<HTMLInputElement>("end-date");
    start.value = "2025-12-20";
    start.dispatchEvent(new window.Event("input"));
    end.value = "2025-12-25";
    end.dispatchEvent(new window.Event("input"));
    expect(range.textContent).toBe("Dec 20, 2025 – Dec 25, 2025");
    dispose();
  });

  it("flags an invalid custom range inline and disables exports until corrected", async () => {
    const doubles = appDoubles();
    const dispose = await bootWith(doubles);
    const preset = element<HTMLSelectElement>("preset-select");
    preset.value = "custom";
    preset.dispatchEvent(new window.Event("change"));
    const start = element<HTMLInputElement>("start-date");
    const end = element<HTMLInputElement>("end-date");
    start.value = "2026-03-10";
    start.dispatchEvent(new window.Event("input"));
    end.value = "2026-03-01";
    end.dispatchEvent(new window.Event("input"));

    const dateError = element("date-error");
    expect(dateError.hidden).toBe(false);
    expect(dateError.textContent).toBe("Select a valid inclusive date range.");
    expect(element("date-range-display").hidden).toBe(true);
    expect(element<HTMLButtonElement>("timesheet-button").disabled).toBe(true);
    expect(element<HTMLButtonElement>("expense-button").disabled).toBe(true);
    expect(start.getAttribute("aria-invalid")).toBe("true");
    expect(end.getAttribute("aria-describedby")).toBe("date-error");

    end.value = "2026-03-20";
    end.dispatchEvent(new window.Event("input"));
    expect(dateError.hidden).toBe(true);
    expect(element("date-range-display").hidden).toBe(false);
    expect(element<HTMLButtonElement>("timesheet-button").disabled).toBe(false);
    expect(element<HTMLButtonElement>("expense-button").disabled).toBe(false);
    expect(start.getAttribute("aria-invalid")).toBeNull();
    dispose();
  });

  it("keeps the expense export disabled after date correction when the capability is unavailable", async () => {
    const doubles = appDoubles({
      ...USERS_RESPONSE,
      capabilities: { approvals: true, expenses: false },
    });
    const dispose = await bootWith(doubles);
    const preset = element<HTMLSelectElement>("preset-select");
    preset.value = "custom";
    preset.dispatchEvent(new window.Event("change"));
    const end = element<HTMLInputElement>("end-date");
    end.value = "2020-01-01";
    end.dispatchEvent(new window.Event("input"));
    expect(element<HTMLButtonElement>("timesheet-button").disabled).toBe(true);

    end.value = "2026-03-10";
    end.dispatchEvent(new window.Event("input"));
    expect(element<HTMLButtonElement>("timesheet-button").disabled).toBe(false);
    expect(element<HTMLButtonElement>("expense-button").disabled).toBe(true);
    dispose();
  });

  it("shows a spinner while exporting and names the downloaded file on success", async () => {
    const doubles = appDoubles();
    let resolveExport: ((value: string) => void) | undefined;
    doubles.downloadTimesheet.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveExport = resolve;
        }),
    );
    const dispose = await bootWith(doubles);
    const timesheet = element<HTMLButtonElement>("timesheet-button");
    timesheet.click();
    await settle();
    expect(timesheet.classList.contains("is-loading")).toBe(true);
    expect(timesheet.textContent).toBe("Preparing…");

    resolveExport?.("timesheet-2026.pdf");
    await settle();
    expect(timesheet.classList.contains("is-loading")).toBe(false);
    expect(timesheet.textContent).toBe("Download timesheet PDF");
    expect(element("status").textContent).toBe("Downloaded timesheet-2026.pdf.");

    element<HTMLButtonElement>("expense-button").click();
    await settle();
    expect(element("status").textContent).toBe("Downloaded expenses.pdf.");
    dispose();
  });

  it("offers a retry after a failed export and hides the banner during the retry", async () => {
    const doubles = appDoubles();
    doubles.downloadTimesheet.mockRejectedValueOnce(
      new ExportApiError("The request failed."),
    );
    let resolveRetry: ((value: string) => void) | undefined;
    doubles.downloadTimesheet.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveRetry = resolve;
        }),
    );
    const dispose = await bootWith(doubles);
    element<HTMLButtonElement>("timesheet-button").click();
    await settle();
    const banner = element("export-error");
    expect(banner.hidden).toBe(false);
    expect(banner.getAttribute("role")).toBe("alert");
    expect(banner.textContent).toContain("The request failed.");
    expect(element("status").textContent).toBe("The request failed.");
    expect(document.activeElement).toBe(element("retry-button"));

    element<HTMLButtonElement>("retry-button").click();
    await settle();
    expect(banner.hidden).toBe(true);
    expect(doubles.downloadTimesheet).toHaveBeenCalledTimes(2);
    expect(doubles.downloadTimesheet.mock.calls[1]).toEqual(
      doubles.downloadTimesheet.mock.calls[0],
    );

    resolveRetry?.("retry.pdf");
    await settle();
    expect(banner.hidden).toBe(true);
    expect(element("status").textContent).toBe("Downloaded retry.pdf.");
    dispose();
  });

  it("hides the loading skeleton after successful, empty, and failed boots", async () => {
    const success = appDoubles();
    const disposeSuccess = await bootWith(success);
    expect(element("loading-skeleton").hidden).toBe(true);
    expect(element("loading-skeleton").getAttribute("aria-hidden")).toBe("true");
    expect(document.querySelector("form.card")?.classList.contains("is-loading")).toBe(false);
    disposeSuccess();

    const empty = appDoubles({ ...USERS_RESPONSE, users: [] });
    const disposeEmpty = await bootWith(empty);
    expect(element("loading-skeleton").hidden).toBe(true);
    disposeEmpty();

    const failed = appDoubles();
    failed.loadUsers.mockRejectedValueOnce(new ExportApiError("The request failed."));
    const disposeFailed = await bootWith(failed);
    expect(element("loading-skeleton").hidden).toBe(true);
    expect(element("status").textContent).toBe("The request failed.");
    disposeFailed();
  });

  it("disposes bridge state on pagehide", async () => {
    const doubles = appDoubles();
    const dispose = await bootWith(doubles);
    window.dispatchEvent(new Event("pagehide"));
    expect(doubles.dispose).toHaveBeenCalledOnce();
    dispose();
    expect(doubles.dispose).toHaveBeenCalledOnce();
  });
});

describe("static UI safety guards", () => {
  it("does not use innerHTML, token storage, cookies, logs, or a toastrPop method", () => {
    const files = readdirSync(join(process.cwd(), "src", "ui")).filter((file) =>
      file.endsWith(".ts"),
    );
    expect(files).toEqual(expect.arrayContaining(["app.ts", "api.ts", "bridge.ts", "format.ts"]));
    const source = files
      .map((file) => readFileSync(join(process.cwd(), "src", "ui", file), "utf8"))
      .join("\n");

    expect(source).not.toMatch(/\.innerHTML\s*=/);
    expect(source).not.toMatch(/\b(?:localStorage|sessionStorage)\b/);
    expect(source).not.toMatch(/document\.cookie|cookieStore/);
    expect(source).not.toMatch(/\bconsole\s*\./);
    expect(source).not.toMatch(/\.toastrPop\s*\(/);
  });
});
