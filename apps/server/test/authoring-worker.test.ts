import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  createAuthoringAiRegistryRepository,
  createPlatformRepository,
  MemoryRepository,
  type CreatorContext,
} from "@openround/db";
import {
  AuthoringAiProviderProfileSchema,
  fingerprintAuthoringAiProvider,
} from "@openround/control-plane";
import {
  OpenAiCompatibleAuthoringAssistant,
  type AuthoringAssistant,
} from "../src/authoring-assistant.js";
import { AuthoringService, type AuthoringError } from "../src/authoring-service.js";
import { AuthoringWorker } from "../src/authoring-worker.js";
import {
  authoringAiUsageForRoute,
  createAuthoringAiExecutionBudget,
  executeAuthoringAiAttempt,
} from "../src/authoring-ai-execution.js";
import {
  createAuthoringAiPolicy,
  type AuthoringAiGenerationDecision,
} from "../src/authoring-ai-policy.js";
import { AuthoringAiProviderError } from "../src/authoring-ai-transport.js";
import { configureAuthoringAiProviders } from "../src/authoring-ai-providers.js";
import { authoringAiUsageBillingKey } from "../src/authoring-ai-usage-config.js";
import { ConfigSchema } from "../src/config.js";
import { sourceRecoveryPackProposal } from "../src/recovery-pack-source-authoring.js";
import { extractSource } from "../src/source-extraction.js";

const rawOutput = {
  title: "Isolation review",
  description: "A source-grounded draft.",
  conceptKey: "isolation",
  citations: [
    {
      locator: "paragraph 1",
      excerpt: "Isolation separates people from a hazardous energy source",
    },
  ],
  main: {
    type: "single_select",
    prompt: "What separates people from hazardous energy?",
    purpose: "diagnostic",
    confidence: "optional",
    explanation: "Isolation creates physical separation.",
    timeLimitSeconds: 30,
    citationIndexes: [0],
    choices: [
      {
        label: "Isolation",
        isCorrect: true,
        rationale: "It creates physical separation.",
        misconceptionLabel: null,
      },
      {
        label: "A reminder",
        isCorrect: false,
        rationale: "A reminder does not create separation.",
        misconceptionLabel: "communication-is-control",
      },
    ],
  },
  recheck: {
    type: "true_false",
    prompt: "True or false: physical isolation controls hazardous energy exposure.",
    purpose: "practice",
    confidence: "optional",
    explanation: "Physical isolation is the control described by the source.",
    timeLimitSeconds: 25,
    citationIndexes: [0],
    choices: [
      {
        label: "True",
        isCorrect: true,
        rationale: "This restates the source accurately.",
        misconceptionLabel: null,
      },
      {
        label: "False",
        isCorrect: false,
        rationale: "The source explicitly describes physical isolation.",
        misconceptionLabel: "isolation-not-needed",
      },
    ],
  },
};

function assistant(generate: AuthoringAssistant["generate"]): AuthoringAssistant {
  return { providerName: "test-provider", modelName: "test-model", generate };
}

const sourceText =
  "Isolation separates people from a hazardous energy source before maintenance begins. " +
  "A reminder alone does not provide physical separation.";

async function createConfiguredAuthoringFixture({ withPrimaryCredential = true } = {}) {
  const { repository, creator } = await budgetFixture();
  const primary = AuthoringAiProviderProfileSchema.parse({
    schemaVersion: 1,
    id: "primary-fixture",
    revision: 1,
    adapter: "openai_compatible",
    endpoint: "https://primary.example.test/v1/chat/completions",
    provider: "fixture-primary",
    model: "primary-model",
    modelVersion: "model-1",
    processingRegion: "fixture-region",
    storageRegion: "fixture-region",
    credentialRef: "main-slot",
    credentialVersion: "v1",
    dataClass: "creator_source",
    structuredOutput: true,
    operations: ["round_source"],
    status: "active",
  });
  const standby = {
    ...primary,
    id: "standby-fixture",
    endpoint: "https://standby.example.test/v1/chat/completions",
    provider: "fixture-standby",
    model: "standby-model",
    credentialRef: "standby-slot",
  };
  const config = ConfigSchema.parse({
    NODE_ENV: "test",
    AUTHORING_AI_MODE: "openai_compatible",
    AUTHORING_AI_ENDPOINT: primary.endpoint,
    AUTHORING_AI_MODEL: primary.model,
    AUTHORING_AI_PROVIDER_NAME: primary.provider,
    AUTHORING_AI_PROVIDER_PROFILE: JSON.stringify(primary),
    AUTHORING_AI_FALLBACK_PROVIDER_PROFILE: JSON.stringify(standby),
    AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: "true",
    AUTHORING_AI_CREDENTIALS: JSON.stringify({
      ...(withPrimaryCredential
        ? { "main-slot": { version: "v1", apiKey: "fixture-main-token" } }
        : {}),
      "standby-slot": { version: "v1", apiKey: "fixture-standby-token" },
    }),
  });
  const registry = createAuthoringAiRegistryRepository(repository);
  const operator = {
    actorId: "fixture-operator",
    reason: "Qualify synthetic fixture",
    requestId: "fixture-request",
  };
  const reviewer = { ...operator, actorId: "fixture-reviewer" };
  for (const profile of [primary, standby]) {
    const { id, revision } = profile;
    await registry.register({
      ...operator,
      profile,
      fingerprint: fingerprintAuthoringAiProvider(profile),
    });
    await registry.recordTest({
      ...operator,
      id,
      revision,
      expectedVersion: 1,
      result: "passed",
    });
    await registry.approve({ ...reviewer, id, revision, expectedVersion: 2 });
  }
  return { repository, creator, registry, reviewer, primary, standby, config };
}

