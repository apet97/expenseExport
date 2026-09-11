import { describe, expect, it } from "vitest";

import { AppError, type AppErrorCode } from "../src/domain/errors.js";
import {
  normalizeApproval,
  normalizeExpense,
  normalizeTimeEntry,
  normalizeUser,
  normalizeWorkspace,
  readApprovalId,
  readExpenseEnvelopeRows,
} from "../src/clockify/wire.js";

const EXPECTED_IDS = { userId: "user-1", workspaceId: "workspace-1" } as const;

function timeEntry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "entry-1",
    userId: EXPECTED_IDS.userId,
    workspaceId: EXPECTED_IDS.workspaceId,
    billable: true,
    description: "Hydrated entry",
    type: "REGULAR",
    timeInterval: {
      start: "2026-10-24T23:30:00Z",
      end: "2026-10-25T00:30:00Z",
    },
    ...overrides,
  };
}

function expense(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "expense-1",
    userId: EXPECTED_IDS.userId,
    workspaceId: EXPECTED_IDS.workspaceId,
    date: "2026-08-10T23:30:00Z",
    total: 12.5,
    ...overrides,
  };
}

function approval(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    trackedTime: "PT1H",
    approvedTime: "PT45M",
    billableTime: "PT30M",
    breakTime: "PT15M",
    billableAmount: 1.25,
    costAmount: 0.75,
    expenseTotal: 12.5,
    approvalRequest: {
      id: "approval-1",
      owner: { userId: EXPECTED_IDS.userId },
      type: "TIMESHEET",
      dateRange: {
        start: "2026-08-10T00:00:00Z",
        end: "2026-08-10T23:59:59Z",
      },
      status: {
        state: "APPROVED",
        updatedAt: "2026-08-11T10:00:00Z",
        updatedByUserName: "Approver",
        note: "Looks good",
      },
    },
    ...overrides,
  };
}

function expectCode(action: () => unknown, code: AppErrorCode): void {
  try {
    action();
    throw new Error("Expected AppError");
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
  }
}

