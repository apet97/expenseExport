import type { TokenAuthority } from "./bridge.js";

export const RELOAD_MESSAGE = "Reload the page and try again.";
export const REQUEST_FAILED_MESSAGE = "The request failed.";

const USERS_PATH = "/api/users";
const TIMESHEET_PATH = "/api/export/timesheet";
const EXPENSES_PATH = "/api/export/expenses";

const WEEK_STARTS = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
] as const;

export type WeekStart = (typeof WEEK_STARTS)[number];
export type ExportKind = "timesheet" | "expenses";

export interface ExportUser {
  readonly id: string;
  readonly name: string;
  readonly timeZone: string;
  readonly weekStart: WeekStart;
}

export interface UsersResponse {
  readonly viewerUserId: string;
  readonly users: readonly ExportUser[];
  readonly capabilities: {
    readonly approvals: boolean;
    readonly expenses: boolean;
  };
}

export interface ExportSelection {
  readonly userId: string;
  readonly startDate: string;
  readonly endDate: string;
}

export class ExportApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(message: string, status = 0, code?: string) {
    super(message);
    this.name = "ExportApiError";
    this.status = status;
    this.code = code;
  }
}

export interface ExportApi {
  loadUsers(): Promise<UsersResponse>;
  downloadTimesheet(selection: ExportSelection): Promise<void>;
  downloadExpenses(selection: ExportSelection): Promise<void>;
}

export interface ObjectUrlApi {
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
}

export interface ExportApiOptions {
  readonly fetchImpl?: typeof fetch;
  readonly document?: Document;
  readonly url?: ObjectUrlApi;
  readonly setTimeoutImpl?: (callback: () => void, delayMs: number) => unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Reflect.ownKeys(value);
  return (
    keys.length === expected.length &&
    keys.every((key) => typeof key === "string" && expected.includes(key))
  );
}

function isNonblankString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isWeekStart(value: unknown): value is WeekStart {
  return typeof value === "string" && (WEEK_STARTS as readonly string[]).includes(value);
}

function parseUser(value: unknown): ExportUser | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ["id", "name", "timeZone", "weekStart"])) {
    return undefined;
  }
  const { id, name, timeZone, weekStart } = value;
  if (
    !isNonblankString(id) ||
    !isNonblankString(name) ||
    !isNonblankString(timeZone) ||
    !isWeekStart(weekStart)
  ) {
    return undefined;
  }
  return { id, name, timeZone, weekStart };
}

export function parseUsersResponse(value: unknown): UsersResponse {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["viewerUserId", "users", "capabilities"]) ||
    !isNonblankString(value.viewerUserId) ||
    !Array.isArray(value.users) ||
    !isRecord(value.capabilities) ||
    !hasExactKeys(value.capabilities, ["approvals", "expenses"]) ||
    typeof value.capabilities.approvals !== "boolean" ||
    typeof value.capabilities.expenses !== "boolean"
  ) {
    throw new ExportApiError(REQUEST_FAILED_MESSAGE);
  }

  const users: ExportUser[] = [];
  for (const valueUser of value.users) {
    const user = parseUser(valueUser);
    if (user === undefined) throw new ExportApiError(REQUEST_FAILED_MESSAGE);
    users.push(user);
  }

  return {
    viewerUserId: value.viewerUserId,
    users,
    capabilities: {
      approvals: value.capabilities.approvals,
      expenses: value.capabilities.expenses,
    },
  };
}

export function normalizeMediaType(value: string | null): string {
  return (value ?? "").split(";", 1)[0]!.trim().toLowerCase();
}

function responseError(message: string, response: Response, code?: string): ExportApiError {
  return new ExportApiError(message, response.status, code);
}

async function parseJson(response: Response): Promise<unknown> {
  try {
    const body = await response.text();
    return JSON.parse(body) as unknown;
  } catch {
    throw responseError(REQUEST_FAILED_MESSAGE, response);
  }
}

async function throwResponseError(response: Response): Promise<never> {
  if (normalizeMediaType(response.headers.get("content-type")) === "application/json") {
    let body: unknown;
    try {
      const text = await response.text();
      body = JSON.parse(text) as unknown;
    } catch {
      throw responseError(REQUEST_FAILED_MESSAGE, response);
    }
    if (isRecord(body) && typeof body.code === "string" && typeof body.error === "string") {
      throw responseError(body.error, response, body.code);
    }
  }
  throw responseError(REQUEST_FAILED_MESSAGE, response);
}

function readDispositionParameter(
  contentDisposition: string,
  parameter: "filename" | "filename*",
): string | undefined {
  const escaped = parameter.replace("*", "\\*");
  const expression = new RegExp(
    `(?:^|;)\\s*${escaped}\\s*=\\s*(?:"([^"\\r\\n]*)"|([^;\\r\\n]*))`,
    "i",
  );
  const match = expression.exec(contentDisposition);
  const value = match?.[1] ?? match?.[2];
  return value?.trim();
}

function isSafeDownloadFilename(value: string): boolean {
  return (
    value !== "" &&
    value !== "." &&
    value !== ".." &&
    !/[\\/]/u.test(value) &&
    !/\p{Cc}/u.test(value) &&
    value.toLowerCase().endsWith(".pdf")
  );
}

function decodeExtendedFilename(value: string): string | undefined {
  const match = /^UTF-8'[^']*'(.*)$/iu.exec(value);
  if (match === null) return undefined;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return undefined;
  }
}

