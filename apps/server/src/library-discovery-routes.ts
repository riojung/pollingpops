import type { FastifyInstance } from "fastify";
import { LibraryItemsQuerySchema, LibraryPublishedSlideSchema } from "@openround/contracts";
import {
  LibraryDiscoveryAuthorizationError,
  LibraryDiscoveryCursorError,
  type LibraryDiscoveryRepository,
} from "@openround/db";
import { z } from "zod";
import type { AuthService } from "./auth.js";
import { professionalFeatureUnavailable } from "./workspace-rollout.js";

const canonicalPublishedId = z
  .string()
  .uuid()
  .transform((id) => id.toLowerCase());
const PublishedSlideParams = z.object({
  presentationId: canonicalPublishedId,
  versionId: canonicalPublishedId,
  slideId: LibraryPublishedSlideSchema.shape.slideId,
});

export async function registerLibraryDiscoveryRoutes(
  app: FastifyInstance,
  dependencies: {
    discovery: LibraryDiscoveryRepository;
    auth: Pick<AuthService, "requireCreator">;
    workspaceEnabled: (workspaceId: string) => boolean | Promise<boolean>;
  },
) {
  app.get("/v1/library/items", async (request, reply) => {
    reply.header("cache-control", "private, no-store").header("pragma", "no-cache");
    const creator = await dependencies.auth.requireCreator(request, reply);
    if (!creator) return;
    if (!(await dependencies.workspaceEnabled(creator.workspaceId)))
      return professionalFeatureUnavailable(reply, request.id, "Library metadata not found");
    const parsed = LibraryItemsQuerySchema.safeParse(request.query);
    if (!parsed.success)
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid Library filters",
          requestId: request.id,
        },
      });
    try {
      return await dependencies.discovery.list({
        workspaceId: creator.workspaceId,
        userId: creator.userId,
        // Creation rollout flags do not revoke access to retained content.
        allowedKinds: ["round", "presentation", "survey"],
        query: parsed.data,
      });
    } catch (error) {
      if (error instanceof LibraryDiscoveryCursorError)
        return reply.code(400).send({
          error: { code: "VALIDATION_ERROR", message: error.message, requestId: request.id },
        });
      if (error instanceof LibraryDiscoveryAuthorizationError)
        return reply
          .code(403)
          .send({ error: { code: "UNAUTHORIZED", message: error.message, requestId: request.id } });
      throw error;
    }
  });

  app.get(
    "/v1/library/presentations/:presentationId/versions/:versionId/slides/:slideId",
    async (request, reply) => {
      reply
        .header("cache-control", "private, no-store")
        .header("pragma", "no-cache")
        .header("x-robots-tag", "noindex, nofollow, noarchive")
        .header("referrer-policy", "no-referrer");
      const creator = await dependencies.auth.requireCreator(request, reply);
      if (!creator) return;
      const unavailable = () =>
        professionalFeatureUnavailable(reply, request.id, "Published slide not found");
      if (!(await dependencies.workspaceEnabled(creator.workspaceId))) return unavailable();
      const params = PublishedSlideParams.safeParse(request.params);
      if (!params.success) return unavailable();
      try {
        const slide = await dependencies.discovery.readPublishedSlide({
          workspaceId: creator.workspaceId,
          userId: creator.userId,
          ...params.data,
        });
        if (!slide) return unavailable();
        const projection = LibraryPublishedSlideSchema.safeParse(slide);
        if (!projection.success) throw new Error("Invalid published slide projection");
        if (
          projection.data.presentationId !== params.data.presentationId ||
          projection.data.versionId !== params.data.versionId ||
          projection.data.slideId !== params.data.slideId
        ) {
          return unavailable();
        }
        return projection.data;
      } catch (error) {
        if (error instanceof LibraryDiscoveryAuthorizationError) return unavailable();
        throw error;
      }
    },
  );
}