describe("normalizeTimeEntry", () => {
  it("reads live hydrated fields and computes canonical interval data", () => {
    const result = normalizeTimeEntry(
      timeEntry({
        projectId: "project-declared",
        taskId: "task-declared",
        project: { id: "project-1", name: "Пројекат", color: "#123456" },
        task: { id: "task-1", name: "Task" },
        hourlyRate: { amount: 12.5, currency: "EUR" },
        costRate: { amount: 8, currency: "USD" },
      }),
      EXPECTED_IDS,
      "Europe/Belgrade",
    );

    expect(result).toEqual({
      kind: "entry",
      entry: {
        id: "entry-1",
        userId: "user-1",
        workspaceId: "workspace-1",
        type: "REGULAR",
        billable: true,
        description: "Hydrated entry",
        startInstant: "2026-10-24T23:30:00Z",
        endInstant: "2026-10-25T00:30:00Z",
        startEpochMilliseconds: 1_792_884_600_000,
        endEpochMilliseconds: 1_792_888_200_000,
        durationMs: 3_600_000,
        localDate: "2026-10-25",
        project: { id: "project-1", name: "Пројекат", color: "#123456" },
        task: { id: "task-1", name: "Task" },
        hourlyRate: { amount: 12.5, currency: "EUR" },
        costRate: { amount: 8, currency: "USD" },
      },
    });
  });

  it.each(["TIME_OFF", "TIMEOFF"])("normalizes %s to TIME_OFF", (type) => {
    const result = normalizeTimeEntry(timeEntry({ type }), EXPECTED_IDS, "UTC");
    expect(result.kind).toBe("entry");
    if (result.kind === "entry") expect(result.entry.type).toBe("TIME_OFF");
  });

  it("excludes literal running entries before validating their type", () => {
    expect(
      normalizeTimeEntry(
        timeEntry({ type: { future: true }, timeInterval: { start: "2026-08-10T00:00:00Z", end: null } }),
        EXPECTED_IDS,
        "UTC",
      ),
    ).toEqual({ kind: "running", id: "entry-1" });
  });

  it.each(["BREAK", "HOLIDAY"])("normalizes %s as a completed entry", (type) => {
    const result = normalizeTimeEntry(timeEntry({ type }), EXPECTED_IDS, "UTC");
    expect(result.kind).toBe("entry");
    if (result.kind === "entry") {
      expect(result.entry.type).toBe(type);
      if (type === "HOLIDAY") {
        expect(result.entry.billable).toBe(true);
      }
    }
  });

  it.each([true, false])(
    "forces BREAK entries to be non-billable when the source billable flag is %s",
    (sourceBillable) => {
      const result = normalizeTimeEntry(
        timeEntry({ type: "BREAK", billable: sourceBillable }),
        EXPECTED_IDS,
        "UTC",
      );
      expect(result.kind).toBe("entry");
      if (result.kind === "entry") {
        expect(result.entry.billable).toBe(false);
      }
    },
  );

  it.each(["OVERTIME", "FUTURE_TYPE"])(
    "fails closed for completed type %s",
    (type) => {
      expectCode(
        () => normalizeTimeEntry(timeEntry({ type }), EXPECTED_IDS, "UTC"),
        "UNSUPPORTED_ENTRY_TYPE",
      );
    },
  );

  it.each([
    ["missing end", { timeInterval: { start: "2026-08-10T00:00:00Z" } }],
    ["date-only start", { timeInterval: { start: "2026-08-10", end: "2026-08-10T01:00:00Z" } }],
    ["invalid end", { timeInterval: { start: "2026-08-10T00:00:00Z", end: "not-an-instant" } }],
    ["reverse interval", { timeInterval: { start: "2026-08-10T02:00:00Z", end: "2026-08-10T01:00:00Z" } }],
    ["missing type", { type: undefined }],
    ["nonstring type", { type: 1 }],
    ["wrong user", { userId: "user-2" }],
    ["wrong workspace", { workspaceId: "workspace-2" }],
    ["nonboolean billable", { billable: "true" }],
    ["nonstring description", { description: null }],
  ])("rejects %s as DATA_INVALID", (_label, overrides) => {
    expectCode(
      () => normalizeTimeEntry(timeEntry(overrides), EXPECTED_IDS, "UTC"),
      "DATA_INVALID",
    );
  });

  it("uses row-local unknown names for sparse hydration and null for no association", () => {
    const sparse = normalizeTimeEntry(
      timeEntry({ projectId: "project-1", taskId: "task-1", project: {}, task: null }),
      EXPECTED_IDS,
      "UTC",
    );
    expect(sparse.kind).toBe("entry");
    if (sparse.kind === "entry") {
      expect(sparse.entry.project).toEqual({
        id: "project-1",
        name: "Unknown project",
        color: null,
      });
      expect(sparse.entry.task).toEqual({ id: "task-1", name: "Unknown task" });
    }

    const none = normalizeTimeEntry(timeEntry(), EXPECTED_IDS, "UTC");
    expect(none.kind).toBe("entry");
    if (none.kind === "entry") {
      expect(none.entry.project).toBeNull();
      expect(none.entry.task).toBeNull();
    }
  });

  it("turns malformed or missing rates into unavailable rates", () => {
    const result = normalizeTimeEntry(
      timeEntry({
        hourlyRate: { amount: Number.NaN, currency: "EUR" },
        costRate: { amount: 1, currency: "" },
      }),
      EXPECTED_IDS,
      "UTC",
    );
    expect(result.kind).toBe("entry");
    if (result.kind === "entry") {
      expect(result.entry.hourlyRate).toBeNull();
      expect(result.entry.costRate).toBeNull();
    }
  });
});

