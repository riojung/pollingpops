import { createHash, createHmac, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  AuthoringRequestIdSchema,
  CreateRoundBriefJobSchema,
  ideaBoardBriefProposalRevision,
  isSourceIdeaBoardBriefCatalogSafe,
  isSourceIdeaBoardBriefTurn,
  aiCreationIntentAccept,
  isSourcePresentationBriefCatalogSafe,
  isSourcePresentationBriefTurn,
  isSourceSurveyBriefCatalogSafe,
  isSourceSurveyBriefTurn,
  presentationBriefProposalRevision,
  roundQuestionProposalReviewAccept,
  sourceIdeaBoardBriefProposalReviewAccept,
  sourcePresentationBriefProposalReviewAccept,
  sourceSurveyBriefProposalReviewAccept,
  surveyBriefProposalRevision,
  type RoundBrief,
  roundBriefProviderHeader,
  type RoundBriefGenerationRequest,
  type RoundBriefJob,
} from "@openround/contracts";
import {
  AuthoringJobAdmissionDisabledError,
  AuthoringJobRequestConflictError,
  AuthoringJobUnavailableError,
  RoundBriefRewriteParentUnavailableError,
  createRoundBriefJobRepository,
  readRoundBriefDispatchState,
  roundQuestionProposalRevision,
  type CreatorContext,
  type RoundBriefJobState,
} from "@openround/db";
import { z } from "zod";
import type { AuthService } from "./auth.js";
import { workspaceEntitlements } from "./entitlements.js";
import { workspaceProductFeatures } from "./feature-policy.js";
import {
  canEditRoundBrief,
  readRoundBriefReadyResult,
  roundBriefTurnGenerationDecision,
  roundBriefWorkspaceEligible,
  sendRoundBriefResultPaused,
  type RoundBriefResultServices,
} from "./round-brief-access.js";
import {
  privateTemplateUsesStyle,
  resolveRoundBriefCatalog,
  RoundBriefCatalogStaleError,
} from "./round-brief-catalog.js";
import { roundBriefContextViolation, roundBriefProviderInput } from "./round-brief-generation.js";
import {
  managedRoundBriefBudgetDisabled,
  readRoundBriefProvider,
  roundBriefConfirmation,
} from "./managed-round-brief-provider.js";
import { readRoundQuestionRewriteParent } from "./round-question-rewrite.js";
import { safeHashEqual } from "./security.js";

const path = "/v1/authoring/round-brief/generation";
const historyLifetimeMs = 30 * 60 * 1_000;
const expectedIdentity = z.object({
  expectedActorId: AuthoringRequestIdSchema,
  expectedWorkspaceId: AuthoringRequestIdSchema,
});
const optionalExpectedIdentity = expectedIdentity.partial();
const jobParams = z.object({ id: AuthoringRequestIdSchema });

function matchesIdentity(
  creator: CreatorContext,
  { expectedActorId, expectedWorkspaceId }: z.infer<typeof optionalExpectedIdentity>,
) {
  return (
    (expectedActorId === undefined || expectedActorId === creator.userId) &&
    (expectedWorkspaceId === undefined || expectedWorkspaceId === creator.workspaceId)
  );
}

function generationError(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message, requestId: reply.request.id } });
}

function invalidRequest(reply: FastifyReply, status = 400) {
  return generationError(reply, status, "VALIDATION_ERROR", "The Round brief request is invalid");
}

function unavailable(reply: FastifyReply) {
  return generationError(
    reply,
    404,
    "ROUND_BRIEF_GENERATION_UNAVAILABLE",
    "Round brief generation is unavailable",
  );
}

function providerChanged(reply: FastifyReply) {
  return generationError(
    reply,
    409,
    "ROUND_BRIEF_PROVIDER_CHANGED",
    "Review the current AI provider before approving this turn",
  );
}

function identityChanged(reply: FastifyReply) {
  return generationError(
    reply,
    409,
    "CONFLICT",
    "The signed-in account or active workspace changed",
  );
}

function historyStale(reply: FastifyReply) {
  return generationError(
    reply,
    422,
    "ROUND_BRIEF_HISTORY_STALE",
    "The previous Round brief is no longer available for revision",
  );
}

