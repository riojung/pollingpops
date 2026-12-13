import {
  executeAuthoringAiAttempt,
  type AuthoringAiExecutionBudget,
} from "./authoring-ai-execution.js";
import { AuthoringAiProviderError } from "./authoring-ai-transport.js";
import { createPresentationQuestionSuggestionsRepository, type Repository } from "@openround/db";
import { PRESENTATION_QUESTION_SUGGESTIONS_MAX_ATTEMPTS } from "@openround/contracts";
import {
  AUTHORING_AI_PAUSE_RETRY_MS,
  type AuthoringAiWorkerDecision,
} from "./authoring-ai-policy.js";
import type { PresentationQuestionSuggestionsService } from "./presentation-question-suggestions-service.js";
import {
  validatePresentationQuestionSuggestionsOutput,
  questionSuggestionsProviderInput,
  type PresentationQuestionSuggestionsProvider,
} from "./presentation-question-suggestions-provider.js";

export type PresentationQuestionSuggestionsWorkerResult =
  "idle" | "completed" | "retry_scheduled" | "failed" | "superseded";

export class PresentationQuestionSuggestionsWorker {
  private jobs;
  constructor(
    repository: Repository,
    private readonly provider: PresentationQuestionSuggestionsProvider | null,
    private readonly service: PresentationQuestionSuggestionsService,
    private readonly leaseMs: number,
    private readonly canGenerate?: (
      workspaceId: string,
    ) => Promise<AuthoringAiWorkerDecision<PresentationQuestionSuggestionsProvider>>,
    private readonly executionBudget?: AuthoringAiExecutionBudget,
  ) {
    this.jobs = createPresentationQuestionSuggestionsRepository(repository);
  }

  async runOnce(now = new Date()): Promise<PresentationQuestionSuggestionsWorkerResult> {
    const started = performance.now();
    const currentTime = () => new Date(now.getTime() + Math.max(0, performance.now() - started));
    await this.jobs.purgeExpired(now);
    const primary = this.provider;
    if (!primary) return "idle";
    let provider = primary;
    const expiresAt = new Date(now.getTime() + this.leaseMs);
    const job = await this.jobs.claim(now, expiresAt);
    if (!job) return "idle";
    const primaryRoute = this.executionBudget?.primaryRoute ?? "legacy";
    let standby = false;
    const fence = { jobId: job.id, attempt: job.attempt, leaseToken: job.leaseToken };
    const failProvider = async (
      terminal = job.attempt >= PRESENTATION_QUESTION_SUGGESTIONS_MAX_ATTEMPTS,
    ): Promise<PresentationQuestionSuggestionsWorkerResult> => {
      const failedAt = currentTime();
      const updated = await this.jobs.fail({
        ...fence,
        now: failedAt,
        errorCode: "PROVIDER_UNAVAILABLE",
        terminal,
        availableAt: new Date(
          failedAt.getTime() + Math.min(60_000, 2_000 * 2 ** Math.max(0, job.attempt - 1)),
        ),
      });
      return !updated ? "superseded" : terminal ? "failed" : "retry_scheduled";
    };
    const defer = async (
      availableAt: Date,
    ): Promise<PresentationQuestionSuggestionsWorkerResult> => {
      const updated = await this.jobs.defer({
        ...fence,
        now: currentTime(),
        availableAt,
        previousErrorCode: job.previousErrorCode,
      });
      return updated ? "retry_scheduled" : "superseded";
    };
    const checkPolicy = async (): Promise<PresentationQuestionSuggestionsWorkerResult | null> => {
      let decision: AuthoringAiWorkerDecision<PresentationQuestionSuggestionsProvider> | undefined;
      try {
        decision = await this.canGenerate?.(job.workspaceId);
      } catch {
        return failProvider();
      }
      if (typeof decision === "object") {
        provider = decision.provider;
        standby = true;
        return null;
      }
      provider = primary;
      standby = false;
      if (decision === "denied") return failProvider(true);
      if (decision === "paused")
        return defer(new Date(currentTime().getTime() + AUTHORING_AI_PAUSE_RETRY_MS));
      return null;
    };
    const claimDecision = await checkPolicy();
    if (claimDecision) return claimDecision;
    const unavailable = async () =>
      (await this.jobs.fail({
        ...fence,
        now: currentTime(),
        errorCode: "SOURCE_UNAVAILABLE",
        terminal: true,
      }))
        ? ("failed" as const)
        : ("superseded" as const);
    const execution = await executeAuthoringAiAttempt({
      budget: this.executionBudget,
      claim: {
        workspaceId: job.workspaceId,
        jobId: job.id,
        operation: "presentation_questions",
        expiresAt,
      },
      currentTime,
      beforeSend: async () => {
        try {
          await this.service.authorizeSource(
            { userId: job.createdBy, workspaceId: job.workspaceId },
            job.presentationId,
            job.blockId,
            job.sourceDigest,
          );
        } catch {
          return unavailable();
        }
        const policy = await checkPolicy();
        if (policy) return policy;
        // A creator may cancel while source access or provider policy is being checked.
        return (await this.jobs.hasActiveClaim({ ...fence, now: currentTime() }))
          ? null
          : ("superseded" as const);
      },
      defer,
      route: () => (standby ? "fallback" : primaryRoute),
      send: async (...observer) => {
        let deadline: ReturnType<typeof setTimeout> | undefined;
        try {
          return await Promise.race([
            provider.generate(
              questionSuggestionsProviderInput(job.source, job.outputLanguage),
              ...observer,
            ),
            new Promise<never>((_, reject) => {
              deadline = setTimeout(
                () => reject(new AuthoringAiProviderError("timed_out")),
                45_000,
              );
            }),
          ]);
        } finally {
          if (deadline) clearTimeout(deadline);
        }
      },
      validate: (raw) =>
        validatePresentationQuestionSuggestionsOutput({
          raw,
          source: job.source,
          outputLanguage: job.outputLanguage,
          provider: provider.providerName,
          model: provider.modelName,
          modelVersion: provider.modelVersion,
          generatedAt: currentTime(),
        }),
    });
    if (execution.kind === "blocked") return execution.result;
    if (execution.kind === "provider_error") return failProvider();
    if (execution.kind === "invalid_response") {
      return (await this.jobs.fail({
        ...fence,
        now: currentTime(),
        errorCode: "INVALID_OUTPUT",
        terminal: true,
      }))
        ? "failed"
        : "superseded";
    }
    try {
      await this.service.authorizeSource(
        { userId: job.createdBy, workspaceId: job.workspaceId },
        job.presentationId,
        job.blockId,
        job.sourceDigest,
      );
    } catch {
      return unavailable();
    }
    return (await this.jobs.complete({
      ...fence,
      now: currentTime(),
      proposal: execution.proposal,
    }))
      ? "completed"
      : "superseded";
  }

  async runUntilIdle(limit = 1) {
    const results: PresentationQuestionSuggestionsWorkerResult[] = [];
    for (let index = 0; index < limit; index++) {
      const result = await this.runOnce();
      results.push(result);
      if (result !== "completed") break;
    }
    return results;
  }
}
