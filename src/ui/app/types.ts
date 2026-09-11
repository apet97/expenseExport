import type { ClockifyBrowserWindow } from "@apet97/clockify-addon-sdk/ui";
import type { ExportApi } from "../api.js";
import type { AppBridge, TokenAuthority } from "../bridge.js";
import type { Temporal } from "@js-temporal/polyfill";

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

export interface TokenWindow {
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

export interface Screen {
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
