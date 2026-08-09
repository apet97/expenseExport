export type AppErrorCode =
  | "INVALID_REQUEST"
  | "UNAUTHORIZED"
  | "NOT_INSTALLED"
  | "FORBIDDEN"
  | "ADDON_INACTIVE"
  | "FEATURE_UNAVAILABLE"
  | "DATA_INVALID"
  | "DATA_LIMIT_EXCEEDED"
  | "UNSUPPORTED_ENTRY_TYPE"
  | "PDF_LIMIT_EXCEEDED"
  | "UPSTREAM_AUTH_FAILED"
  | "UPSTREAM_FAILED"
  | "RATE_LIMITED"
  | "EXPORT_BUSY"
  | "EXPORT_TIMEOUT"
  | "INTERNAL_ERROR";

const ERROR_MESSAGES: Readonly<Record<AppErrorCode, string>> = {
  INVALID_REQUEST: "The request is invalid.",
  UNAUTHORIZED: "Authentication is required.",
  NOT_INSTALLED: "This add-on is not installed.",
  FORBIDDEN: "Admin access is required.",
  ADDON_INACTIVE: "This add-on installation is not active.",
  FEATURE_UNAVAILABLE: "Expenses is not enabled for this workspace.",
  DATA_INVALID: "Clockify returned data that cannot be exported safely.",
  DATA_LIMIT_EXCEEDED: "The export exceeds the supported data limit.",
  UNSUPPORTED_ENTRY_TYPE: "The range contains an unsupported time-entry type.",
  PDF_LIMIT_EXCEEDED: "The generated PDF exceeds the supported limit.",
  UPSTREAM_AUTH_FAILED: "Clockify rejected the add-on request.",
  UPSTREAM_FAILED: "Clockify could not provide the export data.",
  RATE_LIMITED: "Clockify is busy. Try again later.",
  EXPORT_BUSY: "An export is already running. Try again later.",
  EXPORT_TIMEOUT: "The export took too long. Try a smaller range.",
  INTERNAL_ERROR: "The export failed.",
};

export class AppError extends Error {
  readonly code: AppErrorCode;

  constructor(code: AppErrorCode, options?: ErrorOptions) {
    super(ERROR_MESSAGES[code], options);
    this.name = "AppError";
    this.code = code;
  }
}
