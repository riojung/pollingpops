import { randomUUID } from "node:crypto";
import {
  createAuthoringAiAttemptRepository,
  createPlatformRepository,
  MemoryRepository,
  type CreatorContext,
} from "@openround/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assistanceIdentity,
  assistanceProposal,
  presentationAssistanceFixture,
} from "../../../packages/db/test/support/presentation-assistance-conformance.js";
import { summaryMember } from "../../../packages/db/test/support/session-summary-conformance.js";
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
  lifecycle?: { expiresInMs?: number },
) {
  const repository = new MemoryRepository();
  const f = await questionSuggestionsFixture(repository);
  const featureEnabled = async () => true;
  const provider = { providerName: "test-provider", modelName: "test-model", generate };
  const owner = f.actor;
  let author = owner;
  if (lifecycle) {
    const identity = await assistanceIdentity(repository);
    await summaryMember(repository, owner, identity, "editor");
    author = (await repository.getCreatorByUserId(identity.userId, owner.workspaceId))!;
  }
  const { workspaceId } = owner;
  const expiresAt =
    lifecycle?.expiresInMs === undefined
      ? undefined
      : new Date(f.now.getTime() + lifecycle.expiresInMs);
  const admission = { actorId: author.userId, expiresAt };
  const attempts = createAuthoringAiAttemptRepository(repository);
  const budget = lifecycle
    ? { attempts, monthlyLimit: 10, concurrentLimit: 1, primaryRoute: "legacy" as const }
    : undefined;
  const applyInput = (job: { id: string; proposalHash: string | null }) => ({
    schemaVersion: 1 as const,
    jobId: job.id,
    proposalHash: job.proposalHash ?? "a".repeat(64),
    reviewed: true as const,
    expectedRevision: f.presentation.draftRevision,
  });
  const jobContext = (jobId: string) => ({ ...f.context, jobId, now: new Date() });
  const base = {
    workspaceId,
    now: f.now,
    owner,
    author,
    repository,
    attempts,
    presentations: f.presentations,
    getDraft: () => f.presentations.getPresentation(workspaceId, f.presentation.id),
    suspend: (status: "active" | "suspended" = "suspended") =>
      createPlatformRepository(repository).updateWorkspaceStatus(workspaceId, status),
  };

  if (operation === "outline") {
    const service = new PresentationAssistanceService(
      repository,
      f.presentations,
      true,
      featureEnabled,
    );
    const authorize = vi.spyOn(service, "authorize");
    const input = f.outlineCreate();
    const { job } = await f.outlineJobs.create({
      ...input,
      ...admission,
      request: { ...input.request, ...(lifecycle && { outputLanguage: "fr" }) },
    });
    const getJob = () => f.outlineJobs.get(jobContext(job.id));
    const worker = new PresentationAssistanceWorker(
      repository,
      provider,
      service,
      60_000,
      canGenerate,
      budget,
    );
    return {
      ...base,
      authorize,
      worker,
      jobs: f.outlineJobs,
      getJob,
      prepareApply: async () => {
        const reviewed = (await getJob()) ?? job;
        return (actor: CreatorContext, mutationId: string) =>
          service.insert(actor, f.presentation.id, {
            ...applyInput(reviewed),
            mutationId,
            afterBlockId: null,
            selectedSlideIds: [reviewed.proposal?.slides[0]?.id ?? randomUUID()],
          });
      },
      validOutput: {
        slides: assistanceProposal(job).slides.map(({ title, body, citations }) => ({
          title: lifecycle ? `${title} revue` : title,
          body: lifecycle ? "Examinez les idées principales avant la discussion." : body,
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
    const input = f.create();
    const { job } = await f.jobs.create({
      ...input,
      ...admission,
      request: { ...input.request, ...(lifecycle && { outputLanguage: "fr" }) },
    });
    const getJob = () => f.jobs.get(jobContext(job.id));
    const sections = questionSuggestionsProviderInput(f.source).sections.filter(({ locator }) =>
      locator.startsWith("body "),
    );
    const worker = new PresentationQuestionSuggestionsWorker(
      repository,
      provider,
      service,
      60_000,
      canGenerate,
      budget,
    );
    return {
      ...base,
      authorize,
      worker,
      jobs: f.jobs,
      getJob,
      prepareApply: async () => {
        const reviewed = (await getJob()) ?? job;
        return (actor: CreatorContext, mutationId: string) =>
          service.insert(actor, f.presentation.id, {
            ...applyInput(reviewed),
            mutationId,
            blockId: job.blockId,
            sourceDigest: job.sourceDigest,
            suggestionId: reviewed.proposal?.suggestions[0]?.id ?? randomUUID(),
          });
      },
      validOutput: {
        suggestions: [
          {
            kind: "discussion",
            prompt: lifecycle
              ? "Que pourriez-vous discuter à propos de cette formulation ?"
              : "What would you discuss about this wording?",
            citations: [{ locator: sections[0]!.locator, excerpt: sections[0]!.text }],
          },
          {
            kind: "reflection",
            prompt: lifecycle
              ? "Comment réviseriez-vous cette formulation avant de l’utiliser ?"
              : "How would you review this wording before using it?",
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
  const input = { ...f.textCreate(), ...admission };
  const { job } = await f.textJobs.create(
    operation === "translate"
      ? {
          ...input,
          request: { ...input.request, operation, targetLanguage: "fr", sourceLanguage: null },
        }
      : input,
  );
  const getJob = () => f.textJobs.get(jobContext(job.id));
  const worker = new PresentationTextAssistanceWorker(
    repository,
    provider,
    service,
    60_000,
    canGenerate,
    budget,
  );
  return {
    ...base,
    authorize,
    worker,
    jobs: f.textJobs,
    getJob,
    prepareApply: async () => {
      const reviewed = (await getJob()) ?? job;
      return (actor: CreatorContext, mutationId: string) =>
        service.apply(actor, f.presentation.id, {
          ...applyInput(reviewed),
          mutationId,
          blockId: job.blockId,
          nodeId: job.nodeId,
          sourceDigest: job.sourceDigest,
          ...(operation === "translate"
            ? { targetLanguage: job.targetLanguage, sourceLanguage: job.sourceLanguage }
            : {}),
        });
    },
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

describe.each(operations)("Presentation %s lifecycle", (operation) => {
  afterEach(() => vi.useRealTimers());

  it.each(["editor downgrade", "workspace suspension"] as const)(
    "checks %s during the final provider policy read before dispatch",
    async (transition) => {
      const generate = vi.fn<WorkerProvider["generate"]>();
      const canGenerate = vi
        .fn<() => Promise<AuthoringAiGenerationDecision>>()
        .mockResolvedValueOnce("allowed")
        .mockImplementationOnce(async () => {
          if (transition === "editor downgrade") {
            await expect(
              f.repository.updateWorkspaceMemberRole(f.workspaceId, f.author.userId, "viewer"),
            ).resolves.toMatchObject({ role: "viewer" });
          } else {
            await expect(f.suspend()).resolves.toMatchObject({ status: "suspended" });
          }
          return "allowed";
        });
      const f = await queuedWorker(operation, canGenerate, generate, {});
      generate.mockResolvedValue(f.validOutput);

      await f.worker.runOnce(f.now);
      expect(canGenerate).toHaveBeenCalledTimes(2);
      expect(generate).not.toHaveBeenCalled();
      expect(await f.attempts.getMonthlyAttemptUsage(f.workspaceId, f.now)).toBe(0);
      if (transition === "workspace suspension") await f.suspend("active");
      await expect(f.getJob()).resolves.toMatchObject({
        status: "failed",
        proposal: null,
        proposalHash: null,
        error: { code: "SOURCE_UNAVAILABLE" },
      });
    },
  );

  it.each([
    "source expiry",
    "account erasure",
    "editor downgrade",
    "workspace suspension",
  ] as const)("discards output after %s and prevents a new apply", async (transition) => {
    vi.useFakeTimers({ toFake: ["Date", "performance"] });
    const expiry = transition === "source expiry";
    const f = await queuedWorker(
      operation,
      async () => "allowed",
      async () => {
        if (expiry) {
          await vi.advanceTimersByTimeAsync(1_000);
        } else if (transition === "account erasure") {
          await f.repository.deleteAccount(f.author.userId);
        } else if (transition === "editor downgrade") {
          await expect(
            f.repository.updateWorkspaceMemberRole(f.workspaceId, f.author.userId, "viewer"),
          ).resolves.toMatchObject({ role: "viewer" });
        } else {
          await expect(f.suspend()).resolves.toMatchObject({ status: "suspended" });
        }
        return f.validOutput;
      },
      { expiresInMs: expiry ? 1_000 : undefined },
    );
    const initial = await f.getDraft();
    const apply = await f.prepareApply();

    await expect(f.worker.runOnce(f.now)).resolves.toBe("superseded");
    if (transition === "workspace suspension") {
      await expect(apply(f.owner, randomUUID())).rejects.toMatchObject({ code: "NOT_FOUND" });
      await f.suspend("active");
    }
    await expect(f.getJob()).resolves.toMatchObject({
      status: expiry ? "expired" : "failed",
      proposal: null,
      proposalHash: null,
      error: { code: expiry ? "EXPIRED" : "SOURCE_UNAVAILABLE" },
    });
    await expect(apply(f.owner, randomUUID())).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await f.getDraft()).toEqual(initial);
    expect(await f.attempts.getMonthlyAttemptUsage(f.workspaceId, f.now)).toBe(1);
  });

  it("recovers an authorized collaborator’s exact accepted receipt after the source editor is downgraded", async () => {
    const generate = vi.fn<WorkerProvider["generate"]>();
    const f = await queuedWorker(operation, async () => "allowed", generate, {});
    generate.mockResolvedValue(f.validOutput);
    await expect(f.worker.runOnce(f.now)).resolves.toBe("completed");
    const mutationId = randomUUID();
    const submit = await f.prepareApply();
    const accepted = await submit(f.owner, mutationId);
    await expect(
      f.repository.updateWorkspaceMemberRole(f.workspaceId, f.author.userId, "viewer"),
    ).resolves.toMatchObject({ role: "viewer" });
    await expect(f.getJob()).resolves.toMatchObject({ status: "failed", proposal: null });
    await expect(submit(f.author, mutationId)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(submit(f.owner, mutationId)).resolves.toEqual(accepted);
    await expect(submit(f.owner, randomUUID())).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("checks current edit access inside accepted receipt recovery", async () => {
    const generate = vi.fn<WorkerProvider["generate"]>();
    const f = await queuedWorker(operation, async () => "allowed", generate, {});
    generate.mockResolvedValue(f.validOutput);
    await expect(f.worker.runOnce(f.now)).resolves.toBe("completed");
    const submit = await f.prepareApply();
    const mutationId = randomUUID();
    const accepted = await submit(f.author, mutationId);

    const recover = f.presentations.recoverPresentationDraftMutation.bind(f.presentations);
    vi.spyOn(f.presentations, "recoverPresentationDraftMutation").mockImplementationOnce(
      async (input) => {
        await expect(
          f.repository.updateWorkspaceMemberRole(f.workspaceId, f.author.userId, "viewer"),
        ).resolves.toMatchObject({ role: "viewer" });
        return recover(input);
      },
    );
    await expect(submit(f.author, mutationId)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      f.repository.updateWorkspaceMemberRole(f.workspaceId, f.author.userId, "editor"),
    ).resolves.toMatchObject({ role: "editor" });
    await expect(submit(f.author, mutationId)).resolves.toEqual(accepted);
  });
});
