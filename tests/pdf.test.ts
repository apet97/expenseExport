import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PDFParse } from "pdf-parse";
import { describe, expect, it } from "vitest";
import { aggregateExpenseMoney, aggregateRateMoney } from "../src/domain/money.js";
import { resolveInterval } from "../src/domain/time.js";
import type {
  ApprovalContext,
  ExpenseBundle,
  NormalizedExpense,
  NormalizedTimeEntry,
  ReceiptReference,
  ReceiptResult,
  Selection,
  TimesheetBundle,
} from "../src/domain/model.js";
import { renderExpensePdf } from "../src/pdf/expenses.js";
import {
  addPage,
  bufferPdf,
  createLayout,
  drawTotalsBand,
  drawZebraRow,
  sanitizeForPdf,
} from "../src/pdf/layout.js";
import { renderTimesheetPdf } from "../src/pdf/timesheet.js";

const GENERATED_AT = "2026-08-10T00:00:00Z";
const TIME_ZONE = "Europe/Belgrade";
/** Set PDF_REVIEW_DIR to keep the rendered fixtures for a visual check. */
function saveForReview(name: string, bytes: Uint8Array): void {
  const directory = process.env.PDF_REVIEW_DIR;
  if (directory === undefined || directory === "") return;
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, name), bytes);
}

const selection: Selection = {
  userId: "user-internal-secret",
  startDate: "2026-10-24",
  endDate: "2026-10-25",
};

const interval = resolveInterval(selection, TIME_ZONE, "MONDAY");

const approvalContext: ApprovalContext = {
  approvalsAvailable: true,
  invalidApprovalCount: 1,
  exactApprovalHistory: [
    {
      id: "approval-internal-secret",
      ownerUserId: selection.userId,
      type: "TIMESHEET_AND_EXPENSE",
      startDate: selection.startDate,
      endDate: selection.endDate,
      state: "APPROVED",
      updatedAt: "2026-10-26T08:00:00Z",
      updatedAtEpochMilliseconds: Date.parse("2026-10-26T08:00:00Z"),
      updatedByUserName: "Одобрио Đorđe Ćirić",
      note: "Latest note &amp; literal <b>markup</b>",
      durations: {
        trackedSeconds: 10_800,
        approvedSeconds: 10_800,
        billableSeconds: 7_200,
        breakSeconds: 0,
      },
      comparisonMoney: { billableAmount: 123, costAmount: 45, expenseTotal: 67 },
    },
    {
      id: "approval-older-secret",
      ownerUserId: selection.userId,
      type: "TIMESHEET_AND_EXPENSE",
      startDate: selection.startDate,
      endDate: selection.endDate,
      state: "WITHDRAWN_SUBMISSION",
      updatedAt: "2026-10-25T08:00:00Z",
      updatedAtEpochMilliseconds: Date.parse("2026-10-25T08:00:00Z"),
      updatedByUserName: "Older actor",
      note: "Older exact submission",
      durations: {
        trackedSeconds: 9_000,
        approvedSeconds: null,
        billableSeconds: 7_000,
        breakSeconds: null,
      },
      comparisonMoney: { billableAmount: null, costAmount: null, expenseTotal: null },
    },
  ],
  overlappingApprovals: [
    {
      id: "approval-overlap-secret",
      ownerUserId: selection.userId,
      type: "TIMESHEET_AND_EXPENSE",
      startDate: "2026-10-20",
      endDate: "2026-10-24",
      state: "REJECTED",
      updatedAt: null,
      updatedAtEpochMilliseconds: null,
      updatedByUserName: "",
      note: "Overlap note",
      durations: {
        trackedSeconds: null,
        approvedSeconds: null,
        billableSeconds: null,
        breakSeconds: null,
      },
      comparisonMoney: { billableAmount: null, costAmount: null, expenseTotal: null },
    },
  ],
  warnings: ["1 invalid approval context item(s) were omitted."],
};

