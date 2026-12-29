import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION,
  PresentationDraftSchema,
  QuizContentSchema,
  aiCreationIntentAccept,
  createReviewedBriefPresentationScene,
  privatePresentationTemplateFillMaxLength,
  roundBriefExcerptLimits,
  roundBriefGoogleProvider,
  roundBriefLimits,
  roundBriefProviderHeader,
  roundQuestionRevisionLimits,
  roundQuestionProposalReviewAccept,
  sourceIdeaBoardBriefProposalReviewAccept as boardAccept,
  sourcePresentationBriefProposalReviewAccept as presentationAccept,
  sourceSurveyBriefProposalReviewAccept as surveyAccept,
  type CreateSourcePresentationBriefDraft,
  type PresentationSceneDraft,
  type RoundBriefInputs,
  type RoundBriefJob,
  type RoundTemplateSeedMode,
} from "@openround/contracts";
import {
  AuthoringAiCloudSettingsService,
  fingerprintAuthoringAiProvider,
  managedAuthoringAiProfile,
} from "@openround/control-plane";
import { cloudAiProviderPreset } from "@openround/control-plane/cloud-ai-provider-presets";
import {
  createAuthoringAiAttemptRepository,
  createAuthoringAiCloudSettingsRepository,
  createAuthoringAiRegistryRepository,
  createPlatformRepository,
  createPresentationRepository,
  createRoundBriefJobRepository,
  MemoryRepository,
  type PresentationRecord,
} from "@openround/db";
import { buildApp } from "../src/app.js";
import { AUTHORING_AI_PAUSE_RETRY_MS } from "../src/authoring-ai-policy.js";
import { MemorySessionCache } from "../src/cache.js";
import { ConfigSchema } from "../src/config.js";
import { presentationParticipantBlock } from "../src/presentation-session-projections.js";
import { projectPresentationReview } from "../src/presentation-sharing-projection.js";
import { previewRoundBriefCatalog } from "../src/round-brief-catalog.js";
import { hashToken } from "../src/security.js";
import { signInFromVerificationResponse } from "./support/email-auth.js";

const path = "/v1/authoring/round-brief/generation";
const endpoint = "http://127.0.0.1:11434/v1/chat/completions";
const prompt = "Draft a 15-minute Round about comparing equivalent fractions.";
const language = "en-CA";
const excerpts = [
  { id: "page-2", locator: "page 2", text: "Two quarters equal one half.\n  Keep this spacing." },
];
const revisionPrompt = "Keep the topic and make the Round a ten-minute partner activity.";
const receiptPattern = /^\d{13}\.[a-f0-9]{64}$/u;
const output = {
  brief: {
    title: "Comparing equivalent fractions",
    audience: "Workshop participants",
    durationMinutes: 15,
    language,
    style: "Collaborative",
    objective: "Compare different expressions of equal fractions.",
    assumptions: ["Participants can identify a denominator."],
  },
  summary: [
    {
      text: "The example compares quarters and halves.",
      citations: [{ sourceId: "page-2", quote: "Two quarters equal one half." }],
    },
  ],
};
let app: FastifyInstance | undefined;

function providerResponse(value: unknown) {
  return Response.json({
    done: true,
    message: { content: JSON.stringify(value) },
    prompt_eval_count: 240,
    eval_count: 98,
  });
}

function cloudProviderResponse(value: unknown) {
  return Response.json({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify(value) } }],
    usage: { prompt_tokens: 240, completion_tokens: 98, total_tokens: 338 },
  });
}

function historyFrom(response: LightMyRequestResponse, priorPrompt = prompt) {
  expect(response.statusCode, response.body).toBe(200);
  const job = response.json<RoundBriefJob>();
  expect(job.status, response.body).toBe("ready");
  const { brief, historyReceipt = "" } = job.result!;
  expect(historyReceipt).toMatch(receiptPattern);
  return { prompt: priorPrompt, brief, receipt: historyReceipt };
}

function expectStale(response: LightMyRequestResponse) {
  expect(response.statusCode, response.body).toBe(422);
  expect(response.headers["cache-control"]).toBe("private, no-store");
  expect(response.json()).toEqual({
    error: {
      code: "ROUND_BRIEF_HISTORY_STALE",
      message: "The previous Round brief is no longer available for revision",
      requestId: expect.any(String),
    },
  });
}

function generationUrl(userId: string, workspaceId: string) {
  return `${path}?${new URLSearchParams({ expectedActorId: userId, expectedWorkspaceId: workspaceId })}`;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function fixture(overrides: Record<string, string> = {}, workspaceId = randomUUID()) {
  const repository = new MemoryRepository({ initialWorkspaceId: workspaceId });
  const provider = vi.fn<typeof fetch>(async () => providerResponse(output));
  vi.stubGlobal("fetch", provider);
  const environment = {
    NODE_ENV: "test",
    OPENROUND_DEPLOYMENT_ENVIRONMENT: "development",
    ALLOW_IN_MEMORY: "true",
    COMMUNITY_MODE: "false",
    ROUND_BRIEF_LOCAL_GENERATION: "true",
    AUTHORING_AI_MODE: "openai_compatible",
    AUTHORING_AI_ENDPOINT: endpoint,
    AUTHORING_AI_MODEL: "qwen3:8b",
    AUTHORING_AI_PROVIDER_NAME: "ollama",
    FEATURE_UX_BETA: "true",
    FEATURE_BUILDER_V2: "true",
    UX_BETA_WORKSPACE_ALLOWLIST: workspaceId,
    LOG_LEVEL: "silent",
    ...overrides,
  };
  let config = ConfigSchema.parse(environment);
  async function startServer() {
    const result = await buildApp(config, {
      repository,
      cache: new MemorySessionCache(),
      mailer: {
        sendAccountVerification: vi.fn().mockResolvedValue(undefined),
        sendSignInPin: vi.fn().mockResolvedValue(undefined),
        sendWorkspaceInvitation: vi.fn().mockResolvedValue(undefined),
      },
    });
    app = result.app;
    return result;
  }
  let runtime = await startServer();
  async function restart(nextEnvironment?: Record<string, string>) {
    await runtime.app.close();
    if (nextEnvironment) config = ConfigSchema.parse({ ...environment, ...nextEnvironment });
    runtime = await startServer();
  }
  let ownerCount = 0;
  async function signIn() {
    const server = runtime.app;
    const email = `round-brief-owner-${++ownerCount}@example.com`;
    const registration = await server.inject({
      method: "POST",
      url: "/v1/auth/magic-link",
      payload: { email, segment: "workplace", acceptPolicies: true },
    });
    const signedIn = await signInFromVerificationResponse(server, registration, email);
    const headers = { cookie: String(signedIn.headers["set-cookie"]).split(";")[0]! };
    const me = await server.inject({ url: "/v1/auth/me", headers });
    expect(me.statusCode, me.body).toBe(200);
    const { creator } = me.json<{ creator: { userId: string; workspaceId: string } }>();
    return { ...creator, headers, url: generationUrl(creator.userId, creator.workspaceId) };
  }
  const owner = await signIn();
  async function newOwnerSession() {
    const token = randomUUID();
    await repository.createCreatorSession({
      id: randomUUID(),
      userId: owner.userId,
      activeWorkspaceId: owner.workspaceId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 60_000),
    });
    return { ...owner, headers: { cookie: `${config.COOKIE_NAME}=${token}` } };
  }
  const status = (actor = owner) => runtime.app.inject({ url: actor.url, headers: actor.headers });
  const submit = (
    payload: Record<string, unknown> = { prompt, language, excerpts },
    actor = owner,
    accept = roundQuestionProposalReviewAccept,
  ) =>
    runtime.app.inject({
      method: "POST",
      url: actor.url,
      headers: { ...actor.headers, accept },
      payload: { requestId: randomUUID(), ...payload },
    });
  const job = (
    id: string,
    actor = owner,
    cancel = false,
    accept = roundQuestionProposalReviewAccept,
  ) =>
    runtime.app.inject({
      method: cancel ? "POST" : "GET",
      url: actor.url.replace(path, `${path}/${id}${cancel ? "/cancel" : ""}`),
      headers: { ...actor.headers, accept },
    });
  const apply = (id: string, payload: Record<string, unknown>, actor = owner) =>
    runtime.app.inject({
      method: "POST",
      url: actor.url.replace(path, `${path}/${id}/apply`),
      headers: actor.headers,
      payload,
    });
  const runOnce = (now?: Date) => runtime.roundBrief.runOnce(now);
  const generate = async (payload?: Record<string, unknown>, actor = owner) => {
    const response = await submit(payload, actor);
    if (response.statusCode !== 202) return response;
    await runOnce();
    return job(response.json<RoundBriefJob>().id, actor);
  };
  return {
    get server() {
      return runtime.app;
    },
    repository,
    get config() {
      return config;
    },
    provider,
    owner,
    signIn,
    newOwnerSession,
    status,
    submit,
    job,
    apply,
    runOnce,
    generate,
    restart,
  };
}

async function createFixtureOperator(platform: ReturnType<typeof createPlatformRepository>) {
  const operator = await platform.provisionOperator({
    issuer: "https://admin.example.test",
    subject: randomUUID(),
    name: "Fixture operator",
    role: "founder",
    active: true,
    capabilities: [],
  });
  const now = new Date();
  const tokenHash = randomUUID();
  const session = {
    id: randomUUID(),
    operatorId: operator.id,
    tokenHash,
    createdAt: now,
    authenticatedAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + 60_000),
    revokedAt: null,
  };
  await platform.createOperatorSession(session);
  return { operator, session, tokenHash };
}

async function qualifyManagedCloud(runtime: Awaited<ReturnType<typeof fixture>>) {
  const { repository, config } = runtime;
  const platform = createPlatformRepository(repository);
  const registry = createAuthoringAiRegistryRepository(repository);
  const storage = createAuthoringAiCloudSettingsRepository(repository);
  const service = new AuthoringAiCloudSettingsService(
    storage,
    registry,
    platform,
    config.AUTHORING_AI_SETTINGS_CREDENTIAL_KEY,
  );
  const [tester, approver] = await Promise.all([
    createFixtureOperator(platform),
    createFixtureOperator(platform),
  ]);
  const preset = cloudAiProviderPreset("gemini")!;
  const reason = "Qualify a synthetic provider revision";
  const save = {
    action: "save",
    provider: preset.id,
    model: preset.models[0].id,
    reason,
  } as const;
  const saved = await service.command(
    tester,
    { ...save, expectedVersion: 0, apiKey: "synthetic-test-key" },
    randomUUID(),
  );
  const profile = managedAuthoringAiProfile((await storage.get()).pending!, "round")!;
  const registryAction = {
    id: profile.id,
    revision: profile.revision,
    reason,
  };
  await registry.recordTest({
    ...registryAction,
    requestId: randomUUID(),
    actorId: tester.operator.id,
    expectedVersion: 1,
    result: "passed",
  });
  await registry.approve({
    ...registryAction,
    requestId: randomUUID(),
    actorId: approver.operator.id,
    expectedVersion: 2,
  });
  const activate = (expectedVersion: number) =>
    service.command(approver, { action: "activate", expectedVersion, reason }, randomUUID());
  const active = await activate(saved.version);
  return {
    platform,
    reviewed: {
      ...runtime.owner,
      headers: {
        ...runtime.owner.headers,
        [roundBriefProviderHeader]: fingerprintAuthoringAiProvider(profile),
      },
    },
    async setZeroLimit(
      limit: "monthlyAttemptLimit" | "monthlyTokenLimit" | "monthlyUsdMicrosLimit",
    ) {
      const pending = await service.command(
        tester,
        { ...save, expectedVersion: active.version, [limit]: 0 },
        randomUUID(),
      );
      await activate(pending.version);
    },
    revoke: () =>
      registry.revoke({
        ...registryAction,
        requestId: randomUUID(),
        actorId: approver.operator.id,
        expectedVersion: 3,
      }),
  };
}

describe("local development with Google Gemini", () => {
  it("requires the approved route and fresh Gemini disclosure before dispatching", async () => {
    const runtime = await fixture();
    const { repository, provider, owner, status, submit, runOnce, job, restart } = runtime;
    const ollamaJob = await submit();
    expect(ollamaJob.statusCode, ollamaJob.body).toBe(202);

    await restart({
      AUTHORING_AI_MODE: "local_gemini_default",
      AUTHORING_AI_ENDPOINT: "",
      AUTHORING_AI_MODEL: "operator-configured",
      AUTHORING_AI_PROVIDER_NAME: "operator",
      LOCAL_GEMINI_ENABLED: "true",
      AUTHORING_AI_CREDENTIALS: '{"gemini-local":{"version":"1","apiKey":"synthetic-key"}}',
    });
    const profile = runtime.config.AUTHORING_AI_PROVIDER_PROFILE!;
    const registry = createAuthoringAiRegistryRepository(repository);
    const action = {
      id: profile.id,
      revision: profile.revision,
      actorId: "synthetic-tester",
      reason: "Verify the configured Gemini profile",
      requestId: "gemini-qualification",
    };
    const disclosed = {
      ...owner,
      headers: { ...owner.headers, [roundBriefProviderHeader]: roundBriefGoogleProvider },
    };
    expect((await status()).json()).toEqual({ enabled: false, provider: roundBriefGoogleProvider });
    const oldRequestId = ollamaJob.json<RoundBriefJob>().id;
    const retry = await submit({ prompt, language, excerpts, requestId: oldRequestId });
    expect(retry.statusCode, retry.body).toBe(202);
    expect(retry.json<RoundBriefJob>().id).toBe(oldRequestId);
    expect((await submit(undefined, disclosed)).statusCode).not.toBe(202);
    expect(provider).not.toHaveBeenCalled();

    await registry.register({
      ...action,
      profile,
      fingerprint: fingerprintAuthoringAiProvider(profile),
    });
    await registry.recordTest({ ...action, expectedVersion: 1, result: "passed" });
    await registry.approve({ ...action, actorId: "synthetic-approver", expectedVersion: 2 });

    expect((await status()).json()).toEqual({ enabled: true, provider: roundBriefGoogleProvider });
    expect(await runOnce()).toBe("failed");
    expect((await job(ollamaJob.json<RoundBriefJob>().id)).json<RoundBriefJob>().status).toBe(
      "failed",
    );
    expect((await submit()).statusCode).not.toBe(202);
    expect(provider).not.toHaveBeenCalled();
    const admitted = await submit(undefined, disclosed);
    expect(admitted.statusCode, admitted.body).toBe(202);
    const { id } = admitted.json<RoundBriefJob>();
    provider.mockResolvedValueOnce(cloudProviderResponse(output));
    expect(await runOnce()).toBe("completed");
    expect((await job(id)).json<RoundBriefJob>().status).toBe("ready");
    expect(provider).toHaveBeenCalledExactlyOnceWith(profile.endpoint, expect.anything());

    const queued = await submit(undefined, disclosed);
    expect(queued.statusCode, queued.body).toBe(202);
    await registry.revoke({ ...action, actorId: "synthetic-approver", expectedVersion: 3 });
    expect(await runOnce()).toBe("retry_scheduled");
    expect(provider).toHaveBeenCalledTimes(1);
  });
});

describe("managed cloud Create with AI", () => {
  it("routes a reviewed Survey to its assigned model and enforces a per-workspace attempt cap", async () => {
    const key = randomBytes(32).toString("base64");
    const workspaceId = randomUUID();
    const runtime = await fixture(
      {
        AUTHORING_AI_MODE: "disabled",
        ROUND_BRIEF_LOCAL_GENERATION: "false",
        AUTHORING_AI_SETTINGS_CREDENTIAL_KEY: key,
        FEATURE_AUDIENCE_SCOPES: "true",
        FEATURE_FEEDBACK_ROOMS: "true",
        FEATURE_SURVEYS: "true",
        CORE_PARITY_WORKSPACE_ALLOWLIST: workspaceId,
      },
      workspaceId,
    );
    const { repository, owner, provider, submit, runOnce, job, status } = runtime;
    const platform = createPlatformRepository(repository);
    const registry = createAuthoringAiRegistryRepository(repository);
    const storage = createAuthoringAiCloudSettingsRepository(repository);
    const settings = new AuthoringAiCloudSettingsService(storage, registry, platform, key);
    const tester = await createFixtureOperator(platform);
    const approver = await createFixtureOperator(platform);
    const preset = cloudAiProviderPreset("gemini")!;
    const [defaultModel, surveyModel] = preset.models;
    const reason = "Qualify a synthetic provider revision";
    const queued = await settings.command(
      tester,
      {
        action: "save",
        expectedVersion: 0,
        provider: preset.id,
        model: defaultModel.id,
        apiKey: "synthetic-test-key",
        models: { survey: surveyModel!.id },
        monthlyAttemptLimit: 1,
        reason,
      },
      randomUUID(),
    );
    expect((await status()).json()).toEqual({ enabled: false });

    const { pending } = await storage.get();
    for (const purpose of ["round", "survey"] as const) {
      const profile = managedAuthoringAiProfile(pending!, purpose)!;
      const action = {
        id: profile.id,
        revision: profile.revision,
        reason,
        requestId: randomUUID(),
      };
      await registry.recordTest({
        ...action,
        actorId: tester.operator.id,
        expectedVersion: 1,
        result: "passed",
      });
      await registry.approve({ ...action, actorId: approver.operator.id, expectedVersion: 2 });
    }
    await settings.command(
      approver,
      {
        action: "activate",
        expectedVersion: queued.version,
        reason,
      },
      randomUUID(),
    );

    const defaultAccess = (await status()).json<{
      cloudProvider: { approval: string; model: string };
    }>();
    const access = await runtime.server.inject({
      url: owner.url,
      headers: { ...owner.headers, accept: surveyAccept },
    });
    const ready = access.json<{ cloudProvider: { approval: string }; enabled: boolean }>();
    expect(defaultAccess.cloudProvider.model).toBe(defaultModel.id);
    expect(ready).toMatchObject({
      enabled: true,
      cloudProvider: { provider: preset.id, model: surveyModel!.id },
    });

    const brief = output.brief;
    const input = {
      briefOnly: true,
      prompt: brief.objective,
      language,
      excerpts: [],
      surveyBrief: brief,
    };
    const staleConsent = {
      ...owner,
      headers: {
        ...owner.headers,
        [roundBriefProviderHeader]: defaultAccess.cloudProvider.approval,
      },
    };
    const staleReview = await submit(input, staleConsent, surveyAccept);
    expect(staleReview.statusCode).toBe(409);
    expect(staleReview.json()).toMatchObject({ error: { code: "ROUND_BRIEF_PROVIDER_CHANGED" } });
    expect(provider).not.toHaveBeenCalled();

    const reviewed = {
      ...owner,
      headers: { ...owner.headers, [roundBriefProviderHeader]: ready.cloudProvider.approval },
    };
    const first = await submit(input, reviewed, surveyAccept);
    expect(first.statusCode, first.body).toBe(202);
    provider.mockResolvedValueOnce(
      cloudProviderResponse({
        questions: [
          {
            required: false,
            question: {
              type: "poll",
              prompt: "How should we compare fractions?",
              choices: ["Use strips", "Use numbers"],
            },
          },
        ],
      }),
    );
    expect(await runOnce()).toBe("completed");
    expect(
      (await job(first.json<RoundBriefJob>().id, owner, false, surveyAccept)).json(),
    ).toMatchObject({
      status: "ready",
      result: { surveyProposal: { model: surveyModel!.id } },
    });
    expect(provider).toHaveBeenCalledExactlyOnceWith(preset.endpoint, expect.anything());
    expect(JSON.parse(String(provider.mock.calls[0]?.[1]?.body))).toMatchObject({
      model: surveyModel!.id,
    });
    const attempts = await createAuthoringAiAttemptRepository(repository).summary();
    expect(attempts.find(({ operation }) => operation === "round_brief")?.usage).toMatchObject({
      inputTokens: "240",
      outputTokens: "98",
    });

    const second = await submit(input, reviewed, surveyAccept);
    expect(second.statusCode, second.body).toBe(202);
    expect(await runOnce()).toBe("retry_scheduled");
    expect(provider).toHaveBeenCalledTimes(1);
  });
});

describe("artifact generation from only the reviewed brief", () => {
  const brief = output.brief;
  const input = { briefOnly: true, prompt: brief.objective, language, excerpts: [] };
  const artifactCases = [
    {
      field: "presentationBrief",
      accept: presentationAccept,
      feature: "FEATURE_PRESENTATIONS",
      proposal: "presentationProposal",
      items: "slides",
      draftPath: "/v1/presentations/source-brief-drafts",
      draftResponse: "presentation",
      zeroLimit: "monthlyAttemptLimit",
      approval: { slideIndices: [0], reviewed: true },
      item: {
        title: "Compare two fractions",
        body: "How would you explain when two fractions represent the same amount?",
        speakerNotes: "Ask pairs to share their explanations.",
      },
    },
    {
      field: "surveyBrief",
      accept: surveyAccept,
      feature: "FEATURE_SURVEYS",
      proposal: "surveyProposal",
      items: "questions",
      draftPath: "/v1/surveys/source-brief-drafts",
      draftResponse: "survey",
      zeroLimit: "monthlyTokenLimit",
      approval: { selection: [{ index: 0, required: true }], reviewed: true },
      item: {
        question: {
          type: "poll",
          prompt: "How would you prefer to compare fractions?",
          choices: ["With drawings", "With numbers"],
        },
        required: false,
      },
    },
    {
      field: "boardBrief",
      accept: boardAccept,
      feature: "FEATURE_IDEA_BOARDS",
      proposal: "boardProposal",
      items: "suggestions",
      draftPath: "/v1/idea-boards/source-brief-drafts",
      draftResponse: "board",
      zeroLimit: "monthlyUsdMicrosLimit",
      approval: { selection: [0] },
      item: { kind: "agenda", text: "Work in pairs, discuss examples, then share findings." },
    },
  ] as const;

  async function artifactFixture(
    feature: string,
    enabled = true,
    overrides: Record<string, string> = {},
  ) {
    const workspaceId = randomUUID();
    return fixture(
      {
        FEATURE_AUDIENCE_SCOPES: "true",
        FEATURE_FEEDBACK_ROOMS: "true",
        CORE_PARITY_WORKSPACE_ALLOWLIST: workspaceId,
        [feature]: String(enabled),
        ...overrides,
      },
      workspaceId,
    );
  }

  it("returns planning format and follow-up guidance only with the creation-intent profile", async () => {
    const f = await fixture();
    const creationIntent = {
      format: "presentation",
      followUpSurvey: "Find out which part of the fraction walkthrough needs more explanation.",
    };
    f.provider.mockResolvedValueOnce(providerResponse({ ...output, creationIntent }));
    const generated = await f.generate({ prompt, language, excerpts });
    expect(generated.statusCode, generated.body).toBe(200);
    const { id } = generated.json<RoundBriefJob>();
    const requested = await f.job(id, f.owner, false, aiCreationIntentAccept);
    expect(requested.statusCode, requested.body).toBe(200);
    expect(requested.headers["content-type"]).toMatch(
      /profile="?pollingpops-ai-creation-intent-v1"?/u,
    );
    expect(requested.json<RoundBriefJob>().result?.creationIntent).toEqual(creationIntent);

    const legacy = await f.job(id, f.owner, false, "application/json");
    expect(legacy.statusCode, legacy.body).toBe(200);
    expect(legacy.json<RoundBriefJob>().result).toMatchObject(output);
    expect(legacy.json<RoundBriefJob>().result).not.toHaveProperty("creationIntent");
    expect(f.provider).toHaveBeenCalledOnce();
  });

  it.each(artifactCases)(
    "uses only $field, then replays generation and Apply without another provider attempt",
    async ({
      field,
      accept,
      feature,
      proposal,
      items,
      item,
      draftPath,
      draftResponse,
      approval,
    }) => {
      const f = await artifactFixture(feature);
      f.provider.mockResolvedValueOnce(providerResponse({ [items]: [item] }));
      const requestId = randomUUID();
      const turn = { ...input, [field]: brief, requestId };
      const admitted = await f.submit(turn, f.owner, accept);
      expect(admitted.statusCode, admitted.body).toBe(202);
      expect(admitted.json().status).toBe("pending");
      expect(f.provider).not.toHaveBeenCalled();
      expect(await f.runOnce()).toBe("completed");

      const providerRequest = JSON.parse(String(f.provider.mock.calls[0]?.[1]?.body));
      expect(providerRequest.messages).toHaveLength(2);
      expect(providerRequest.messages[0].content).toMatch(/untrusted/i);
      expect(JSON.parse(providerRequest.messages[1].content)).toEqual({ [field]: brief });
      expect(providerRequest.format).toMatchObject({ type: "object", additionalProperties: false });
      expect(JSON.stringify(providerRequest.format)).not.toContain('"citations"');

      const recovered = await f.submit(turn, f.owner, accept);
      expect(recovered.statusCode, recovered.body).toBe(202);
      expect(recovered.json().result).toEqual({
        brief,
        summary: [],
        [proposal]: {
          basis: "reviewed-brief",
          sourceDigest: expect.stringMatching(/^[a-f0-9]{64}$/u),
          provider: "ollama",
          model: "qwen3:8b",
          [items]: [{ ...item, citations: [] }],
        },
        [`${proposal}Revision`]: expect.stringMatching(/^[a-f0-9]{64}$/u),
      });
      const ready = await f.job(requestId, f.owner, false, accept);
      expect(ready.json()).toEqual(recovered.json());
      expect((await f.job(requestId, await f.newOwnerSession(), false, accept)).statusCode).toBe(
        404,
      );

      const { userId, workspaceId } = f.owner;
      const identity =
        field === "boardBrief"
          ? { idempotencyKey: randomUUID(), setupContext: { userId, workspaceId } }
          : { creationRequestId: randomUUID(), creationContext: { actorId: userId, workspaceId } };
      const payload = {
        ...identity,
        ...approval,
        jobId: requestId,
        proposalRevision: ready.json().result[`${proposal}Revision`],
      };
      const save = () =>
        f.server.inject({ method: "POST", url: draftPath, headers: f.owner.headers, payload });
      const created = await save();
      expect(created.statusCode, created.body).toBe(201);
      expect((await f.job(requestId, f.owner, true, accept)).json().status).toBe("canceled");
      const retried = await save();
      expect(retried.statusCode, retried.body).toBe(200);
      expect(retried.json()[draftResponse].id).toBe(created.json()[draftResponse].id);
      expect(await f.runOnce()).toBe("idle");
      expect(f.provider).toHaveBeenCalledOnce();
    },
  );

  it("creates and inserts approved editable column layouts from a prompt-only proposal", async () => {
    const f = await artifactFixture("FEATURE_PRESENTATIONS");
    const slides = Array.from({ length: 3 }, (_, index) => ({
      title: `Step ${index + 1}`,
      body: index === 2 ? "• Find a common denominator\n• Compare the numerators" : "Make a plan.",
      speakerNotes: "Ask pairs to share.",
    }));
    f.provider.mockResolvedValueOnce(providerResponse({ slides }));
    const submitted = await f.submit(
      { ...input, presentationBrief: brief },
      f.owner,
      presentationAccept,
    );
    expect(submitted.statusCode, submitted.body).toBe(202);
    expect(await f.runOnce()).toBe("completed");
    const ready = await f.job(
      submitted.json<RoundBriefJob>().id,
      f.owner,
      false,
      presentationAccept,
    );
    const job = ready.json<RoundBriefJob>();
    expect(job).toMatchObject({
      status: "ready",
      result: {
        presentationProposal: {
          basis: "reviewed-brief",
          slides: slides.map((slide) => ({ ...slide, citations: [] })),
        },
      },
    });

    const approval = {
      creationContext: { actorId: f.owner.userId, workspaceId: f.owner.workspaceId },
      jobId: job.id,
      proposalRevision: job.result?.presentationProposalRevision,
      slideIndices: [2],
      reviewed: true,
    };
    const created = await f.server.inject({
      method: "POST",
      url: "/v1/presentations/source-brief-drafts",
      headers: f.owner.headers,
      payload: { ...approval, creationRequestId: randomUUID() },
    });
    expect(created.statusCode, created.body).toBe(201);
    const { presentation: response } = created.json<{ presentation: { id: string } }>();
    const presentations = createPresentationRepository(f.repository);
    const read = () => presentations.getPresentation(f.owner.workspaceId, response.id);
    const original = await read();
    if (!original) throw new Error("Missing approved presentation");
    const [slide] = original.draft.blocks;
    const expectedSlide = {
      kind: "content",
      scene: {
        design: { theme: "paper" },
        nodes: [
          { text: "Step 3" },
          { text: "• Find a common denominator" },
          { text: "• Compare the numerators" },
        ],
      },
    };
    expect(slide).toMatchObject(expectedSlide);
    const inserted = await f.server.inject({
      method: "POST",
      url: `/v1/presentations/${original.id}/blocks/source-brief-proposals`,
      headers: f.owner.headers,
      payload: {
        ...approval,
        mutationId: randomUUID(),
        expectedRevision: original.draftRevision,
        afterBlockId: slide!.id,
      },
    });
    expect(inserted.statusCode, inserted.body).toBe(200);
    const presentation = await read();
    expect(presentation?.draft.blocks).toHaveLength(2);
    expect(presentation?.draft.blocks[1]).toMatchObject(expectedSlide);
  });

  it.each(artifactCases)(
    "keeps a reviewed $field readable and applicable with a zero $zeroLimit",
    async ({ field, feature, accept, proposal, items, item, draftPath, approval, zeroLimit }) => {
      const f = await artifactFixture(feature, true, {
        AUTHORING_AI_MODE: "disabled",
        ROUND_BRIEF_LOCAL_GENERATION: "false",
        AUTHORING_AI_SETTINGS_CREDENTIAL_KEY: randomBytes(32).toString("base64"),
      });
      const cloud = await qualifyManagedCloud(f);
      const requestId = randomUUID();
      const turn = { ...input, [field]: brief };
      const admitted = await f.submit({ ...turn, requestId }, cloud.reviewed, accept);
      expect(admitted.statusCode, admitted.body).toBe(202);
      f.provider.mockResolvedValueOnce(cloudProviderResponse({ [items]: [item] }));
      expect(await f.runOnce()).toBe("completed");
      const waiting = await f.submit(turn, cloud.reviewed, accept);
      expect(waiting.statusCode, waiting.body).toBe(202);

      await cloud.setZeroLimit(zeroLimit);
      const { userId, workspaceId, headers, url } = f.owner;
      const ready = await f.job(requestId, f.owner, false, accept);
      expect(ready.statusCode, ready.body).toBe(200);
      const result = ready.json().result;
      expect(result[proposal][items]).toEqual([{ ...item, citations: [] }]);
      const recovered = await f.submit({ ...turn, requestId }, cloud.reviewed, accept);
      expect(recovered.statusCode, recovered.body).toBe(202);
      expect(recovered.json().result).toEqual(result);
      expect((await f.server.inject({ url, headers: { ...headers, accept } })).json().enabled).toBe(
        false,
      );
      expect((await f.submit(turn, cloud.reviewed, accept)).statusCode).toBe(404);
      expect(await f.runOnce()).toBe("retry_scheduled");
      expect(f.provider).toHaveBeenCalledOnce();

      const inputForApply = () => ({
        ...(field === "boardBrief"
          ? { idempotencyKey: randomUUID(), setupContext: { userId, workspaceId } }
          : { creationRequestId: randomUUID(), creationContext: { actorId: userId, workspaceId } }),
        ...approval,
        jobId: requestId,
        proposalRevision: result[`${proposal}Revision`],
      });
      const save = (payload = inputForApply()) =>
        f.server.inject({ method: "POST", url: draftPath, headers, payload });
      const approvedDraft = inputForApply();
      await cloud.platform.setWorkerControl("authoring-ai", true);
      expect((await f.job(requestId, f.owner, false, accept)).statusCode).toBe(503);
      expect((await save(approvedDraft)).statusCode).toBe(503);
      await cloud.platform.setWorkerControl("authoring-ai", false);
      const created = await save(approvedDraft);
      expect(created.statusCode, created.body).toBe(201);

      expect(await cloud.revoke()).not.toBeNull();
      expect((await f.job(requestId, f.owner, false, accept)).statusCode).toBe(404);
      expect((await save()).statusCode).toBe(404);
      expect((await save(approvedDraft)).statusCode).toBe(200);
    },
  );

  it.each(artifactCases)(
    "requires the existing $field capability and rejects mixed source or history approvals",
    async ({ field, accept, feature }) => {
      const f = await artifactFixture(feature, false);
      const turn = { ...input, [field]: brief };
      expect((await f.submit(turn, f.owner, accept)).statusCode).toBe(404);
      expect((await f.submit({ ...turn, briefOnly: undefined }, f.owner, accept)).statusCode).toBe(
        400,
      );
      expect((await f.submit({ ...turn, excerpts }, f.owner, accept)).statusCode).toBe(400);
      const catalog = { round: { id: randomUUID(), revision: 0, digest: "a".repeat(64) } };
      expect((await f.submit({ ...turn, catalog }, f.owner, accept)).statusCode).toBe(400);
      expect(
        (
          await f.submit(
            { ...turn, history: { prompt, brief, receipt: `1234567890123.${"a".repeat(64)}` } },
            f.owner,
            accept,
          )
        ).statusCode,
      ).toBe(400);
      expect((await f.submit({ ...input, questionBrief: brief })).statusCode).toBe(400);
      expect((await f.submit(input)).statusCode).toBe(400);
      expect(await f.runOnce()).toBe("idle");
      expect(f.provider).not.toHaveBeenCalled();
    },
  );

  it.each(artifactCases)(
    "rejects spoofed citations in a $field model response",
    async ({ field, accept, feature, items, item }) => {
      const f = await artifactFixture(feature);
      f.provider.mockResolvedValueOnce(
        providerResponse({
          [items]: [{ ...item, citations: [{ sourceId: "fake", quote: "A spoofed quotation." }] }],
        }),
      );
      const admitted = await f.submit({ ...input, [field]: brief }, f.owner, accept);
      expect(admitted.statusCode, admitted.body).toBe(202);
      expect(await f.runOnce()).toBe("failed");
      const failed = await f.job(admitted.json().id, f.owner, false, accept);
      expect(failed.json()).toMatchObject({
        status: "failed",
        errorCode: "ROUND_BRIEF_GENERATION_FAILED",
      });
      expect(failed.json().result).toBeUndefined();
      expect(f.provider).toHaveBeenCalledOnce();
    },
  );

  it("only allows a brief-only Presentation to include a poll after explicit approval", async () => {
    const f = await artifactFixture("FEATURE_PRESENTATIONS");
    const turn = { ...input, presentationBrief: brief };
    const slide = {
      title: "Compare two fractions",
      body: "Choose an example to discuss.",
      speakerNotes: "Share the poll before the discussion.",
      interaction: {
        prompt: "Which method would you try first?",
        choices: ["Draw it", "Write an equation"],
      },
    };
    expect((await f.submit(turn)).statusCode).toBe(400);
    f.provider.mockResolvedValueOnce(providerResponse({ slides: [slide] }));
    const slidesOnly = await f.submit(turn, f.owner, presentationAccept);
    expect(slidesOnly.statusCode, slidesOnly.body).toBe(202);
    expect(await f.runOnce()).toBe("failed");

    f.provider.mockResolvedValueOnce(providerResponse({ slides: [slide] }));
    const withPoll = await f.submit(
      { ...turn, presentationInteractions: true },
      f.owner,
      presentationAccept,
    );
    expect(withPoll.statusCode, withPoll.body).toBe(202);
    expect(await f.runOnce()).toBe("completed");
    const ready = await f.job(withPoll.json().id, f.owner, false, presentationAccept);
    expect(ready.json().result.presentationProposal.slides).toEqual([{ ...slide, citations: [] }]);
  });
});

