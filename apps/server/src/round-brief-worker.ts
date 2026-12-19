import {
  createRoundBriefJobRepository,
  readRoundBriefDispatchState,
  type Repository,
  type RoundBriefJobClaim,
} from "@openround/db";
import {
  isSourceIdeaBoardBriefCatalogSafe,
  isSourcePresentationBriefCatalogSafe,
  isSourceSurveyBriefCatalogSafe,
  type RoundBriefGeneration,
  type RoundBriefInputs,
  type RoundBriefJobErrorCode,
} from "@openround/contracts";
import {
  roundBriefSessionAuthorization,
  roundBriefTurnGenerationDecision,
  type RoundBriefPurpose,
} from "./round-brief-access.js";
import {
  executeAuthoringAiAttempt,
  type AuthoringAiExecutionBudget,
} from "./authoring-ai-execution.js";
import {
  AUTHORING_AI_PAUSE_RETRY_MS,
  type AuthoringAiGenerationDecision,
} from "./authoring-ai-policy.js";
import { AuthoringAiProviderError } from "./authoring-ai-transport.js";
import type { AppConfig } from "./config.js";
import { applyManagedRoundBriefBudget } from "./managed-round-brief-budget.js";
import { readRoundBriefProvider } from "./managed-round-brief-provider.js";
import {
  privateTemplateUsesStyle,
  resolveRoundBriefCatalog,
  RoundBriefCatalogStaleError,
} from "./round-brief-catalog.js";
import {
  requestRoundBriefOutput,
  roundBriefContextViolation,
  roundBriefProviderInput,
  validateRoundBriefOutput,
} from "./round-brief-generation.js";
import {
  readRoundQuestionRewriteParent,
  type RoundQuestionRewriteParent,
} from "./round-question-rewrite.js";

type WorkerResult = "idle" | "completed" | "retry_scheduled" | "failed" | "superseded";

