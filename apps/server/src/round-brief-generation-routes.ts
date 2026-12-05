import { createHmac, randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  AuthoringRequestIdSchema,
  RoundBriefGenerationRequestSchema,
  type RoundBriefGenerationRequest,
  type RoundBriefHistory,
} from "@openround/contracts";
import type { CreatorContext, Repository } from "@openround/db";
import { z } from "zod";
import type { AuthService } from "./auth.js";
import type { AppConfig } from "./config.js";
import { workspaceEntitlements } from "./entitlements.js";
import { workspaceFeatureEnabled } from "./feature-policy.js";
import { localOllamaPreset } from "./local-ollama.js";
import {
  generateRoundBrief,
  roundBriefContextViolation,
  type AuthoringAiProviderConfig,
} from "./round-brief-generation.js";
import { safeHashEqual } from "./security.js";
import { workspaceOrganizationRestricted } from "./workspace-access.js";

const path = "/v1/authoring/round-brief/generation";
const loopbackEndpoint = "http://127.0.0.1:11434/v1/chat/completions";
const maxMonthlyTurns = 25;
const maxActiveWorkspaces = 2;
const historyLifetimeMs = 30 * 60 * 1_000;
const expectedIdentity = z.object({
  expectedActorId: AuthoringRequestIdSchema,
  expectedWorkspaceId: AuthoringRequestIdSchema,
});
const optionalExpectedIdentity = expectedIdentity.partial();
const invalidRequestMessage = "The Round brief request is invalid";
const environmentProxyFlag = /^--use[-_]env[-_]proxy(?:=|$)/u;
const environmentProxyOption = /(?:^|\s|")--use[-_]env[-_]proxy(?:=|\s|"|$)/u;

function localProvider(config: AppConfig): AuthoringAiProviderConfig | null {
  if (
    !config.ROUND_BRIEF_LOCAL_GENERATION ||
    config.OPENROUND_DEPLOYMENT_ENVIRONMENT !== "development" ||
    config.NODE_ENV === "production" ||
    config.AUTHORING_AI_MODE !== localOllamaPreset.AUTHORING_AI_MODE ||
    config.AUTHORING_AI_ENDPOINT !== loopbackEndpoint ||
    config.AUTHORING_AI_MODEL !== localOllamaPreset.AUTHORING_AI_MODEL ||
    config.AUTHORING_AI_PROVIDER_NAME !== localOllamaPreset.AUTHORING_AI_PROVIDER_NAME ||
    config.AUTHORING_AI_API_KEY ||
    Object.keys(config.AUTHORING_AI_CREDENTIALS).length ||
    config.AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL ||
    config.AUTHORING_AI_PROVIDER_PROFILE ||
    config.AUTHORING_AI_FALLBACK_PROVIDER_PROFILE ||
    config.AUTHORING_AI_MONTHLY_TOKEN_LIMIT !== undefined ||
    config.AUTHORING_AI_MONTHLY_USD_MICROS_LIMIT !== undefined ||
    config.AUTHORING_AI_PRIMARY_USAGE_PROFILE ||
    config.AUTHORING_AI_FALLBACK_USAGE_PROFILE ||
    process.env.NODE_USE_ENV_PROXY === "1" ||
    process.execArgv.some((argument) => environmentProxyFlag.test(argument)) ||
    environmentProxyOption.test(process.env.NODE_OPTIONS ?? "")
  )
    return null;
  return {
    endpoint: loopbackEndpoint,
    apiKey: undefined,
    modelName: localOllamaPreset.AUTHORING_AI_MODEL,
    providerName: localOllamaPreset.AUTHORING_AI_PROVIDER_NAME,
  };
}

function canEdit(creator: CreatorContext) {
  return creator.role === "owner" || creator.role === "editor";
}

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

