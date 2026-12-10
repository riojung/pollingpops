import type {
  Entitlements,
  WorkspaceCapabilityUnavailableReason,
  WorkspaceAccountContext,
  WorkspaceProductFeatures,
  WorkspaceRole,
} from "@openround/contracts";
import type { ContextualHelpTopic } from "./contextual-help";

type WorkspaceHelpPermissions = Pick<
  WorkspaceAccountContext["permissions"],
  "manageWorkspace" | "managePeople" | "manageBilling"
>;

export interface ContextualHelpAccess {
  role?: WorkspaceRole | null;
  productFeatures: WorkspaceProductFeatures | null;
  entitlements: Entitlements | null;
  csvExportUnavailableReason?: WorkspaceCapabilityUnavailableReason;
  workspacePermissions?: WorkspaceHelpPermissions;
}

type UnavailableReason =
  WorkspaceCapabilityUnavailableReason | "read_only" | "workspace_unavailable";

const workspaceDestinations = {
  library: "/library",
  sessions: "/sessions",
  results: "/results",
} as const;

type ContextualHelpHref =
  | (typeof workspaceDestinations)[keyof typeof workspaceDestinations]
  | "/create"
  | "/dashboard"
  | "/account";

export type ContextualHelpAvailability =
  | { state: "available"; href: ContextualHelpHref; reason?: "preview_only" }
  | { state: "unavailable"; reason: UnavailableReason; href?: never }
  | { state: "unknown"; reason?: "item_specific"; href?: never };

export function contextualHelpAvailability(
  topic: ContextualHelpTopic,
  {
    role,
    productFeatures,
    entitlements,
    csvExportUnavailableReason,
    workspacePermissions,
  }: ContextualHelpAccess,
): ContextualHelpAvailability {
  if (!role) return { state: "unknown" };

  if (role === "viewer" && (topic === "setup" || topic === "live" || topic === "sharing")) {
    return { state: "unavailable", reason: "read_only" };
  }

  switch (topic) {
    case "export":
      // These flags only describe the current workspace grant. A saved room may have its own
      // coverage, and the destination report checks that coverage and whether it is ready.
      if (entitlements?.csvExport === false) {
        return {
          state: "unavailable",
          reason: csvExportUnavailableReason ?? "workspace_unavailable",
        };
      }
      return entitlements?.csvExport === true
        ? { state: "unknown", reason: "item_specific" }
        : { state: "unknown" };
    case "live":
    case "sharing":
      return { state: "unknown", reason: "item_specific" };
    case "workspace": {
      if (!workspacePermissions) return { state: "unknown" };
      const { manageWorkspace, managePeople, manageBilling } = workspacePermissions;
      return manageWorkspace || managePeople || manageBilling
        ? { state: "available", href: "/account" }
        : { state: "unavailable", reason: "workspace_unavailable" };
    }
    case "setup":
      if (!productFeatures) return { state: "unknown" };
      return {
        state: "available",
        href:
          productFeatures.workspaceShell && productFeatures.builderV2 ? "/create" : "/dashboard",
      };
    case "editor":
      if (!productFeatures) return { state: "unknown" };
      return {
        state: "available",
        href: productFeatures.workspaceShell ? "/library" : "/dashboard",
        ...(role === "viewer" ? { reason: "preview_only" } : {}),
      };
    default:
      if (!productFeatures) return { state: "unknown" };
      if (productFeatures.workspaceShell) {
        return { state: "available", href: workspaceDestinations[topic] };
      }
      return { state: "unavailable", reason: "workspace_unavailable" };
  }
}
