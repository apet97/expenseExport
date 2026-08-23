import { Temporal } from "@js-temporal/polyfill";
import {
  applyClockifyLanguage,
  applyClockifyTheme,
  type ClockifyBrowserWindow,
} from "@apet97/clockify-addon-sdk/ui";
import {
  REQUEST_FAILED_MESSAGE,
  RELOAD_MESSAGE,
  WEEK_STARTS,
  createExportApi,
  type ExportApi,
  type ExportKind,
  type ExportSelection,
  type ExportUser,
  type UsersResponse,
} from "./api.js";
import {
  setupBridge,
  type AppBridge,
  type TokenAuthority,
} from "./bridge.js";
import { formatDateRange } from "./format.js";

export type DatePreset =
  | "this-week"
  | "last-week"
  | "this-month"
  | "last-month"
  | "custom";

export interface DateRange {
  readonly startDate: string;
  readonly endDate: string;
}

interface TokenWindow {
  readonly location: { readonly href: string };
  readonly history: {
    replaceState(data: unknown, unused: string, url?: string | URL | null): void;
  };
}

export type AppWindow = Window & ClockifyBrowserWindow;

export interface BootOptions {
  readonly window: AppWindow;
  readonly fetchImpl?: typeof fetch;
  readonly now?: Temporal.Instant;
  readonly bridgeFactory?: (
    target: ClockifyBrowserWindow,
    parentOrigin: string,
    initialToken: string,
  ) => AppBridge;
  readonly apiFactory?: (auth: TokenAuthority) => ExportApi;
}

interface Screen {
  readonly root: HTMLElement;
  readonly form: HTMLFormElement;
  readonly user: HTMLSelectElement;
  readonly preset: HTMLSelectElement;
  readonly startDate: HTMLInputElement;
  readonly endDate: HTMLInputElement;
  readonly timesheetButton: HTMLButtonElement;
  readonly expenseButton: HTMLButtonElement;
  readonly status: HTMLParagraphElement;
  readonly approvalNotice: HTMLParagraphElement;
  readonly expenseNotice: HTMLParagraphElement;
  readonly rangeDisplay: HTMLParagraphElement;
  readonly dateError: HTMLParagraphElement;
  readonly exportError: HTMLDivElement;
  readonly exportErrorText: HTMLSpanElement;
  readonly retryButton: HTMLButtonElement;
  readonly skeleton: HTMLDivElement;
  readonly startField: HTMLLabelElement;
  readonly endField: HTMLLabelElement;
}

const APPROVAL_NOTICE =
  "Approval context is unavailable because Approvals is not enabled.";
const EXPENSE_NOTICE = "Expenses is not enabled for this workspace.";
const NO_USERS_MESSAGE = "No workspace users are available.";
const INVALID_DATES_MESSAGE = "Select a valid inclusive date range.";

/** Captures the one permitted token before removing every token parameter from browser history. */
export function readAuthToken(target: TokenWindow): string {
  const current = new URL(target.location.href);
  const values = current.searchParams.getAll("auth_token");
  const token = values.length === 1 ? values[0]?.trim() : undefined;

  current.searchParams.delete("auth_token");
  target.history.replaceState(
    null,
    "",
    `${current.pathname}${current.search}${current.hash}`,
  );

  if (token === undefined || token === "") throw new Error(RELOAD_MESSAGE);
  return token;
}

/** Resolves an inclusive calendar range in the selected user's timezone. */
export function resolvePreset(
  preset: Exclude<DatePreset, "custom">,
  user: ExportUser,
  now: Temporal.Instant = Temporal.Now.instant(),
): DateRange {
  const today = now.toZonedDateTimeISO(user.timeZone).toPlainDate();

  if (preset === "this-week" || preset === "last-week") {
    const weekStartDay = WEEK_STARTS.indexOf(user.weekStart) + 1;
    const offset = (today.dayOfWeek - weekStartDay + 7) % 7;
    const thisWeekStart = today.subtract({ days: offset });
    const start =
      preset === "last-week" ? thisWeekStart.subtract({ days: 7 }) : thisWeekStart;
    return {
      startDate: start.toString(),
      endDate: start.add({ days: 6 }).toString(),
    };
  }

  const thisMonthStart = today.with({ day: 1 });
  const start =
    preset === "last-month" ? thisMonthStart.subtract({ months: 1 }) : thisMonthStart;
  return {
    startDate: start.toString(),
    endDate: start.add({ months: 1 }).subtract({ days: 1 }).toString(),
  };
}

