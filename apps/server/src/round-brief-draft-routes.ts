import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  AuthoringRequestIdSchema,
  CreateRoundBriefDraftSchema,
  type CreateRoundBriefDraftResponse,
} from "@openround/contracts";
import { RoundImportError, type Repository } from "@openround/db";
import { z } from "zod";
import type { AuthService } from "./auth.js";
import { blankRoundDraft } from "./blank-round-draft.js";
import type { AppConfig } from "./config.js";
import { canEditRoundBrief, roundBriefWorkspaceEligible } from "./round-brief-access.js";

const expectedIdentity = z.strictObject({
  expectedActorId: AuthoringRequestIdSchema,
  expectedWorkspaceId: AuthoringRequestIdSchema,
});

function draftError(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message, requestId: reply.request.id } });
}

function invalidRequest(reply: FastifyReply, status = 400) {
  return draftError(reply, status, "VALIDATION_ERROR", "The Round draft request is invalid");
}

function unauthorized(reply: FastifyReply) {
  return draftError(reply, 403, "UNAUTHORIZED", "Your workspace role does not allow this action");
}

function unavailable(reply: FastifyReply) {
  return draftError(
    reply,
    404,
    "ROUND_BRIEF_DRAFT_UNAVAILABLE",
    "Round brief draft creation is unavailable for this workspace",
  );
}

export function registerRoundBriefDraftRoutes(
  app: FastifyInstance,
  { repository, config, auth }: { repository: Repository; config: AppConfig; auth: AuthService },
) {
  app.post(
    "/v1/authoring/round-brief/drafts",
    {
      bodyLimit: 4 * 1024,
      onRequest: async (_request, reply) => {
        reply.header("cache-control", "private, no-store");
      },
      errorHandler: (error, _request, reply) => {
        if (error.statusCode === 400 || error.statusCode === 413 || error.statusCode === 415)
          return invalidRequest(reply, error.statusCode === 413 ? 413 : 400);
        throw error;
      },
    },
    async (request, reply) => {
      const creator = await auth.requireCreator(request, reply);
      if (!creator) return;
      const expected = expectedIdentity.safeParse(request.query);
      if (!expected.success) return invalidRequest(reply);
      if (
        expected.data.expectedActorId !== creator.userId ||
        expected.data.expectedWorkspaceId !== creator.workspaceId
      )
        return draftError(
          reply,
          409,
          "ROUND_BRIEF_IDENTITY_CHANGED",
          "The signed-in account or active workspace changed",
        );
      if (!canEditRoundBrief(creator)) return unauthorized(reply);
      const input = CreateRoundBriefDraftSchema.safeParse(request.body);
      if (!input.success) return invalidRequest(reply);

      const { requestId, title, description } = input.data;
      // The existing Round import receipt commits with the draft. A separate hash protocol
      // prevents a confirmation from replaying a structured import that used the same key.
      const identity = {
        workspaceId: creator.workspaceId,
        actorId: creator.userId,
        idempotencyKey: requestId,
        requestHash: createHash("sha256")
          .update(JSON.stringify(["round-brief-draft-v1", title, description]))
          .digest("hex"),
      };
      try {
        // Recover a committed draft even after the beta creation gate closes.
        const activeScope = { requireActiveOrganization: true };
        const recovered = await repository.getImportedQuiz(identity, activeScope);
        if (recovered)
          return { quiz: { id: recovered.id } } satisfies CreateRoundBriefDraftResponse;
        if (!(await roundBriefWorkspaceEligible(repository, config, creator)))
          return unavailable(reply);

        const draft = blankRoundDraft(creator, { title, description });
        const { quiz, status } = await repository.createImportedQuiz(draft, identity, {
          ...activeScope,
          audit: {
            workspaceId: creator.workspaceId,
            actorId: creator.userId,
            action: "quiz.create",
            targetType: "quiz",
            targetId: draft.id,
            requestId: request.id,
            metadata: { source: "round_brief" },
          },
        });
        const response: CreateRoundBriefDraftResponse = { quiz: { id: quiz.id } };
        return reply.code(status === "created" ? 201 : 200).send(response);
      } catch (error) {
        if (!(error instanceof RoundImportError)) throw error;
        if (error.code === "UNAUTHORIZED") return unauthorized(reply);
        if (error.code === "ROUND_CREATION_UNAVAILABLE") return unavailable(reply);
        if (error.code === "IDEMPOTENCY_CONFLICT")
          return draftError(
            reply,
            409,
            "IDEMPOTENCY_CONFLICT",
            "This Round draft request ID was already used for a different confirmation",
          );
        return draftError(
          reply,
          410,
          "ROUND_BRIEF_DRAFT_TARGET_UNAVAILABLE",
          "The Round draft was archived or deleted",
        );
      }
    },
  );
}
