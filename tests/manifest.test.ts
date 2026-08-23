import { describe, expect, it } from "vitest";
import { validateClockifyManifest } from "@apet97/clockify-addon-sdk/clockify";
import { buildManifest, componentDescriptors, lifecycleDescriptors } from "../src/manifest.js";

describe("manifest", () => {
  it("uses schema 1.5, the Standard plan, and exactly the five read scopes", () => {
    const manifest = buildManifest({
      addonKey: "approval-pdf-export",
      publicBaseUrl: "https://example.invalid",
    });
    const components = componentDescriptors();
    const lifecycle = lifecycleDescriptors();
    const complete = {
      ...manifest,
      components,
      lifecycle: [lifecycle.installed, lifecycle.statusChanged, lifecycle.deleted],
    };
    expect(validateClockifyManifest(complete).ok).toBe(true);
    expect(complete.schemaVersion).toBe("1.5");
    expect(complete.minimalSubscriptionPlan).toBe("STANDARD");
    expect(complete.scopes).toEqual([
      "APPROVAL_READ",
      "TIME_ENTRY_READ",
      "EXPENSE_READ",
      "USER_READ",
      "WORKSPACE_READ",
    ]);
    expect(components.map((component) => component.type)).toEqual(["approvals.tab", "sidebar"]);
    expect(components.every((component) => component.accessLevel === "ADMINS")).toBe(true);
  });
});
