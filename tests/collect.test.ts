import { describe, expect, it, vi } from "vitest";
import type { ClockifyInstallationContext } from "@apet97/clockify-addon-sdk/clockify";
import type { PersistedInstallationContext } from "../src/store.js";
import { buildClockifyClient } from "../src/clockify/client.js";
import {
  collectApprovals,
  collectExpenseMetadata,
  collectTimesheetData,
  collectUserDirectory,
  createRecordCounter,
  downloadExpenseReceipts,
} from "../src/clockify/collect.js";
import type {
  ReceiptReference,
  Selection,
  UserDirectory,
} from "../src/domain/model.js";

const WORKSPACE_ID = "workspace-fixture";
const USER_ID = "user-fixture";

const installation: ClockifyInstallationContext = {
  workspaceId: WORKSPACE_ID,
  addonId: "addon-fixture",
  addonUserId: "addon-user-fixture",
  asUser: USER_ID,
  apiUrl: "https://developer.clockify.me/api",
  authToken: "addon-token-fixture",
  installedAt: 1,
};

interface SeenRequest {
  readonly url: URL;
  readonly headers: Headers;
  readonly signal: AbortSignal;
}

type FixtureHandler = (request: Request) => Response | Promise<Response>;

function createSdkFixture(handler: FixtureHandler) {
  const requests: SeenRequest[] = [];
  const fetchOverride: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    requests.push({
      url: new URL(request.url),
      headers: new Headers(request.headers),
      signal: request.signal,
    });
    return handler(request);
  };

  return {
    client: buildClockifyClient(installation, fetchOverride),
    requests,
  };
}

function jsonResponse(body: unknown, lastPage: string | null = "true"): Response {
  const headers = new Headers({ "content-type": "application/json" });
  if (lastPage !== null) headers.set("Last-Page", lastPage);
  return new Response(JSON.stringify(body), { status: 200, headers });
}

interface PageFixture {
  readonly body: unknown;
  readonly lastPage?: string | null;
}

type PageSource = (page: number, url: URL) => PageFixture;

interface ApiFixtureOptions {
  readonly users?: PageSource;
  readonly timeEntries?: PageSource;
  readonly approvals?: PageSource;
  readonly expenses?: PageSource;
  readonly workspace?: unknown;
  readonly receipt?: FixtureHandler;
}

function rawUser(id = USER_ID, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: `User ${id}`,
    email: `${id}@example.invalid`,
    status: "ACTIVE",
    settings: {
      dateFormat: "YYYY-MM-DD",
      timeFormat: "HOUR24",
      timeZone: "Europe/Belgrade",
      weekStart: "MONDAY",
    },
    ...overrides,
  };
}

function rawWorkspace(overrides: Record<string, unknown> = {}) {
  return {
    id: WORKSPACE_ID,
    name: "Fixture workspace",
    features: ["APPROVAL", "EXPENSES"],
    currencies: [{ code: "EUR", isDefault: true }],
    ...overrides,
  };
}

function rawTimeEntry(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    userId: USER_ID,
    workspaceId: WORKSPACE_ID,
    billable: true,
    description: `Entry ${id}`,
    isLocked: false,
    type: "REGULAR",
    timeInterval: {
      start: "2026-10-25T08:00:00Z",
      end: "2026-10-25T09:00:00Z",
    },
    project: { id: `project-${id}`, name: "Hydrated project", color: "#123456" },
    task: { id: `task-${id}`, name: "Hydrated task" },
    hourlyRate: { amount: 10_000, currency: "EUR" },
    costRate: { amount: 5_000, currency: "EUR" },
    ...overrides,
  };
}

function rawExpense(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    userId: USER_ID,
    workspaceId: WORKSPACE_ID,
    billable: true,
    date: "2026-10-25T12:00:00Z",
    total: 1_250,
    notes: `Expense ${id}`,
    fileId: `file-${id}`,
    fileName: `${id}.png`,
    project: { id: `project-${id}`, name: "Hydrated project", color: "#123456" },
    task: { id: `task-${id}`, name: "Hydrated task" },
    category: { id: `category-${id}`, name: "Travel" },
    ...overrides,
  };
}

function rawApproval(
  id: string,
  type: "TIMESHEET" | "EXPENSE" | "TIMESHEET_AND_EXPENSE" = "TIMESHEET",
  overrides: Record<string, unknown> = {},
) {
  return {
    approvalRequest: {
      id,
      owner: { userId: USER_ID },
      type,
      dateRange: {
        start: "2026-10-24T22:00:00Z",
        end: "2026-10-25T22:59:59Z",
      },
      status: {
        state: "APPROVED",
        updatedAt: "2026-10-26T08:00:00Z",
        updatedByUserName: "Approver",
        note: "Approved fixture",
      },
    },
    trackedTime: "PT1H",
    approvedTime: "PT1H",
    billableTime: "PT1H",
    breakTime: "PT0S",
    billableAmount: 10_000,
    costAmount: 5_000,
    expenseTotal: 1_250,
    ...overrides,
  };
}

