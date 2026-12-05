import type { FastifyInstance } from "fastify";
import { RoundBriefInputRequestSchema } from "@openround/contracts";
import { PlatformError, type Repository } from "@openround/db";
import type { AuthService } from "./auth.js";
import type { AppConfig } from "./config.js";
import { workspaceFeatureEnabled } from "./feature-policy.js";
import {
  previewRoundBriefCatalog,
  resolveRoundBriefCatalog,
  RoundBriefCatalogStaleError,
} from "./round-brief-catalog.js";
import { workspaceOrganizationRestricted } from "./workspace-access.js";

export function registerRoundBriefInputRoutes(
  app: FastifyInstance,
  { repository, auth, config }: { repository: Repository; auth: AuthService; config: AppConfig },
) {
  app.post(
    "/v1/authoring/round-brief/inputs",
    {
      bodyLimit: 2_048,
      onRequest: async (_request, reply) => {
        reply.header("cache-control", "private, no-store");
      },
    },
    async (request, reply) => {
      const creator = await auth.requireCreator(request, reply);
      if (!creator) return;
      if (creator.role !== "owner" && creator.role !== "editor")
        throw new PlatformError("FORBIDDEN", "Your workspace role does not allow this action");
      const input = RoundBriefInputRequestSchema.parse(request.body);
      if (input.actorId !== creator.userId || input.workspaceId !== creator.workspaceId)
        throw new PlatformError("CONFLICT", "The signed-in account or active workspace changed");
      if (await workspaceOrganizationRestricted(repository, creator.workspaceId))
        throw new PlatformError(
          "FORBIDDEN",
          "Round brief input review is unavailable for this workspace",
        );
      // The Round builder policy includes the UX beta dependency.
      if (!(await workspaceFeatureEnabled(repository, config, creator.workspaceId, "builderV2")))
        throw new PlatformError("NOT_FOUND", "Round brief input review is unavailable");

      try {
        if (input.mode === "resolve")
          return await previewRoundBriefCatalog(repository, creator.workspaceId, input);
        return await resolveRoundBriefCatalog(repository, creator.workspaceId, input);
      } catch (error) {
        if (error instanceof RoundBriefCatalogStaleError)
          throw new PlatformError(error.unavailable ? "NOT_FOUND" : "CONFLICT", error.message);
        throw error;
      }
    },
  );
}