function createOption(document: Document, value: string, label: string): HTMLOptionElement {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  return option;
}

function createField(
  document: Document,
  label: string,
  control: HTMLInputElement | HTMLSelectElement,
): HTMLLabelElement {
  const wrapper = document.createElement("label");
  wrapper.className = "field";
  const text = document.createElement("span");
  text.className = "field-label";
  text.textContent = label;
  wrapper.append(text, control);
  return wrapper;
}

function createScreen(document: Document, root: HTMLElement): Screen {
  const pageHeader = document.createElement("header");
  pageHeader.className = "page-header";
  const pageIcon = document.createElement("span");
  pageIcon.className = "page-icon";
  pageIcon.setAttribute("aria-hidden", "true");
  const pageHeading = document.createElement("div");
  pageHeading.className = "page-heading";
  const title = document.createElement("h1");
  title.textContent = "Timesheet & Expense PDF Export";
  const subtitle = document.createElement("p");
  subtitle.className = "page-subtitle";
  subtitle.textContent = "Export timesheets and expenses as PDF reports.";
  pageHeading.append(title, subtitle);
  pageHeader.append(pageIcon, pageHeading);

  const form = document.createElement("form");
  form.className = "card is-loading";
  form.setAttribute("aria-busy", "true");

  const cardHeader = document.createElement("div");
  cardHeader.className = "card-header";
  const sectionLabel = document.createElement("h2");
  sectionLabel.className = "section-label";
  sectionLabel.textContent = "Report settings";
  cardHeader.append(sectionLabel);

  const skeleton = document.createElement("div");
  skeleton.id = "loading-skeleton";
  skeleton.className = "skeleton-group";
  skeleton.setAttribute("aria-hidden", "true");
  for (let index = 0; index < 3; index += 1) {
    const row = document.createElement("div");
    row.className = "skeleton-row";
    skeleton.append(row);
  }

  const selectors = document.createElement("div");
  selectors.className = "field-grid";

  const user = document.createElement("select");
  user.id = "user-select";
  user.disabled = true;

  const preset = document.createElement("select");
  preset.id = "preset-select";
  preset.append(
    createOption(document, "this-week", "This week"),
    createOption(document, "last-week", "Last week"),
    createOption(document, "this-month", "This month"),
    createOption(document, "last-month", "Last month"),
    createOption(document, "custom", "Custom"),
  );
  preset.value = "this-week";
  preset.disabled = true;
  selectors.append(createField(document, "User", user), createField(document, "Period", preset));

  const rangeDisplay = document.createElement("p");
  rangeDisplay.id = "date-range-display";
  rangeDisplay.className = "date-range";
  rangeDisplay.hidden = true;

  const dates = document.createElement("div");
  dates.className = "field-grid";
  const startDate = document.createElement("input");
  startDate.id = "start-date";
  startDate.type = "date";
  startDate.disabled = true;
  const endDate = document.createElement("input");
  endDate.id = "end-date";
  endDate.type = "date";
  endDate.disabled = true;
  const startField = createField(document, "Start date", startDate);
  const endField = createField(document, "End date", endDate);
  dates.append(startField, endField);

  const dateError = document.createElement("p");
  dateError.id = "date-error";
  dateError.className = "field-error";
  dateError.textContent = INVALID_DATES_MESSAGE;
  dateError.hidden = true;

  const notices = document.createElement("div");
  notices.className = "notices";
  const approvalNotice = document.createElement("p");
  approvalNotice.id = "approval-notice";
  approvalNotice.className = "notice";
  approvalNotice.textContent = APPROVAL_NOTICE;
  approvalNotice.hidden = true;
  const expenseNotice = document.createElement("p");
  expenseNotice.id = "expense-notice";
  expenseNotice.className = "notice";
  expenseNotice.textContent = EXPENSE_NOTICE;
  expenseNotice.hidden = true;
  notices.append(approvalNotice, expenseNotice);

  const cardBody = document.createElement("div");
  cardBody.className = "card-body";
  cardBody.append(skeleton, selectors, rangeDisplay, dates, dateError, notices);

  const actions = document.createElement("div");
  actions.className = "actions";
  const timesheetButton = document.createElement("button");
  timesheetButton.id = "timesheet-button";
  timesheetButton.type = "submit";
  timesheetButton.className = "btn btn-primary";
  timesheetButton.textContent = "Download timesheet PDF";
  timesheetButton.disabled = true;
  const expenseButton = document.createElement("button");
  expenseButton.id = "expense-button";
  expenseButton.type = "button";
  expenseButton.className = "btn btn-secondary";
  expenseButton.textContent = "Download expenses PDF";
  expenseButton.disabled = true;
  actions.append(timesheetButton, expenseButton);

  const exportError = document.createElement("div");
  exportError.id = "export-error";
  exportError.className = "error-banner";
  exportError.setAttribute("role", "alert");
  exportError.hidden = true;
  const exportErrorText = document.createElement("span");
  exportErrorText.className = "error-banner-text";
  const retryButton = document.createElement("button");
  retryButton.id = "retry-button";
  retryButton.type = "button";
  retryButton.className = "btn btn-link";
  retryButton.textContent = "Retry";
  exportError.append(exportErrorText, retryButton);

  const status = document.createElement("p");
  status.id = "status";
  status.className = "status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.textContent = "Loading workspace users.";

  const cardFooter = document.createElement("div");
  cardFooter.className = "card-footer";
  cardFooter.append(actions, exportError, status);

  form.append(cardHeader, cardBody, cardFooter);
  root.replaceChildren(pageHeader, form);

  return {
    root,
    form,
    user,
    preset,
    startDate,
    endDate,
    timesheetButton,
    expenseButton,
    status,
    approvalNotice,
    expenseNotice,
    rangeDisplay,
    dateError,
    exportError,
    exportErrorText,
    retryButton,
    skeleton,
    startField,
    endField,
  };
}