function pageNumber(url: URL): number {
  return Number(url.searchParams.get("page"));
}

function sendPage(source: PageSource | undefined, fallback: unknown, url: URL): Response {
  const fixture = source?.(pageNumber(url), url) ?? { body: fallback };
  return jsonResponse(
    fixture.body,
    fixture.lastPage === undefined ? "true" : fixture.lastPage,
  );
}

function createApiFixture(options: ApiFixtureOptions = {}) {
  return createSdkFixture((request) => {
    const url = new URL(request.url);
    const path = url.pathname;
    if (/\/expenses\/[^/]+\/files\/[^/]+$/.test(path)) {
      if (options.receipt === undefined) {
        throw new Error(`Unexpected receipt request: ${url}`);
      }
      return options.receipt(request);
    }
    if (path.endsWith(`/workspaces/${WORKSPACE_ID}/users`)) {
      return sendPage(options.users, [rawUser()], url);
    }
    if (path.endsWith(`/workspaces/${WORKSPACE_ID}/user/${USER_ID}/time-entries`)) {
      return sendPage(options.timeEntries, [], url);
    }
    if (path.endsWith(`/workspaces/${WORKSPACE_ID}/approval-requests`)) {
      return sendPage(options.approvals, [], url);
    }
    if (path.endsWith(`/workspaces/${WORKSPACE_ID}/expenses`)) {
      return sendPage(
        options.expenses,
        { expenses: { expenses: [], count: 0 }, dailyTotals: [], weeklyTotals: [] },
        url,
      );
    }
    if (path.endsWith(`/workspaces/${WORKSPACE_ID}`)) {
      return jsonResponse(options.workspace ?? rawWorkspace(), null);
    }
    throw new Error(`Unexpected Clockify request: ${url}`);
  });
}

const selection: Selection = {
  userId: USER_ID,
  startDate: "2026-10-25",
  endDate: "2026-10-25",
};

async function directoryWith(
  workspaceOverrides: Record<string, unknown> = {},
): Promise<UserDirectory> {
  const fixture = createApiFixture({ workspace: rawWorkspace(workspaceOverrides) });
  return collectUserDirectory(fixture.client, WORKSPACE_ID, new AbortController().signal);
}

async function expectAppErrorCode(
  operation: Promise<unknown>,
  code: string,
): Promise<void> {
  try {
    await operation;
    expect.unreachable(`Expected ${code}`);
  } catch (error) {
    expect(error).toMatchObject({ code });
  }
}

function usersRequests(requests: readonly SeenRequest[]): SeenRequest[] {
  return requests.filter((request) => request.url.pathname.endsWith("/users"));
}

function approvalRequests(requests: readonly SeenRequest[]): SeenRequest[] {
  return requests.filter((request) => request.url.pathname.endsWith("/approval-requests"));
}