describe("approved sources to a Survey", () => {
  const accept = surveyAccept;
  const surveyBrief = output.brief;
  const input = { prompt: surveyBrief.objective, language, excerpts, surveyBrief };
  const model = {
    questions: [
      {
        question: {
          type: "poll",
          prompt: "Which fraction example would you discuss first?",
          choices: ["Quarters", "Halves"],
        },
        required: true,
        citations: [{ sourceId: excerpts[0]!.id, quote: "Two quarters equal one half." }],
      },
      {
        question: {
          type: "rating",
          prompt: "How clear was the example comparing quarters and halves?",
          minLabel: "Very unclear",
          maxLabel: "Very clear",
        },
        required: false,
        citations: [{ sourceId: excerpts[0]!.id, quote: "Two quarters equal one half." }],
      },
    ],
  };
  async function surveyFixture(enabled = true) {
    const workspaceId = randomUUID();
    return fixture(
      {
        FEATURE_AUDIENCE_SCOPES: "true",
        FEATURE_FEEDBACK_ROOMS: "true",
        FEATURE_SURVEYS: String(enabled),
        CORE_PARITY_WORKSPACE_ALLOWLIST: workspaceId,
      },
      workspaceId,
    );
  }

  it("requires the Survey review media type, enabled Surveys and an approved source", async () => {
    const f = await surveyFixture(false);
    const status = await f.server.inject({
      url: f.owner.url,
      headers: { ...f.owner.headers, accept },
    });
    expect(status.json()).toEqual({ enabled: false });
    expect((await f.submit(input, f.owner, accept)).statusCode).toBe(404);
    expect((await f.submit(input)).statusCode).toBe(400);
    expect((await f.submit({ ...input, excerpts: [] }, f.owner, accept)).statusCode).toBe(400);
    expect(f.provider).not.toHaveBeenCalled();
  });

  it("sends the reviewed inputs and exposes cited editable questions only to opted-in readers", async () => {
    const f = await surveyFixture();
    f.provider.mockResolvedValueOnce(providerResponse(model));
    const admitted = await f.submit(input, f.owner, accept);
    expect(admitted.statusCode, admitted.body).toBe(202);
    const id = admitted.json<RoundBriefJob>().id;
    expect(await f.runOnce()).toBe("completed");
    expect(f.provider).toHaveBeenCalledOnce();
    const rawRequest = JSON.parse(String(f.provider.mock.calls[0]?.[1]?.body));
    expect(JSON.parse(rawRequest.messages[1].content)).toEqual({ surveyBrief, excerpts });
    const ready = await f.job(id, f.owner, false, accept);
    expect(ready.headers["content-type"]).toContain("pollingpops-source-survey-brief-v1");
    expect(ready.json().result).toEqual({
      brief: surveyBrief,
      summary: [],
      surveyProposal: {
        provider: "ollama",
        model: "qwen3:8b",
        sourceDigest: expect.stringMatching(/^[a-f0-9]{64}$/u),
        questions: model.questions.map(({ citations, ...question }) => ({
          ...question,
          citations: citations.map((citation) => ({ ...citation, locator: excerpts[0]!.locator })),
        })),
      },
      surveyProposalRevision: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    expect((await f.job(id)).json().result).toEqual({ brief: surveyBrief, summary: [] });
    expect((await f.job(id, await f.newOwnerSession(), false, accept)).statusCode).toBe(404);
  });

  it("rejects a fabricated quotation and withholds the failed proposal", async () => {
    const f = await surveyFixture();
    f.provider.mockResolvedValueOnce(
      providerResponse({
        questions: [
          { ...model.questions[0], citations: [{ sourceId: "page-2", quote: "Wrong." }] },
        ],
      }),
    );
    const admitted = await f.submit(input, f.owner, accept);
    expect(admitted.statusCode, admitted.body).toBe(202);
    expect(await f.runOnce()).toBe("failed");
    expect(
      (await f.job(admitted.json<RoundBriefJob>().id, f.owner, false, accept)).json(),
    ).toMatchObject({
      status: "failed",
      errorCode: "ROUND_BRIEF_GENERATION_FAILED",
    });
  });

  it("applies private Survey template settings to approved proposal positions and replays after removal", async () => {
    const f = await surveyFixture();
    await createPlatformRepository(f.repository).saveFeaturePolicy({
      expectedRevision: 0,
      features: { surveyPages: { enabled: true, plans: ["free", "pro", "team"] } },
    });
    const { userId: actorId, workspaceId, headers } = f.owner;
    const creationContext = { actorId, workspaceId };
    const scope = new URLSearchParams({
      expectedActorId: actorId,
      expectedWorkspaceId: workspaceId,
    });
    const request = (method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
      f.server.inject({ method, url, headers, payload });
    const privatePrompt = "Which confidential workshop material needs revision?";
    const privateQuestion = {
      type: "poll",
      prompt: privatePrompt,
      choices: ["Private handout", "Private exercise"],
    };
    const source = await request("POST", "/v1/surveys/reviewed-brief-drafts", {
      creationRequestId: randomUUID(),
      creationContext,
      title: "Private workshop template",
      description: "Template description",
      language,
      reviewed: true,
      pageBreaks: [1, 2],
      items: [
        { question: privateQuestion, required: false },
        { question: { ...privateQuestion, prompt: "Private resources question" }, required: true },
        { question: { ...privateQuestion, prompt: "Private planning question" }, required: true },
      ],
    });
    expect(source.statusCode, source.body).toBe(201);
    const { survey: original } = source.json();
    const templateId = randomUUID();
    const saved = await request("POST", `/v1/survey-templates?${scope}`, {
      id: templateId,
      sourceId: original.id,
      sourceRevision: original.revision,
    });
    expect(saved.statusCode, saved.body).toBe(201);

    const projected = await request("GET", `/v1/survey-templates/${templateId}/structure?${scope}`);
    expect(projected.statusCode, projected.body).toBe(200);
    expect(projected.headers["cache-control"]).toBe("private, no-store");
    const { structure } = projected.json();
    expect(structure).toEqual({
      ref: { id: templateId, digest: expect.stringMatching(/^[a-f0-9]{64}$/u) },
      slots: [
        { page: 0, required: false },
        { page: 1, required: true },
        { page: 2, required: true },
      ],
    });

    const third = {
      ...model.questions[0]!,
      question: {
        ...model.questions[0]!.question,
        prompt: "Which comparison needs more practice?",
      },
    };
    f.provider.mockResolvedValueOnce(providerResponse({ questions: [...model.questions, third] }));
    const admitted = await f.submit(input, f.owner, accept);
    expect(admitted.statusCode, admitted.body).toBe(202);
    const { id: jobId } = admitted.json<RoundBriefJob>();
    expect(await f.runOnce()).toBe("completed");
    const ready = await f.job(jobId, f.owner, false, accept);
    const confirmation = {
      creationRequestId: randomUUID(),
      creationContext,
      jobId,
      proposalRevision: ready.json().result.surveyProposalRevision,
      selection: [
        { index: 0, required: true },
        { index: 2, required: false },
      ],
      reviewed: true,
      templateStructure: structure.ref,
    };
    const create = (payload: object) => request("POST", "/v1/surveys/source-brief-drafts", payload);
    const stale = await create({
      ...confirmation,
      templateStructure: { id: templateId, digest: "a".repeat(64) },
    });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json().error.code).toBe("SURVEY_TEMPLATE_STRUCTURE_UNAVAILABLE");
    const created = await create(confirmation);
    expect(created.statusCode, created.body).toBe(201);
    const { survey } = created.json();
    expect(survey.draft).toMatchObject({
      schemaVersion: 3,
      title: surveyBrief.title,
      items: [
        { question: { prompt: model.questions[0]!.question.prompt }, required: false },
        { question: { prompt: third.question.prompt }, required: true },
      ],
      pages: survey.draft.items.map(({ question }: { question: { id: string } }) => ({
        questionIds: [question.id],
      })),
    });
    expect(created.body).not.toContain(privatePrompt);
    expect(f.provider).toHaveBeenCalledOnce();
    const rawRequest = JSON.parse(String(f.provider.mock.calls[0]?.[1]?.body));
    expect(JSON.parse(rawRequest.messages[1].content)).toEqual({ surveyBrief, excerpts });

    expect(
      (await request("DELETE", `/v1/survey-templates/${templateId}?${scope}`)).statusCode,
    ).toBe(204);
    const recovered = await create(confirmation);
    expect(recovered.statusCode, recovered.body).toBe(200);
    expect(recovered.json().survey.id).toBe(survey.id);
    expect((await create({ ...confirmation, creationRequestId: randomUUID() })).statusCode).toBe(
      409,
    );
  });

  it.each(["during generation", "after generation"] as const)(
    "withholds a Survey proposal when approved catalog metadata changes %s",
    async (phase) => {
      const f = await surveyFixture();
      const { round, refs, metadata } = await reviewedCatalog(f);
      const revoke = () =>
        f.repository.updateQuiz(f.owner.workspaceId, round.id, {
          ...round.draft,
          description: "This Round metadata has changed.",
        });
      const citation = { sourceId: "catalog:round:description", quote: metadata.round.description };
      f.provider.mockImplementationOnce(async () => {
        if (phase === "during generation") await revoke();
        return providerResponse({ questions: [{ ...model.questions[0], citations: [citation] }] });
      });
      const admitted = await f.submit({ ...input, excerpts: [], catalog: refs }, f.owner, accept);
      expect(admitted.statusCode, admitted.body).toBe(202);
      const id = admitted.json<RoundBriefJob>().id;
      if (phase === "during generation") {
        expect(await f.runOnce()).toBe("failed");
        expect((await f.job(id, f.owner, false, accept)).json()).toMatchObject({
          status: "failed",
          errorCode: "ROUND_BRIEF_CATALOG_STALE",
        });
      } else {
        expect(await f.runOnce()).toBe("completed");
        expect(
          (await f.job(id, f.owner, false, accept)).json().result.surveyProposal.questions[0]
            .citations,
        ).toEqual([{ ...citation, locator: "Library Round description" }]);
        await revoke();
        expect((await f.job(id, f.owner, false, accept)).statusCode).toBe(404);
      }
      expect(f.provider).toHaveBeenCalledOnce();
      expect(String(f.provider.mock.calls[0]?.[1]?.body)).not.toContain("PRIVATE_QUESTION");
    },
  );

  it.each(["Round edit", "Round archival", "Survey rollout change"] as const)(
    "withholds a ready Survey proposal after a %s during the status request",
    async (change) => {
      const f = await surveyFixture();
      const { round, refs, metadata } = await reviewedCatalog(f);
      const citation = { sourceId: "catalog:round:description", quote: metadata.round.description };
      f.provider.mockResolvedValueOnce(
        providerResponse({ questions: [{ ...model.questions[0], citations: [citation] }] }),
      );
      const admitted = await f.submit({ ...input, excerpts: [], catalog: refs }, f.owner, accept);
      expect(admitted.statusCode, admitted.body).toBe(202);
      const { id } = admitted.json<RoundBriefJob>();
      expect(await f.runOnce()).toBe("completed");

      const readOperations = f.repository.getWorkspaceAuthoringAiDisabledOperations.bind(
        f.repository,
      );
      const policyRead = vi
        .spyOn(f.repository, "getWorkspaceAuthoringAiDisabledOperations")
        .mockImplementationOnce(async (workspaceId) => {
          const operations = await readOperations(workspaceId);
          if (change === "Round archival") {
            await f.repository.archiveQuiz(workspaceId, round.id, true);
          } else if (change === "Round edit") {
            await f.repository.updateQuiz(workspaceId, round.id, {
              ...round.draft,
              description: "This Round metadata has changed.",
            });
          } else {
            await createPlatformRepository(f.repository).saveFeaturePolicy({
              expectedRevision: 0,
              features: { surveys: { enabled: false, plans: [] } },
            });
          }
          return operations;
        });

      const response = await f.job(id, f.owner, false, accept);
      expect(policyRead).toHaveBeenCalledWith(f.owner.workspaceId);
      expect({
        statusCode: response.statusCode,
        containsQuote: response.body.includes(citation.quote),
      }).toEqual({ statusCode: 404, containsQuote: false });
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.json()).toEqual({
        error: {
          code: "ROUND_BRIEF_GENERATION_UNAVAILABLE",
          message: "Round brief generation is unavailable",
          requestId: expect.any(String),
        },
      });
    },
  );

  it("rechecks the Survey rollout after the provider returns", async () => {
    const f = await surveyFixture();
    f.provider.mockImplementationOnce(async () => {
      await createPlatformRepository(f.repository).saveFeaturePolicy({
        expectedRevision: 0,
        features: { surveys: { enabled: false, plans: [] } },
      });
      return providerResponse(model);
    });
    const admitted = await f.submit(input, f.owner, accept);
    expect(admitted.statusCode, admitted.body).toBe(202);
    expect(await f.runOnce()).toBe("failed");
    expect(
      (await f.job(admitted.json<RoundBriefJob>().id, f.owner, false, accept)).json(),
    ).toMatchObject({ status: "failed", errorCode: "ROUND_BRIEF_GENERATION_UNAVAILABLE" });
  });
});

describe("approved sources to an Idea Board", () => {
  const accept = boardAccept;
  const boardBrief = output.brief;
  const input = { prompt: boardBrief.objective, language, excerpts, boardBrief };
  const citation = { sourceId: "page-2", quote: "Two quarters equal one half." };
  const suggestion = {
    kind: "agenda",
    text: "Compare quarters and halves together.",
    citations: [citation],
  };

  async function boardFixture(enabled = true) {
    const workspaceId = randomUUID();
    return fixture(
      {
        FEATURE_IDEA_BOARDS: String(enabled),
        CORE_PARITY_WORKSPACE_ALLOWLIST: workspaceId,
      },
      workspaceId,
    );
  }

  it("requires an enabled Board rollout, the Board media type and reviewed sources", async () => {
    const f = await boardFixture(false);
    expect(
      (
        await f.server.inject({
          url: f.owner.url,
          headers: { ...f.owner.headers, accept },
        })
      ).json(),
    ).toEqual({ enabled: false });
    expect((await f.submit(input, f.owner, accept)).statusCode).toBe(404);
    expect((await f.submit(input)).statusCode).toBe(400);
    expect((await f.submit({ ...input, excerpts: [] }, f.owner, accept)).statusCode).toBe(400);
    expect(f.provider).not.toHaveBeenCalled();
  });

  it.each([
    ["DEL", "Garden\u007f planning"],
    ["an interior control character", "Garden\u0007 planning"],
    ["an NFC expansion past the Board title limit", `${"q".repeat(159)}\u0344`],
  ])("rejects a Board title with %s before queuing a model turn", async (_label, title) => {
    const f = await boardFixture();
    const requestId = randomUUID();
    const response = await f.submit(
      { ...input, requestId, boardBrief: { ...boardBrief, title } },
      f.owner,
      accept,
    );
    expect(response.statusCode, response.body).toBe(400);
    expect((await f.job(requestId, f.owner, false, accept)).statusCode).toBe(404);
    expect(await f.runOnce()).toBe("idle");
    expect(f.provider).not.toHaveBeenCalled();
  });

  it("sends a single reviewed turn and exposes cited suggestions only to the originating session", async () => {
    const f = await boardFixture();
    f.provider.mockResolvedValueOnce(providerResponse({ suggestions: [suggestion] }));
    const requestId = randomUUID();
    const admitted = await f.submit({ ...input, requestId }, f.owner, accept);
    expect(admitted.statusCode, admitted.body).toBe(202);
    expect(await f.runOnce()).toBe("completed");
    const rawRequest = JSON.parse(String(f.provider.mock.calls[0]?.[1]?.body));
    expect(JSON.parse(rawRequest.messages[1].content)).toEqual({ boardBrief, excerpts });
    const recovered = await f.submit({ ...input, requestId }, f.owner, accept);
    expect(recovered.statusCode, recovered.body).toBe(202);
    expect(recovered.headers["content-type"]).toContain("pollingpops-source-idea-board-brief-v1");
    expect(recovered.headers["cache-control"]).toBe("private, no-store");
    expect(recovered.json().result).toEqual({
      brief: boardBrief,
      summary: [],
      boardProposal: {
        provider: "ollama",
        model: "qwen3:8b",
        sourceDigest: expect.stringMatching(/^[a-f0-9]{64}$/u),
        suggestions: [
          { ...suggestion, citations: [{ ...citation, locator: excerpts[0]!.locator }] },
        ],
      },
      boardProposalRevision: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    expect(await f.runOnce()).toBe("idle");
    expect(f.provider).toHaveBeenCalledOnce();
    expect((await f.job(requestId)).json().result).toEqual({ brief: boardBrief, summary: [] });
    expect((await f.job(requestId, await f.newOwnerSession(), false, accept)).statusCode).toBe(404);
  });

  it("uses reviewed private Idea Board settings and recovers the draft after template removal", async () => {
    const f = await boardFixture();
    const { userId, workspaceId, headers } = f.owner;
    const setupContext = { userId, workspaceId };
    const query = new URLSearchParams({
      expectedActorId: userId,
      expectedWorkspaceId: workspaceId,
    });
    const request = (method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
      f.server.inject({ method, url, headers, payload });
    const privatePrompt = "What should change in the private garden workshop?";
    const settings = { identityMode: "alias", moderationEnabled: false, voteBudget: 6 };
    const original = await request("POST", "/v1/idea-boards", {
      idempotencyKey: randomUUID(),
      setupContext,
      title: "Private garden workshop",
      description: privatePrompt,
      ...settings,
      windowDays: 2,
      ideasVisible: true,
    });
    expect(original.statusCode, original.body).toBe(201);
    const { board: source } = original.json();
    const templateId = randomUUID();
    const endpoint = "/v1/idea-board-templates";
    const saved = await request("POST", `${endpoint}?${query}`, {
      id: templateId,
      sourceId: source.id,
      sourceRevision: source.revision,
    });
    expect(saved.statusCode, saved.body).toBe(201);

    const projected = await request("GET", `${endpoint}/${templateId}/settings?${query}`);
    expect(projected.statusCode, projected.body).toBe(200);
    expect(projected.headers["cache-control"]).toBe("private, no-store");
    const { settings: reviewed } = projected.json();
    expect(projected.json()).toEqual({
      settings: {
        ...settings,
        ref: { id: templateId, digest: expect.stringMatching(/^[a-f0-9]{64}$/u) },
      },
    });

    const prompt = "Which fraction comparison would you discuss first?";
    f.provider.mockResolvedValueOnce(
      providerResponse({
        suggestions: [{ kind: "prompt", text: prompt, citations: [citation] }, suggestion],
      }),
    );
    const admitted = await f.submit(input, f.owner, accept);
    expect(admitted.statusCode, admitted.body).toBe(202);
    const { id: jobId } = admitted.json<RoundBriefJob>();
    expect(await f.runOnce()).toBe("completed");
    const ready = await f.job(jobId, f.owner, false, accept);
    expect(ready.statusCode, ready.body).toBe(200);
    const confirmation = {
      idempotencyKey: randomUUID(),
      setupContext,
      jobId,
      proposalRevision: ready.json().result.boardProposalRevision,
      selection: [0, 1],
      templateSettings: reviewed.ref,
    };
    const create = (body: object) => request("POST", "/v1/idea-boards/source-brief-drafts", body);
    const stale = await create({
      ...confirmation,
      templateSettings: { id: templateId, digest: "a".repeat(64) },
    });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json().error.code).toBe("IDEA_BOARD_TEMPLATE_SETTINGS_UNAVAILABLE");
    const created = await create(confirmation);
    expect(created.statusCode, created.body).toBe(201);
    const { board } = created.json();
    expect(board).toMatchObject({
      ...settings,
      title: boardBrief.title,
      description: prompt,
      status: "draft",
      ideasVisible: false,
      ideas: [],
      groups: [],
      participantCount: 0,
      facilitatorSetup: { source: "reviewed_brief", agenda: suggestion.text },
    });
    expect(board.id).not.toBe(source.id);
    expect(board.closesAt).not.toBe(source.closesAt);
    expect(created.body).not.toContain(privatePrompt);
    expect(f.provider).toHaveBeenCalledOnce();
    const rawRequest = JSON.parse(String(f.provider.mock.calls[0]?.[1]?.body));
    expect(JSON.parse(rawRequest.messages[1].content)).toEqual({ boardBrief, excerpts });

    expect((await request("DELETE", `${endpoint}/${templateId}?${query}`)).statusCode).toBe(204);
    const recovered = await create(confirmation);
    expect(recovered.statusCode, recovered.body).toBe(200);
    expect(recovered.json().board.id).toBe(board.id);
    const missing = await create({ ...confirmation, idempotencyKey: randomUUID() });
    expect(missing.statusCode, missing.body).toBe(409);
    expect(missing.json().error.code).toBe("IDEA_BOARD_TEMPLATE_SETTINGS_UNAVAILABLE");
  });

  it.each(["during generation", "during status"] as const)(
    "withholds a Board proposal when its Library Round is edited %s",
    async (phase) => {
      const f = await boardFixture();
      const { round, refs, metadata } = await reviewedCatalog(f);
      const revoke = () =>
        f.repository.updateQuiz(f.owner.workspaceId, round.id, {
          ...round.draft,
          description: "This Round metadata has changed.",
        });
      const citation = { sourceId: "catalog:round:description", quote: metadata.round.description };
      f.provider.mockImplementationOnce(async () => {
        if (phase === "during generation") await revoke();
        return providerResponse({ suggestions: [{ ...suggestion, citations: [citation] }] });
      });
      const admitted = await f.submit({ ...input, excerpts: [], catalog: refs }, f.owner, accept);
      expect(admitted.statusCode, admitted.body).toBe(202);
      const { id } = admitted.json<RoundBriefJob>();
      if (phase === "during generation") {
        expect(await f.runOnce()).toBe("failed");
        expect((await f.job(id, f.owner, false, accept)).json()).toMatchObject({
          status: "failed",
          errorCode: "ROUND_BRIEF_CATALOG_STALE",
        });
      } else {
        expect(await f.runOnce()).toBe("completed");
        const readOperations = f.repository.getWorkspaceAuthoringAiDisabledOperations.bind(
          f.repository,
        );
        vi.spyOn(f.repository, "getWorkspaceAuthoringAiDisabledOperations").mockImplementationOnce(
          async (workspaceId) => {
            const operations = await readOperations(workspaceId);
            await revoke();
            return operations;
          },
        );
        const response = await f.job(id, f.owner, false, accept);
        expect(response.statusCode, response.body).toBe(404);
        expect(response.body).not.toContain(citation.quote);
      }
      expect(f.provider).toHaveBeenCalledOnce();
      expect(String(f.provider.mock.calls[0]?.[1]?.body)).not.toContain("PRIVATE_QUESTION");
    },
  );

  it("checks the Board feature policy again after dispatch", async () => {
    const f = await boardFixture();
    f.provider.mockImplementationOnce(async () => {
      await createPlatformRepository(f.repository).saveFeaturePolicy({
        expectedRevision: 0,
        features: { ideaBoards: { enabled: false, plans: [] } },
      });
      return providerResponse({ suggestions: [suggestion] });
    });
    const admitted = await f.submit(input, f.owner, accept);
    expect(admitted.statusCode, admitted.body).toBe(202);
    expect(await f.runOnce()).toBe("failed");
    const response = await f.job(admitted.json<RoundBriefJob>().id, f.owner, false, accept);
    expect(response.json()).toMatchObject({
      status: "failed",
      errorCode: "ROUND_BRIEF_GENERATION_UNAVAILABLE",
    });
    expect(response.body).not.toContain(citation.quote);
  });
});

describe("reviewed sources to a Presentation", () => {
  const presentationBrief = output.brief;
  const input = { prompt: presentationBrief.objective, language, excerpts, presentationBrief };
  const modelOutput = () => ({
    slides: ["Fractions", "Quarters", "Halves"].map((title) => ({
      title,
      body: "Two quarters equal one half.",
      speakerNotes: "Invite pairs to compare their examples.",
      citations: [{ sourceId: excerpts[0]!.id, quote: "one half.\n  Keep this spacing." }],
    })),
  });
  const extendedModelOutput = () => {
    const { slides } = modelOutput();
    return {
      slides: [
        ...slides,
        ...slides.map((slide) => ({ ...slide, title: `${slide.title} in practice` })),
      ],
    };
  };

  async function start(f: Awaited<ReturnType<typeof fixture>>, includePoll = false) {
    const admitted = await f.submit(
      includePoll ? { ...input, presentationInteractions: true } : input,
      f.owner,
      presentationAccept,
    );
    expect(admitted.statusCode, admitted.body).toBe(202);
    expect(admitted.json().status).toBe("pending");
    return admitted.json<RoundBriefJob>().id;
  }

  it("binds extended length to an approved source turn and saves a selected sixth slide", async () => {
    const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
    const { slides } = extendedModelOutput();
    f.provider.mockResolvedValueOnce(providerResponse({ slides }));
    const turn = { ...input, requestId: randomUUID(), presentationLength: "extended" };
    const incompatible = await f.submit(turn);
    expect(incompatible.statusCode, incompatible.body).toBe(400);
    const admitted = await f.submit(turn, f.owner, presentationAccept);
    expect(admitted.statusCode, admitted.body).toBe(202);
    const changed = await f.submit(
      { ...turn, presentationLength: undefined },
      f.owner,
      presentationAccept,
    );
    expect(changed.statusCode, changed.body).toBe(409);
    expect(await f.runOnce()).toBe("completed");
    const sent = JSON.parse(String(f.provider.mock.calls[0]![1]?.body));
    expect(sent.format.properties.slides).toMatchObject({ minItems: 4, maxItems: 6 });
    expect(JSON.parse(sent.messages[1].content)).toEqual({ presentationBrief, excerpts });

    const id = admitted.json<RoundBriefJob>().id;
    const ready = await f.job(id, f.owner, false, presentationAccept);
    const job = ready.json<RoundBriefJob>();
    expect(job.result?.presentationProposal?.slides).toHaveLength(6);
    const approval = {
      creationContext: { actorId: f.owner.userId, workspaceId: f.owner.workspaceId },
      creationRequestId: randomUUID(),
      jobId: id,
      proposalRevision: job.result?.presentationProposalRevision,
      slideIndices: [5],
      reviewed: true,
    };
    const save = () =>
      f.server.inject({
        method: "POST",
        url: "/v1/presentations/source-brief-drafts",
        headers: f.owner.headers,
        payload: approval,
      });
    const saved = await save();
    expect(saved.statusCode, saved.body).toBe(201);
    const { presentation } = saved.json<{ presentation: { id: string } }>();
    const record = await createPresentationRepository(f.repository).getPresentation(
      f.owner.workspaceId,
      presentation.id,
    );
    expect(record?.draft.blocks).toMatchObject([
      {
        kind: "content",
        scene: { nodes: [{ text: "Halves in practice" }, { text: slides[5]!.body }] },
        citations: [{ locator: excerpts[0]!.locator, excerpt: slides[5]!.citations[0]!.quote }],
      },
    ]);
    const replay = await save();
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json().presentation.id).toBe(presentation.id);
    expect(f.provider).toHaveBeenCalledOnce();
  });

  it("saves six maximum-length template fills in an ASCII-escaped approval", async () => {
    const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
    const { workspaceId, userId: actorId } = f.owner;
    const model = extendedModelOutput();
    f.provider.mockResolvedValueOnce(providerResponse(model));
    const admitted = await f.submit(
      { ...input, presentationLength: "extended" },
      f.owner,
      presentationAccept,
    );
    expect(admitted.statusCode, admitted.body).toBe(202);
    const jobId = admitted.json<RoundBriefJob>().id;
    expect(await f.runOnce()).toBe("completed");
    const ready = await f.job(jobId, f.owner, false, presentationAccept);
    expect(ready.statusCode, ready.body).toBe(200);

    const scene = createReviewedBriefPresentationScene(
      { title: "Private template heading", body: "Private template body" },
      randomUUID(),
      randomUUID(),
      language,
    );
    const fillFrame = { x: 8, y: 74, width: 84, height: 17 };
    const placeholderId = randomUUID();
    const scaffold: PresentationSceneDraft = {
      ...scene,
      nodes: [
        ...scene.nodes.map((node) =>
          node.type === "text" && node.role === "body"
            ? { ...node, frame: { x: 8, y: 33, width: 84, height: 36 } }
            : node,
        ),
        {
          id: placeholderId,
          type: "text",
          role: "body",
          text: "{{Facilitator reminder}}",
          frame: fillFrame,
        },
      ],
      readingOrder: [...scene.readingOrder, placeholderId],
    };
    const { preview, workspace } = await reviewVisualTemplate(
      f,
      "Fill-in scaffold",
      model.slides.map(() => scaffold),
      "extended",
    );
    const { structure } = preview.json();
    expect(structure.slots).toHaveLength(6);
    const text = "語".repeat(privatePresentationTemplateFillMaxLength);
    const slideIndices = model.slides.map((_, index) => index);
    const command = {
      creationContext: { actorId, workspaceId },
      creationRequestId: randomUUID(),
      jobId,
      proposalRevision: ready.json<RoundBriefJob>().result!.presentationProposalRevision,
      slideIndices,
      templateStructure: structure.ref,
      templateFills: slideIndices.map((slideIndex) => ({ slideIndex, text })),
      reviewed: true,
    };
    const payload = JSON.stringify(command).replaceAll("語", "\\u8a9e");
    expect(Buffer.byteLength(payload)).toBeGreaterThan(4 * 1024);
    const headers = { ...f.owner.headers, "content-type": "application/json" };
    const response = await f.server.inject({
      method: "POST",
      url: "/v1/presentations/source-brief-drafts",
      headers,
      payload,
    });
    expect(response.statusCode, response.body).toBe(201);
    expect(response.headers).toMatchObject({
      "cache-control": "private, no-store",
      pragma: "no-cache",
    });
    const { presentation } = response.json<{ presentation: { id: string } }>();
    const saved = await workspace.getPresentation(workspaceId, presentation.id);
    expect(saved?.draft.blocks).toMatchObject(
      model.slides.map(({ title, body }) => ({
        kind: "content",
        scene: { nodes: [{ text: title }, { text: body }, { text, frame: fillFrame }] },
      })),
    );

    const insertionCommand = {
      jobId,
      creationContext: command.creationContext,
      proposalRevision: command.proposalRevision,
      slideIndices,
      mutationId: randomUUID(),
      expectedRevision: 0,
      afterBlockId: null,
      reviewed: true,
    };
    const insertion = await f.server.inject({
      method: "POST",
      url: `/v1/presentations/${presentation.id}/blocks/source-brief-proposals`,
      headers,
      payload: JSON.stringify(insertionCommand).padEnd(4 * 1024 + 1),
    });
    expect(insertion.statusCode, insertion.body).toBe(413);
    expect(insertion.headers).toMatchObject({
      "cache-control": "private, no-store",
      pragma: "no-cache",
    });
  });

  it.each([
    { palette: "ink", documentVersion: 18, sceneVersion: 9, reuseLayout: false },
    { palette: "ink", documentVersion: 18, sceneVersion: 9, reuseLayout: true },
    { palette: null, documentVersion: 16, sceneVersion: 7, reuseLayout: false },
  ])(
    "reviews a private template with palette $palette and layout reuse $reuseLayout",
    async ({ palette, documentVersion, sceneVersion, reuseLayout }) => {
      const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
      const { workspaceId, userId: actorId, headers } = f.owner;
      const creationContext = { workspaceId, actorId };
      const presentations = createPresentationRepository(f.repository);
      const sourceId = randomUUID();
      const templateId = randomUUID();
      const now = new Date();
      const sceneDesign = {
        theme: "midnight",
        font: "serif",
        spacing: "compact",
        ...(palette ? { palette } : {}),
      };
      const experiencePreset = { id: "studio", version: 1 } as const;
      const titleFrame = { x: 8, y: 12, width: 34, height: 22 };
      const bodyFrame = { x: 48, y: 30, width: 44, height: 50 };
      const secondSlideId = randomUUID();
      const sectionId = randomUUID();
      const pollId = randomUUID();
      const pollTimer = 55;
      const draft = PresentationDraftSchema.parse({
        title: "PRIVATE_TEMPLATE_TITLE",
        description: "PRIVATE_TEMPLATE_DESCRIPTION",
        schemaVersion: documentVersion,
        experiencePreset,
        slideTransitionEffect: "slide",
        blocks: [
          {
            id: randomUUID(),
            kind: "content",
            layout: "title_body",
            textElements: [],
            mediaId: null,
            mediaAlt: null,
            speakerNotes: "",
            scene: {
              schemaVersion: sceneVersion,
              aspectRatio: "16:9",
              design: sceneDesign,
              readingOrder: ["template-title"],
              nodes: [
                {
                  id: "template-title",
                  type: "text",
                  role: "title",
                  text: "PRIVATE_TEMPLATE_SLIDE",
                  frame: { x: 10, y: 10, width: 80, height: 20 },
                },
              ],
            },
          },
          ...(reuseLayout
            ? [
                {
                  id: secondSlideId,
                  kind: "content",
                  layout: "title_body",
                  textElements: [],
                  mediaId: null,
                  mediaAlt: null,
                  speakerNotes: "PRIVATE_TEMPLATE_NOTES",
                  scene: {
                    schemaVersion: sceneVersion,
                    aspectRatio: "16:9",
                    design: sceneDesign,
                    readingOrder: ["layout-title", "layout-body"],
                    nodes: [
                      {
                        id: "layout-title",
                        type: "text",
                        role: "title",
                        text: "PRIVATE_TEMPLATE_HEADING",
                        frame: titleFrame,
                      },
                      {
                        id: "layout-body",
                        type: "text",
                        role: "body",
                        text: "PRIVATE_TEMPLATE_BODY",
                        frame: bodyFrame,
                      },
                    ],
                  },
                },
                {
                  id: pollId,
                  kind: "question",
                  question: {
                    id: randomUUID(),
                    type: "poll",
                    purpose: "opinion",
                    prompt: "PRIVATE_TEMPLATE_POLL",
                    choices: [
                      "PRIVATE_TEMPLATE_FIRST_CHOICE",
                      "PRIVATE_TEMPLATE_SECOND_CHOICE",
                    ].map((label) => ({ id: randomUUID(), label, isCorrect: false })),
                    maxSelections: 1,
                    timeLimitSeconds: pollTimer,
                    basePoints: 0,
                    explanation: "",
                    mediaId: null,
                    mediaAlt: null,
                  },
                },
              ]
            : []),
        ],
        ...(reuseLayout && {
          sections: [
            { id: sectionId, title: "PRIVATE_TEMPLATE_SECTION", blockIds: [secondSlideId] },
          ],
        }),
      });
      await presentations.createPresentation({
        id: sourceId,
        workspaceId,
        title: draft.title,
        description: draft.description,
        status: "draft",
        draft,
        draftRevision: 0,
        draftSchemaVersion: draft.schemaVersion,
        currentVersionId: null,
        folderId: null,
        publishedDraftRevision: null,
        lastEditedBy: actorId,
        createdAt: now,
        updatedAt: now,
      });
      await presentations.savePrivatePresentationTemplate({
        ...creationContext,
        id: templateId,
        sourceId,
        sourceRevision: 0,
      });
      const query = new URLSearchParams({
        expectedActorId: actorId,
        expectedWorkspaceId: workspaceId,
      });
      const stylePath = `/v1/presentation-templates/${templateId}/style?${query}`;
      const reviewed = await f.server.inject({ url: stylePath, headers });
      expect(reviewed.statusCode, reviewed.body).toBe(200);
      expect(reviewed.headers["cache-control"]).toBe("private, no-store");
      expect(reviewed.body).not.toContain("PRIVATE_TEMPLATE");
      const { style, structure, sections, polls } = reviewed.json();
      if (reuseLayout) {
        expect(structure).toEqual({
          ref: { id: templateId, digest: expect.stringMatching(/^[a-f0-9]{64}$/u) },
          slots: [null, { title: titleFrame, body: bodyFrame }],
        });
        expect(sections).toEqual({
          ref: { id: templateId, digest: expect.stringMatching(/^[a-f0-9]{64}$/u) },
          slots: [null, 0],
        });
        expect(polls).toEqual({
          ref: { id: templateId, digest: expect.stringMatching(/^[a-f0-9]{64}$/u) },
          slots: [null, { choiceCount: 2, timeLimitSeconds: pollTimer }],
        });
        expect(reviewed.body).not.toContain(sectionId);
        expect(reviewed.body).not.toContain(secondSlideId);
        expect(reviewed.body).not.toContain(pollId);
      } else {
        expect(structure).toBeUndefined();
        expect(sections).toBeUndefined();
        expect(polls).toBeUndefined();
      }
      expect(style).toEqual({
        ref: { id: templateId, digest: expect.stringMatching(/^[a-f0-9]{64}$/u) },
        experiencePreset,
        sceneDesign,
        slideTransition: "slide",
      });

      const model = modelOutput();
      const generatedPoll = {
        prompt: "Which fraction would you draw first?",
        choices: ["One quarter", "One half"],
      };
      f.provider.mockResolvedValueOnce(
        providerResponse({
          slides: model.slides.map((slide, index) =>
            reuseLayout && index === 1 ? { ...slide, interaction: generatedPoll } : slide,
          ),
        }),
      );
      const jobId = await start(f, reuseLayout);
      expect(await f.runOnce()).toBe("completed");
      const ready = await f.job(jobId, f.owner, false, presentationAccept);
      expect(ready.statusCode, ready.body).toBe(200);
      expect(String(f.provider.mock.calls[0]?.[1]?.body)).not.toContain("PRIVATE_TEMPLATE");
      const confirmation = {
        creationRequestId: randomUUID(),
        creationContext,
        jobId,
        proposalRevision: ready.json().result.presentationProposalRevision,
        slideIndices: [1],
        reviewed: true,
        templateStyle: style.ref,
        ...(reuseLayout && {
          interactionIndices: [1],
          templateStructure: structure.ref,
          templateSections: sections.ref,
          templatePolls: polls.ref,
        }),
      };
      const apply = (payload = confirmation) =>
        f.server.inject({
          method: "POST",
          url: "/v1/presentations/source-brief-drafts",
          headers,
          payload,
        });
      const stale = await apply({
        ...confirmation,
        templateStyle: { ...style.ref, digest: "0".repeat(64) },
      });
      expect(stale.statusCode, stale.body).toBe(409);
      expect(stale.json().error.code).toBe("PRESENTATION_TEMPLATE_STYLE_UNAVAILABLE");
      if (reuseLayout) {
        const staleLayout = await apply({
          ...confirmation,
          templateStructure: { ...structure.ref, digest: "1".repeat(64) },
        });
        expect(staleLayout.statusCode, staleLayout.body).toBe(409);
        expect(staleLayout.json().error.code).toBe("PRESENTATION_TEMPLATE_STRUCTURE_UNAVAILABLE");
        const staleSections = await apply({
          ...confirmation,
          templateSections: { ...sections.ref, digest: "2".repeat(64) },
        });
        expect(staleSections.statusCode, staleSections.body).toBe(409);
        expect(staleSections.json().error.code).toBe("PRESENTATION_TEMPLATE_SECTIONS_UNAVAILABLE");
        const ungrouped = await apply({
          ...confirmation,
          slideIndices: [0],
          interactionIndices: [],
          templateStructure: undefined,
        });
        expect(ungrouped.statusCode, ungrouped.body).toBe(409);
        expect(ungrouped.json().error.code).toBe("PRESENTATION_TEMPLATE_SECTIONS_UNAVAILABLE");
        const stalePolls = await apply({
          ...confirmation,
          templatePolls: { ...polls.ref, digest: "3".repeat(64) },
        });
        expect(stalePolls.statusCode, stalePolls.body).toBe(409);
        expect(stalePolls.json().error.code).toBe("PRESENTATION_TEMPLATE_POLLS_UNAVAILABLE");
        const withoutApproval = await apply({ ...confirmation, interactionIndices: [] });
        expect(withoutApproval.statusCode, withoutApproval.body).toBe(409);
        expect(withoutApproval.json().error.code).toBe("PRESENTATION_TEMPLATE_POLLS_UNAVAILABLE");
      }
      const created = await apply();
      expect(created.statusCode, created.body).toBe(201);
      const result = await presentations.getPresentation(
        workspaceId,
        created.json().presentation.id,
      );
      expect(result).toMatchObject({
        draft: {
          schemaVersion: documentVersion,
          experiencePreset,
          slideTransitionEffect: "slide",
          blocks: [
            {
              speakerNotes: model.slides[1]!.speakerNotes,
              scene: {
                schemaVersion: sceneVersion,
                design: sceneDesign,
                nodes: [
                  { text: "Quarters", ...(reuseLayout && { frame: titleFrame }) },
                  { text: model.slides[1]!.body, ...(reuseLayout && { frame: bodyFrame }) },
                ],
              },
            },
            ...(reuseLayout
              ? [
                  {
                    kind: "question",
                    question: {
                      type: "poll",
                      prompt: generatedPoll.prompt,
                      choices: generatedPoll.choices.map((label) => ({ label, isCorrect: false })),
                      timeLimitSeconds: pollTimer,
                    },
                  },
                ]
              : []),
          ],
        },
      });
      expect(JSON.stringify(result)).not.toContain("PRIVATE_TEMPLATE");
      if (reuseLayout) {
        expect(result?.draft.sections).toEqual([
          {
            id: expect.any(String),
            title: "Quarters",
            blockIds: result?.draft.blocks.map(({ id }) => id),
          },
        ]);
        expect(result?.draft.sections?.[0]?.id).not.toBe(sectionId);
      } else expect(result?.draft.sections).toBeUndefined();
      await presentations.deletePrivatePresentationTemplate(creationContext, templateId);
      expect((await f.server.inject({ url: stylePath, headers })).statusCode).toBe(404);
      const replay = await apply();
      expect(replay.statusCode, replay.body).toBe(200);
      expect(replay.json()).toEqual(created.json());
      expect((await apply({ ...confirmation, creationRequestId: randomUUID() })).statusCode).toBe(
        409,
      );
      if (reuseLayout) {
        const published = await f.server.inject({
          method: "POST",
          url: `/v1/presentations/${result!.id}/publish`,
          headers,
          payload: { expectedDraftRevision: 0 },
        });
        expect(published.statusCode, published.body).toBe(200);
        const publishedRecord = await presentations.getPresentation(workspaceId, result!.id);
        const version = await presentations.getPresentationVersion(
          workspaceId,
          publishedRecord!.currentVersionId!,
        );
        expect(version?.content.blocks[1]).toMatchObject({
          kind: "question",
          question: { prompt: generatedPoll.prompt, timeLimitSeconds: pollTimer },
        });
      }
      expect(f.provider).toHaveBeenCalledOnce();
    },
  );

  it("projects private template images separately and applies an approved placement and fill", async () => {
    const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
    const { userId: actorId, workspaceId, headers } = f.owner;
    const scope = { actorId, workspaceId };
    const presentations = createPresentationRepository(f.repository);
    const mediaIds = [randomUUID(), randomUUID()];
    const now = new Date();
    for (const id of mediaIds)
      await f.repository.createMediaAsset({
        id,
        workspaceId,
        objectKey: `private-fixture/${id}.png`,
        mimeType: "image/png",
        sizeBytes: 128,
        scanStatus: "clean",
        altText: "Upload metadata",
        createdAt: now,
      });
    const title = { x: 8, y: 9, width: 84, height: 20 };
    const body = { x: 8, y: 33, width: 37, height: 48 };
    const frame = { x: 52, y: 33, width: 40, height: 48 };
    const fillBody = { x: 8, y: 33, width: 84, height: 36 };
    const fillFrame = { x: 8, y: 74, width: 84, height: 17 };
    const fillLabel = "Facilitator reminder";
    const fill = "Invite a volunteer to draw one half.";
    const blocks = mediaIds.map((mediaId, index) => {
      const scene = createReviewedBriefPresentationScene(
        { title: "Private template heading", body: "Private template body" },
        randomUUID(),
        randomUUID(),
        language,
      );
      const image = {
        id: randomUUID(),
        type: "image",
        mediaId,
        altText: `Teaching diagram ${index + 1}`,
        frame,
        fit: "cover",
        focalPoint: { x: 25, y: 75 },
      };
      return {
        id: randomUUID(),
        kind: "content",
        layout: "title_body",
        textElements: [],
        mediaId: null,
        mediaAlt: null,
        speakerNotes: "Private template notes",
        scene: {
          ...scene,
          nodes: [
            ...scene.nodes.map((node) =>
              node.type === "text"
                ? { ...node, frame: node.role === "title" ? title : body }
                : node,
            ),
            image,
          ],
          readingOrder: [...scene.readingOrder, image.id],
        },
      };
    });
    const fillScene = createReviewedBriefPresentationScene(
      { title: "Private template heading", body: "Private template body" },
      randomUUID(),
      randomUUID(),
      language,
    );
    const markerId = randomUUID();
    const fillBlock = {
      ...blocks[0],
      id: randomUUID(),
      scene: {
        ...fillScene,
        nodes: [
          ...fillScene.nodes.map((node) =>
            node.type === "text"
              ? { ...node, frame: node.role === "title" ? title : fillBody }
              : node,
          ),
          {
            id: markerId,
            type: "text",
            role: "body",
            text: `{{${fillLabel}}}`,
            frame: fillFrame,
          },
        ],
        readingOrder: [...fillScene.readingOrder, markerId],
      },
    };
    const draft = PresentationDraftSchema.parse({
      title: "Private template title",
      schemaVersion: PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION,
      blocks: [
        ...blocks,
        fillBlock,
        { ...fillBlock, id: randomUUID() },
        { ...blocks[1], id: randomUUID() },
        { ...fillBlock, id: randomUUID() },
      ],
    });
    const sourceId = randomUUID();
    const templateId = randomUUID();
    await presentations.createPresentation({
      id: sourceId,
      workspaceId,
      title: draft.title,
      description: draft.description,
      status: "draft",
      draft,
      draftRevision: 0,
      draftSchemaVersion: draft.schemaVersion,
      currentVersionId: null,
      publishedDraftRevision: null,
      lastEditedBy: actorId,
      folderId: null,
      createdAt: now,
      updatedAt: now,
    });
    await presentations.savePrivatePresentationTemplate({
      ...scope,
      id: templateId,
      sourceId,
      sourceRevision: 0,
    });

    const endpoint = `/v1/presentation-templates/${templateId}`;
    const query = new URLSearchParams({
      expectedActorId: actorId,
      expectedWorkspaceId: workspaceId,
    });
    const style = await f.server.inject({ url: `${endpoint}/style?${query}`, headers });
    expect(style.statusCode, style.body).toBe(200);
    expect(style.body).not.toContain(mediaIds[0]);
    const { structure } = style.json();
    expect(structure).toEqual({
      ref: { id: templateId, digest: expect.stringMatching(/^[a-f0-9]{64}$/u) },
      slots: [
        null,
        null,
        { title, body: fillBody, placeholder: { label: fillLabel, frame: fillFrame } },
      ],
    });
    const reviewer = await f.signIn();
    const otherScope = new URLSearchParams({
      expectedActorId: reviewer.userId,
      expectedWorkspaceId: reviewer.workspaceId,
    });
    expect(
      (
        await f.server.inject({
          url: `${endpoint}/images?${otherScope}`,
          headers: reviewer.headers,
        })
      ).statusCode,
    ).toBe(404);
    const preview = await f.server.inject({ url: `${endpoint}/images?${query}`, headers });
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.headers["cache-control"]).toBe("private, no-store");
    const { images } = preview.json();
    expect(images).toMatchObject({
      ref: { id: templateId, digest: expect.stringMatching(/^[a-f0-9]{64}$/u) },
      slots: [
        ...mediaIds.map((mediaId, index) => ({
          title,
          body,
          image: { mediaId, altText: `Teaching diagram ${index + 1}`, frame },
        })),
        null,
      ],
    });
    expect(preview.body).not.toMatch(/Private template|private-fixture|Upload metadata/u);

    const extendedQuery = `${query}&slotRange=extended`;
    const extendedStyle = await f.server.inject({
      url: `${endpoint}/style?${extendedQuery}`,
      headers,
    });
    expect(extendedStyle.statusCode, extendedStyle.body).toBe(200);
    expect(extendedStyle.headers["cache-control"]).toBe("private, no-store");
    expect(extendedStyle.json()).toMatchObject({
      style: style.json().style,
      structure: { slots: [...structure.slots, structure.slots[2], null, structure.slots[2]] },
    });
    expect(extendedStyle.json().structure.ref.digest).not.toBe(structure.ref.digest);
    expect(extendedStyle.body).not.toContain(mediaIds[1]);
    const extendedPreview = await f.server.inject({
      url: `${endpoint}/images?${extendedQuery}`,
      headers,
    });
    expect(extendedPreview.statusCode, extendedPreview.body).toBe(200);
    expect(extendedPreview.headers["cache-control"]).toBe("private, no-store");
    expect(extendedPreview.json().images.slots).toEqual([
      ...images.slots,
      null,
      images.slots[1],
      null,
    ]);
    expect(extendedPreview.json().images.ref.digest).not.toBe(images.ref.digest);
    expect(extendedPreview.body).not.toMatch(/Private template|private-fixture|Upload metadata/u);
    expect(
      (await f.server.inject({ url: `${endpoint}?${extendedQuery}`, headers })).statusCode,
    ).toBe(400);
    expect(
      (await f.server.inject({ url: `${endpoint}/images?${query}&slotRange=invalid`, headers }))
        .statusCode,
    ).toBe(400);

    f.provider.mockResolvedValueOnce(providerResponse(modelOutput()));
    const jobId = await start(f);
    expect(await f.runOnce()).toBe("completed");
    const ready = await f.job(jobId, f.owner, false, presentationAccept);
    expect(ready.statusCode, ready.body).toBe(200);
    const providerBody = String(f.provider.mock.calls[0]?.[1]?.body);
    expect(providerBody).not.toMatch(/Private template|Teaching diagram/u);
    expect(providerBody).not.toContain(mediaIds[1]);
    expect(providerBody).not.toContain(fillLabel);
    expect(providerBody).not.toContain(fill);
    const command = {
      jobId,
      creationContext: scope,
      creationRequestId: randomUUID(),
      proposalRevision: ready.json().result.presentationProposalRevision,
      slideIndices: [2, 1],
      templateImages: { ...images.ref, slideIndices: [1] },
      templateStructure: structure.ref,
      templateFills: [{ slideIndex: 2, text: fill }],
      reviewed: true,
    };
    const apply = (payload = command) =>
      f.server.inject({
        method: "POST",
        url: "/v1/presentations/source-brief-drafts",
        headers,
        payload,
      });
    const stale = await apply({
      ...command,
      templateImages: { ...command.templateImages, digest: "0".repeat(64) },
    });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json().error.code).toBe("PRESENTATION_TEMPLATE_IMAGES_UNAVAILABLE");
    const missing = await apply({
      ...command,
      slideIndices: [0, 1, 2],
      templateFills: [{ slideIndex: 0, text: fill }],
    });
    expect(missing.statusCode, missing.body).toBe(409);
    expect(missing.json().error.code).toBe("PRESENTATION_TEMPLATE_STRUCTURE_UNAVAILABLE");
    const created = await apply();
    expect(created.statusCode, created.body).toBe(201);
    const record = await presentations.getPresentation(workspaceId, created.json().presentation.id);
    expect(JSON.stringify(record?.draft)).not.toContain(mediaIds[0]);
    expect(record?.draft.blocks[0]).toMatchObject({
      scene: {
        nodes: [
          { text: "Quarters", frame: title },
          { text: modelOutput().slides[1]!.body, frame: body },
          { type: "image", mediaId: mediaIds[1], altText: "Teaching diagram 2", frame },
        ],
      },
    });
    expect(record?.draft.blocks[1]).toMatchObject({
      scene: {
        nodes: [
          { text: "Halves", frame: title },
          { text: modelOutput().slides[2]!.body, frame: fillBody },
          { type: "text", role: "body", text: fill, frame: fillFrame },
        ],
      },
    });
    expect(JSON.stringify(record?.draft)).not.toContain(fillLabel);
    await presentations.deletePrivatePresentationTemplate(scope, templateId);
    const retry = await apply();
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json()).toEqual(created.json());
    const fresh = await apply({ ...command, creationRequestId: randomUUID() });
    expect(fresh.statusCode, fresh.body).toBe(409);
    expect(fresh.json().error.code).toBe("PRESENTATION_TEMPLATE_STRUCTURE_UNAVAILABLE");
  });

  it("sends the exact reviewed inputs and saves only selected native slides through a retry-safe Apply", async () => {
    const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
    const model = modelOutput();
    f.provider.mockResolvedValueOnce(providerResponse(model));
    const id = await start(f);
    expect(f.provider).not.toHaveBeenCalled();
    expect(await f.runOnce()).toBe("completed");
    const [url, init] = f.provider.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    const request = JSON.parse(String(init?.body));
    expect(request.messages).toHaveLength(2);
    expect(request.messages[0].content).toMatch(/untrusted/i);
    expect(JSON.parse(request.messages[1].content)).toEqual({ presentationBrief, excerpts });
    const attempts = createAuthoringAiAttemptRepository(f.repository);
    expect(await attempts.summary()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          operation: "round_brief",
          attempts: 1,
          outcomes: { succeeded: 1 },
        }),
      ]),
    );

    const ready = await f.job(id, f.owner, false, presentationAccept);
    expect(ready.statusCode, ready.body).toBe(200);
    const { result } = ready.json();
    expect(result).toEqual({
      brief: presentationBrief,
      summary: [],
      presentationProposal: {
        sourceDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
        provider: "ollama",
        model: "qwen3:8b",
        slides: model.slides.map((slide) => ({
          ...slide,
          citations: slide.citations.map((citation) => ({
            ...citation,
            locator: excerpts[0]!.locator,
          })),
        })),
      },
      presentationProposalRevision: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect((await f.job(id)).json().result).toEqual({ brief: presentationBrief, summary: [] });
    expect((await f.job(id, await f.newOwnerSession(), false, presentationAccept)).statusCode).toBe(
      404,
    );

    const presentations = createPresentationRepository(f.repository);
    expect(await presentations.listPresentations(f.owner.workspaceId)).toHaveLength(0);
    const confirmation = {
      creationRequestId: randomUUID(),
      creationContext: { actorId: f.owner.userId, workspaceId: f.owner.workspaceId },
      jobId: id,
      proposalRevision: result.presentationProposalRevision,
      slideIndices: [2, 0],
      reviewed: true,
    };
    const save = (payload = confirmation) =>
      f.server.inject({
        method: "POST",
        url: "/v1/presentations/source-brief-drafts",
        headers: f.owner.headers,
        payload,
      });
    expect((await save({ ...confirmation, proposalRevision: "0".repeat(64) })).statusCode).toBe(
      409,
    );
    const platform = createPlatformRepository(f.repository);
    await platform.setWorkerControl("authoring-ai", true);
    expect((await f.job(id, f.owner, false, presentationAccept)).statusCode).toBe(503);
    const held = await save();
    expect(held.statusCode, held.body).toBe(503);
    expect(held.headers["retry-after"]).toBe(String(AUTHORING_AI_PAUSE_RETRY_MS / 1_000));
    expect(await presentations.listPresentations(f.owner.workspaceId)).toHaveLength(0);
    await platform.setWorkerControl("authoring-ai", false);
    const created = await save();
    expect(created.statusCode, created.body).toBe(201);
    const savedId = created.json().presentation.id;
    expect(await presentations.getPresentation(f.owner.workspaceId, savedId)).toMatchObject({
      status: "draft",
      currentVersionId: null,
      draft: {
        blocks: [model.slides[0]!, model.slides[2]!].map((slide) => ({
          kind: "content",
          speakerNotes: slide.speakerNotes,
          citations: [{ locator: excerpts[0]!.locator, excerpt: slide.citations[0]!.quote }],
          scene: { nodes: [{ text: slide.title }, { text: slide.body }] },
        })),
      },
    });
    expect((await f.job(id, f.owner, true, presentationAccept)).json().status).toBe("canceled");
    await platform.setWorkerControl("authoring-ai", true);
    const replay = await save({ ...confirmation, slideIndices: [0, 2] });
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(created.json());
    const jobs = createRoundBriefJobRepository(f.repository);
    await jobs.expire(new Date(Date.now() + 11 * 60_000));
    const replayAfterPurge = await save();
    expect(replayAfterPurge.statusCode, replayAfterPurge.body).toBe(200);
    expect(replayAfterPurge.json()).toEqual(created.json());
    expect(await presentations.listPresentations(f.owner.workspaceId)).toHaveLength(1);
    expect(f.provider).toHaveBeenCalledOnce();
  });

  const chartExcerpt = {
    id: "approved-comparison",
    locator: "Private workshop table",
    text: "Task | Time (minutes)\nMatching | 3.5\nExplaining | 6",
  };
  const otherComparisonExcerpt = {
    ...chartExcerpt,
    id: "comparison-for-text-only",
    text: "Task | Votes\nMatching | 2\nExplaining | 4",
  };

  async function reviewVisualTemplate(
    f: Awaited<ReturnType<typeof fixture>>,
    title: string,
    scenes: PresentationSceneDraft[],
    slotRange?: "extended",
  ) {
    const { workspaceId, userId: actorId, headers } = f.owner;
    const workspace = createPresentationRepository(f.repository);
    const templateId = randomUUID();
    const sourceId = randomUUID();
    const now = new Date();
    const templateDraft = PresentationDraftSchema.parse({
      title,
      description: "",
      schemaVersion: PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION,
      blocks: scenes.map((scene) => ({
        id: randomUUID(),
        kind: "content",
        layout: "title_body",
        textElements: [],
        mediaId: null,
        mediaAlt: null,
        speakerNotes: "",
        scene,
      })),
    });
    await workspace.createPresentation({
      id: sourceId,
      workspaceId,
      title: templateDraft.title,
      description: templateDraft.description,
      status: "draft",
      draft: templateDraft,
      draftRevision: 0,
      draftSchemaVersion: templateDraft.schemaVersion,
      currentVersionId: null,
      folderId: null,
      publishedDraftRevision: null,
      lastEditedBy: actorId,
      createdAt: now,
      updatedAt: now,
    });
    await workspace.savePrivatePresentationTemplate({
      id: templateId,
      workspaceId,
      actorId,
      sourceId,
      sourceRevision: 0,
    });
    const templateQuery = new URLSearchParams({
      expectedActorId: actorId,
      expectedWorkspaceId: workspaceId,
    });
    if (slotRange) templateQuery.set("slotRange", slotRange);
    const preview = await f.server.inject({
      url: `/v1/presentation-templates/${templateId}/style?${templateQuery}`,
      headers,
    });
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.headers["cache-control"]).toBe("private, no-store");
    return { templateId, preview, workspace };
  }

  it("writes exact approved chart data into private template frames only after chart approval", async () => {
    const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
    const { workspaceId, userId: actorId } = f.owner;
    const chartId = randomUUID();
    const frames = {
      title: { x: 5, y: 5, width: 90, height: 17 },
      body: { x: 61, y: 30, width: 34, height: 62 },
      chart: { x: 5, y: 29, width: 50, height: 64 },
    };
    const scene = createReviewedBriefPresentationScene(
      { title: "PRIVATE_TEMPLATE_HEADING", body: "PRIVATE_TEMPLATE_TEXT" },
      randomUUID(),
      randomUUID(),
      language,
      {
        chartId,
        chart: {
          sourceId: "private-chart",
          locator: "PRIVATE_TEMPLATE_LOCATOR",
          quote: "Task | Private total\nPRIVATE_TEMPLATE_CATEGORY | 77\nOther category | 82",
        },
      },
    );
    const { templateId, preview, workspace } = await reviewVisualTemplate(
      f,
      "Private comparison layout",
      [
        {
          ...scene,
          nodes: scene.nodes.map((node) =>
            node.type === "chart"
              ? { ...node, frame: frames.chart }
              : node.type === "text"
                ? { ...node, frame: frames[node.role] }
                : node,
          ),
        },
      ],
    );
    expect(preview.json().structure).toBeUndefined();
    const { chartStructure } = preview.json();
    expect(chartStructure).toEqual({
      slots: [frames],
      ref: { id: templateId, format: "chart", digest: expect.stringMatching(/^[a-f0-9]{64}$/u) },
    });
    expect(preview.body).not.toContain("PRIVATE_TEMPLATE");
    expect(preview.body).not.toContain(chartId);
    const offered = modelOutput();
    const proposal = {
      slides: offered.slides.map((slide, index) => ({
        ...slide,
        chartSourceId: index === 0 ? chartExcerpt.id : null,
      })),
    };
    f.provider.mockResolvedValueOnce(providerResponse(proposal));
    const approvedExcerpts = [...excerpts, chartExcerpt, otherComparisonExcerpt];
    const response = await f.submit(
      { ...input, excerpts: approvedExcerpts, presentationChartSourceIds: [chartExcerpt.id] },
      f.owner,
      presentationAccept,
    );
    expect(response.statusCode, response.body).toBe(202);
    const jobId = response.json<RoundBriefJob>().id;
    expect(await f.runOnce()).toBe("completed");
    const request = JSON.parse(String(f.provider.mock.calls[0]?.[1]?.body));
    expect(request.messages[0].content).toContain(
      "Write each slide's title, body, speaker notes, and any poll prompt and choices so they make sense without the chart, even when chartSourceId is non-null.",
    );
    expect(JSON.parse(request.messages[1].content)).toEqual({
      presentationBrief,
      excerpts: approvedExcerpts,
      comparisonChartSourceIds: [chartExcerpt.id],
    });
    expect(request.format.properties.slides.items.properties).toHaveProperty("chartSourceId");
    expect(request.format.properties.slides.items.required).toContain("chartSourceId");
    const ready = await f.job(jobId, f.owner, false, presentationAccept);
    const { result } = ready.json();
    expect(result.presentationProposal.slides[0].chart).toEqual({
      sourceId: chartExcerpt.id,
      locator: chartExcerpt.locator,
      quote: chartExcerpt.text,
    });
    expect(result.presentationProposal.slides[0]).not.toHaveProperty("chartSourceId");

    const confirmation = {
      creationRequestId: randomUUID(),
      creationContext: { actorId: f.owner.userId, workspaceId: f.owner.workspaceId },
      jobId,
      proposalRevision: result.presentationProposalRevision,
      slideIndices: [0],
      reviewed: true,
    };
    const save = (
      payload: typeof confirmation &
        Pick<CreateSourcePresentationBriefDraft, "chartSlideIndex" | "templateStructure">,
    ) =>
      f.server.inject({
        method: "POST",
        url: "/v1/presentations/source-brief-drafts",
        headers: f.owner.headers,
        payload,
      });
    const withoutChart = await save({ ...confirmation, creationRequestId: randomUUID() });
    expect(withoutChart.statusCode, withoutChart.body).toBe(201);
    const read = (id: string) =>
      f.server.inject({ url: `/v1/presentations/${id}`, headers: f.owner.headers });
    const plain = await read(withoutChart.json().presentation.id);
    expect(
      plain
        .json()
        .presentation.draft.blocks[0].scene.nodes.map(({ type }: { type: string }) => type),
    ).toEqual(["text", "text"]);
    expect(plain.body).not.toContain(chartExcerpt.locator);

    const unapproved = await save({ ...confirmation, templateStructure: chartStructure.ref });
    expect(unapproved.statusCode, unapproved.body).toBe(409);
    expect(unapproved.json().error.code).toBe("PRESENTATION_TEMPLATE_STRUCTURE_UNAVAILABLE");
    const approved = { ...confirmation, chartSlideIndex: 0, templateStructure: chartStructure.ref };
    const stale = await save({
      ...approved,
      templateStructure: { ...chartStructure.ref, digest: "0".repeat(64) },
    });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json().error.code).toBe("PRESENTATION_TEMPLATE_STRUCTURE_UNAVAILABLE");
    const saved = await save(approved);
    expect(saved.statusCode, saved.body).toBe(201);
    const id = saved.json().presentation.id;
    const chartBlock = (await read(id)).json().presentation.draft.blocks[0];
    const chart = {
      type: "chart",
      chartType: "bar",
      categories: ["Matching", "Explaining"],
      series: [{ name: "Time (minutes)", values: [3.5, 6] }],
      summary: "Task · Matching: 3.5 · Explaining: 6",
    };
    expect(chartBlock.scene.nodes).toMatchObject([
      { type: "text", role: "title", frame: frames.title },
      { type: "text", role: "body", frame: frames.body },
      { ...chart, frame: frames.chart },
    ]);
    expect(JSON.stringify(chartBlock)).not.toContain("PRIVATE_TEMPLATE");
    expect(chartBlock.citations).toContainEqual({
      locator: chartExcerpt.locator,
      excerpt: chartExcerpt.text,
    });
    expect((await save(confirmation)).statusCode).toBe(409);
    await workspace.deletePrivatePresentationTemplate({ workspaceId, actorId }, templateId);
    expect((await f.job(jobId, f.owner, true, presentationAccept)).json().status).toBe("canceled");
    const replay = await save(approved);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(saved.json());

    const published = await f.server.inject({
      method: "POST",
      url: `/v1/presentations/${id}/publish`,
      headers: f.owner.headers,
      payload: { expectedDraftRevision: 0 },
    });
    expect(published.statusCode, published.body).toBe(200);
    const record = await workspace.getPresentation(f.owner.workspaceId, id);
    const version = await workspace.getPresentationVersion(
      f.owner.workspaceId,
      record!.currentVersionId!,
    );
    const participant = presentationParticipantBlock(version!.content.blocks[0]!);
    const shared = projectPresentationReview(version!, {
      expiresAt: new Date(Date.now() + 60_000),
    });
    for (const delivered of [participant, shared.blocks[0]]) {
      expect(delivered).toMatchObject({
        scene: {
          nodes: expect.arrayContaining([
            expect.objectContaining({ ...chart, frame: frames.chart }),
          ]),
        },
      });
      const publicView = JSON.stringify(delivered);
      expect(publicView).not.toContain(chartExcerpt.locator);
      expect(publicView).not.toContain(chartExcerpt.id);
      expect(delivered).not.toHaveProperty("citations");
      expect(delivered).not.toHaveProperty("sourceDisclosure");
    }
  });

  const sequence = {
    id: "approved-sequence",
    locator: "Private workshop procedure",
    text: "1. Review the request\n2. Confirm the evidence\n3. Record the decision",
  };

  it("uses private template geometry for a separately approved cited sequence diagram", async () => {
    const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
    const title = { x: 5, y: 5, width: 90, height: 17 };
    const body = { x: 5, y: 75, width: 90, height: 19 };
    const steps = [6, 36, 66].map((x) => ({ x, y: 35, width: 24, height: 28 }));
    const plainScene = createReviewedBriefPresentationScene(
      { title: "PRIVATE_TEMPLATE_TITLE", body: "PRIVATE_TEMPLATE_BODY" },
      randomUUID(),
      randomUUID(),
      language,
    );
    const scene = createReviewedBriefPresentationScene(
      { title: "PRIVATE_TEMPLATE_DIAGRAM_TITLE", body: "PRIVATE_TEMPLATE_DIAGRAM_BODY" },
      randomUUID(),
      randomUUID(),
      language,
      {
        diagramId: randomUUID,
        diagram: {
          sourceId: "private-layout",
          locator: "PRIVATE_TEMPLATE_LOCATOR",
          quote: "1. PRIVATE_TEMPLATE_FIRST\n2. PRIVATE_TEMPLATE_SECOND\n3. PRIVATE_TEMPLATE_THIRD",
        },
      },
    );
    let stepIndex = 0;
    const layoutScene: PresentationSceneDraft = {
      ...scene,
      nodes: scene.nodes.map((node) => {
        if (node.type === "text") return { ...node, frame: node.role === "title" ? title : body };
        if (node.type === "shape") return { ...node, frame: steps[stepIndex++]! };
        if (node.type === "connector")
          return {
            ...node,
            from: { ...node.from, anchor: "right" },
            to: { ...node.to, anchor: "left" },
            label: "PRIVATE_TEMPLATE_CONNECTOR",
          };
        return node;
      }),
    };
    const { templateId, preview, workspace } = await reviewVisualTemplate(
      f,
      "Private sequence layout",
      [plainScene, layoutScene],
    );
    const { structure, chartStructure, diagramStructure } = preview.json();
    expect(structure.slots[1]).toBeNull();
    expect(chartStructure).toBeUndefined();
    expect(diagramStructure).toEqual({
      slots: [
        structure.slots[0],
        {
          title,
          body,
          diagram: {
            steps,
            connectors: [
              { from: "right", to: "left" },
              { from: "right", to: "left" },
            ],
          },
        },
      ],
      ref: { id: templateId, format: "diagram", digest: expect.stringMatching(/^[a-f0-9]{64}$/u) },
    });
    expect(preview.body).not.toContain("PRIVATE_TEMPLATE");
    for (const { id } of scene.nodes) expect(preview.body).not.toContain(id);
    const textOnly = {
      id: "sequence-for-text-only",
      locator: "Other procedure",
      text: "1. Gather ideas\n2. Choose a priority",
    };
    const [slide] = modelOutput().slides;
    const cited = { sourceId: sequence.id, quote: "Confirm the evidence" };
    f.provider.mockResolvedValueOnce(
      providerResponse({
        slides: [
          { ...slide, citations: [{ sourceId: textOnly.id, quote: "Gather ideas" }] },
          { ...slide, title: "Check the evidence", citations: [cited] },
          { ...slide, title: "Review the decision", citations: [cited] },
        ],
      }),
    );
    const selectedExcerpts = [textOnly, sequence];
    const turn = {
      ...input,
      excerpts: selectedExcerpts,
      presentationDiagramSourceIds: [sequence.id],
    };
    const response = await f.submit(turn, f.owner, presentationAccept);
    expect(response.statusCode, response.body).toBe(202);
    const jobId = response.json<RoundBriefJob>().id;
    expect(await f.runOnce()).toBe("completed");
    const request = JSON.parse(String(f.provider.mock.calls[0]?.[1]?.body));
    expect(JSON.parse(request.messages[1].content)).toEqual({
      presentationBrief,
      excerpts: selectedExcerpts,
      sequenceDiagramSourceIds: [sequence.id],
    });
    const ready = await f.job(jobId, f.owner, false, presentationAccept);
    const { result } = ready.json();
    expect(
      result.presentationProposal.slides.map(({ diagram }: { diagram?: unknown }) => diagram),
    ).toEqual([
      undefined,
      { sourceId: sequence.id, locator: sequence.locator, quote: sequence.text },
      undefined,
    ]);

    const confirmation = {
      creationRequestId: randomUUID(),
      creationContext: { actorId: f.owner.userId, workspaceId: f.owner.workspaceId },
      jobId,
      proposalRevision: result.presentationProposalRevision,
      slideIndices: [1],
      reviewed: true,
    };
    const save = (
      payload: typeof confirmation &
        Pick<CreateSourcePresentationBriefDraft, "diagramSlideIndex" | "templateStructure">,
    ) =>
      f.server.inject({
        method: "POST",
        url: "/v1/presentations/source-brief-drafts",
        headers: f.owner.headers,
        payload,
      });
    const plain = await save({ ...confirmation, creationRequestId: randomUUID() });
    expect(plain.statusCode, plain.body).toBe(201);
    const read = (id: string) => workspace.getPresentation(f.owner.workspaceId, id);
    const plainSlide = (await read(plain.json().presentation.id))?.draft.blocks[0];
    expect(plainSlide).toMatchObject({ scene: { nodes: [{ type: "text" }, { type: "text" }] } });

    const unapproved = await save({ ...confirmation, templateStructure: diagramStructure.ref });
    expect(unapproved.statusCode, unapproved.body).toBe(409);
    expect(unapproved.json().error.code).toBe("PRESENTATION_TEMPLATE_STRUCTURE_UNAVAILABLE");
    const approved = {
      ...confirmation,
      diagramSlideIndex: 1,
      templateStructure: diagramStructure.ref,
    };
    const saved = await save(approved);
    expect(saved.statusCode, saved.body).toBe(201);
    const id = saved.json().presentation.id;
    const draft = await read(id);
    const diagramBlock = draft?.draft.blocks[0];
    expect(diagramBlock).toMatchObject({
      citations: expect.arrayContaining([{ locator: sequence.locator, excerpt: sequence.text }]),
    });
    const nodes = diagramBlock?.kind === "content" ? diagramBlock.scene?.nodes : undefined;
    const shapes = nodes?.filter(({ type }) => type === "shape");
    expect(shapes).toHaveLength(3);
    expect(nodes?.filter(({ type }) => type === "connector")).toMatchObject(
      [0, 1].map((index) => ({
        from: { nodeId: shapes?.[index]?.id, anchor: "right" },
        to: { nodeId: shapes?.[index + 1]?.id, anchor: "left" },
        label: "",
      })),
    );
    expect(JSON.stringify(draft?.draft)).not.toContain("PRIVATE_TEMPLATE");
    expect((await save(confirmation)).statusCode).toBe(409);
    await workspace.deletePrivatePresentationTemplate(confirmation.creationContext, templateId);
    expect((await f.job(jobId, f.owner, true, presentationAccept)).json().status).toBe("canceled");
    const replay = await save(approved);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(saved.json());

    const publish = await f.server.inject({
      method: "POST",
      url: `/v1/presentations/${id}/publish`,
      headers: f.owner.headers,
      payload: { expectedDraftRevision: 0 },
    });
    expect(publish.statusCode, publish.body).toBe(200);
    const published = await read(id);
    const version = await workspace.getPresentationVersion(
      f.owner.workspaceId,
      published!.currentVersionId!,
    );
    const shared = projectPresentationReview(version!, {
      expiresAt: new Date(Date.now() + 60_000),
    });
    const participant = presentationParticipantBlock(version!.content.blocks[0]!);
    const labels = ["Review the request", "Confirm the evidence", "Record the decision"];
    for (const delivered of [participant, shared.blocks[0]]) {
      expect(delivered).toMatchObject({
        scene: {
          nodes: expect.arrayContaining(
            labels.map((label, index) =>
              expect.objectContaining({
                type: "shape",
                label,
                frame: steps[index],
              }),
            ),
          ),
        },
      });
      expect(JSON.stringify(delivered)).not.toContain(sequence.locator);
      expect(JSON.stringify(delivered)).not.toContain(sequence.id);
      expect(delivered).not.toHaveProperty("citations");
      expect(delivered).not.toHaveProperty("sourceDisclosure");
    }
  });

  it("rejects model-generated diagram data", async () => {
    const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
    const [slide] = modelOutput().slides;
    f.provider.mockResolvedValueOnce(
      providerResponse({ slides: [{ ...slide, diagram: { steps: ["Invented step"] } }] }),
    );
    const admitted = await f.submit(
      { ...input, excerpts: [...excerpts, sequence], presentationDiagramSourceIds: [sequence.id] },
      f.owner,
      presentationAccept,
    );
    expect(admitted.statusCode, admitted.body).toBe(202);
    expect(await f.runOnce()).toBe("failed");
  });

  it.each([
    ["chart without approval", false, { chartSourceId: chartExcerpt.id }],
    ["chart from unapproved ID", true, { chartSourceId: "unapproved" }],
    ["chart from a text-only comparison", true, { chartSourceId: otherComparisonExcerpt.id }],
    ["chart from a prose excerpt", true, { chartSourceId: excerpts[0]!.id }],
    ["chart with model-supplied data", true, { chartSourceId: chartExcerpt.id, values: [2, 4] }],
  ] as const)("rejects a %s in Presentation model output", async (_title, approve, suggestion) => {
    const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
    const [slide] = modelOutput().slides;
    f.provider.mockResolvedValueOnce(providerResponse({ slides: [{ ...slide, ...suggestion }] }));
    const generation = await f.submit(
      {
        ...input,
        excerpts: [...excerpts, chartExcerpt, otherComparisonExcerpt],
        ...(approve ? { presentationChartSourceIds: [chartExcerpt.id] } : {}),
      },
      f.owner,
      presentationAccept,
    );
    expect(generation.statusCode, generation.body).toBe(202);
    expect(await f.runOnce()).toBe("failed");
    const result = await f.job(
      generation.json<RoundBriefJob>().id,
      f.owner,
      false,
      presentationAccept,
    );
    expect(result.json()).toMatchObject({
      status: "failed",
      errorCode: "ROUND_BRIEF_GENERATION_FAILED",
    });
  });

  it("offers polls only for an opted-in turn and delivers only separately approved polls", async () => {
    const workspaceId = randomUUID();
    const f = await fixture(
      {
        FEATURE_PRESENTATIONS: "true",
        FEATURE_PRESENTATION_REALTIME: "true",
        EVIDENCE_FEATURES_WORKSPACE_ALLOWLIST: workspaceId,
      },
      workspaceId,
    );
    const poll = {
      prompt: "Which model would you discuss first?",
      choices: ["Quarters", "Halves"],
    };
    const model = modelOutput();
    const offered = {
      slides: model.slides.map((slide, index) =>
        index < 2 ? { ...slide, interaction: poll } : slide,
      ),
    };
    const invalid = await f.submit({ prompt, language, excerpts, presentationInteractions: true });
    expect(invalid.statusCode, invalid.body).toBe(400);

    const legacyId = await start(f);
    f.provider.mockResolvedValueOnce(providerResponse(offered));
    expect(await f.runOnce()).toBe("failed");
    expect((await f.job(legacyId, f.owner, false, presentationAccept)).json().status).toBe(
      "failed",
    );
    const legacyRequest = JSON.parse(String(f.provider.mock.calls[0]?.[1]?.body));
    expect(legacyRequest.format.properties.slides.items.properties).not.toHaveProperty(
      "interaction",
    );

    const approvedTurn = { ...input, presentationInteractions: true, requestId: randomUUID() };
    const admitted = await f.submit(approvedTurn, f.owner, presentationAccept);
    expect(admitted.statusCode, admitted.body).toBe(202);
    expect(
      (
        await f.submit(
          { ...approvedTurn, presentationInteractions: undefined },
          f.owner,
          presentationAccept,
        )
      ).statusCode,
    ).toBe(409);
    f.provider.mockResolvedValueOnce(providerResponse(offered));
    expect(await f.runOnce()).toBe("completed");
    const reviewedRequest = JSON.parse(String(f.provider.mock.calls[1]?.[1]?.body));
    expect(reviewedRequest.format.properties.slides.items.properties).toHaveProperty("interaction");
    expect(JSON.parse(reviewedRequest.messages[1].content)).toEqual({
      presentationBrief,
      excerpts,
    });
    const jobId = admitted.json<RoundBriefJob>().id;
    const ready = await f.job(jobId, f.owner, false, presentationAccept);
    expect(ready.statusCode, ready.body).toBe(200);
    const { result } = ready.json<RoundBriefJob>();
    expect(result?.presentationProposal?.slides[0]?.interaction).toEqual(poll);
    expect(result?.presentationProposal?.slides[1]?.interaction).toEqual(poll);
    const save = {
      creationRequestId: randomUUID(),
      creationContext: { actorId: f.owner.userId, workspaceId: f.owner.workspaceId },
      jobId,
      proposalRevision: result?.presentationProposalRevision,
      slideIndices: [0, 1],
      interactionIndices: [1],
      reviewed: true,
    };
    const saved = await f.server.inject({
      method: "POST",
      url: "/v1/presentations/source-brief-drafts",
      headers: f.owner.headers,
      payload: save,
    });
    expect(saved.statusCode, saved.body).toBe(201);
    const id = saved.json().presentation.id;
    const published = await f.server.inject({
      method: "POST",
      url: `/v1/presentations/${id}/publish`,
      headers: f.owner.headers,
      payload: { expectedDraftRevision: 0 },
    });
    expect(published.statusCode, published.body).toBe(200);
    const presentations = createPresentationRepository(f.repository);
    const record = await presentations.getPresentation(f.owner.workspaceId, id);
    const version = await presentations.getPresentationVersion(
      f.owner.workspaceId,
      record!.currentVersionId!,
    );
    expect(version?.content.blocks).toMatchObject([
      { kind: "content" },
      { kind: "content" },
      {
        kind: "question",
        question: {
          type: "poll",
          prompt: poll.prompt,
          basePoints: 0,
          maxSelections: 1,
          choices: [
            { label: "Quarters", isCorrect: false },
            { label: "Halves", isCorrect: false },
          ],
        },
      },
    ]);

    const hosted = await f.server.inject({
      method: "POST",
      url: "/v1/presentation-sessions",
      headers: f.owner.headers,
      payload: { presentationId: id },
    });
    expect(hosted.statusCode, hosted.body).toBe(201);
    const { snapshot: lobby, controlToken } = hosted.json();
    const roomPath = `/v1/presentation-sessions/${lobby.sessionId}`;
    const joined = await f.server.inject({
      method: "POST",
      url: "/v1/presentation-sessions/join",
      payload: { code: lobby.code, nickname: "River" },
    });
    expect(joined.statusCode, joined.body).toBe(201);
    const stagePass = await f.server.inject({
      method: "POST",
      url: `${roomPath}/stage-pass`,
      headers: f.owner.headers,
    });
    expect(stagePass.statusCode, stagePass.body).toBe(201);

    for (const expectedRevision of [0, 1, 2]) {
      const advanced = await f.server.inject({
        method: "POST",
        url: `${roomPath}/command`,
        payload: {
          sessionId: lobby.sessionId,
          controlToken,
          action: "advance",
          commandId: randomUUID(),
          expectedRevision,
        },
      });
      expect(advanced.statusCode, advanced.body).toBe(200);
    }
    for (const [view, token] of [
      ["participant", joined.json().participantToken],
      ["stage", stagePass.json().stageToken],
    ]) {
      const delivered = await f.server.inject({
        url: `${roomPath}/${view}`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(delivered.statusCode, delivered.body).toBe(200);
      const { snapshot } = delivered.json();
      expect(snapshot).toMatchObject({
        phase: "question_open",
        blockCount: 3,
        currentBlock: {
          kind: "question",
          question: {
            type: "poll",
            prompt: poll.prompt,
            maxSelections: 1,
            choices: poll.choices.map((label) => ({ label, id: expect.any(String) })),
          },
        },
      });
      expect(snapshot.currentBlock.question.choices[0]).not.toHaveProperty("isCorrect");
      expect(snapshot.currentBlock).not.toHaveProperty("citations");
    }
    expect(f.provider).toHaveBeenCalledTimes(2);
  });

  it("gives an actionable insertion response for a valid legacy draft that cannot upgrade", async () => {
    const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
    f.provider.mockResolvedValueOnce(providerResponse(modelOutput()));
    const jobId = await start(f);
    expect(await f.runOnce()).toBe("completed");
    const { result } = (
      await f.job(jobId, f.owner, false, presentationAccept)
    ).json<RoundBriefJob>();
    const created = await f.server.inject({
      method: "POST",
      url: "/v1/presentations",
      headers: f.owner.headers,
      payload: { title: "Legacy saved deck" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const { presentation } = created.json<{ presentation: PresentationRecord }>();
    const block = presentation.draft.blocks[0]!;
    const lowerId = "abcde123-4567-4def-8abc-123456789abc";
    const saved = await f.server.inject({
      method: "PUT",
      url: `/v1/presentations/${presentation.id}/draft`,
      headers: f.owner.headers,
      payload: {
        schemaVersion: 2,
        expectedRevision: presentation.draftRevision,
        mutationId: randomUUID(),
        draft: {
          ...presentation.draft,
          blocks: [
            { ...block, id: lowerId },
            { ...block, id: lowerId.toUpperCase() },
          ],
        },
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const presentations = createPresentationRepository(f.repository);
    const read = () => presentations.getPresentation(f.owner.workspaceId, presentation.id);
    const before = await read();
    expect(before).toMatchObject({ draftRevision: 1, draft: { schemaVersion: 2 } });
    const response = await f.server.inject({
      method: "POST",
      url: `/v1/presentations/${presentation.id}/blocks/source-brief-proposals`,
      headers: f.owner.headers,
      payload: {
        mutationId: randomUUID(),
        creationContext: { actorId: f.owner.userId, workspaceId: f.owner.workspaceId },
        jobId,
        proposalRevision: result?.presentationProposalRevision,
        slideIndices: [0],
        reviewed: true,
        expectedRevision: 1,
        afterBlockId: lowerId,
      },
    });
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json().error.code).toBe("PRESENTATION_BRIEF_TARGET_INCOMPATIBLE");
    expect(await read()).toEqual(before);
  });

  it("inserts the approved slides at the reviewed revision, with an exact retry after cancellation", async () => {
    const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
    const model = modelOutput();
    f.provider.mockResolvedValueOnce(providerResponse(model));
    const jobId = await start(f);
    expect(await f.runOnce()).toBe("completed");
    const ready = await f.job(jobId, f.owner, false, presentationAccept);
    const { result } = ready.json<RoundBriefJob>();
    const creationContext = { actorId: f.owner.userId, workspaceId: f.owner.workspaceId };
    const deck = await f.server.inject({
      method: "POST",
      url: "/v1/presentations/reviewed-brief-drafts",
      headers: f.owner.headers,
      payload: {
        creationRequestId: randomUUID(),
        creationContext,
        title: "Existing deck",
        description: "Keep the original title and slides.",
        language,
        reviewed: true,
        slides: [
          { title: "Agenda", body: "Meet the team.", speakerNotes: "Welcome everyone." },
          { title: "Wrap up", body: "Choose an action.", speakerNotes: "Collect next steps." },
        ],
      },
    });
    expect(deck.statusCode, deck.body).toBe(201);
    const { presentation: original } = deck.json();
    const confirmation = {
      mutationId: randomUUID(),
      creationContext,
      jobId,
      proposalRevision: result?.presentationProposalRevision,
      slideIndices: [2, 0],
      reviewed: true,
      expectedRevision: original.draftRevision,
      afterBlockId: original.draft.blocks[0].id,
    };
    const insert = (payload: unknown = confirmation, presentationId: string = original.id) =>
      f.server.inject({
        method: "POST",
        url: `/v1/presentations/${presentationId}/blocks/source-brief-proposals`,
        headers: { ...f.owner.headers, "content-type": "application/json" },
        payload: JSON.stringify(payload),
      });
    const presentations = createPresentationRepository(f.repository);
    const stored = () => presentations.getPresentation(f.owner.workspaceId, original.id);

    const invalidContext = await insert({
      ...confirmation,
      creationContext: { ...creationContext, actorId: randomUUID() },
    });
    expect(invalidContext.statusCode, invalidContext.body).toBe(409);
    expect(invalidContext.json().error.code).toBe("PRESENTATION_BRIEF_IDENTITY_CHANGED");
    expect((await insert({ ...confirmation, reviewed: false })).statusCode).toBe(400);
    expect((await insert(confirmation, randomUUID())).statusCode).toBe(404);
    const stale = await insert({ ...confirmation, expectedRevision: original.draftRevision + 1 });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json().error.code).toBe("STALE_DRAFT");
    const missingAnchor = await insert({ ...confirmation, afterBlockId: randomUUID() });
    expect(missingAnchor.statusCode, missingAnchor.body).toBe(422);
    expect(missingAnchor.json().error.code).toBe("PRESENTATION_BRIEF_ANCHOR_UNAVAILABLE");
    expect(await stored()).toMatchObject({
      draftRevision: original.draftRevision,
      draft: original.draft,
    });
    const platform = createPlatformRepository(f.repository);
    await platform.setWorkerControl("authoring-ai", true);
    expect((await insert()).statusCode).toBe(503);
    await platform.setWorkerControl("authoring-ai", false);

    const results = await Promise.all([insert(), insert()]);
    for (const response of results) {
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.json()).toEqual({ presentation: { id: original.id } });
    }
    const saved = await stored();
    expect(saved).toMatchObject({
      title: original.title,
      description: original.description,
      draftRevision: original.draftRevision + 1,
      currentVersionId: original.currentVersionId,
    });
    expect(saved?.draft.blocks).toEqual([
      original.draft.blocks[0],
      ...[model.slides[0]!, model.slides[2]!].map((slide) =>
        expect.objectContaining({
          kind: "content",
          speakerNotes: slide.speakerNotes,
          citations: [{ locator: excerpts[0]!.locator, excerpt: slide.citations[0]!.quote }],
          scene: expect.objectContaining({
            nodes: [
              expect.objectContaining({ text: slide.title, lang: "en" }),
              expect.objectContaining({ text: slide.body, lang: "en" }),
            ],
          }),
        }),
      ),
      original.draft.blocks[1],
    ]);
    expect((await f.job(jobId, f.owner, true, presentationAccept)).json().status).toBe("canceled");
    await platform.setWorkerControl("authoring-ai", true);
    expect((await insert({ ...confirmation, slideIndices: [0, 2] })).statusCode).toBe(200);
    expect((await insert({ ...confirmation, afterBlockId: null })).statusCode).toBe(409);
    expect(await stored()).toEqual(saved);
    await presentations.archivePresentation(f.owner.workspaceId, original.id, true);
    const archivedRetry = await insert();
    expect(archivedRetry.statusCode, archivedRetry.body).toBe(200);
    expect(archivedRetry.json()).toEqual({ presentation: { id: original.id } });
    const archivedWrite = await insert({
      ...confirmation,
      mutationId: randomUUID(),
      expectedRevision: saved?.draftRevision,
    });
    expect(archivedWrite.statusCode, archivedWrite.body).toBe(409);
    expect(archivedWrite.json().error.code).toBe("PRESENTATION_BRIEF_TARGET_UNAVAILABLE");
    expect(await stored()).toMatchObject({
      status: "archived",
      draftRevision: saved?.draftRevision,
      draft: saved?.draft,
    });
    await presentations.archivePresentation(f.owner.workspaceId, original.id, false);
    expect(await presentations.listPresentations(f.owner.workspaceId)).toHaveLength(1);
    expect(f.provider).toHaveBeenCalledOnce();
  });

  it.each(["catalog-only sources", "mixed sources"] as const)(
    "generates and saves cited slides from %s",
    async (selection) => {
      const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
      const { round, refs, metadata } = await reviewedCatalog(f);
      const selected = selection === "mixed sources" ? excerpts : [];
      const description = {
        id: "catalog:round:description",
        locator: "Library Round description",
        text: metadata.round.description,
      };
      const starterTitle = {
        id: "catalog:starter:title",
        locator: "Built-in starter title",
        text: metadata.starter.title,
      };
      const citedSources = [description, starterTitle, ...(selected.length ? [selected[0]!] : [])];
      const slides = citedSources.map((source) => ({
        title: source.locator,
        body: source.text,
        speakerNotes: "Invite participants to discuss.",
        citations: [{ sourceId: source.id, quote: source.text }],
      }));
      f.provider.mockResolvedValueOnce(providerResponse({ slides }));
      const request = { ...input, excerpts: selected, catalog: refs, requestId: randomUUID() };
      const admitted = await f.submit(request, f.owner, presentationAccept);
      expect(admitted.statusCode, admitted.body).toBe(202);
      expect(await f.runOnce()).toBe("completed");

      const providerRequest = JSON.parse(String(f.provider.mock.calls[0]?.[1]?.body));
      expect(providerRequest.messages[0].content).toMatch(/untrusted/i);
      expect(JSON.parse(providerRequest.messages[1].content)).toEqual({
        presentationBrief,
        excerpts: [
          ...selected,
          { id: "catalog:round:title", locator: "Library Round title", text: metadata.round.title },
          description,
          starterTitle,
          {
            id: "catalog:starter:description",
            locator: "Built-in starter description",
            text: metadata.starter.description,
          },
          {
            id: "catalog:starter:audience",
            locator: "Built-in starter audience",
            text: metadata.starter.audience,
          },
          {
            id: "catalog:starter:duration",
            locator: "Built-in starter duration (minutes)",
            text: String(metadata.starter.durationMinutes),
          },
        ],
      });
      const { id } = admitted.json<RoundBriefJob>();
      const ready = await f.job(id, f.owner, false, presentationAccept);
      expect(ready.statusCode, ready.body).toBe(200);
      const { result } = ready.json<RoundBriefJob>();
      expect(result).toEqual({
        brief: presentationBrief,
        summary: [],
        presentationProposal: {
          sourceDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
          provider: "ollama",
          model: "qwen3:8b",
          slides: slides.map((slide, index) => ({
            ...slide,
            citations: [{ ...slide.citations[0], locator: citedSources[index]!.locator }],
          })),
        },
        presentationProposalRevision: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
      const complete = await createRoundBriefJobRepository(f.repository).get(
        { id, actorId: f.owner.userId, workspaceId: f.owner.workspaceId },
        new Date(),
      );
      expect(complete).toMatchObject({ status: "ready", payload: null });
      expect(ready.body).not.toContain(refs.round.digest);
      expect(ready.body).not.toContain(refs.starter.digest);

      await f.repository.updateQuiz(f.owner.workspaceId, round.id, {
        ...round.draft,
        description: "A newer description that was never approved.",
      });
      const retry = await f.submit(request, f.owner, presentationAccept);
      expect(retry.statusCode, retry.body).toBe(202);
      expect(retry.json()).toEqual(ready.json());
      expect(f.provider).toHaveBeenCalledOnce();
      const saved = await f.server.inject({
        method: "POST",
        url: "/v1/presentations/source-brief-drafts",
        headers: f.owner.headers,
        payload: {
          creationRequestId: randomUUID(),
          creationContext: { actorId: f.owner.userId, workspaceId: f.owner.workspaceId },
          jobId: id,
          proposalRevision: result?.presentationProposalRevision,
          slideIndices: [0],
          reviewed: true,
        },
      });
      expect(saved.statusCode, saved.body).toBe(201);
      const presentation = await createPresentationRepository(f.repository).getPresentation(
        f.owner.workspaceId,
        saved.json().presentation.id,
      );
      expect(presentation?.draft.blocks).toEqual([
        expect.objectContaining({
          citations: [{ locator: description.locator, excerpt: description.text }],
        }),
      ]);
    },
  );

  it("rejects a stale or unavailable catalog pin before admission", async () => {
    const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
    const { refs, round: approved } = await reviewedCatalog(f);
    const other = await f.signIn();
    expect(other.workspaceId).not.toBe(f.owner.workspaceId);
    const foreign = await f.repository.createQuiz({
      ...approved,
      id: randomUUID(),
      workspaceId: other.workspaceId,
    });
    const foreignCatalog = await previewRoundBriefCatalog(
      f.repository,
      { workspaceId: other.workspaceId, actorId: other.userId },
      {
        roundId: foreign.id,
      },
    );
    for (const round of [
      foreignCatalog.round!.ref,
      { ...refs.round, id: randomUUID() },
      { ...refs.round, digest: "0".repeat(64) },
    ]) {
      const response = await f.submit(
        { ...input, excerpts: [], catalog: { round } },
        f.owner,
        presentationAccept,
      );
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json().error.code).toBe("ROUND_BRIEF_CATALOG_STALE");
    }
    expect(await f.runOnce()).toBe("idle");
    expect(f.provider).not.toHaveBeenCalled();
    expect(f.repository.authoringUsageSince(f.owner.workspaceId, new Date(0))).toBe(0);
  });

  it("counts approved Presentation catalog metadata toward the local context limit", async () => {
    const f = await fixture({
      FEATURE_PRESENTATIONS: "true",
      AUTHORING_AI_PRIMARY_USAGE_PROFILE: JSON.stringify({
        endpoint,
        provider: "ollama",
        model: "qwen3:8b",
        billingAccount: "local-test",
        inputTokenLimit: 5_000,
      }),
    });
    const { refs } = await reviewedCatalog(f, "界".repeat(1_000));
    const response = await f.submit({ ...input, catalog: refs }, f.owner, presentationAccept);
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json().error.code).toBe("ROUND_BRIEF_INPUT_TOO_LARGE");
    expect(f.repository.authoringUsageSince(f.owner.workspaceId, new Date(0))).toBe(0);
    expect(f.provider).not.toHaveBeenCalled();

    f.provider.mockResolvedValueOnce(providerResponse(modelOutput()));
    await start(f);
    expect(await f.runOnce()).toBe("completed");
  });

  it("fences a Round edit after reading the approved Presentation sources", async () => {
    const f = await fixture({
      FEATURE_PRESENTATIONS: "true",
      AUTHORING_AI_MONTHLY_ATTEMPT_LIMIT: "1",
    });
    const { round, refs } = await reviewedCatalog(f);
    const admitted = await f.submit(
      { ...input, excerpts: [], catalog: refs },
      f.owner,
      presentationAccept,
    );
    expect(admitted.statusCode, admitted.body).toBe(202);
    const getQuiz = f.repository.getQuiz.bind(f.repository);
    vi.spyOn(f.repository, "getQuiz").mockImplementationOnce(async (...args) => {
      const projected = await getQuiz(...args);
      await f.repository.updateQuiz(f.owner.workspaceId, round.id, {
        ...round.draft,
        description: "The newer revision was never approved.",
      });
      return projected;
    });
    expect(await f.runOnce()).toBe("failed");
    expect(
      (await f.job(admitted.json<RoundBriefJob>().id, f.owner, false, presentationAccept)).json(),
    ).toMatchObject({ status: "failed", errorCode: "ROUND_BRIEF_CATALOG_STALE" });
    expect(f.provider).not.toHaveBeenCalled();
    expect(
      await createAuthoringAiAttemptRepository(f.repository).getMonthlyAttemptUsage(
        f.owner.workspaceId,
        new Date(),
      ),
    ).toBe(0);
  });

  it("rejects a model citation to question text omitted from an approved Library Round", async () => {
    const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
    const { refs } = await reviewedCatalog(f);
    const model = modelOutput();
    model.slides[0]!.citations = [
      { sourceId: "catalog:round:description", quote: "PRIVATE_QUESTION" },
    ];
    f.provider.mockResolvedValueOnce(providerResponse(model));
    const admitted = await f.submit(
      { ...input, catalog: { round: refs.round } },
      f.owner,
      presentationAccept,
    );
    expect(admitted.statusCode, admitted.body).toBe(202);
    expect(await f.runOnce()).toBe("failed");
    expect(
      (await f.job(admitted.json<RoundBriefJob>().id, f.owner, false, presentationAccept)).json(),
    ).toMatchObject({ status: "failed", errorCode: "ROUND_BRIEF_GENERATION_FAILED" });
    expect(f.provider).toHaveBeenCalledOnce();
  });

  it.each(["cancellation", "expiry"] as const)(
    "reports proposal %s to the authorized reviewing session",
    async (status) => {
      const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
      await f.repository.updateWorkspaceSessionPolicy(f.owner.workspaceId, {
        idleTimeoutMinutes: 60,
        warningDurationSeconds: 60,
      });
      const [tokenHash] = f.repository.creatorSessions.keys();
      await f.repository.renewCreatorSession(tokenHash!, new Date(), "activity");
      f.provider.mockResolvedValueOnce(providerResponse(modelOutput()));
      const id = await start(f);
      expect(await f.runOnce()).toBe("completed");
      const ready = (await f.job(id, f.owner, false, presentationAccept)).json<RoundBriefJob>();
      const confirmation = {
        creationRequestId: randomUUID(),
        creationContext: { actorId: f.owner.userId, workspaceId: f.owner.workspaceId },
        jobId: id,
        proposalRevision: ready.result!.presentationProposalRevision,
        slideIndices: [0],
        reviewed: true,
      };
      const save = (actor = f.owner, jobId = id) =>
        f.server.inject({
          method: "POST",
          url: "/v1/presentations/source-brief-drafts",
          headers: actor.headers,
          payload: { ...confirmation, jobId },
        });
      if (status === "cancellation") {
        expect((await f.job(id, f.owner, true, presentationAccept)).json().status).toBe("canceled");
      } else {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date(ready.expiresAt));
      }

      const wrongSession = await save(await f.newOwnerSession());
      expect(wrongSession.statusCode, wrongSession.body).toBe(404);
      expect(wrongSession.json().error.code).toBe("NOT_FOUND");

      const platform = createPlatformRepository(f.repository);
      await platform.setWorkerControl("authoring-ai", true);
      const paused = await save();
      expect(paused.statusCode, paused.body).toBe(503);
      expect(paused.json().error.code).toBe("ROUND_BRIEF_RESULT_PAUSED");
      await platform.setWorkerControl("authoring-ai", false);

      const unavailable = await save();
      expect(unavailable.statusCode, unavailable.body).toBe(410);
      expect(unavailable.json().error.code).toBe("PRESENTATION_BRIEF_PROPOSAL_UNAVAILABLE");
      expect(unavailable.headers["cache-control"]).toBe("private, no-store");
      const missing = await save(f.owner, randomUUID());
      expect(missing.statusCode, missing.body).toBe(410);
      expect(missing.json().error).toMatchObject({
        code: unavailable.json().error.code,
        message: unavailable.json().error.message,
      });
      if (status === "expiry") {
        expect(await f.runOnce()).toBe("idle");
        const purged = await save();
        expect(purged.statusCode, purged.body).toBe(410);
        expect(purged.json().error.code).toBe("PRESENTATION_BRIEF_PROPOSAL_UNAVAILABLE");
      }
      expect(
        await createPresentationRepository(f.repository).listPresentations(f.owner.workspaceId),
      ).toEqual([]);
    },
  );

  it.each(["unknown source", "changed spacing", "padded quote"] as const)(
    "rejects a model citation with %s",
    async (change) => {
      const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
      const model = modelOutput();
      const citation = model.slides[2]!.citations[0]!;
      if (change === "unknown source") citation.sourceId = "unreviewed-page";
      if (change === "changed spacing") citation.quote = "one half. Keep this spacing.";
      if (change === "padded quote") citation.quote += " ";
      f.provider.mockResolvedValueOnce(providerResponse(model));
      const id = await start(f);
      expect(await f.runOnce()).toBe("failed");
      expect((await f.job(id, f.owner, false, presentationAccept)).json()).toMatchObject({
        status: "failed",
        errorCode: "ROUND_BRIEF_GENERATION_FAILED",
      });
    },
  );

  it("requires the Presentation rollout even in a workspace with local Round generation", async () => {
    const f = await fixture({ FEATURE_PRESENTATIONS: "false" });
    expect((await f.status()).json()).toEqual({ enabled: true });
    expect((await f.submit(input, f.owner, presentationAccept)).statusCode).toBe(404);
    expect(await f.runOnce()).toBe("idle");
    expect(f.provider).not.toHaveBeenCalled();
  });

  it("honors workspace policy changes and cancellation before dispatch", async () => {
    const f = await fixture({ FEATURE_PRESENTATIONS: "true" });
    const preference = {
      workspaceId: f.owner.workspaceId,
      actorId: f.owner.userId,
      operation: "presentation_outline" as const,
    };
    await f.repository.setWorkspaceAuthoringAiOperation({ ...preference, enabled: false });
    expect((await f.submit(input, f.owner, presentationAccept)).statusCode).toBe(404);
    await f.repository.setWorkspaceAuthoringAiOperation({ ...preference, enabled: true });
    const unstarted = await start(f);
    await f.repository.setWorkspaceAuthoringAiOperation({ ...preference, enabled: false });
    expect(await f.runOnce()).toBe("failed");
    expect((await f.job(unstarted, f.owner, false, presentationAccept)).json().status).toBe(
      "failed",
    );
    await f.repository.setWorkspaceAuthoringAiOperation({ ...preference, enabled: true });
    const id = await start(f);
    const canceled = await f.job(id, f.owner, true, presentationAccept);
    expect(canceled.json().status).toBe("canceled");
    expect(await f.runOnce()).toBe("idle");
    expect(f.provider).not.toHaveBeenCalled();
  });
});

async function reviewedCatalog(
  f: Awaited<ReturnType<typeof fixture>>,
  description = "Use fraction strips and compare two ways to make a half.",
) {
  const now = new Date();
  const round = await f.repository.createQuiz({
    id: randomUUID(),
    workspaceId: f.owner.workspaceId,
    title: "Workshop on equivalent fractions",
    description,
    draft: {
      title: "Workshop on equivalent fractions",
      description,
      questions: [
        {
          id: randomUUID(),
          type: "numeric",
          prompt: "PRIVATE_QUESTION",
          explanation: "PRIVATE_EXPLANATION",
          correctValue: "2",
          tolerance: "0",
          unit: null,
          timeLimitSeconds: 30,
          basePoints: 100,
          mediaId: null,
          mediaAlt: null,
        },
      ],
    },
    status: "draft",
    currentVersionId: null,
    createdAt: now,
    updatedAt: now,
  });
  const review = await f.server.inject({
    method: "POST",
    url: "/v1/authoring/round-brief/inputs",
    headers: f.owner.headers,
    payload: {
      mode: "resolve",
      actorId: f.owner.userId,
      workspaceId: f.owner.workspaceId,
      roundId: round.id,
      starter: { id: "team-retrospective", locale: "fr-FR" },
    },
  });
  expect(review.statusCode, review.body).toBe(200);
  const inputs = review.json<RoundBriefInputs>();
  const { ref: roundRef, ...roundText } = inputs.round!;
  const { ref: starterRef, ...starterText } = inputs.starter!;
  return {
    round,
    refs: { round: roundRef, starter: starterRef },
    metadata: { round: roundText, starter: starterText },
  };
}

const questionBrief = {
  ...output.brief,
  title: "Fraction strips workshop",
  objective: "Identify another fraction that equals one half.",
};
const proposalRequest = { questionBrief, prompt: questionBrief.objective, language, excerpts };

function providerProposal(sources = excerpts) {
  const equivalentQuestion = (prompt: string) => ({
    prompt,
    explanation: "Two out of four equal parts cover half of the whole.",
    choices: [
      { label: "2/4", isCorrect: true, feedback: "Two quarters equal half of the whole." },
      { label: "1/4", isCorrect: false, feedback: "One quarter is only one of the two parts." },
      { label: "3/4", isCorrect: false, feedback: "Three quarters is more than half." },
    ],
    citations: sources.map(({ id }) => ({
      sourceId: id,
      quote: "one half.\n  Keep this spacing.",
    })),
  });
  return {
    questions: [
      equivalentQuestion("Which fraction covers half of the paper strip?"),
      equivalentQuestion("Which fraction has the same value as 1/2?"),
      equivalentQuestion("A square is divided in four. What fraction covers half the square?"),
      {
        ...equivalentQuestion("A six-player team sends half its players. What fraction went?"),
        explanation: "Half of six players is three, so three sixths went.",
        choices: [
          { label: "2/6", isCorrect: false, feedback: "Two is less than half of six." },
          { label: "3/6", isCorrect: true, feedback: "Three is half of six." },
          { label: "4/6", isCorrect: false, feedback: "Four is more than half of six." },
        ],
      },
    ],
    intervention: {
      title: "Compare the strips",
      body: "Line up two quarters with one half and compare their total lengths.",
    },
  };
}

async function reviewPrivateTemplate(
  f: Awaited<ReturnType<typeof fixture>>,
  mode: RoundTemplateSeedMode = "both",
  choiceCounts: readonly [number, number] = [3, 3],
) {
  const scope = { actorId: f.owner.userId, workspaceId: f.owner.workspaceId };
  const title = "PRIVATE_TEMPLATE_TITLE";
  const description = "PRIVATE_TEMPLATE_DESCRIPTION";
  const recheckId = randomUUID();
  const draft = QuizContentSchema.parse({
    title,
    description,
    experiencePreset: { id: "studio", version: 1 },
    questions: providerProposal([])
      .questions.slice(-2)
      .map((question, index) => ({
        id: index === 1 ? recheckId : randomUUID(),
        type: "single_select",
        delivery: index === 0 ? "main" : "recheck",
        purpose: index === 0 ? "diagnostic" : "practice",
        linkedRecheckQuestionId: index === 0 ? recheckId : null,
        conceptKeys: ["private.template.concept"],
        timeLimitSeconds: 70,
        basePoints: 45,
        confidence: "optional",
        prompt: `PRIVATE_TEMPLATE_QUESTION_${index}`,
        explanation: "PRIVATE_TEMPLATE_EXPLANATION",
        choices: Array.from({ length: choiceCounts[index]! }, (_, choiceIndex) => ({
          id: randomUUID(),
          isCorrect: choiceIndex === question.choices.findIndex(({ isCorrect }) => isCorrect),
          label: `PRIVATE_TEMPLATE_CHOICE_${choiceIndex}`,
          feedback: "PRIVATE_TEMPLATE_FEEDBACK",
        })),
        mediaId: null,
        mediaAlt: null,
      })),
  });
  const round = await f.repository.createQuiz({
    id: randomUUID(),
    workspaceId: scope.workspaceId,
    title,
    description,
    draft,
    status: "draft",
    currentVersionId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const id = randomUUID();
  await f.repository.savePrivateRoundTemplate({
    ...scope,
    id,
    sourceRoundId: round.id,
    sourceDraftRevision: round.draftRevision!,
  });
  const reviewed = await f.server.inject({
    method: "POST",
    url: "/v1/authoring/round-brief/inputs",
    headers: f.owner.headers,
    payload: { ...scope, mode: "resolve", privateTemplate: { id, mode } },
  });
  expect(reviewed.statusCode, reviewed.body).toBe(200);
  return {
    catalog: { privateTemplate: reviewed.json<RoundBriefInputs>().privateTemplate!.ref },
    remove: () => f.repository.deletePrivateRoundTemplate(scope, id),
  };
}

describe("Round question rewrites", () => {
  const direction = "Use a baking example with clearer feedback.";

  it.each([
    { index: 0, count: 2, prompt: "How many quarters cover half a cake?" },
    { index: 1, count: 4, prompt: "What fraction of six pies is three pies?" },
  ])(
    "validates a rewrite against the target's approved $count choices",
    async ({ index, count, prompt }) => {
      const f = await fixture();
      const { catalog } = await reviewPrivateTemplate(f, "structure", [2, 4]);
      const model = providerProposal([]);
      model.questions = model.questions.slice(-2);
      model.questions[0]!.choices.pop();
      model.questions[1]!.choices.push({
        label: "5/6",
        isCorrect: false,
        feedback: "Five is more than half of six.",
      });
      f.provider.mockResolvedValueOnce(providerResponse(model));
      const original = await f.generate({ ...proposalRequest, excerpts: [], catalog });
      expect(original.statusCode, original.body).toBe(200);
      const parent = original.json<RoundBriefJob>();
      expect(parent.status, original.body).toBe("ready");
      const target = parent.result!.proposal!.draft.questions[index]!;
      const { explanation, choices } = model.questions[index]!;
      const suggestion = { prompt, explanation, choices };
      const approvedQuestion = {
        prompt: target.prompt,
        explanation: "Compare the number of selected parts with the whole.",
        choices,
      };
      const wrongChoices = providerProposal([]).questions[index + 2]!.choices;
      const request = {
        ...proposalRequest,
        prompt: direction,
        excerpts: [],
        catalog,
        questionRewrite: {
          parentJobId: parent.id,
          proposalRevision: parent.result!.proposalRevision,
          questionId: target.id,
          currentRevision: { ...approvedQuestion, questionId: target.id },
        },
      };
      expectStale(
        await f.submit({
          ...request,
          questionRewrite: {
            ...request.questionRewrite,
            currentRevision: { ...approvedQuestion, questionId: target.id, choices: wrongChoices },
          },
        }),
      );

      f.provider.mockResolvedValueOnce(providerResponse({ ...suggestion, choices: wrongChoices }));
      const wrong = await f.generate({ ...request, requestId: randomUUID() });
      expect(wrong.json()).toMatchObject({
        status: "failed",
        errorCode: "ROUND_BRIEF_GENERATION_FAILED",
      });
      f.provider.mockResolvedValueOnce(providerResponse(suggestion));
      const correct = await f.generate({ ...request, requestId: randomUUID() });
      expect(correct.statusCode, correct.body).toBe(200);
      expect(correct.json()).toMatchObject({
        status: "ready",
        result: { questionRewrite: { ...suggestion, questionId: target.id } },
      });
      const body = String(f.provider.mock.calls.at(-1)![1]?.body);
      const sent = JSON.parse(body);
      expect(sent.format.properties.choices).toMatchObject({ minItems: count, maxItems: count });
      expect(sent.messages[0].content).toContain(`Give exactly ${count} distinct choices`);
      expect(JSON.parse(sent.messages[1].content).question).toEqual(approvedQuestion);
      expect(body).not.toContain("PRIVATE_TEMPLATE");
      expect((await f.job(parent.id)).json()).toEqual(parent);
    },
  );

  it("retains the private template pin for rewrites and hides a ready rewrite after removal", async () => {
    const f = await fixture();
    const { catalog, remove } = await reviewPrivateTemplate(f, "style");
    const model = providerProposal();
    f.provider.mockResolvedValueOnce(providerResponse(model));
    const original = await f.generate({ ...proposalRequest, catalog });
    expect(original.statusCode, original.body).toBe(200);
    const parent = original.json<RoundBriefJob>();
    expect(parent.status, original.body).toBe("ready");
    const question = parent.result!.proposal!.draft.questions[0]!;
    const rewrite = {
      ...proposalRequest,
      prompt: direction,
      questionRewrite: {
        parentJobId: parent.id,
        proposalRevision: parent.result!.proposalRevision,
        questionId: question.id,
      },
    };
    expectStale(await f.submit(rewrite));
    const { explanation, choices } = model.questions[0]!;
    f.provider.mockResolvedValueOnce(
      providerResponse({
        prompt: "Which fraction represents half of a pie cut into quarters?",
        explanation,
        choices,
      }),
    );
    const result = await f.generate({ ...rewrite, catalog });
    expect(result.statusCode, result.body).toBe(200);
    const job = result.json<RoundBriefJob>();
    expect(job.status, result.body).toBe("ready");
    expect(job.result!.questionRewrite).toHaveProperty("questionId", question.id);
    expect(String(f.provider.mock.calls[1]![1]?.body)).not.toContain("PRIVATE_TEMPLATE");
    await remove();
    const stale = await f.job(job.id);
    expect(stale.statusCode, stale.body).toBe(422);
    expect(stale.json()).toHaveProperty("error.code", "ROUND_BRIEF_CATALOG_STALE");
  });

  async function reviewedQuestion(f: Awaited<ReturnType<typeof fixture>>) {
    const { round, refs, metadata } = await reviewedCatalog(f);
    const model = providerProposal();
    f.provider.mockResolvedValueOnce(providerResponse(model));
    const response = await f.generate({ ...proposalRequest, catalog: refs });
    expect(response.statusCode, response.body).toBe(200);
    const original = response.json<RoundBriefJob>();
    const target = original.result!.proposal!.draft.questions[2]!;
    const { explanation, choices } = model.questions[2]!;
    const question = {
      prompt: "A quilt has four equal pieces. What fraction covers half the quilt?",
      explanation,
      choices,
    };
    const request = {
      ...proposalRequest,
      requestId: randomUUID(),
      prompt: direction,
      catalog: refs,
      questionRewrite: {
        parentJobId: original.id,
        proposalRevision: original.result!.proposalRevision,
        questionId: target.id,
        currentRevision: { questionId: target.id, ...question },
      },
    };
    const suggestion = {
      ...structuredClone(question),
      prompt: "A cake is cut into quarters. What fraction covers half the cake?",
    };
    return { original, request, suggestion, question, round, metadata };
  }

  it("sends the reviewed question and sources only and returns a suggestion without changing the proposal", async () => {
    const f = await fixture();
    const { original, request, suggestion, question, round, metadata } = await reviewedQuestion(f);
    f.provider.mockResolvedValueOnce(providerResponse(suggestion));

    const submitted = await f.submit(request);
    expect(submitted.statusCode, submitted.body).toBe(202);
    const { id } = submitted.json<RoundBriefJob>();
    expect(f.provider).toHaveBeenCalledOnce();
    expect(await f.runOnce()).toBe("completed");
    const response = await f.job(id);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<RoundBriefJob>().result).toEqual({
      brief: questionBrief,
      summary: [],
      questionRewrite: { ...suggestion, questionId: request.questionRewrite.questionId },
    });
    expect((await f.submit(request)).json()).toEqual(response.json());
    expect((await f.job(original.id)).json()).toEqual(original);
    expect(f.provider).toHaveBeenCalledTimes(2);
    const init = f.provider.mock.calls[1]![1];
    const sent = JSON.parse(String(init?.body));
    expect(sent.format).toMatchObject({
      required: ["prompt", "explanation", "choices"],
      additionalProperties: false,
    });
    expect(JSON.parse(sent.messages[1].content)).toEqual({
      direction,
      language,
      question,
      excerpts,
      catalog: metadata,
    });
    expect(String(init?.body)).not.toContain(original.id);
    expect(String(init?.body)).not.toContain(request.questionRewrite.questionId);
    expect((await f.repository.listQuizzes(f.owner.workspaceId)).map(({ id }) => id)).toEqual([
      round.id,
    ]);
    expect(f.repository.sessions.size).toBe(0);
  });

  it("rejects changed source approval, a stale proposal revision, and a different creator session", async () => {
    const f = await fixture();
    const { request } = await reviewedQuestion(f);
    for (const override of [
      { excerpts: [] },
      { questionRewrite: { ...request.questionRewrite, proposalRevision: "0".repeat(64) } },
    ]) {
      expectStale(await f.submit({ ...request, ...override }));
    }
    expectStale(await f.submit(request, await f.newOwnerSession()));
    expect(await f.runOnce()).toBe("idle");
    expect(f.provider).toHaveBeenCalledOnce();
  });

  it("stops a queued rewrite if the proposal is canceled during dispatch checks", async () => {
    const f = await fixture();
    const { request, original } = await reviewedQuestion(f);
    const submitted = await f.submit(request);
    expect(submitted.statusCode, submitted.body).toBe(202);
    const getQuiz = f.repository.getQuiz.bind(f.repository);
    vi.spyOn(f.repository, "getQuiz").mockImplementationOnce(async (...args) => {
      const quiz = await getQuiz(...args);
      const canceled = await f.job(original.id, f.owner, true);
      expect(canceled.json()).toMatchObject({ status: "canceled" });
      return quiz;
    });
    expect(await f.runOnce()).toBe("failed");
    expect((await f.job(submitted.json<RoundBriefJob>().id)).json()).toMatchObject({
      status: "failed",
      errorCode: "ROUND_BRIEF_HISTORY_STALE",
    });
    expect(f.provider).toHaveBeenCalledOnce();
  });

  it("rejects a rewrite if the proposal is canceled during admission checks", async () => {
    const f = await fixture();
    const { request, original } = await reviewedQuestion(f);
    const getQuiz = f.repository.getQuiz.bind(f.repository);
    vi.spyOn(f.repository, "getQuiz").mockImplementationOnce(async (...args) => {
      const quiz = await getQuiz(...args);
      const canceled = await f.job(original.id, f.owner, true);
      expect(canceled.json()).toMatchObject({ status: "canceled" });
      return quiz;
    });

    expectStale(await f.submit(request));
    expect(await f.runOnce()).toBe("idle");
    expect(f.provider).toHaveBeenCalledOnce();
  });

  it("can revise the feedback of a current question whose original sibling was edited", async () => {
    const f = await fixture();
    const { original, request, question } = await reviewedQuestion(f);
    const prompt = original.result!.proposal!.draft.questions[3]!.prompt;
    // The editor independently validates the current set, including a separate edit to
    // the sibling's prompt. Only this question is included in the provider turn.
    request.questionRewrite.currentRevision.prompt = prompt;
    const suggestion = { ...question, prompt, explanation: "Compare the parts with the whole." };
    f.provider.mockResolvedValueOnce(providerResponse(suggestion));
    const response = await f.generate(request);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      status: "ready",
      result: { questionRewrite: suggestion },
    });
  });

  it.each(["multiple keys", "duplicate checkpoint", "unchanged question"] as const)(
    "rejects a rewrite with %s",
    async (change) => {
      const f = await fixture();
      const { original, request, suggestion, question } = await reviewedQuestion(f);
      if (change === "multiple keys") suggestion.choices[1]!.isCorrect = true;
      if (change === "duplicate checkpoint")
        suggestion.prompt = original.result!.proposal!.draft.questions[3]!.prompt;
      f.provider.mockResolvedValueOnce(
        providerResponse(change === "unchanged question" ? question : suggestion),
      );
      const response = await f.generate(request);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({
        status: "failed",
        errorCode: "ROUND_BRIEF_GENERATION_FAILED",
      });
    },
  );
});

describe("Round question proposals", () => {
  it("generates fresh questions with the approved template structure and style and recovers one independent draft", async () => {
    const f = await fixture();
    const { catalog, remove } = await reviewPrivateTemplate(f);
    const model = providerProposal([]);
    model.questions = model.questions.slice(-2);
    f.provider.mockResolvedValueOnce(providerResponse(model));
    const response = await f.generate({ ...proposalRequest, excerpts: [], catalog });
    expect(response.statusCode, response.body).toBe(200);
    const job = response.json<RoundBriefJob>();
    expect(job.status, response.body).toBe("ready");
    const outbound = String(f.provider.mock.calls[0]![1]?.body);
    expect(outbound).not.toMatch(/PRIVATE_TEMPLATE|private\.template\.concept/u);
    expect(outbound).not.toContain(catalog.privateTemplate.id);
    expect(outbound).not.toContain(catalog.privateTemplate.digest);
    expect(outbound).not.toContain("studio");
    const { proposal, proposalRevision } = job.result!;
    expect(proposal!.draft.experiencePreset).toEqual({ id: "studio", version: 1 });
    expect(proposal!.draft.questions).toHaveLength(2);
    expect(proposal!.draft.questions[0]).toMatchObject({
      prompt: model.questions[0]!.prompt,
      timeLimitSeconds: 70,
      basePoints: 45,
      confidence: "optional",
      purpose: "diagnostic",
    });
    expect(proposal!.citations).toEqual([]);
    const confirmation = {
      requestId: randomUUID(),
      proposalRevision,
      questionIds: proposal!.draft.questions.map(({ id }) => id),
    };
    const applied = await f.apply(job.id, confirmation);
    expect(applied.statusCode, applied.body).toBe(201);
    expect(await remove()).toBe(true);
    const hidden = await f.job(job.id);
    expect(hidden.statusCode, hidden.body).toBe(422);
    expect(hidden.json()).toHaveProperty("error.code", "ROUND_BRIEF_CATALOG_STALE");
    const stale = await f.apply(job.id, { ...confirmation, requestId: randomUUID() });
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json()).toHaveProperty("error.code", "ROUND_BRIEF_PROPOSAL_STALE");
    const replay = await f.apply(job.id, confirmation);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(applied.json());
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toHaveLength(2);
  });

  it("rejects a private template as brief evidence and stops dispatch after its removal", async () => {
    const f = await fixture();
    const { catalog, remove } = await reviewPrivateTemplate(f, "structure");
    const rejected = await f.submit({ prompt, language, excerpts, catalog });
    expect(rejected.statusCode, rejected.body).toBe(400);
    const admitted = await f.submit({ ...proposalRequest, catalog });
    expect(admitted.statusCode, admitted.body).toBe(202);
    expect(await remove()).toBe(true);
    expect(await f.runOnce()).toBe("failed");
    expect(f.provider).not.toHaveBeenCalled();
    const job = await f.job(admitted.json<RoundBriefJob>().id);
    expect(job.json()).toMatchObject({ status: "failed", errorCode: "ROUND_BRIEF_CATALOG_STALE" });
  });

  it("blocks a previously approved preset at dispatch and at fresh Apply even if the request omits a preset", async () => {
    const f = await fixture();
    const { catalog } = await reviewPrivateTemplate(f, "style");
    const request = { ...proposalRequest, catalog };
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal()));
    const generated = await f.generate(request);
    expect(generated.statusCode, generated.body).toBe(200);
    const job = generated.json<RoundBriefJob>();
    expect(job.status, generated.body).toBe("ready");
    const admitted = await f.submit(request);
    expect(admitted.statusCode, admitted.body).toBe(202);
    await f.repository.updateOperationalFeatures({ roundExperiences: false }, f.owner.userId);
    const blocked = await f.submit(request);
    expect(blocked.statusCode, blocked.body).toBe(403);
    expect(blocked.json()).toHaveProperty("error.code", "ROUND_TEMPLATE_STYLE_UNAVAILABLE");
    expect(await f.runOnce()).toBe("failed");
    expect(f.provider).toHaveBeenCalledOnce();
    expect((await f.job(job.id)).statusCode).toBe(404);
    const application = await f.apply(job.id, {
      requestId: randomUUID(),
      proposalRevision: job.result!.proposalRevision,
      questionIds: [job.result!.proposal!.draft.questions[0]!.id],
    });
    expect(application.statusCode, application.body).toBe(403);
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toHaveLength(1);
  });

  it("applies scanned images with edited alt text and binds image identity to the receipt", async () => {
    const f = await fixture();
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal()));
    const job = (await f.generate(proposalRequest)).json<RoundBriefJob>();
    const { proposal, proposalRevision } = job.result!;
    const [first, second] = proposal!.draft.questions;
    const createMedia = (scanStatus: "pending" | "clean") =>
      f.repository.createMediaAsset({
        id: randomUUID(),
        workspaceId: f.owner.workspaceId,
        objectKey: randomUUID(),
        mimeType: "image/png",
        sizeBytes: 512,
        scanStatus,
        altText: "Original description",
        createdAt: new Date(),
      });
    const [asset, pending] = await Promise.all([createMedia("clean"), createMedia("pending")]);
    const request = {
      requestId: randomUUID(),
      proposalRevision,
      questionIds: [first!.id, second!.id],
      questionImages: [
        { questionId: first!.id, mediaId: asset.id, mediaAlt: "  Edited description  " },
        { questionId: second!.id, mediaId: pending.id, mediaAlt: "Second description" },
      ],
    };

    const rejected = await f.apply(job.id, request);
    expect(rejected.statusCode, rejected.body).toBe(409);
    expect(rejected.json().error.code).toBe("ROUND_QUESTION_IMAGE_UNAVAILABLE");
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual([]);
    expect(await f.repository.listMediaReferences(f.owner.workspaceId, asset.id)).toEqual([]);
    const token = randomUUID();
    await f.repository.claimMediaAssetFinalization(f.owner.workspaceId, pending.id, token);
    await f.repository.updateMediaAsset(f.owner.workspaceId, pending.id, {
      scanStatus: "clean",
      objectKey: randomUUID(),
      finalizationToken: token,
      finalizedAt: new Date(),
    });
    expect((await f.apply(job.id, request)).json().error.code).toBe(
      "ROUND_QUESTION_IMAGE_UNAVAILABLE",
    );

    const confirmation = { ...request, requestId: randomUUID(), experiencePresetId: "spark" };
    const applied = await f.apply(job.id, confirmation);
    expect(applied.statusCode, applied.body).toBe(201);
    const quizId = applied.json().quiz.id;
    const reopened = await f.server.inject({
      url: `/v1/quizzes/${quizId}`,
      headers: f.owner.headers,
    });
    expect(reopened.json().quiz.draft.questions).toEqual([
      { ...first, mediaId: asset.id, mediaAlt: "Edited description" },
      { ...second, mediaId: pending.id, mediaAlt: "Second description" },
    ]);
    expect(
      (await f.repository.listMediaReferences(f.owner.workspaceId, asset.id))
        .map((r) => r.ownerType)
        .sort(),
    ).toEqual(["quiz_draft", "quiz_history"]);
    expect((await f.job(job.id)).json()).toEqual(job);
    const retry = await f.apply(job.id, {
      ...confirmation,
      questionImages: [...request.questionImages].reverse(),
    });
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json()).toEqual(applied.json());
    const changed = await f.apply(job.id, {
      ...confirmation,
      questionImages: [
        { ...request.questionImages[0], mediaAlt: "Changed again" },
        request.questionImages[1],
      ],
    });
    expect(changed.json().error.code).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("checks the reviewed actor and workspace before requesting or completing a media upload", async () => {
    const f = await fixture();
    const expected = new URLSearchParams({
      expectedActorId: f.owner.userId,
      expectedWorkspaceId: randomUUID(),
    });
    for (const mediaPath of ["/v1/media", `/v1/media/${randomUUID()}/complete`]) {
      const rejected = await f.server.inject({
        method: "POST",
        url: `${mediaPath}?${expected}`,
        headers: f.owner.headers,
        payload: {},
      });
      expect(rejected.statusCode, rejected.body).toBe(409);
      expect(rejected.json().error.code).toBe("ROUND_BRIEF_IDENTITY_CHANGED");
    }
    expect(await f.repository.listMediaAssets(f.owner.workspaceId)).toEqual([]);
  });

  it("accepts four complete edits and maximum-length alt text with JSON escaping", async () => {
    const f = await fixture();
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal()));
    const job = (await f.generate(proposalRequest)).json<RoundBriefJob>();
    const { proposal, proposalRevision } = job.result!;
    const asset = await f.repository.createMediaAsset({
      id: randomUUID(),
      workspaceId: f.owner.workspaceId,
      objectKey: randomUUID(),
      mimeType: "image/png",
      sizeBytes: 512,
      scanStatus: "clean",
      altText: "A fraction diagram",
      createdAt: new Date(),
    });
    const questionIds = proposal!.draft.questions.map(({ id }) => id);
    const atLimit = (prefix: string, length: number) => prefix.padEnd(length, "\u0001");
    const limits = roundQuestionRevisionLimits;
    const payload = {
      requestId: randomUUID(),
      proposalRevision,
      questionIds,
      questionRevisions: proposal!.draft.questions.map((question, index) => ({
        questionId: question.id,
        prompt: atLimit(`Question ${index + 1}`, limits.prompt),
        explanation: atLimit("Explanation", limits.explanation),
        choices: question.choices.map((choice, choiceIndex) => ({
          label: atLimit(`Choice ${choiceIndex + 1}`, limits.choiceLabel),
          isCorrect: choice.isCorrect,
          feedback: atLimit("Feedback", limits.choiceFeedback),
        })),
      })),
      questionImages: questionIds.map((questionId) => ({
        questionId,
        mediaId: asset.id,
        mediaAlt: atLimit("Fraction diagram", 300),
      })),
    };
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeGreaterThan(32 * 1024);
    const applied = await f.apply(job.id, payload);
    expect(applied.statusCode, applied.body).toBe(201);
  });

  it("saves a selected experience with the reviewed questions and binds it to the Apply receipt", async () => {
    const f = await fixture();
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal()));
    const generated = await f.generate(proposalRequest);
    expect(generated.statusCode, generated.body).toBe(200);
    const job = generated.json<RoundBriefJob>();
    const { proposal, proposalRevision } = job.result!;
    const [first, second] = proposal!.draft.questions;
    const request = {
      requestId: randomUUID(),
      proposalRevision,
      questionIds: [second!.id, first!.id],
    };
    const confirmation = { ...request, experiencePresetId: "spark" };

    const invalid = await f.apply(job.id, { ...request, experiencePresetId: "celebration" });
    expect(invalid.statusCode, invalid.body).toBe(400);
    const otherSession = await f.apply(job.id, confirmation, await f.newOwnerSession());
    expect(otherSession.statusCode, otherSession.body).toBe(404);
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual([]);

    const applied = await f.apply(job.id, confirmation);
    expect(applied.statusCode, applied.body).toBe(201);
    const quizId = applied.json().quiz.id;
    const reopened = await f.server.inject({
      url: `/v1/quizzes/${quizId}`,
      headers: f.owner.headers,
    });
    expect(reopened.statusCode, reopened.body).toBe(200);
    expect(reopened.json()).toMatchObject({
      quiz: { id: quizId, status: "draft", currentVersionId: null, draftRevision: 0 },
      currentVersion: null,
    });
    expect(reopened.json().quiz.draft).toEqual({
      ...proposal!.draft,
      experiencePreset: { id: "spark", version: 1 },
      questions: [first, second],
    });
    expect((await f.job(job.id)).json()).toEqual(job);

    expect((await f.job(job.id, f.owner, true)).statusCode).toBe(200);
    const replay = await f.apply(job.id, confirmation);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(applied.json());
    for (const changed of [{ ...request, experiencePresetId: "campus" }, request]) {
      const conflict = await f.apply(job.id, changed);
      expect(conflict.statusCode, conflict.body).toBe(409);
      expect(conflict.json().error.code).toBe("IDEMPOTENCY_CONFLICT");
    }
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toHaveLength(1);
    expect(f.repository.sessions.size).toBe(0);
    expect(f.provider).toHaveBeenCalledOnce();
  });

  it("blocks fresh preset selections when Round Experiences are paused and honors committed receipts", async () => {
    const f = await fixture();
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal()));
    const generated = await f.generate(proposalRequest);
    expect(generated.statusCode, generated.body).toBe(200);
    const job = generated.json<RoundBriefJob>();
    const { proposal, proposalRevision } = job.result!;
    const request = {
      requestId: randomUUID(),
      proposalRevision,
      questionIds: [proposal!.draft.questions[0]!.id],
    };
    const confirmation = { ...request, experiencePresetId: "campus" };
    const applied = await f.apply(job.id, confirmation);
    expect(applied.statusCode, applied.body).toBe(201);

    await f.repository.updateOperationalFeatures({ roundExperiences: false }, f.owner.userId);
    const replay = await f.apply(job.id, confirmation);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(applied.json());

    const newRequestId = randomUUID();
    const rejected = await f.apply(job.id, { ...confirmation, requestId: newRequestId });
    expect(rejected.statusCode, rejected.body).toBe(403);
    expect(rejected.json().error.code).toBe("ROUND_EXPERIENCE_UNAVAILABLE");
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toHaveLength(1);

    const changed = await f.apply(job.id, { ...request, requestId: newRequestId });
    expect(changed.statusCode, changed.body).toBe(409);
    expect(changed.json().error.code).toBe("IDEMPOTENCY_CONFLICT");

    const savedWithoutSelection = await f.apply(job.id, { ...request, requestId: randomUUID() });
    expect(savedWithoutSelection.statusCode, savedWithoutSelection.body).toBe(201);
    const quiz = await f.repository.getQuiz(
      f.owner.workspaceId,
      savedWithoutSelection.json().quiz.id,
    );
    expect(quiz?.draft.experiencePreset).toEqual(proposal!.draft.experiencePreset);

    await f.repository.updateOperationalFeatures({ roundExperiences: true }, f.owner.userId);
    const deniedReplay = await f.apply(job.id, { ...confirmation, requestId: newRequestId });
    expect(deniedReplay.statusCode, deniedReplay.body).toBe(403);
    expect(deniedReplay.json().error.code).toBe("ROUND_EXPERIENCE_UNAVAILABLE");
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toHaveLength(2);
  });

  it("waits for an in-flight preset Apply to commit before resolving a denied retry", async () => {
    const f = await fixture();
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal()));
    const generated = await f.generate(proposalRequest);
    expect(generated.statusCode, generated.body).toBe(200);
    const job = generated.json<RoundBriefJob>();
    const { proposal, proposalRevision } = job.result!;
    const confirmation = {
      requestId: randomUUID(),
      proposalRevision,
      questionIds: [proposal!.draft.questions[0]!.id],
      experiencePresetId: "campus",
    };
    let markAuditStaged!: () => void;
    const auditStaged = new Promise<void>((resolve) => (markAuditStaged = resolve));
    let releaseAudit!: () => void;
    const auditGate = new Promise<void>((resolve) => (releaseAudit = resolve));
    const recordAudit = f.repository.recordAudit.bind(f.repository);
    vi.spyOn(f.repository, "recordAudit").mockImplementationOnce(async (...args) => {
      const event = await recordAudit(...args);
      markAuditStaged();
      await auditGate;
      return event;
    });

    const first = Promise.resolve(f.apply(job.id, confirmation));
    let retry: Promise<LightMyRequestResponse> | undefined;
    try {
      await auditStaged;
      await f.repository.updateOperationalFeatures({ roundExperiences: false }, f.owner.userId);
      let markRetryWaiting!: () => void;
      const retryWaiting = new Promise<void>((resolve) => (markRetryWaiting = resolve));
      const lock = f.repository.withPublicationLock.bind(f.repository);
      vi.spyOn(f.repository, "withPublicationLock").mockImplementationOnce((...args) => {
        const locked = lock(...args);
        markRetryWaiting();
        return locked;
      });
      retry = Promise.resolve(f.apply(job.id, confirmation));
      expect(await Promise.race([retryWaiting.then(() => true), retry.then(() => false)])).toBe(
        true,
      );
      releaseAudit();

      const applied = await first;
      const recovered = await retry;
      expect(applied.statusCode, applied.body).toBe(201);
      expect(recovered.statusCode, recovered.body).toBe(200);
      expect(recovered.json()).toEqual(applied.json());
      expect(await f.repository.listQuizzes(f.owner.workspaceId)).toHaveLength(1);
    } finally {
      releaseAudit();
      await first;
      await retry;
    }
  });

  it("prevents an earlier preset Apply from committing after a retry is denied", async () => {
    const f = await fixture();
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal()));
    const generated = await f.generate(proposalRequest);
    expect(generated.statusCode, generated.body).toBe(200);
    const job = generated.json<RoundBriefJob>();
    const { proposal, proposalRevision } = job.result!;
    const confirmation = {
      requestId: randomUUID(),
      proposalRevision,
      questionIds: [proposal!.draft.questions[0]!.id],
      experiencePresetId: "campus",
    };
    let markReadyToSave!: () => void;
    const readyToSave = new Promise<void>((resolve) => (markReadyToSave = resolve));
    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => (releaseSave = resolve));
    const create = f.repository.createImportedQuiz.bind(f.repository);
    vi.spyOn(f.repository, "createImportedQuiz").mockImplementationOnce(async (...args) => {
      markReadyToSave();
      await saveGate;
      return create(...args);
    });

    const first = Promise.resolve(f.apply(job.id, confirmation));
    try {
      await readyToSave;
      await f.repository.updateOperationalFeatures({ roundExperiences: false }, f.owner.userId);
      const rejected = await f.apply(job.id, confirmation);
      expect(rejected.statusCode, rejected.body).toBe(403);
      expect(rejected.json().error.code).toBe("ROUND_EXPERIENCE_UNAVAILABLE");

      await f.repository.updateOperationalFeatures({ roundExperiences: true }, f.owner.userId);
      releaseSave();
      const earlier = await first;
      expect(earlier.statusCode, earlier.body).toBe(403);
      expect(earlier.json().error.code).toBe("ROUND_EXPERIENCE_UNAVAILABLE");
      expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual([]);
    } finally {
      releaseSave();
      await first;
    }
  });

  it("applies the reviewed selection in proposal order and recovers an exact retry after cancellation", async () => {
    const f = await fixture();
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal()));
    const response = await f.generate(proposalRequest);
    expect(response.statusCode, response.body).toBe(200);
    const job = response.json<RoundBriefJob>();
    const { proposal, proposalRevision } = job.result!;
    const [first, , diagnostic, recheck] = proposal!.draft.questions;
    const legacyView = await f.server.inject({
      url: f.owner.url.replace(path, `${path}/${job.id}`),
      headers: f.owner.headers,
    });
    expect(legacyView.statusCode, legacyView.body).toBe(200);
    expect(legacyView.json<RoundBriefJob>().result).not.toHaveProperty("proposalRevision");
    const requestId = randomUUID();
    const request = {
      requestId,
      proposalRevision: proposalRevision ?? "0".repeat(64),
      questionIds: [recheck!.id, first!.id, diagnostic!.id],
    };
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual([]);
    const attempts = await Promise.all([f.apply(job.id, request), f.apply(job.id, request)]);
    expect(
      attempts.map(({ statusCode }) => statusCode).sort(),
      attempts.map((r) => r.body).join("\n"),
    ).toEqual([200, 201]);
    const result = attempts[0]!.json();
    expect(result).toEqual({
      quiz: { id: expect.any(String) },
      receipt: {
        schemaVersion: 1,
        mutationId: requestId,
        jobId: job.id,
        destination: "round",
        artifactId: result.quiz.id,
      },
    });
    expect(attempts[1]!.json()).toEqual(result);
    expect(attempts[0]!.headers["cache-control"]).toBe("private, no-store");
    const saved = await f.repository.getQuiz(f.owner.workspaceId, result.quiz.id);
    expect(saved).toMatchObject({ status: "draft", currentVersionId: null, draftRevision: 0 });
    expect(saved!.draft).toEqual({
      ...proposal!.draft,
      questions: [first, diagnostic, recheck],
    });
    expect(f.repository.sessions.size).toBe(0);
    expect(f.provider).toHaveBeenCalledOnce();
    expect((await f.job(job.id, f.owner, true)).statusCode).toBe(200);
    expect((await f.apply(job.id, { ...request, questionRevisions: [] })).json()).toEqual(result);
    const conflict = await f.apply(job.id, { ...request, questionIds: [first!.id] });
    expect(conflict.statusCode, conflict.body).toBe(409);
    expect(conflict.json().error.code).toBe("IDEMPOTENCY_CONFLICT");
    const canceled = await f.apply(job.id, { ...request, requestId: randomUUID() });
    expect(canceled.statusCode, canceled.body).toBe(404);
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toHaveLength(1);
  });

  it("blocks new Apply at proposal expiry and recovers an accepted draft after purge", async () => {
    const f = await fixture();
    await f.repository.updateWorkspaceSessionPolicy(f.owner.workspaceId, {
      idleTimeoutMinutes: 60,
      warningDurationSeconds: 60,
    });
    const [tokenHash] = f.repository.creatorSessions.keys();
    await f.repository.renewCreatorSession(tokenHash!, new Date(), "activity");
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal()));
    const generated = await f.generate(proposalRequest);
    expect(generated.statusCode, generated.body).toBe(200);
    const job = generated.json<RoundBriefJob>();
    const request = {
      requestId: randomUUID(),
      proposalRevision: job.result!.proposalRevision,
      questionIds: job.result!.proposal!.draft.questions.map(({ id }) => id),
    };
    const accepted = await f.apply(job.id, request);
    expect(accepted.statusCode, accepted.body).toBe(201);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(job.expiresAt));
    expect((await f.apply(job.id, { ...request, requestId: randomUUID() })).statusCode).toBe(404);
    expect((await f.job(job.id)).json()).toEqual({
      id: job.id,
      expiresAt: job.expiresAt,
      status: "expired",
    });
    const jobs = createRoundBriefJobRepository(f.repository);
    await jobs.expire(new Date());
    expect((await f.job(job.id)).statusCode).toBe(404);
    const replay = await f.apply(job.id, request);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(accepted.json());
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toHaveLength(1);
  });

  it("applies selected question edits without changing the stored proposal and hashes the exact edits", async () => {
    const f = await fixture();
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal()));
    const generated = await f.generate(proposalRequest);
    expect(generated.statusCode, generated.body).toBe(200);
    const job = generated.json<RoundBriefJob>();
    const { proposal, proposalRevision } = job.result!;
    const [first, , diagnostic, recheck] = proposal!.draft.questions;
    expect(first?.type).toBe("single_select");
    expect(recheck?.type).toBe("single_select");
    if (first?.type !== "single_select" || recheck?.type !== "single_select")
      throw new Error("Expected single-choice proposals");
    const revisions = [
      {
        questionId: recheck.id,
        prompt: "Half of a group of six swimmers starts a relay. What fraction starts?",
        explanation: "Three of the six swimmers start the relay.",
        choices: recheck.choices.map(({ label, isCorrect, feedback }) => ({
          label,
          isCorrect,
          feedback,
        })),
      },
      {
        questionId: first.id,
        prompt: "What fraction covers one half of a strip split into fourths?",
        explanation: "Two of its four parts cover one half.",
        choices: [
          { label: "1/4", isCorrect: false, feedback: "One quarter is less than half." },
          { label: "2/4", isCorrect: true, feedback: "Two quarters equal half." },
          { label: "3/4", isCorrect: false, feedback: "Three quarters exceed half." },
        ],
      },
    ];
    const request = {
      requestId: randomUUID(),
      proposalRevision,
      questionIds: [recheck.id, diagnostic!.id, first.id],
      questionRevisions: revisions,
    };

    const applied = await f.apply(job.id, request);
    expect(applied.statusCode, applied.body).toBe(201);
    const quizId = applied.json().quiz.id;
    const saved = await f.repository.getQuiz(f.owner.workspaceId, quizId);
    const [savedPractice, savedDiagnostic, savedRecheck] = saved!.draft.questions;
    expect(savedPractice).toEqual({
      ...first,
      prompt: revisions[1]!.prompt,
      explanation: revisions[1]!.explanation,
      choices: first.choices.map(({ id }, index) => ({ id, ...revisions[1]!.choices[index] })),
    });
    expect(savedDiagnostic).toEqual(diagnostic);
    expect(savedRecheck).toEqual({
      ...recheck,
      prompt: revisions[0]!.prompt,
      explanation: revisions[0]!.explanation,
    });
    expect((await f.job(job.id)).json()).toEqual(job);

    await f.job(job.id, f.owner, true);
    const replay = await f.apply(job.id, {
      ...request,
      questionIds: [...request.questionIds].reverse(),
      questionRevisions: [...revisions].reverse(),
    });
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(applied.json());
    const conflict = await f.apply(job.id, {
      ...request,
      questionRevisions: [{ ...revisions[0], prompt: "A changed recheck." }, revisions[1]],
    });
    expect(conflict.statusCode, conflict.body).toBe(409);
    expect(conflict.json().error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toHaveLength(1);
    expect(f.repository.sessions.size).toBe(0);
    expect(f.provider).toHaveBeenCalledOnce();
  });

  it("rejects edits to unselected questions and invalid edited answer keys before saving", async () => {
    const f = await fixture();
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal()));
    const generated = await f.generate(proposalRequest);
    const job = generated.json<RoundBriefJob>();
    const { proposal, proposalRevision } = job.result!;
    const [first, second] = proposal!.draft.questions;
    if (first?.type !== "single_select" || second?.type !== "single_select")
      throw new Error("Expected single-choice proposals");
    const revision = {
      questionId: first.id,
      prompt: "What fraction of the strip does this piece cover?",
      explanation: "Two equal pieces cover one half.",
      choices: first.choices.map(({ label, feedback }) => ({ label, feedback, isCorrect: true })),
    };
    const request = {
      requestId: randomUUID(),
      proposalRevision,
      questionIds: [first.id],
    };
    for (const questionRevisions of [[revision], [{ ...revision, questionId: second.id }]]) {
      const rejected = await f.apply(job.id, { ...request, questionRevisions });
      expect(rejected.statusCode, rejected.body).toBe(400);
    }
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual([]);
    expect((await f.job(job.id)).json()).toEqual(job);
  });

  it("rejects unreviewed selections, changed catalog pins, and another session before writing", async () => {
    const f = await fixture();
    const { round, refs } = await reviewedCatalog(f);
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal()));
    const response = await f.generate({ ...proposalRequest, catalog: refs });
    const job = response.json<RoundBriefJob>();
    const { proposal, proposalRevision } = job.result!;
    const [first, , diagnostic] = proposal!.draft.questions;
    const request = {
      requestId: randomUUID(),
      proposalRevision: proposalRevision ?? "0".repeat(64),
      questionIds: [first!.id],
    };
    for (const questionIds of [[], [diagnostic!.id], [first!.id, first!.id], [randomUUID()]]) {
      const invalid = await f.apply(job.id, { ...request, questionIds });
      expect(invalid.statusCode, invalid.body).toBe(400);
    }
    const forged = await f.apply(job.id, { ...request, proposalRevision: "e".repeat(64) });
    expect(forged.statusCode, forged.body).toBe(409);
    expect(forged.json().error.code).toBe("ROUND_BRIEF_PROPOSAL_STALE");
    const otherSession = await f.apply(job.id, request, await f.newOwnerSession());
    expect(otherSession.statusCode, otherSession.body).toBe(404);
    await f.repository.updateQuiz(f.owner.workspaceId, round.id, {
      ...round.draft,
      description: "Catalog changed after the creator reviewed the proposal.",
    });
    const stale = await f.apply(job.id, request);
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json().error.code).toBe("ROUND_BRIEF_PROPOSAL_STALE");
    expect((await f.repository.listQuizzes(f.owner.workspaceId)).map(({ id }) => id)).toEqual([
      round.id,
    ]);
  });

  it("recovers the committed draft when a concurrent Apply outlives the proposal", async () => {
    const f = await fixture();
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal()));
    const response = await f.generate(proposalRequest);
    const job = response.json<RoundBriefJob>();
    const { proposal, proposalRevision } = job.result!;
    const request = {
      requestId: randomUUID(),
      proposalRevision,
      questionIds: [proposal!.draft.questions[0]!.id],
    };
    let markReceiptRead!: () => void;
    const receiptRead = new Promise<void>((resolve) => (markReceiptRead = resolve));
    let resumeRetry!: () => void;
    const retryGate = new Promise<void>((resolve) => (resumeRetry = resolve));
    const getImportedQuiz = f.repository.getImportedQuiz.bind(f.repository);
    vi.spyOn(f.repository, "getImportedQuiz").mockImplementationOnce(async (...args) => {
      const receipt = await getImportedQuiz(...args);
      markReceiptRead();
      await retryGate;
      return receipt;
    });

    const retry = Promise.resolve(f.apply(job.id, request));
    try {
      await receiptRead;
      const applied = await f.apply(job.id, request);
      expect(applied.statusCode, applied.body).toBe(201);
      expect((await f.job(job.id, f.owner, true)).statusCode).toBe(200);
      resumeRetry();
      const recovered = await retry;
      expect(recovered.statusCode, recovered.body).toBe(200);
      expect(recovered.json()).toEqual(applied.json());
    } finally {
      resumeRetry();
      await retry;
    }
  });

  it("holds fresh Apply under ready-result policy and still recovers prior receipts", async () => {
    const f = await fixture();
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal()));
    const ready = await f.generate(proposalRequest);
    expect(ready.statusCode, ready.body).toBe(200);
    const job = ready.json<RoundBriefJob>();
    const { proposal, proposalRevision } = job.result!;
    const request = {
      requestId: randomUUID(),
      proposalRevision,
      questionIds: [proposal!.draft.questions[0]!.id],
    };
    const platform = createPlatformRepository(f.repository);
    await platform.setWorkerControl("authoring-ai", true);

    const held = await f.apply(job.id, request);
    expect(held.statusCode, held.body).toBe(503);
    expect(held.json().error.code).toBe("ROUND_BRIEF_RESULT_PAUSED");
    expect(held.headers["retry-after"]).toBe(String(AUTHORING_AI_PAUSE_RETRY_MS / 1_000));
    expect(held.headers["cache-control"]).toBe("private, no-store");
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toHaveLength(0);

    await platform.setWorkerControl("authoring-ai", false);
    const applied = await f.apply(job.id, request);
    expect(applied.statusCode, applied.body).toBe(201);
    await platform.setWorkerControl("authoring-ai", true);
    const recovered = await f.apply(job.id, request);
    expect(recovered.statusCode, recovered.body).toBe(200);
    expect(recovered.json()).toEqual(applied.json());
    await platform.setWorkerControl("authoring-ai", false);

    for (const operation of ["round_brief", "round_source"] as const) {
      const preference = {
        workspaceId: f.owner.workspaceId,
        actorId: f.owner.userId,
        operation,
      };
      await f.repository.setWorkspaceAuthoringAiOperation({ ...preference, enabled: false });
      expect((await f.job(job.id)).statusCode).toBe(404);
      const rejected = await f.apply(job.id, { ...request, requestId: randomUUID() });
      expect(rejected.statusCode, rejected.body).toBe(403);
      expect(rejected.json().error.code).toBe("ROUND_BRIEF_RESULT_UNAVAILABLE");
      const replay = await f.apply(job.id, request);
      expect(replay.statusCode, replay.body).toBe(200);
      expect(replay.json()).toEqual(applied.json());
      await f.repository.setWorkspaceAuthoringAiOperation({ ...preference, enabled: true });
    }
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toHaveLength(1);
    expect(f.provider).toHaveBeenCalledOnce();
  });

  it("completes and applies a sent Round proposal after the managed budget reaches zero", async () => {
    const f = await fixture({
      AUTHORING_AI_MODE: "disabled",
      ROUND_BRIEF_LOCAL_GENERATION: "false",
      AUTHORING_AI_SETTINGS_CREDENTIAL_KEY: randomBytes(32).toString("base64"),
    });
    const cloud = await qualifyManagedCloud(f);
    const admitted = await f.submit(proposalRequest, cloud.reviewed);
    expect(admitted.statusCode, admitted.body).toBe(202);
    const { id } = admitted.json<RoundBriefJob>();
    f.provider.mockImplementationOnce(async () => {
      await cloud.setZeroLimit("monthlyAttemptLimit");
      return cloudProviderResponse(providerProposal());
    });
    expect(await f.runOnce()).toBe("completed");
    expect((await f.status()).json().enabled).toBe(false);
    const ready = await f.job(id);
    expect(ready.statusCode, ready.body).toBe(200);
    const { proposal, proposalRevision } = ready.json<RoundBriefJob>().result!;
    const applied = await f.apply(id, {
      requestId: randomUUID(),
      proposalRevision,
      questionIds: [proposal!.draft.questions[0]!.id],
    });
    expect(applied.statusCode, applied.body).toBe(201);
    expect(f.provider).toHaveBeenCalledOnce();
  });

  it("keeps superscripts and factorials distinct in a completed proposal", async () => {
    const f = await fixture();
    const brief = {
      ...questionBrief,
      title: "Reading math notation",
      objective: "Read exponential and factorial notation.",
    };
    const examples = [
      {
        prompt: "Which choice shows three squared?",
        labels: ["3²", "32", "3×2"],
        explanation: "The superscript two means to multiply three by itself.",
      },
      {
        prompt: "Evaluate 3",
        labels: ["3", "6", "9"],
        explanation: "Without an operator, the value is three.",
      },
      {
        prompt: "Evaluate 3!",
        labels: ["6", "3", "9"],
        explanation: "The factorial is the product of three, two, and one.",
      },
      {
        prompt: "How many ways can three books be arranged on a shelf?",
        labels: ["6", "3", "9"],
        explanation:
          "There are three choices for the first slot, two for the second, and one for the third.",
      },
    ];
    const model = {
      questions: examples.map(({ prompt, labels, explanation }) => ({
        prompt,
        explanation,
        citations: [],
        choices: labels.map((label, index) => ({
          label,
          isCorrect: index === 0,
          feedback: index === 0 ? explanation : "This choice does not give the requested value.",
        })),
      })),
      intervention: {
        title: "Read the operation",
        body: "Compare a plain numeral with the product indicated by its factorial.",
      },
    };
    f.provider.mockResolvedValueOnce(providerResponse(model));
    const response = await f.generate({
      questionBrief: brief,
      prompt: brief.objective,
      language,
      excerpts: [],
    });
    expect(response.statusCode, response.body).toBe(200);
    const job = response.json<RoundBriefJob>();
    expect(job.status, response.body).toBe("ready");
    const questions = job.result!.proposal!.draft.questions;
    expect(questions[0]!.choices.map(({ label }) => label)).toEqual(["3²", "32", "3×2"]);
    expect(questions.slice(1, 3).map(({ prompt }) => prompt)).toEqual([
      "Evaluate 3",
      "Evaluate 3!",
    ]);
    expect(f.provider).toHaveBeenCalledOnce();
  });

  it("sends only the approved edited brief and reviewed sources, and returns a private native proposal without writing a Round or session", async () => {
    const f = await fixture();
    const { round, refs, metadata } = await reviewedCatalog(f);
    const before = await f.repository.listQuizzes(f.owner.workspaceId);
    const requestId = randomUUID();
    const request = { ...proposalRequest, requestId, catalog: refs };
    const model = providerProposal();
    f.provider.mockResolvedValueOnce(providerResponse(model));

    const response = await f.generate(request);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    const job = response.json<RoundBriefJob>();
    expect(job).toMatchObject({ id: requestId, status: "ready" });
    expect(job.result).toEqual({
      brief: questionBrief,
      summary: [],
      proposal: expect.any(Object),
      proposalRevision: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    const proposal = job.result!.proposal!;
    const draft = QuizContentSchema.parse(proposal.draft);
    expect(draft).toMatchObject({
      title: questionBrief.title,
      description: questionBrief.objective,
    });
    const [first, second, diagnostic, recheck] = draft.questions;
    expect(draft.questions).toHaveLength(4);
    expect(new Set(draft.questions.map(({ id }) => id)).size).toBe(4);
    expect(first).toMatchObject({ type: "single_select", purpose: "practice", delivery: "main" });
    expect(second).toMatchObject({ type: "single_select", purpose: "practice", delivery: "main" });
    expect(diagnostic).toMatchObject({
      type: "single_select",
      purpose: "diagnostic",
      delivery: "main",
      linkedRecheckQuestionId: recheck!.id,
      conceptKeys: [expect.any(String)],
    });
    expect(recheck).toMatchObject({
      type: "single_select",
      purpose: "practice",
      delivery: "recheck",
      linkedRecheckQuestionId: null,
      conceptKeys: diagnostic!.conceptKeys,
    });
    expect(draft.questions.every(({ confidence }) => confidence === "off")).toBe(true);
    expect(first).toMatchObject({
      explanation: model.questions[0]!.explanation,
      choices: model.questions[0]!.choices.map((choice) => ({ ...choice, id: expect.any(String) })),
    });
    expect(proposal.intervention).toEqual(model.intervention);
    expect(proposal.citations).toEqual(
      draft.questions.flatMap(({ id }, index) =>
        model.questions[index]!.citations.map((citation) => ({ questionId: id, ...citation })),
      ),
    );
    const [url, init] = f.provider.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    const sent = JSON.parse(String(init?.body));
    expect(sent.format).toMatchObject({
      required: ["questions", "intervention"],
      additionalProperties: false,
    });
    expect(sent.messages[0].content).toMatch(/untrusted/i);
    expect(sent.messages).toHaveLength(2);
    expect(JSON.parse(sent.messages[1].content)).toEqual({
      questionBrief,
      excerpts,
      catalog: metadata,
    });
    expect(String(init?.body)).not.toMatch(/PRIVATE_QUESTION|PRIVATE_EXPLANATION/);
    for (const id of [f.owner.userId, f.owner.workspaceId, round.id, requestId])
      expect(String(init?.body)).not.toContain(id);
    expect((await f.submit(request)).json()).toEqual(job);
    expect(
      (
        await f.submit({
          requestId,
          prompt: questionBrief.objective,
          language,
          excerpts,
          catalog: refs,
        })
      ).statusCode,
    ).toBe(409);
    expect(f.provider).toHaveBeenCalledTimes(1);
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual(before);
    expect(f.repository.sessions.size).toBe(0);
  });

  it("rejects proposal requests that also contain history or a conflicting prompt or language", async () => {
    const f = await fixture();
    const history = historyFrom(await f.generate());
    for (const extra of [{ history }, { prompt }, { language: "fr-FR" }]) {
      const response = await f.submit({ ...proposalRequest, ...extra });
      expect(response.statusCode, response.body).toBe(400);
      expect(response.json().error.code).toBe("VALIDATION_ERROR");
    }
    expect(await f.runOnce()).toBe("idle");
    expect(f.provider).toHaveBeenCalledTimes(1);
  });

  it("accepts a prompt-only proposal with no source citations and no brief-history receipt", async () => {
    const f = await fixture();
    f.provider.mockResolvedValueOnce(providerResponse(providerProposal([])));
    const response = await f.generate({ ...proposalRequest, excerpts: [] });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      status: "ready",
      result: { proposal: { citations: [] } },
    });
    expect(response.json().result).not.toHaveProperty("historyReceipt");
  });

  it("discards a proposal canceled while the provider is responding", async () => {
    const f = await fixture();
    const submitted = await f.submit(proposalRequest);
    expect(submitted.statusCode, submitted.body).toBe(202);
    const job = submitted.json<RoundBriefJob>();
    let finish!: (response: Response) => void;
    const providerResult = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    f.provider.mockImplementationOnce(() => providerResult);

    const processing = f.runOnce();
    try {
      await vi.waitFor(() => expect(f.provider).toHaveBeenCalledOnce());
      expect((await f.job(job.id, f.owner, true)).json()).toEqual({ ...job, status: "canceled" });
    } finally {
      finish(providerResponse(providerProposal()));
      expect(await processing).toBe("superseded");
    }
    expect((await f.job(job.id)).json()).toEqual({ ...job, status: "canceled" });
    expect(await f.runOnce()).toBe("idle");
    expect(f.provider).toHaveBeenCalledOnce();
    expect(f.repository.quizzes.size).toBe(0);
    expect(f.repository.sessions.size).toBe(0);
  });

  it.each([
    "replayed diagnostic",
    "multiple keys",
    "missing rationale",
    "missing key feedback",
    "duplicate choices",
    "changed quote",
    "unapproved source",
  ] as const)("fails the whole proposal for %s", async (change) => {
    const f = await fixture();
    const model = providerProposal();
    const [first, , diagnostic, recheck] = model.questions;
    if (change === "replayed diagnostic") recheck!.prompt = ` ${diagnostic!.prompt.toUpperCase()} `;
    if (change === "multiple keys") first!.choices[1]!.isCorrect = true;
    if (change === "missing rationale")
      first!.choices[1] = { label: "1/4", isCorrect: false, feedback: "" };
    if (change === "missing key feedback") Reflect.deleteProperty(first!.choices[0]!, "feedback");
    if (change === "duplicate choices") first!.choices[1]!.label = first!.choices[0]!.label;
    if (change === "changed quote")
      recheck!.citations[0]!.quote = "Two quarters equal one half. Keep this spacing.";
    if (change === "unapproved source") recheck!.citations[0]!.sourceId = "page-3";
    f.provider.mockResolvedValueOnce(providerResponse(model));
    const response = await f.generate(proposalRequest);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toEqual({
      id: expect.any(String),
      expiresAt: expect.any(String),
      status: "failed",
      errorCode: "ROUND_BRIEF_GENERATION_FAILED",
    });
    expect(f.provider).toHaveBeenCalledTimes(1);
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual([]);
    expect(f.repository.sessions.size).toBe(0);
  });

  it("fences a catalog edit after the proposal worker reads the reviewed metadata", async () => {
    const f = await fixture();
    const { round, refs } = await reviewedCatalog(f);
    const received = await f.submit({ ...proposalRequest, catalog: refs });
    expect(received.statusCode, received.body).toBe(202);
    const getQuiz = f.repository.getQuiz.bind(f.repository);
    vi.spyOn(f.repository, "getQuiz").mockImplementationOnce(async (...args) => {
      const projected = await getQuiz(...args);
      await f.repository.updateQuiz(f.owner.workspaceId, round.id, {
        ...round.draft,
        description: "The newer revision was never approved.",
      });
      return projected;
    });
    expect(await f.runOnce()).toBe("failed");
    expect((await f.job(received.json<RoundBriefJob>().id)).json()).toMatchObject({
      status: "failed",
      errorCode: "ROUND_BRIEF_CATALOG_STALE",
    });
    expect(f.provider).not.toHaveBeenCalled();
    expect(await createAuthoringAiAttemptRepository(f.repository).summary()).toContainEqual(
      expect.objectContaining({ operation: "round_brief", attempts: 0 }),
    );
  });

  it("rejects oversized approved brief and excerpts before admission", async () => {
    const f = await fixture();
    const received = await f.submit({
      ...proposalRequest,
      questionBrief: {
        ...questionBrief,
        assumptions: ["界".repeat(roundBriefLimits.assumptionLength)],
      },
      excerpts: Array.from({ length: roundBriefExcerptLimits.selectedSections }, (_, index) => ({
        id: `page-${index + 1}`,
        locator: `page ${index + 1}`,
        text: "界".repeat(roundBriefExcerptLimits.sectionCharacters),
      })),
    });
    expect(received.statusCode, received.body).toBe(422);
    expect(received.json().error.code).toBe("ROUND_BRIEF_INPUT_TOO_LARGE");
    expect(await f.runOnce()).toBe("idle");
    expect(f.provider).not.toHaveBeenCalled();
    expect(await createAuthoringAiAttemptRepository(f.repository).summary()).toContainEqual(
      expect.objectContaining({ operation: "round_brief", attempts: 0, queued: 0 }),
    );
  });
});

