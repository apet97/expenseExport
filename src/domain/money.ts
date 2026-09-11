import { AppError } from "./errors.js";
import type {
  CurrencyTotal,
  ExpenseDayTotal,
  MoneyAggregate,
  NormalizedExpense,
  NormalizedTimeEntry,
  Rate,
  TimesheetTotals,
} from "./model.js";

export function roundMoneyMinorUnits(value: number): number {
  if (!Number.isFinite(value)) throw new AppError("DATA_INVALID");
  const signed = Math.sign(value) * Math.round(Math.abs(value));
  // Math.sign(-0.4) * 0 is -0; normalize so formatted output never shows "-0".
  const rounded = signed === 0 ? 0 : signed;
  if (!Number.isSafeInteger(rounded)) throw new AppError("DATA_LIMIT_EXCEEDED");
  return rounded;
}

function aggregateRates(
  entries: readonly NormalizedTimeEntry[],
  include: (entry: NormalizedTimeEntry) => boolean,
  rateFor: (entry: NormalizedTimeEntry) => Rate | null,
  unavailableReason: string,
): MoneyAggregate {
  const totals = new Map<string, number>();
  for (const entry of entries) {
    if (!include(entry)) continue;
    const rate = rateFor(entry);
    if (
      rate === null ||
      !Number.isFinite(rate.amount) ||
      rate.currency.trim() === ""
    ) {
      return { available: false, totals: [], unavailableReason };
    }
    const contribution = (entry.durationMs * rate.amount) / 3_600_000;
    const next = (totals.get(rate.currency) ?? 0) + contribution;
    if (!Number.isFinite(next)) throw new AppError("DATA_LIMIT_EXCEEDED");
    totals.set(rate.currency, next);
  }
  return {
    available: true,
    totals: [...totals.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([currency, value]) => ({ currency, minorUnits: roundMoneyMinorUnits(value) })),
    unavailableReason: null,
  };
}

export function aggregateRateMoney(
  entries: readonly NormalizedTimeEntry[],
): TimesheetTotals {
  let trackedMs = 0;
  let workedMs = 0;
  let timeOffMs = 0;
  let billableMs = 0;
  for (const entry of entries) {
    trackedMs += entry.durationMs;
    if (entry.type === "REGULAR") workedMs += entry.durationMs;
    // Holidays are counted like time off; breaks count only as tracked time.
    if (entry.type === "TIME_OFF" || entry.type === "HOLIDAY") timeOffMs += entry.durationMs;
    if (entry.billable) billableMs += entry.durationMs;
  }
  for (const value of [trackedMs, workedMs, timeOffMs, billableMs]) {
    if (!Number.isSafeInteger(value)) throw new AppError("DATA_LIMIT_EXCEEDED");
  }
  return {
    time: { trackedMs, workedMs, timeOffMs, billableMs },
    amount: aggregateRates(
      entries,
      (entry) => entry.billable,
      (entry) => entry.hourlyRate,
      "Amount is unavailable because a contributing hourly rate is missing.",
    ),
    cost: aggregateRates(
      entries,
      (entry) => entry.type !== "BREAK", // Breaks are non-counted and do not contribute to cost.
      (entry) => entry.costRate,
      "Cost is unavailable because a contributing cost rate is missing.",
    ),
  };
}

export interface ExpenseMoneyAggregate {
  readonly dayTotals: readonly ExpenseDayTotal[];
  readonly grandTotal: CurrencyTotal;
}

export function aggregateExpenseMoney(
  expenses: readonly NormalizedExpense[],
  currency: string,
): ExpenseMoneyAggregate {
  const byDay = new Map<string, number>();
  let grand = 0;
  for (const expense of expenses) {
    byDay.set(expense.localDate, (byDay.get(expense.localDate) ?? 0) + expense.total);
    grand += expense.total;
    if (!Number.isFinite(grand)) throw new AppError("DATA_LIMIT_EXCEEDED");
  }
  return {
    dayTotals: [...byDay.entries()]
      .sort(([left], [right]) => right.localeCompare(left))
      .map(([date, total]) => ({ date, minorUnits: roundMoneyMinorUnits(total) })),
    grandTotal: { currency, minorUnits: roundMoneyMinorUnits(grand) },
  };
}

// ISO 4217 minor-unit digit counts from SIX Group list-one.xml. Unknown codes default to 2.
const CURRENCY_MINOR_UNITS: Record<string, number> = {
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  ISK: 0,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  PYG: 0,
  RWF: 0,
  UGX: 0,
  UYI: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,

  BHD: 3,
  IQD: 3,
  JOD: 3,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  TND: 3,

  CLF: 4,
  UYW: 4,
};

function getCurrencyMinorUnitDigits(currency: string): number {
  return CURRENCY_MINOR_UNITS[currency] ?? 2;
}

export function formatMoney(total: CurrencyTotal): string {
  const code = total.currency.trim().toUpperCase();
  if (!Number.isSafeInteger(total.minorUnits) || code === "") {
    throw new AppError("DATA_INVALID");
  }
  const fractionDigits = getCurrencyMinorUnitDigits(code);
  const sign = total.minorUnits < 0 ? "-" : "";
  const absolute = Math.abs(total.minorUnits);
  const divisor = 10 ** fractionDigits;
  const major = Math.floor(absolute / divisor)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  if (fractionDigits === 0) {
    return `${code} ${sign}${major}`;
  }
  const minor = String(absolute % divisor).padStart(fractionDigits, "0");
  return `${code} ${sign}${major},${minor}`;
}