describe("buildClockifyClient", () => {
  it("fails closed when the installed API URL cannot be resolved", () => {
    expect(() =>
      buildClockifyClient({
        ...installation,
        apiUrl: "http://not-clockify.invalid/api",
      }),
    ).toThrow(/valid Clockify API URL/);
  });

  it("uses the resolved base URL, add-on token, and four configured retries", async () => {
    let attempts = 0;
    const fixture = createSdkFixture(() => {
      attempts += 1;
      if (attempts <= 4) {
        return new Response("temporary", {
          status: 503,
          headers: { "Retry-After": "0" },
        });
      }
      return jsonResponse([]);
    });

    await fixture.client.users.list({
      workspaceId: WORKSPACE_ID,
      status: "ALL",
      page: 1,
      "page-size": 200,
      "include-roles": false,
    });

    expect(attempts).toBe(5);
    expect(fixture.requests).toHaveLength(5);
    for (const request of fixture.requests) {
      expect(request.url.origin).toBe("https://developer.clockify.me");
      expect(request.url.pathname).toBe(
        `/api/v1/workspaces/${WORKSPACE_ID}/users`,
      );
      expect(request.headers.get("X-Addon-Token")).toBe("addon-token-fixture");
    }
  });

  it("uses X-RateLimit-Reset before retrying a read request", async () => {
    const now = new Date("2026-10-25T12:00:00Z");
    const resetAt = new Date(now.getTime() + 3_000);
    vi.useFakeTimers();
    vi.setSystemTime(now);
    let attempts = 0;
    const fixture = createSdkFixture(() => {
      attempts += 1;
      if (attempts === 1) {
        return new Response("limited", {
          status: 429,
          headers: {
            "X-RateLimit-Reset": String(Math.floor(resetAt.getTime() / 1_000)),
          },
        });
      }
      return jsonResponse([]);
    });

    try {
      const pending = fixture.client.users.list({
        workspaceId: WORKSPACE_ID,
        status: "ALL",
        page: 1,
        "page-size": 200,
        "include-roles": false,
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(attempts).toBe(1);

      await vi.advanceTimersByTimeAsync(2_999);
      expect(attempts).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      await vi.runAllTimersAsync();
      await pending;

      expect(attempts).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to the signed backendUrl when the installed API URL cannot be resolved", async () => {
    const requests: SeenRequest[] = [];
    const fetchOverride: typeof fetch = async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      requests.push({
        url: new URL(request.url),
        headers: new Headers(request.headers),
        signal: request.signal,
      });
      return jsonResponse([]);
    };

    const fallbackInstallation = {
      ...installation,
      apiUrl: "not-a-url",
      backendUrl: "https://api.clockify.me/api",
    } as const;

    const client = buildClockifyClient(
      fallbackInstallation as PersistedInstallationContext,
      fetchOverride,
    );

    await client.users.list({
      workspaceId: WORKSPACE_ID,
      status: "ALL",
      page: 1,
      "page-size": 200,
      "include-roles": false,
    });

    expect(requests).toHaveLength(1);
    const first = requests[0];
    expect(first).toBeDefined();
    if (first !== undefined) {
      expect(first.url.origin).toBe("https://api.clockify.me");
      expect(first.url.pathname).toBe(`/api/v1/workspaces/${WORKSPACE_ID}/users`);
      expect(first.headers.get("X-Addon-Token")).toBe("addon-token-fixture");
    }
  });

  it("prefers the installed apiUrl over a different signed backendUrl", async () => {
    const requests: SeenRequest[] = [];
    const fetchOverride: typeof fetch = async (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      requests.push({
        url: new URL(request.url),
        headers: new Headers(request.headers),
        signal: request.signal,
      });
      return jsonResponse([]);
    };

    const precedenceInstallation = {
      ...installation,
      apiUrl: "https://developer.clockify.me/api",
      backendUrl: "https://api.clockify.me/api",
    } as const;

    const client = buildClockifyClient(
      precedenceInstallation as PersistedInstallationContext,
      fetchOverride,
    );

    await client.users.list({
      workspaceId: WORKSPACE_ID,
      status: "ALL",
      page: 1,
      "page-size": 200,
      "include-roles": false,
    });

    expect(requests).toHaveLength(1);
    const first = requests[0];
    expect(first).toBeDefined();
    if (first !== undefined) {
      expect(first.url.origin).toBe("https://developer.clockify.me");
      expect(first.url.pathname).toBe(`/api/v1/workspaces/${WORKSPACE_ID}/users`);
      expect(first.headers.get("X-Addon-Token")).toBe("addon-token-fixture");
    }
  });
});

describe("strict response-aware pagination", () => {
  it.each([
    ["missing", null, [rawUser()]],
    ["malformed", "not-a-boolean", [rawUser()]],
    ["false plus empty", "false", []],
  ])("rejects a %s Last-Page state for bare arrays", async (_name, lastPage, body) => {
    const fixture = createApiFixture({
      users: () => ({ body, lastPage }),
    });

    await expectAppErrorCode(
      collectUserDirectory(fixture.client, WORKSPACE_ID, new AbortController().signal),
      "UPSTREAM_FAILED",
    );
  });

  it.each([
    ["missing", null, [rawTimeEntry("entry-1")]],
    ["malformed", "1", [rawTimeEntry("entry-1")]],
    ["false plus empty", "false", []],
  ])("applies the same %s rule to time-entry pages", async (_name, lastPage, body) => {
    const directory = await directoryWith({ features: [] });
    const fixture = createApiFixture({
      timeEntries: () => ({ body, lastPage }),
    });

    await expectAppErrorCode(
      collectTimesheetData(
        fixture.client,
        WORKSPACE_ID,
        directory,
        selection,
        new AbortController().signal,
      ),
      "UPSTREAM_FAILED",
    );
  });

  it("applies the same strict header parser to approval pages", async () => {
    const directory = await directoryWith();
    const fixture = createApiFixture({
      approvals: () => ({ body: [], lastPage: "yes" }),
    });

    await expectAppErrorCode(
      collectTimesheetData(
        fixture.client,
        WORKSPACE_ID,
        directory,
        selection,
        new AbortController().signal,
      ),
      "UPSTREAM_FAILED",
    );
  });

  it.each([
    ["missing", null, [rawExpense("expense-1")]],
    ["malformed", "TRUE!", [rawExpense("expense-1")]],
    ["false plus empty", "false", []],
  ])("rejects a %s Last-Page state for expense envelopes", async (_name, lastPage, rows) => {
    const directory = await directoryWith({ features: ["EXPENSES"] });
    const fixture = createApiFixture({
      expenses: () => ({
        body: { expenses: { expenses: rows, count: rows.length } },
        lastPage,
      }),
    });

    await expectAppErrorCode(
      collectExpenseMetadata(
        fixture.client,
        WORKSPACE_ID,
        directory,
        selection,
        new AbortController().signal,
      ),
      "UPSTREAM_FAILED",
    );
  });

  it("accepts empty and full 200-row terminal bare-array pages", async () => {
    const emptyFixture = createApiFixture({ users: () => ({ body: [] }) });
    const empty = await collectUserDirectory(
      emptyFixture.client,
      WORKSPACE_ID,
      new AbortController().signal,
    );
    expect(empty.users).toEqual([]);
    expect(usersRequests(emptyFixture.requests)).toHaveLength(1);

    const users = Array.from({ length: 200 }, (_, index) =>
      rawUser(index === 0 ? USER_ID : `user-${index}`),
    );
    const fullFixture = createApiFixture({ users: () => ({ body: users }) });
    const full = await collectUserDirectory(
      fullFixture.client,
      WORKSPACE_ID,
      new AbortController().signal,
    );
    expect(full.users).toHaveLength(200);
    expect(usersRequests(fullFixture.requests)).toHaveLength(1);
  });

  it("accepts a full 200-row terminal expense envelope", async () => {
    const directory = await directoryWith({ features: ["EXPENSES"] });
    const rows = Array.from({ length: 200 }, (_, index) => rawExpense(`expense-${index}`));
    const fixture = createApiFixture({
      expenses: () => ({ body: { expenses: { expenses: rows, count: rows.length } } }),
    });

    const bundle = await collectExpenseMetadata(
      fixture.client,
      WORKSPACE_ID,
      directory,
      selection,
      new AbortController().signal,
    );

    expect(bundle.expenses).toHaveLength(200);
    expect(
      fixture.requests.filter((request) => request.url.pathname.endsWith("/expenses")),
    ).toHaveLength(1);
  });

  it("accepts full 200-row terminal time-entry and approval pages", async () => {
    const noApprovalDirectory = await directoryWith({ features: [] });
    const entries = Array.from({ length: 200 }, (_, index) => rawTimeEntry(`entry-${index}`));
    const entryFixture = createApiFixture({ timeEntries: () => ({ body: entries }) });
    const timesheet = await collectTimesheetData(
      entryFixture.client,
      WORKSPACE_ID,
      noApprovalDirectory,
      selection,
      new AbortController().signal,
    );
    expect(timesheet.entries).toHaveLength(200);

    const approvalDirectory = await directoryWith();
    const approvals = Array.from({ length: 200 }, (_, index) =>
      rawApproval(`approval-${index}`),
    );
    const approvalFixture = createApiFixture({
      approvals: (_page, url) => ({
        body: url.searchParams.get("status") === "PENDING" ? approvals : [],
      }),
    });
    const approved = await collectTimesheetData(
      approvalFixture.client,
      WORKSPACE_ID,
      approvalDirectory,
      selection,
      new AbortController().signal,
    );
    expect(approved.approvalContext.exactApprovalHistory).toHaveLength(200);
  });

  it("rejects page 100 continuation for bare arrays and expense envelopes", async () => {
    const userFixture = createApiFixture({
      users: (page) => ({ body: [rawUser(`page-user-${page}`)], lastPage: "false" }),
    });
    await expectAppErrorCode(
      collectUserDirectory(userFixture.client, WORKSPACE_ID, new AbortController().signal),
      "DATA_LIMIT_EXCEEDED",
    );
    expect(usersRequests(userFixture.requests)).toHaveLength(100);

    const directory = await directoryWith({ features: ["EXPENSES"] });
    const expenseFixture = createApiFixture({
      expenses: (page) => ({
        body: { expenses: { expenses: [rawExpense(`page-expense-${page}`)], count: 1 } },
        lastPage: "false",
      }),
    });
    await expectAppErrorCode(
      collectExpenseMetadata(
        expenseFixture.client,
        WORKSPACE_ID,
        directory,
        selection,
        new AbortController().signal,
      ),
      "DATA_LIMIT_EXCEEDED",
    );
    expect(
      expenseFixture.requests.filter((request) => request.url.pathname.endsWith("/expenses")),
    ).toHaveLength(100);
  });

  it("rejects malformed bare-array bodies and malformed expense envelopes", async () => {
    const userFixture = createApiFixture({ users: () => ({ body: { users: [] } }) });
    await expectAppErrorCode(
      collectUserDirectory(userFixture.client, WORKSPACE_ID, new AbortController().signal),
      "UPSTREAM_FAILED",
    );

    const directory = await directoryWith({ features: ["EXPENSES"] });
    const expenseFixture = createApiFixture({ expenses: () => ({ body: [] }) });
    await expectAppErrorCode(
      collectExpenseMetadata(
        expenseFixture.client,
        WORKSPACE_ID,
        directory,
        selection,
        new AbortController().signal,
      ),
      "UPSTREAM_FAILED",
    );
  });
});

describe("record identity and limits", () => {
  it("rejects duplicate user IDs", async () => {
    const fixture = createApiFixture({ users: () => ({ body: [rawUser(), rawUser()] }) });
    await expectAppErrorCode(
      collectUserDirectory(fixture.client, WORKSPACE_ID, new AbortController().signal),
      "UPSTREAM_FAILED",
    );
  });

  it("rejects duplicate time-entry IDs", async () => {
    const directory = await directoryWith({ features: [] });
    const fixture = createApiFixture({
      timeEntries: () => ({ body: [rawTimeEntry("duplicate"), rawTimeEntry("duplicate")] }),
    });
    await expectAppErrorCode(
      collectTimesheetData(
        fixture.client,
        WORKSPACE_ID,
        directory,
        selection,
        new AbortController().signal,
      ),
      "UPSTREAM_FAILED",
    );
  });

  it("rejects duplicate approval IDs across status queries", async () => {
    const directory = await directoryWith();
    const fixture = createApiFixture({
      approvals: (_page, url) => ({
        body:
          url.searchParams.get("status") === "WITHDRAWN_APPROVAL"
            ? []
            : [rawApproval("duplicate-approval")],
      }),
    });
    await expectAppErrorCode(
      collectTimesheetData(
        fixture.client,
        WORKSPACE_ID,
        directory,
        selection,
        new AbortController().signal,
      ),
      "UPSTREAM_FAILED",
    );
  });

  it("rejects duplicate expense IDs", async () => {
    const directory = await directoryWith({ features: ["EXPENSES"] });
    const fixture = createApiFixture({
      expenses: () => ({
        body: {
          expenses: {
            expenses: [rawExpense("duplicate"), rawExpense("duplicate")],
            count: 2,
          },
        },
      }),
    });
    await expectAppErrorCode(
      collectExpenseMetadata(
        fixture.client,
        WORKSPACE_ID,
        directory,
        selection,
        new AbortController().signal,
      ),
      "UPSTREAM_FAILED",
    );
  });

  it("enforces the 20,000-row limit before accepting a terminal user page", async () => {
    const rows = Array.from({ length: 20_001 }, (_, index) => rawUser(`limit-user-${index}`));
    const fixture = createApiFixture({ users: () => ({ body: rows }) });
    await expectAppErrorCode(
      collectUserDirectory(fixture.client, WORKSPACE_ID, new AbortController().signal),
      "DATA_LIMIT_EXCEEDED",
    );
  });

  it("enforces the 20,000-row limit for an expense envelope", async () => {
    const directory = await directoryWith({ features: ["EXPENSES"] });
    const rows = Array.from({ length: 20_001 }, (_, index) => rawExpense(`limit-${index}`));
    const fixture = createApiFixture({
      expenses: () => ({ body: { expenses: { expenses: rows, count: rows.length } } }),
    });
    await expectAppErrorCode(
      collectExpenseMetadata(
        fixture.client,
        WORKSPACE_ID,
        directory,
        selection,
        new AbortController().signal,
      ),
      "DATA_LIMIT_EXCEEDED",
    );
  });

  it("enforces the shared logical limit for time entries and combined approvals", async () => {
    const noApprovalDirectory = await directoryWith({ features: [] });
    const timeFixture = createApiFixture({
      timeEntries: () => ({
        body: Array.from({ length: 20_001 }, (_, index) =>
          rawTimeEntry(`running-${index}`, {
            timeInterval: { start: "2026-10-25T08:00:00Z", end: null },
          }),
        ),
      }),
    });
    await expectAppErrorCode(
      collectTimesheetData(
        timeFixture.client,
        WORKSPACE_ID,
        noApprovalDirectory,
        selection,
        new AbortController().signal,
      ),
      "DATA_LIMIT_EXCEEDED",
    );

    const approvalDirectory = await directoryWith();
    const approvalFixture = createApiFixture({
      approvals: (_page, url) => ({
        body:
          url.searchParams.get("status") === "PENDING"
            ? Array.from({ length: 20_001 }, () => null)
            : [],
      }),
    });
    await expectAppErrorCode(
      collectTimesheetData(
        approvalFixture.client,
        WORKSPACE_ID,
        approvalDirectory,
        selection,
        new AbortController().signal,
      ),
      "DATA_LIMIT_EXCEEDED",
    );
  });

  it("enforces the shared record counter across directory and timesheet data", async () => {
    const counter = createRecordCounter();
    const directoryFixture = createApiFixture({
      workspace: rawWorkspace({ features: [] }),
    });
    const directory = await collectUserDirectory(
      directoryFixture.client,
      WORKSPACE_ID,
      new AbortController().signal,
      counter,
    );
    expect(counter.total).toBe(1);

    const running = Array.from({ length: 20_001 }, (_, index) =>
      rawTimeEntry(`running-${index}`, {
        timeInterval: { start: "2026-10-25T08:00:00Z", end: null },
      }),
    );
    const timeFixture = createApiFixture({
      timeEntries: () => ({ body: running }),
    });

    await expectAppErrorCode(
      collectTimesheetData(
        timeFixture.client,
        WORKSPACE_ID,
        directory,
        selection,
        new AbortController().signal,
        counter,
      ),
      "DATA_LIMIT_EXCEEDED",
    );
  });
});

describe("capabilities and approval requests", () => {
  it("makes no approval calls when the workspace capability is unavailable", async () => {
    const directory = await directoryWith({ features: ["EXPENSES"] });
    const fixture = createApiFixture();

    const timesheet = await collectTimesheetData(
      fixture.client,
      WORKSPACE_ID,
      directory,
      selection,
      new AbortController().signal,
    );
    const expense = await collectExpenseMetadata(
      fixture.client,
      WORKSPACE_ID,
      directory,
      selection,
      new AbortController().signal,
    );

    expect(approvalRequests(fixture.requests)).toEqual([]);
    expect(timesheet.approvalContext.approvalsAvailable).toBe(false);
    expect(expense.approvalContext.approvalsAvailable).toBe(false);
  });

  it("shares a single combined approval fetch between both bundles", async () => {
    const counter = createRecordCounter();
    const directory = await directoryWith();
    const fixture = createApiFixture({
      approvals: (_page, url) => ({
        body:
          url.searchParams.get("status") === "PENDING"
            ? [rawApproval("shared-approval", "TIMESHEET_AND_EXPENSE")]
            : [],
      }),
    });

    const candidates = await collectApprovals(
      fixture.client,
      WORKSPACE_ID,
      USER_ID,
      selection,
      "Europe/Belgrade",
      new AbortController().signal,
      counter,
      ["TIMESHEET", "EXPENSE", "TIMESHEET_AND_EXPENSE"] as const,
    );

    const timesheet = await collectTimesheetData(
      fixture.client,
      WORKSPACE_ID,
      directory,
      selection,
      new AbortController().signal,
      counter,
      candidates,
    );
    const expense = await collectExpenseMetadata(
      fixture.client,
      WORKSPACE_ID,
      directory,
      selection,
      new AbortController().signal,
      counter,
      candidates,
    );

    const calls = approvalRequests(fixture.requests);
    expect(calls).toHaveLength(3);
    expect(calls.map((call) => call.url.searchParams.getAll("types"))).toEqual([
      ["TIMESHEET", "EXPENSE", "TIMESHEET_AND_EXPENSE"],
      ["TIMESHEET", "EXPENSE", "TIMESHEET_AND_EXPENSE"],
      ["TIMESHEET", "EXPENSE", "TIMESHEET_AND_EXPENSE"],
    ]);
    expect(calls.map((call) => call.url.searchParams.get("status"))).toEqual([
      "PENDING",
      "APPROVED",
      "WITHDRAWN_APPROVAL",
    ]);
    expect(timesheet.approvalContext.exactApprovalHistory).toHaveLength(1);
    expect(expense.approvalContext.exactApprovalHistory).toHaveLength(1);
    expect(timesheet.approvalContext.exactApprovalHistory[0]!.id).toBe("shared-approval");
    expect(expense.approvalContext.exactApprovalHistory[0]!.id).toBe("shared-approval");
  });

  it("fetches approvals independently when no shared candidates are supplied", async () => {
    const directory = await directoryWith();
    const fixture = createApiFixture();

    await collectTimesheetData(
      fixture.client,
      WORKSPACE_ID,
      directory,
      selection,
      new AbortController().signal,
    );
    await collectExpenseMetadata(
      fixture.client,
      WORKSPACE_ID,
      directory,
      selection,
      new AbortController().signal,
    );

    const calls = approvalRequests(fixture.requests);
    expect(calls).toHaveLength(6);
    expect(calls.slice(0, 3).map((call) => call.url.searchParams.getAll("types"))).toEqual([
      ["TIMESHEET", "TIMESHEET_AND_EXPENSE"],
      ["TIMESHEET", "TIMESHEET_AND_EXPENSE"],
      ["TIMESHEET", "TIMESHEET_AND_EXPENSE"],
    ]);
    expect(calls.slice(3).map((call) => call.url.searchParams.getAll("types"))).toEqual([
      ["EXPENSE", "TIMESHEET_AND_EXPENSE"],
      ["EXPENSE", "TIMESHEET_AND_EXPENSE"],
      ["EXPENSE", "TIMESHEET_AND_EXPENSE"],
    ]);
    expect(calls.slice(0, 3).map((call) => call.url.searchParams.get("status"))).toEqual([
      "PENDING",
      "APPROVED",
      "WITHDRAWN_APPROVAL",
    ]);
    expect(calls.slice(3).map((call) => call.url.searchParams.get("status"))).toEqual([
      "PENDING",
      "APPROVED",
      "WITHDRAWN_APPROVAL",
    ]);
  });

  it("keeps malformed approval context optional but exposes its warning", async () => {
    const directory = await directoryWith();
    const fixture = createApiFixture({
      approvals: (_page, url) => ({
        body: url.searchParams.get("status") === "PENDING" ? [null] : [],
      }),
    });

    const bundle = await collectTimesheetData(
      fixture.client,
      WORKSPACE_ID,
      directory,
      selection,
      new AbortController().signal,
    );

    expect(bundle.approvalContext.invalidApprovalCount).toBe(1);
    expect(bundle.warnings.some((warning) => /invalid approval/i.test(warning))).toBe(true);
  });
});

describe("expense envelopes, local dates, and default currency", () => {
  it("filters envelope rows by the selected user's local half-open date interval", async () => {
    const directory = await directoryWith({ features: ["EXPENSES"] });
    const rows = [
      rawExpense("inside-a", { date: "2026-10-24T22:00:00Z" }),
      rawExpense("inside-b", { date: "2026-10-25T22:59:59Z" }),
      rawExpense("outside-before", { date: "2026-10-24T21:59:59Z" }),
      rawExpense("outside-after", { date: "2026-10-25T23:00:00Z" }),
    ];
    const fixture = createApiFixture({
      expenses: () => ({
        body: {
          expenses: { expenses: rows, count: 9_999 },
          dailyTotals: [{ date: "ignored", amount: 99_999 }],
          weeklyTotals: [{ date: "ignored", amount: 99_999 }],
        },
      }),
    });

    const bundle = await collectExpenseMetadata(
      fixture.client,
      WORKSPACE_ID,
      directory,
      selection,
      new AbortController().signal,
    );

    expect(bundle.expenses.map((expense) => expense.id)).toEqual(["inside-a", "inside-b"]);
    expect(bundle.expenses.map((expense) => expense.localDate)).toEqual([
      "2026-10-25",
      "2026-10-25",
    ]);
    expect(bundle.defaultExpenseCurrency).toBe("EUR");
    expect(bundle.grandTotal.currency).toBe("EUR");
  });

  it("accepts date-only expense dates and filters them by the user's local date", async () => {
    const directory = await directoryWith({ features: ["EXPENSES"] });
    const rows = [
      rawExpense("inside", { date: "2026-10-25" }),
      rawExpense("outside-before", { date: "2026-10-24" }),
      rawExpense("outside-after", { date: "2026-10-26" }),
    ];
    const fixture = createApiFixture({
      expenses: () => ({
        body: {
          expenses: { expenses: rows, count: 9_999 },
          dailyTotals: [{ date: "ignored", amount: 99_999 }],
          weeklyTotals: [{ date: "ignored", amount: 99_999 }],
        },
      }),
    });

    const bundle = await collectExpenseMetadata(
      fixture.client,
      WORKSPACE_ID,
      directory,
      selection,
      new AbortController().signal,
    );

    expect(bundle.expenses.map((expense) => expense.id)).toEqual(["inside"]);
    expect(bundle.expenses.map((expense) => expense.localDate)).toEqual(["2026-10-25"]);
  });

  it.each([
    ["missing", []],
    ["ambiguous", [{ code: "EUR", isDefault: true }, { code: "USD", isDefault: true }]],
    ["blank", [{ code: "   ", isDefault: true }]],
  ])("rejects a %s workspace default currency", async (_name, currencies) => {
    const directory = await directoryWith({ features: ["EXPENSES"], currencies });
    const fixture = createApiFixture();

    await expectAppErrorCode(
      collectExpenseMetadata(
        fixture.client,
        WORKSPACE_ID,
        directory,
        selection,
        new AbortController().signal,
      ),
      "DATA_INVALID",
    );
    expect(
      fixture.requests.filter((request) => request.url.pathname.endsWith("/expenses")),
    ).toEqual([]);
  });
});

function writeUint32(bytes: Uint8Array, offset: number, value: number): void {
  bytes[offset] = Math.floor(value / 0x1000000) & 0xff;
  bytes[offset + 1] = Math.floor(value / 0x10000) & 0xff;
  bytes[offset + 2] = Math.floor(value / 0x100) & 0xff;
  bytes[offset + 3] = value & 0xff;
}

function receiptPng(width = 2, height = 3): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  writeUint32(bytes, 8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  writeUint32(bytes, 16, width);
  writeUint32(bytes, 20, height);
  return bytes;
}

function receiptReference(index: number): ReceiptReference {
  return {
    expenseId: `receipt-expense-${index}`,
    fileId: `receipt-file-${index}`,
    stableIndex: index,
    date: "2026-10-25",
    projectName: "Receipt project",
    categoryName: "Travel",
    amount: { currency: "EUR", minorUnits: 1_250 + index },
  };
}

describe("abort ownership and receipt batching", () => {
  it("passes cancellation through the real SDK request and preserves the exact reason", async () => {
    const controller = new AbortController();
    const reason = Object.freeze(new Error("DATA_DEADLINE_FIXTURE"));
    const fixture = createSdkFixture(
      (request) =>
        new Promise<Response>((_resolve, reject) => {
          request.signal.addEventListener("abort", () => reject(request.signal.reason), {
            once: true,
          });
        }),
    );

    const pending = collectUserDirectory(fixture.client, WORKSPACE_ID, controller.signal);
    await vi.waitFor(() => expect(fixture.requests).toHaveLength(1));
    controller.abort(reason);

    await expect(pending).rejects.toBe(reason);
    expect(controller.signal.aborted).toBe(true);
    expect(controller.signal.reason).toBe(reason);
  });

  it("runs receipt downloads in stable batches of at most four", async () => {
    const started: string[] = [];
    const releases: Array<() => void> = [];
    let active = 0;
    let maximumActive = 0;
    const fixture = createApiFixture({
      receipt: (request) => {
        const expenseId = new URL(request.url).pathname.split("/").at(-3);
        started.push(expenseId ?? "missing");
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        return new Promise<Response>((resolve) => {
          releases.push(() => {
            active -= 1;
            resolve(new Response(receiptPng()));
          });
        });
      },
    });
    const references = Array.from({ length: 5 }, (_, index) => receiptReference(index));
    const receiptPhaseDeadlineReason = Object.freeze(new Error("RECEIPT_PHASE_DEADLINE"));

    const pending = downloadExpenseReceipts(
      fixture.client,
      WORKSPACE_ID,
      references,
      new AbortController().signal,
      receiptPhaseDeadlineReason,
    );
    await vi.waitFor(() => expect(started).toHaveLength(4));
    expect(maximumActive).toBe(4);
    for (const release of releases.splice(0).reverse()) release();
    await vi.waitFor(() => expect(started).toHaveLength(5));
    for (const release of releases.splice(0)) release();

    const results = await pending;
    expect(started).toEqual(references.map((reference) => reference.expenseId));
    expect(results.map((result) => result.reference.stableIndex)).toEqual([0, 1, 2, 3, 4]);
    expect(results.map((result) => result.status)).toEqual([
      "accepted",
      "accepted",
      "accepted",
      "accepted",
      "accepted",
    ]);
    expect(results[0]).toMatchObject({
      status: "accepted",
      mediaType: "image/png",
      width: 2,
      height: 3,
    });
  });

  it("turns only the exact receipt-phase reason into stable omissions", async () => {
    const receiptPhaseDeadlineReason = Object.freeze(new Error("RECEIPT_PHASE_DEADLINE"));
    const controller = new AbortController();
    controller.abort(receiptPhaseDeadlineReason);
    const fixture = createApiFixture();
    const references = [receiptReference(0), receiptReference(1)];

    const results = await downloadExpenseReceipts(
      fixture.client,
      WORKSPACE_ID,
      references,
      controller.signal,
      receiptPhaseDeadlineReason,
    );

    expect(fixture.requests).toEqual([]);
    expect(results.map((result) => result.status)).toEqual(["omitted", "omitted"]);
    expect(results.map((result) => result.reference.stableIndex)).toEqual([0, 1]);
    expect(results.every((result) => result.status === "omitted" && /phase/i.test(result.reason))).toBe(
      true,
    );
  });

  it("propagates a different parent or overall abort reason by exact identity", async () => {
    const receiptPhaseDeadlineReason = Object.freeze(new Error("RECEIPT_PHASE_DEADLINE"));
    const overallReason = Object.freeze(new Error("OVERALL_DEADLINE"));
    const controller = new AbortController();
    controller.abort(overallReason);

    await expect(
      downloadExpenseReceipts(
        createApiFixture().client,
        WORKSPACE_ID,
        [receiptReference(0)],
        controller.signal,
        receiptPhaseDeadlineReason,
      ),
    ).rejects.toBe(overallReason);
  });

  it("keeps an unowned raw AbortError terminal", async () => {
    const rawAbort = new DOMException("Raw abort", "AbortError");
    const fixture = createApiFixture({
      receipt: async () => {
        throw rawAbort;
      },
    });

    await expect(
      downloadExpenseReceipts(
        fixture.client,
        WORKSPACE_ID,
        [receiptReference(0)],
        new AbortController().signal,
        Object.freeze(new Error("RECEIPT_PHASE_DEADLINE")),
      ),
    ).rejects.toMatchObject({ cause: rawAbort });
  });

  it("classifies the collector-owned 15-second item deadline as one omission", async () => {
    vi.useFakeTimers();
    try {
      const fixture = createApiFixture({
        receipt: (request) =>
          new Promise<Response>((_resolve, reject) => {
            request.signal.addEventListener("abort", () => reject(request.signal.reason), {
              once: true,
            });
          }),
      });
      const pending = downloadExpenseReceipts(
        fixture.client,
        WORKSPACE_ID,
        [receiptReference(0)],
        new AbortController().signal,
        Object.freeze(new Error("RECEIPT_PHASE_DEADLINE")),
      );
      await vi.advanceTimersByTimeAsync(15_000);

      await expect(pending).resolves.toMatchObject([
        { status: "omitted", reason: expect.stringMatching(/timed out/i) },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
