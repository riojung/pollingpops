import type { Repository } from "@openround/db";
import {
  AUTHORING_AI_BUDGET_RETRY_MS,
  authoringAiUsageForRoute,
  executeAuthoringAiAttempt,
  type AuthoringAiExecutionBudget,
} from "./authoring-ai-execution.js";
import { validateAuthoringOutput, type AuthoringAssistant } from "./authoring-assistant.js";
import {
  extractSourceIsolated,
  type ExtractedSource,
  type SourceExtractionInput,
} from "./source-extraction.js";
import type { MetricsService } from "./metrics.js";
import {
  AUTHORING_AI_PAUSE_RETRY_MS,
  type AuthoringAiWorkerDecision,
} from "./authoring-ai-policy.js";

export type AuthoringWorkerResult =
  "idle" | "completed" | "retry_scheduled" | "failed" | "superseded";

export class AuthoringWorker {
  constructor(
    private readonly repository: Repository,
    private readonly assistant: AuthoringAssistant | null,
    private readonly leaseMs: number,
    private readonly extractionTimeoutMs: number,
    private readonly metrics?: MetricsService,
    private readonly extractor: (
      input: SourceExtractionInput,
      timeoutMs: number,
    ) => Promise<ExtractedSource> = extractSourceIsolated,
    private readonly generationDecision?: (
      workspaceId: string,
    ) => Promise<AuthoringAiWorkerDecision<AuthoringAssistant>>,
    private readonly executionBudget?: AuthoringAiExecutionBudget,
  ) {}

