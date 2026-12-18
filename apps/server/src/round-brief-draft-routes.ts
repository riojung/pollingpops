import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest, RouteShorthandOptions } from "fastify";
import {
  ApplyRoundQuestionProposalSchema,
  AuthoringRequestIdSchema,
  CreateRoundBriefDraftSchema,
  reviseRoundQuestionProposal,
  selectRoundQuestionProposalDraft,
  type ApplyRoundQuestionProposalResponse,
  type CreateRoundBriefDraftResponse,
} from "@openround/contracts";
import {
  createRoundBriefJobRepository,
  roundQuestionProposalRevision,
  RoundImportError,
} from "@openround/db";
import { z } from "zod";
import type { AuthService } from "./auth.js";
import { blankRoundDraft } from "./blank-round-draft.js";
import { workspaceProductFeatures } from "./feature-policy.js";
import {
  canEditRoundBrief,
  readRoundBriefReadyResult,
  roundBriefWorkspaceEligible,
  sendRoundBriefResultPaused,
  type RoundBriefResultServices,
} from "./round-brief-access.js";
import {
  privateTemplateUsesStyle,
  resolveRoundBriefCatalog,
  RoundBriefCatalogStaleError,
} from "./round-brief-catalog.js";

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

function proposalUnavailable(reply: FastifyReply) {
  return draftError(
    reply,
    404,
    "ROUND_BRIEF_PROPOSAL_UNAVAILABLE",
    "This Round question proposal is no longer available to apply",
  );
}

function resultAccessDenied(reply: FastifyReply) {
  return draftError(
    reply,
    403,
    "ROUND_BRIEF_RESULT_UNAVAILABLE",
    "Round question proposals are unavailable under the current authoring settings",
  );
}

function proposalStale(reply: FastifyReply) {
  return draftError(
    reply,
    409,
    "ROUND_BRIEF_PROPOSAL_STALE",
    "Review a new Round question proposal. The proposal or its source changed.",
  );
}

async function requireDraftCreator(
  auth: AuthService,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const creator = await auth.requireCreator(request, reply);
  if (!creator) return null;
  const expected = expectedIdentity.safeParse(request.query);
  if (!expected.success) {
    await invalidRequest(reply);
    return null;
  }
  if (
    expected.data.expectedActorId !== creator.userId ||
    expected.data.expectedWorkspaceId !== creator.workspaceId
  ) {
    await draftError(
      reply,
      409,
      "ROUND_BRIEF_IDENTITY_CHANGED",
      "The signed-in account or active workspace changed",
    );
    return null;
  }
  if (!canEditRoundBrief(creator)) {
    await unauthorized(reply);
    return null;
  }
  return creator;
}

function importError(reply: FastifyReply, error: unknown) {
  if (!(error instanceof RoundImportError)) throw error;
  switch (error.code) {
    case "UNAUTHORIZED":
      return unauthorized(reply);
    case "ROUND_CREATION_UNAVAILABLE":
      return unavailable(reply);
    case "ROUND_PROPOSAL_UNAVAILABLE":
      return proposalUnavailable(reply);
    case "ROUND_PROPOSAL_PAUSED":
      return sendRoundBriefResultPaused(reply);
    case "ROUND_PROPOSAL_ACCESS_DENIED":
      return resultAccessDenied(reply);
    case "ROUND_EXPERIENCE_UNAVAILABLE":
      return draftError(reply, 403, error.code, error.message);
    case "ROUND_QUESTION_IMAGE_UNAVAILABLE":
      return draftError(reply, 409, error.code, error.message);
    case "IDEMPOTENCY_CONFLICT":
      return draftError(
        reply,
        409,
        "IDEMPOTENCY_CONFLICT",
        "This Round draft request ID was already used for a different confirmation",
      );
    case "IMPORT_TARGET_UNAVAILABLE":
      return draftError(
        reply,
        410,
        "ROUND_BRIEF_DRAFT_TARGET_UNAVAILABLE",
        "The Round draft was archived or deleted",
      );
  }
}

const draftOptions: RouteShorthandOptions = {
  bodyLimit: 4 * 1024,
  onRequest: async (_request, reply) => {
    reply.header("cache-control", "private, no-store");
  },
  errorHandler: (error, _request, reply) => {
    if (error.statusCode === 400 || error.statusCode === 413 || error.statusCode === 415)
      return invalidRequest(reply, error.statusCode === 413 ? 413 : 400);
    throw error;
  },
};
const activeScope = { requireActiveOrganization: true };
const proposalParams = z.strictObject({ id: AuthoringRequestIdSchema });

