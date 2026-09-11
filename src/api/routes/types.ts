import type { AddonRequest, AddonResponse, RequestHandler } from "@apet97/clockify-addon-sdk";
import type {
  ClockifyInstallationContext,
  ClockifyInstallationStore,
  ClockifySignatureParser,
} from "@apet97/clockify-addon-sdk/clockify";
import type Database from "better-sqlite3";
import type { ClockifyClient } from "clockify-sdk-ts-115/create-client";
import type { buildClockifyClient } from "../../clockify/client.js";
import type {
  collectApprovals,
  collectExpenseMetadata,
  collectTimesheetData,
  collectUserDirectory,
  downloadExpenseReceipts,
  RecordCounter,
} from "../../clockify/collect.js";
import type { ApprovalCandidate } from "../../domain/approvals.js";
import type { ReceiptResult, Selection, UserDirectory } from "../../domain/model.js";
import type { Logger } from "../../log.js";
import type { Viewer } from "../../platform/verify.js";
import type { renderExpensePdf } from "../../pdf/expenses.js";
import type { renderTimesheetPdf } from "../../pdf/timesheet.js";
import type { Deadline } from "./deadlines.js";

export interface ExportRouteDependencies {
  readonly buildClient: typeof buildClockifyClient;
  readonly collectUserDirectory: typeof collectUserDirectory;
  readonly collectApprovals: typeof collectApprovals;
  readonly collectTimesheetData: typeof collectTimesheetData;
  readonly collectExpenseMetadata: typeof collectExpenseMetadata;
  readonly downloadExpenseReceipts: typeof downloadExpenseReceipts;
  readonly renderTimesheetPdf: typeof renderTimesheetPdf;
  readonly renderExpensePdf: typeof renderExpensePdf;
}

export interface ExportRouteAddon {
  registerHandler(path: string, method: string, handler: RequestHandler): void;
}

export interface ExportRouteContext {
  readonly addon: ExportRouteAddon;
  readonly parser: ClockifySignatureParser;
  readonly db: Database.Database;
  readonly installations: ClockifyInstallationStore;
  readonly logger: Logger;
  readonly dependencies: ExportRouteDependencies;
}

export type ExportKind = "timesheet" | "expenses";

export interface ExportRun {
  readonly viewer: Viewer;
  readonly selection: Selection;
  readonly client: ClockifyClient;
  readonly directory: UserDirectory;
  readonly overall: Deadline;
  readonly data: Deadline;
  readonly metadataSignal: AbortSignal;
  readonly recordCounter: RecordCounter;
  readonly approvalCandidates?: ApprovalCandidate[];
  readonly admittedAt: number;
  readonly renderOptions: {
    readonly generatedAt: string;
    readonly signal: AbortSignal;
    readonly deadlineAt: number;
  };
}
