import { createAuthoringAiAttemptRepository, MemoryRepository } from "@openround/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assistanceProposal,
  presentationAssistanceFixture,
} from "../../../packages/db/test/support/presentation-assistance-conformance.js";
import { questionSuggestionsFixture } from "../../../packages/db/test/support/presentation-question-suggestions-conformance.js";
import { createAuthoringAiExecutionBudget } from "../src/authoring-ai-execution.js";
import {
  AUTHORING_AI_PAUSE_RETRY_MS,
  type AuthoringAiGenerationDecision,
  type AuthoringAiWorkerDecision,
} from "../src/authoring-ai-policy.js";
import { authoringAiUsageBillingKey } from "../src/authoring-ai-usage-config.js";
import { ConfigSchema } from "../src/config.js";
import { OpenAiCompatiblePresentationAssistanceProvider } from "../src/presentation-assistance-provider.js";
import { PresentationAssistanceService } from "../src/presentation-assistance-service.js";
import { PresentationAssistanceWorker } from "../src/presentation-assistance-worker.js";
import { questionSuggestionsProviderInput } from "../src/presentation-question-suggestions-provider.js";
import { PresentationQuestionSuggestionsService } from "../src/presentation-question-suggestions-service.js";
import { PresentationQuestionSuggestionsWorker } from "../src/presentation-question-suggestions-worker.js";
import { OpenAiCompatiblePresentationTextAssistanceProvider } from "../src/presentation-text-assistance-provider.js";
import { PresentationTextAssistanceService } from "../src/presentation-text-assistance-service.js";
import { PresentationTextAssistanceWorker } from "../src/presentation-text-assistance-worker.js";

const operations = ["outline", "rewrite", "translate", "question suggestions"] as const;
type WorkerProvider = { providerName: string; modelName: string; generate: () => Promise<unknown> };

describe("Presentation provider output", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("keeps the billing reference when the worker times out while reading the response body", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    const repository = new MemoryRepository();
    const f = await questionSuggestionsFixture(repository);
    await f.textJobs.create(f.textCreate());
    const profile = {
      endpoint: "https://approved.example",
      model: "test-model",
      provider: "test-provider",
      billingAccount: "fixture",
      inputTokenLimit: 512,
    };
    const budget = createAuthoringAiExecutionBudget(
      repository,
      ConfigSchema.parse({
        NODE_ENV: "test",
        AUTHORING_AI_MODE: "openai_compatible",
        AUTHORING_AI_ENDPOINT: profile.endpoint,
        AUTHORING_AI_MODEL: profile.model,
        AUTHORING_AI_PROVIDER_NAME: profile.provider,
        AUTHORING_AI_PRIMARY_USAGE_PROFILE: JSON.stringify(profile),
      }),
    );
    const provider = new OpenAiCompatiblePresentationTextAssistanceProvider(
      profile.endpoint,
      undefined,
      profile.model,
      profile.provider,
    );
    const service = new PresentationTextAssistanceService(
      repository,
      f.presentations,
      true,
      async () => true,
    );
    const worker = new PresentationTextAssistanceWorker(
      repository,
      provider,
      service,
      120_000,
      undefined,
      budget,
    );
    let startReading!: () => void;
    const reading = new Promise<void>((resolve) => {
      startReading = resolve;
    });
    let bodyController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          bodyController = controller;
        },
        pull() {
          startReading();
        },
      },
      { highWaterMark: 0 },
    );
    const providerRequestId = "req_stalled_body";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { headers: { "x-request-id": providerRequestId } })),
    );

    try {
      const processing = worker.runOnce(f.now);
      await reading;
      await vi.advanceTimersByTimeAsync(45_000);
      await expect(processing).resolves.toBe("retry_scheduled");
      const rows = await budget.attempts.listUsageForReconciliation({
        month: f.now,
        billingKey: authoringAiUsageBillingKey(profile),
        limit: 1,
      });
      expect(rows[0]).toMatchObject({
        outcome: "timed_out",
        providerRequestId,
        inputTokens: null,
        outputTokens: null,
      });
    } finally {
      bodyController?.close();
    }
  });

  it.each(["[]", "null"])("fails decoded %s after one provider attempt", async (content) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    const repository = new MemoryRepository();
    const f = await presentationAssistanceFixture(repository);
    const { job } = await f.jobs.create(f.create());
    const fetcher = vi.fn(async () => Response.json({ choices: [{ message: { content } }] }));
    vi.stubGlobal("fetch", fetcher);
    const provider = new OpenAiCompatiblePresentationAssistanceProvider(
      "https://approved.example",
      undefined,
      "test-model",
      "test-provider",
    );
    const service = new PresentationAssistanceService(
      repository,
      f.presentations,
      true,
      async () => true,
    );
    const attempts = createAuthoringAiAttemptRepository(repository);
    const worker = new PresentationAssistanceWorker(
      repository,
      provider,
      service,
      60_000,
      undefined,
      {
        attempts,
        monthlyLimit: 10,
        concurrentLimit: 1,
        primaryRoute: "legacy",
      },
    );

    await expect(worker.runOnce(f.now)).resolves.toBe("failed");
    await expect(f.jobs.get({ ...f.context, jobId: job.id })).resolves.toMatchObject({
      status: "failed",
      attempts: 1,
      error: { code: "INVALID_OUTPUT" },
      proposal: null,
    });

    const nextRun = new Date(f.now.getTime() + 60_000);
    await expect(worker.runOnce(nextRun)).resolves.toBe("idle");
    expect(fetcher).toHaveBeenCalledOnce();
    expect(await attempts.summary(nextRun)).toContainEqual(
      expect.objectContaining({
        operation: "presentation_outline",
        active: 0,
        queued: 0,
        attempts: 1,
        outcomes: { invalid_response: 1 },
      }),
    );
  });
});