describe("normalizeExpense", () => {
  it("allows absent/null hydration and receipt fields with row-local fallbacks", () => {
    const result = normalizeExpense(
      expense({
        project: null,
        task: undefined,
        category: {},
        notes: null,
        fileName: null,
        fileId: null,
      }),
      EXPECTED_IDS,
      "Pacific/Auckland",
    );

    expect(result).toMatchObject({
      id: "expense-1",
      userId: "user-1",
      workspaceId: "workspace-1",
      dateInstant: "2026-08-10T23:30:00Z",
      localDate: "2026-08-11",
      total: 12.5,
      projectId: null,
      projectName: "Unknown project",
      projectColor: null,
      taskId: null,
      taskName: "Unknown task",
      categoryId: null,
      categoryName: "Unknown category",
      notes: "",
      fileName: "",
      receiptId: null,
    });
  });

  it.each([undefined, null, ""])("treats receipt ID %s as absent", (fileId) => {
    expect(normalizeExpense(expense({ fileId }), EXPECTED_IDS, "UTC").receiptId).toBeNull();
  });

  it("retains hydrated names, IDs, color, text, and a nonempty receipt ID", () => {
    expect(
      normalizeExpense(
        expense({
          project: { id: "project-1", name: "Project", color: "#abcdef" },
          task: { id: "task-1", name: "Task" },
          category: { id: "category-1", name: "Mileage" },
          notes: "Business travel",
          fileName: "receipt.jpg",
          fileId: "file-1",
        }),
        EXPECTED_IDS,
        "UTC",
      ),
    ).toMatchObject({
      projectId: "project-1",
      projectName: "Project",
      projectColor: "#abcdef",
      taskId: "task-1",
      taskName: "Task",
      categoryId: "category-1",
      categoryName: "Mileage",
      notes: "Business travel",
      fileName: "receipt.jpg",
      receiptId: "file-1",
    });
  });

  it("allows an absent workspace ID but rejects a contradictory present one", () => {
    expect(normalizeExpense(expense({ workspaceId: undefined }), EXPECTED_IDS, "UTC").workspaceId).toBeNull();
    expectCode(
      () => normalizeExpense(expense({ workspaceId: "workspace-2" }), EXPECTED_IDS, "UTC"),
      "DATA_INVALID",
    );
  });

  it.each([
    ["UTC", "2026-08-10T00:00:00Z"],
    ["Europe/Belgrade", "2026-08-09T22:00:00Z"],
    ["Pacific/Auckland", "2026-08-09T12:00:00Z"],
    ["America/Los_Angeles", "2026-08-10T07:00:00Z"],
    ["Asia/Kolkata", "2026-08-09T18:30:00Z"],
  ])("accepts yyyy-MM-dd expense dates and synthesizes local midnight in %s", (timeZone, expectedInstant) => {
    const result = normalizeExpense(expense({ date: "2026-08-10" }), EXPECTED_IDS, timeZone);
    expect(result).toMatchObject({
      dateInstant: expectedInstant,
      localDate: "2026-08-10",
    });
  });

  it.each([
    ["missing ID", { id: "" }],
    ["wrong user", { userId: "user-2" }],
    ["invalid calendar date only", { date: "2026-02-30" }],
    ["invalid calendar instant", { date: "2026-02-30T00:00:00Z" }],
    ["missing offset", { date: "2026-08-10T00:00:00" }],
    ["NaN total", { total: Number.NaN }],
    ["infinite total", { total: Number.POSITIVE_INFINITY }],
    ["string total", { total: "12.50" }],
    ["primitive project", { project: "Project" }],
    ["nonstring notes", { notes: 3 }],
    ["nonstring receipt ID", { fileId: 4 }],
  ])("rejects %s", (_label, overrides) => {
    expectCode(
      () => normalizeExpense(expense(overrides), EXPECTED_IDS, "UTC"),
      "DATA_INVALID",
    );
  });
});