export function registerRoundBriefDraftRoutes(
  app: FastifyInstance,
  services: RoundBriefResultServices & { auth: AuthService },
) {
  const { repository, config, auth } = services;
  const jobs = createRoundBriefJobRepository(repository);
  app.post("/v1/authoring/round-brief/drafts", draftOptions, async (request, reply) => {
    const creator = await requireDraftCreator(auth, request, reply);
    if (!creator) return;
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
      const recovered = await repository.getImportedQuiz(identity, activeScope);
      if (recovered) return { quiz: { id: recovered.id } } satisfies CreateRoundBriefDraftResponse;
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
      return importError(reply, error);
    }
  });

  app.post(
    "/v1/authoring/round-brief/generation/:id/apply",
    // Allow four edited questions with alt text, including JSON escapes in multiline text.
    { ...draftOptions, bodyLimit: 48 * 1024 },
    async (request, reply) => {
      const creator = await requireDraftCreator(auth, request, reply);
      if (!creator) return;
      const params = proposalParams.safeParse(request.params);
      const input = ApplyRoundQuestionProposalSchema.safeParse(request.body);
      if (!params.success || !input.success) return invalidRequest(reply);

      const { id: jobId } = params.data;
      const {
        requestId,
        proposalRevision,
        questionIds,
        questionRevisions = [],
        experiencePresetId,
        questionImages = [],
      } = input.data;
      const revisions = [...questionRevisions].sort((left, right) =>
        left.questionId.localeCompare(right.questionId),
      );
      const images = [...questionImages].sort((left, right) =>
        left.questionId.localeCompare(right.questionId),
      );
      const { workspaceId, userId: actorId } = creator;
      const identity = {
        workspaceId,
        actorId,
        idempotencyKey: requestId,
        requestHash: createHash("sha256")
          .update(
            JSON.stringify([
              revisions.length ? "round-question-apply-v2" : "round-question-apply-v1",
              jobId,
              proposalRevision,
              [...questionIds].sort(),
              // Preserve receipt digests when the corresponding optional inputs are omitted.
              ...(revisions.length ? [revisions] : []),
              ...(experiencePresetId ? [{ experiencePresetId }] : []),
              ...(images.length ? [{ questionImages: images }] : []),
            ]),
          )
          .digest("hex"),
      };
      const response = (artifactId: string): ApplyRoundQuestionProposalResponse => ({
        quiz: { id: artifactId },
        receipt: {
          schemaVersion: 1,
          mutationId: requestId,
          jobId,
          destination: "round",
          artifactId,
        },
      });

      async function recoverResponse() {
        const quiz = await repository.getImportedQuiz(identity, activeScope);
        return quiz ? response(quiz.id) : null;
      }

      async function recoverBeforeRejecting(reject: () => FastifyReply) {
        // Another exact Apply can commit after the first lookup and before this preflight fails.
        try {
          return (await recoverResponse()) ?? reject();
        } catch (error) {
          return importError(reply, error);
        }
      }

      try {
        // Receipt recovery still works after the private proposal and its input metadata expire.
        const recovered = await recoverResponse();
        if (recovered) return recovered;
        const ready = await jobs.get({ id: jobId, workspaceId, actorId }, new Date());
        if (ready?.status !== "ready")
          return recoverBeforeRejecting(() => proposalUnavailable(reply));
        const session = await auth.sessionFromRequest(request);
        const access = await readRoundBriefReadyResult(services, jobs, ready, session);
        if (access.state === "paused")
          return recoverBeforeRejecting(() => sendRoundBriefResultPaused(reply));
        if (access.state === "catalog_stale")
          return recoverBeforeRejecting(() => proposalStale(reply));
        if (access.state === "denied")
          return recoverBeforeRejecting(() => resultAccessDenied(reply));
        const job = access.state === "readable" ? access.job : null;
        if (job?.status !== "ready" || !job.output?.proposal || !job.proposalReview)
          return recoverBeforeRejecting(() => proposalUnavailable(reply));
        const { proposal } = job.output;
        if (roundQuestionProposalRevision(proposal) !== proposalRevision)
          return proposalStale(reply);
        const revised = reviseRoundQuestionProposal(proposal, revisions);
        const content =
          revised &&
          selectRoundQuestionProposalDraft(revised, questionIds, experiencePresetId, images);
        if (!content) return invalidRequest(reply);
        const privateTemplate = job.proposalReview.catalog?.privateTemplate;
        if (!privateTemplate)
          await resolveRoundBriefCatalog(repository, identity, job.proposalReview.catalog);
        if (
          (experiencePresetId || privateTemplateUsesStyle(privateTemplate)) &&
          !(await workspaceProductFeatures(repository, config, workspaceId)).roundExperiences
        ) {
          const recovered = await repository.getOrRejectRoundExperienceImport(identity);
          return response(recovered.id);
        }

        const draft = blankRoundDraft(creator, content);
        const { status, quiz } = await repository.createImportedQuiz(
          { ...draft, draft: content },
          identity,
          {
            ...activeScope,
            roundBriefProposal: {
              jobId,
              sessionId: job.sessionId,
              proposalRevision,
              featurePolicyRevision:
                privateTemplate && access.state === "readable"
                  ? access.featurePolicyRevision
                  : undefined,
            },
            audit: {
              workspaceId,
              actorId,
              action: "quiz.create",
              targetType: "quiz",
              targetId: draft.id,
              requestId: request.id,
              metadata: { source: "round_question_proposal" },
            },
          },
        );
        return reply.code(status === "created" ? 201 : 200).send(response(quiz.id));
      } catch (error) {
        if (error instanceof RoundBriefCatalogStaleError)
          return recoverBeforeRejecting(() => proposalStale(reply));
        return importError(reply, error);
      }
    },
  );
}