async function queuedWorker(
  operation: (typeof operations)[number],
  canGenerate: (workspaceId: string) => Promise<AuthoringAiWorkerDecision<WorkerProvider>>,
  generate: () => Promise<unknown>,
) {
  const repository = new MemoryRepository();
  const f = await questionSuggestionsFixture(repository);
  const featureEnabled = async () => true;
  const provider = { providerName: "test-provider", modelName: "test-model", generate };
  const base = { workspaceId: f.actor.workspaceId, now: f.now };

  if (operation === "outline") {
    const service = new PresentationAssistanceService(
      repository,
      f.presentations,
      true,
      featureEnabled,
    );
    const authorize = vi.spyOn(service, "authorize");
    const { job } = await f.outlineJobs.create(f.outlineCreate());
    const worker = new PresentationAssistanceWorker(
      repository,
      provider,
      service,
      60_000,
      canGenerate,
    );
    return {
      ...base,
      authorize,
      worker,
      jobs: f.outlineJobs,
      getJob: () => f.outlineJobs.get({ ...f.context, jobId: job.id }),
      validOutput: {
        slides: assistanceProposal(job).slides.map(({ title, body, citations }) => ({
          title,
          body,
          citations,
        })),
      },
    };
  }

  if (operation === "question suggestions") {
    const service = new PresentationQuestionSuggestionsService(
      repository,
      f.presentations,
      true,
      featureEnabled,
    );
    const authorize = vi.spyOn(service, "authorizeSource");
    const { job } = await f.jobs.create(f.create());
    const sections = questionSuggestionsProviderInput(f.source).sections.filter(({ locator }) =>
      locator.startsWith("body "),
    );
    const worker = new PresentationQuestionSuggestionsWorker(
      repository,
      provider,
      service,
      60_000,
      canGenerate,
    );
    return {
      ...base,
      authorize,
      worker,
      jobs: f.jobs,
      getJob: () => f.jobs.get({ ...f.context, jobId: job.id }),
      validOutput: {
        suggestions: [
          {
            kind: "discussion",
            prompt: "What would you discuss about this wording?",
            citations: [{ locator: sections[0]!.locator, excerpt: sections[0]!.text }],
          },
          {
            kind: "reflection",
            prompt: "How would you review this wording before using it?",
            citations: [{ locator: sections[1]!.locator, excerpt: sections[1]!.text }],
          },
        ],
      },
    };
  }

  const service = new PresentationTextAssistanceService(
    repository,
    f.presentations,
    true,
    featureEnabled,
  );
  const authorize = vi.spyOn(service, "authorize");
  const input = f.textCreate();
  const { job } = await f.textJobs.create(
    operation === "translate"
      ? {
          ...input,
          request: { ...input.request, operation, targetLanguage: "fr", sourceLanguage: null },
        }
      : input,
  );
  const worker = new PresentationTextAssistanceWorker(
    repository,
    provider,
    service,
    60_000,
    canGenerate,
  );
  return {
    ...base,
    authorize,
    worker,
    jobs: f.textJobs,
    getJob: () => f.textJobs.get({ ...f.context, jobId: job.id }),
    validOutput: {
      text:
        operation === "translate"
          ? "Relisez ce texte avant de l’utiliser."
          : "Review this wording.",
    },
  };
}

