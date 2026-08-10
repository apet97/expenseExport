import { Temporal } from "@js-temporal/polyfill";
import {
  applyClockifyLanguage,
  applyClockifyTheme,
  type ClockifyBrowserWindow,
} from "@apet97/clockify-addon-sdk/ui";
import {
  REQUEST_FAILED_MESSAGE,
  RELOAD_MESSAGE,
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

function weekStartDay(weekStart: ExportUser["weekStart"]): number {
  switch (weekStart) {
    case "MONDAY":
      return 1;
    case "TUESDAY":
      return 2;
    case "WEDNESDAY":
      return 3;
    case "THURSDAY":
      return 4;
    case "FRIDAY":
      return 5;
    case "SATURDAY":
      return 6;
    case "SUNDAY":
      return 7;
  }
}

/** Resolves an inclusive calendar range in the selected user's timezone. */
export function resolvePreset(
  preset: Exclude<DatePreset, "custom">,
  user: ExportUser,
  now: Temporal.Instant = Temporal.Now.instant(),
): DateRange {
  const today = now.toZonedDateTimeISO(user.timeZone).toPlainDate();

  if (preset === "this-week" || preset === "last-week") {
    const offset = (today.dayOfWeek - weekStartDay(user.weekStart) + 7) % 7;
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
  text.textContent = label;
  wrapper.append(text, control);
  return wrapper;
}

function createScreen(document: Document, root: HTMLElement): Screen {
  const title = document.createElement("h1");
  title.textContent = "Timesheet & Expense PDF Export";

  const form = document.createElement("form");
  form.className = "export-form";
  form.setAttribute("aria-busy", "true");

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
  selectors.append(createField(document, "User", user), createField(document, "Dates", preset));

  const dates = document.createElement("div");
  dates.className = "field-grid date-fields";
  const startDate = document.createElement("input");
  startDate.id = "start-date";
  startDate.type = "date";
  startDate.disabled = true;
  const endDate = document.createElement("input");
  endDate.id = "end-date";
  endDate.type = "date";
  endDate.disabled = true;
  dates.append(
    createField(document, "Start date", startDate),
    createField(document, "End date", endDate),
  );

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

  const actions = document.createElement("div");
  actions.className = "actions";
  const timesheetButton = document.createElement("button");
  timesheetButton.id = "timesheet-button";
  timesheetButton.type = "submit";
  timesheetButton.className = "primary";
  timesheetButton.textContent = "Download timesheet PDF";
  timesheetButton.disabled = true;
  const expenseButton = document.createElement("button");
  expenseButton.id = "expense-button";
  expenseButton.type = "button";
  expenseButton.textContent = "Download expenses PDF";
  expenseButton.disabled = true;
  actions.append(timesheetButton, expenseButton);

  const status = document.createElement("p");
  status.id = "status";
  status.className = "status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  status.textContent = "Loading workspace users.";

  form.append(selectors, dates, notices, actions, status);
  root.replaceChildren(title, form);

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
  };
}

function renderFatal(document: Document, message: string): void {
  const root = document.getElementById("app");
  if (root === null) return;
  const notice = document.createElement("p");
  notice.className = "fatal";
  notice.setAttribute("role", "alert");
  notice.textContent = message;
  root.replaceChildren(notice);
}

function safeMessage(error: unknown): string {
  return error instanceof Error && error.message.trim() !== ""
    ? error.message
    : REQUEST_FAILED_MESSAGE;
}

function selectedUser(screen: Screen, users: readonly ExportUser[]): ExportUser | undefined {
  return users.find(({ id }) => id === screen.user.value);
}

function currentSelection(screen: Screen): ExportSelection {
  try {
    const startDate = Temporal.PlainDate.from(screen.startDate.value);
    const endDate = Temporal.PlainDate.from(screen.endDate.value);
    if (Temporal.PlainDate.compare(startDate, endDate) > 0) {
      throw new Error(INVALID_DATES_MESSAGE);
    }
    return {
      userId: screen.user.value,
      startDate: startDate.toString(),
      endDate: endDate.toString(),
    };
  } catch {
    throw new Error(INVALID_DATES_MESSAGE);
  }
}

function populateUsers(screen: Screen, response: UsersResponse, now: Temporal.Instant): void {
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
    screen.form.setAttribute("aria-busy", "false");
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
  screen.form.setAttribute("aria-busy", "false");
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

  function setBusy(value: boolean): void {
    busy = value;
    screen.form.setAttribute("aria-busy", value ? "true" : "false");
    screen.timesheetButton.disabled = value || response.users.length === 0;
    screen.expenseButton.disabled =
      value || response.users.length === 0 || !response.capabilities.expenses;
  }

  function updatePreset(): void {
    const custom = screen.preset.value === "custom";
    screen.startDate.disabled = !custom;
    screen.endDate.disabled = !custom;
    if (custom) return;

    const user = selectedUser(screen, response.users);
    if (user === undefined) return;
    const range = resolvePreset(
      screen.preset.value as Exclude<DatePreset, "custom">,
      user,
      now,
    );
    screen.startDate.value = range.startDate;
    screen.endDate.value = range.endDate;
  }

  async function download(kind: ExportKind): Promise<void> {
    if (busy) return;
    setBusy(true);
    screen.status.textContent = "Preparing the PDF.";
    try {
      const selection = currentSelection(screen);
      if (kind === "timesheet") await api.downloadTimesheet(selection);
      else await api.downloadExpenses(selection);
      screen.status.textContent = "The PDF download has started.";
    } catch (error) {
      const message = safeMessage(error);
      screen.status.textContent = message;
      appBridge.bridge.showToast("error", message);
    } finally {
      setBusy(false);
    }
  }

  screen.user.addEventListener("change", updatePreset);
  screen.preset.addEventListener("change", updatePreset);
  screen.form.addEventListener("submit", (event) => {
    event.preventDefault();
    void download("timesheet");
  });
  screen.expenseButton.addEventListener("click", () => void download("expenses"));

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
    screen.status.textContent = message;
    screen.form.setAttribute("aria-busy", "false");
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