async function createFixtureCreator(repository: MemoryRepository, now: Date) {
  const tokenHash = randomUUID();
  await repository.createMagicToken({
    id: randomUUID(),
    email: `${randomUUID()}@example.test`,
    segment: "workplace",
    tokenHash,
    policyVersion: "test",
    expiresAt: new Date(now.getTime() + 60_000),
    consumedAt: null,
  });
  return (await repository.consumeMagicToken(tokenHash, now))!;
}

async function inviteFixtureEditor(repository: MemoryRepository, owner: CreatorContext, now: Date) {
  const editor = await createFixtureCreator(repository, now);
  const tokenHash = randomUUID();
  await repository.createWorkspaceInvitation({
    id: randomUUID(),
    workspaceId: owner.workspaceId,
    email: editor.email,
    role: "editor",
    tokenHash,
    invitedBy: owner.userId,
    expiresAt: new Date(now.getTime() + 60_000),
    acceptedAt: null,
    revokedAt: null,
    createdAt: now,
  });
  await repository.acceptWorkspaceInvitation(tokenHash, now, "test");
  return { ...editor, workspaceId: owner.workspaceId, role: "editor" as const };
}

async function budgetFixture(env: Record<string, string> = {}) {
  const repository = new MemoryRepository();
  const now = new Date("2026-12-03T12:00:00.000Z");
  const creator = await createFixtureCreator(repository, now);
  const config = ConfigSchema.parse({
    NODE_ENV: "test",
    AUTHORING_AI_MONTHLY_ATTEMPT_LIMIT: "1",
    ...env,
  });
  return {
    repository,
    creator,
    config,
    now,
    budget: createAuthoringAiExecutionBudget(repository, config),
  };
}

const usageProfile = {
  endpoint: "https://provider.example.test/v1/chat/completions",
  provider: "test-provider",
  model: "test-model",
  billingAccount: "fixture",
  inputTokenLimit: 512,
  pricing: { inputUsdMicrosPerMillion: 1_000_000, outputUsdMicrosPerMillion: 2_000_000 },
};
const meteredEnv = {
  AUTHORING_AI_MODE: "openai_compatible",
  AUTHORING_AI_ENDPOINT: usageProfile.endpoint,
  AUTHORING_AI_PROVIDER_NAME: usageProfile.provider,
  AUTHORING_AI_MODEL: usageProfile.model,
  AUTHORING_AI_MONTHLY_ATTEMPT_LIMIT: "10",
  AUTHORING_AI_MONTHLY_TOKEN_LIMIT: "4608",
  AUTHORING_AI_MONTHLY_USD_MICROS_LIMIT: "8704",
  AUTHORING_AI_PRIMARY_USAGE_PROFILE: JSON.stringify(usageProfile),
};