function catalogStale(reply: FastifyReply) {
  return generationError(
    reply,
    422,
    "ROUND_BRIEF_CATALOG_STALE",
    "A selected catalog input changed or is unavailable. Review inputs again.",
  );
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function turnDigest({
  prompt,
  excerpts,
  catalog,
  questionBrief,
  presentationBrief,
  presentationInteractions,
  presentationLength,
  presentationChartSourceIds,
  presentationDiagramSourceIds,
  surveyBrief,
  boardBrief,
  briefOnly,
}: Pick<
  RoundBriefGenerationRequest,
  | "prompt"
  | "excerpts"
  | "catalog"
  | "questionBrief"
  | "presentationBrief"
  | "presentationInteractions"
  | "presentationLength"
  | "presentationChartSourceIds"
  | "presentationDiagramSourceIds"
  | "surveyBrief"
  | "boardBrief"
  | "briefOnly"
>) {
  if (briefOnly)
    return digest([
      "reviewed-artifact-brief-proposal:v1",
      { boardBrief, surveyBrief, presentationBrief, presentationInteractions },
      ...(presentationLength ? [{ presentationLength }] : []),
    ]);
  if (boardBrief)
    return digest(["source-idea-board-brief-proposal:v1", boardBrief, excerpts, catalog]);
  if (surveyBrief)
    return digest(["source-survey-brief-proposal:v1", surveyBrief, excerpts, catalog]);
  if (presentationBrief) {
    const version = presentationInteractions ? "v2" : "v1";
    const approval = catalog
      ? [
          `source-presentation-brief-proposal-catalog:${version}`,
          presentationBrief,
          excerpts,
          catalog,
        ]
      : [`source-presentation-brief-proposal:${version}`, presentationBrief, excerpts];
    return digest([
      ...approval,
      ...(presentationLength ? [{ presentationLength }] : []),
      ...(presentationChartSourceIds ? [{ presentationChartSourceIds }] : []),
      ...(presentationDiagramSourceIds ? [{ presentationDiagramSourceIds }] : []),
    ]);
  }
  if (questionBrief)
    return digest(["round-question-proposal:v1", questionBrief, excerpts, catalog]);
  return digest(catalog ? [prompt, excerpts, catalog] : [prompt, excerpts]);
}

function historyMac(
  key: Buffer,
  expiresAt: number,
  { actorId, workspaceId }: { actorId: string; workspaceId: string },
  approvedTurnDigest: string,
  brief: RoundBrief,
) {
  return createHmac("sha256", key)
    .update(
      JSON.stringify([
        "round-brief-history:v2",
        expiresAt,
        actorId,
        workspaceId,
        approvedTurnDigest,
        brief,
      ]),
    )
    .digest("hex");
}

export function registerRoundBriefGenerationRoutes(
  app: FastifyInstance,
  services: RoundBriefResultServices & { auth: AuthService },
) {
  const { config, repository, auth } = services;
  const historyKey = randomBytes(32);
  const jobs = createRoundBriefJobRepository(repository);
  const limitSubmissions = app.rateLimit({ max: 10, timeWindow: "5 minutes" });
  const noStore = async (_request: unknown, reply: FastifyReply) => {
    reply.header("cache-control", "private, no-store");
  };

  async function monthlyLimit({ workspaceId, plan }: CreatorContext) {
    const entitlements = await workspaceEntitlements(repository, config, workspaceId, plan);
    return entitlements.authoringJobsPerMonth;
  }

  async function sendJob(
    job: RoundBriefJobState | null,
    request: FastifyRequest,
    reply: FastifyReply,
    responseStatus = 200,
  ) {
    if (!job) return unavailable(reply);
    if (job.status === "ready") {
      const session = await auth.sessionFromRequest(request);
      const access = await readRoundBriefReadyResult(services, jobs, job, session);
      if (access.state === "paused") return sendRoundBriefResultPaused(reply);
      if (access.state === "catalog_stale") return catalogStale(reply);
      if (access.state !== "readable") return unavailable(reply);
      job = access.job;
    }

    const { id, status, expiresAt } = job;
    const view: RoundBriefJob = { id, status, expiresAt: expiresAt.toISOString() };
    if ("errorCode" in job && job.errorCode) view.errorCode = job.errorCode;
    if (job.status === "ready") {
      const { output } = job;
      if (!output) return unavailable(reply);
      if (output.boardProposal) {
        if (request.headers.accept === sourceIdeaBoardBriefProposalReviewAccept) {
          reply.type(sourceIdeaBoardBriefProposalReviewAccept);
          view.result = {
            ...output,
            boardProposalRevision: ideaBoardBriefProposalRevision(output.boardProposal),
          };
        } else {
          const { brief, summary } = output;
          view.result = { brief, summary };
        }
      } else if (output.surveyProposal) {
        if (request.headers.accept === sourceSurveyBriefProposalReviewAccept) {
          reply.type(sourceSurveyBriefProposalReviewAccept);
          view.result = {
            ...output,
            surveyProposalRevision: surveyBriefProposalRevision(output.surveyProposal),
          };
        } else {
          const { brief, summary } = output;
          view.result = { brief, summary };
        }
      } else if (output.presentationProposal) {
        if (request.headers.accept === sourcePresentationBriefProposalReviewAccept) {
          reply.type(sourcePresentationBriefProposalReviewAccept);
          view.result = {
            ...output,
            presentationProposalRevision: presentationBriefProposalRevision(
              output.presentationProposal,
            ),
          };
        } else {
          const { brief, summary } = output;
          view.result = { brief, summary };
        }
      } else if (
        output.proposal &&
        job.proposalReview &&
        request.headers.accept === roundQuestionProposalReviewAccept
      ) {
        reply.type(roundQuestionProposalReviewAccept);
        view.result = {
          ...output,
          proposalRevision: roundQuestionProposalRevision(output.proposal),
        };
      } else if (!output.proposal && !output.questionRewrite) {
        const expiry = job.updatedAt.getTime() + historyLifetimeMs;
        const { creationIntent, ...briefResult } = output;
        const includeIntent = request.headers.accept === aiCreationIntentAccept;
        if (includeIntent) reply.type(aiCreationIntentAccept);
        view.result = {
          ...briefResult,
          ...(includeIntent && creationIntent ? { creationIntent } : {}),
          historyReceipt: `${expiry}.${historyMac(historyKey, expiry, job, job.turnDigest, output.brief)}`,
        };
      } else view.result = output;
    }
    return reply.code(responseStatus).send(view);
  }

  app.get(path, { onRequest: noStore }, async (request, reply) => {
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    const identity = optionalExpectedIdentity.safeParse(request.query);
    if (!identity.success) return invalidRequest(reply);
    if (!matchesIdentity(creator, identity.data)) return identityChanged(reply);
    const purpose =
      request.headers.accept === sourceIdeaBoardBriefProposalReviewAccept
        ? "board"
        : request.headers.accept === sourceSurveyBriefProposalReviewAccept
          ? "survey"
          : request.headers.accept === sourcePresentationBriefProposalReviewAccept
            ? "presentation"
            : "round";
    const provider = await readRoundBriefProvider(repository, config, purpose);
    return {
      enabled:
        Boolean(provider && !managedRoundBriefBudgetDisabled(provider)) &&
        canEditRoundBrief(creator) &&
        (await monthlyLimit(creator)) !== 0 &&
        (await roundBriefWorkspaceEligible(repository, config, creator, purpose)) &&
        (await roundBriefTurnGenerationDecision(services, creator.workspaceId, purpose)) ===
          "allowed",
      ...(provider?.publicProvider ? { provider: provider.publicProvider } : {}),
      ...(provider?.managed ? { cloudProvider: provider.managed.consent } : {}),
    };
  });

  app.post(
    path,
    {
      // Both prompts, the prior brief and the excerpt selection can require JSON escaping.
      bodyLimit: 96 * 1024,
      config: { rateLimit: false },
      onRequest: [noStore, limitSubmissions],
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
      if (!matchesIdentity(creator, expected.data)) return identityChanged(reply);
      if (!canEditRoundBrief(creator)) return unavailable(reply);
      const input = CreateRoundBriefJobSchema.safeParse(request.body);
      if (!input.success) return invalidRequest(reply);

      const { requestId, history, ...turn } = input.data;
      const rewrite = turn.questionRewrite;
      const sourcePresentation = Boolean(turn.presentationBrief);
      const sourceSurvey = Boolean(turn.surveyBrief);
      const sourceBoard = Boolean(turn.boardBrief);
      const purpose = sourceBoard
        ? "board"
        : sourceSurvey
          ? "survey"
          : sourcePresentation
            ? "presentation"
            : "round";
      if (
        (turn.presentationInteractions && !sourcePresentation) ||
        ((turn.presentationLength ||
          turn.presentationChartSourceIds ||
          turn.presentationDiagramSourceIds) &&
          (!sourcePresentation ||
            request.headers.accept !== sourcePresentationBriefProposalReviewAccept)) ||
        (turn.briefOnly &&
          sourcePresentation &&
          request.headers.accept !== sourcePresentationBriefProposalReviewAccept) ||
        (sourcePresentation && !isSourcePresentationBriefTurn(input.data)) ||
        sourceSurvey !== (request.headers.accept === sourceSurveyBriefProposalReviewAccept) ||
        (sourceSurvey && !isSourceSurveyBriefTurn(input.data)) ||
        sourceBoard !== (request.headers.accept === sourceIdeaBoardBriefProposalReviewAccept) ||
        (sourceBoard && !isSourceIdeaBoardBriefTurn(input.data)) ||
        (rewrite && !turn.questionBrief) ||
        (turn.questionBrief &&
          (history ||
            turn.language !== turn.questionBrief.language ||
            (!rewrite && turn.prompt !== turn.questionBrief.objective)))
      )
        return invalidRequest(reply);
      const identity = { id: requestId, actorId: creator.userId, workspaceId: creator.workspaceId };
      const requestHash = digest(input.data);
      try {
        const existing = await jobs.recover({ ...identity, requestHash }, new Date());
        if (existing) return await sendJob(existing, request, reply, 202);

        const provider = await readRoundBriefProvider(repository, config, purpose);
        const confirmation = request.headers[roundBriefProviderHeader];
        if (confirmation !== roundBriefConfirmation(provider)) return providerChanged(reply);
        if (!provider || managedRoundBriefBudgetDisabled(provider)) return unavailable(reply);

        let historyExpiresAt = null;
        if (history) {
          const [expiry, mac] = history.receipt.split(".");
          const ms = Number(expiry);
          if (
            !mac ||
            ms <= Date.now() ||
            !safeHashEqual(
              mac,
              historyMac(
                historyKey,
                ms,
                identity,
                turnDigest({ ...turn, prompt: history.prompt }),
                history.brief,
              ),
            )
          )
            return historyStale(reply);
          historyExpiresAt = new Date(ms);
        }

        const allowed = await monthlyLimit(creator);
        if (allowed === 0) return unavailable(reply);
        const current = await auth.creatorFromRequest(request);
        if (!current || !matchesIdentity(current, expected.data) || current.plan !== creator.plan)
          return identityChanged(reply);
        if (
          !canEditRoundBrief(current) ||
          !(await roundBriefWorkspaceEligible(repository, config, current, purpose))
        )
          return unavailable(reply);
        const decision = await roundBriefTurnGenerationDecision(
          services,
          identity.workspaceId,
          purpose,
        );
        const session = await auth.sessionFromRequest(request);
        if (!session || session.workspaceId !== current.workspaceId) return identityChanged(reply);
        const dispatch = await readRoundBriefDispatchState(repository, {
          ...identity,
          sessionId: session.sessionId,
          now: new Date(),
          presentation: sourcePresentation,
        });
        if (dispatch === "identity_changed") return identityChanged(reply);
        const currentProvider = await readRoundBriefProvider(repository, config, purpose);
        if (confirmation !== roundBriefConfirmation(currentProvider)) return providerChanged(reply);
        if (
          dispatch !== "allowed" ||
          decision !== "allowed" ||
          !currentProvider ||
          managedRoundBriefBudgetDisabled(currentProvider)
        )
          return unavailable(reply);
        const approvedTurnDigest = turnDigest(turn);
        const rewriteParent = rewrite
          ? await readRoundQuestionRewriteParent(
              jobs,
              { ...identity, sessionId: session.sessionId },
              rewrite,
              new Date(),
            )
          : undefined;
        if (rewrite) {
          // The parent recorded which sources the facilitator approved. Reapproval cannot
          // bypass a revoked source by dropping it while keeping its derived question.
          if (!rewriteParent || rewriteParent.turnDigest !== approvedTurnDigest)
            return historyStale(reply);
          historyExpiresAt = rewriteParent.expiresAt;
        }
        const catalog = await resolveRoundBriefCatalog(repository, identity, turn.catalog);
        if (
          privateTemplateUsesStyle(catalog?.privateTemplate?.ref) &&
          !(await workspaceProductFeatures(repository, config, identity.workspaceId, current.plan))
            .roundExperiences
        )
          return generationError(
            reply,
            403,
            "ROUND_TEMPLATE_STYLE_UNAVAILABLE",
            "Round Experiences are unavailable for this workspace",
          );
        if (sourcePresentation && catalog && !isSourcePresentationBriefCatalogSafe(catalog))
          return invalidRequest(reply);
        if (sourceSurvey && catalog && !isSourceSurveyBriefCatalogSafe(catalog))
          return invalidRequest(reply);
        if (sourceBoard && catalog && !isSourceIdeaBoardBriefCatalogSafe(catalog))
          return invalidRequest(reply);
        if (historyExpiresAt && historyExpiresAt.getTime() <= Date.now())
          return historyStale(reply);

        const payload = {
          ...turn,
          ...(history ? { history: { prompt: history.prompt, brief: history.brief } } : {}),
          ...(provider.deployment ? { providerFingerprint: provider.deployment.fingerprint } : {}),
        };
        const violation = roundBriefContextViolation(
          roundBriefProviderInput(payload, catalog, rewriteParent?.question),
          currentProvider.managed?.budget.profile.inputTokenLimit ??
            config.AUTHORING_AI_PRIMARY_USAGE_PROFILE?.inputTokenLimit,
        );
        if (violation === "history")
          return generationError(
            reply,
            422,
            "ROUND_BRIEF_HISTORY_TOO_LARGE",
            "The revision exceeds the model context with the previous turn included",
          );
        if (violation === "input")
          return generationError(
            reply,
            422,
            "ROUND_BRIEF_INPUT_TOO_LARGE",
            "Shorten the prompt or select fewer inputs to fit the model context",
          );
        if (request.raw.aborted || reply.raw.destroyed) return unavailable(reply);

        const createdAt = new Date();
        if (historyExpiresAt && historyExpiresAt <= createdAt) return historyStale(reply);
        const monthStart = new Date(
          Date.UTC(createdAt.getUTCFullYear(), createdAt.getUTCMonth(), 1),
        );
        const admitted = await jobs.admit(
          {
            ...identity,
            sessionId: session.sessionId,
            requestHash,
            turnDigest: approvedTurnDigest,
            historyExpiresAt,
            payload,
            createdAt,
          },
          monthStart,
          allowed,
        );
        if (!admitted)
          return generationError(
            reply,
            429,
            "ROUND_BRIEF_GENERATION_LIMIT",
            "This workspace has reached its authoring job limit for this month",
          );
        return await sendJob(admitted.job, request, reply, 202);
      } catch (error) {
        if (error instanceof RoundBriefRewriteParentUnavailableError) return historyStale(reply);
        if (error instanceof RoundBriefCatalogStaleError) return catalogStale(reply);
        if (error instanceof AuthoringJobRequestConflictError)
          return generationError(
            reply,
            409,
            "ROUND_BRIEF_REQUEST_CONFLICT",
            "This Round brief request key was already used with different input",
          );
        if (
          error instanceof AuthoringJobAdmissionDisabledError ||
          error instanceof AuthoringJobUnavailableError
        )
          return unavailable(reply);
        return generationError(
          reply,
          503,
          "ROUND_BRIEF_GENERATION_UNAVAILABLE",
          "Round brief generation is temporarily unavailable",
        );
      }
    },
  );

  async function jobStatus(request: FastifyRequest, reply: FastifyReply, cancel: boolean) {
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    const expected = expectedIdentity.safeParse(request.query);
    const params = jobParams.safeParse(request.params);
    if (!expected.success || !params.success) return invalidRequest(reply);
    if (!matchesIdentity(creator, expected.data)) return identityChanged(reply);
    if (!canEditRoundBrief(creator)) return unavailable(reply);
    const identity = { ...params.data, actorId: creator.userId, workspaceId: creator.workspaceId };
    try {
      const job = await (cancel
        ? jobs.cancel(identity, new Date())
        : jobs.get(identity, new Date()));
      return await sendJob(job, request, reply);
    } catch (error) {
      if (error instanceof AuthoringJobUnavailableError) return unavailable(reply);
      return generationError(
        reply,
        503,
        "ROUND_BRIEF_GENERATION_UNAVAILABLE",
        "Round brief generation is temporarily unavailable",
      );
    }
  }

  app.get(`${path}/:id`, { onRequest: noStore }, (request, reply) =>
    jobStatus(request, reply, false),
  );
  app.post(`${path}/:id/cancel`, { onRequest: noStore }, (request, reply) =>
    jobStatus(request, reply, true),
  );
}
