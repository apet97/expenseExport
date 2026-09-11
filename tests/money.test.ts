import { describe, expect, it } from "vitest";

import {
  aggregateExpenseMoney,
  aggregateRateMoney,
  formatMoney,
  roundMoneyMinorUnits,
} from "../src/domain/money.js";
import type { NormalizedExpense, NormalizedTimeEntry, Rate } from "../src/domain/model.js";

function entry(
  id: string,
  overrides: Partial<NormalizedTimeEntry> = {},
): NormalizedTimeEntry {
  return {
    id,
    userId: "user",
    workspaceId: "workspace",
    type: "REGULAR",
    billable: true,
    description: "",
    startInstant: "2026-01-01T00:00:00Z",
    endInstant: "2026-01-01T00:00:01Z",
    startEpochMilliseconds: 1_767_225_600_000,
    endEpochMilliseconds: 1_767_225_601_000,
    durationMs: 1_000,
    localDate: "2026-01-01",
    project: null,
    task: null,
    hourlyRate: { amount: 1_800, currency: "USD" },
    costRate: { amount: 900, currency: "USD" },
    ...overrides,
  };
}

function expense(
  id: string,
  localDate: string,
  total: number,
): NormalizedExpense {
  return {
    id,
    userId: "user",
    workspaceId: "workspace",
    dateInstant: `${localDate}T12:00:00Z`,
    dateEpochMilliseconds: Date.parse(`${localDate}T12:00:00Z`),
    localDate,
    total,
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
  };
}

