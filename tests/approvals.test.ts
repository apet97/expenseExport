import { describe, expect, it } from "vitest";

import {
  buildApprovalContext,
  parseApprovalDuration,
  type ApprovalCandidate,
  type ApprovalContextOptions,
} from "../src/domain/approvals.js";
import type { ApprovalState } from "../src/domain/model.js";
import type { WireApproval } from "../src/clockify/wire.js";

const OPTIONS: ApprovalContextOptions = {
  userId: "selected-user",
  allowedTypes: ["TIMESHEET", "TIMESHEET_AND_EXPENSE"],
  startDate: "2026-01-01",
  endDate: "2026-01-31",
  timeZone: "Europe/Belgrade",
};

function approval(overrides: Partial<WireApproval> = {}): WireApproval {
  return {
    id: "approval-1",
    ownerUserId: "selected-user",
    type: "TIMESHEET",
    rangeStart: "2025-12-31T23:00:00Z",
    rangeEnd: "2026-01-30T23:00:00Z",
    state: "APPROVED",
    updatedAt: "2026-02-01T12:00:00Z",
    updatedAtInvalid: false,
    actor: "Approver",
    note: "Looks good",
    trackedTime: "PT2H",
    approvedTime: "PT2H",
    billableTime: "PT1H30M",
    breakTime: "PT30M",
    billableAmount: 1_234,
    costAmount: 567,
    expenseTotal: null,
    ...overrides,
  };
}

function valid(overrides: Partial<WireApproval> = {}): ApprovalCandidate {
  return { kind: "valid", approval: approval(overrides) };
}

describe("parseApprovalDuration", () => {
  it.each([
    ["P0D", 0],
    ["PT0S", 0],
    ["P2D", 172_800],
    ["PT25H", 90_000],
    ["PT1H2M3S", 3_723],
    ["P2DT3H4M5S", 183_845],
  ])("parses integer ISO duration %s", (value, expected) => {
    expect(parseApprovalDuration(value)).toBe(expected);
  });

  it.each([
    null,
    "",
    "P",
    "PT",
    "P1Y",
    "P1M",
    "PT1.5H",
    "PT-1H",
    "pt1h",
    "P104249991375D",
  ])("rejects missing, unsupported, fractional, or unsafe duration %s", (value) => {
    expect(parseApprovalDuration(value)).toBeNull();
  });
});

describe("buildApprovalContext", () => {
  it("separates exact and overlapping submissions using target-zone date keys", () => {
    const context = buildApprovalContext(
      [
        valid({ id: "exact" }),
        valid({
          id: "overlap",
          rangeStart: "2025-12-20T23:00:00Z",
          rangeEnd: "2026-01-09T23:00:00Z",
        }),
        valid({
          id: "outside",
          rangeStart: "2026-01-31T23:00:00Z",
          rangeEnd: "2026-02-05T23:00:00Z",
        }),
      ],
      OPTIONS,
    );

    expect(context.exactApprovalHistory.map((item) => item.id)).toEqual(["exact"]);
    expect(context.overlappingApprovals.map((item) => item.id)).toEqual(["overlap"]);
    expect(context.exactApprovalHistory[0]).toMatchObject({
      startDate: "2026-01-01",
      endDate: "2026-01-31",
      updatedByUserName: "Approver",
      note: "Looks good",
      durations: {
        trackedSeconds: 7_200,
        approvedSeconds: 7_200,
        billableSeconds: 5_400,
        breakSeconds: 1_800,
      },
      comparisonMoney: {
        billableAmount: 1_234,
        costAmount: 567,
        expenseTotal: null,
      },
    });
  });

  it("filters locally by selected owner and allowed approval types", () => {
    const context = buildApprovalContext(
      [
        valid({ id: "selected" }),
        valid({ id: "wrong-owner", ownerUserId: "someone-else" }),
        valid({ id: "wrong-type", type: "EXPENSE" }),
        valid({ id: "combined", type: "TIMESHEET_AND_EXPENSE" }),
      ],
      OPTIONS,
    );

    expect(context.exactApprovalHistory.map((item) => item.id)).toEqual([
      "combined",
      "selected",
    ]);
  });

  it("sorts valid update times descending, invalid times last, then IDs ascending", () => {
    const context = buildApprovalContext(
      [
        valid({ id: "older", updatedAt: "2026-02-01T10:00:00Z" }),
        valid({ id: "same-b", updatedAt: "2026-02-02T10:00:00Z" }),
        valid({ id: "same-a", updatedAt: "2026-02-02T10:00:00Z" }),
        valid({ id: "invalid-b", updatedAt: null, updatedAtInvalid: true }),
        valid({ id: "invalid-a", updatedAt: null, updatedAtInvalid: true }),
      ],
      OPTIONS,
    );

    expect(context.exactApprovalHistory.map((item) => item.id)).toEqual([
      "same-a",
      "same-b",
      "older",
      "invalid-a",
      "invalid-b",
    ]);
    expect(context.warnings.filter((warning) => warning.includes("update time"))).toHaveLength(2);
  });

  it("counts malformed overlay rows and emits a visible warning", () => {
    const context = buildApprovalContext(
      [{ kind: "invalid" }, { kind: "invalid" }, valid()],
      OPTIONS,
    );

    expect(context.invalidApprovalCount).toBe(2);
    expect(context.exactApprovalHistory).toHaveLength(1);
    expect(context.warnings).toContain("2 invalid approval context item(s) were omitted.");
  });

  it("keeps invalid duration scalars unavailable and warns visibly", () => {
    const context = buildApprovalContext(
      [
        valid({
          trackedTime: "PT1.5H",
          approvedTime: null,
          billableTime: "PT1H",
          breakTime: "P",
        }),
      ],
      OPTIONS,
    );

    expect(context.exactApprovalHistory[0]?.durations).toEqual({
      trackedSeconds: null,
      approvedSeconds: null,
      billableSeconds: 3_600,
      breakSeconds: null,
    });
    expect(context.warnings).toEqual(
      expect.arrayContaining([
        "Approval trackedTime is unavailable or invalid.",
        "Approval approvedTime is unavailable or invalid.",
        "Approval breakTime is unavailable or invalid.",
      ]),
    );
  });

  it.each<ApprovalState>([
    "PENDING",
    "APPROVED",
    "WITHDRAWN_SUBMISSION",
    "WITHDRAWN_APPROVAL",
    "REJECTED",
  ])("retains supported display state %s", (state) => {
    const context = buildApprovalContext([valid({ state })], OPTIONS);
    expect(context.exactApprovalHistory[0]?.state).toBe(state);
  });

  it("returns an available, empty context when no request overlaps", () => {
    const context = buildApprovalContext(
      [
        valid({
          rangeStart: "2026-02-01T23:00:00Z",
          rangeEnd: "2026-02-02T23:00:00Z",
        }),
      ],
      OPTIONS,
    );

    expect(context).toMatchObject({
      approvalsAvailable: true,
      invalidApprovalCount: 0,
      exactApprovalHistory: [],
      overlappingApprovals: [],
    });
  });
});
