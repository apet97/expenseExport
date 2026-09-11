import type { AddonRequest, AddonResponse } from "@apet97/clockify-addon-sdk";
import {
  createClockifySignatureParser,
  createValidatedClockifyAddon,
  type ClockifyInstallationContext,
  type ClockifyInstallationStore,
  type ClockifySignatureParser,
} from "@apet97/clockify-addon-sdk/clockify";
import {
  generateTestKeys,
  signTestToken,
  type ClockifyTestKeys,
} from "@apet97/clockify-addon-sdk/testing";
import type Database from "better-sqlite3";
import {
  ClockifyAbortError,
  ClockifyApiError,
  ClockifyApiTimeoutError,
  ClockifyConnectionError,
} from "clockify-sdk-ts-115";
import type { ClockifyClient } from "clockify-sdk-ts-115/create-client";
import {
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  EXPENSE_EXPORT_API_PATH,
  registerExportRoutes,
  TIMESHEET_EXPORT_API_PATH,
  USERS_API_PATH,
  type ExportRouteDependencies,
} from "../src/api/routes.js";
import { downloadExpenseReceipts as downloadExpenseReceiptsReal } from "../src/clockify/collect.js";
import { AppError, type AppErrorCode } from "../src/domain/errors.js";
import type {
  ApprovalContext,
  ExpenseBundle,
  ReceiptReference,
  ReceiptResult,
  Selection,
  TimesheetBundle,
  UserDirectory,
} from "../src/domain/model.js";
import { resolveInterval } from "../src/domain/time.js";
import type { Logger } from "../src/log.js";
import { buildManifest } from "../src/manifest.js";
import {
  createSqliteInstallationStore,
  openDatabase,
  updateInstallationStatus,
} from "../src/store.js";

const ADDON_KEY = "approval-pdf-export";
const ADDON_ID = "addon-routes-fixture";
const WORKSPACE_ID = "workspace-routes-fixture";
const VIEWER_ID = "viewer-routes-fixture";
const SELECTED_USER_ID = "selected-user-fixture";
const START_DATE = "2026-01-02";
const END_DATE = "2026-01-03";
const FIXED_NOW = new Date("2026-08-10T12:00:00.000Z");
const SMALL_PDF = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x0a]);

const selection: Selection = {
  userId: SELECTED_USER_ID,
  startDate: START_DATE,
  endDate: END_DATE,
};

const emptyApprovalContext: ApprovalContext = {
  approvalsAvailable: false,
  invalidApprovalCount: 0,
  exactApprovalHistory: [],
  overlappingApprovals: [],
  warnings: [],
};

const ERROR_CONTRACT: Readonly<
  Record<AppErrorCode, { readonly status: number; readonly error: string }>
> = {
  INVALID_REQUEST: { status: 400, error: "The request is invalid." },
  UNAUTHORIZED: { status: 401, error: "Authentication is required." },
  NOT_INSTALLED: { status: 401, error: "This add-on is not installed." },
  FORBIDDEN: { status: 403, error: "Admin access is required." },
  ADDON_INACTIVE: { status: 409, error: "This add-on installation is not active." },
  FEATURE_UNAVAILABLE: { status: 409, error: "Expenses is not enabled for this workspace." },
  DATA_INVALID: {
    status: 422,
    error: "Clockify returned data that cannot be exported safely.",
  },
  DATA_LIMIT_EXCEEDED: {
    status: 422,
    error: "The export exceeds the supported data limit.",
  },
  UNSUPPORTED_ENTRY_TYPE: {
    status: 422,
    error: "The range contains an unsupported time-entry type.",
  },
  PDF_LIMIT_EXCEEDED: {
    status: 422,
    error: "The generated PDF exceeds the supported limit.",
  },
  UPSTREAM_AUTH_FAILED: {
    status: 502,
    error: "Clockify rejected the add-on request.",
  },
  UPSTREAM_FAILED: {
    status: 502,
    error: "Clockify could not provide the export data.",
  },
  RATE_LIMITED: { status: 503, error: "Clockify is busy. Try again later." },
  EXPORT_BUSY: {
    status: 503,
    error: "An export is already running. Try again later.",
  },
  EXPORT_TIMEOUT: {
    status: 504,
    error: "The export took too long. Try a smaller range.",
  },
  INTERNAL_ERROR: { status: 500, error: "The export failed." },
};

let keys: ClockifyTestKeys;
const databases = new Set<Database.Database>();

beforeAll(async () => {
  keys = await generateTestKeys();
});

afterEach(() => {
  vi.useRealTimers();
  for (const db of databases) db.close();
  databases.clear();
});

function installation(
  workspaceId = WORKSPACE_ID,
  addonId = ADDON_ID,
): ClockifyInstallationContext {
  return {
    workspaceId,
    addonId,
    addonUserId: "addon-user-fixture",
    asUser: VIEWER_ID,
    apiUrl: "https://api.clockify.me/api",
    authToken: "installation-token-fixture",
    installedAt: 1,
  };
}

function directory(
  workspaceId = WORKSPACE_ID,
  capabilities: UserDirectory["capabilities"] = {
    approvals: false,
    expenses: true,
  },
  userName = "Željko Đorđević",
): UserDirectory {
  return {
    workspace: {
      id: workspaceId,
      name: "Workspace fixture",
      currencies: [{ code: "EUR", isDefault: true }],
    },
    users: [
      {
        id: SELECTED_USER_ID,
        name: userName,
        timeZone: "Europe/Belgrade",
        weekStart: "MONDAY",
      },
    ],
    capabilities,
    warnings: [],
  };
}

function timesheetBundle(
  users: UserDirectory,
  chosen: Selection = selection,
): TimesheetBundle {
  const user = users.users.find((candidate) => candidate.id === chosen.userId) ?? users.users[0]!;
  return {
    workspace: users.workspace,
    user,
    selection: chosen,
    interval: resolveInterval(chosen, user.timeZone, user.weekStart),
    capabilities: users.capabilities,
    approvalContext: emptyApprovalContext,
    entries: [],
    excludedRunningCount: 0,
    totals: {
      time: { trackedMs: 0, workedMs: 0, timeOffMs: 0, billableMs: 0 },
      amount: { available: true, totals: [], unavailableReason: null },
      cost: { available: true, totals: [], unavailableReason: null },
    },
    warnings: users.warnings,
  };
}

function expenseBundle(
  users: UserDirectory,
  chosen: Selection = selection,
  receiptReferences: readonly ReceiptReference[] = [],
): ExpenseBundle {
  const user = users.users.find((candidate) => candidate.id === chosen.userId) ?? users.users[0]!;
  return {
    workspace: users.workspace,
    user,
    selection: chosen,
    interval: resolveInterval(chosen, user.timeZone, user.weekStart),
    capabilities: users.capabilities,
    approvalContext: emptyApprovalContext,
    expenses: [],
    dayTotals: [],
    grandTotal: { currency: "EUR", minorUnits: 0 },
    defaultExpenseCurrency: "EUR",
    receiptReferences,
    warnings: users.warnings,
  };
}