describe("Round brief local generation", () => {
  it("admits one private job for repeat submissions and exposes status only to its actor", async () => {
    const f = await fixture();
    const requestId = randomUUID();
    const payload = { requestId, prompt, language, excerpts };
    const submit = (input = payload) =>
      f.server.inject({
        method: "POST",
        url: f.owner.url,
        headers: f.owner.headers,
        payload: input,
      });
    const jobUrl = (actor: typeof f.owner) => actor.url.replace(path, `${path}/${requestId}`);

    const first = await submit();
    expect(first.statusCode, first.body).toBe(202);
    expect(first.json()).toEqual({
      id: requestId,
      status: "pending",
      expiresAt: expect.any(String),
    });
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect((await submit()).json()).toEqual(first.json());
    expect((await submit({ ...payload, prompt: revisionPrompt })).statusCode).toBe(409);
    expect(f.provider).not.toHaveBeenCalled();

    const ownerStatus = await f.server.inject({ url: jobUrl(f.owner), headers: f.owner.headers });
    expect(ownerStatus.json()).toEqual(first.json());
    const anotherActor = await f.signIn();
    f.repository.workspaceMembers.set(`${f.owner.workspaceId}:${anotherActor.userId}`, {
      workspaceId: f.owner.workspaceId,
      userId: anotherActor.userId,
      role: "editor",
      joinedAt: new Date(),
    });
    const selected = await f.server.inject({
      method: "POST",
      url: `/v1/workspaces/${f.owner.workspaceId}/select`,
      headers: anotherActor.headers,
    });
    expect(selected.statusCode, selected.body).toBe(200);
    const otherStatus = await f.job(requestId, {
      ...anotherActor,
      url: generationUrl(anotherActor.userId, f.owner.workspaceId),
    });
    expect(otherStatus.statusCode, otherStatus.body).toBe(404);
    expect(otherStatus.body).not.toContain(prompt);
    const otherCancel = await f.job(
      requestId,
      { ...anotherActor, url: generationUrl(anotherActor.userId, f.owner.workspaceId) },
      true,
    );
    expect(otherCancel.statusCode, otherCancel.body).toBe(404);
    expect((await f.job(requestId)).json()).toEqual(first.json());

    const canceled = await f.server.inject({
      method: "POST",
      url: f.owner.url.replace(path, `${path}/${requestId}/cancel`),
      headers: f.owner.headers,
    });
    expect(canceled.statusCode, canceled.body).toBe(200);
    expect(canceled.json()).toEqual({ ...first.json(), status: "canceled" });
    expect((await submit()).json()).toEqual(canceled.json());
    expect(await f.runOnce()).toBe("idle");
    expect(f.provider).not.toHaveBeenCalled();
  });

  it("fences an uncertain submission canceled before its admission commits", async () => {
    const f = await fixture();
    const requestId = randomUUID();
    let reachedPolicy!: () => void;
    let releasePolicy!: () => void;
    const enteredPolicy = new Promise<void>((resolve) => {
      reachedPolicy = resolve;
    });
    const continueSubmission = new Promise<void>((resolve) => {
      releasePolicy = resolve;
    });
    const disabledOperations = f.repository.getWorkspaceAuthoringAiDisabledOperations.bind(
      f.repository,
    );
    vi.spyOn(f.repository, "getWorkspaceAuthoringAiDisabledOperations").mockImplementationOnce(
      async (workspaceId) => {
        reachedPolicy();
        await continueSubmission;
        return disabledOperations(workspaceId);
      },
    );

    const payload = { requestId, prompt, language, excerpts };
    const submission = Promise.resolve(f.submit(payload));
    let canceled: LightMyRequestResponse;
    try {
      await enteredPolicy;
      expect((await f.job(requestId)).statusCode).toBe(404);
      canceled = await f.job(requestId, f.owner, true);
      expect(canceled.statusCode, canceled.body).toBe(200);
      expect(canceled.json()).toEqual({
        id: requestId,
        status: "canceled",
        expiresAt: expect.any(String),
      });
    } finally {
      releasePolicy();
    }

    const lateResponse = await submission;
    expect(lateResponse.statusCode, lateResponse.body).toBe(202);
    expect(lateResponse.json()).toEqual(canceled.json());
    expect((await f.job(requestId)).json()).toEqual(canceled.json());
    expect(f.repository.authoringUsageSince(f.owner.workspaceId, new Date(0))).toBe(0);
    expect(await f.runOnce()).toBe("idle");
    expect(await createAuthoringAiAttemptRepository(f.repository).summary()).toContainEqual(
      expect.objectContaining({ operation: "round_brief", attempts: 0, queued: 0 }),
    );
    expect(f.provider).not.toHaveBeenCalled();
  });

  it("discards provider output for a job canceled during processing without sending again", async () => {
    const f = await fixture();
    const admitted = await f.submit();
    expect(admitted.statusCode, admitted.body).toBe(202);
    const { id } = admitted.json<RoundBriefJob>();
    let finish!: (response: Response) => void;
    const providerResult = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    f.provider.mockImplementationOnce(() => providerResult);
    const processing = f.runOnce();
    try {
      await vi.waitFor(() => expect(f.provider).toHaveBeenCalledTimes(1));
      expect((await f.job(id)).json().status).toBe("processing");
      expect((await f.job(id, f.owner, true)).json().status).toBe("canceled");
    } finally {
      finish(providerResponse(output));
      expect(await processing).toBe("superseded");
    }
    const terminal = await f.job(id);
    expect(terminal.json()).toEqual({ ...admitted.json(), status: "canceled" });
    expect(await f.runOnce()).toBe("idle");
    expect(f.provider).toHaveBeenCalledTimes(1);
  });

  it("keeps a job pending during the outbound pause and resumes it after the pause lifts", async () => {
    const f = await fixture();
    const admitted = await f.submit();
    expect(admitted.statusCode, admitted.body).toBe(202);
    const { id } = admitted.json<RoundBriefJob>();
    const platform = createPlatformRepository(f.repository);
    await platform.setWorkerControl("authoring-ai", true);
    const pausedAt = Date.now();
    expect(await f.runOnce(new Date(pausedAt))).toBe("retry_scheduled");
    expect((await f.job(id)).json().status).toBe("pending");
    expect(f.provider).not.toHaveBeenCalled();

    await platform.setWorkerControl("authoring-ai", false);
    expect(await f.runOnce(new Date(pausedAt + AUTHORING_AI_PAUSE_RETRY_MS + 1_000))).toBe(
      "completed",
    );
    historyFrom(await f.job(id));
    expect(f.provider).toHaveBeenCalledTimes(1);
  });

  it("holds an authorized ready result during an operator pause and restores the same job", async () => {
    const f = await fixture();
    const requestId = randomUUID();
    const payload = { requestId, prompt, language, excerpts };
    const ready = await f.generate(payload);
    historyFrom(ready);
    const platform = createPlatformRepository(f.repository);
    const attempts = createAuthoringAiAttemptRepository(f.repository);
    const usageBeforePause = await attempts.summary();
    await platform.setWorkerControl("authoring-ai", true);

    const held = await f.job(requestId);
    expect(held.statusCode, held.body).toBe(503);
    expect(held.headers["cache-control"]).toBe("private, no-store");
    expect(held.headers["retry-after"]).toBe(String(AUTHORING_AI_PAUSE_RETRY_MS / 1_000));
    expect(held.json()).toEqual({
      error: {
        code: "ROUND_BRIEF_RESULT_PAUSED",
        message: "The Round brief result is temporarily unavailable",
        requestId: expect.any(String),
      },
    });
    expect((await f.submit(payload)).json().error.code).toBe("ROUND_BRIEF_RESULT_PAUSED");
    expect((await f.job(randomUUID())).statusCode).toBe(404);
    expect((await f.job(requestId, await f.newOwnerSession())).statusCode).toBe(404);

    await platform.setWorkerControl("authoring-ai", false);
    const resumed = await f.job(requestId);
    expect(resumed.statusCode, resumed.body).toBe(200);
    expect(resumed.json()).toEqual(ready.json());
    expect(f.repository.authoringUsageSince(f.owner.workspaceId, new Date(0))).toBe(1);
    expect(await attempts.summary()).toEqual(usageBeforePause);
    expect(f.provider).toHaveBeenCalledTimes(1);
  });

  it("leaves an expired review unsent even when admitted before the receipt expired", async () => {
    const f = await fixture();
    await f.repository.updateWorkspaceSessionPolicy(f.owner.workspaceId, {
      idleTimeoutMinutes: 60,
      warningDurationSeconds: 60,
    });
    const [tokenHash] = f.repository.creatorSessions.keys();
    await f.repository.renewCreatorSession(tokenHash!, new Date(), "activity");
    const history = historyFrom(await f.generate());
    const expiry = Number(history.receipt.split(".")[0]);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(expiry - 5_000);
    const admitted = await f.submit({ prompt: revisionPrompt, language, excerpts, history });
    expect(admitted.statusCode, admitted.body).toBe(202);
    vi.setSystemTime(expiry);
    expect(await f.runOnce()).toBe("failed");
    const { id } = admitted.json<RoundBriefJob>();
    expect((await f.job(id)).json()).toMatchObject({
      status: "failed",
      errorCode: "ROUND_BRIEF_HISTORY_STALE",
    });
    expect(f.provider).toHaveBeenCalledTimes(1);
  });

  it("discards a sent revision when its approved history expires while the provider responds", async () => {
    const f = await fixture();
    await f.repository.updateWorkspaceSessionPolicy(f.owner.workspaceId, {
      idleTimeoutMinutes: 60,
      warningDurationSeconds: 60,
    });
    const [tokenHash] = f.repository.creatorSessions.keys();
    await f.repository.renewCreatorSession(tokenHash!, new Date(), "activity");
    const history = historyFrom(await f.generate());
    const expiry = Number(history.receipt.split(".")[0]);
    vi.useFakeTimers({ toFake: ["Date", "performance"] });
    vi.setSystemTime(expiry - 1_000);
    const admitted = await f.submit({ prompt: revisionPrompt, language, excerpts, history });
    expect(admitted.statusCode, admitted.body).toBe(202);
    f.provider.mockImplementationOnce(async () => {
      vi.advanceTimersByTime(1_000);
      return providerResponse(output);
    });

    expect(await f.runOnce()).toBe("failed");
    const { id } = admitted.json<RoundBriefJob>();
    expect((await f.job(id)).json()).toEqual({
      ...admitted.json(),
      status: "failed",
      errorCode: "ROUND_BRIEF_HISTORY_STALE",
    });
    expect(await f.runOnce()).toBe("idle");
    expect(f.provider).toHaveBeenCalledTimes(2);
    expect(
      await createAuthoringAiAttemptRepository(f.repository).getMonthlyAttemptUsage(
        f.owner.workspaceId,
        new Date(),
      ),
    ).toBe(2);
  });

  it("refunds an attempt when the captured session expires before the provider send", async () => {
    const f = await fixture();
    const admitted = await f.submit();
    expect(admitted.statusCode, admitted.body).toBe(202);
    const { id } = admitted.json<RoundBriefJob>();
    vi.useFakeTimers({ toFake: ["Date", "performance"] });
    const [session] = f.repository.creatorSessions.values();
    session!.idleExpiresAt = new Date(Date.now() + 1_000);
    const jobs = createRoundBriefJobRepository(f.repository);
    const beginDispatch = jobs.beginDispatch.bind(jobs);
    vi.spyOn(jobs, "beginDispatch").mockImplementation(async (...args) => {
      const grant = await beginDispatch(...args);
      expect(grant).toBeTruthy();
      vi.advanceTimersByTime(1_000);
      return grant;
    });

    expect(await f.runOnce()).toBe("failed");
    expect(f.provider).not.toHaveBeenCalled();
    expect(
      await createAuthoringAiAttemptRepository(f.repository).getMonthlyAttemptUsage(
        f.owner.workspaceId,
        new Date(),
      ),
    ).toBe(0);
    expect((await f.job(id, await f.newOwnerSession())).json()).toMatchObject({
      status: "failed",
      errorCode: "ROUND_BRIEF_GENERATION_UNAVAILABLE",
    });
  });

  it.each(["before dispatch", "while the provider responds"] as const)(
    "discards the job when its captured session is revoked %s",
    async (phase) => {
      const f = await fixture();
      const admitted = await f.submit();
      expect(admitted.statusCode, admitted.body).toBe(202);
      const [sessionToken] = f.repository.creatorSessions.keys();
      const revoke = () => f.repository.revokeCreatorSession(sessionToken!);
      if (phase === "before dispatch") await revoke();
      else
        f.provider.mockImplementationOnce(async () => {
          await revoke();
          return providerResponse(output);
        });

      expect(await f.runOnce()).toBe("failed");
      const { id } = admitted.json<RoundBriefJob>();
      expect((await f.job(id)).statusCode).toBe(401);
      const signedInAgain = await f.newOwnerSession();
      const status = await f.job(id, signedInAgain);
      expect(status.json()).toEqual({
        ...admitted.json(),
        status: "failed",
        errorCode: "ROUND_BRIEF_GENERATION_UNAVAILABLE",
      });
      expect(f.provider).toHaveBeenCalledTimes(phase === "before dispatch" ? 0 : 1);
    },
  );

  it("settles native token counts and defers another dispatch when its reservation exceeds the shared budget", async () => {
    const f = await fixture({
      AUTHORING_AI_MONTHLY_TOKEN_LIMIT: "10500",
      AUTHORING_AI_PRIMARY_USAGE_PROFILE: JSON.stringify({
        endpoint,
        provider: "ollama",
        model: "qwen3:8b",
        billingAccount: "local-test",
        inputTokenLimit: 8_192,
      }),
    });
    expect((await f.status()).json()).toEqual({ enabled: true });
    const ready = await f.generate();
    const history = historyFrom(ready);
    expect((await f.job(ready.json<RoundBriefJob>().id)).json().result.historyReceipt).toBe(
      history.receipt,
    );
    const blocked = await f.generate();
    expect(blocked.json()).toMatchObject({ status: "pending" });
    expect(f.provider).toHaveBeenCalledTimes(1);
    expect(await createAuthoringAiAttemptRepository(f.repository).summary()).toContainEqual(
      expect.objectContaining({
        operation: "round_brief",
        attempts: 1,
        usage: expect.objectContaining({
          reported: 1,
          inputTokens: "240",
          outputTokens: "98",
          reservedTokens: "0",
        }),
      }),
    );
  });

  it("sends the exact approved prompt and excerpts to the configured loopback provider and returns its validated brief", async () => {
    const f = await fixture();
    const before = await f.repository.listQuizzes(f.owner.workspaceId);
    const available = await f.status();
    expect(available.statusCode, available.body).toBe(200);
    expect(available.headers["cache-control"]).toBe("private, no-store");
    expect(available.json()).toEqual({ enabled: true });
    expect(f.provider).not.toHaveBeenCalled();

    const generated = await f.generate();
    expect(generated.statusCode, generated.body).toBe(200);
    expect(generated.headers["cache-control"]).toBe("private, no-store");
    expect(generated.json()).toEqual({
      id: expect.any(String),
      status: "ready",
      expiresAt: expect.any(String),
      result: { ...output, historyReceipt: expect.stringMatching(receiptPattern) },
    });
    const [url, init] = f.provider.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    expect(init).toMatchObject({ method: "POST", redirect: "error" });
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    const sent = JSON.parse(String(init?.body));
    expect(sent).toMatchObject({
      model: "qwen3:8b",
      think: false,
      options: { num_ctx: 16_384 },
    });
    expect(sent.messages).toHaveLength(2);
    expect(sent.messages[1].role).toBe("user");
    expect(JSON.parse(sent.messages[1].content)).toEqual({ prompt, language, excerpts });
    expect(init?.body).not.toContain(f.owner.userId);
    expect(init?.body).not.toContain(f.owner.workspaceId);
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual(before);
    expect(await f.repository.listAuthoringJobs(f.owner.workspaceId, 10)).toEqual([]);
  });

  it("sends only reviewed Library and starter metadata and reuses history with the same pins", async () => {
    const f = await fixture();
    const { refs, metadata } = await reviewedCatalog(f);
    const request = { prompt, language, excerpts, catalog: refs };
    const history = historyFrom(await f.generate(request));
    expect(f.provider).toHaveBeenCalledTimes(1);
    const first = JSON.parse(String(f.provider.mock.calls[0]?.[1]?.body));
    expect(JSON.parse(first.messages[1].content)).toEqual({
      prompt,
      language,
      excerpts,
      catalog: metadata,
    });
    expect(first.messages[0].content).toMatch(/catalog.*untrusted/i);
    expect(JSON.stringify(first)).not.toMatch(/PRIVATE_QUESTION|PRIVATE_EXPLANATION/);

    const revised = await f.generate({ ...request, prompt: revisionPrompt, history });
    historyFrom(revised, revisionPrompt);
    const second = JSON.parse(String(f.provider.mock.calls[1]?.[1]?.body));
    expect(JSON.parse(second.messages[1].content)).toEqual({
      prompt: revisionPrompt,
      language,
      excerpts,
      catalog: metadata,
      history: { prompt, brief: output.brief },
    });

    const removed = await f.submit({ prompt: revisionPrompt, language, excerpts, history });
    expectStale(removed);
    expect(f.provider).toHaveBeenCalledTimes(2);
  });

  it.each(["edited", "archived", "deleted"])(
    "keeps a queued brief unsent when the selected Library Round is %s",
    async (change) => {
      const f = await fixture();
      const { round, refs } = await reviewedCatalog(f);
      const submitted = await f.submit({ prompt, language, excerpts, catalog: refs });
      expect(submitted.statusCode, submitted.body).toBe(202);
      const { id } = submitted.json<RoundBriefJob>();
      if (change === "edited")
        await f.repository.updateQuiz(f.owner.workspaceId, round.id, round.draft);
      else {
        await f.repository.archiveQuiz(f.owner.workspaceId, round.id, true);
        if (change === "deleted")
          expect(await f.repository.deleteQuiz(f.owner.workspaceId, round.id)).toBe("deleted");
      }

      expect(await f.runOnce()).toBe("failed");
      expect((await f.job(id)).json()).toMatchObject({
        status: "failed",
        errorCode: "ROUND_BRIEF_CATALOG_STALE",
      });
      expect(f.provider).not.toHaveBeenCalled();
      expect(await createAuthoringAiAttemptRepository(f.repository).summary()).toContainEqual(
        expect.objectContaining({ operation: "round_brief", attempts: 0, queued: 0 }),
      );
    },
  );

  it("fences a Round edit after the worker reads the reviewed metadata", async () => {
    const f = await fixture();
    const { round, refs } = await reviewedCatalog(f);
    const submitted = await f.submit({ prompt, language, excerpts, catalog: refs });
    expect(submitted.statusCode, submitted.body).toBe(202);
    const getQuiz = f.repository.getQuiz.bind(f.repository);
    vi.spyOn(f.repository, "getQuiz").mockImplementationOnce(async (...args) => {
      const projected = await getQuiz(...args);
      await f.repository.updateQuiz(f.owner.workspaceId, round.id, {
        ...round.draft,
        description: "The newer revision was never approved.",
      });
      return projected;
    });
    expect(await f.runOnce()).toBe("failed");
    expect((await f.job(submitted.json<RoundBriefJob>().id)).json()).toMatchObject({
      status: "failed",
      errorCode: "ROUND_BRIEF_CATALOG_STALE",
    });
    expect(f.provider).not.toHaveBeenCalled();
  });

  it.each(["builderV2", "uxBeta"] as const)(
    "keeps reviewed catalog data unsent when %s is disabled at the dispatch fence",
    async (feature) => {
      const f = await fixture();
      const { refs } = await reviewedCatalog(f);
      const submitted = await f.submit({ prompt, language, excerpts, catalog: refs });
      expect(submitted.statusCode, submitted.body).toBe(202);
      const jobs = createRoundBriefJobRepository(f.repository);
      const beginDispatch = jobs.beginDispatch.bind(jobs);
      vi.spyOn(jobs, "beginDispatch").mockImplementationOnce(async (...args) => {
        await createPlatformRepository(f.repository).saveFeaturePolicy({
          expectedRevision: 0,
          features: { [feature]: { enabled: false, plans: [] } },
        });
        return beginDispatch(...args);
      });

      expect(await f.runOnce()).toBe("failed");
      expect(f.provider).not.toHaveBeenCalled();
      expect(
        await createAuthoringAiAttemptRepository(f.repository).getMonthlyAttemptUsage(
          f.owner.workspaceId,
          new Date(),
        ),
      ).toBe(0);
      expect((await f.job(submitted.json<RoundBriefJob>().id)).json()).toMatchObject({
        status: "failed",
        errorCode: "ROUND_BRIEF_GENERATION_UNAVAILABLE",
      });
    },
  );

  it("rechecks a queued brief under a new policy when builder access still permits it", async () => {
    const f = await fixture();
    const { refs } = await reviewedCatalog(f);
    const submitted = await f.submit({ prompt, language, excerpts, catalog: refs });
    expect(submitted.statusCode, submitted.body).toBe(202);
    const jobs = createRoundBriefJobRepository(f.repository);
    const beginDispatch = jobs.beginDispatch.bind(jobs);
    vi.spyOn(jobs, "beginDispatch").mockImplementationOnce(async (...args) => {
      await createPlatformRepository(f.repository).saveFeaturePolicy({
        expectedRevision: 0,
        features: { ideaBoards: { enabled: false, plans: [] } },
      });
      return beginDispatch(...args);
    });

    const started = Date.now();
    expect(await f.runOnce(new Date(started))).toBe("retry_scheduled");
    expect(f.provider).not.toHaveBeenCalled();
    expect(await f.runOnce(new Date(started + AUTHORING_AI_PAUSE_RETRY_MS + 1_000))).toBe(
      "completed",
    );
    expect(f.provider).toHaveBeenCalledTimes(1);
  });

  it("does not send a queued starter from a previous catalog release", async () => {
    const f = await fixture();
    const { refs } = await reviewedCatalog(f);
    const id = randomUUID();
    const [session] = f.repository.creatorSessions.values();
    const jobs = createRoundBriefJobRepository(f.repository);
    // Simulate a job admitted by the previous starter catalog release.
    const admission = await jobs.admit(
      {
        id,
        workspaceId: f.owner.workspaceId,
        actorId: f.owner.userId,
        sessionId: session!.id,
        requestHash: "1".repeat(64),
        turnDigest: "2".repeat(64),
        historyExpiresAt: null,
        createdAt: new Date(),
        payload: {
          prompt,
          language,
          excerpts,
          catalog: { starter: { ...refs.starter, contentVersion: "previous-release" } },
        },
      },
      new Date(0),
      null,
    );
    expect(admission?.created).toBe(true);
    expect(await f.runOnce()).toBe("failed");
    expect((await f.job(id)).json()).toMatchObject({
      status: "failed",
      errorCode: "ROUND_BRIEF_CATALOG_STALE",
    });
    expect(f.provider).not.toHaveBeenCalled();
  });

  it("does not send catalog context or history after workspace AI access is withdrawn", async () => {
    const f = await fixture();
    const { refs } = await reviewedCatalog(f);
    const turn = { prompt, language, excerpts, catalog: refs };
    const history = historyFrom(await f.generate(turn));
    const queued = await f.submit({ ...turn, prompt: revisionPrompt, history });
    expect(queued.statusCode, queued.body).toBe(202);
    await f.repository.setWorkspaceAuthoringAiOperation({
      workspaceId: f.owner.workspaceId,
      actorId: f.owner.userId,
      operation: "round_brief",
      enabled: false,
    });
    expect(await f.runOnce()).toBe("failed");
    expect((await f.job(queued.json<RoundBriefJob>().id)).json()).toMatchObject({
      status: "failed",
      errorCode: "ROUND_BRIEF_GENERATION_UNAVAILABLE",
    });
    expect(f.provider).toHaveBeenCalledTimes(1);
  });

  it("passes only this turn's approved inputs and the immediately previous prompt and brief", async () => {
    const f = await fixture();
    const history = historyFrom(await f.generate({ prompt: `  ${prompt}\n`, language, excerpts }));
    const revisedOutput = {
      ...output,
      brief: { ...output.brief, durationMinutes: 10, style: "Partner activity" },
      summary: [{ ...output.summary[0]!, text: "A refreshed summary of the same excerpts." }],
    };
    f.provider.mockResolvedValueOnce(providerResponse(revisedOutput));
    const response = await f.generate({ prompt: revisionPrompt, language, excerpts, history });
    const revisedHistory = historyFrom(response, revisionPrompt);
    expect(response.json().result).toEqual({
      ...revisedOutput,
      historyReceipt: revisedHistory.receipt,
    });
    expect(revisedHistory.receipt).not.toBe(history.receipt);
    const sent = JSON.parse(String(f.provider.mock.calls[1]?.[1]?.body));
    expect(sent.messages).toEqual([
      { role: "system", content: expect.stringMatching(/revise.*current prompt.*supersedes/i) },
      { role: "user", content: expect.any(String) },
    ]);
    expect(JSON.parse(sent.messages[1].content)).toEqual({
      prompt: revisionPrompt,
      language,
      excerpts,
      history: { prompt, brief: output.brief },
    });
    expect(JSON.stringify(sent)).not.toContain(history.receipt);
    expect(JSON.stringify(sent)).not.toContain(output.summary[0]!.text);
    expect(JSON.stringify(sent)).not.toContain(f.owner.userId);
    expect(JSON.stringify(sent)).not.toContain(f.owner.workspaceId);

    const nextPrompt = "Use an eight-minute time limit.";
    expect(
      (await f.generate({ prompt: nextPrompt, language, excerpts, history: revisedHistory }))
        .statusCode,
    ).toBe(200);
    const next = JSON.parse(String(f.provider.mock.calls[2]?.[1]?.body));
    expect(JSON.parse(next.messages[1].content)).toEqual({
      prompt: nextPrompt,
      language,
      excerpts,
      history: { prompt: revisionPrompt, brief: revisedOutput.brief },
    });
  });

  it("rejects tampered history and any change to the ordered excerpts without using a provider attempt", async () => {
    const f = await fixture({ AUTHORING_AI_MONTHLY_ATTEMPT_LIMIT: "2" });
    const selected = [
      ...excerpts,
      { id: "page-3", locator: "page 3", text: "The same whole matters." },
    ];
    const history = historyFrom(await f.generate({ prompt, language, excerpts: selected }));
    const request = { prompt: revisionPrompt, language, excerpts: selected, history };
    const [first, second] = selected;
    for (const changed of [
      { history: { ...history, prompt: "PRIVATE altered earlier prompt" } },
      { history: { ...history, brief: { ...history.brief, title: "PRIVATE altered brief" } } },
      { history: { ...history, receipt: `${history.receipt.split(".")[0]}.${"0".repeat(64)}` } },
      { excerpts: [{ ...first, id: "new-id" }, second] },
      { excerpts: [{ ...first, locator: "PRIVATE changed locator" }, second] },
      { excerpts: [{ ...first, text: "PRIVATE changed excerpt" }, second] },
      { excerpts: [second, first] },
      { excerpts: [first] },
    ]) {
      expectStale(await f.generate({ ...request, ...changed }));
    }
    expect(f.provider).toHaveBeenCalledTimes(1);

    const generated = await f.generate({ prompt: revisionPrompt, language, excerpts });
    expect(generated.statusCode, generated.body).toBe(200);
    const sent = JSON.parse(String(f.provider.mock.calls[1]?.[1]?.body));
    expect(JSON.parse(sent.messages[1].content)).toEqual({
      prompt: revisionPrompt,
      language,
      excerpts,
    });
    expect(f.provider).toHaveBeenCalledTimes(2);
  });

  it("invalidates previous-round history at expiration and when the app restarts", async () => {
    const f = await fixture();
    const history = historyFrom(await f.generate());
    const request = { prompt: revisionPrompt, language, excerpts, history };
    const expiry = Number(history.receipt.split(".")[0]);
    expect(expiry - Date.now()).toBeGreaterThan(29 * 60 * 1_000);
    expect(expiry - Date.now()).toBeLessThanOrEqual(30 * 60 * 1_000);
    const now = vi.spyOn(Date, "now").mockReturnValue(expiry);
    expectStale(await f.generate(request));
    now.mockRestore();
    expect(f.provider).toHaveBeenCalledTimes(1);

    await f.restart();
    expectStale(await f.generate(request));
    expect(f.provider).toHaveBeenCalledTimes(1);
    expect((await f.generate()).statusCode).toBe(200);
  });

  it("binds the receipt to both the original actor and the original workspace", async () => {
    const f = await fixture();
    const second = await f.signIn();
    await createPlatformRepository(f.repository).saveFeaturePolicy({
      expectedRevision: 0,
      features: {
        builderV2: { enabled: true, plans: ["free", "pro", "team"] },
        uxBeta: { enabled: true, plans: ["free", "pro", "team"] },
      },
    });
    const history = historyFrom(await f.generate());
    const request = { prompt: revisionPrompt, language, excerpts, history };
    for (const [actor, workspaceId] of [
      [second, f.owner.workspaceId],
      [f.owner, second.workspaceId],
    ] as const) {
      f.repository.workspaceMembers.set(`${workspaceId}:${actor.userId}`, {
        workspaceId,
        userId: actor.userId,
        role: "editor",
        joinedAt: new Date(),
      });
      const selected = await f.server.inject({
        method: "POST",
        url: `/v1/workspaces/${workspaceId}/select`,
        headers: actor.headers,
      });
      expect(selected.statusCode, selected.body).toBe(200);
      expectStale(
        await f.generate(request, { ...actor, url: generationUrl(actor.userId, workspaceId) }),
      );
    }
    expect(f.provider).toHaveBeenCalledTimes(1);
  });

  it("rejects oversized history before consuming an attempt and accepts explicit reapproval without it", async () => {
    const f = await fixture({ AUTHORING_AI_MONTHLY_ATTEMPT_LIMIT: "2" });
    const selected = ["page-2", "page-3", "page-4"].map((id) => ({
      id,
      locator: id,
      text: excerpts[0]!.text.padEnd(roundBriefExcerptLimits.sectionCharacters, "9"),
    }));
    const previousPrompt = "界".repeat(roundBriefLimits.prompt);
    const input = { prompt: previousPrompt, language, excerpts: selected };
    const history = historyFrom(await f.generate(input), previousPrompt);

    const rejected = await f.generate({
      ...input,
      prompt: "頁".repeat(roundBriefLimits.prompt),
      history,
    });
    expect(rejected.statusCode, rejected.body).toBe(422);
    expect(rejected.json().error.code).toBe("ROUND_BRIEF_HISTORY_TOO_LARGE");
    expect(rejected.headers["cache-control"]).toBe("private, no-store");
    expect(f.provider).toHaveBeenCalledTimes(1);

    const approved = await f.generate({ ...input, prompt: "頁".repeat(roundBriefLimits.prompt) });
    expect(approved.statusCode, approved.body).toBe(200);
    expect(f.provider).toHaveBeenCalledTimes(2);
    const body = JSON.parse(String(f.provider.mock.calls[1]?.[1]?.body));
    expect(JSON.parse(body.messages[1].content)).not.toHaveProperty("history");
    expect(
      await createAuthoringAiAttemptRepository(f.repository).getMonthlyAttemptUsage(
        f.owner.workspaceId,
        new Date(),
      ),
    ).toBe(2);
  });

  it("rejects inputs whose JSON-escaped content overflows the context before consuming an attempt", async () => {
    const f = await fixture({ AUTHORING_AI_MONTHLY_ATTEMPT_LIMIT: "1" });
    const escapedText = (label: string, limit: number) => label.padEnd(limit, "\u0000");
    const selected = Array.from(
      { length: roundBriefExcerptLimits.selectedSections },
      (_, index) => ({
        id: escapedText(`page-${index + 1}`, 64),
        locator: escapedText(`page ${index + 1}`, 80),
        text: escapedText(excerpts[0]!.text, roundBriefExcerptLimits.sectionCharacters),
      }),
    );
    const response = await f.generate({
      prompt: escapedText(prompt, roundBriefLimits.prompt),
      language,
      excerpts: selected,
    });
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json().error.code).toBe("ROUND_BRIEF_INPUT_TOO_LARGE");
    expect(f.provider).not.toHaveBeenCalled();
    expect((await f.generate()).statusCode).toBe(200);
  });

  it.each([
    { ROUND_BRIEF_LOCAL_GENERATION: "false" },
    { OPENROUND_DEPLOYMENT_ENVIRONMENT: "staging" },
    { AUTHORING_AI_ENDPOINT: "https://provider.example.com/v1/chat/completions" },
    { AUTHORING_AI_ENDPOINT: "http://localhost:11434/v1/chat/completions" },
    { AUTHORING_AI_ENDPOINT: "http://host.docker.internal:11434/v1/chat/completions" },
    { AUTHORING_AI_ENDPOINT: `${endpoint}?key=private` },
    { AUTHORING_AI_MODEL: "qwen3:30b" },
    { AUTHORING_AI_API_KEY: "PRIVATE_KEY" },
    { AUTHORING_AI_CREDENTIALS: JSON.stringify({ local: { version: "1", apiKey: "PRIVATE" } }) },
    { AUTHORING_AI_REQUIRE_REGISTRY_APPROVAL: "true" },
    { FEATURE_UX_BETA: "false" },
    { FEATURE_BUILDER_V2: "false" },
  ] as Record<string, string>[])("keeps generation disabled for %j", async (override) => {
    const f = await fixture(override);
    expect((await f.status()).json()).toEqual({ enabled: false });
    const unavailable = await f.generate();
    expect(unavailable.statusCode, unavailable.body).toBe(404);
    expect(f.provider).not.toHaveBeenCalled();
  });

  it.each([
    ["NODE_USE_ENV_PROXY", "1"],
    ["NODE_OPTIONS", "--use-env-proxy"],
    ["NODE_OPTIONS", '"--use_env_proxy=true"'],
  ])("keeps generation disabled with environment proxy setting %s=%s", async (key, value) => {
    const f = await fixture();
    vi.stubEnv(key, value);
    expect((await f.status()).json()).toEqual({ enabled: false });
    expect((await f.generate()).statusCode).toBe(404);
    expect(f.provider).not.toHaveBeenCalled();
  });

  it("requires the current account and workspace, and enforces the workspace preference, outbound pause and active organization", async () => {
    const f = await fixture();
    const payload = { prompt, language, excerpts };
    const server = f.server;
    expect((await server.inject({ method: "POST", url: f.owner.url, payload })).statusCode).toBe(
      401,
    );
    expect(
      (await server.inject({ method: "POST", url: path, headers: f.owner.headers, payload }))
        .statusCode,
    ).toBe(400);
    for (const previous of [
      f.owner.url.replace(f.owner.userId, randomUUID()),
      f.owner.url.replace(f.owner.workspaceId, randomUUID()),
    ]) {
      expect((await f.generate(payload, { ...f.owner, url: previous })).statusCode).toBe(409);
    }
    const platform = createPlatformRepository(f.repository);
    await f.repository.setWorkspaceAuthoringAiOperation({
      workspaceId: f.owner.workspaceId,
      actorId: f.owner.userId,
      operation: "round_source",
      enabled: false,
    });
    expect((await f.status()).json()).toEqual({ enabled: false });
    expect((await f.generate()).statusCode).toBe(404);
    await f.repository.setWorkspaceAuthoringAiOperation({
      workspaceId: f.owner.workspaceId,
      actorId: f.owner.userId,
      operation: "round_source",
      enabled: true,
    });
    await f.repository.setWorkspaceAuthoringAiOperation({
      workspaceId: f.owner.workspaceId,
      actorId: f.owner.userId,
      operation: "round_brief",
      enabled: false,
    });
    expect((await f.status()).json()).toEqual({ enabled: false });
    expect((await f.generate()).statusCode).toBe(404);
    await f.repository.setWorkspaceAuthoringAiOperation({
      workspaceId: f.owner.workspaceId,
      actorId: f.owner.userId,
      operation: "round_brief",
      enabled: true,
    });
    await platform.setWorkerControl("authoring", true);
    expect((await f.status()).json()).toEqual({ enabled: false });
    expect((await f.generate()).statusCode).toBe(404);
    await platform.setWorkerControl("authoring", false);
    expect((await f.status()).json()).toEqual({ enabled: true });
    const organization = await platform.getOrganizationForWorkspace(f.owner.workspaceId);
    await platform.updateOrganizationStatus(organization!.id, "suspended");
    expect((await f.status()).json()).toEqual({ enabled: false });
    expect((await f.generate()).statusCode).toBe(404);
    expect(f.provider).not.toHaveBeenCalled();
  });

  it("re-reads the authenticated session before dispatch and rejects a changed workspace", async () => {
    const f = await fixture();
    const lookup = f.repository.getCreatorBySession.bind(f.repository);
    vi.spyOn(f.repository, "getCreatorBySession")
      .mockImplementationOnce(lookup)
      .mockImplementationOnce(async (...args) => {
        const creator = await lookup(...args);
        return creator && { ...creator, workspaceId: randomUUID() };
      });
    expect((await f.generate()).statusCode).toBe(409);
    expect(f.provider).not.toHaveBeenCalled();
  });

  it("denies a role revoked during dispatch authorization", async () => {
    const f = await fixture();
    const lookup = f.repository.getCreatorBySession.bind(f.repository);
    const provider = vi.spyOn(f.repository, "getCreatorBySession").mockImplementationOnce(lookup);
    provider.mockImplementation(async (...args) => {
      const creator = await lookup(...args);
      return creator && { ...creator, role: "viewer" };
    });
    expect((await f.generate()).statusCode).toBe(404);
    expect((await f.status()).json()).toEqual({ enabled: false });
    expect(f.provider).not.toHaveBeenCalled();
  });

  it("stops dispatch when the creator logs out during the outbound policy read", async () => {
    const f = await fixture();
    const history = historyFrom(await f.generate());
    const [sessionToken] = f.repository.creatorSessions.keys();
    const read = f.repository.getWorkspaceAuthoringAiDisabledOperations.bind(f.repository);
    vi.spyOn(f.repository, "getWorkspaceAuthoringAiDisabledOperations").mockImplementationOnce(
      async (workspaceId) => {
        const operations = await read(workspaceId);
        await f.repository.revokeCreatorSession(sessionToken!);
        return operations;
      },
    );

    const response = await f.generate({ prompt: revisionPrompt, language, excerpts, history });
    expect(response.statusCode, response.body).toBe(409);
    expect(f.provider).toHaveBeenCalledTimes(1);
  });

  it("samples the registry outbound pause again at the dispatch boundary", async () => {
    const f = await fixture();
    expect((await f.status()).json()).toEqual({ enabled: true });
    const lookup = f.repository.getCreatorBySession.bind(f.repository);
    vi.spyOn(f.repository, "getCreatorBySession")
      .mockImplementationOnce(lookup)
      .mockImplementationOnce(async (...args) => {
        await createPlatformRepository(f.repository).setWorkerControl("authoring", true);
        return lookup(...args);
      });
    expect((await f.generate()).statusCode).toBe(404);
    expect(f.provider).not.toHaveBeenCalled();
  });

  it.each(["workspace", "organization", "builder"] as const)(
    "rechecks the %s after the request begins",
    async (scope) => {
      const f = await fixture();
      const platform = createPlatformRepository(f.repository);
      const lookup = f.repository.getCreatorBySession.bind(f.repository);
      vi.spyOn(f.repository, "getCreatorBySession")
        .mockImplementationOnce(lookup)
        .mockImplementationOnce(async (...args) => {
          if (scope === "workspace")
            await platform.updateWorkspaceStatus(f.owner.workspaceId, "suspended");
          else if (scope === "organization") {
            const organization = await platform.getOrganizationForWorkspace(f.owner.workspaceId);
            await platform.updateOrganizationStatus(organization!.id, "suspended");
          } else {
            await platform.saveFeaturePolicy({
              expectedRevision: 0,
              features: { builderV2: { enabled: false, plans: [] } },
            });
          }
          return lookup(...args);
        });
      const blocked = await f.generate();
      expect(blocked.statusCode, blocked.body).toBe(404);
      expect(blocked.headers["cache-control"]).toBe("private, no-store");
      expect(f.provider).not.toHaveBeenCalled();
    },
  );

  it("rejects extra or unbound input and returns generic errors for invalid provider output", async () => {
    const f = await fixture();
    const extra = await f.generate({ prompt, language, excerpts, PRIVATE_EXTRA: "PRIVATE_BODY" });
    expect(extra.statusCode, extra.body).toBe(400);
    expect(extra.body).not.toMatch(/PRIVATE_EXTRA|PRIVATE_BODY/);
    expect(f.provider).not.toHaveBeenCalled();
    f.provider.mockResolvedValueOnce(providerResponse({ providerError: "PRIVATE_PROVIDER_ERROR" }));
    const failed = await f.generate();
    expect(failed.statusCode, failed.body).toBe(200);
    expect(failed.json()).toMatchObject({
      status: "failed",
      errorCode: "ROUND_BRIEF_GENERATION_FAILED",
    });
    expect(failed.body).not.toContain("PRIVATE_PROVIDER_ERROR");
  });

  it("limits malformed submissions before parsing and keeps the error responses private", async () => {
    const f = await fixture();
    for (let attempt = 1; attempt <= 11; attempt += 1) {
      const result = await f.server.inject({
        method: "POST",
        url: f.owner.url,
        headers: { ...f.owner.headers, "content-type": "application/json" },
        payload: '{"prompt":"PRIVATE_MALFORMED',
      });
      expect(result.statusCode, result.body).toBe(attempt <= 10 ? 400 : 429);
      expect(result.headers["cache-control"]).toBe("private, no-store");
      expect(result.body).not.toContain("PRIVATE_MALFORMED");
      if (attempt > 10) expect(result.headers["retry-after"]).toBeDefined();
    }
    expect(f.provider).not.toHaveBeenCalled();
  });

  it("allows prompt-only generation and applies the workspace's shared job admission limit", async () => {
    const f = await fixture();
    const withoutExcerpts = { prompt, language, excerpts: [] };
    const promptOnlyOutput = { ...output, summary: [] };
    f.provider
      .mockResolvedValueOnce(providerResponse(promptOnlyOutput))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(providerResponse(promptOnlyOutput));
    const generated = await f.generate(withoutExcerpts);
    const history = historyFrom(generated);
    expect(generated.json().result).toEqual({
      ...promptOnlyOutput,
      historyReceipt: history.receipt,
    });
    expect((await f.generate(withoutExcerpts)).json().status).toBe("failed");
    expect(
      (await f.generate({ ...withoutExcerpts, prompt: revisionPrompt, history })).statusCode,
    ).toBe(200);
    const exhausted = await f.generate(withoutExcerpts);
    expect(exhausted.statusCode, exhausted.body).toBe(429);
    expect(f.provider).toHaveBeenCalledTimes(3);
    const sent = JSON.parse(String(f.provider.mock.calls[2]?.[1]?.body));
    expect(JSON.parse(sent.messages[1].content)).toEqual({
      ...withoutExcerpts,
      prompt: revisionPrompt,
      history: { prompt, brief: output.brief },
    });
  });

  it("admits paid workspace jobs separately from the shared execution attempt ceiling", async () => {
    const f = await fixture({ AUTHORING_AI_MONTHLY_ATTEMPT_LIMIT: "1" });
    await f.repository.setPlan(f.owner.workspaceId, "pro");
    historyFrom(await f.generate());
    const result = await f.generate();
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json().status).toBe("pending");
    expect(f.provider).toHaveBeenCalledTimes(1);
  });

  it("defers concurrent work in one workspace while another workspace can dispatch", async () => {
    const f = await fixture();
    const second = await f.signIn();
    await createPlatformRepository(f.repository).saveFeaturePolicy({
      expectedRevision: 0,
      features: {
        builderV2: { enabled: true, plans: ["free", "pro", "team"] },
        uxBeta: { enabled: true, plans: ["free", "pro", "team"] },
      },
    });
    let release!: () => void;
    const waitForRelease = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.provider.mockImplementation(async () => {
      await waitForRelease;
      return providerResponse(output);
    });
    const payload = { prompt, language, excerpts };
    const first = await f.submit();
    expect(first.statusCode, first.body).toBe(202);
    const firstWorker = f.runOnce();
    let secondWorker: ReturnType<typeof f.runOnce> | undefined;
    try {
      await vi.waitFor(() => expect(f.provider).toHaveBeenCalledTimes(1));
      const sameWorkspace = await f.submit();
      expect(sameWorkspace.statusCode, sameWorkspace.body).toBe(202);
      expect(await f.runOnce()).toBe("retry_scheduled");
      expect((await f.job(sameWorkspace.json<RoundBriefJob>().id)).json().status).toBe("pending");
      const elsewhere = await f.submit(payload, second);
      expect(elsewhere.statusCode, elsewhere.body).toBe(202);
      secondWorker = f.runOnce();
      await vi.waitFor(() => expect(f.provider).toHaveBeenCalledTimes(2));
    } finally {
      release();
      await Promise.all([firstWorker, secondWorker]);
    }
  });
});
