import { RELOAD_MESSAGE, REQUEST_FAILED_MESSAGE } from "../api.js";
import type { Screen } from "./types.js";

export { RELOAD_MESSAGE, REQUEST_FAILED_MESSAGE };

export const APPROVAL_NOTICE =
  "Approval context is unavailable because Approvals is not enabled.";
export const EXPENSE_NOTICE = "Expenses is not enabled for this workspace.";
export const NO_USERS_MESSAGE = "No workspace users are available.";
export const INVALID_DATES_MESSAGE = "Select a valid inclusive date range.";

export function safeMessage(error: unknown): string {
  return error instanceof Error && error.message.trim() !== ""
    ? error.message
    : REQUEST_FAILED_MESSAGE;
}

export function renderFatal(document: Document, message: string): void {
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

export function finishLoading(screen: Screen): void {
  screen.skeleton.hidden = true;
  screen.form.classList.remove("is-loading");
  screen.form.setAttribute("aria-busy", "false");
}