function receiptReference(stableIndex = 0): ReceiptReference {
  return {
    expenseId: `expense-${stableIndex}`,
    fileId: `file-${stableIndex}`,
    stableIndex,
    date: START_DATE,
    projectName: "Project fixture",
    categoryName: "Category fixture",
    amount: { currency: "EUR", minorUnits: 100 },
  };
}

function omittedReceipt(reference: ReceiptReference): ReceiptResult {
  return {
    status: "omitted",
    reference,
    reason: "Receipt omitted by the deterministic route fixture.",
  };
}

function logger(): Logger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

interface HarnessOptions {
  readonly rows?: readonly ClockifyInstallationContext[];
  readonly parser?: ClockifySignatureParser;
  readonly installationStore?: ClockifyInstallationStore;
  readonly directory?: UserDirectory;
  readonly dependencies?: Partial<ExportRouteDependencies>;
}

async function createHarness(options: HarnessOptions = {}) {
  const db = openDatabase(":memory:");
  databases.add(db);
  const rawStore = createSqliteInstallationStore(db);
  for (const row of options.rows ?? [installation()]) await rawStore.save(row);

  const client = {} as ClockifyClient;
  const directoryFixture = options.directory ?? directory();
  const baseDependencies = {
    buildClient: vi.fn(() => client),
    collectUserDirectory: vi.fn(async () => directoryFixture),
    collectApprovals: vi.fn<ExportRouteDependencies["collectApprovals"]>(async () => []),
    collectTimesheetData: vi.fn(async (_client, _workspaceId, users, chosen) =>
      timesheetBundle(users, chosen)),
    collectExpenseMetadata: vi.fn(async (_client, _workspaceId, users, chosen) =>
      expenseBundle(users, chosen)),
    downloadExpenseReceipts: vi.fn(async (_client, _workspaceId, references) =>
      references.map(omittedReceipt)),
    renderTimesheetPdf: vi.fn(async () => SMALL_PDF),
    renderExpensePdf: vi.fn(async () => SMALL_PDF),
  } satisfies ExportRouteDependencies;
  const dependencies: ExportRouteDependencies = {
    ...baseDependencies,
    ...options.dependencies,
  };
  const addon = createValidatedClockifyAddon(
    buildManifest({ addonKey: ADDON_KEY, publicBaseUrl: "https://example.invalid" }),
  );
  const routeLogger = logger();
  const parser =
    options.parser ??
    createClockifySignatureParser(ADDON_KEY, { publicKey: keys.publicKey });
  registerExportRoutes({
    addon,
    parser,
    db,
    installations: options.installationStore ?? rawStore,
    logger: routeLogger,
    dependencies,
  });
  return {
    addon,
    client,
    db,
    dependencies,
    logger: routeLogger,
    rawStore,
  };
}

async function viewerToken(
  claims: Record<string, unknown> = {},
  expiresIn = "30m",
): Promise<string> {
  return signTestToken(
    keys.privateKey,
    ADDON_KEY,
    {
      workspaceId: WORKSPACE_ID,
      addonId: ADDON_ID,
      user: VIEWER_ID,
      workspaceRole: "ADMIN",
      ...claims,
    },
    expiresIn,
  );
}

interface RequestOptions {
  readonly token?: string;
  readonly headers?: AddonRequest["headers"];
  readonly body?: unknown;
  readonly query?: URLSearchParams;
}

function apiRequest(
  method: "GET" | "POST",
  path: string,
  options: RequestOptions = {},
): AddonRequest {
  const headers = {
    ...(options.token === undefined
      ? {}
      : { authorization: `Bearer ${options.token}` }),
    ...options.headers,
  };
  return {
    method,
    path,
    headers,
    ...(options.body === undefined ? {} : { body: options.body }),
    ...(options.query === undefined ? {} : { query: options.query }),
  };
}

function validExportRequest(token: string, path = TIMESHEET_EXPORT_API_PATH): AddonRequest {
  return apiRequest("POST", path, { token, body: selection });
}