function renderFatal(document: Document, message: string): void {
  const root = document.getElementById("app");
  if (root === null) return;
  const notice = document.createElement("p");
  notice.className = "fatal";
  notice.setAttribute("role", "alert");
  notice.tabIndex = -1;
  notice.textContent = message;
  root.replaceChildren(notice);
  notice.focus();
}

function finishLoading(screen: Screen): void {
  screen.skeleton.hidden = true;
  screen.form.classList.remove("is-loading");
  screen.form.setAttribute("aria-busy", "false");
}

function safeMessage(error: unknown): string {
  return error instanceof Error && error.message.trim() !== ""
    ? error.message
    : REQUEST_FAILED_MESSAGE;
}

function selectedUser(screen: Screen, users: readonly ExportUser[]): ExportUser | undefined {
  return users.find(({ id }) => id === screen.user.value);
}

/** Reads the date inputs as an inclusive range, or undefined when they are blank or reversed. */
function readDateRange(screen: Screen): DateRange | undefined {
  try {
    const startDate = Temporal.PlainDate.from(screen.startDate.value);
    const endDate = Temporal.PlainDate.from(screen.endDate.value);
    if (Temporal.PlainDate.compare(startDate, endDate) > 0) return undefined;
    return { startDate: startDate.toString(), endDate: endDate.toString() };
  } catch {
    return undefined;
  }
}