describe.each(operations)("Presentation %s worker policy", (operation) => {
  it("uses and records the provider and model version selected immediately before sending", async () => {
    const generate = vi.fn<WorkerProvider["generate"]>();
    const standby = {
      providerName: "standby-provider",
      modelName: "standby-model",
      modelVersion: "standby-revision",
      generate,
    };
    const canGenerate = vi
      .fn<() => Promise<AuthoringAiWorkerDecision<WorkerProvider>>>()
      .mockResolvedValueOnce("allowed")
      .mockResolvedValue({ provider: standby });
    const primary = vi.fn<WorkerProvider["generate"]>();
    const f = await queuedWorker(operation, canGenerate, primary);
    generate.mockResolvedValue(f.validOutput);

    await expect(f.worker.runOnce(f.now)).resolves.toBe("completed");
    expect(canGenerate).toHaveBeenCalledTimes(2);
    expect(primary).not.toHaveBeenCalled();
    expect(generate).toHaveBeenCalledOnce();
    await expect(f.getJob()).resolves.toMatchObject({
      status: "ready",
      proposal: {
        provider: standby.providerName,
        model: standby.modelName,
        modelVersion: standby.modelVersion,
      },
    });
  });

  it.each(["claim denial", "revocation after source access", "policy read failure"] as const)(
    "blocks model invocation on %s",
    async (scenario) => {
      const canGenerate = vi
        .fn<(workspaceId: string) => Promise<AuthoringAiGenerationDecision>>()
        .mockResolvedValue("denied");
      const rechecked = scenario !== "claim denial";
      if (rechecked) canGenerate.mockResolvedValueOnce("allowed");
      const retry = scenario === "policy read failure";
      if (retry) canGenerate.mockRejectedValue(new Error("PRIVATE policy failure"));
      const generate = vi.fn<() => Promise<unknown>>();
      const f = await queuedWorker(operation, canGenerate, generate);

      await expect(f.worker.runOnce(f.now)).resolves.toBe(retry ? "retry_scheduled" : "failed");
      expect(canGenerate.mock.calls).toEqual(
        rechecked ? [[f.workspaceId], [f.workspaceId]] : [[f.workspaceId]],
      );
      expect(f.authorize).toHaveBeenCalledTimes(rechecked ? 1 : 0);
      if (rechecked) {
        const authorizedAt = f.authorize.mock.invocationCallOrder[0]!;
        expect(canGenerate.mock.invocationCallOrder[0]).toBeLessThan(authorizedAt);
        expect(canGenerate.mock.invocationCallOrder[1]).toBeGreaterThan(authorizedAt);
      }
      expect(generate).not.toHaveBeenCalled();
      const job = await f.getJob();
      expect(job).toMatchObject({
        status: retry ? "pending" : "failed",
        error: { code: "PROVIDER_UNAVAILABLE" },
        proposal: null,
      });
      expect(job?.error?.message).not.toContain("PRIVATE policy failure");
    },
  );

  it.each(["claim", "before generation"] as const)(
    "resumes after repeated pauses at %s without consuming attempts or clearing the prior error",
    async (gate) => {
      const canGenerate = vi
        .fn<(workspaceId: string) => Promise<AuthoringAiGenerationDecision>>()
        .mockResolvedValue("allowed");
      const generate = vi.fn<() => Promise<unknown>>();
      const f = await queuedWorker(operation, canGenerate, generate);
      generate
        .mockRejectedValueOnce(new Error("Transient provider failure"))
        .mockResolvedValue(f.validOutput);

      await expect(f.worker.runOnce(f.now)).resolves.toBe("retry_scheduled");
      const retry = await f.getJob();
      expect(retry).toMatchObject({
        status: "pending",
        attempts: 1,
        error: { code: "PROVIDER_UNAVAILABLE" },
      });
      canGenerate.mockResolvedValue("paused");
      let next = f.now.getTime() + 3_000;
      for (let paused = 0; paused < 3; paused++) {
        if (gate === "before generation") canGenerate.mockResolvedValueOnce("allowed");
        const previousChecks = f.authorize.mock.calls.length;
        await expect(f.worker.runOnce(new Date(next))).resolves.toBe("retry_scheduled");
        await expect(f.getJob()).resolves.toMatchObject({
          status: "pending",
          attempts: 1,
          sourceDigest: retry?.sourceDigest,
          error: retry?.error,
          proposal: null,
        });
        expect(f.authorize).toHaveBeenCalledTimes(
          previousChecks + (gate === "before generation" ? 1 : 0),
        );
        await expect(f.worker.runOnce(new Date(next + 1))).resolves.toBe("idle");
        next += AUTHORING_AI_PAUSE_RETRY_MS + 1_000;
      }
      expect(generate).toHaveBeenCalledTimes(1);

      canGenerate.mockResolvedValue("allowed");
      await expect(f.worker.runOnce(new Date(next))).resolves.toBe("completed");
      expect(generate).toHaveBeenCalledTimes(2);
      await expect(f.getJob()).resolves.toMatchObject({
        status: "ready",
        attempts: 2,
        error: null,
        proposal: expect.any(Object),
      });
    },
  );

  it("propagates an uncertain release result without attempting another mutation", async () => {
    const canGenerate = vi
      .fn<(workspaceId: string) => Promise<AuthoringAiGenerationDecision>>()
      .mockResolvedValueOnce("allowed")
      .mockResolvedValue("paused");
    const generate = vi.fn<() => Promise<unknown>>();
    const f = await queuedWorker(operation, canGenerate, generate);
    const release = f.jobs.defer.bind(f.jobs);
    const defer = vi.spyOn(f.jobs, "defer").mockImplementationOnce(async (input) => {
      expect(await release(input)).toBe(true);
      throw new Error("Defer acknowledgement lost");
    });
    const fail = vi.spyOn(f.jobs, "fail");
    const complete = vi.spyOn(f.jobs, "complete");

    await expect(f.worker.runOnce(f.now)).rejects.toThrow("Defer acknowledgement lost");
    expect(defer).toHaveBeenCalledTimes(1);
    expect(fail).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    await expect(f.getJob()).resolves.toMatchObject({
      status: "pending",
      attempts: 0,
      error: null,
    });
  });
});