function entry(
  id: string,
  overrides: Partial<NormalizedTimeEntry> = {},
): NormalizedTimeEntry {
  return {
    id,
    userId: selection.userId,
    workspaceId: "workspace-internal-secret",
    type: "REGULAR",
    billable: true,
    description: "Опис đ ć &amp; <b>literal</b>\tline\u0001\u{13000}",
    startInstant: "2026-10-24T08:00:00Z",
    endInstant: "2026-10-24T10:00:00Z",
    startEpochMilliseconds: Date.parse("2026-10-24T08:00:00Z"),
    endEpochMilliseconds: Date.parse("2026-10-24T10:00:00Z"),
    durationMs: 7_200_000,
    localDate: "2026-10-24",
    project: {
      id: "project-internal-secret",
      name: "Пројекат đ/ć &amp; literal",
      color: "#03A9F4",
    },
    task: { id: "task-internal-secret", name: "Задатак" },
    hourlyRate: { amount: 12_345, currency: "EUR" },
    costRate: { amount: 5_000, currency: "USD" },
    ...overrides,
  };
}

const entries: readonly NormalizedTimeEntry[] = [
  entry("entry-internal-secret"),
  entry("entry-timeoff-secret", {
    type: "TIME_OFF",
    billable: false,
    description: "Time off",
    startInstant: "2026-10-25T09:00:00Z",
    endInstant: "2026-10-25T10:00:00Z",
    startEpochMilliseconds: Date.parse("2026-10-25T09:00:00Z"),
    endEpochMilliseconds: Date.parse("2026-10-25T10:00:00Z"),
    durationMs: 3_600_000,
    localDate: "2026-10-25",
    project: null,
    task: null,
    hourlyRate: null,
    costRate: { amount: 5_000, currency: "USD" },
  }),
];

const commonMetadata = {
  workspace: {
    id: "workspace-internal-secret",
    name: "Радни простор",
    currencies: [{ code: "EUR", isDefault: true }],
  },
  user: {
    id: selection.userId,
    name: "Болд име đ ć\t&amp;\u0002\u{13000}",
    timeZone: TIME_ZONE,
    weekStart: "MONDAY" as const,
  },
  selection,
  interval,
  capabilities: { approvals: true, expenses: true },
  approvalContext,
  warnings: ["Visible warning with Ћирилица and đ/ć."],
};

const timesheetBundle: TimesheetBundle = {
  ...commonMetadata,
  entries,
  excludedRunningCount: 2,
  totals: aggregateRateMoney(entries),
};

function expense(id: string, overrides: Partial<NormalizedExpense> = {}): NormalizedExpense {
  return {
    id,
    userId: selection.userId,
    workspaceId: "workspace-internal-secret",
    dateInstant: "2026-10-25T12:00:00Z",
    dateEpochMilliseconds: Date.parse("2026-10-25T12:00:00Z"),
    localDate: "2026-10-25",
    total: 12_345,
    projectId: "expense-project-internal-secret",
    projectName: "Трошак пројекат đ ć",
    projectColor: "#1976D2",
    taskId: null,
    taskName: "Unknown task",
    categoryId: "category-internal-secret",
    categoryName: "Путовање",
    notes: "Note &amp; literal <i>tag</i>",
    fileName: "receipt.png",
    receiptId: "file-internal-secret",
    ...overrides,
  };
}

const expenses: readonly NormalizedExpense[] = [
  expense("expense-internal-secret"),
  expense("expense-second-secret", {
    dateInstant: "2026-10-24T12:00:00Z",
    dateEpochMilliseconds: Date.parse("2026-10-24T12:00:00Z"),
    localDate: "2026-10-24",
    total: -250,
    projectName: "Други пројекат",
    categoryName: "Храна",
    notes: "Negative amount",
    receiptId: null,
    fileName: "",
  }),
];

const expenseMoney = aggregateExpenseMoney(expenses, "EUR");

function reference(index: number): ReceiptReference {
  return {
    expenseId: `receipt-expense-secret-${index}`,
    fileId: `receipt-file-secret-${index}`,
    stableIndex: index,
    date: "2026-10-25",
    projectName: index === 0 ? "Трошак пројекат đ ć" : "Други пројекат",
    categoryName: index === 0 ? "Путовање" : "Храна",
    amount: { currency: "EUR", minorUnits: index === 0 ? 12_345 : -250 },
  };
}

const validPng = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  ),
);

const receipts: readonly ReceiptResult[] = [
  {
    status: "accepted",
    reference: reference(0),
    bytes: validPng,
    mediaType: "image/png",
    width: 1,
    height: 1,
  },
  {
    status: "omitted",
    reference: reference(1),
    reason: "Receipt omitted because its download timed out.",
  },
];

const expenseBundle: ExpenseBundle = {
  ...commonMetadata,
  expenses,
  dayTotals: expenseMoney.dayTotals,
  grandTotal: expenseMoney.grandTotal,
  defaultExpenseCurrency: "EUR",
  receiptReferences: receipts.map((receipt) => receipt.reference),
};