function expectJsonError(response: AddonResponse, code: AppErrorCode): void {
  const expected = ERROR_CONTRACT[code];
  expect(response.status).toBe(expected.status);
  expect(response.body).toEqual({ code, error: expected.error });
  expect(response.headers).toMatchObject({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
  });
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function rejectWhenAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

describe("route registration, authentication, and installation isolation", () => {
  it("registers only the three private API routes and no ticket route", async () => {
    const harness = await createHarness();
    expect(
      harness.addon
        .getRegisteredRequests()
        .filter(({ path }) => path.startsWith("/api/")),
    ).toEqual([
      { path: USERS_API_PATH, method: "GET" },
      { path: TIMESHEET_EXPORT_API_PATH, method: "POST" },
      { path: EXPENSE_EXPORT_API_PATH, method: "POST" },
    ]);
    const ticket = await harness.addon.handle({
      method: "POST",
      path: "/api/ticket",
      headers: {},
      body: {},
    });
    expect(ticket.status).toBe(404);
  });

  it("rejects missing, repeated, folded, malformed, and expired bearer tokens", async () => {
    const harness = await createHarness();
    const validToken = await viewerToken();
    const expiredToken = await viewerToken({}, "-10s");
    const requests = [
      apiRequest("GET", USERS_API_PATH),
      apiRequest("GET", USERS_API_PATH, {
        headers: {
          authorization: [`Bearer ${validToken}`, `Bearer ${validToken}`],
        },
      }),
      apiRequest("GET", USERS_API_PATH, {
        headers: {
          authorization: `Bearer ${validToken}, Bearer ${validToken}`,
        },
      }),
      apiRequest("GET", USERS_API_PATH, {
        headers: { authorization: `bearer ${validToken}` },
      }),
      apiRequest("GET", USERS_API_PATH, {
        headers: { authorization: "Bearer" },
      }),
      apiRequest("GET", USERS_API_PATH, {
        headers: { authorization: `Basic ${validToken}` },
      }),
      apiRequest("GET", USERS_API_PATH, { token: expiredToken }),
    ];

    for (const request of requests) {
      expectJsonError(await harness.addon.handle(request), "UNAUTHORIZED");
    }
    expect(harness.dependencies.buildClient).not.toHaveBeenCalled();
  });

  it("requires an expiration and every nonblank viewer claim", async () => {
    const noExpirationParser = {
      parseClaims: async () => ({
        type: "addon",
        iss: "clockify",
        sub: ADDON_KEY,
        workspaceId: WORKSPACE_ID,
        addonId: ADDON_ID,
        user: VIEWER_ID,
        workspaceRole: "ADMIN",
      }),
    } as unknown as ClockifySignatureParser;
    const noExpirationHarness = await createHarness({ parser: noExpirationParser });
    expectJsonError(
      await noExpirationHarness.addon.handle(
        apiRequest("GET", USERS_API_PATH, {
          headers: { authorization: "Bearer opaque-fixture" },
        }),
      ),
      "UNAUTHORIZED",
    );

    const harness = await createHarness();
    for (const claims of [
      { user: "" },
      { workspaceId: " " },
      { workspaceRole: "" },
      { addonId: "" },
    ]) {
      const token = await viewerToken(claims);
      expectJsonError(
        await harness.addon.handle(apiRequest("GET", USERS_API_PATH, { token })),
        "UNAUTHORIZED",
      );
    }
    expect(harness.dependencies.buildClient).not.toHaveBeenCalled();
  });

  it("enforces admin role before loading an installation", async () => {
    const harness = await createHarness();
    const token = await viewerToken({ workspaceRole: "MEMBER" });
    expectJsonError(
      await harness.addon.handle(apiRequest("GET", USERS_API_PATH, { token })),
      "FORBIDDEN",
    );
    expect(harness.dependencies.buildClient).not.toHaveBeenCalled();
  });

  it("fails closed for missing, inactive, null-load, and wrong-workspace installations", async () => {
    const token = await viewerToken();

    const missing = await createHarness({ rows: [] });
    expectJsonError(
      await missing.addon.handle(apiRequest("GET", USERS_API_PATH, { token })),
      "NOT_INSTALLED",
    );

    const inactive = await createHarness();
    expect(updateInstallationStatus(inactive.db, WORKSPACE_ID, ADDON_ID, "INACTIVE")).toBe(true);
    expectJsonError(
      await inactive.addon.handle(apiRequest("GET", USERS_API_PATH, { token })),
      "ADDON_INACTIVE",
    );

    const nullStore: ClockifyInstallationStore = {
      load: vi.fn(async () => null),
      save: vi.fn(async () => undefined),
      delete: vi.fn(async () => "missing" as const),
    };
    const decodeFailure = await createHarness({ installationStore: nullStore });
    expectJsonError(
      await decodeFailure.addon.handle(apiRequest("GET", USERS_API_PATH, { token })),
      "NOT_INSTALLED",
    );

    const wrongWorkspace = await createHarness({
      rows: [installation("workspace-other", ADDON_ID)],
    });
    expectJsonError(
      await wrongWorkspace.addon.handle(apiRequest("GET", USERS_API_PATH, { token })),
      "NOT_INSTALLED",
    );

    expect(missing.dependencies.buildClient).not.toHaveBeenCalled();
    expect(inactive.dependencies.buildClient).not.toHaveBeenCalled();
    expect(decodeFailure.dependencies.buildClient).not.toHaveBeenCalled();
    expect(wrongWorkspace.dependencies.buildClient).not.toHaveBeenCalled();
  });

  it("rejects an invalid query or body before checking installation status", async () => {
    const token = await viewerToken();

    const missing = await createHarness({ rows: [] });
    const inactive = await createHarness();
    expect(updateInstallationStatus(inactive.db, WORKSPACE_ID, ADDON_ID, "INACTIVE")).toBe(true);

    const invalidRequests = [
      apiRequest("GET", USERS_API_PATH, {
        token,
        query: new URLSearchParams("unexpected=1"),
      }),
      apiRequest("POST", TIMESHEET_EXPORT_API_PATH, { token, body: {} }),
      apiRequest("POST", EXPENSE_EXPORT_API_PATH, {
        token,
        body: {},
      }),
      apiRequest("POST", EXPENSE_EXPORT_API_PATH, {
        token,
        body: selection,
        query: new URLSearchParams("x="),
      }),
    ];

    for (const harness of [missing, inactive]) {
      for (const request of invalidRequests) {
        expectJsonError(await harness.addon.handle(request), "INVALID_REQUEST");
      }
    }

    expect(missing.dependencies.buildClient).not.toHaveBeenCalled();
    expect(inactive.dependencies.buildClient).not.toHaveBeenCalled();
  });

  it("loads the installation by the exact verified workspace/add-on key", async () => {
    const row = installation();
    const load = vi.fn(async (workspaceId: string, addonId: string) =>
      workspaceId === row.workspaceId && addonId === row.addonId ? row : null);
    const store: ClockifyInstallationStore = {
      load,
      save: vi.fn(async () => undefined),
      delete: vi.fn(async () => "missing" as const),
    };
    const harness = await createHarness({ installationStore: store });
    const token = await viewerToken();

    expect(
      (await harness.addon.handle(apiRequest("GET", USERS_API_PATH, { token }))).status,
    ).toBe(200);
    expect(load).toHaveBeenCalledWith(WORKSPACE_ID, ADDON_ID);
    expect(harness.dependencies.buildClient).toHaveBeenCalledWith(row);
  });
});

describe("request validation and capability gates", () => {
  it("rejects every query string before any Clockify call", async () => {
    const harness = await createHarness();
    const token = await viewerToken();
    for (const request of [
      apiRequest("GET", USERS_API_PATH, {
        token,
        query: new URLSearchParams("unexpected=1"),
      }),
      apiRequest("POST", TIMESHEET_EXPORT_API_PATH, {
        token,
        body: selection,
        query: new URLSearchParams("userId=attacker"),
      }),
      apiRequest("POST", EXPENSE_EXPORT_API_PATH, {
        token,
        body: selection,
        query: new URLSearchParams("x="),
      }),
    ]) {
      expectJsonError(await harness.addon.handle(request), "INVALID_REQUEST");
    }
    expect(harness.dependencies.buildClient).not.toHaveBeenCalled();
  });

  it("requires a plain body with the exact three string keys and valid ordered ISO dates", async () => {
    const harness = await createHarness();
    const token = await viewerToken();
    const inherited = Object.assign(Object.create({ inherited: true }), selection);
    const symbolKey = Symbol("extra");
    const withSymbol = { ...selection, [symbolKey]: "secret" };
    const invalidBodies: readonly unknown[] = [
      undefined,
      null,
      [],
      "not-an-object",
      { userId: SELECTED_USER_ID, startDate: START_DATE },
      { ...selection, extra: true },
      withSymbol,
      inherited,
      { ...selection, userId: 7 },
      { ...selection, startDate: null },
      { ...selection, endDate: false },
      { ...selection, userId: "   " },
      { ...selection, userId: "😀".repeat(129) },
      { ...selection, startDate: "2026-1-02" },
      { ...selection, startDate: "2026-02-30" },
      { ...selection, startDate: "2026-01-04", endDate: "2026-01-03" },
    ];

    for (const body of invalidBodies) {
      const request =
        body === undefined
          ? apiRequest("POST", TIMESHEET_EXPORT_API_PATH, { token })
          : apiRequest("POST", TIMESHEET_EXPORT_API_PATH, { token, body });
      expectJsonError(await harness.addon.handle(request), "INVALID_REQUEST");
    }
    expect(harness.dependencies.buildClient).not.toHaveBeenCalled();
  });

  it("accepts a null-prototype body and the 128-code-point user boundary", async () => {
    const harness = await createHarness();
    const token = await viewerToken();
    const body = Object.assign(Object.create(null) as Record<string, unknown>, selection);
    const response = await harness.addon.handle(
      apiRequest("POST", TIMESHEET_EXPORT_API_PATH, { token, body }),
    );
    expect(response.status).toBe(200);
    expect(harness.dependencies.collectTimesheetData).toHaveBeenCalledWith(
      harness.client,
      WORKSPACE_ID,
      expect.any(Object),
      selection,
      expect.any(AbortSignal),
      expect.any(Object),
      undefined,
    );

    const boundarySelection = { ...selection, userId: "😀".repeat(128) };
    expect(
      (
        await harness.addon.handle(
          apiRequest("POST", TIMESHEET_EXPORT_API_PATH, {
            token,
            body: boundarySelection,
          }),
        )
      ).status,
    ).toBe(200);
    expect(harness.dependencies.collectTimesheetData).toHaveBeenLastCalledWith(
      harness.client,
      WORKSPACE_ID,
      expect.any(Object),
      boundarySelection,
      expect.any(AbortSignal),
      expect.any(Object),
      undefined,
    );
  });

  it("returns approval capability false without failing the users or timesheet routes", async () => {
    const directoryFixture = directory(WORKSPACE_ID, {
      approvals: false,
      expenses: true,
    });
    const harness = await createHarness({ directory: directoryFixture });
    const token = await viewerToken();
    const users = await harness.addon.handle(apiRequest("GET", USERS_API_PATH, { token }));
    const timesheet = await harness.addon.handle(validExportRequest(token));

    expect(users.status).toBe(200);
    expect(users.body).toMatchObject({
      capabilities: { approvals: false, expenses: true },
    });
    expect(timesheet.status).toBe(200);
  });

  it("rejects expenses before collecting metadata or receipts when the capability is off", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const harness = await createHarness({
      directory: directory(WORKSPACE_ID, { approvals: true, expenses: false }),
    });
    const token = await viewerToken();
    const response = await harness.addon.handle(
      validExportRequest(token, EXPENSE_EXPORT_API_PATH),
    );

    expectJsonError(response, "FEATURE_UNAVAILABLE");
    expect(harness.dependencies.collectExpenseMetadata).not.toHaveBeenCalled();
    expect(harness.dependencies.downloadExpenseReceipts).not.toHaveBeenCalled();
    expect(harness.dependencies.renderExpensePdf).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("successful users and PDF responses", () => {
  it("returns the exact public user directory shape and viewer default ID", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const directoryFixture = directory();
    const harness = await createHarness({ directory: directoryFixture });
    const token = await viewerToken();
    const response = await harness.addon.handle(apiRequest("GET", USERS_API_PATH, { token }));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      viewerUserId: VIEWER_ID,
      users: [
        {
          id: SELECTED_USER_ID,
          name: "Željko Đorđević",
          timeZone: "Europe/Belgrade",
          weekStart: "MONDAY",
        },
      ],
      capabilities: { approvals: false, expenses: true },
    });
    expect(response.body).not.toHaveProperty("workspaceId");
    expect(response.body).not.toHaveProperty("addonId");
    expect(response.body).not.toHaveProperty("email");
    expect(harness.dependencies.collectUserDirectory).toHaveBeenCalledWith(
      harness.client,
      WORKSPACE_ID,
      expect.any(AbortSignal),
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it("renders a timesheet with exact dependency identity, binary body, length, and headers", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const directoryFixture = directory();
    const bundle = timesheetBundle(directoryFixture);
    const collectTimesheetData = vi.fn(async () => bundle);
    const harness = await createHarness({
      directory: directoryFixture,
      dependencies: { collectTimesheetData },
    });
    const token = await viewerToken();
    const response = await harness.addon.handle(validExportRequest(token));

    expect(response.status).toBe(200);
    expect(response.body).toBe(SMALL_PDF);
    expect(response.body).toBeInstanceOf(Uint8Array);
    expect(response.headers).toEqual({
      "content-type": "application/pdf",
      "content-length": String(SMALL_PDF.byteLength),
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "content-disposition":
        "attachment; filename=\"timesheet-2026-01-02-to-2026-01-03.pdf\"; " +
        "filename*=UTF-8''timesheet-%C5%BDeljko%20%C4%90or%C4%91evi%C4%87-2026-01-02-to-2026-01-03.pdf",
    });
    const directoryCall = vi.mocked(harness.dependencies.collectUserDirectory).mock.calls[0]!;
    expect(collectTimesheetData).toHaveBeenCalledWith(
      harness.client,
      WORKSPACE_ID,
      directoryFixture,
      selection,
      directoryCall[2],
      directoryCall[3],
      undefined,
    );
    expect(harness.dependencies.renderTimesheetPdf).toHaveBeenCalledWith(bundle, {
      generatedAt: FIXED_NOW.toISOString(),
      signal: expect.any(AbortSignal),
      deadlineAt: FIXED_NOW.getTime() + 300_000,
    });
    expect(harness.dependencies.collectExpenseMetadata).not.toHaveBeenCalled();
    expect(harness.dependencies.downloadExpenseReceipts).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("runs expense metadata, receipts, and rendering in order with exact inputs", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const directoryFixture = directory();
    const references = [receiptReference(0), receiptReference(1)];
    const bundle = expenseBundle(directoryFixture, selection, references);
    const results = references.map(omittedReceipt);
    const collectExpenseMetadata = vi.fn(async () => bundle);
    const downloadExpenseReceipts = vi.fn<
      ExportRouteDependencies["downloadExpenseReceipts"]
    >(async () => results);
    const renderExpensePdf = vi.fn<ExportRouteDependencies["renderExpensePdf"]>(
      async () => SMALL_PDF,
    );
    const harness = await createHarness({
      directory: directoryFixture,
      dependencies: {
        collectExpenseMetadata,
        downloadExpenseReceipts,
        renderExpensePdf,
      },
    });
    const token = await viewerToken();
    const response = await harness.addon.handle(
      validExportRequest(token, EXPENSE_EXPORT_API_PATH),
    );

    expect(response.status).toBe(200);
    expect(response.body).toBe(SMALL_PDF);
    expect(response.headers).toMatchObject({
      "content-type": "application/pdf",
      "content-length": String(SMALL_PDF.byteLength),
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "content-disposition": expect.stringContaining(
        'filename="expenses-2026-01-02-to-2026-01-03.pdf"',
      ),
    });
    const directoryCall = vi.mocked(harness.dependencies.collectUserDirectory).mock.calls[0]!;
    expect(collectExpenseMetadata).toHaveBeenCalledWith(
      harness.client,
      WORKSPACE_ID,
      directoryFixture,
      selection,
      directoryCall[2],
      directoryCall[3],
      undefined,
    );
    expect(downloadExpenseReceipts).toHaveBeenCalledWith(
      harness.client,
      WORKSPACE_ID,
      references,
      expect.any(AbortSignal),
      expect.objectContaining({ message: "RECEIPT_PHASE_DEADLINE" }),
    );
    const receiptCall = downloadExpenseReceipts.mock.calls[0]!;
    expect(Object.isFrozen(receiptCall[4])).toBe(true);
    expect(renderExpensePdf).toHaveBeenCalledWith(bundle, results, {
      generatedAt: FIXED_NOW.toISOString(),
      signal: expect.any(AbortSignal),
      deadlineAt: FIXED_NOW.getTime() + 300_000,
    });
    expect(receiptCall[3]).not.toBe(
      vi.mocked(renderExpensePdf).mock.calls[0]![2].signal,
    );
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("stable error classification", () => {
  it("preserves every explicit application code with its exact status and fixed message", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    let nextError: unknown = new AppError("INTERNAL_ERROR");
    const collectUserDirectory = vi.fn<
      ExportRouteDependencies["collectUserDirectory"]
    >(async () => {
      throw nextError;
    });
    const harness = await createHarness({ dependencies: { collectUserDirectory } });
    const token = await viewerToken();

    for (const code of Object.keys(ERROR_CONTRACT) as AppErrorCode[]) {
      nextError = new AppError(code);
      const response = await harness.addon.handle(validExportRequest(token));
      expectJsonError(response, code);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it("maps numeric/string SDK body auth codes, statuses, connection, abort, and timeout structurally", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    let nextError: unknown;
    const collectUserDirectory = vi.fn<
      ExportRouteDependencies["collectUserDirectory"]
    >(async () => {
      throw nextError;
    });
    const harness = await createHarness({ dependencies: { collectUserDirectory } });
    const token = await viewerToken();
    const rawDefaultAbort = AbortSignal.abort().reason;
    const cases: readonly {
      readonly label: string;
      readonly error: unknown;
      readonly code: AppErrorCode;
    }[] = [
      {
        label: "numeric top-level auth body code",
        error: new ClockifyApiError({ body: { code: 1000 } }),
        code: "UPSTREAM_AUTH_FAILED",
      },
      {
        label: "string top-level auth body code",
        error: new ClockifyApiError({ body: { code: "4003" } }),
        code: "UPSTREAM_AUTH_FAILED",
      },
      {
        label: "numeric nested auth body code",
        error: new ClockifyApiError({ body: { error: { code: 4017 } } }),
        code: "UPSTREAM_AUTH_FAILED",
      },
      {
        label: "string nested auth body code",
        error: new ClockifyApiError({ body: { error: { code: "4017" } } }),
        code: "UPSTREAM_AUTH_FAILED",
      },
      {
        label: "401 status",
        error: new ClockifyApiError({ statusCode: 401, body: { code: "other" } }),
        code: "UPSTREAM_AUTH_FAILED",
      },
      {
        label: "403 status",
        error: new ClockifyApiError({ statusCode: 403 }),
        code: "UPSTREAM_AUTH_FAILED",
      },
      {
        label: "429 status with numeric body code",
        error: new ClockifyApiError({ statusCode: 429, body: { code: 4290 } }),
        code: "RATE_LIMITED",
      },
      {
        label: "429 status with string body code",
        error: new ClockifyApiError({ statusCode: 429, body: { code: "4290" } }),
        code: "RATE_LIMITED",
      },
      {
        label: "429 status takes precedence over an auth-like body code",
        error: new ClockifyApiError({ statusCode: 429, body: { code: "4017" } }),
        code: "RATE_LIMITED",
      },
      {
        label: "other API status",
        error: new ClockifyApiError({
          statusCode: 500,
          body: { detail: "UPSTREAM_SECRET_MUST_NOT_LEAK" },
        }),
        code: "UPSTREAM_FAILED",
      },
      {
        label: "connection error",
        error: new ClockifyConnectionError({ cause: new TypeError("socket fixture") }),
        code: "UPSTREAM_FAILED",
      },
      {
        label: "SDK caller abort",
        error: new ClockifyAbortError({ cause: rawDefaultAbort }),
        code: "UPSTREAM_FAILED",
      },
      {
        label: "raw default abort",
        error: rawDefaultAbort,
        code: "UPSTREAM_FAILED",
      },
      {
        label: "SDK request timeout",
        error: new ClockifyApiTimeoutError("timeout fixture"),
        code: "EXPORT_TIMEOUT",
      },
      {
        label: "unrelated deadline lookalike",
        error: Object.freeze(new Error("DATA_DEADLINE")),
        code: "INTERNAL_ERROR",
      },
      {
        label: "ordinary exception",
        error: new Error("INTERNAL_SECRET_MUST_NOT_LEAK"),
        code: "INTERNAL_ERROR",
      },
    ];

    for (const testCase of cases) {
      nextError = testCase.error;
      const response = await harness.addon.handle(validExportRequest(token));
      expectJsonError(response, testCase.code);
      expect(JSON.stringify(response), testCase.label).not.toContain("SECRET_MUST_NOT_LEAK");
      expect(vi.getTimerCount()).toBe(0);
    }
    expect(JSON.stringify(vi.mocked(harness.logger.error).mock.calls)).not.toContain(
      "SECRET_MUST_NOT_LEAK",
    );
  });
});

describe("absolute deadlines and exact request-local abort reasons", () => {
  it("gives each users request its own frozen 90-second data reason", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const signals: AbortSignal[] = [];
    const collectUserDirectory = vi.fn<
      ExportRouteDependencies["collectUserDirectory"]
    >(async (_client, _workspaceId, signal) => {
      signals.push(signal);
      return rejectWhenAborted(signal);
    });
    const harness = await createHarness({ dependencies: { collectUserDirectory } });
    const token = await viewerToken();
    const first = harness.addon.handle(apiRequest("GET", USERS_API_PATH, { token }));
    const second = harness.addon.handle(apiRequest("GET", USERS_API_PATH, { token }));
    await vi.waitFor(() => expect(signals).toHaveLength(2));

    await vi.advanceTimersByTimeAsync(90_000);
    expectJsonError(await first, "EXPORT_TIMEOUT");
    expectJsonError(await second, "EXPORT_TIMEOUT");
    expect(signals[0]!.reason).toBeInstanceOf(Error);
    expect(signals[0]!.reason.message).toBe("DATA_DEADLINE");
    expect(Object.isFrozen(signals[0]!.reason)).toBe(true);
    expect(signals[1]!.reason).not.toBe(signals[0]!.reason);
    expect(Object.isFrozen(signals[1]!.reason)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("maps only the exact export data reason and releases admission after timeout", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    let signalSeen: AbortSignal | undefined;
    const directoryFixture = directory();
    const collectUserDirectory = vi.fn<
      ExportRouteDependencies["collectUserDirectory"]
    >(async (_client, _workspaceId, signal) => {
      signalSeen = signal;
      return rejectWhenAborted(signal);
    });
    const harness = await createHarness({
      directory: directoryFixture,
      dependencies: { collectUserDirectory },
    });
    const token = await viewerToken();
    const pending = harness.addon.handle(validExportRequest(token));
    await vi.waitFor(() => expect(signalSeen).toBeDefined());

    await vi.advanceTimersByTimeAsync(90_000);
    expectJsonError(await pending, "EXPORT_TIMEOUT");
    expect(signalSeen!.reason.message).toBe("DATA_DEADLINE");
    expect(Object.isFrozen(signalSeen!.reason)).toBe(true);
    expect(harness.dependencies.renderTimesheetPdf).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);

    collectUserDirectory.mockResolvedValueOnce(directoryFixture);
    expect((await harness.addon.handle(validExportRequest(token))).status).toBe(200);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("applies the same exact data deadline while selected metadata is incomplete", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    let metadataSignal: AbortSignal | undefined;
    const collectTimesheetData = vi.fn<
      ExportRouteDependencies["collectTimesheetData"]
    >(async (_client, _workspaceId, _directory, _selection, signal) => {
      metadataSignal = signal;
      return rejectWhenAborted(signal);
    });
    const harness = await createHarness({ dependencies: { collectTimesheetData } });
    const token = await viewerToken();
    const pending = harness.addon.handle(validExportRequest(token));
    await vi.waitFor(() => expect(metadataSignal).toBeDefined());

    await vi.advanceTimersByTimeAsync(90_000);
    expectJsonError(await pending, "EXPORT_TIMEOUT");
    expect(metadataSignal!.reason.message).toBe("DATA_DEADLINE");
    expect(Object.isFrozen(metadataSignal!.reason)).toBe(true);
    expect(harness.dependencies.renderTimesheetPdf).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("passes only the overall signal/deadline to rendering and maps its exact reason", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    let renderSignal: AbortSignal | undefined;
    let renderDeadline: number | undefined;
    let generatedAt: string | undefined;
    const renderTimesheetPdf = vi.fn<
      ExportRouteDependencies["renderTimesheetPdf"]
    >(async (_bundle, options) => {
      renderSignal = options.signal;
      renderDeadline = options.deadlineAt;
      generatedAt = options.generatedAt;
      return rejectWhenAborted(options.signal);
    });
    const harness = await createHarness({ dependencies: { renderTimesheetPdf } });
    const token = await viewerToken();
    const pending = harness.addon.handle(validExportRequest(token));
    await vi.waitFor(() => expect(renderSignal).toBeDefined());

    expect(renderDeadline).toBe(Date.parse(generatedAt!) + 300_000);
    await vi.advanceTimersByTimeAsync(300_000);
    expectJsonError(await pending, "EXPORT_TIMEOUT");
    expect(renderSignal!.reason.message).toBe("OVERALL_DEADLINE");
    expect(Object.isFrozen(renderSignal!.reason)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("treats the 240-second receipt-phase reason as a soft omission cutoff", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const reference = receiptReference();
    const directoryFixture = directory();
    const bundle = expenseBundle(directoryFixture, selection, [reference]);
    let receiptSignal: AbortSignal | undefined;
    let phaseReason: Error | undefined;
    const downloadExpenseReceipts = vi.fn<
      ExportRouteDependencies["downloadExpenseReceipts"]
    >(async (_client, _workspaceId, references, signal, reason) => {
      receiptSignal = signal;
      phaseReason = reason;
      await new Promise<void>((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      expect(signal.reason).toBe(reason);
      return references.map((item) => ({
        status: "omitted" as const,
        reference: item,
        reason: "Receipt omitted because the receipt phase timed out.",
      }));
    });
    const renderExpensePdf = vi.fn<ExportRouteDependencies["renderExpensePdf"]>(
      async () => SMALL_PDF,
    );
    const harness = await createHarness({
      directory: directoryFixture,
      dependencies: {
        collectExpenseMetadata: vi.fn(async () => bundle),
        downloadExpenseReceipts,
        renderExpensePdf,
      },
    });
    const token = await viewerToken();
    const pending = harness.addon.handle(
      validExportRequest(token, EXPENSE_EXPORT_API_PATH),
    );
    await vi.waitFor(() => expect(receiptSignal).toBeDefined());

    await vi.advanceTimersByTimeAsync(240_000);
    const response = await pending;
    expect(response.status).toBe(200);
    expect(phaseReason?.message).toBe("RECEIPT_PHASE_DEADLINE");
    expect(Object.isFrozen(phaseReason)).toBe(true);
    expect(receiptSignal!.reason).toBe(phaseReason);
    expect(renderExpensePdf).toHaveBeenCalledWith(
      bundle,
      [
        {
          status: "omitted",
          reference,
          reason: "Receipt omitted because the receipt phase timed out.",
        },
      ],
      expect.any(Object),
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves the real downloader's distinct frozen receipt-item timeout reason", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const reference = receiptReference();
    const directoryFixture = directory();
    const bundle = expenseBundle(directoryFixture, selection, [reference]);
    let itemSignal: AbortSignal | undefined;
    let phaseReason: Error | undefined;
    const downloadReceipt = vi.fn(async (
      _input: unknown,
      options: { readonly abortSignal: AbortSignal },
    ) => {
      itemSignal = options.abortSignal;
      return rejectWhenAborted(options.abortSignal);
    });
    const client = { expenses: { downloadReceipt } } as unknown as ClockifyClient;
    const downloadExpenseReceipts = vi.fn<
      ExportRouteDependencies["downloadExpenseReceipts"]
    >(async (clockifyClient, workspaceId, references, signal, reason) => {
      phaseReason = reason;
      return downloadExpenseReceiptsReal(
        clockifyClient,
        workspaceId,
        references,
        signal,
        reason,
      );
    });
    const renderExpensePdf = vi.fn<ExportRouteDependencies["renderExpensePdf"]>(
      async () => SMALL_PDF,
    );
    const harness = await createHarness({
      directory: directoryFixture,
      dependencies: {
        buildClient: vi.fn(() => client),
        collectExpenseMetadata: vi.fn(async () => bundle),
        downloadExpenseReceipts,
        renderExpensePdf,
      },
    });
    const token = await viewerToken();
    const pending = harness.addon.handle(
      validExportRequest(token, EXPENSE_EXPORT_API_PATH),
    );
    await vi.waitFor(() => expect(itemSignal).toBeDefined());

    await vi.advanceTimersByTimeAsync(15_000);
    expect((await pending).status).toBe(200);
    expect(itemSignal!.reason.message).toBe("RECEIPT_ITEM_DEADLINE");
    expect(Object.isFrozen(itemSignal!.reason)).toBe(true);
    expect(itemSignal!.reason).not.toBe(phaseReason);
    expect(phaseReason?.message).toBe("RECEIPT_PHASE_DEADLINE");
    expect(Object.isFrozen(phaseReason)).toBe(true);
    expect(renderExpensePdf).toHaveBeenCalledWith(
      bundle,
      [
        {
          status: "omitted",
          reference,
          reason: "Receipt omitted because its download timed out.",
        },
      ],
      expect.any(Object),
    );
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not arm or use a receipt-phase timer for a timesheet", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const gate = deferred<Uint8Array>();
    const renderTimesheetPdf = vi.fn<
      ExportRouteDependencies["renderTimesheetPdf"]
    >(async () => gate.promise);
    const harness = await createHarness({ dependencies: { renderTimesheetPdf } });
    const token = await viewerToken();
    const pending = harness.addon.handle(validExportRequest(token));
    await vi.waitFor(() => expect(renderTimesheetPdf).toHaveBeenCalledOnce());

    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(240_000);
    const renderOptions = renderTimesheetPdf.mock.calls[0]![1];
    expect(renderOptions.signal.aborted).toBe(false);
    gate.resolve(SMALL_PDF);
    expect((await pending).status).toBe(200);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("export admission and finally cleanup", () => {
  it("rejects a concurrent export in the same workspace and admits it after release", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const gate = deferred<UserDirectory>();
    const directoryFixture = directory();
    let firstCall = true;
    const collectUserDirectory = vi.fn<
      ExportRouteDependencies["collectUserDirectory"]
    >(async () => {
      if (firstCall) {
        firstCall = false;
        return gate.promise;
      }
      return directoryFixture;
    });
    const harness = await createHarness({ dependencies: { collectUserDirectory } });
    const token = await viewerToken();
    const first = harness.addon.handle(validExportRequest(token));
    await vi.waitFor(() => expect(collectUserDirectory).toHaveBeenCalledTimes(1));

    expectJsonError(
      await harness.addon.handle(
        apiRequest("POST", TIMESHEET_EXPORT_API_PATH, { token, body: {} }),
      ),
      "INVALID_REQUEST",
    );
    expectJsonError(
      await harness.addon.handle(validExportRequest(token, EXPENSE_EXPORT_API_PATH)),
      "EXPORT_BUSY",
    );
    expect(collectUserDirectory).toHaveBeenCalledTimes(1);
    expect(
      (await harness.addon.handle(apiRequest("GET", USERS_API_PATH, { token }))).status,
    ).toBe(200);
    expect(collectUserDirectory).toHaveBeenCalledTimes(2);

    gate.resolve(directoryFixture);
    expect((await first).status).toBe(200);
    expect((await harness.addon.handle(validExportRequest(token))).status).toBe(200);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("allows two process-wide exports, rejects the third, and releases the process slot", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const workspaces = ["workspace-a", "workspace-b", "workspace-c"] as const;
    const gates: Map<string, ReturnType<typeof deferred<UserDirectory>>> = new Map([
      [workspaces[0], deferred<UserDirectory>()],
      [workspaces[1], deferred<UserDirectory>()],
    ]);
    const collectUserDirectory = vi.fn<
      ExportRouteDependencies["collectUserDirectory"]
    >(async (_client, workspaceId) => {
      const gate = gates.get(workspaceId);
      return gate === undefined ? directory(workspaceId) : gate.promise;
    });
    const harness = await createHarness({
      rows: workspaces.map((workspaceId) => installation(workspaceId)),
      dependencies: { collectUserDirectory },
    });
    const tokens = await Promise.all(
      workspaces.map((workspaceId) => viewerToken({ workspaceId })),
    );
    const first = harness.addon.handle(validExportRequest(tokens[0]!));
    const second = harness.addon.handle(validExportRequest(tokens[1]!));
    await vi.waitFor(() => expect(collectUserDirectory).toHaveBeenCalledTimes(2));

    expectJsonError(
      await harness.addon.handle(validExportRequest(tokens[2]!)),
      "EXPORT_BUSY",
    );
    expect(collectUserDirectory).toHaveBeenCalledTimes(2);

    gates.get(workspaces[0])!.resolve(directory(workspaces[0]));
    gates.get(workspaces[1])!.resolve(directory(workspaces[1]));
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect((await harness.addon.handle(validExportRequest(tokens[2]!))).status).toBe(200);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases admission after receipt and renderer failures", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const downloadExpenseReceipts = vi.fn<
      ExportRouteDependencies["downloadExpenseReceipts"]
    >()
      .mockRejectedValueOnce(new AppError("UPSTREAM_FAILED"))
      .mockResolvedValue([]);
    const renderTimesheetPdf = vi.fn<
      ExportRouteDependencies["renderTimesheetPdf"]
    >()
      .mockRejectedValueOnce(new AppError("PDF_LIMIT_EXCEEDED"))
      .mockResolvedValue(SMALL_PDF);
    const harness = await createHarness({
      dependencies: { downloadExpenseReceipts, renderTimesheetPdf },
    });
    const token = await viewerToken();

    expectJsonError(
      await harness.addon.handle(validExportRequest(token, EXPENSE_EXPORT_API_PATH)),
      "UPSTREAM_FAILED",
    );
    expect(
      (await harness.addon.handle(validExportRequest(token, EXPENSE_EXPORT_API_PATH))).status,
    ).toBe(200);
    expectJsonError(
      await harness.addon.handle(validExportRequest(token)),
      "PDF_LIMIT_EXCEEDED",
    );
    expect((await harness.addon.handle(validExportRequest(token))).status).toBe(200);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("treats a raw/default abort during receipts as terminal, never an omission", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const rawAbort = AbortSignal.abort().reason;
    const downloadExpenseReceipts = vi.fn<
      ExportRouteDependencies["downloadExpenseReceipts"]
    >()
      .mockRejectedValueOnce(rawAbort)
      .mockResolvedValue([]);
    const harness = await createHarness({ dependencies: { downloadExpenseReceipts } });
    const token = await viewerToken();

    expectJsonError(
      await harness.addon.handle(validExportRequest(token, EXPENSE_EXPORT_API_PATH)),
      "UPSTREAM_FAILED",
    );
    expect(harness.dependencies.renderExpensePdf).not.toHaveBeenCalled();
    expect(
      (await harness.addon.handle(validExportRequest(token, EXPENSE_EXPORT_API_PATH))).status,
    ).toBe(200);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases admission after build-client and collector failures", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const client = {} as ClockifyClient;
    const buildClient = vi.fn<ExportRouteDependencies["buildClient"]>()
      .mockImplementationOnce(() => {
        throw new Error("build fixture");
      })
      .mockReturnValue(client);
    const collectUserDirectory = vi.fn<
      ExportRouteDependencies["collectUserDirectory"]
    >()
      .mockRejectedValueOnce(new AppError("DATA_INVALID"))
      .mockResolvedValue(directory());
    const harness = await createHarness({
      dependencies: { buildClient, collectUserDirectory },
    });
    const token = await viewerToken();

    expectJsonError(
      await harness.addon.handle(validExportRequest(token)),
      "INTERNAL_ERROR",
    );
    expectJsonError(
      await harness.addon.handle(validExportRequest(token)),
      "DATA_INVALID",
    );
    expect((await harness.addon.handle(validExportRequest(token))).status).toBe(200);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases admission when response construction throws after rendering", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const goodBundle = timesheetBundle(directory());
    const hostileUser = { ...goodBundle.user };
    Object.defineProperty(hostileUser, "name", {
      enumerable: true,
      get: () => {
        throw new Error("response construction fixture");
      },
    });
    const hostileBundle: TimesheetBundle = { ...goodBundle, user: hostileUser };
    const collectTimesheetData = vi.fn<
      ExportRouteDependencies["collectTimesheetData"]
    >()
      .mockResolvedValueOnce(hostileBundle)
      .mockResolvedValue(goodBundle);
    const harness = await createHarness({ dependencies: { collectTimesheetData } });
    const token = await viewerToken();

    expectJsonError(
      await harness.addon.handle(validExportRequest(token)),
      "INTERNAL_ERROR",
    );
    expect((await harness.addon.handle(validExportRequest(token))).status).toBe(200);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("installation revalidation at every phase boundary", () => {
  it("discards work deleted after directory, metadata, receipts, or rendering and releases admission", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const phases = [
      "users-directory",
      "export-directory",
      "timesheet-metadata",
      "expense-metadata",
      "expense-receipts",
      "timesheet-render",
      "expense-render",
    ] as const;

    for (const phase of phases) {
      const directoryFixture = directory();
      let db: Database.Database | undefined;
      let deleteEnabled = true;
      const deleteAt = (candidate: (typeof phases)[number]): void => {
        if (!deleteEnabled || phase !== candidate) return;
        db!
          .prepare("DELETE FROM installations WHERE workspace_id = ? AND addon_id = ?")
          .run(WORKSPACE_ID, ADDON_ID);
      };
      const collectUserDirectory = vi.fn<
        ExportRouteDependencies["collectUserDirectory"]
      >(async () => {
        deleteAt(phase === "users-directory" ? "users-directory" : "export-directory");
        return directoryFixture;
      });
      const collectTimesheetData = vi.fn<
        ExportRouteDependencies["collectTimesheetData"]
      >(async () => {
        deleteAt("timesheet-metadata");
        return timesheetBundle(directoryFixture);
      });
      const collectExpenseMetadata = vi.fn<
        ExportRouteDependencies["collectExpenseMetadata"]
      >(async () => {
        deleteAt("expense-metadata");
        return expenseBundle(directoryFixture);
      });
      const downloadExpenseReceipts = vi.fn<
        ExportRouteDependencies["downloadExpenseReceipts"]
      >(async () => {
        deleteAt("expense-receipts");
        return [];
      });
      const renderTimesheetPdf = vi.fn<
        ExportRouteDependencies["renderTimesheetPdf"]
      >(async () => {
        deleteAt("timesheet-render");
        return SMALL_PDF;
      });
      const renderExpensePdf = vi.fn<
        ExportRouteDependencies["renderExpensePdf"]
      >(async () => {
        deleteAt("expense-render");
        return SMALL_PDF;
      });
      const harness = await createHarness({
        dependencies: {
          collectUserDirectory,
          collectTimesheetData,
          collectExpenseMetadata,
          downloadExpenseReceipts,
          renderTimesheetPdf,
          renderExpensePdf,
        },
      });
      db = harness.db;
      const token = await viewerToken();
      const isUsers = phase === "users-directory";
      const isExpense = phase.startsWith("expense-");
      const request = isUsers
        ? apiRequest("GET", USERS_API_PATH, { token })
        : validExportRequest(
            token,
            isExpense ? EXPENSE_EXPORT_API_PATH : TIMESHEET_EXPORT_API_PATH,
          );

      const response = await harness.addon.handle(request);
      expectJsonError(response, "ADDON_INACTIVE");
      expect(response.body).not.toBeInstanceOf(Uint8Array);
      expect(vi.getTimerCount()).toBe(0);

      deleteEnabled = false;
      await harness.rawStore.save({ ...installation(), installedAt: 2 });
      expect((await harness.addon.handle(request)).status).toBe(200);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it("discards an export disabled after metadata and releases admission", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    let db: Database.Database | undefined;
    let disable = true;
    const collectTimesheetData = vi.fn<
      ExportRouteDependencies["collectTimesheetData"]
    >(async (_client, _workspaceId, users, chosen) => {
      if (disable) {
        expect(updateInstallationStatus(db!, WORKSPACE_ID, ADDON_ID, "INACTIVE")).toBe(true);
      }
      return timesheetBundle(users, chosen);
    });
    const harness = await createHarness({ dependencies: { collectTimesheetData } });
    db = harness.db;
    const token = await viewerToken();

    expectJsonError(
      await harness.addon.handle(validExportRequest(token)),
      "ADDON_INACTIVE",
    );
    disable = false;
    expect(updateInstallationStatus(harness.db, WORKSPACE_ID, ADDON_ID, "ACTIVE")).toBe(true);
    expect((await harness.addon.handle(validExportRequest(token))).status).toBe(200);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("PDF byte and filename response boundaries", () => {
  it("rejects a non-Uint8Array body and more than 50 MiB, releasing after each failure", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const overLimit = new Uint8Array(50 * 1024 * 1024 + 1);
    const renderTimesheetPdf = vi.fn<
      ExportRouteDependencies["renderTimesheetPdf"]
    >()
      .mockResolvedValueOnce("not binary" as unknown as Uint8Array)
      .mockResolvedValueOnce(overLimit)
      .mockResolvedValue(SMALL_PDF);
    const harness = await createHarness({ dependencies: { renderTimesheetPdf } });
    const token = await viewerToken();

    expectJsonError(
      await harness.addon.handle(validExportRequest(token)),
      "INTERNAL_ERROR",
    );
    expectJsonError(
      await harness.addon.handle(validExportRequest(token)),
      "PDF_LIMIT_EXCEEDED",
    );
    const recovered = await harness.addon.handle(validExportRequest(token));
    expect(recovered.status).toBe(200);
    expect(recovered.body).toBe(SMALL_PDF);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("sanitizes path/control/dot attacks, caps the user fragment, and RFC5987-encodes punctuation", async () => {
    const hostileName = ` ..\\/\r\n\ud800Đorđe !'()* ć ${"x".repeat(100)}.. `;
    const directoryFixture = directory(
      WORKSPACE_ID,
      { approvals: false, expenses: true },
      hostileName,
    );
    const harness = await createHarness({ directory: directoryFixture });
    const token = await viewerToken();
    const response = await harness.addon.handle(
      apiRequest("POST", TIMESHEET_EXPORT_API_PATH, {
        token,
        body: selection,
        headers: { "x-filename": "REQUEST_HEADER_ATTACK" },
      }),
    );
    const dispositionValue = response.headers?.["content-disposition"];
    expect(typeof dispositionValue).toBe("string");
    if (typeof dispositionValue !== "string") throw new Error("Missing content disposition");
    const disposition = dispositionValue;
    expect(disposition).toContain(
      'filename="timesheet-2026-01-02-to-2026-01-03.pdf"',
    );
    expect(disposition).not.toContain("REQUEST_HEADER_ATTACK");
    expect(disposition).not.toMatch(/[\r\n]/);
    const encoded = disposition.split("filename*=UTF-8''")[1]!;
    expect(encoded).toContain("%C4%90or%C4%91e");
    expect(encoded).toContain("%21%27%28%29%2A");
    expect(encoded).not.toMatch(/[!'()*]/);
    const display = decodeURIComponent(encoded);
    expect(display).not.toContain("/");
    expect(display).not.toContain("\\");
    expect(display).not.toContain("..");
    expect(display).not.toContain("\ud800");
    const prefix = "timesheet-";
    const suffix = `-${START_DATE}-to-${END_DATE}.pdf`;
    expect(display.startsWith(prefix)).toBe(true);
    expect(display.endsWith(suffix)).toBe(true);
    const fragment = display.slice(prefix.length, -suffix.length);
    expect(Array.from(fragment).length).toBeLessThanOrEqual(80);
  });

  it("falls back to user for a blank sanitized fragment", async () => {
    const harness = await createHarness({
      directory: directory(
        WORKSPACE_ID,
        { approvals: false, expenses: true },
        "   ",
      ),
    });
    const token = await viewerToken();
    const response = await harness.addon.handle(validExportRequest(token));
    expect(response.headers?.["content-disposition"]).toContain(
      `filename*=UTF-8''timesheet-user-${START_DATE}-to-${END_DATE}.pdf`,
    );
  });
});
