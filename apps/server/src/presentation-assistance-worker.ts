import { createPresentationAssistanceRepository, type Repository } from "@openround/db";
import { PRESENTATION_ASSISTANCE_MAX_ATTEMPTS } from "@openround/contracts";
import {
  AUTHORING_AI_PAUSE_RETRY_MS,
  type AuthoringAiWorkerDecision,
} from "./authoring-ai-policy.js";
import type { PresentationAssistanceService } from "./presentation-assistance-service.js";
import {
  validatePresentationAssistanceOutput,
  type PresentationAssistanceProvider,
} from "./presentation-assistance-provider.js";

export type PresentationAssistanceWorkerResult =
  "idle" | "completed" | "retry_scheduled" | "failed" | "superseded";

export class PresentationAssistanceWorker {
  private jobs;
  constructor(
    repository: Repository,
    private readonly provider: PresentationAssistanceProvider | null,
    private readonly service: PresentationAssistanceService,
    private readonly leaseMs: number,
    private readonly canGenerate?: (
      workspaceId: string,
    ) => Promise<AuthoringAiWorkerDecision<PresentationAssistanceProvider>>,
  ) {
    this.jobs = createPresentationAssistanceRepository(repository);
  }

  async runOnce(now = new Date()): Promise<PresentationAssistanceWorkerResult> {
    const started = performance.now();
    const currentTime = () => new Date(now.getTime() + Math.max(0, performance.now() - started));
    await this.jobs.purgeExpired(now);
    let provider = this.provider;
    if (!provider) return "idle";
    const job = await this.jobs.claim(now, new Date(now.getTime() + this.leaseMs));
    if (!job) return "idle";
    const fence = { jobId: job.id, attempt: job.attempt, leaseToken: job.leaseToken, now };
    const failProvider = async (
      terminal = job.attempt >= PRESENTATION_ASSISTANCE_MAX_ATTEMPTS,
    ): Promise<PresentationAssistanceWorkerResult> => {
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
    const checkPolicy = async (): Promise<PresentationAssistanceWorkerResult | null> => {
      let decision: AuthoringAiWorkerDecision<PresentationAssistanceProvider> | undefined;
      try {
        decision = await this.canGenerate?.(job.workspaceId);
      } catch {
        return failProvider();
      }
      if (typeof decision === "object") {
        provider = decision.provider;
        return null;
      }
      provider = this.provider;
      if (decision === "denied") return failProvider(true);
      if (decision === "paused") {
        const deferredAt = currentTime();
        const updated = await this.jobs.defer({
          ...fence,
          now: deferredAt,
          availableAt: new Date(deferredAt.getTime() + AUTHORING_AI_PAUSE_RETRY_MS),
          previousErrorCode: job.previousErrorCode,
        });
        return updated ? "retry_scheduled" : "superseded";
      }
      return null;
    };
    const claimDecision = await checkPolicy();
    if (claimDecision) return claimDecision;
    try {
      await this.service.authorize(
        { userId: job.createdBy, workspaceId: job.workspaceId },
        job.presentationId,
      );
    } catch {
      return (await this.jobs.fail({ ...fence, errorCode: "SOURCE_UNAVAILABLE", terminal: true }))
        ? "failed"
        : "superseded";
    }
    const generationDecision = await checkPolicy();
    if (generationDecision) return generationDecision;
    let raw: unknown;
    try {
      raw = await provider.generate({
        sourceName: job.sourceName,
        outline: job.outline,
        slideCount: job.slideCount,
      });
    } catch {
      return failProvider();
    }
    let proposal;
    try {
      proposal = validatePresentationAssistanceOutput({
        raw,
        sourceName: job.sourceName,
        outline: job.outline,
        slideCount: job.slideCount,
        provider: provider.providerName,
        model: provider.modelName,
        generatedAt: currentTime(),
      });
    } catch {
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
      await this.service.authorize(
        { userId: job.createdBy, workspaceId: job.workspaceId },
        job.presentationId,
      );
    } catch {
      return (await this.jobs.fail({
        ...fence,
        now: currentTime(),
        errorCode: "SOURCE_UNAVAILABLE",
        terminal: true,
      }))
        ? "failed"
        : "superseded";
    }
    return (await this.jobs.complete({ ...fence, now: currentTime(), proposal }))
      ? "completed"
      : "superseded";
  }

  async runUntilIdle(limit = 1) {
    const results: PresentationAssistanceWorkerResult[] = [];
    for (let index = 0; index < limit; index++) {
      const result = await this.runOnce();
      results.push(result);
      if (result !== "completed") break;
    }
    return results;
  }
}