describe("aggregate rate money", () => {
  it("sums fractional minor units first and rounds once", () => {
    const totals = aggregateRateMoney([entry("one"), entry("two")]);

    expect(totals.amount).toEqual({
      available: true,
      totals: [{ currency: "USD", minorUnits: 1 }],
      unavailableReason: null,
    });
    expect(totals.cost).toEqual({
      available: true,
      totals: [{ currency: "USD", minorUnits: 1 }],
      unavailableReason: null,
    });
  });

  it("groups without conversion and orders currencies deterministically", () => {
    const totals = aggregateRateMoney([
      entry("usd", { durationMs: 3_600_000 }),
      entry("eur", {
        durationMs: 1_800_000,
        hourlyRate: { amount: 500, currency: "EUR" },
        costRate: { amount: 300, currency: "EUR" },
      }),
      entry("usd-2", { durationMs: 3_600_000, hourlyRate: { amount: 200, currency: "USD" } }),
    ]);

    expect(totals.amount.totals).toEqual([
      { currency: "EUR", minorUnits: 250 },
      { currency: "USD", minorUnits: 2_000 },
    ]);
    expect(totals.cost.totals).toEqual([
      { currency: "EUR", minorUnits: 150 },
      { currency: "USD", minorUnits: 1_800 },
    ]);
  });

  it("marks the whole field unavailable when a contributing rate is missing", () => {
    const totals = aggregateRateMoney([
      entry("rated"),
      entry("missing", { hourlyRate: null, costRate: null }),
    ]);

    expect(totals.amount).toMatchObject({
      available: false,
      totals: [],
      unavailableReason: expect.stringContaining("hourly rate"),
    });
    expect(totals.cost).toMatchObject({
      available: false,
      totals: [],
      unavailableReason: expect.stringContaining("cost rate"),
    });
  });

  it("ignores a missing hourly rate on a non-billable entry but still requires its cost rate", () => {
    const totals = aggregateRateMoney([
      entry("non-billable", {
        billable: false,
        hourlyRate: null,
        costRate: { amount: 360, currency: "RSD" },
        durationMs: 3_600_000,
      }),
    ]);

    expect(totals.amount).toEqual({ available: true, totals: [], unavailableReason: null });
    expect(totals.cost.totals).toEqual([{ currency: "RSD", minorUnits: 360 }]);
  });

  it.each<{ readonly label: string; readonly hourlyRate: Rate }>([
    { label: "blank currency", hourlyRate: { amount: 100, currency: "   " } },
    { label: "non-finite amount", hourlyRate: { amount: Number.NaN, currency: "USD" } },
  ])("treats a $label as an unavailable contributing rate", ({ hourlyRate }) => {
    const totals = aggregateRateMoney([entry("invalid", { hourlyRate })]);
    expect(totals.amount).toMatchObject({ available: false, totals: [] });
  });

  it("computes tracked, worked, time-off, and billable milliseconds independently", () => {
    const totals = aggregateRateMoney([
      entry("regular", { durationMs: 1_000, billable: false }),
      entry("leave", {
        type: "TIME_OFF",
        durationMs: 2_000,
        billable: true,
      }),
    ]);

    expect(totals.time).toEqual({
      trackedMs: 3_000,
      workedMs: 1_000,
      timeOffMs: 2_000,
      billableMs: 2_000,
    });
  });

  it("fails closed when a duration sum exceeds the safe-integer range", () => {
    expect(() =>
      aggregateRateMoney([
        entry("large", { durationMs: Number.MAX_SAFE_INTEGER }),
        entry("overflow", { durationMs: 1 }),
      ]),
    ).toThrowError(expect.objectContaining({ code: "DATA_LIMIT_EXCEEDED" }));
  });

  it("tracks breaks as non-worked, non-time-off, non-billable, and non-cost", () => {
    const totals = aggregateRateMoney([
      entry("regular", {
        durationMs: 3_600_000,
        hourlyRate: { amount: 1_000, currency: "USD" },
        costRate: { amount: 500, currency: "USD" },
      }),
      entry("break", {
        type: "BREAK",
        durationMs: 3_600_000,
        billable: false,
        hourlyRate: { amount: 1_000, currency: "USD" },
        costRate: { amount: 500, currency: "USD" },
      }),
      entry("holiday", {
        type: "HOLIDAY",
        durationMs: 3_600_000,
        billable: true,
        hourlyRate: { amount: 1_000, currency: "USD" },
        costRate: { amount: 500, currency: "USD" },
      }),
    ]);

    expect(totals.time).toEqual({
      trackedMs: 10_800_000,
      workedMs: 3_600_000,
      timeOffMs: 3_600_000,
      billableMs: 7_200_000,
    });
    expect(totals.amount).toEqual({
      available: true,
      totals: [{ currency: "USD", minorUnits: 2_000 }],
      unavailableReason: null,
    });
    expect(totals.cost).toEqual({
      available: true,
      totals: [{ currency: "USD", minorUnits: 1_000 }],
      unavailableReason: null,
    });
  });

  it("counts a non-billable HOLIDAY toward time off but not billable time or amount", () => {
    const totals = aggregateRateMoney([
      entry("holiday-non-billable", {
        type: "HOLIDAY",
        durationMs: 3_600_000,
        billable: false,
        hourlyRate: { amount: 1_000, currency: "USD" },
        costRate: { amount: 500, currency: "USD" },
      }),
    ]);

    expect(totals.time).toEqual({
      trackedMs: 3_600_000,
      workedMs: 0,
      timeOffMs: 3_600_000,
      billableMs: 0,
    });
    expect(totals.amount).toEqual({
      available: true,
      totals: [],
      unavailableReason: null,
    });
    expect(totals.cost).toEqual({
      available: true,
      totals: [{ currency: "USD", minorUnits: 500 }],
      unavailableReason: null,
    });
  });

  it("tracks a pure BREAK entry without adding to amount or cost", () => {
    const totals = aggregateRateMoney([
      entry("break-only", {
        type: "BREAK",
        durationMs: 3_600_000,
        billable: false,
        hourlyRate: { amount: 1_000, currency: "USD" },
        costRate: { amount: 500, currency: "USD" },
      }),
    ]);

    expect(totals.time).toEqual({
      trackedMs: 3_600_000,
      workedMs: 0,
      timeOffMs: 0,
      billableMs: 0,
    });
    expect(totals.amount).toEqual({
      available: true,
      totals: [],
      unavailableReason: null,
    });
    expect(totals.cost).toEqual({
      available: true,
      totals: [],
      unavailableReason: null,
    });
  });
});