interface ParsedPdf {
  readonly text: string;
  readonly pages: number;
}

async function parsePdf(bytes: Uint8Array): Promise<ParsedPdf> {
  expect(Buffer.from(bytes.subarray(0, 5)).toString("ascii")).toBe("%PDF-");
  const parser = new PDFParse({ data: bytes });
  try {
    const text = await parser.getText();
    const info = await parser.getInfo();
    return { text: text.text, pages: info.total };
  } finally {
    await parser.destroy();
  }
}

function renderOptions(signal = new AbortController().signal) {
  return {
    generatedAt: GENERATED_AT,
    signal,
    deadlineAt: Date.now() + 60_000,
  };
}

describe("PDF renderers", () => {
  it("sanitizes by code point in both selected fonts without decoding literal entities", () => {
    const layout = createLayout({
      generatedAt: GENERATED_AT,
      timeZone: TIME_ZONE,
      totalsSource: "Fixture totals source.",
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 60_000,
    });
    try {
      const input = "Latin Ћирилица đ ć\r\n\t\u0000\u0008\u000b\u000c\u001f\u007f\u0085&amp;\u{13000}";
      const expected = "Latin Ћирилица đ ć   &amp;�";
      expect(sanitizeForPdf(layout, input, "regular")).toBe(expected);
      expect(sanitizeForPdf(layout, input, "bold")).toBe(expected);
    } finally {
      layout.doc.destroy();
    }
  });

  it("enforces page and buffered-byte caps before returning a PDF", async () => {
    const pageLayout = createLayout({
      generatedAt: GENERATED_AT,
      timeZone: TIME_ZONE,
      totalsSource: "Fixture totals source.",
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 60_000,
    });
    try {
      pageLayout.pageCount = 2_000;
      expect(() => addPage(pageLayout)).toThrow(expect.objectContaining({
        code: "PDF_LIMIT_EXCEEDED",
      }));
    } finally {
      pageLayout.doc.destroy();
    }

    const byteLayout = createLayout({
      generatedAt: GENERATED_AT,
      timeZone: TIME_ZONE,
      totalsSource: "Fixture totals source.",
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 60_000,
    });
    await expect(
      bufferPdf(byteLayout, () => {
        byteLayout.doc.emit("data", Buffer.alloc(50 * 1024 * 1024 + 1));
      }),
    ).rejects.toMatchObject({ code: "PDF_LIMIT_EXCEEDED" });
  });

  it("renders timesheet approval, source totals, charts, donut, and literal table text", async () => {
    const bytes = await renderTimesheetPdf(timesheetBundle, renderOptions());
    const parsed = await parsePdf(bytes);

    expect(parsed.pages).toBe(2);
    expect(parsed.text).toContain("Timesheet export");
    expect(parsed.text).toContain("Latest exact approval: Approved");
    expect(parsed.text).toContain("Submission Period Status Updated By");
    expect(parsed.text).toContain(
      "Latest exact 2026-10-24 — 2026-10-25 Approved Oct 26, 2026, 09:00 Одобрио Đorđe Ćirić",
    );
    expect(parsed.text).toContain(
      "Exact 2026-10-24 — 2026-10-25 Withdrawn Oct 25, 2026, 09:00 Older actor",
    );
    expect(parsed.text).toContain("Overlapping 2026-10-20 — 2026-10-24 Rejected — —");
    expect(parsed.text).toContain("Rejected approval history can be incomplete.");
    expect(parsed.text).toContain("1 invalid approval context item(s) were omitted.");
    expect(parsed.text).toContain("Totals");
    expect(parsed.text).toContain("Tracked time by period");
    expect(parsed.text).toContain("Billable");
    expect(parsed.text).toContain("Non-billable");
    expect(parsed.text).toContain("Project split");
    expect(parsed.text.match(/Date Project Task Description Start End Duration Billable/g)).toHaveLength(2);
    expect(parsed.text).toContain("EUR 246,90");
    expect(parsed.text).toContain("USD 150,00");
    expect(parsed.text).toContain("Пројекат đ/ć &amp; literal");
    const literalPrefix = parsed.text.indexOf("Опис đ ć &amp;");
    const literalSuffix = parsed.text.indexOf("<b>literal</b> line");
    expect(literalPrefix).toBeGreaterThanOrEqual(0);
    expect(literalSuffix).toBeGreaterThan(literalPrefix);
    expect(parsed.text).toContain("Болд име đ ć &amp;");
    expect(parsed.text).not.toContain("\u0001");
    expect(parsed.text).not.toContain("\u0002");
    expect(parsed.text).not.toContain("\u{13000}");
    expect(parsed.text).not.toContain("entry-internal-secret");
    expect(parsed.text).not.toContain("project-internal-secret");
    expect(parsed.text).not.toContain("approval-internal-secret");
    expect(parsed.text).toContain("Generated Aug 10, 2026, 02:00");
    expect(parsed.text).not.toContain(GENERATED_AT);
    expect(parsed.text).toContain(TIME_ZONE);

    saveForReview("timesheet-review.pdf", bytes);
  });

  it("renders expense day groups, grand total, accepted receipt, and omission pages", async () => {
    const bytes = await renderExpensePdf(expenseBundle, receipts, renderOptions());
    const parsed = await parsePdf(bytes);

    expect(parsed.pages).toBe(3);
    expect(parsed.text).toContain("Expense export");
    expect(parsed.text).toContain("2026-10-25");
    expect(parsed.text).toContain("2026-10-24");
    expect(parsed.text).toContain("Grand total");
    expect(parsed.text).toContain("EUR 120,95");
    expect(parsed.text).toContain(
      "2026-10-25 — Трошак пројекат đ ć — Путовање — EUR 123,45",
    );
    expect(parsed.text).toContain("Receipt omitted because its download timed out.");
    expect(parsed.text).not.toContain("expense-internal-secret");
    expect(parsed.text).not.toContain("receipt-file-secret");

    saveForReview("expense-review.pdf", bytes);
  });

  it("renders the exact empty-state messages without chart, donut, or tables", async () => {
    const emptyTimesheet: TimesheetBundle = {
      ...timesheetBundle,
      approvalContext: {
        approvalsAvailable: false,
        invalidApprovalCount: 0,
        exactApprovalHistory: [],
        overlappingApprovals: [],
        warnings: [],
      },
      entries: [],
      excludedRunningCount: 0,
      totals: aggregateRateMoney([]),
      warnings: [],
    };
    const emptyExpense: ExpenseBundle = {
      ...expenseBundle,
      expenses: [],
      dayTotals: [],
      grandTotal: { currency: "EUR", minorUnits: 0 },
      receiptReferences: [],
      warnings: [],
    };

    const timesheet = await parsePdf(await renderTimesheetPdf(emptyTimesheet, renderOptions()));
    const expensePdf = await parsePdf(
      await renderExpensePdf(emptyExpense, [], renderOptions()),
    );
    expect(timesheet.pages).toBe(1);
    expect(timesheet.text).toContain(
      "Approval data unavailable because Approvals is not enabled.",
    );
    expect(timesheet.text).toContain("No time tracked in this period");
    expect(timesheet.text).not.toContain("Tracked time by period");
    expect(timesheet.text).not.toContain("Project split");
    expect(expensePdf.pages).toBe(1);
    expect(expensePdf.text).toContain("No expenses in this period");
  });

  it("rejects exact signal reasons and expired absolute deadlines without returning bytes", async () => {
    const controller = new AbortController();
    const reason = Object.freeze(new Error("PDF_ABORT_FIXTURE"));
    controller.abort(reason);

    await expect(renderTimesheetPdf(timesheetBundle, renderOptions(controller.signal))).rejects.toBe(
      reason,
    );
    await expect(
      renderExpensePdf(expenseBundle, receipts, {
        generatedAt: GENERATED_AT,
        signal: new AbortController().signal,
        deadlineAt: Date.now() - 1,
      }),
    ).rejects.toMatchObject({ code: "EXPORT_TIMEOUT" });
  });

  it("draws a long table row without spawning extra pages", async () => {
    const layout = createLayout({
      generatedAt: GENERATED_AT,
      timeZone: TIME_ZONE,
      totalsSource: "Oversized row fixture.",
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 60_000,
    });
    const longCell = "x".repeat(2_001);
    const bytes = await bufferPdf(layout, () => {
      drawZebraRow(layout, {
        columns: ["Label", longCell],
        widths: [0.15, 0.85],
        rowIndex: 1,
        alignments: ["left", "left"],
      });
    });
    const parsed = await parsePdf(bytes);
    expect(parsed.pages).toBe(1);
    expect(parsed.text).toContain("Label");
    expect(parsed.text).toContain("x".repeat(100));
    expect(parsed.text).not.toContain(longCell);
  });

  it("draws multi-currency totals on separate lines", async () => {
    const layout = createLayout({
      generatedAt: GENERATED_AT,
      timeZone: TIME_ZONE,
      totalsSource: "Multi-currency totals fixture.",
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 60_000,
    });
    const bytes = await bufferPdf(layout, () => {
      drawTotalsBand(layout, [{ label: "Amount", value: "EUR 12,34\nUSD 56,78" }]);
    });
    const parsed = await parsePdf(bytes);
    expect(parsed.text).toContain("EUR 12,34");
    expect(parsed.text).toContain("USD 56,78");
    expect(parsed.text).not.toContain("EUR 12,34 USD 56,78");
  });

  it("draws a single-currency total on one line", async () => {
    const layout = createLayout({
      generatedAt: GENERATED_AT,
      timeZone: TIME_ZONE,
      totalsSource: "Single-currency totals fixture.",
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 60_000,
    });
    const bytes = await bufferPdf(layout, () => {
      drawTotalsBand(layout, [{ label: "Total", value: "EUR 100,00" }]);
    });
    const parsed = await parsePdf(bytes);
    expect(parsed.text).toContain("Total");
    expect(parsed.text).toContain("EUR 100,00");
    expect(parsed.text).toContain("Total\nEUR 100,00");
    expect(parsed.text.match(/EUR 100,00/g)).toHaveLength(1);
  });

  it("repeats the table header when an oversized row overflows", async () => {
    const layout = createLayout({
      generatedAt: GENERATED_AT,
      timeZone: TIME_ZONE,
      totalsSource: "Repeat header overflow fixture.",
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 60_000,
    });
    const tableHeader = {
      columns: ["Date", "Description"],
      alignments: ["left", "left"] as const,
    };
    const hugeCell = "x".repeat(10_000);
    const bytes = await bufferPdf(layout, () => {
      drawZebraRow(layout, {
        columns: tableHeader.columns,
        widths: [0.15, 0.85],
        rowIndex: 0,
        header: true,
        alignments: tableHeader.alignments,
      });
      drawZebraRow(layout, {
        columns: ["filler", "filler"],
        widths: [0.15, 0.85],
        rowIndex: 1,
        alignments: ["left", "left"],
      });
      drawZebraRow(layout, {
        columns: ["2026-10-24", hugeCell],
        widths: [0.15, 0.85],
        rowIndex: 2,
        alignments: ["left", "left"],
        repeatHeader: tableHeader,
      });
    });
    const parsed = await parsePdf(bytes);
    expect(parsed.pages).toBe(2);
    expect(parsed.text).toContain("Date");
    expect(parsed.text).toContain("Description");
    expect(parsed.text).toContain("x".repeat(100));
    expect(parsed.text).not.toContain(hugeCell);
    expect(parsed.text.match(/Date/g)).toHaveLength(2);
    expect(parsed.text.match(/Description/g)).toHaveLength(2);
  });

  it("draws an oversized row with repeatHeader on a single page", async () => {
    const layout = createLayout({
      generatedAt: GENERATED_AT,
      timeZone: TIME_ZONE,
      totalsSource: "Repeat header fixture.",
      signal: new AbortController().signal,
      deadlineAt: Date.now() + 60_000,
    });
    const tableHeader = {
      columns: ["Date", "Description"],
      alignments: ["left", "left"] as const,
    };
    const hugeCell = "x".repeat(10_000);
    const bytes = await bufferPdf(layout, () => {
      drawZebraRow(layout, {
        columns: tableHeader.columns,
        widths: [0.15, 0.85],
        rowIndex: 0,
        header: true,
        alignments: tableHeader.alignments,
      });
      drawZebraRow(layout, {
        columns: ["2026-10-24", hugeCell],
        widths: [0.15, 0.85],
        rowIndex: 1,
        alignments: ["left", "left"],
        repeatHeader: tableHeader,
      });
    });
    const parsed = await parsePdf(bytes);
    expect(parsed.pages).toBe(1);
    expect(parsed.text).toContain("Date");
    expect(parsed.text).toContain("Description");
    expect(parsed.text).toContain("x".repeat(100));
    expect(parsed.text).not.toContain(hugeCell);
  });
});