function unavailable(reply: FastifyReply) {
  return generationError(
    reply,
    404,
    "ROUND_BRIEF_GENERATION_UNAVAILABLE",
    "Round brief generation is unavailable",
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

function historyMac(
  key: Buffer,
  expiresAt: number,
  { userId, workspaceId }: CreatorContext,
  { prompt, brief }: RoundBriefHistory,
  excerpts: RoundBriefGenerationRequest["excerpts"],
) {
  return createHmac("sha256", key)
    .update(
      JSON.stringify([
        "round-brief-history:v1",
        expiresAt,
        userId,
        workspaceId,
        prompt,
        brief,
        excerpts,
      ]),
    )
    .digest("hex");
}

export function registerRoundBriefGenerationRoutes(
  app: FastifyInstance,
  {
    config,
    repository,
    auth,
    canGenerateRound,
  }: {
    config: AppConfig;
    repository: Repository;
    auth: AuthService;
    canGenerateRound: (workspaceId: string) => Promise<boolean>;
  },
) {
  // This pilot keeps no admitted payloads or provider results beyond the HTTP request.
  // Receipts live for 30 minutes and become stale when this route is restarted.
  const historyKey = randomBytes(32);
  const activeWorkspaces = new Set<string>();
  const workspaceTurns = new Map<string, number>();
  let usageMonth = "";
  const limitSubmissions = app.rateLimit({ max: 10, timeWindow: "5 minutes" });
  const noStore = async (_request: unknown, reply: FastifyReply) => {
    reply.header("cache-control", "private, no-store");
  };

  async function workspaceEligible(creator: CreatorContext) {
    const { workspaceId, plan } = creator;
    const [restricted, builderEnabled] = await Promise.all([
      workspaceOrganizationRestricted(repository, workspaceId),
      workspaceFeatureEnabled(repository, config, workspaceId, "builderV2", plan),
    ]);
    return !restricted && builderEnabled;
  }

  async function monthlyLimit({ workspaceId, plan }: CreatorContext) {
    const entitlements = await workspaceEntitlements(repository, config, workspaceId, plan);
    return Math.min(
      maxMonthlyTurns,
      config.AUTHORING_AI_MONTHLY_ATTEMPT_LIMIT,
      entitlements.authoringJobsPerMonth ?? maxMonthlyTurns,
    );
  }

  app.get(path, { onRequest: noStore }, async (request, reply) => {
    const creator = await auth.requireCreator(request, reply);
    if (!creator) return;
    const identity = optionalExpectedIdentity.safeParse(request.query);
    if (!identity.success)
      return generationError(reply, 400, "VALIDATION_ERROR", invalidRequestMessage);
    if (!matchesIdentity(creator, identity.data)) return identityChanged(reply);
    return {
      enabled:
        Boolean(localProvider(config)) &&
        canEdit(creator) &&
        (await monthlyLimit(creator)) > 0 &&
        (await workspaceEligible(creator)) &&
        (await canGenerateRound(creator.workspaceId)),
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
          return generationError(
            reply,
            error.statusCode === 413 ? 413 : 400,
            "VALIDATION_ERROR",
            invalidRequestMessage,
          );
        throw error;
      },
    },
    async (request, reply) => {
      const creator = await auth.requireCreator(request, reply);
      if (!creator) return;
      const identity = expectedIdentity.safeParse(request.query);
      if (!identity.success)
        return generationError(reply, 400, "VALIDATION_ERROR", invalidRequestMessage);
      if (!matchesIdentity(creator, identity.data)) return identityChanged(reply);
      if (!localProvider(config) || !canEdit(creator)) return unavailable(reply);
      const input = RoundBriefGenerationRequestSchema.safeParse(request.body);
      if (!input.success)
        return generationError(reply, 400, "VALIDATION_ERROR", invalidRequestMessage);
      const { history, ...turn } = input.data;
      let historyExpiresAt: number | undefined;
      if (history) {
        const [expiry, digest] = history.receipt.split(".");
        historyExpiresAt = Number(expiry);
        if (
          !digest ||
          historyExpiresAt <= Date.now() ||
          !safeHashEqual(
            digest,
            historyMac(historyKey, historyExpiresAt, creator, history, turn.excerpts),
          )
        )
          return historyStale(reply);
      }
      const allowed = await monthlyLimit(creator);
      if (allowed === 0) return unavailable(reply);

      // Refresh the effective role and workspace eligibility after reading the entitlement.
      const current = await auth.creatorFromRequest(request);
      if (!current || !matchesIdentity(current, identity.data) || current.plan !== creator.plan)
        return identityChanged(reply);
      const { workspaceId } = current;
      if (!(
        canEdit(current) &&
        (await workspaceEligible(current)) &&
        (await canGenerateRound(workspaceId))
      ))
        return unavailable(reply);
      const dispatch = await auth.roundBriefDispatchState(request, current);
      if (dispatch === "identity_changed") return identityChanged(reply);
      if (dispatch !== "allowed") return unavailable(reply);
      if (historyExpiresAt !== undefined && historyExpiresAt <= Date.now())
        return historyStale(reply);
      const provider = localProvider(config);
      if (!provider || request.raw.aborted || reply.raw.destroyed) return unavailable(reply);
      const generationInput = {
        ...turn,
        history: history ? { prompt: history.prompt, brief: history.brief } : undefined,
      };
      const contextViolation = roundBriefContextViolation(generationInput);
      if (contextViolation === "history")
        return generationError(
          reply,
          422,
          "ROUND_BRIEF_HISTORY_TOO_LARGE",
          "The revision exceeds the local model context with the previous turn included",
        );
      if (contextViolation === "input")
        return generationError(
          reply,
          422,
          "ROUND_BRIEF_INPUT_TOO_LARGE",
          "Shorten the prompt or select fewer excerpts to fit the local model context",
        );
      if (activeWorkspaces.has(workspaceId) || activeWorkspaces.size >= maxActiveWorkspaces) {
        reply.header("retry-after", "5");
        return generationError(
          reply,
          429,
          "ROUND_BRIEF_GENERATION_BUSY",
          "Round brief generation is busy. Try again shortly",
        );
      }

      const month = new Date().toISOString().slice(0, 7);
      if (month !== usageMonth) {
        workspaceTurns.clear();
        usageMonth = month;
      }
      const used = workspaceTurns.get(workspaceId) ?? 0;
      if (used >= allowed)
        return generationError(
          reply,
          429,
          "ROUND_BRIEF_GENERATION_LIMIT",
          "This workspace has reached its local Round brief limit for this month",
        );
      workspaceTurns.set(workspaceId, used + 1);
      activeWorkspaces.add(workspaceId);
      try {
        const result = await generateRoundBrief(provider, generationInput);
        const expiry = Date.now() + historyLifetimeMs;
        const digest = historyMac(
          historyKey,
          expiry,
          current,
          { prompt: turn.prompt, brief: result.brief },
          turn.excerpts,
        );
        return { ...result, historyReceipt: `${expiry}.${digest}` };
      } catch {
        return generationError(
          reply,
          502,
          "ROUND_BRIEF_GENERATION_FAILED",
          "Round brief generation failed. Try again",
        );
      } finally {
        activeWorkspaces.delete(workspaceId);
      }
    },
  );
}
