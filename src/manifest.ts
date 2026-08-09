import {
  ClockifyComponent,
  ClockifyLifecycleEvent,
  ClockifyManifest,
  ClockifyScope,
} from "@apet97/clockify-addon-sdk/clockify";

export const ICON_PATH = "/icon.svg";
export const STATIC_APP_JS_PATH = "/static/app.js";
export const STATIC_APP_CSS_PATH = "/static/app.css";
export const COMPONENT_TAB_PATH = "/component/tab";
export const COMPONENT_SIDEBAR_PATH = "/component/sidebar";

export function buildManifest(config: { readonly addonKey: string; readonly publicBaseUrl: string }) {
  return ClockifyManifest.v1_5Builder()
    .key(config.addonKey)
    .name("Timesheet & Expense PDF Export")
    .baseUrl(config.publicBaseUrl)
    .requireStandardPlan()
    .description("Admin PDF exports for Clockify timesheets and expenses.")
    .iconPath(ICON_PATH)
    .scopes([
      ClockifyScope.APPROVAL_READ,
      ClockifyScope.TIME_ENTRY_READ,
      ClockifyScope.EXPENSE_READ,
      ClockifyScope.USER_READ,
      ClockifyScope.WORKSPACE_READ,
    ])
    .build();
}

export function componentDescriptors() {
  return [
    ClockifyComponent.v1_5Builder()
      .approvalsTab()
      .allowAdmins()
      .path(COMPONENT_TAB_PATH)
      .label("PDF Export")
      .iconPath(ICON_PATH)
      .build(),
    ClockifyComponent.v1_5Builder()
      .sidebar()
      .allowAdmins()
      .path(COMPONENT_SIDEBAR_PATH)
      .label("PDF Export")
      .iconPath(ICON_PATH)
      .build(),
  ] as const;
}

export function lifecycleDescriptors() {
  return {
    installed: ClockifyLifecycleEvent.v1_5Builder()
      .path("/lifecycle/installed")
      .onInstalled()
      .build(),
    statusChanged: ClockifyLifecycleEvent.v1_5Builder()
      .path("/lifecycle/status-changed")
      .onStatusChanged()
      .build(),
    deleted: ClockifyLifecycleEvent.v1_5Builder()
      .path("/lifecycle/deleted")
      .onDeleted()
      .build(),
  } as const;
}