export function createRoundBriefWorker({
  repository,
  config,
  generationDecision,
  executionBudget,
}: {
  repository: Repository;
  config: AppConfig;
  generationDecision: (
    workspaceId: string,
    purpose?: RoundBriefPurpose,
  ) => Promise<AuthoringAiGenerationDecision>;
  executionBudget: AuthoringAiExecutionBudget;
}) {
  const jobs = createRoundBriefJobRepository(repository);

  async function execute(job: RoundBriefJobClaim, currentTime: () => Date): Promise<WorkerResult> {
    const unavailable = "ROUND_BRIEF_GENERATION_UNAVAILABLE";
    const stale = "ROUND_BRIEF_HISTORY_STALE";
    const catalogStale = "ROUND_BRIEF_CATALOG_STALE";
    const failed = "ROUND_BRIEF_GENERATION_FAILED";
    const fail = async (code: RoundBriefJobErrorCode) =>
      (await jobs.fail(job, code, currentTime())) ? ("failed" as const) : ("superseded" as const);
    const defer = async (availableAt: Date) =>
      (await jobs.requeueUnsent(job, availableAt, currentTime()))
        ? ("retry_scheduled" as const)
        : ("superseded" as const);
    const approvalExpired = () => job.historyExpiresAt && job.historyExpiresAt <= currentTime();
    const dispatchIdentity = {
      sessionId: job.sessionId,
      actorId: job.actorId,
      workspaceId: job.workspaceId,
    };
    const sourcePresentation = Boolean(job.payload.presentationBrief);
    const sourceSurvey = Boolean(job.payload.surveyBrief);
    const sourceBoard = Boolean(job.payload.boardBrief);
    const privateTemplate = job.payload.catalog?.privateTemplate;
    const requiresRoundExperiences = privateTemplateUsesStyle(privateTemplate);
    const purpose = sourceBoard
      ? "board"
      : sourceSurvey
        ? "survey"
        : sourcePresentation
          ? "presentation"
          : "round";
    const providerForApprovedTurn = async () => {
      const current = await readRoundBriefProvider(repository, config, purpose);
      return current?.deployment?.fingerprint === job.payload.providerFingerprint ? current : null;
    };
    const provider = await providerForApprovedTurn();
    if (!provider) return fail(unavailable);
    const managedRevision = provider.managed?.revision;
    const budget = provider.managed
      ? applyManagedRoundBriefBudget(executionBudget, provider.managed.budget)
      : executionBudget;
    const sessionAuthorization = () =>
      roundBriefSessionAuthorization(
        repository,
        config,
        { ...dispatchIdentity, now: currentTime() },
        purpose,
        requiresRoundExperiences,
      );
    const turnDecision = () =>
      roundBriefTurnGenerationDecision(
        { repository, generationDecision },
        job.workspaceId,
        purpose,
      );
    const inputTokenLimit =
      provider.managed?.budget.profile.inputTokenLimit ??
      config.AUTHORING_AI_PRIMARY_USAGE_PROFILE?.inputTokenLimit;
    let featurePolicyRevision: number | undefined;
    let catalog: RoundBriefInputs | undefined;
    const rewrite = job.payload.questionRewrite;
    let rewriteParent: RoundQuestionRewriteParent | null | undefined;
    let providerInput = roundBriefProviderInput(job.payload);
    const recheckCatalog = async () => {
      try {
        catalog = await resolveRoundBriefCatalog(repository, dispatchIdentity, job.payload.catalog);
      } catch (error) {
        if (error instanceof RoundBriefCatalogStaleError) return fail(catalogStale);
        throw error;
      }
      if (
        catalog &&
        ((sourcePresentation && !isSourcePresentationBriefCatalogSafe(catalog)) ||
          (sourceSurvey && !isSourceSurveyBriefCatalogSafe(catalog)) ||
          (sourceBoard && !isSourceIdeaBoardBriefCatalogSafe(catalog)))
      )
        return fail(unavailable);
      return null;
    };
    const beforeSend = async () => {
      if (!(await jobs.isClaimCurrent(job, currentTime()))) return "superseded" as const;
      if (approvalExpired()) return fail(stale);
      const currentProvider = await providerForApprovedTurn();
      if (!currentProvider || currentProvider.managed?.revision !== managedRevision)
        return fail(unavailable);
      const authorization = await sessionAuthorization();
      if (!authorization) return fail(unavailable);
      featurePolicyRevision = authorization.featurePolicyRevision;
      const decision = await turnDecision();
      if (decision === "paused")
        return defer(new Date(currentTime().getTime() + AUTHORING_AI_PAUSE_RETRY_MS));
      if (decision !== "allowed") return fail(unavailable);
      if (rewrite) {
        rewriteParent = await readRoundQuestionRewriteParent(
          jobs,
          dispatchIdentity,
          rewrite,
          currentTime(),
        );
        if (!rewriteParent || rewriteParent.turnDigest !== job.turnDigest) return fail(stale);
      }
      if (job.payload.catalog) {
        const blocked = await recheckCatalog();
        if (blocked) return blocked;
      }
      if (job.payload.catalog || rewrite) {
        providerInput = roundBriefProviderInput(job.payload, catalog, rewriteParent?.question);
        if (roundBriefContextViolation(providerInput, inputTokenLimit)) return fail(unavailable);
      }
      return null;
    };

    if (
      !job.payload.catalog &&
      !rewrite &&
      roundBriefContextViolation(providerInput, inputTokenLimit)
    )
      return fail(unavailable);

    let dispatchRejected = false;
    let unsentFailure: RoundBriefJobErrorCode | undefined;
    const execution = await executeAuthoringAiAttempt<RoundBriefGeneration, WorkerResult>({
      budget,
      claim: {
        jobId: job.id,
        workspaceId: job.workspaceId,
        operation: "round_brief",
        expiresAt: job.leaseUntil,
      },
      currentTime,
      beforeSend,
      defer,
      route: () => budget.primaryRoute,
      send: async (usage) => {
        const grant =
          featurePolicyRevision !== undefined && !approvalExpired()
            ? await jobs
                .beginDispatch(job, currentTime, {
                  featurePolicyRevision,
                  catalog,
                  provider: provider.deployment,
                  managedRevision,
                })
                .catch(() => null)
            : null;
        if (!grant) {
          dispatchRejected = true;
          throw new AuthoringAiProviderError("provider_unavailable", false);
        }
        return requestRoundBriefOutput(provider, providerInput, usage, () => {
          // Bound the storage clock with the elapsed time from before the marker query.
          const now = Math.max(
            currentTime().getTime(),
            grant.checkedAt.getTime() + (performance.now() - grant.checkStartedAt),
          );
          if (now >= grant.expiresAt.getTime()) {
            unsentFailure =
              job.historyExpiresAt && job.historyExpiresAt.getTime() <= now ? stale : unavailable;
            throw new AuthoringAiProviderError("provider_unavailable", false);
          }
        });
      },
      validate: (result) =>
        validateRoundBriefOutput(result, providerInput, rewriteParent ?? undefined, provider),
    });

    if (execution.kind === "blocked") return execution.result;
    if (execution.kind === "provider_error" || execution.kind === "invalid_response") {
      if (dispatchRejected) {
        const checkedRevision = featurePolicyRevision;
        const blocked = await beforeSend();
        if (blocked) return blocked;
        // A policy edit can leave this workspace eligible under a new revision.
        if (featurePolicyRevision !== checkedRevision)
          return defer(new Date(currentTime().getTime() + AUTHORING_AI_PAUSE_RETRY_MS));
        return fail(unavailable);
      }
      return fail(unsentFailure ?? failed);
    }
    if (approvalExpired()) return fail(stale);
    if ((sourceSurvey || sourceBoard || privateTemplate) && job.payload.catalog) {
      const blocked = await recheckCatalog();
      if (blocked) return blocked;
    }
    const authorization = await sessionAuthorization();
    if (
      !(await providerForApprovedTurn()) ||
      !authorization ||
      (await turnDecision()) !== "allowed" ||
      (await readRoundBriefDispatchState(repository, {
        ...dispatchIdentity,
        now: currentTime(),
        presentation: sourcePresentation,
      })) !== "allowed"
    )
      return fail(unavailable);
    if (
      await jobs.complete(
        job,
        execution.proposal,
        currentTime(),
        sourcePresentation || sourceSurvey || sourceBoard || privateTemplate ? catalog : undefined,
        sourceSurvey || sourceBoard || privateTemplate
          ? authorization.featurePolicyRevision
          : undefined,
      )
    )
      return "completed";
    if (
      approvalExpired() ||
      (rewrite &&
        !(await readRoundQuestionRewriteParent(jobs, dispatchIdentity, rewrite, currentTime())))
    )
      return fail(stale);
    return fail(unavailable);
  }

  async function runOnce(now = new Date()): Promise<WorkerResult> {
    const started = performance.now();
    const currentTime = () => new Date(now.getTime() + Math.max(0, performance.now() - started));
    try {
      await jobs.expire(now);
      const job = await jobs.claim(now, new Date(now.getTime() + config.AUTHORING_WORKER_LEASE_MS));
      return job ? await execute(job, currentTime) : "idle";
    } catch {
      // The runner can report a worker failure without logging reviewed inputs or provider output.
      throw new Error("Round brief worker failed");
    }
  }

  return {
    runOnce,
    async runUntilIdle(limit = 1) {
      const results: WorkerResult[] = [];
      for (let index = 0; index < limit; index++) {
        const result = await runOnce();
        results.push(result);
        if (result === "idle") break;
      }
      return results;
    },
  };
}