describe("authoring jobs", () => {
  it.each([
    ["source expiry", "extraction"],
    ["source expiry", "provider request"],
    ["workspace access loss", "extraction"],
    ["workspace access loss", "provider request"],
    ["workspace suspension", "provider request"],
    ["account erasure", "extraction"],
    ["account erasure", "provider request"],
  ] as const)("supersedes a legacy source on %s during %s", async (event, stage) => {
    const { repository, creator, now, budget } = await budgetFixture();
    const editor = await inviteFixtureEditor(repository, creator, now);
    const { id } = await new AuthoringService(repository, true).create(
      editor,
      { sourceType: "pasted_text", sourceName: "Private source", text: sourceText },
      null,
      30,
      now,
    );
    const invalidate = async () => {
      if (event === "source expiry") {
        repository.authoringJobs.get(id)!.expiresAt = now;
      } else if (event === "account erasure") {
        await repository.deleteAccount(editor.userId);
      } else if (event === "workspace suspension") {
        await createPlatformRepository(repository).updateWorkspaceStatus(
          creator.workspaceId,
          "suspended",
        );
      } else {
        await repository.updateWorkspaceMemberRole(creator.workspaceId, editor.userId, "viewer");
      }
    };
    const sent = stage === "provider request";
    const generate = vi.fn(async () => {
      if (sent) await invalidate();
      return rawOutput;
    });
    const worker = new AuthoringWorker(
      repository,
      assistant(generate),
      120_000,
      20_000,
      undefined,
      async (input) => {
        if (!sent) await invalidate();
        return extractSource(input);
      },
      undefined,
      budget,
    );

    await expect(worker.runOnce(now)).resolves.toBe("superseded");
    expect(generate).toHaveBeenCalledTimes(sent ? 1 : 0);
    const job = await repository.getAuthoringJob(creator.workspaceId, id);
    if (event === "account erasure") {
      expect(job).toBeNull();
    } else {
      expect(job?.output).toBeNull();
    }
    expect(await budget.attempts.getMonthlyAttemptUsage(creator.workspaceId, now)).toBe(
      sent ? 1 : 0,
    );
    expect(await repository.countAuthoringJobsSince(creator.workspaceId, now)).toBe(1);
  });

  it.each(["extraction", "provider request"] as const)(
    "supersedes a legacy claim canceled during %s",
    async (stage) => {
      const { repository, creator, now, budget } = await budgetFixture();
      const service = new AuthoringService(repository, true);
      const { id } = await service.create(
        creator,
        { sourceType: "pasted_text", sourceName: "Private source", text: sourceText },
        null,
        30,
        now,
      );
      const cancel = () => service.cancel(creator, id, new Date(now.getTime() + 1));
      const generate = vi.fn(async () => {
        if (stage === "provider request") await cancel();
        return rawOutput;
      });
      const worker = new AuthoringWorker(
        repository,
        assistant(generate),
        120_000,
        20_000,
        undefined,
        async (input) => {
          if (stage === "extraction") await cancel();
          return extractSource(input);
        },
        undefined,
        budget,
      );
      await expect(worker.runOnce(now)).resolves.toBe("superseded");
      const sent = stage === "provider request";
      expect(generate).toHaveBeenCalledTimes(sent ? 1 : 0);
      expect(await budget.attempts.getMonthlyAttemptUsage(creator.workspaceId, now)).toBe(
        sent ? 1 : 0,
      );
      await expect(repository.getAuthoringJob(creator.workspaceId, id)).resolves.toMatchObject({
        status: "failed",
        sourceText: null,
        sourceBlob: null,
        output: null,
        lastError: null,
        canceledAt: new Date(now.getTime() + 1),
      });
    },
  );

  it("settles tokens on invalid content and defers budget-blocked retries before extraction", async () => {
    const { repository, creator, now, budget } = await budgetFixture(meteredEnv);
    const job = await new AuthoringService(repository, true).create(
      creator,
      { sourceType: "pasted_text", sourceName: "Fixture", text: sourceText },
      null,
      30,
      now,
    );
    const fetchProvider = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected provider retry"))
      .mockResolvedValueOnce(
        Response.json(
          {
            choices: [{ message: { content: "{" } }],
            usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
          },
          { headers: { "x-request-id": "req_test_123" } },
        ),
      );
    try {
      const extractor = vi.fn(extractSource);
      const reserve = vi.spyOn(budget.attempts, "reserve");
      const worker = new AuthoringWorker(
        repository,
        new OpenAiCompatibleAuthoringAssistant(
          usageProfile.endpoint,
          undefined,
          usageProfile.model,
          usageProfile.provider,
        ),
        120_000,
        20_000,
        undefined,
        extractor,
        undefined,
        budget,
      );
      await expect(worker.runOnce(now)).resolves.toBe("retry_scheduled");
      const retryAt = new Date(now.getTime() + 3_000);
      await expect(worker.runOnce(retryAt)).resolves.toBe("retry_scheduled");
      const secondRetryAt = new Date(retryAt.getTime() + 61_000);
      await expect(worker.runOnce(secondRetryAt)).resolves.toBe("retry_scheduled");
      expect(fetchProvider).toHaveBeenCalledOnce();
      expect(extractor).toHaveBeenCalledOnce();
      expect(reserve).toHaveBeenCalledOnce();
      const [reconciliation] = await budget.attempts.listUsageForReconciliation({
        month: now,
        billingKey: authoringAiUsageBillingKey(usageProfile),
        limit: 10,
      });
      expect(reconciliation?.providerRequestId).toBe("req_test_123");
      expect(fetchProvider.mock.calls[0]?.[1]?.headers).toMatchObject({
        "x-client-request-id": reconciliation?.attemptId,
      });
      await expect(repository.getAuthoringJob(creator.workspaceId, job.id)).resolves.toMatchObject({
        status: "pending",
        attempts: 1,
      });
      expect(
        (await budget.attempts.summary(new Date(secondRetryAt.getTime() + 1_000)))[0],
      ).toMatchObject({
        operation: "round_source",
        attempts: 1,
        outcomes: { invalid_response: 1 },
        usage: {
          reported: 1,
          inputTokens: "100",
          outputTokens: "20",
          estimatedUsdMicros: "140",
          reservedTokens: "0",
          reservedUsdMicros: "0",
        },
      });
    } finally {
      fetchProvider.mockRestore();
    }
  });

  it("releases an unsent usage hold when final authorization outlasts the lease", async () => {
    const { repository, creator, now, budget } = await budgetFixture(meteredEnv);
    const job = await new AuthoringService(repository, true).create(
      creator,
      { sourceType: "pasted_text", sourceName: "Fixture", text: sourceText },
      null,
      30,
      now,
    );
    const expiresAt = new Date(now.getTime() + 120_000);
    let currentTime = now;
    const beforeSend = vi
      .fn(async () => undefined)
      .mockImplementationOnce(async () => undefined)
      .mockImplementationOnce(async () => {
        currentTime = expiresAt;
      });
    const send = vi.fn(async () => rawOutput);
    await expect(
      executeAuthoringAiAttempt({
        budget,
        claim: {
          workspaceId: creator.workspaceId,
          jobId: job.id,
          operation: "round_source",
          expiresAt,
        },
        currentTime: () => currentTime,
        beforeSend,
        defer: async () => "retry_scheduled" as const,
        route: () => "legacy",
        send,
        validate: (raw) => raw,
      }),
    ).resolves.toEqual({ kind: "blocked", result: "retry_scheduled" });
    expect(beforeSend).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
    expect((await budget.attempts.summary(currentTime))[0]).toMatchObject({
      attempts: 0,
      uncertain: 0,
      outcomes: { canceled: 1 },
      usage: { reservedTokens: "0", reservedUsdMicros: "0" },
    });
  });

  it.each(["attempt budget", "usage budget"] as const)(
    "refunds an unsent attempt when AI is paused while reserving the %s",
    async (limit) => {
      const { repository, creator, config, now, budget } = await budgetFixture(
        limit === "usage budget" ? meteredEnv : {},
      );
      const policy = createAuthoringAiPolicy(repository, config, {
        round_source: true,
        round_brief: false,
        presentation_outline: false,
        presentation_text: false,
        presentation_questions: false,
      });
      const service = new AuthoringService(
        repository,
        true,
        null,
        policy.canGenerate("round_source"),
      );
      const platform = createPlatformRepository(repository);
      const created = await service.create(
        creator,
        { sourceType: "pasted_text", sourceName: "Fixture", text: sourceText },
        null,
        30,
        now,
      );
      const reserve = budget.attempts.reserve.bind(budget.attempts);
      vi.spyOn(budget.attempts, "reserve").mockImplementationOnce(async (input) => {
        const result = await reserve(input);
        expect(result).toBe("reserved");
        await platform.setWorkerControl("authoring-ai", true);
        return result;
      });
      const generate = vi.fn().mockResolvedValue(rawOutput);
      const worker = new AuthoringWorker(
        repository,
        assistant(generate),
        120_000,
        20_000,
        undefined,
        (input) => extractSource(input),
        policy.generationDecision("round_source"),
        budget,
      );

      await expect(worker.runOnce(now)).resolves.toBe("retry_scheduled");
      expect(generate).not.toHaveBeenCalled();
      expect(await policy.canGenerate("round_source")(creator.workspaceId)).toBe(false);
      const held = await repository.getAuthoringJob(creator.workspaceId, created.id);
      expect(held).toMatchObject({ status: "pending", attempts: 0, sourceText });
      const summary = (at: Date) =>
        budget.attempts
          .summary(at)
          .then((rows) => rows.find((row) => row.operation === "round_source"));
      expect(await summary(held!.availableAt)).toMatchObject({
        attempts: 0,
        active: 0,
        outcomes: { canceled: 1 },
        usage: { reservedTokens: "0" },
      });

      await platform.setWorkerControl("authoring-ai", false);
      await expect(worker.runOnce(held!.availableAt)).resolves.toBe("completed");
      expect(generate).toHaveBeenCalledOnce();
      expect(await summary(new Date(held!.availableAt.getTime() + 1000))).toMatchObject({
        attempts: 1,
        active: 0,
        outcomes: { canceled: 1, succeeded: 1 },
        routes: { legacy: 1 },
      });
    },
  );

  it("holds a retry at the attempt budget ceiling without extracting the source again", async () => {
    const { repository, creator, now, budget } = await budgetFixture();
    const service = new AuthoringService(repository, true);
    const created = await service.create(
      creator,
      { sourceType: "pasted_text", sourceName: "Fixture", text: sourceText },
      null,
      30,
      now,
    );
    const generate = vi.fn().mockRejectedValue(new AuthoringAiProviderError("rate_limited"));
    const extractor = vi.fn(extractSource);
    const worker = new AuthoringWorker(
      repository,
      assistant(generate),
      120_000,
      20_000,
      undefined,
      extractor,
      undefined,
      budget,
    );

    await expect(worker.runOnce(now)).resolves.toBe("retry_scheduled");
    const retryAt = new Date(now.getTime() + 3_000);
    await expect(worker.runOnce(retryAt)).resolves.toBe("retry_scheduled");
    expect(generate).toHaveBeenCalledOnce();
    expect(extractor).toHaveBeenCalledOnce();
    await expect(
      repository.getAuthoringJob(creator.workspaceId, created.id),
    ).resolves.toMatchObject({
      status: "pending",
      attempts: 1,
      sourceText,
    });
    expect(
      (await budget.attempts.summary(new Date(retryAt.getTime() + 1000))).find(
        (row) => row.operation === "round_source",
      ),
    ).toMatchObject({
      active: 0,
      attempts: 1,
      outcomes: { rate_limited: 1 },
      routes: { legacy: 1 },
    });
  });

  it.each(["attempt budget", "usage budget"] as const)(
    "does not record a denied attempt when the %s fills during extraction",
    async (limit) => {
      const { repository, creator, now, budget } = await budgetFixture(
        limit === "usage budget" ? meteredEnv : {},
      );
      const created = await new AuthoringService(repository, true).create(
        creator,
        { sourceType: "pasted_text", sourceName: "Fixture", text: sourceText },
        null,
        30,
        now,
      );
      const generate = vi.fn().mockResolvedValue(rawOutput);
      const usage = authoringAiUsageForRoute(budget, "round_source", "legacy");
      if (usage === "unavailable") throw new Error("Expected a configured usage profile");
      const worker = new AuthoringWorker(
        repository,
        assistant(generate),
        120_000,
        20_000,
        undefined,
        async (input) => {
          const attempt = { attemptId: randomUUID(), workspaceId: creator.workspaceId, now };
          expect(
            await budget.attempts.reserve({
              ...attempt,
              jobId: created.id,
              operation: "round_source",
              expiresAt: new Date(now.getTime() + 60_000),
              monthlyLimit: budget.monthlyLimit,
              concurrentLimit: budget.concurrentLimit,
              usage,
            }),
          ).toBe("reserved");
          await budget.attempts.finish({ ...attempt, outcome: "succeeded", route: "legacy" });
          return extractSource(input);
        },
        undefined,
        budget,
      );

      await expect(worker.runOnce(now)).resolves.toBe("retry_scheduled");
      expect(generate).not.toHaveBeenCalled();
      const [row] = await budget.attempts.summary(new Date(now.getTime() + 1_000));
      expect(row?.attempts).toBe(1);
      expect(row?.outcomes).toEqual({ succeeded: 1 });
      await expect(
        repository.getAuthoringJob(creator.workspaceId, created.id),
      ).resolves.toMatchObject({
        status: "pending",
        attempts: 0,
        sourceText,
      });
    },
  );

  it.each(["primary authorization revoked", "primary HTTP failure"] as const)(
    "routes one provider request per attempt after %s",
    async (scenario) => {
      const { repository, creator, registry, reviewer, primary, standby, config } =
        await createConfiguredAuthoringFixture();
      const { round, policy } = configureAuthoringAiProviders(repository, config);
      const service = new AuthoringService(
        repository,
        true,
        null,
        policy.canGenerate("round_source"),
      );
      const now = new Date("2026-09-17T12:00:00.000Z");
      const job = await service.create(
        creator,
        {
          sourceType: "pasted_text",
          sourceName: "Synthetic source",
          text: sourceText,
        },
        null,
        30,
        now,
      );
      const useStandby = scenario === "primary authorization revoked";
      const worker = new AuthoringWorker(
        repository,
        round.primary,
        60_000,
        20_000,
        undefined,
        async (input) => {
          if (useStandby) {
            const revoked = await registry.revoke({
              ...reviewer,
              id: primary.id,
              revision: primary.revision,
              expectedVersion: 3,
            });
            expect(revoked?.status).toBe("revoked");
          }
          return extractSource(input);
        },
        policy.workerDecision("round_source", round.fallback),
      );
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () =>
          useStandby
            ? Response.json({ choices: [{ message: { content: JSON.stringify(rawOutput) } }] })
            : new Response(null, { status: 503 }),
        );
      try {
        await expect(worker.runOnce(now)).resolves.toBe(
          useStandby ? "completed" : "retry_scheduled",
        );
        expect(fetch).toHaveBeenCalledOnce();
        expect(fetch).toHaveBeenCalledWith(
          useStandby ? standby.endpoint : primary.endpoint,
          expect.objectContaining({
            headers: expect.objectContaining({
              authorization: useStandby
                ? "Bearer fixture-standby-token"
                : "Bearer fixture-main-token",
            }),
          }),
        );
        if (useStandby) {
          expect(
            (await repository.getAuthoringJob(creator.workspaceId, job.id))?.output,
          ).toMatchObject({
            provider: standby.provider,
            model: standby.model,
            modelVersion: standby.modelVersion,
          });
        }
      } finally {
        fetch.mockRestore();
      }
    },
  );

  it("preserves a queued Round while its only credentialed provider is paused", async () => {
    const { repository, creator, standby, config } = await createConfiguredAuthoringFixture({
      withPrimaryCredential: false,
    });
    const active = configureAuthoringAiProviders(repository, config);
    const service = new AuthoringService(
      repository,
      true,
      null,
      active.policy.canGenerate("round_source"),
    );
    const now = new Date("2026-09-17T12:00:00.000Z");
    const job = await service.create(
      creator,
      { sourceType: "pasted_text", sourceName: "Queued source", text: sourceText },
      null,
      30,
      now,
    );

    const paused = configureAuthoringAiProviders(repository, {
      ...config,
      AUTHORING_AI_FALLBACK_PROVIDER_PROFILE: { ...standby, status: "paused" },
    });
    function worker({ round, policy }: typeof active) {
      return new AuthoringWorker(
        repository,
        round.primary,
        60_000,
        20_000,
        undefined,
        extractSource,
        policy.workerDecision("round_source", round.fallback),
      );
    }

    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        Response.json({ choices: [{ message: { content: JSON.stringify(rawOutput) } }] }),
      );
    try {
      await expect(worker(paused).runOnce(now)).resolves.toBe("retry_scheduled");
      expect(fetch).not.toHaveBeenCalled();
      const deferred = await repository.getAuthoringJob(creator.workspaceId, job.id);
      expect(deferred).toMatchObject({
        status: "pending",
        attempts: 0,
        sourceText,
        lastError: null,
      });

      await expect(worker(active).runOnce(deferred!.availableAt)).resolves.toBe("completed");
      expect(fetch).toHaveBeenCalledOnce();
      expect(fetch).toHaveBeenCalledWith(
        standby.endpoint,
        expect.objectContaining({
          headers: expect.objectContaining({ authorization: "Bearer fixture-standby-token" }),
        }),
      );
      await expect(repository.getAuthoringJob(creator.workspaceId, job.id)).resolves.toMatchObject({
        status: "ready",
        attempts: 1,
        sourceText: null,
        output: { provider: standby.provider, model: standby.model },
      });
    } finally {
      fetch.mockRestore();
    }
  });

  it("extracts a private source, creates a validated proposal, clears source data, and applies a draft", async () => {
    const { repository, creator, now } = await budgetFixture();
    const service = new AuthoringService(repository, true);
    const created = await service.create(
      creator,
      { sourceType: "pasted_text", sourceName: "Safety source", text: sourceText },
      100,
      365,
      now,
    );
    const generate = vi.fn().mockResolvedValue(rawOutput);
    const worker = new AuthoringWorker(
      repository,
      assistant(generate),
      60_000,
      20_000,
      undefined,
      (input) => extractSource(input),
    );

    await expect(worker.runOnce(new Date(now.getTime() + 1_000))).resolves.toBe("completed");
    expect(generate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ sourceName: "Safety source" }),
    );
    const ready = await repository.getAuthoringJob(creator.workspaceId, created.id);
    expect(ready).toMatchObject({
      status: "ready",
      attempts: 1,
      sourceText: null,
      sourceBlob: null,
    });
    expect(ready?.output?.citations).toHaveLength(2);

    const applyAt = new Date(now.getTime() + 2_000);
    const quiz = await service.apply(creator, created.id, undefined, applyAt);
    expect(quiz).toMatchObject({ status: "draft", currentVersionId: null, tags: ["ai-assisted"] });
    expect(quiz.draft.questions).toHaveLength(2);
    expect(quiz.draft.questions[0]?.id).not.toBe(ready?.output?.checkpointSet.questions[0]?.id);
    expect(quiz.draft.questions[0]?.sourceCitations?.[0]).toMatchObject({
      sourceName: "Safety source",
      locator: "paragraph 1",
    });
    const retried = await service.apply(creator, created.id, "Ignored retry title", applyAt);
    expect(retried.id).toBe(quiz.id);
    expect(repository.quizzes.size).toBe(1);
  });

  it("passes the selected output locale and preserves source wording in review evidence", async () => {
    const { repository, creator, now } = await budgetFixture();
    const service = new AuthoringService(repository, true);
    const sourceName = "Safety source";
    const sourceDigest = createHash("sha256").update(sourceText).digest("hex");
    const { job } = await service.admit(
      creator,
      {
        requestId: randomUUID(),
        sourceType: "pasted_text",
        sourceName,
        text: sourceText,
        outputLocale: "fr",
      },
      100,
      365,
      { now },
    );
    const localized = {
      ...rawOutput,
      title: "Révision de l’isolement",
      description: "Vérifier le principe de séparation.",
      main: {
        ...rawOutput.main,
        prompt: "Qu’est-ce qui sépare les personnes de l’énergie dangereuse?",
        explanation: "L’isolement crée une séparation physique.",
        choices: [
          {
            ...rawOutput.main.choices[0],
            label: "L’isolement",
            rationale: "Il sépare les personnes.",
          },
          {
            ...rawOutput.main.choices[1],
            label: "Un rappel",
            rationale: "Il ne crée aucune séparation.",
          },
        ],
      },
      recheck: {
        ...rawOutput.recheck,
        prompt: "L’isolement physique contrôle-t-il l’exposition à l’énergie dangereuse?",
        explanation: "La source décrit cette mesure de contrôle.",
        choices: [
          { ...rawOutput.recheck.choices[0], label: "Vrai", rationale: "Cela reprend la source." },
          {
            ...rawOutput.recheck.choices[1],
            label: "Faux",
            rationale: "La source décrit l’isolement.",
          },
        ],
      },
    };
    const generate = vi.fn().mockResolvedValue(localized);
    const worker = new AuthoringWorker(
      repository,
      assistant(generate),
      60_000,
      20_000,
      undefined,
      (input) => extractSource(input),
    );

    await expect(worker.runOnce(now)).resolves.toBe("completed");
    expect(generate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        sourceName,
        sections: [{ locator: "paragraph 1", text: sourceText }],
      }),
      undefined,
      "fr",
    );
    const ready = (await repository.getAuthoringJob(creator.workspaceId, job.id))!;
    const evidence = { sourceName, sourceDigest, ...rawOutput.citations[0] };
    const main = expect.objectContaining({
      prompt: localized.main.prompt,
      explanation: localized.main.explanation,
      conceptKeys: ["isolation"],
      sourceCitations: [evidence],
      choices: [
        expect.objectContaining({ label: "L’isolement", feedback: "Il sépare les personnes." }),
        expect.objectContaining({
          label: "Un rappel",
          misconceptionKey: "communication-is-control",
        }),
      ],
    });
    const recheck = expect.objectContaining({
      prompt: localized.recheck.prompt,
      explanation: localized.recheck.explanation,
      sourceCitations: [evidence],
    });
    const round = await service.apply(creator, job.id, undefined, now);
    expect(round.draft).toMatchObject({ title: localized.title, questions: [main, recheck] });
    const { draft: pack } = sourceRecoveryPackProposal(ready).proposal;
    expect(pack).toMatchObject({ title: localized.title, diagnostic: main, recheck });

    const [sourceTitle, sourceBody] = sourceText.split(". ");
    expect(ready.output?.contentSlideProposals).toMatchObject([
      {
        title: `${sourceTitle}.`,
        body: sourceBody,
        citations: [{ locator: "paragraph 1", excerpt: `${sourceTitle}.` }],
      },
    ]);
    expect(pack.interventions[0]).toMatchObject({
      title: `${sourceTitle}.`,
      body: `${sourceTitle}.\n\n${sourceBody}`,
      citations: [{ ...evidence, excerpt: `${sourceTitle}.` }],
    });
  });

  it.each([
    { name: "localized", outputLocale: "fr", lastSlide: 9, intervention: "Close the valve." },
    {
      name: "legacy",
      outputLocale: undefined,
      lastSlide: 8,
      intervention: "La vanne isole la source d’énergie.",
    },
  ] as const)("converts a $name job citing a section beyond the slide limit", async (scenario) => {
    const { repository, creator, now } = await budgetFixture();
    const service = new AuthoringService(repository, true);
    const sections = Array.from({ length: 8 }, (_, index) => `Safety note ${index + 1}.`);
    const citedParagraph = "Close the valve.";
    const citedSection = { locator: "paragraph 9", excerpt: "valve" };
    const generated = {
      ...rawOutput,
      citations: [{ locator: "paragraph 1", excerpt: sections[0] }, citedSection],
      main: {
        ...rawOutput.main,
        explanation: "La vanne isole la source d’énergie.",
        citationIndexes: [1, 0],
      },
    };
    const { job } = await service.admit(
      creator,
      {
        requestId: randomUUID(),
        sourceType: "pasted_text",
        sourceName: "Safety source",
        text: [...sections, citedParagraph].join("\n\n"),
        ...(scenario.outputLocale ? { outputLocale: scenario.outputLocale } : {}),
      },
      100,
      365,
      { now },
    );
    const worker = new AuthoringWorker(
      repository,
      assistant(vi.fn().mockResolvedValue(generated)),
      60_000,
      20_000,
      undefined,
      (input) => extractSource(input),
    );

    await expect(worker.runOnce(now)).resolves.toBe("completed");
    const ready = (await repository.getAuthoringJob(creator.workspaceId, job.id))!;
    expect(ready.sourceText).toBeNull();
    const { proposal } = sourceRecoveryPackProposal(ready);
    expect(proposal.draft.diagnostic.sourceCitations?.[0]).toMatchObject(citedSection);
    expect(proposal.draft.interventions[0]?.body).toBe(scenario.intervention);
    const readyWithoutLocale = { ...ready };
    delete readyWithoutLocale.outputLocale;
    expect(sourceRecoveryPackProposal(readyWithoutLocale).proposal).toEqual(proposal);
    expect(
      ready.output?.contentSlideProposals?.map((slide) => slide.citations[0]?.locator),
    ).toEqual(
      [...Array.from({ length: 7 }, (_, index) => index + 1), scenario.lastSlide].map(
        (index) => `paragraph ${index}`,
      ),
    );
  });

  it("enforces the monthly allowance before storing another source", async () => {
    const { repository, creator, now } = await budgetFixture();
    const service = new AuthoringService(repository, true);
    await service.create(
      creator,
      { sourceType: "pasted_text", sourceName: "First", text: sourceText },
      1,
      30,
      now,
    );
    await expect(
      service.create(
        creator,
        { sourceType: "pasted_text", sourceName: "Second", text: sourceText },
        1,
        30,
        now,
      ),
    ).rejects.toEqual(
      expect.objectContaining<Partial<AuthoringError>>({ code: "AUTHORING_LIMIT" }),
    );
  });

  it("enforces the monthly allowance atomically across concurrent requests", async () => {
    const { repository, creator, now } = await budgetFixture();
    const service = new AuthoringService(repository, true);
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, index) =>
        service.create(
          creator,
          { sourceType: "pasted_text", sourceName: `Concurrent ${index}`, text: sourceText },
          3,
          30,
          now,
        ),
      ),
    );

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(3);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(5);
    expect(repository.authoringJobs.size).toBe(3);
  });

  it.each(["extraction", "the final policy check"] as const)(
    "skips provider dispatch when a keyed source job is erased during %s",
    async (stage) => {
      const { repository, creator, now } = await budgetFixture();
      const job = await new AuthoringService(repository, true).create(
        creator,
        {
          requestId: randomUUID(),
          sourceType: "pasted_text",
          sourceName: "Private source",
          text: sourceText,
        },
        null,
        30,
        now,
      );
      const generate = vi.fn().mockResolvedValue(rawOutput);
      const erase = () => repository.deleteAccount(creator.userId);
      const generationDecision =
        stage === "the final policy check"
          ? vi
              .fn(async () => "allowed" as const)
              .mockResolvedValueOnce("allowed")
              .mockImplementationOnce(async () => {
                await erase();
                return "allowed";
              })
          : undefined;
      const worker = new AuthoringWorker(
        repository,
        assistant(generate),
        120_000,
        20_000,
        undefined,
        async (source) => {
          if (stage === "extraction") await erase();
          return extractSource(source);
        },
        generationDecision,
      );

      await expect(worker.runOnce(now)).resolves.toBe("superseded");
      expect(generate).not.toHaveBeenCalled();
      await expect(repository.getAuthoringJob(creator.workspaceId, job.id)).resolves.toBeNull();
    },
  );

  it("prevents an expired worker lease from overwriting a newer claim", async () => {
    const { repository, creator, now: initial } = await budgetFixture();
    const service = new AuthoringService(repository, true);
    const created = await service.create(
      creator,
      { sourceType: "pasted_text", sourceName: "Lease source", text: sourceText },
      null,
      30,
      initial,
    );
    let signalStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    let releaseStale!: () => void;
    const staleRelease = new Promise<void>((resolve) => {
      releaseStale = resolve;
    });
    const staleWorker = new AuthoringWorker(
      repository,
      assistant(async () => {
        signalStarted();
        await staleRelease;
        return { ...rawOutput, title: "Stale output" };
      }),
      1_000,
      20_000,
      undefined,
      (input) => extractSource(input),
    );
    const staleRun = staleWorker.runOnce(new Date(initial.getTime() + 1));
    await started;

    const currentWorker = new AuthoringWorker(
      repository,
      assistant(vi.fn().mockResolvedValue({ ...rawOutput, title: "Current output" })),
      1_000,
      20_000,
      undefined,
      (input) => extractSource(input),
    );
    await expect(currentWorker.runOnce(new Date(initial.getTime() + 1_002))).resolves.toBe(
      "completed",
    );
    releaseStale();
    await expect(staleRun).resolves.toBe("superseded");
    await expect(
      repository.getAuthoringJob(creator.workspaceId, created.id),
    ).resolves.toMatchObject({
      status: "ready",
      attempts: 2,
      output: { checkpointSet: { title: "Current output" } },
    });
  });

  it.each([
    ["claim denial", "AI generation is unavailable for this workspace"],
    ["revocation during extraction", "AI generation is unavailable for this workspace"],
    ["policy read failure", "AI generation is temporarily unavailable"],
  ] as const)("blocks Round generation on %s", async (scenario, lastError) => {
    const { repository, creator, now } = await budgetFixture();
    const service = new AuthoringService(repository, true);
    const created = await service.create(
      creator,
      { sourceType: "pasted_text", sourceName: "Queued source", text: sourceText },
      null,
      30,
      now,
    );
    let allowed = scenario !== "claim denial";
    const generationDecision = vi.fn<
      (workspaceId: string) => Promise<AuthoringAiGenerationDecision>
    >(async () => {
      if (scenario === "policy read failure") throw new Error("PRIVATE policy failure");
      return allowed ? "allowed" : "denied";
    });
    const extractor = vi.fn<typeof extractSource>(async (input) => {
      allowed = false;
      return extractSource(input);
    });
    const generate = vi.fn().mockResolvedValue(rawOutput);
    const worker = new AuthoringWorker(
      repository,
      assistant(generate),
      60_000,
      20_000,
      undefined,
      extractor,
      generationDecision,
    );

    const retry = scenario === "policy read failure";
    const rechecked = scenario === "revocation during extraction";
    await expect(worker.runOnce(now)).resolves.toBe(retry ? "retry_scheduled" : "failed");
    expect(generationDecision.mock.calls).toEqual(
      rechecked ? [[creator.workspaceId], [creator.workspaceId]] : [[creator.workspaceId]],
    );
    expect(extractor).toHaveBeenCalledTimes(rechecked ? 1 : 0);
    expect(generate).not.toHaveBeenCalled();
    await expect(
      repository.getAuthoringJob(creator.workspaceId, created.id),
    ).resolves.toMatchObject({
      status: retry ? "pending" : "failed",
      lastError,
      sourceText: retry ? sourceText : null,
      output: null,
    });
  });

  it.each([true, false])(
    "preserves an accepted job on an operator pause (before extraction: %s)",
    async (pausedBeforeExtraction) => {
      const { repository, creator, now } = await budgetFixture();
      const service = new AuthoringService(repository, true);
      const created = await service.create(
        creator,
        { sourceType: "pasted_text", sourceName: "Queued source", text: sourceText },
        null,
        30,
        now,
      );
      const generate = vi.fn().mockResolvedValue(rawOutput);
      let paused = pausedBeforeExtraction;
      let pauseOnExtract = !pausedBeforeExtraction;
      const extractor = vi.fn<typeof extractSource>(async (input) => {
        if (pauseOnExtract) paused = true;
        return extractSource(input);
      });
      const worker = new AuthoringWorker(
        repository,
        assistant(generate),
        60_000,
        20_000,
        undefined,
        extractor,
        async () => (paused ? "paused" : "allowed"),
      );
      expect(await worker.runOnce(now)).toBe("retry_scheduled");
      expect(generate).not.toHaveBeenCalled();
      expect(extractor).toHaveBeenCalledTimes(pausedBeforeExtraction ? 0 : 1);
      const deferred = await repository.getAuthoringJob(creator.workspaceId, created.id);
      expect(deferred).toMatchObject({
        status: "pending",
        attempts: 0,
        sourceText,
        lastError: null,
      });
      paused = false;
      pauseOnExtract = false;
      expect(await worker.runOnce(deferred!.availableAt)).toBe("completed");
      expect(generate).toHaveBeenCalledTimes(1);
      expect(await repository.getAuthoringJob(creator.workspaceId, created.id)).toMatchObject({
        status: "ready",
        attempts: 1,
      });
    },
  );

  it("retries provider failures three times but fails extraction immediately", async () => {
    const { repository, creator, now: initial } = await budgetFixture();
    const service = new AuthoringService(repository, true);
    const generated = await service.create(
      creator,
      { sourceType: "pasted_text", sourceName: "Retry source", text: sourceText },
      null,
      30,
      initial,
    );
    const worker = new AuthoringWorker(
      repository,
      assistant(vi.fn().mockRejectedValue(new Error("Provider unavailable"))),
      60_000,
      20_000,
      undefined,
      (input) => extractSource(input),
    );
    await expect(worker.runOnce(initial)).resolves.toBe("retry_scheduled");
    await expect(worker.runOnce(new Date(initial.getTime() + 3_000))).resolves.toBe(
      "retry_scheduled",
    );
    await expect(worker.runOnce(new Date(initial.getTime() + 8_000))).resolves.toBe("failed");
    await expect(
      repository.getAuthoringJob(creator.workspaceId, generated.id),
    ).resolves.toMatchObject({ status: "failed", attempts: 3, sourceText: null });

    const extractionJob = await service.create(
      creator,
      { sourceType: "pasted_text", sourceName: "Unreadable", text: sourceText },
      null,
      30,
      new Date(initial.getTime() + 10_000),
    );
    const generate = vi.fn().mockResolvedValue(rawOutput);
    const extractionWorker = new AuthoringWorker(
      repository,
      assistant(generate),
      60_000,
      20_000,
      undefined,
      async () => {
        throw new Error("No readable source text was found");
      },
    );
    await expect(extractionWorker.runOnce(new Date(initial.getTime() + 10_000))).resolves.toBe(
      "failed",
    );
    expect(generate).not.toHaveBeenCalled();
    await expect(
      repository.getAuthoringJob(creator.workspaceId, extractionJob.id),
    ).resolves.toMatchObject({ status: "failed", attempts: 1, sourceText: null });
  });
});