describe("user and workspace normalization", () => {
  it("keeps valid user settings", () => {
    expect(
      normalizeUser({
        id: "user-1",
        name: "Željko",
        settings: { timeZone: "Europe/Belgrade", weekStart: "SUNDAY" },
      }),
    ).toEqual({
      user: {
        id: "user-1",
        name: "Željko",
        timeZone: "Europe/Belgrade",
        weekStart: "SUNDAY",
      },
    });
  });

  it.each([
    [undefined, undefined],
    [null, null],
    ["", "FUNDAY"],
    ["Not/A_Real_Zone", 1],
  ])("falls back invalid timezone %s and week start %s", (timeZone, weekStart) => {
    const result = normalizeUser({
      id: "user-1",
      name: "User",
      settings: timeZone === undefined && weekStart === undefined ? undefined : { timeZone, weekStart },
    });
    expect(result.user.timeZone).toBe("UTC");
    expect(result.user.weekStart).toBe("MONDAY");
    expect(result.warning).toContain("UTC");
  });

  it("derives capabilities and preserves all workspace currencies", () => {
    expect(
      normalizeWorkspace(
        {
          id: "workspace-1",
          name: "Workspace",
          features: ["APPROVAL", "EXPENSES", "FUTURE_FEATURE"],
          currencies: [
            { code: "EUR", isDefault: true },
            { code: "USD", isDefault: false },
          ],
        },
        "workspace-1",
      ),
    ).toEqual({
      workspace: {
        id: "workspace-1",
        name: "Workspace",
        currencies: [
          { code: "EUR", isDefault: true },
          { code: "USD", isDefault: false },
        ],
      },
      capabilities: { approvals: true, expenses: true },
    });
  });

  it("uses the requested workspace ID when the response omits it", () => {
    expect(
      normalizeWorkspace({ name: "Workspace", features: [], currencies: [] }, "workspace-1")
        .workspace.id,
    ).toBe("workspace-1");
  });

  it.each([
    [{ id: "workspace-2", name: "Workspace", features: [] }, "contradictory ID"],
    [{ id: "workspace-1", name: "Workspace", features: null }, "missing feature array"],
    [{ id: "workspace-1", name: "Workspace", features: [1] }, "invalid feature"],
    [{ id: "workspace-1", name: "Workspace", features: [], currencies: {} }, "invalid currencies"],
  ])("rejects workspace with %s", (raw, _label) => {
    expectCode(() => normalizeWorkspace(raw, "workspace-1"), "DATA_INVALID");
  });
});

describe("approval and envelope wire guards", () => {
  it("reads an approval ID independently and validates the overlay shape", () => {
    const raw = approval();
    expect(readApprovalId(raw)).toBe("approval-1");
    const result = normalizeApproval(raw);
    expect(result.kind).toBe("valid");
    if (result.kind === "valid") {
      expect(result.approval).toMatchObject({
        id: "approval-1",
        ownerUserId: "user-1",
        type: "TIMESHEET",
        state: "APPROVED",
        actor: "Approver",
        note: "Looks good",
        updatedAtInvalid: false,
      });
    }
  });

  it("keeps an overlay with an invalid update time but marks it for a warning", () => {
    const raw = approval();
    const request = raw.approvalRequest as Record<string, unknown>;
    request.status = {
      state: "PENDING",
      updatedAt: "bad",
      updatedByUserName: undefined,
      note: null,
    };
    const result = normalizeApproval(raw);
    expect(result.kind).toBe("valid");
    if (result.kind === "valid") {
      expect(result.approval.updatedAt).toBeNull();
      expect(result.approval.updatedAtInvalid).toBe(true);
      expect(result.approval.actor).toBe("");
      expect(result.approval.note).toBe("");
    }
  });

  it.each([
    {},
    approval({ approvalRequest: null }),
    approval({ approvalRequest: { id: "", owner: { userId: "user-1" } } }),
    approval({
      approvalRequest: {
        id: "approval-1",
        owner: { userId: "user-1" },
        type: "TIMESHEET",
        dateRange: { start: "bad", end: "2026-08-10T00:00:00Z" },
        status: { state: "APPROVED" },
      },
    }),
    approval({
      approvalRequest: {
        id: "approval-1",
        owner: { userId: "user-1" },
        type: "TIMESHEET",
        dateRange: { start: "2026-08-10", end: "2026-08-10T23:59:59Z" },
        status: { state: "APPROVED" },
      },
    }),
  ])("returns invalid for malformed optional overlays", (raw) => {
    expect(normalizeApproval(raw)).toEqual({ kind: "invalid" });
  });

  it("extracts only the expense envelope rows", () => {
    const rows = [{ id: "expense-1" }, { id: "expense-2" }];
    expect(readExpenseEnvelopeRows({ expenses: { count: 2, expenses: rows } })).toBe(rows);
  });

  it.each([{}, { expenses: null }, { expenses: {} }, { expenses: { expenses: null } }])(
    "fails malformed expense envelopes as UPSTREAM_FAILED",
    (raw) => {
      expectCode(() => readExpenseEnvelopeRows(raw), "UPSTREAM_FAILED");
    },
  );
});