function populateUsers(screen: Screen, response: UsersResponse, now: Temporal.Instant): void {
  finishLoading(screen);
  screen.user.replaceChildren();
  for (const item of response.users) {
    screen.user.append(createOption(screen.root.ownerDocument, item.id, item.name));
  }

  const viewerExists = response.users.some(({ id }) => id === response.viewerUserId);
  const initial = viewerExists ? response.viewerUserId : response.users[0]?.id;
  if (initial !== undefined) screen.user.value = initial;

  screen.approvalNotice.hidden = response.capabilities.approvals;
  screen.expenseNotice.hidden = response.capabilities.expenses;

  if (response.users.length === 0) {
    screen.user.disabled = true;
    screen.preset.disabled = true;
    screen.startDate.disabled = true;
    screen.endDate.disabled = true;
    screen.timesheetButton.disabled = true;
    screen.expenseButton.disabled = true;
    screen.status.textContent = NO_USERS_MESSAGE;
    return;
  }

  screen.user.disabled = false;
  screen.preset.disabled = false;
  const user = selectedUser(screen, response.users);
  if (user === undefined) throw new Error(REQUEST_FAILED_MESSAGE);
  const range = resolvePreset("this-week", user, now);
  screen.startDate.value = range.startDate;
  screen.endDate.value = range.endDate;
  screen.timesheetButton.disabled = false;
  screen.expenseButton.disabled = !response.capabilities.expenses;
  screen.status.textContent = "";
}

function installScreenBehavior(
  screen: Screen,
  response: UsersResponse,
  api: ExportApi,
  appBridge: AppBridge,
  now: Temporal.Instant,
): void {
  let busy = false;
  let range = readDateRange(screen);
  let lastKind: ExportKind | undefined;
  const locale = screen.root.ownerDocument.documentElement.lang || "en";

  function syncControls(): void {
    const noUsers = response.users.length === 0;
    const datesValid = range !== undefined;
    screen.form.setAttribute("aria-busy", busy ? "true" : "false");
    screen.timesheetButton.disabled = busy || noUsers || !datesValid;
    screen.expenseButton.disabled =
      busy || noUsers || !datesValid || !response.capabilities.expenses;
    screen.retryButton.disabled = busy;
  }

  function validateDates(): void {
    range = readDateRange(screen);
    const valid = range !== undefined;
    screen.dateError.hidden = valid;
    for (const [input, field] of [
      [screen.startDate, screen.startField],
      [screen.endDate, screen.endField],
    ] as const) {
      if (valid) {
        input.removeAttribute("aria-invalid");
        input.removeAttribute("aria-describedby");
        field.classList.remove("is-invalid");
      } else {
        input.setAttribute("aria-invalid", "true");
        input.setAttribute("aria-describedby", "date-error");
        field.classList.add("is-invalid");
      }
    }
  }

  function updateRangeDisplay(): void {
    const text =
      range === undefined
        ? undefined
        : formatDateRange(range.startDate, range.endDate, locale);
    screen.rangeDisplay.hidden = text === undefined;
    screen.rangeDisplay.textContent = text ?? "";
  }

  function updatePreset(): void {
    const custom = screen.preset.value === "custom";
    screen.startDate.disabled = !custom;
    screen.endDate.disabled = !custom;
    if (response.users.length === 0) {
      syncControls();
      return;
    }

    if (!custom) {
      const user = selectedUser(screen, response.users);
      if (user !== undefined) {
        const range = resolvePreset(
          screen.preset.value as Exclude<DatePreset, "custom">,
          user,
          now,
        );
        screen.startDate.value = range.startDate;
        screen.endDate.value = range.endDate;
      }
    }
    validateDates();
    updateRangeDisplay();
    syncControls();
  }

  function onDateInput(): void {
    validateDates();
    updateRangeDisplay();
    syncControls();
  }

  async function download(kind: ExportKind): Promise<void> {
    if (busy || range === undefined) return;
    const selection: ExportSelection = { userId: screen.user.value, ...range };
    busy = true;
    lastKind = kind;
    const button = kind === "timesheet" ? screen.timesheetButton : screen.expenseButton;
    const label = button.textContent ?? "";
    screen.exportError.hidden = true;
    button.classList.add("is-loading");
    button.textContent = "Preparing…";
    screen.status.classList.remove("status-success", "status-error");
    screen.status.textContent = "Preparing the PDF.";
    syncControls();
    let failed = false;
    try {
      const filename =
        kind === "timesheet"
          ? await api.downloadTimesheet(selection)
          : await api.downloadExpenses(selection);
      screen.status.classList.add("status-success");
      screen.status.textContent = `Downloaded ${filename}.`;
    } catch (error) {
      failed = true;
      const message = safeMessage(error);
      screen.status.classList.add("status-error");
      screen.status.textContent = message;
      screen.exportErrorText.textContent = message;
      screen.exportError.hidden = false;
      appBridge.bridge.showToast("error", message);
    } finally {
      button.classList.remove("is-loading");
      button.textContent = label;
      busy = false;
      syncControls();
      if (failed) screen.retryButton.focus();
    }
  }

  screen.user.addEventListener("change", updatePreset);
  screen.preset.addEventListener("change", updatePreset);
  screen.startDate.addEventListener("input", onDateInput);
  screen.endDate.addEventListener("input", onDateInput);
  screen.form.addEventListener("submit", (event) => {
    event.preventDefault();
    void download("timesheet");
  });
  screen.expenseButton.addEventListener("click", () => void download("expenses"));
  screen.retryButton.addEventListener("click", () => {
    if (lastKind !== undefined) void download(lastKind);
  });

  updatePreset();
}