describe("rounding and formatting", () => {
  it.each([
    [0.49, 0],
    [0.5, 1],
    [1.5, 2],
    [-0.5, -1],
    [-1.5, -2],
  ])("rounds aggregate minor units %s away from zero at a half", (value, expected) => {
    expect(roundMoneyMinorUnits(value)).toBe(expected);
  });

  it("formats a negative fractional value that rounds to zero without a sign", () => {
    expect(formatMoney({ currency: "USD", minorUnits: roundMoneyMinorUnits(-0.49) })).toBe(
      "USD 0,00",
    );
  });

  it("rejects non-finite and unsafe rounded aggregates with stable codes", () => {
    expect(() => roundMoneyMinorUnits(Number.NaN)).toThrowError(
      expect.objectContaining({ code: "DATA_INVALID" }),
    );
    expect(() => roundMoneyMinorUnits(Number.MAX_SAFE_INTEGER + 1)).toThrowError(
      expect.objectContaining({ code: "DATA_LIMIT_EXCEEDED" }),
    );
  });

  it.each([
    [{ currency: "USD", minorUnits: 0 }, "USD 0,00"],
    [{ currency: "EUR", minorUnits: 5 }, "EUR 0,05"],
    [{ currency: "RSD", minorUnits: 123_456_789 }, "RSD 1 234 567,89"],
    [{ currency: "GBP", minorUnits: -123_456 }, "GBP -1 234,56"],
  ])("formats money without locale-dependent output", (total, expected) => {
    expect(formatMoney(total)).toBe(expected);
  });

  it("rejects blank currencies and non-integer minor units", () => {
    expect(() => formatMoney({ currency: " ", minorUnits: 100 })).toThrowError(
      expect.objectContaining({ code: "DATA_INVALID" }),
    );
    expect(() => formatMoney({ currency: "USD", minorUnits: 1.2 })).toThrowError(
      expect.objectContaining({ code: "DATA_INVALID" }),
    );
  });

  it.each([
    [{ currency: "JPY", minorUnits: 1_000 }, "JPY 1 000"],
    [{ currency: "JPY", minorUnits: -123_456_789 }, "JPY -123 456 789"],
    [{ currency: "KWD", minorUnits: 105_005 }, "KWD 105,005"],
    [{ currency: "BHD", minorUnits: 123_456 }, "BHD 123,456"],
    [{ currency: "USD", minorUnits: 123_456 }, "USD 1 234,56"],
    [{ currency: "COP", minorUnits: 123_456 }, "COP 1 234,56"],
    [{ currency: "JPY", minorUnits: 0 }, "JPY 0"],
    [{ currency: "UYI", minorUnits: 1_000 }, "UYI 1 000"],
    [{ currency: "KWD", minorUnits: 0 }, "KWD 0,000"],
    [{ currency: "KWD", minorUnits: -105_005 }, "KWD -105,005"],
    [{ currency: "ABC", minorUnits: 123 }, "ABC 1,23"],
    [{ currency: "CLF", minorUnits: 1_234_567 }, "CLF 123,4567"],
    [{ currency: "  KWD  ", minorUnits: 105_005 }, "KWD 105,005"],
    [{ currency: "KPW", minorUnits: 1_000 }, "KPW 10,00"],
    [{ currency: "MGA", minorUnits: 1_000 }, "MGA 10,00"],
    [{ currency: "jpy", minorUnits: 1_000 }, "JPY 1 000"],
    [{ currency: "  kwd  ", minorUnits: 105_005 }, "KWD 105,005"],
  ])("formats money with currency-aware decimal places", (total, expected) => {
    expect(formatMoney(total)).toBe(expected);
  });
});

describe("expense money", () => {
  it("rounds each aggregate day and the grand total from source amounts", () => {
    const totals = aggregateExpenseMoney(
      [
        expense("one", "2026-01-01", 0.5),
        expense("two", "2026-01-01", 0.5),
        expense("three", "2026-01-02", -0.5),
        expense("four", "2026-01-02", -0.5),
      ],
      "EUR",
    );

    expect(totals.dayTotals).toEqual([
      { date: "2026-01-02", minorUnits: -1 },
      { date: "2026-01-01", minorUnits: 1 },
    ]);
    expect(totals.grandTotal).toEqual({ currency: "EUR", minorUnits: 0 });
  });

  it("does not derive the grand total from already-rounded day totals", () => {
    const totals = aggregateExpenseMoney(
      [expense("one", "2026-01-01", 0.4), expense("two", "2026-01-02", 0.4)],
      "USD",
    );

    expect(totals.dayTotals).toEqual([
      { date: "2026-01-02", minorUnits: 0 },
      { date: "2026-01-01", minorUnits: 0 },
    ]);
    expect(totals.grandTotal).toEqual({ currency: "USD", minorUnits: 1 });
  });

  it("returns a proved-currency zero total for an empty expense range", () => {
    expect(aggregateExpenseMoney([], "RSD")).toEqual({
      dayTotals: [],
      grandTotal: { currency: "RSD", minorUnits: 0 },
    });
  });
});
