export type WeekStart =
  | "MONDAY"
  | "TUESDAY"
  | "WEDNESDAY"
  | "THURSDAY"
  | "FRIDAY"
  | "SATURDAY"
  | "SUNDAY";

export interface Selection {
  readonly userId: string;
  readonly startDate: string;
  readonly endDate: string;
}

export interface ResolvedInterval {
  readonly startDate: string;
  readonly endDate: string;
  readonly timeZone: string;
  readonly weekStart: WeekStart;
  readonly startInstant: string;
  readonly endExclusiveInstant: string;
  readonly startEpochMilliseconds: number;
  readonly endExclusiveEpochMilliseconds: number;
  readonly calendarDayCount: number;
}

export interface NormalizedUser {
  readonly id: string;
  readonly name: string;
  readonly timeZone: string;
  readonly weekStart: WeekStart;
}

export interface WorkspaceCurrency {
  readonly code: string;
  readonly isDefault: boolean;
}

export interface NormalizedWorkspace {
  readonly id: string;
  readonly name: string;
  readonly currencies: readonly WorkspaceCurrency[];
}

export interface Capabilities {
  readonly approvals: boolean;
  readonly expenses: boolean;
}

export interface UserDirectory {
  readonly workspace: NormalizedWorkspace;
  readonly users: readonly NormalizedUser[];
  readonly capabilities: Capabilities;
  readonly warnings: readonly string[];
}

export type NormalizedEntryType = "REGULAR" | "BREAK" | "HOLIDAY" | "TIME_OFF";

export interface Rate {
  readonly amount: number;
  readonly currency: string;
}

export interface NormalizedProject {
  readonly id: string | null;
  readonly name: string;
  readonly color: string | null;
}

export interface NormalizedTask {
  readonly id: string | null;
  readonly name: string;
}

export interface NormalizedTimeEntry {
  readonly id: string;
  readonly userId: string;
  readonly workspaceId: string;
  readonly type: NormalizedEntryType;
  readonly billable: boolean;
  readonly description: string;
  readonly startInstant: string;
  readonly endInstant: string;
  readonly startEpochMilliseconds: number;
  readonly endEpochMilliseconds: number;
  readonly durationMs: number;
  readonly localDate: string;
  readonly project: NormalizedProject | null;
  readonly task: NormalizedTask | null;
  readonly hourlyRate: Rate | null;
  readonly costRate: Rate | null;
}

export interface NormalizedExpense {
  readonly id: string;
  readonly userId: string;
  readonly workspaceId: string | null;
  readonly dateInstant: string;
  readonly dateEpochMilliseconds: number;
  readonly localDate: string;
  readonly total: number;
  readonly projectId: string | null;
  readonly projectName: string;
  readonly projectColor: string | null;
  readonly taskId: string | null;
  readonly taskName: string;
  readonly categoryId: string | null;
  readonly categoryName: string;
  readonly notes: string;
  readonly fileName: string;
  readonly receiptId: string | null;
}

export type ApprovalRequestType = "TIMESHEET" | "EXPENSE" | "TIMESHEET_AND_EXPENSE";

export type ApprovalState =
  | "PENDING"
  | "APPROVED"
  | "WITHDRAWN_SUBMISSION"
  | "WITHDRAWN_APPROVAL"
  | "REJECTED";

export interface ApprovalDurationScalars {
  readonly trackedSeconds: number | null;
  readonly approvedSeconds: number | null;
  readonly billableSeconds: number | null;
  readonly breakSeconds: number | null;
}

export interface ApprovalComparisonMoney {
  readonly billableAmount: number | null;
  readonly costAmount: number | null;
  readonly expenseTotal: number | null;
}

export interface ApprovalItem {
  readonly id: string;
  readonly ownerUserId: string;
  readonly type: ApprovalRequestType;
  readonly startDate: string;
  readonly endDate: string;
  readonly state: ApprovalState;
  readonly updatedAt: string | null;
  readonly updatedAtEpochMilliseconds: number | null;
  readonly updatedByUserName: string;
  readonly note: string;
  readonly durations: ApprovalDurationScalars;
  readonly comparisonMoney: ApprovalComparisonMoney;
}

export interface ApprovalContext {
  readonly approvalsAvailable: boolean;
  readonly invalidApprovalCount: number;
  readonly exactApprovalHistory: readonly ApprovalItem[];
  readonly overlappingApprovals: readonly ApprovalItem[];
  readonly warnings: readonly string[];
}

export interface TimeTotals {
  readonly trackedMs: number;
  readonly workedMs: number;
  readonly timeOffMs: number;
  readonly billableMs: number;
}

export interface CurrencyTotal {
  readonly currency: string;
  readonly minorUnits: number;
}

export interface MoneyAggregate {
  readonly available: boolean;
  readonly totals: readonly CurrencyTotal[];
  readonly unavailableReason: string | null;
}

export interface TimesheetTotals {
  readonly time: TimeTotals;
  readonly amount: MoneyAggregate;
  readonly cost: MoneyAggregate;
}

export interface ExpenseDayTotal {
  readonly date: string;
  readonly minorUnits: number;
}

export interface ReceiptReference {
  readonly expenseId: string;
  readonly fileId: string;
  readonly stableIndex: number;
  readonly date: string;
  readonly projectName: string;
  readonly categoryName: string;
  readonly amount: CurrencyTotal;
}

export type ReceiptMediaType = "image/png" | "image/jpeg";

export type ReceiptResult =
  | {
      readonly status: "accepted";
      readonly reference: ReceiptReference;
      readonly bytes: Uint8Array;
      readonly mediaType: ReceiptMediaType;
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly status: "omitted";
      readonly reference: ReceiptReference;
      readonly reason: string;
    };

export interface BundleMetadata {
  readonly workspace: NormalizedWorkspace;
  readonly user: NormalizedUser;
  readonly selection: Selection;
  readonly interval: ResolvedInterval;
  readonly capabilities: Capabilities;
  readonly approvalContext: ApprovalContext;
  readonly warnings: readonly string[];
}

export interface TimesheetBundle extends BundleMetadata {
  readonly entries: readonly NormalizedTimeEntry[];
  readonly excludedRunningCount: number;
  readonly totals: TimesheetTotals;
}

export interface ExpenseBundle extends BundleMetadata {
  readonly expenses: readonly NormalizedExpense[];
  readonly dayTotals: readonly ExpenseDayTotal[];
  readonly grandTotal: CurrencyTotal;
  readonly defaultExpenseCurrency: string;
  readonly receiptReferences: readonly ReceiptReference[];
}