/** Boots the one-screen iframe application and returns an idempotent bridge disposer. */
export async function boot(options: BootOptions): Promise<() => void> {
  const target = options.window;
  const document = target.document;
  let token: string;
  try {
    token = readAuthToken(target);
  } catch {
    renderFatal(document, RELOAD_MESSAGE);
    return () => undefined;
  }

  const root = document.getElementById("app");
  if (root === null) return () => undefined;

  const parentOrigin = document.body.dataset.parentOrigin?.trim();
  if (parentOrigin === undefined || parentOrigin === "") {
    renderFatal(document, RELOAD_MESSAGE);
    return () => undefined;
  }

  const theme = document.body.dataset.theme === "DARK" ? "DARK" : "DEFAULT";
  applyClockifyTheme(theme, document.documentElement);
  applyClockifyLanguage(document.body.dataset.language, document.documentElement);

  let appBridge: AppBridge;
  try {
    appBridge = (options.bridgeFactory ?? setupBridge)(target, parentOrigin, token);
  } catch {
    renderFatal(document, RELOAD_MESSAGE);
    return () => undefined;
  }

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    target.removeEventListener("pagehide", dispose);
    appBridge.dispose();
  };
  target.addEventListener("pagehide", dispose);

  const screen = createScreen(document, root);
  const api =
    options.apiFactory?.(appBridge.auth) ??
    (options.fetchImpl === undefined
      ? createExportApi(appBridge.auth)
      : createExportApi(appBridge.auth, { fetchImpl: options.fetchImpl }));

  try {
    const response = await api.loadUsers();
    const now = options.now ?? Temporal.Now.instant();
    populateUsers(screen, response, now);
    installScreenBehavior(screen, response, api, appBridge, now);
  } catch (error) {
    const message = safeMessage(error);
    finishLoading(screen);
    screen.status.classList.add("status-error");
    screen.status.textContent = message;
    screen.timesheetButton.disabled = true;
    screen.expenseButton.disabled = true;
    appBridge.bridge.showToast("error", message);
  }

  return dispose;
}

function main(): void {
  void boot({ window: window as AppWindow }).catch(() => {
    renderFatal(document, REQUEST_FAILED_MESSAGE);
  });
}

if (typeof document !== "undefined" && document.currentScript !== null) main();