export function resolveDownloadFilename(
  contentDisposition: string | null,
  fallback: string,
): string {
  if (contentDisposition !== null) {
    const extendedValue = readDispositionParameter(contentDisposition, "filename*");
    if (extendedValue !== undefined) {
      const decoded = decodeExtendedFilename(extendedValue);
      if (decoded !== undefined && isSafeDownloadFilename(decoded)) return decoded;
    }

    const ascii = readDispositionParameter(contentDisposition, "filename");
    if (
      ascii !== undefined &&
      /^[\x20-\x7e]+$/u.test(ascii) &&
      isSafeDownloadFilename(ascii)
    ) {
      return ascii;
    }
  }
  return fallback;
}

export function safeDownloadFallback(
  kind: ExportKind,
  selection: ExportSelection,
): string {
  const prefix = kind === "timesheet" ? "timesheet" : "expenses";
  return `${prefix}-${selection.startDate}-to-${selection.endDate}.pdf`;
}

interface ResolvedEnvironment {
  readonly fetchImpl: typeof fetch;
  readonly document: Document;
  readonly url: ObjectUrlApi;
  readonly setTimeoutImpl: (callback: () => void, delayMs: number) => unknown;
}

function resolveEnvironment(options: ExportApiOptions): ResolvedEnvironment {
  return {
    fetchImpl: options.fetchImpl ?? fetch.bind(globalThis),
    document: options.document ?? document,
    url: options.url ?? URL,
    setTimeoutImpl:
      options.setTimeoutImpl ??
      ((callback, delayMs) => setTimeout(callback, delayMs)),
  };
}

async function fetchOnce(
  environment: ResolvedEnvironment,
  path: string,
  method: "GET" | "POST",
  token: string,
  body?: ExportSelection,
): Promise<Response> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const init: RequestInit = {
    method,
    cache: "no-store",
    headers,
  };
  if (body !== undefined) init.body = JSON.stringify(body);

  try {
    return await environment.fetchImpl(path, init);
  } catch {
    throw new ExportApiError(REQUEST_FAILED_MESSAGE);
  }
}

async function fetchAuthorized(
  environment: ResolvedEnvironment,
  auth: TokenAuthority,
  path: string,
  method: "GET" | "POST",
  body?: ExportSelection,
): Promise<Response> {
  let response = await fetchOnce(environment, path, method, auth.getToken(), body);
  if (response.status !== 401) return response;

  let refreshed: string | undefined;
  try {
    refreshed = await auth.refresh();
  } catch {
    refreshed = undefined;
  }
  if (!isNonblankString(refreshed)) throw new ExportApiError(RELOAD_MESSAGE, 401);

  response = await fetchOnce(environment, path, method, refreshed, body);
  if (response.status === 401) throw new ExportApiError(RELOAD_MESSAGE, 401);
  return response;
}

async function loadUsers(
  environment: ResolvedEnvironment,
  auth: TokenAuthority,
): Promise<UsersResponse> {
  const response = await fetchAuthorized(environment, auth, USERS_PATH, "GET");
  if (!response.ok) return throwResponseError(response);
  if (normalizeMediaType(response.headers.get("content-type")) !== "application/json") {
    throw responseError(REQUEST_FAILED_MESSAGE, response);
  }
  return parseUsersResponse(await parseJson(response));
}

function triggerDownload(
  environment: ResolvedEnvironment,
  blob: Blob,
  filename: string,
): void {
  const objectUrl = environment.url.createObjectURL(blob);
  let anchor: HTMLAnchorElement | undefined;
  try {
    anchor = environment.document.createElement("a");
    anchor.hidden = true;
    anchor.href = objectUrl;
    anchor.download = filename;
    environment.document.body.append(anchor);
    anchor.click();
  } finally {
    try {
      anchor?.remove();
    } finally {
      environment.setTimeoutImpl(() => environment.url.revokeObjectURL(objectUrl), 1_000);
    }
  }
}

async function downloadExport(
  environment: ResolvedEnvironment,
  auth: TokenAuthority,
  kind: ExportKind,
  selection: ExportSelection,
): Promise<void> {
  const path = kind === "timesheet" ? TIMESHEET_PATH : EXPENSES_PATH;
  const response = await fetchAuthorized(environment, auth, path, "POST", selection);
  if (!response.ok) return throwResponseError(response);
  if (normalizeMediaType(response.headers.get("content-type")) !== "application/pdf") {
    throw responseError(REQUEST_FAILED_MESSAGE, response);
  }

  let blob: Blob;
  try {
    blob = await response.blob();
  } catch {
    throw responseError(REQUEST_FAILED_MESSAGE, response);
  }
  const fallback = safeDownloadFallback(kind, selection);
  const filename = resolveDownloadFilename(
    response.headers.get("content-disposition"),
    fallback,
  );
  triggerDownload(environment, blob, filename);
}

export function createExportApi(
  auth: TokenAuthority,
  options: ExportApiOptions = {},
): ExportApi {
  const environment = resolveEnvironment(options);
  return {
    loadUsers: () => loadUsers(environment, auth),
    downloadTimesheet: (selection) =>
      downloadExport(environment, auth, "timesheet", selection),
    downloadExpenses: (selection) =>
      downloadExport(environment, auth, "expenses", selection),
  };
}
