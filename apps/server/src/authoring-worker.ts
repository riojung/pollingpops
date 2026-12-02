import type { Repository } from "@openround/db";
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
  ) {}

  async runOnce(now = new Date()): Promise<AuthoringWorkerResult> {
    let assistant = this.assistant;
    if (!assistant) return "idle";
    const job = await this.repository.claimAuthoringJob(
      now,
      new Date(now.getTime() + this.leaseMs),
    );
    if (!job) return "idle";
    const startedAt = performance.now();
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
    const checkGenerationPolicy = async () => {
      let decision: AuthoringAiWorkerDecision<AuthoringAssistant> | undefined;
      try {
        decision = await this.generationDecision?.(job.workspaceId);
      } catch {
        return failGeneration("AI generation is temporarily unavailable");
      }
      if (typeof decision === "object") {
        assistant = decision.provider;
        return;
      }
      assistant = this.assistant;
      if (decision === "paused") {
        const availableAt = new Date(
          now.getTime() + performance.now() - startedAt + AUTHORING_AI_PAUSE_RETRY_MS,
        );
        return (await this.repository.deferAuthoringJob(claim, availableAt))
          ? ("retry_scheduled" as const)
          : ("superseded" as const);
      }
      if (decision !== "allowed")
        return failGeneration("AI generation is unavailable for this workspace", true);
    };

    if (this.generationDecision) {
      const blocked = await checkGenerationPolicy();
      if (blocked) return blocked;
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

    if (this.generationDecision) {
      let creator;
      try {
        creator = job.createdBy
          ? await this.repository.getCreatorByUserId(job.createdBy, job.workspaceId)
          : null;
      } catch {
        return failGeneration("AI generation is temporarily unavailable");
      }
      if (creator?.role !== "owner" && creator?.role !== "editor") {
        return failGeneration("The source author is no longer available", true);
      }
      const blocked = await checkGenerationPolicy();
      if (blocked) return blocked;
    }
    try {
      const raw = await assistant.generate(source);
      const output = validateAuthoringOutput({
        raw,
        source,
        sourceDigest: job.sourceDigest,
        provider: assistant.providerName,
        model: assistant.modelName,
        generatedAt: now,
      });
      const completed = await this.repository.completeAuthoringJob(claim, output, now);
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
