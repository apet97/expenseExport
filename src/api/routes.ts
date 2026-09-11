import { buildClockifyClient } from "../clockify/client.js";
import {
  collectApprovals,
  collectExpenseMetadata,
  collectTimesheetData,
  collectUserDirectory,
  downloadExpenseReceipts,
} from "../clockify/collect.js";
import { renderExpensePdf } from "../pdf/expenses.js";
import { renderTimesheetPdf } from "../pdf/timesheet.js";
import type { ExportRouteDependencies } from "./routes/types.js";
import { registerExportRoutes } from "./routes/admission.js";

export {
  USERS_API_PATH,
  TIMESHEET_EXPORT_API_PATH,
  EXPENSE_EXPORT_API_PATH,
} from "./routes/constants.js";
export type {
  ExportRouteDependencies,
  ExportRouteAddon,
  ExportRouteContext,
} from "./routes/types.js";
export { registerExportRoutes } from "./routes/admission.js";

export const defaultExportDependencies: ExportRouteDependencies = {
  buildClient: buildClockifyClient,
  collectUserDirectory,
  collectApprovals,
  collectTimesheetData,
  collectExpenseMetadata,
  downloadExpenseReceipts,
  renderTimesheetPdf,
  renderExpensePdf,
};
