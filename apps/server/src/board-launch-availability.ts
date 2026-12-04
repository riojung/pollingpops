import type { BoardLaunchUnavailableReason } from "@openround/contracts";
import type { AppConfig } from "./config.js";

export { workspaceOrganizationRestricted as boardLaunchOrganizationRestricted } from "./workspace-access.js";

export function ideaBoardLaunchRequiresActiveOrganization(
  config: Pick<AppConfig, "COMMUNITY_MODE"> & Partial<Pick<AppConfig, "BUSINESS_PLATFORM_ENABLED">>,
) {
  return config.BUSINESS_PLATFORM_ENABLED === true && !config.COMMUNITY_MODE;
}

export class BoardLaunchUnavailableError extends Error {
  constructor(
    readonly code: "ROOM_CLOSED" | "FORBIDDEN" | "NOT_FOUND",
    message: string,
    readonly reason: BoardLaunchUnavailableReason,
  ) {
    super(message);
  }
}
