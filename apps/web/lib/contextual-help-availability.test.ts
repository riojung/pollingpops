import { EntitlementsSchema, WorkspaceProductFeaturesSchema } from "@openround/contracts";
import { describe, expect, it } from "vitest";
import {
  contextualHelpAvailability,
  type ContextualHelpAccess,
} from "./contextual-help-availability";

const productFeatures = WorkspaceProductFeaturesSchema.parse({
  roundExperiences: true,
  audiencePulse: true,
  roomChat: true,
  uxBeta: true,
  recoveryRehearsal: true,
  practiceAssignments: true,
  workspaceShell: true,
  builderV2: true,
  presentations: true,
  presentationRealtime: true,
  groups: true,
  discover: true,
});
const entitlements = EntitlementsSchema.parse({
  plan: "pro",
  maxParticipants: 100,
  maxPublishedQuizzes: null,
  reportRetentionDays: 30,
  csvExport: true,
  brandTheme: true,
  followups: true,
  authoringJobsPerMonth: 10,
});
const editor: ContextualHelpAccess = { role: "editor", productFeatures, entitlements };
const viewer: ContextualHelpAccess = { ...editor, role: "viewer" };

describe("contextual Help availability", () => {
  it.each([
    ["setup", "/dashboard"],
    ["editor", "/library"],
  ] as const)(
    "links editors to a known entry point for %s with the classic editor",
    (topic, href) => {
      expect(
        contextualHelpAvailability(topic, {
          ...editor,
          productFeatures: { ...productFeatures, builderV2: false },
        }),
      ).toEqual({ state: "available", href });
    },
  );

  it.each(["setup", "editor"] as const)("keeps classic %s available without the shell", (topic) => {
    expect(
      contextualHelpAvailability(topic, {
        ...editor,
        productFeatures: { ...productFeatures, workspaceShell: false },
      }),
    ).toEqual({ state: "available", href: "/dashboard" });
  });

  it.each(["setup", "live", "sharing"] as const)(
    "explains why a viewer cannot perform the %s action",
    (topic) => {
      expect(contextualHelpAvailability(topic, viewer)).toEqual({
        state: "unavailable",
        reason: "read_only",
      });
    },
  );

  it("lets viewers find a preview in the workspace or classic Dashboard", () => {
    expect(contextualHelpAvailability("editor", viewer)).toMatchObject({
      state: "available",
      href: "/library",
      reason: "preview_only",
    });
    expect(
      contextualHelpAvailability("editor", {
        ...viewer,
        productFeatures: { ...productFeatures, workspaceShell: false },
      }),
    ).toMatchObject({ state: "available", href: "/dashboard", reason: "preview_only" });
  });

  it.each([
    ["library", "/library"],
    ["sessions", "/sessions"],
    ["results", "/results"],
  ] as const)("links viewers to %s only when the workspace shell is enabled", (topic, href) => {
    expect(contextualHelpAvailability(topic, viewer)).toEqual({ state: "available", href });
    expect(
      contextualHelpAvailability(topic, {
        ...viewer,
        productFeatures: { ...productFeatures, workspaceShell: false },
      }),
    ).toEqual({ state: "unavailable", reason: "workspace_unavailable" });
    expect(contextualHelpAvailability(topic, { ...viewer, productFeatures: null })).toEqual({
      state: "unknown",
    });
  });

  it.each(["plan_limit", "operator_policy"] as const)(
    "relays the current workspace's %s export decision",
    (reason) => {
      expect(
        contextualHelpAvailability("export", {
          ...editor,
          entitlements: { ...entitlements, csvExport: false },
          csvExportUnavailableReason: reason,
        }),
      ).toEqual({ state: "unavailable", reason });
    },
  );

  it("avoids inventing export denial reasons or assuming readiness or coverage for a report", () => {
    expect(
      contextualHelpAvailability("export", {
        ...editor,
        entitlements: { ...entitlements, csvExport: false },
      }),
    ).toEqual({ state: "unavailable", reason: "workspace_unavailable" });
    expect(
      contextualHelpAvailability("export", { ...viewer, csvExportUnavailableReason: "plan_limit" }),
    ).toEqual({ state: "unknown", reason: "item_specific" });
    expect(contextualHelpAvailability("export", { ...editor, entitlements: null })).toEqual({
      state: "unknown",
    });
  });

  it("defers to the session and summary for item-specific availability", () => {
    expect(
      contextualHelpAvailability("live", {
        ...editor,
        productFeatures: {
          ...productFeatures,
          ideaBoardsLaunchUnavailableReason: "operational_pause",
          presentationRealtime: false,
          presentationRealtimeUnavailableReason: "operator_policy",
        },
      }),
    ).toEqual({ state: "unknown", reason: "item_specific" });
    expect(
      contextualHelpAvailability("sharing", {
        ...editor,
        entitlements: { ...entitlements, csvExport: false },
        csvExportUnavailableReason: "plan_limit",
      }),
    ).toEqual({ state: "unknown", reason: "item_specific" });
  });

  it("uses server settings permissions for administration even when creator roles differ", () => {
    expect(
      contextualHelpAvailability("workspace", {
        ...viewer,
        workspacePermissions: { manageWorkspace: false, managePeople: true, manageBilling: false },
      }),
    ).toEqual({ state: "available", href: "/account" });
    expect(
      contextualHelpAvailability("workspace", {
        ...editor,
        role: "owner",
        workspacePermissions: { manageWorkspace: false, managePeople: false, manageBilling: false },
      }),
    ).toEqual({ state: "unavailable", reason: "workspace_unavailable" });
    expect(contextualHelpAvailability("workspace", { ...editor, role: "owner" })).toEqual({
      state: "unknown",
    });
  });

  it("withholds action links when the workspace role is not yet known", () => {
    expect(contextualHelpAvailability("library", { ...editor, role: null })).toEqual({
      state: "unknown",
    });
  });
});
