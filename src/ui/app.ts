import { boot } from "./app/boot.js";
import { renderFatal, REQUEST_FAILED_MESSAGE } from "./app/messages.js";
import type { AppWindow, BootOptions, DatePreset, DateRange } from "./app/types.js";

export type { AppWindow, BootOptions, DatePreset, DateRange };
export { readAuthToken } from "./app/auth.js";
export { resolvePreset } from "./app/presets.js";
export { boot };

function main(): void {
  void boot({ window: window as AppWindow }).catch(() => {
    renderFatal(document, REQUEST_FAILED_MESSAGE);
  });
}

if (typeof document !== "undefined" && document.currentScript !== null) main();