  async runOnce(now = new Date()): Promise<AuthoringWorkerResult> {
    const primary = this.assistant;
    if (!primary) return "idle";
    let assistant = primary;
    const startedAt = performance.now();
    const currentTime = () => new Date(now.getTime() + (performance.now() - startedAt));
    const expiresAt = new Date(now.getTime() + this.leaseMs);
    const job = await this.repository.claimAuthoringJob(now, expiresAt);
    if (!job) return "idle";
    const primaryRoute = this.executionBudget?.primaryRoute ?? "legacy";
    let standby = false;
    const route = () => (standby ? "fallback" : primaryRoute);
    const claim = { jobId: job.id, attempts: job.attempts, claimedAt: job.updatedAt };
    const failGeneration = async (
      message: string,
      failed = job.attempts >= 3,
    ): Promise<AuthoringWorkerResult> => {
      const delayMs = Math.min(60_000, 2_000 * 2 ** Math.max(0, job.attempts - 1));
      const updated = await this.repository.retryAuthoringJob(
        claim,
        message,
        new Date(now.getTime() + delayMs),
        failed,
      );
      if (!updated) return "superseded";
      this.metrics?.recordAuthoringJob(
        job.sourceType,
        failed ? "failed_generation" : "retry_scheduled",
        (performance.now() - startedAt) / 1_000,
      );
      return failed ? "failed" : "retry_scheduled";
    };
    const defer = async (availableAt: Date): Promise<AuthoringWorkerResult> =>
      (await this.repository.deferAuthoringJob(claim, availableAt))
        ? "retry_scheduled"
        : "superseded";
    const checkGenerationPolicy = async () => {
      let decision: AuthoringAiWorkerDecision<AuthoringAssistant> | undefined;
      try {
        decision = await this.generationDecision?.(job.workspaceId);
      } catch {
        return failGeneration("AI generation is temporarily unavailable");
      }
      if (typeof decision === "object") {
        assistant = decision.provider;
        standby = true;
        return;
      }
      assistant = primary;
      standby = false;
      if (decision === "paused")
        return defer(new Date(currentTime().getTime() + AUTHORING_AI_PAUSE_RETRY_MS));
      if (decision !== "allowed")
        return failGeneration("AI generation is unavailable for this workspace", true);
    };

    if (this.generationDecision) {
      const blocked = await checkGenerationPolicy();
      if (blocked) return blocked;
    }

    if (this.executionBudget) {
      const { attempts, monthlyLimit } = this.executionBudget;
      const usage = await attempts
        .getMonthlyAttemptUsage(job.workspaceId, currentTime())
        .catch(() => null);
      if (usage === null)
        return defer(new Date(currentTime().getTime() + AUTHORING_AI_PAUSE_RETRY_MS));
      // Avoid repeated extraction while the workspace is at its budget ceiling.
      // The atomic reservation still checks capacity at dispatch.
      if (usage >= monthlyLimit)
        return defer(new Date(currentTime().getTime() + AUTHORING_AI_BUDGET_RETRY_MS));

      const routeBudget = authoringAiUsageForRoute(this.executionBudget, "round_source", route());
      if (routeBudget === "unavailable")
        return defer(new Date(currentTime().getTime() + AUTHORING_AI_PAUSE_RETRY_MS));
      if (
        routeBudget &&
        (routeBudget.monthlyTokenLimit !== null || routeBudget.monthlyUsdMicrosLimit !== null)
      ) {
        const capacity = await attempts
          .checkUsageCapacity({ ...routeBudget, workspaceId: job.workspaceId, now: currentTime() })
          .catch(() => "unavailable" as const);
        if (capacity !== "available") {
          const delay =
            capacity === "budget" ? AUTHORING_AI_BUDGET_RETRY_MS : AUTHORING_AI_PAUSE_RETRY_MS;
          return defer(new Date(currentTime().getTime() + delay));
        }
      }
    }

    let source: ExtractedSource;
    try {
      source = await this.extractor(
        {
          sourceType: job.sourceType,
          sourceName: job.sourceName,
          sourceText: job.sourceText,
          sourceBlob: job.sourceBlob,
        },
        this.extractionTimeoutMs,
      );
    } catch (error) {
      const updated = await this.repository.retryAuthoringJob(
        claim,
        error instanceof Error ? error.message : "Source extraction failed",
        now,
        true,
      );
      if (!updated) return "superseded";
      this.metrics?.recordAuthoringJob(
        job.sourceType,
        "failed_extraction",
        (performance.now() - startedAt) / 1_000,
      );
      return "failed";
    }

    const execution = await executeAuthoringAiAttempt({
      budget: this.executionBudget,
      claim: {
        workspaceId: job.workspaceId,
        jobId: job.id,
        operation: "round_source",
        expiresAt: job.expiresAt < expiresAt ? job.expiresAt : expiresAt,
      },
      currentTime,
      beforeSend: async () => {
        if (job.expiresAt <= currentTime()) return "superseded" as const;
        if (!job.requestContract && this.generationDecision) {
          let creator;
          try {
            creator = job.createdBy
              ? await this.repository.getCreatorByUserId(job.createdBy, job.workspaceId)
              : null;
          } catch {
            return failGeneration("AI generation is temporarily unavailable");
          }
          if (creator?.role !== "owner" && creator?.role !== "editor")
            return failGeneration("The source author is no longer available", true);
        }
        const blocked = this.generationDecision ? await checkGenerationPolicy() : undefined;
        if (blocked) return blocked;
        // Cancellation during extraction or policy checks must fence dispatch on both job formats.
        try {
          if (!(await this.repository.isAuthoringJobClaimCurrent(claim, currentTime())))
            return "superseded" as const;
        } catch {
          return failGeneration("AI generation is temporarily unavailable");
        }
      },
      defer,
      route,
      send: (...observer) =>
        job.outputLocale
          ? assistant.generate(source, observer[0], job.outputLocale)
          : assistant.generate(source, ...observer),
      validate: (raw) =>
        validateAuthoringOutput({
          raw,
          source,
          sourceDigest: job.sourceDigest,
          provider: assistant.providerName,
          model: assistant.modelName,
          modelVersion: assistant.modelVersion,
          generatedAt: now,
          outputLocale: job.outputLocale,
        }),
    });
    if (execution.kind === "blocked") return execution.result;
    if (execution.kind !== "proposal")
      return failGeneration(
        execution.error instanceof Error ? execution.error.message : "Authoring generation failed",
      );
    try {
      const completed = await this.repository.completeAuthoringJob(
        claim,
        execution.proposal,
        currentTime(),
      );
      if (!completed) return "superseded";
      this.metrics?.recordAuthoringJob(
        job.sourceType,
        "completed",
        (performance.now() - startedAt) / 1_000,
      );
      return "completed";
    } catch (error) {
      return failGeneration(error instanceof Error ? error.message : "Authoring generation failed");
    }
  }

  async runUntilIdle(limit = 25) {
    const results: AuthoringWorkerResult[] = [];
    for (let index = 0; index < limit; index += 1) {
      const result = await this.runOnce();
      results.push(result);
      if (result !== "completed") break;
    }
    return results;
  }
}
