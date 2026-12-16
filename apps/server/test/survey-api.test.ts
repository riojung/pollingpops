import { signInFromVerificationResponse, requestPinAndSignIn } from "./support/email-auth.js";
import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import {
  ApiErrorSchema,
  sourceSurveyBriefProposalReviewAccept,
  type RoundBriefJob,
} from "@openround/contracts";
import { SurveyContentSchema, type SurveyResponses } from "@openround/contracts/surveys";
import {
  MemoryRepository,
  SurveyRepository,
  createPlatformRepository,
  createRoundBriefJobRepository,
  createSurveyRepository,
} from "@openround/db";
import { buildApp } from "../src/app.js";
import { MemorySessionCache } from "../src/cache.js";
import { ConfigSchema } from "../src/config.js";
import { hashToken } from "../src/security.js";
import { instantiateSurveyStarter } from "../src/starters.js";

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function fixture(
  enabled = true,
  options: {
    plan?: "free" | "pro";
    communityRetentionDays?: number;
    businessEnabled?: boolean;
    betaBuilder?: boolean;
    sourceBrief?: boolean;
  } = {},
) {
  const workspaceId = randomUUID();
  const repository = new MemoryRepository({
    initialWorkspaceId: workspaceId,
    initialPlan: options.plan,
  });
  const config = ConfigSchema.parse({
    NODE_ENV: "test",
    ALLOW_IN_MEMORY: "true",
    COMMUNITY_MODE: String(options.communityRetentionDays !== undefined),
    COMMUNITY_REPORT_RETENTION_DAYS: options.communityRetentionDays,
    WEB_ORIGIN: "http://localhost:3000",
    PUBLIC_API_URL: "http://localhost:4000",
    LOG_LEVEL: "silent",
    FEATURE_AUDIENCE_SCOPES: "true",
    FEATURE_FEEDBACK_ROOMS: "true",
    FEATURE_SURVEYS: String(enabled),
    BUSINESS_PLATFORM_ENABLED: String(options.businessEnabled ?? false),
    CORE_PARITY_WORKSPACE_ALLOWLIST: workspaceId,
    FEATURE_UX_BETA: String(options.betaBuilder ?? false),
    UX_BETA_WORKSPACE_ALLOWLIST: workspaceId,
    FEATURE_BUILDER_V2: String(options.betaBuilder ?? false),
    ...(options.sourceBrief
      ? {
          OPENROUND_DEPLOYMENT_ENVIRONMENT: "development",
          ROUND_BRIEF_LOCAL_GENERATION: "true",
          AUTHORING_AI_MODE: "openai_compatible",
          AUTHORING_AI_ENDPOINT: "http://127.0.0.1:11434/v1/chat/completions",
          AUTHORING_AI_MODEL: "qwen3:8b",
          AUTHORING_AI_PROVIDER_NAME: "ollama",
        }
      : {}),
  });
  const built = await buildApp(config, { repository, cache: new MemorySessionCache() });
  app = built.app;
  return {
    app,
    config,
    repository,
    workspaceId,
    roundBrief: built.roundBrief,
    headers: await signIn(app),
  };
}
async function signIn(app: FastifyInstance, email = "survey-owner@example.com") {
  const magic = await app.inject({
    method: "POST",
    url: "/v1/auth/magic-link",
    payload: { email, segment: "workplace", acceptPolicies: true },
  });
  const verified = await signInFromVerificationResponse(app, magic, email);
  const cookie = String(verified.headers["set-cookie"]).split(";")[0]!;
  return { cookie };
}
const reviewedBriefSurveyPath = "/v1/surveys/reviewed-brief-drafts";
const sourceBriefSurveyPath = "/v1/surveys/source-brief-drafts";

async function setSurveyPages(repository: MemoryRepository, enabled: boolean) {
  const platform = createPlatformRepository(repository);
  const current = await platform.getFeaturePolicy();
  await platform.saveFeaturePolicy({
    expectedRevision: current?.revision ?? 0,
    features: {
      ...current?.features,
      surveyPages: { enabled, plans: ["free", "pro", "team"] },
    },
  });
}

async function reviewedBriefFixture() {
  const f = await fixture(true, { betaBuilder: true });
  const actor = [...f.repository.users.values()][0]!;
  const request = {
    creationRequestId: randomUUID(),
    creationContext: { actorId: actor.userId, workspaceId: f.workspaceId },
    reviewed: true,
    title: "New employee orientation",
    description: "Gather private impressions after the orientation.",
    language: "en-CA",
    items: [
      {
        required: true,
        question: {
          type: "poll",
          prompt: "Which resource would you use first?",
          choices: ["Written guide", "Video walkthrough", "Neither or unsure"],
        },
      },
      {
        required: false,
        question: {
          type: "rating",
          prompt: "How clear were the next steps?",
          minLabel: "Very unclear",
          maxLabel: "Very clear",
        },
      },
    ],
  };
  const create = (payload: unknown = request, headers = f.headers) =>
    f.app.inject({
      method: "POST",
      url: reviewedBriefSurveyPath,
      headers: { ...headers, "content-type": "application/json" },
      payload: JSON.stringify(payload),
    });
  return { ...f, actor, request, create };
}

describe("reviewed brief to new Survey", () => {
  it("creates one unpublished Survey from the reviewed questions and replays current edits", async () => {
    const f = await reviewedBriefFixture();
    const responses = await Promise.all([f.create(), f.create(), f.create()]);
    expect(responses.map((response) => response.statusCode).sort()).toEqual([200, 200, 201]);
    const { survey } = responses[0]!.json();
    expect(survey).toMatchObject({
      status: "draft",
      versionId: null,
      publishedRevision: null,
      revision: 0,
      provenance: { source: "reviewed_brief", version: 1, language: "en-CA" },
      draft: {
        title: f.request.title,
        description: f.request.description,
        schemaVersion: 2,
        items: [
          {
            required: true,
            question: {
              type: "poll",
              prompt: f.request.items[0]!.question.prompt,
              purpose: "opinion",
              basePoints: 0,
              choices: ["Written guide", "Video walkthrough", "Neither or unsure"].map((label) => ({
                label,
                isCorrect: false,
              })),
            },
          },
          {
            required: false,
            question: {
              type: "rating",
              prompt: f.request.items[1]!.question.prompt,
              purpose: "opinion",
              basePoints: 0,
              min: 1,
              max: 5,
              minLabel: "Very unclear",
              maxLabel: "Very clear",
            },
          },
        ],
      },
    });
    for (const response of responses) {
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.json().survey).toEqual(survey);
    }
    expect(SurveyContentSchema.safeParse(survey.draft).success).toBe(true);
    expect(await createSurveyRepository(f.repository).list(f.workspaceId)).toHaveLength(1);
    expect(await createSurveyRepository(f.repository).listRooms(f.workspaceId)).toHaveLength(0);
    expect(await f.repository.countAuthoringJobsSince(f.workspaceId, new Date(0))).toBe(0);
    const audits = f.repository.audits.filter((event) => event.action === "survey.created");
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits)).not.toContain(f.request.description);

    const saved = await f.app.inject({
      method: "PUT",
      url: `/v1/surveys/${survey.id}`,
      headers: f.headers,
      payload: {
        idempotencyKey: randomUUID(),
        expectedRevision: 0,
        draft: { ...survey.draft, title: "Edited in the Survey editor" },
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const replay = await f.create({
      ...f.request,
      title: ` ${f.request.title} `,
      creationRequestId: f.request.creationRequestId.toUpperCase(),
    });
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(saved.json());
  });

  it("requires review, accepts only Survey inputs, and rejects changed intent on the same key", async () => {
    const f = await reviewedBriefFixture();
    for (const payload of [
      { ...f.request, reviewed: false },
      { ...f.request, creationContext: undefined },
      { ...f.request, items: [] },
      { ...f.request, prompt: "Private brief prompt" },
      { ...f.request, responses: [] },
      {
        ...f.request,
        items: [{ required: false, question: { type: "open_text", prompt: "Why?" } }],
      },
    ]) {
      const invalid = await f.create(payload);
      expect(invalid.statusCode, invalid.body).toBe(400);
      expect(invalid.headers["cache-control"]).toBe("private, no-store");
    }
    expect((await f.create()).statusCode).toBe(201);
    for (const change of [
      { title: "Another title" },
      { language: "fr-FR" },
      { items: [...f.request.items].reverse() },
      { items: f.request.items.map((item) => ({ ...item, required: !item.required })) },
    ]) {
      const conflict = await f.create({ ...f.request, ...change });
      expect(conflict.statusCode, conflict.body).toBe(409);
      expect(conflict.json().error.code).toBe("IDEMPOTENCY_CONFLICT");
    }
  });

  it("creates prompt-reviewed pages only with the grant and recovers the exact receipt after pause", async () => {
    const f = await reviewedBriefFixture();
    const flat = await f.create();
    expect(flat.statusCode, flat.body).toBe(201);
    const paged = { ...f.request, creationRequestId: randomUUID(), pageBreaks: [1] };
    const denied = await f.create(paged);
    expect(denied.statusCode, denied.body).toBe(409);
    expect(denied.json().error.code).toBe("SURVEY_PAGES_NOT_ENABLED");
    expect((await f.create({ ...paged, pageBreaks: [2] })).statusCode).toBe(400);
    expect(await createSurveyRepository(f.repository).list(f.workspaceId)).toHaveLength(1);

    await setSurveyPages(f.repository, true);
    expect((await f.create()).json()).toEqual(flat.json());
    const created = await f.create(paged);
    expect(created.statusCode, created.body).toBe(201);
    const { survey } = created.json();
    const draft = SurveyContentSchema.parse(survey.draft);
    expect(draft.schemaVersion).toBe(3);
    if (draft.schemaVersion !== 3) throw new Error("Expected an ordered Survey");
    expect(draft.pages.map((page) => page.questionIds)).toEqual(
      draft.items.map((item) => [item.question.id]),
    );
    expect(draft.items.map(({ question, required }) => [question.prompt, required])).toEqual(
      f.request.items.map(({ question, required }) => [question.prompt, required]),
    );
    expect(survey).toMatchObject({ schemaVersion: 3, status: "draft", versionId: null });
    expect(await f.repository.countAuthoringJobsSince(f.workspaceId, new Date(0))).toBe(0);

    await setSurveyPages(f.repository, false);
    const replay = await f.create(paged);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(created.json());
    const changed = await f.create({ ...paged, pageBreaks: undefined });
    expect(changed.statusCode, changed.body).toBe(409);
    expect(changed.json().error.code).toBe("IDEMPOTENCY_CONFLICT");
  });

  it("rechecks the workspace plan after resolving a reviewed Survey page grant", async () => {
    const f = await reviewedBriefFixture();
    await f.repository.setPlan(f.workspaceId, "pro");
    const platform = createPlatformRepository(f.repository);
    const policy = await platform.saveFeaturePolicy({
      expectedRevision: 0,
      features: { surveyPages: { enabled: true, plans: ["pro"] } },
    });
    const paged = { ...f.request, pageBreaks: [1] };
    const accepted = await f.create(paged);
    expect(accepted.statusCode, accepted.body).toBe(201);

    const createReviewedBrief = SurveyRepository.prototype.createReviewedBrief;
    vi.spyOn(SurveyRepository.prototype, "createReviewedBrief").mockImplementationOnce(
      async function (this: SurveyRepository, ...args) {
        await f.repository.setPlan(f.workspaceId, "free");
        return createReviewedBrief.apply(this, args);
      },
    );
    const fresh = { ...paged, creationRequestId: randomUUID() };
    const denied = await f.create(fresh);
    expect(denied.statusCode, denied.body).toBe(409);
    expect(denied.json().error.code).toBe("SURVEY_PAGES_NOT_ENABLED");
    expect((await platform.getFeaturePolicy())?.revision).toBe(policy.revision);
    expect(await createSurveyRepository(f.repository).list(f.workspaceId)).toHaveLength(1);
    expect(f.repository.audits.filter(({ action }) => action === "survey.created")).toHaveLength(1);

    const replay = await f.create(paged);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(accepted.json());

    await f.repository.setPlan(f.workspaceId, "pro");
    expect((await f.create(fresh)).statusCode).toBe(201);
  });

  it("checks the current editor and workspace, including on a replay", async () => {
    const f = await reviewedBriefFixture();
    const member = f.repository.workspaceMembers.get(`${f.workspaceId}:${f.actor.userId}`)!;
    for (const creationContext of [
      { ...f.request.creationContext, actorId: randomUUID() },
      { ...f.request.creationContext, workspaceId: randomUUID() },
    ]) {
      const stale = await f.create({ ...f.request, creationContext });
      expect(stale.statusCode, stale.body).toBe(409);
      expect(stale.json().error.code).toBe("SURVEY_BRIEF_IDENTITY_CHANGED");
    }
    expect(await createSurveyRepository(f.repository).list(f.workspaceId)).toHaveLength(0);
    expect((await f.create()).statusCode).toBe(201);
    member.role = "viewer";
    f.actor.role = "viewer";
    expect((await f.create()).statusCode).toBe(403);
    member.role = "owner";
    f.actor.role = "owner";

    const otherEmail = "other-survey-editor@example.com";
    const otherHeaders = await signIn(f.app, otherEmail);
    const other = [...f.repository.users.values()].find((user) => user.email === otherEmail)!;
    const addEditor = (workspaceId: string, userId: string) =>
      f.repository.workspaceMembers.set(`${workspaceId}:${userId}`, {
        workspaceId,
        userId,
        role: "editor",
        joinedAt: new Date(),
      });
    const selectWorkspace = (workspaceId: string, headers = f.headers) =>
      f.app.inject({ method: "POST", url: `/v1/workspaces/${workspaceId}/select`, headers });

    addEditor(f.workspaceId, other.userId);
    expect((await selectWorkspace(f.workspaceId, otherHeaders)).statusCode).toBe(200);
    const wrongActor = await f.create(f.request, otherHeaders);
    expect(wrongActor.statusCode, wrongActor.body).toBe(409);
    expect(wrongActor.json().error.code).toBe("SURVEY_BRIEF_IDENTITY_CHANGED");
    const changedActor = await f.create(
      { ...f.request, creationContext: { ...f.request.creationContext, actorId: other.userId } },
      otherHeaders,
    );
    expect(changedActor.statusCode, changedActor.body).toBe(409);
    expect(changedActor.json().error.code).toBe("IDEMPOTENCY_CONFLICT");

    addEditor(other.workspaceId, f.actor.userId);
    expect((await selectWorkspace(other.workspaceId)).statusCode).toBe(200);
    const wrongWorkspace = await f.create();
    expect(wrongWorkspace.statusCode, wrongWorkspace.body).toBe(409);
    expect(wrongWorkspace.json().error.code).toBe("SURVEY_BRIEF_IDENTITY_CHANGED");
    expect(await createSurveyRepository(f.repository).list(other.workspaceId)).toEqual([]);
    expect((await selectWorkspace(f.workspaceId)).statusCode).toBe(200);
    expect((await f.create()).statusCode).toBe(200);

    await createPlatformRepository(f.repository).saveFeaturePolicy({
      expectedRevision: 0,
      features: { surveys: { enabled: false, plans: ["team"] } },
    });
    expect((await f.create()).statusCode).toBe(404);
    expect((await f.create({ ...f.request, creationRequestId: randomUUID() })).statusCode).toBe(
      404,
    );
  });

  it("recovers an accepted retry after the brief builder rollout closes", async () => {
    const f = await reviewedBriefFixture();
    expect((await f.create()).statusCode).toBe(201);
    await createPlatformRepository(f.repository).saveFeaturePolicy({
      expectedRevision: 0,
      features: { builderV2: { enabled: false, plans: ["team"] } },
    });
    expect((await f.create()).statusCode).toBe(200);
    expect((await f.create({ ...f.request, creationRequestId: randomUUID() })).statusCode).toBe(
      404,
    );
  });

  it("does not combine Survey and builder grants from different operator revisions", async () => {
    const f = await reviewedBriefFixture();
    const platform = createPlatformRepository(f.repository);
    const plans = ["free", "pro", "team"] as const;
    const first = await platform.saveFeaturePolicy({
      expectedRevision: 0,
      features: {
        surveys: { enabled: true, plans: [...plans] },
        builderV2: { enabled: false, plans: [] },
      },
    });
    const policy = vi
      .spyOn(platform, "getFeaturePolicy")
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce({
        ...first,
        revision: first.revision + 1,
        features: {
          surveys: { enabled: false, plans: [] },
          builderV2: { enabled: true, plans: [...plans] },
        },
      });
    try {
      const response = await f.create();
      expect(response.statusCode, response.body).toBe(404);
      expect(policy).toHaveBeenCalledOnce();
      expect(await createSurveyRepository(f.repository).list(f.workspaceId)).toEqual([]);
    } finally {
      policy.mockRestore();
    }
  });
});

describe("reviewed source brief to new Survey", () => {
  it("requires creator authentication and a strict approval before reading a proposal", async () => {
    const f = await reviewedBriefFixture();
    const create = (payload: object, headers = {}) =>
      f.app.inject({ method: "POST", url: sourceBriefSurveyPath, headers, payload });

    expect((await create({})).statusCode).toBe(401);
    const invalid = await create({ ...f.request, source: "Unapproved question text" }, f.headers);
    expect(invalid.statusCode).toBe(400);
    expect(invalid.headers["cache-control"]).toBe("private, no-store");
    expect(await createSurveyRepository(f.repository).list(f.workspaceId)).toEqual([]);
  });

  async function sourceBriefFixture(briefOnly = false) {
    const quote = "The internal guide was reviewed during onboarding.";
    const citations = [{ sourceId: "page-1", quote }];
    const questions = [
      {
        type: "poll",
        prompt: "Which resource did you use first?",
        choices: ["Guide", "Video", "Neither"],
      },
      {
        type: "poll",
        prompt: "Which resource would you recommend?",
        choices: ["Guide", "Video", "Neither"],
      },
      {
        type: "rating",
        prompt: "How clear were the instructions?",
        minLabel: "Unclear",
        maxLabel: "Clear",
      },
    ];
    const provider = vi.fn<typeof fetch>(async () =>
      Response.json({
        done: true,
        message: {
          content: JSON.stringify({
            questions: questions.map((question) => ({
              question,
              required: false,
              ...(briefOnly ? {} : { citations }),
            })),
          }),
        },
        prompt_eval_count: 240,
        eval_count: 98,
      }),
    );
    vi.stubGlobal("fetch", provider);
    const f = await fixture(true, { betaBuilder: true, sourceBrief: true });
    const { userId: actorId } = [...f.repository.users.values()][0]!;
    const creationContext = { actorId, workspaceId: f.workspaceId };
    const surveyBrief = {
      title: "Orientation feedback",
      objective: "Learn how employees use onboarding resources.",
      audience: "New staff",
      language: "en-CA",
      durationMinutes: 3,
      style: "Self-paced",
      assumptions: ["Participants attended the orientation."],
    };
    const generationPath = "/v1/authoring/round-brief/generation";
    const query = new URLSearchParams({
      expectedActorId: actorId,
      expectedWorkspaceId: f.workspaceId,
    });
    const generationHeaders = { ...f.headers, accept: sourceSurveyBriefProposalReviewAccept };
    const jobId = randomUUID();
    const admitted = await f.app.inject({
      method: "POST",
      url: `${generationPath}?${query}`,
      headers: generationHeaders,
      payload: {
        requestId: jobId,
        prompt: surveyBrief.objective,
        language: surveyBrief.language,
        surveyBrief,
        ...(briefOnly
          ? { briefOnly: true, excerpts: [] }
          : { excerpts: [{ id: "page-1", locator: "Private document page 1", text: quote }] }),
      },
    });
    expect(admitted.statusCode, admitted.body).toBe(202);
    expect(await f.roundBrief.runOnce()).toBe("completed");
    const ready = await f.app.inject({
      url: `${generationPath}/${jobId}?${query}`,
      headers: generationHeaders,
    });
    const { result } = ready.json<RoundBriefJob>();
    expect(result?.surveyProposalRevision, ready.body).toMatch(/^[a-f0-9]{64}$/u);
    const confirmation = {
      creationContext,
      creationRequestId: randomUUID(),
      jobId,
      proposalRevision: result!.surveyProposalRevision!,
      selection: [
        { index: 2, required: false },
        { index: 0, required: true },
      ],
      reviewed: true,
    };
    const create = (payload: unknown = confirmation, headers = f.headers) =>
      f.app.inject({
        method: "POST",
        url: sourceBriefSurveyPath,
        headers: { ...headers, "content-type": "application/json" },
        payload: JSON.stringify(payload),
      });
    return {
      ...f,
      create,
      actorId,
      confirmation,
      provider,
      quote,
      questions,
      proposal: result!.surveyProposal!,
    };
  }

  it.each([false, true])("keeps AI provenance private (brief only: %s)", async (briefOnly) => {
    const f = await sourceBriefFixture(briefOnly);
    const responses = await Promise.all([f.create(), f.create(), f.create()]);
    expect(responses.map(({ statusCode }) => statusCode).sort(), responses[0]!.body).toEqual([
      200, 200, 201,
    ]);
    const { survey } = responses[0]!.json();
    const origin = briefOnly ? "reviewed_brief_ai" : "source_brief";
    const provenance = {
      source: origin,
      version: 1,
      language: "en-CA",
      model: "qwen3:8b",
      provider: "ollama",
      ...(briefOnly
        ? { briefDigest: f.proposal.sourceDigest }
        : { sourceDigest: f.proposal.sourceDigest }),
    };
    expect(survey.provenance).toEqual(provenance);
    expect(survey).toMatchObject({
      status: "draft",
      versionId: null,
      revision: 0,
      draft: {
        schemaVersion: 2,
        items: [
          {
            required: true,
            question: {
              type: "poll",
              prompt: f.questions[0]!.prompt,
              purpose: "opinion",
              basePoints: 0,
            },
          },
          {
            required: false,
            question: { type: "rating", prompt: f.questions[2]!.prompt, min: 1, max: 5 },
          },
        ],
      },
    });
    for (const response of responses) {
      expect(response.json()).toEqual({ survey });
      expect(response.body).not.toContain(f.quote);
      expect(response.body).not.toContain("Private document page 1");
    }
    expect(SurveyContentSchema.safeParse(survey.draft).success).toBe(true);
    const surveys = createSurveyRepository(f.repository);
    expect(await surveys.list(f.workspaceId)).toHaveLength(1);
    expect(await surveys.listRooms(f.workspaceId)).toEqual([]);
    expect(await f.repository.countAuthoringJobsSince(f.workspaceId, new Date(0))).toBe(1);
    const audits = f.repository.audits.filter(({ action }) => action === "survey.created");
    expect(audits).toMatchObject([
      { metadata: { source: origin, contentLocale: "en-CA", contentVersion: 1 } },
    ]);
    expect(JSON.stringify(audits)).not.toContain(f.quote);

    const saved = await surveys.save(
      f.workspaceId,
      survey.id,
      { ...survey.draft, title: "Updated survey" },
      0,
      randomUUID(),
    );
    await createRoundBriefJobRepository(f.repository).expire(new Date(Date.now() + 11 * 60_000));
    const expired = await f.create({ ...f.confirmation, creationRequestId: randomUUID() });
    expect(expired.statusCode, expired.body).toBe(410);
    const replay = await f.create();
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual({ survey: { ...saved, provenance } });
    expect(f.provider).toHaveBeenCalledOnce();

    await surveys.publish(f.workspaceId, survey.id, 1, randomUUID(), null);
    const room = await surveys.createRoom(f.workspaceId, survey.id, 1, randomUUID(), {
      code: "6510910",
      closesAt: new Date(Date.now() + 86_400_000).toISOString(),
      expiresAt: new Date(Date.now() + 172_800_000).toISOString(),
      windowDays: 1,
      participantLimit: 20,
    });
    const joined = await f.app.inject({
      method: "POST",
      url: "/v1/survey-rooms/join",
      headers: { authorization: `Bearer ${randomBytes(32).toString("hex")}` },
      payload: { code: room.code },
    });
    expect(joined.statusCode, joined.body).toBe(200);
    expect(joined.body).toContain(f.questions[0]!.prompt);
    expect(joined.body).not.toMatch(
      /provenance|briefDigest|sourceDigest|Private document page 1|ollama|qwen3/u,
    );
    expect(joined.body).not.toContain(f.quote);
    expect(joined.body).not.toContain(f.proposal.sourceDigest);
  });

  it("checks the original session and review, including an exact replay during a generation pause", async () => {
    const f = await sourceBriefFixture();
    const token = randomUUID();
    await f.repository.createCreatorSession({
      id: randomUUID(),
      userId: f.actorId,
      activeWorkspaceId: f.workspaceId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const otherSession = { cookie: `${f.config.COOKIE_NAME}=${token}` };
    expect((await f.create(f.confirmation, otherSession)).statusCode).toBe(404);
    expect(
      (await f.create({ ...f.confirmation, proposalRevision: "0".repeat(64) })).statusCode,
    ).toBe(409);
    expect((await f.create({ ...f.confirmation, selection: [{ index: 0 }] })).statusCode).toBe(400);
    expect(
      (
        await f.create({
          ...f.confirmation,
          selection: [
            { index: 0, required: true },
            { index: 0, required: false },
          ],
        })
      ).statusCode,
    ).toBe(400);
    expect((await f.create()).statusCode).toBe(201);
    expect((await f.create(f.confirmation, otherSession)).statusCode).toBe(409);
    for (const selection of [
      f.confirmation.selection.toReversed(),
      [
        { index: 2, required: true },
        { index: 0, required: true },
      ],
    ]) {
      const conflict = await f.create({ ...f.confirmation, selection });
      expect(conflict.statusCode, conflict.body).toBe(409);
      expect(conflict.json().error.code).toBe("IDEMPOTENCY_CONFLICT");
    }
    const platform = createPlatformRepository(f.repository);
    await platform.setWorkerControl("authoring-ai", true);
    expect(
      (await f.create({ ...f.confirmation, creationRequestId: randomUUID() })).statusCode,
    ).toBe(503);
    expect((await f.create()).statusCode).toBe(200);
    await platform.saveFeaturePolicy({
      expectedRevision: 0,
      features: { surveys: { enabled: false, plans: [] } },
    });
    expect((await f.create()).statusCode).toBe(404);
    expect(await createSurveyRepository(f.repository).list(f.workspaceId)).toHaveLength(1);
    expect(f.provider).toHaveBeenCalledOnce();
  });

  it("groups only the approved cited questions in proposal order and preserves receipts after page pause", async () => {
    const f = await sourceBriefFixture();
    const malformed = await f.create({ ...f.confirmation, pageBreaks: [2] });
    expect(malformed.statusCode, malformed.body).toBe(400);
    const paged = { ...f.confirmation, pageBreaks: [1] };
    const denied = await f.create(paged);
    expect(denied.statusCode, denied.body).toBe(409);
    expect(denied.json().error.code).toBe("SURVEY_PAGES_NOT_ENABLED");
    expect(await createSurveyRepository(f.repository).list(f.workspaceId)).toEqual([]);

    await setSurveyPages(f.repository, true);
    const wrongRevision = await f.create({ ...paged, proposalRevision: "0".repeat(64) });
    expect(wrongRevision.statusCode, wrongRevision.body).toBe(409);
    const created = await f.create(paged);
    expect(created.statusCode, created.body).toBe(201);
    const { survey } = created.json();
    const draft = SurveyContentSchema.parse(survey.draft);
    expect(draft.schemaVersion).toBe(3);
    if (draft.schemaVersion !== 3) throw new Error("Expected an ordered Survey");
    expect(draft.pages.map((page) => page.questionIds)).toEqual(
      draft.items.map((item) => [item.question.id]),
    );
    expect(draft.items.map(({ question, required }) => [question.prompt, required])).toEqual([
      [f.questions[0]!.prompt, true],
      [f.questions[2]!.prompt, false],
    ]);
    expect(survey.provenance).toMatchObject({
      source: "source_brief",
      sourceDigest: f.proposal.sourceDigest,
    });
    expect(created.body).not.toContain(f.quote);
    expect(created.body).not.toContain("Private document page 1");

    await setSurveyPages(f.repository, false);
    const replay = await f.create(paged);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(created.json());
    const fresh = await f.create({ ...paged, creationRequestId: randomUUID() });
    expect(fresh.statusCode, fresh.body).toBe(409);
    expect(fresh.json().error.code).toBe("SURVEY_PAGES_NOT_ENABLED");
    const changed = await f.create(f.confirmation);
    expect(changed.statusCode, changed.body).toBe(409);
    expect(changed.json().error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(f.provider).toHaveBeenCalledOnce();
    expect(await createSurveyRepository(f.repository).list(f.workspaceId)).toHaveLength(1);
  });

  it("rolls back the draft and receipt when its signing session is revoked during save", async () => {
    const f = await sourceBriefFixture();
    const writeAudit = f.repository.recordAudit.bind(f.repository);
    vi.spyOn(f.repository, "recordAudit").mockImplementationOnce(async (...args) => {
      await writeAudit(...args);
      const token = f.headers.cookie.slice(f.config.COOKIE_NAME.length + 1);
      await f.repository.revokeCreatorSession(hashToken(token));
    });

    const response = await f.create();
    expect(response.statusCode, response.body).toBe(404);
    expect(await createSurveyRepository(f.repository).list(f.workspaceId)).toEqual([]);
    expect(f.repository.audits.filter(({ action }) => action === "survey.created")).toEqual([]);
    expect((await f.create()).statusCode).toBe(401);
  });
});

describe("Survey creator and participant APIs", () => {
  it("fences Survey Results history by creator workspace and returns only retained room metadata", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const sampledAt = "2026-06-01T00:30:00.000Z";
    vi.setSystemTime(new Date(sampledAt));
    const { app, headers, repository, workspaceId } = await fixture(false);
    const surveys = createSurveyRepository(repository);
    const surveyId = randomUUID();
    const draft = instantiateSurveyStarter("training-feedback", "en-CA")!;
    await surveys.create(workspaceId, surveyId, draft, randomUUID());
    await surveys.publish(workspaceId, surveyId, 0, randomUUID(), null);
    const seed = (code: string, closesAt: string, expiresAt: string) =>
      surveys.createRoom(workspaceId, surveyId, 0, randomUUID(), {
        code,
        closesAt,
        expiresAt,
        windowDays: 1,
        participantLimit: 20,
        joinPasswordHash: "private-verifier",
      });
    const retainedUntil = "2026-09-01T00:00:00.000Z";
    const manual = await seed("1234567", "2026-07-01T00:00:00.000Z", retainedUntil);
    const closed = await seed("1234568", "2026-05-31T23:59:59.999Z", retainedUntil);
    await seed("1234569", "2026-06-01T00:31:00.000Z", retainedUntil);
    await seed("1234570", "2026-05-01T00:00:00.000Z", new Date().toISOString());
    await surveys.admit(manual.id, "private-guest-token-hash", new Date());
    await surveys.close(workspaceId, manual.id);

    const endpoints = "/v1/survey-rooms/results";
    for (const path of [endpoints, `${endpoints}/analytics`, `${endpoints}/sources`]) {
      const unauthorized = await app.inject({ method: "GET", url: path });
      expect(unauthorized.statusCode, unauthorized.body).toBe(401);
      const stale = await app.inject({
        method: "GET",
        url: `${path}?expectedWorkspaceId=${randomUUID()}`,
        headers,
      });
      expect(stale.statusCode, stale.body).toBe(409);
      expect(stale.json().error.code).toBe("CONFLICT");
    }
    const list = await app.inject({
      method: "GET",
      url: `${endpoints}?expectedWorkspaceId=${workspaceId}&limit=1`,
      headers,
    });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.headers["cache-control"]).toBe("private, no-store");
    expect(list.json()).toEqual({
      items: [
        {
          id: manual.id,
          surveyId,
          title: draft.title,
          code: manual.code,
          closesAt: manual.closesAt,
          expiresAt: manual.expiresAt,
        },
      ],
      nextCursor: expect.any(String),
      sampledAt,
    });
    const anotherPage = await app.inject({
      method: "GET",
      url: `${endpoints}?limit=1&cursor=${list.json().nextCursor}`,
      headers,
    });
    expect(anotherPage.json()).toEqual({
      items: [
        {
          id: closed.id,
          surveyId,
          title: draft.title,
          code: closed.code,
          closesAt: closed.closesAt,
          expiresAt: closed.expiresAt,
        },
      ],
      nextCursor: null,
      sampledAt,
    });
    const totals = await app.inject({ method: "GET", url: `${endpoints}/analytics`, headers });
    expect(totals.headers["cache-control"]).toBe("private, no-store");
    expect(totals.json()).toEqual({
      rooms: 2,
      surveys: 1,
      activity: {
        month: [
          { start: "2026-05-01", count: 1 },
          { start: "2026-07-01", count: 1 },
        ],
        quarter: [
          { start: "2026-04-01", count: 1 },
          { start: "2026-07-01", count: 1 },
        ],
      },
      refreshAfterMs: 60_000,
    });
    const sources = await app.inject({ method: "GET", url: `${endpoints}/sources`, headers });
    expect(sources.headers["cache-control"]).toBe("private, no-store");
    expect(sources.json()).toEqual({
      sources: [{ id: surveyId, title: draft.title }],
      refreshAfterMs: 60_000,
    });
    const invalid = await app.inject({
      method: "GET",
      url: `${endpoints}/analytics?search=%00`,
      headers,
    });
    expect(invalid.statusCode, invalid.body).toBe(400);
  });

  // Nine real scrypt derivations cover creation retries and both admission paths on shared CI CPUs.
  it("gates protected rooms, admits exact passwords through codes and direct links, and preserves bearer resume", async () => {
    const { app, headers, repository, workspaceId } = await fixture();
    const created = await app.inject({
      method: "POST",
      url: "/v1/surveys",
      headers,
      payload: { idempotencyKey: randomUUID(), templateId: "training-feedback" },
    });
    const id = created.json().survey.id;
    await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/publish`,
      headers,
      payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
    });
    const password = " Exact Survey room ";
    const body = { idempotencyKey: randomUUID(), expectedRevision: 0, joinPassword: password };
    const blocked = await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/rooms`,
      headers,
      payload: body,
    });
    expect(blocked.statusCode, blocked.body).toBe(402);
    expect(blocked.json().error.code).toBe("ENTITLEMENT_LIMIT");
    const noRooms = await app.inject({ method: "GET", url: "/v1/survey-rooms", headers });
    expect(noRooms.json().rooms).toHaveLength(0);
    await repository.setPlan(workspaceId, "pro");
    const shared = await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/rooms`,
      headers,
      payload: body,
    });
    expect(shared.statusCode, shared.body).toBe(201);
    const room = shared.json().room;
    expect(room.passwordRequired).toBe(true);
    const retried = await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/rooms`,
      headers,
      payload: body,
    });
    expect(retried.json()).toEqual(shared.json());
    const changed = await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/rooms`,
      headers,
      payload: { ...body, joinPassword: "A different password" },
    });
    expect(changed.json().error.code).toBe("IDEMPOTENCY_CONFLICT");
    const preflight = await app.inject({
      method: "GET",
      url: `/v1/live-rooms/join/preflight?code=${room.code}`,
    });
    expect(preflight.json()).toMatchObject({
      passwordRequired: true,
      artifactType: "feedback_room",
    });
    const metadata = await app.inject({ method: "GET", url: `/v1/survey-rooms/${room.id}/public` });
    expect(metadata.json().room).toMatchObject({ id: room.id, passwordRequired: true });
    expect(metadata.body).not.toContain("content");
    const guestHeaders = { authorization: `Bearer ${randomBytes(32).toString("hex")}` };
    const unauthorized = await app.inject({
      method: "GET",
      url: `/v1/survey-rooms/${room.id}/attempt`,
      headers: guestHeaders,
    });
    expect(unauthorized.statusCode).toBe(401);
    for (const [supplied, code] of [
      [undefined, "PASSWORD_REQUIRED"],
      [password.trim(), "INVALID_PASSWORD"],
      [password.toLowerCase(), "INVALID_PASSWORD"],
    ] as const) {
      const failed = await app.inject({
        method: "POST",
        url: "/v1/survey-rooms/join",
        headers: guestHeaders,
        payload: { code: room.code, ...(supplied === undefined ? {} : { password: supplied }) },
      });
      expect(failed.statusCode, failed.body).toBe(401);
      expect(ApiErrorSchema.parse(failed.json()).error.code).toBe(code);
    }
    const stillUnauthorized = await app.inject({
      method: "GET",
      url: `/v1/survey-rooms/${room.id}/attempt`,
      headers: guestHeaders,
    });
    expect(stillUnauthorized.statusCode).toBe(401);
    const joined = await app.inject({
      method: "POST",
      url: "/v1/survey-rooms/join",
      headers: guestHeaders,
      payload: { code: room.code, password },
    });
    expect(joined.statusCode, joined.body).toBe(200);
    await repository.setPlan(workspaceId, "free");
    const downgradedRetry = await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/rooms`,
      headers,
      payload: body,
    });
    expect(downgradedRetry.json()).toEqual(shared.json());
    const changedAfterDowngrade = await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/rooms`,
      headers,
      payload: { ...body, joinPassword: "A different password" },
    });
    expect(changedAfterDowngrade.json().error.code).toBe("IDEMPOTENCY_CONFLICT");
    const newAfterDowngrade = await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/rooms`,
      headers,
      payload: { ...body, idempotencyKey: randomUUID() },
    });
    expect(newAfterDowngrade.json().error.code).toBe("ENTITLEMENT_LIMIT");
    const resumed = await app.inject({
      method: "POST",
      url: `/v1/survey-rooms/${room.id}/join`,
      headers: guestHeaders,
      payload: {},
    });
    expect(resumed.json()).toEqual(joined.json());
    const directHeaders = { authorization: `Bearer ${randomBytes(32).toString("hex")}` };
    const directMissing = await app.inject({
      method: "POST",
      url: `/v1/survey-rooms/${room.id}/join`,
      headers: directHeaders,
      payload: {},
    });
    expect(ApiErrorSchema.parse(directMissing.json()).error.code).toBe("PASSWORD_REQUIRED");
    const direct = await app.inject({
      method: "POST",
      url: `/v1/survey-rooms/${room.id}/join`,
      headers: directHeaders,
      payload: { password },
    });
    expect(direct.statusCode, direct.body).toBe(200);
    for (const response of [
      shared,
      retried,
      preflight,
      metadata,
      unauthorized,
      joined,
      resumed,
      direct,
    ]) {
      expect(response.body).not.toContain(password);
      expect(response.body).not.toContain("joinPasswordHash");
      expect(response.body).not.toContain("scrypt$");
    }
  }, 15_000);

  it.each([true, false])(
    "blocks new Survey admissions and preserves existing guests when business writers are enabled=%s",
    async (businessEnabled) => {
      const { app, headers, repository, workspaceId } = await fixture(true, { businessEnabled });
      const created = await app.inject({
        method: "POST",
        url: "/v1/surveys",
        headers,
        payload: { idempotencyKey: randomUUID(), templateId: "training-feedback" },
      });
      expect(created.statusCode, created.body).toBe(201);
      const id = created.json().survey.id;
      const published = await app.inject({
        method: "POST",
        url: `/v1/surveys/${id}/publish`,
        headers,
        payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
      });
      expect(published.statusCode, published.body).toBe(200);
      const shared = await app.inject({
        method: "POST",
        url: `/v1/surveys/${id}/rooms`,
        headers,
        payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
      });
      expect(shared.statusCode, shared.body).toBe(201);
      const room = shared.json().room;
      const admittedHeaders = { authorization: `Bearer ${randomBytes(32).toString("hex")}` };
      const joined = await app.inject({
        method: "POST",
        url: "/v1/survey-rooms/join",
        headers: admittedHeaders,
        payload: { code: room.code },
      });
      expect(joined.statusCode, joined.body).toBe(200);
      const platform = createPlatformRepository(repository);
      await platform.setWorkspaceAdmissionRestriction(workspaceId, true);
      const newGuestHeaders = { authorization: `Bearer ${randomBytes(32).toString("hex")}` };
      const blocked = await app.inject({
        method: "POST",
        url: "/v1/survey-rooms/join",
        headers: newGuestHeaders,
        payload: { code: room.code },
      });
      expect(blocked.statusCode, blocked.body).toBe(403);
      expect(blocked.json().error.code).toBe("ADMISSION_RESTRICTED");
      const resumed = await app.inject({
        method: "POST",
        url: "/v1/survey-rooms/join",
        headers: admittedHeaders,
        payload: { code: room.code },
      });
      expect(resumed.statusCode, resumed.body).toBe(200);
      expect(resumed.json()).toEqual(joined.json());
      const draft = await app.inject({
        method: "POST",
        url: `/v1/survey-rooms/${room.id}/draft`,
        headers: admittedHeaders,
        payload: { idempotencyKey: randomUUID(), expectedRevision: 0, responses: {} },
      });
      expect(draft.statusCode, draft.body).toBe(200);
      expect(draft.json().attempt.revision).toBe(1);
      await platform.setWorkspaceAdmissionRestriction(workspaceId, false);
      const unblocked = await app.inject({
        method: "POST",
        url: "/v1/survey-rooms/join",
        headers: newGuestHeaders,
        payload: { code: room.code },
      });
      expect(unblocked.statusCode, unblocked.body).toBe(200);
    },
  );
  it.each(["blank", "template", "duplicate"] as const)(
    "replays a lost legacy %s creation response after deploying v2 writers",
    async (mode) => {
      const { app, headers } = await fixture();
      const create = SurveyRepository.prototype.create;
      // Model the previous release accepting a request and storing its v1 hash/receipt.
      const legacyWriter = vi
        .spyOn(SurveyRepository.prototype, "create")
        .mockImplementation(function (this: SurveyRepository, workspaceId, id, draft, key) {
          return create.call(this, workspaceId, id, { ...draft, schemaVersion: 1 }, key);
        });
      const idempotencyKey = randomUUID();
      let sourceId: string | undefined;
      try {
        if (mode === "duplicate") {
          const source = await app.inject({
            method: "POST",
            url: "/v1/surveys",
            headers,
            payload: { idempotencyKey: randomUUID(), templateId: "training-feedback" },
          });
          expect(source.statusCode, source.body).toBe(201);
          sourceId = source.json().survey.id;
        }
        const payload = {
          idempotencyKey,
          ...(mode === "blank" ? { title: "Legacy blank Survey" } : {}),
          ...(mode === "template" ? { templateId: "training-feedback" } : {}),
          ...(sourceId ? { sourceId } : {}),
        };
        const original = await app.inject({ method: "POST", url: "/v1/surveys", headers, payload });
        expect(original.statusCode, original.body).toBe(201);
        expect(original.json().survey.schemaVersion).toBe(1);
        legacyWriter.mockRestore();

        const retry = await app.inject({ method: "POST", url: "/v1/surveys", headers, payload });
        expect(retry.statusCode, retry.body).toBe(201);
        expect(retry.json()).toEqual(original.json());
        const conflict = await app.inject({
          method: "POST",
          url: "/v1/surveys",
          headers,
          payload: { idempotencyKey, title: "A different Survey" },
        });
        expect(conflict.statusCode, conflict.body).toBe(409);
        expect(conflict.json().error.code).toBe("IDEMPOTENCY_CONFLICT");
        const listed = await app.inject({ method: "GET", url: "/v1/surveys", headers });
        expect(listed.json().surveys).toHaveLength(mode === "duplicate" ? 2 : 1);
      } finally {
        legacyWriter.mockRestore();
      }
    },
  );
  it.each([
    { edition: "Free", plan: "free" as const, retentionDays: 30 },
    { edition: "Pro", plan: "pro" as const, retentionDays: 365 },
    { edition: "Community", plan: "free" as const, retentionDays: 1, communityRetentionDays: 1 },
  ])(
    "keeps a 30-day $edition run readable after natural closure until post-close retention expires",
    async (options) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const { app, headers, repository } = await fixture(true, options);
      const created = await app.inject({
        method: "POST",
        url: "/v1/surveys",
        headers,
        payload: { idempotencyKey: randomUUID(), templateId: "training-feedback" },
      });
      expect(created.statusCode, created.body).toBe(201);
      const id = created.json().survey.id;
      await app.inject({
        method: "POST",
        url: `/v1/surveys/${id}/publish`,
        headers,
        payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
      });
      const roomBody = { idempotencyKey: randomUUID(), expectedRevision: 0, windowDays: 30 };
      const shared = await app.inject({
        method: "POST",
        url: `/v1/surveys/${id}/rooms`,
        headers,
        payload: roomBody,
      });
      expect(shared.statusCode, shared.body).toBe(201);
      const room = shared.json().room;
      expect(Date.parse(room.closesAt) - Date.now()).toBe(30 * 86400000);
      expect(Date.parse(room.expiresAt) - Date.parse(room.closesAt)).toBe(
        options.retentionDays * 86400000,
      );
      expect(
        (
          await app.inject({
            method: "POST",
            url: `/v1/surveys/${id}/rooms`,
            headers,
            payload: roomBody,
          })
        ).json().room,
      ).toEqual(room);
      for (let i = 0; i < 5; i++) {
        const guestHeaders = { authorization: `Bearer ${randomBytes(32).toString("hex")}` };
        const joined = await app.inject({
          method: "POST",
          url: "/v1/survey-rooms/join",
          headers: guestHeaders,
          payload: { code: room.code },
        });
        const responses = Object.fromEntries(
          joined
            .json()
            .attempt.content.items.map(
              ({
                question,
              }: {
                question: { id: string; type: string; choices?: { id: string }[] };
              }) => [
                question.id,
                question.type === "poll"
                  ? { kind: "poll", choiceIds: [question.choices![0]!.id] }
                  : { kind: "rating", value: 4 },
              ],
            ),
        );
        expect(
          (
            await app.inject({
              method: "POST",
              url: `/v1/survey-rooms/${room.id}/submit`,
              headers: guestHeaders,
              payload: { idempotencyKey: randomUUID(), expectedRevision: 0, responses },
            })
          ).statusCode,
        ).toBe(200);
      }
      const collecting = (
        await app.inject({ method: "GET", url: `/v1/survey-rooms/${room.id}/results`, headers })
      ).json().results;
      expect(collecting).toMatchObject({
        suppressed: true,
        resultsStatus: "collecting",
        submittedCount: 5,
      });
      vi.setSystemTime(new Date(room.closesAt));
      // A 30-day creator session also expires here, so sign back in as an actual returning owner.
      const returningOwner = await signIn(app);
      await repository.purgeExpired(new Date());
      const results = await app.inject({
        method: "GET",
        url: `/v1/survey-rooms/${room.id}/results`,
        headers: returningOwner,
      });
      expect(results.statusCode, results.body).toBe(200);
      expect(results.json().results).toMatchObject({
        suppressed: false,
        resultsStatus: "available",
        submittedCount: 5,
      });
      expect(results.json().results.questions[0].distribution[0].count).toBe(5);
      vi.setSystemTime(new Date(Date.parse(room.expiresAt) - 1));
      const retainedOwner = await signIn(app);
      await repository.purgeExpired(new Date());
      expect(
        (
          await app.inject({
            method: "GET",
            url: `/v1/survey-rooms/${room.id}/results`,
            headers: retainedOwner,
          })
        ).statusCode,
      ).toBe(200);
      vi.setSystemTime(new Date(room.expiresAt));
      expect(
        (
          await app.inject({
            method: "GET",
            url: `/v1/survey-rooms/${room.id}/results`,
            headers: retainedOwner,
          })
        ).statusCode,
      ).toBe(404);
      await repository.purgeExpired(new Date());
      expect(
        (
          await app.inject({
            method: "GET",
            url: `/v1/survey-rooms/${room.id}`,
            headers: retainedOwner,
          })
        ).statusCode,
      ).toBe(404);
    },
  );
  it("releases distributions only after closure and keeps accepted submission retries stable", async () => {
    const { app, headers } = await fixture();
    const created = await app.inject({
      method: "POST",
      url: "/v1/surveys",
      headers,
      payload: { idempotencyKey: randomUUID(), templateId: "training-feedback" },
    });
    const id = created.json().survey.id;
    await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/publish`,
      headers,
      payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
    });
    const shared = await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/rooms`,
      headers,
      payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
    });
    expect(shared.statusCode, shared.body).toBe(201);
    const room = shared.json().room;
    let lastSubmission: { headers: { authorization: string }; body: object; receipt: unknown };
    for (let i = 0; i < 6; i++) {
      const guestHeaders = { authorization: `Bearer ${randomBytes(32).toString("hex")}` };
      const joined = await app.inject({
        method: "POST",
        url: "/v1/survey-rooms/join",
        headers: guestHeaders,
        payload: { code: room.code },
      });
      expect(joined.statusCode, joined.body).toBe(200);
      const responses = Object.fromEntries(
        joined
          .json()
          .attempt.content.items.map(
            ({
              question,
            }: {
              question: { id: string; type: string; choices?: { id: string }[] };
            }) => [
              question.id,
              question.type === "poll"
                ? { kind: "poll", choiceIds: [question.choices![i === 5 ? 1 : 0]!.id] }
                : { kind: "rating", value: i === 5 ? 2 : 4 },
            ],
          ),
      );
      const body = { idempotencyKey: randomUUID(), expectedRevision: 0, responses };
      const submitted = await app.inject({
        method: "POST",
        url: `/v1/survey-rooms/${room.id}/submit`,
        headers: guestHeaders,
        payload: body,
      });
      expect(submitted.statusCode, submitted.body).toBe(200);
      lastSubmission = { headers: guestHeaders, body, receipt: submitted.json() };
      const results = (
        await app.inject({ method: "GET", url: `/v1/survey-rooms/${room.id}/results`, headers })
      ).json().results;
      expect(results).toMatchObject({
        suppressed: true,
        resultsStatus: "collecting",
        submittedCount: i + 1,
      });
      expect(
        results.questions.every(
          (q: { answeredCount: number | null; distribution: unknown[] }) =>
            q.answeredCount === null && q.distribution.length === 0,
        ),
      ).toBe(true);
    }
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/v1/survey-rooms/${room.id}/close`,
          headers,
          payload: { idempotencyKey: randomUUID() },
        })
      ).statusCode,
    ).toBe(204);
    const final = (
      await app.inject({ method: "GET", url: `/v1/survey-rooms/${room.id}/results`, headers })
    ).json();
    expect(final.results).toMatchObject({
      suppressed: false,
      resultsStatus: "available",
      submittedCount: 6,
    });
    expect(final.results.questions[0].distribution.map((r: { count: number }) => r.count)).toEqual([
      5, 1, 0, 0,
    ]);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/v1/survey-rooms/${room.id}/submit`,
          headers: lastSubmission!.headers,
          payload: lastSubmission!.body,
        })
      ).json(),
    ).toEqual(lastSubmission!.receipt);
    expect(
      (
        await app.inject({ method: "GET", url: `/v1/survey-rooms/${room.id}/results`, headers })
      ).json(),
    ).toEqual(final);
  });
  it("keeps attempts, results and deletion independent for two runs of one published Survey", async () => {
    const { app, headers, repository } = await fixture();
    const created = await app.inject({
      method: "POST",
      url: "/v1/surveys",
      headers,
      payload: { idempotencyKey: randomUUID(), templateId: "training-feedback" },
    });
    expect(created.statusCode, created.body).toBe(201);
    const { id, revision } = created.json().survey;
    const published = await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/publish`,
      headers,
      payload: { idempotencyKey: randomUUID(), expectedRevision: revision },
    });
    expect(published.statusCode, published.body).toBe(200);
    const { draft, versionId } = published.json().survey;
    expect(versionId).toEqual(expect.any(String));
    const content = SurveyContentSchema.parse(draft);
    async function openRun() {
      const opened = await app.inject({
        method: "POST",
        url: `/v1/surveys/${id}/rooms`,
        headers,
        payload: { idempotencyKey: randomUUID(), expectedRevision: revision },
      });
      expect(opened.statusCode, opened.body).toBe(201);
      return opened.json<{ room: { id: string; code: string } }>().room;
    }
    const first = await openRun();
    const second = await openRun();
    expect(second.id).not.toBe(first.id);
    expect(second.code).not.toBe(first.code);
    const surveys = createSurveyRepository(repository);
    for (const { id } of [first, second]) {
      expect(await surveys.getRoom(id)).toMatchObject({ versionId, content });
    }

    const guest = () => ({ authorization: `Bearer ${randomBytes(32).toString("hex")}` });
    type GuestHeaders = ReturnType<typeof guest>;
    async function join(roomId: string, guestHeaders: GuestHeaders) {
      const joined = await app.inject({
        method: "POST",
        url: `/v1/survey-rooms/${roomId}/join`,
        headers: guestHeaders,
      });
      expect(joined.statusCode, joined.body).toBe(200);
      return joined.json().attempt;
    }
    const attempt = (roomId: string, guestHeaders: GuestHeaders) =>
      app.inject({
        method: "GET",
        url: `/v1/survey-rooms/${roomId}/attempt`,
        headers: guestHeaders,
      });
    const respond = (
      roomId: string,
      guestHeaders: GuestHeaders,
      action: "draft" | "submit",
      responses: SurveyResponses,
      expectedRevision = 0,
      idempotencyKey = randomUUID(),
    ) =>
      app.inject({
        method: "POST",
        url: `/v1/survey-rooms/${roomId}/${action}`,
        headers: guestHeaders,
        payload: { idempotencyKey, expectedRevision, responses },
      });
    function answers(choice: number): SurveyResponses {
      return Object.fromEntries(
        content.items.map(({ question }) => [
          question.id,
          question.type === "poll"
            ? { kind: "poll", choiceIds: [question.choices[choice]!.id] }
            : { kind: "rating", value: 4 },
        ]),
      );
    }
    async function results(roomId: string) {
      const report = await app.inject({
        method: "GET",
        url: `/v1/survey-rooms/${roomId}/results`,
        headers,
      });
      expect(report.statusCode, report.body).toBe(200);
      return report.json().results;
    }
    const hiddenQuestions = content.items.map(() =>
      expect.objectContaining({ suppressed: true, answeredCount: null, distribution: [] }),
    );

    const sharedGuest = guest();
    const firstAnswers = answers(0);
    await join(first.id, sharedGuest);
    const saved = await respond(first.id, sharedGuest, "draft", firstAnswers);
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await attempt(first.id, sharedGuest)).json().attempt).toMatchObject({
      roomId: first.id,
      revision: 1,
      finalized: false,
      responses: firstAnswers,
    });
    expect((await results(first.id)).submittedCount).toBe(0);
    const crossRunRead = await attempt(second.id, sharedGuest);
    const crossRunSubmit = await respond(second.id, sharedGuest, "submit", firstAnswers);
    for (const denied of [crossRunRead, crossRunSubmit]) {
      expect(denied.statusCode, denied.body).toBe(401);
      expect(denied.json().error.code).toBe("UNAUTHORIZED");
    }
    const submitKey = randomUUID();
    const firstSubmission = await respond(
      first.id,
      sharedGuest,
      "submit",
      firstAnswers,
      1,
      submitKey,
    );
    expect(firstSubmission.statusCode, firstSubmission.body).toBe(200);
    const firstFinal = firstSubmission.json().attempt;
    expect(firstFinal).toMatchObject({
      roomId: first.id,
      revision: 2,
      finalized: true,
      responses: firstAnswers,
      receipt: expect.any(String),
    });
    const duplicate = await respond(first.id, sharedGuest, "submit", firstAnswers, 2);
    expect(duplicate.statusCode, duplicate.body).toBe(422);

    // Explicit admission with the same client-chosen bearer creates a separate attempt.
    expect(await join(second.id, sharedGuest)).toMatchObject({
      roomId: second.id,
      revision: 0,
      finalized: false,
      responses: {},
      receipt: null,
    });
    const secondAnswers = answers(1);
    expect(secondAnswers).not.toEqual(firstAnswers);
    const submitSecond = () =>
      respond(second.id, sharedGuest, "submit", secondAnswers, 0, submitKey);
    const secondSubmission = await submitSecond();
    expect(secondSubmission.statusCode, secondSubmission.body).toBe(200);
    const secondFinal = secondSubmission.json().attempt;
    expect(secondFinal).toMatchObject({
      roomId: second.id,
      revision: 1,
      finalized: true,
      responses: secondAnswers,
      receipt: expect.any(String),
    });
    expect(secondFinal.receipt).not.toBe(firstFinal.receipt);

    for (const guestHeaders of [guest(), guest(), guest(), guest()]) {
      await join(first.id, guestHeaders);
      const submitted = await respond(first.id, guestHeaders, "submit", firstAnswers);
      expect(submitted.statusCode, submitted.body).toBe(200);
    }

    for (const [roomId, submittedCount] of [
      [first.id, 5],
      [second.id, 1],
    ] as const) {
      expect(await results(roomId)).toMatchObject({
        resultsStatus: "collecting",
        suppressed: true,
        submittedCount,
        questions: hiddenQuestions,
      });
      const closed = await app.inject({
        method: "POST",
        url: `/v1/survey-rooms/${roomId}/close`,
        headers,
        payload: { idempotencyKey: randomUUID() },
      });
      expect(closed.statusCode, closed.body).toBe(204);
    }
    const firstReport = await results(first.id);
    expect(firstReport).toMatchObject({
      resultsStatus: "available",
      suppressed: false,
      submittedCount: 5,
    });
    expect(
      firstReport.questions[0].distribution.map(({ count }: { count: number }) => count),
    ).toEqual([5, 0, 0, 0]);
    const secondReport = await results(second.id);
    expect(secondReport).toMatchObject({
      resultsStatus: "insufficient_sample",
      suppressed: true,
      submittedCount: 1,
      questions: hiddenQuestions,
    });
    for (const final of [firstFinal, secondFinal]) {
      const resumed = await attempt(final.roomId, sharedGuest);
      expect(resumed.statusCode, resumed.body).toBe(200);
      expect(resumed.json().attempt).toEqual({ ...final, closed: true });
    }
    const deleted = await app.inject({
      method: "DELETE",
      url: `/v1/survey-rooms/${first.id}`,
      headers,
    });
    expect(deleted.statusCode, deleted.body).toBe(204);
    expect((await attempt(first.id, sharedGuest)).statusCode).toBe(404);
    expect(await results(second.id)).toEqual(secondReport);
    expect((await attempt(second.id, sharedGuest)).json().attempt).toEqual({
      ...secondFinal,
      closed: true,
    });
    const retry = await submitSecond();
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json()).toEqual(secondSubmission.json());
  });
  it("allows editors to close runs but reserves permanent deletion for the workspace owner", async () => {
    const { app, headers } = await fixture();
    const created = await app.inject({
      method: "POST",
      url: "/v1/surveys",
      headers,
      payload: { idempotencyKey: randomUUID(), templateId: "training-feedback" },
    });
    const id = created.json().survey.id;
    await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/publish`,
      headers,
      payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
    });
    const shared = await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/rooms`,
      headers,
      payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
    });
    const room = shared.json().room;
    const guestHeaders = { authorization: `Bearer ${randomBytes(32).toString("hex")}` };
    await app.inject({
      method: "POST",
      url: "/v1/survey-rooms/join",
      headers: guestHeaders,
      payload: { code: room.code },
    });
    for (const role of ["editor", "viewer"] as const) {
      const invitation = await app.inject({
        method: "POST",
        url: "/v1/workspace/invitations",
        headers,
        payload: { email: `survey-${role}@example.com`, role },
      });
      expect(invitation.statusCode, invitation.body).toBe(201);
      const token = new URL(invitation.json().debugUrl).searchParams.get("token");
      const accepted = await app.inject({
        method: "POST",
        url: "/v1/invitations/accept",
        payload: { token, acceptPolicies: true },
      });
      expect(accepted.headers["set-cookie"]).toBeUndefined();
      const acceptedSignIn = await requestPinAndSignIn(app, `survey-${role}@example.com`);
      expect(accepted.statusCode, accepted.body).toBe(200);
      const memberHeaders = { cookie: String(acceptedSignIn.headers["set-cookie"]).split(";")[0]! };
      const preview = await app.inject({
        method: "GET",
        url: "/v1/surveys/templates/event-feedback?locale=ko-KR",
        headers: memberHeaders,
      });
      expect(preview.statusCode, preview.body).toBe(200);
      expect(preview.json().draft.items).toHaveLength(8);
      if (role === "viewer") {
        expect(
          (
            await app.inject({
              method: "POST",
              url: "/v1/surveys",
              headers: memberHeaders,
              payload: { idempotencyKey: randomUUID(), templateId: "event-feedback" },
            })
          ).statusCode,
        ).toBe(403);
      }
      const denied = await app.inject({
        method: "DELETE",
        url: `/v1/survey-rooms/${room.id}`,
        headers: memberHeaders,
      });
      expect(denied.statusCode, denied.body).toBe(403);
      expect(denied.json().error).toMatchObject({
        code: "UNAUTHORIZED",
        message: expect.stringContaining("owner"),
      });
      expect(
        (await app.inject({ method: "GET", url: `/v1/survey-rooms/${room.id}`, headers }))
          .statusCode,
      ).toBe(200);
      expect(
        (
          await app.inject({
            method: "GET",
            url: `/v1/survey-rooms/${room.id}/attempt`,
            headers: guestHeaders,
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await app.inject({
            method: "POST",
            url: `/v1/survey-rooms/${room.id}/close`,
            headers: memberHeaders,
            payload: { idempotencyKey: randomUUID() },
          })
        ).statusCode,
      ).toBe(role === "editor" ? 204 : 403);
    }
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/v1/survey-rooms/${room.id}`,
          headers: guestHeaders,
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (await app.inject({ method: "DELETE", url: `/v1/survey-rooms/${room.id}`, headers }))
        .statusCode,
    ).toBe(204);
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/v1/survey-rooms/${room.id}/attempt`,
          headers: guestHeaders,
        })
      ).statusCode,
    ).toBe(404);
  });
  it("creates a true self-paced Survey, joins without identity, resumes and finalizes anonymously", async () => {
    const { app, headers, repository } = await fixture();
    const createBody = { idempotencyKey: randomUUID(), templateId: "training-feedback" };
    const created = await app.inject({
      method: "POST",
      url: "/v1/surveys",
      headers,
      payload: createBody,
    });
    expect(created.statusCode, created.body).toBe(201);
    const survey = created.json().survey;
    const retry = await app.inject({
      method: "POST",
      url: "/v1/surveys",
      headers,
      payload: createBody,
    });
    expect(retry.json()).toEqual(created.json());
    const publish = await app.inject({
      method: "POST",
      url: `/v1/surveys/${survey.id}/publish`,
      headers,
      payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
    });
    expect(publish.statusCode, publish.body).toBe(200);
    const shared = await app.inject({
      method: "POST",
      url: `/v1/surveys/${survey.id}/rooms`,
      headers,
      payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
    });
    expect(shared.statusCode, shared.body).toBe(201);
    const room = shared.json().room;
    const preflight = await app.inject({
      method: "GET",
      url: `/v1/live-rooms/join/preflight?code=${room.code}`,
    });
    expect(preflight.json()).toMatchObject({
      artifactType: "feedback_room",
      nicknamePolicy: "friendly_only",
      destination: `/survey/${room.id}`,
    });
    const bearer = randomBytes(32).toString("hex");
    const guestHeaders = { authorization: `Bearer ${bearer}` };
    const join = await app.inject({
      method: "POST",
      url: "/v1/survey-rooms/join",
      headers: guestHeaders,
      payload: { code: room.code },
    });
    expect(join.statusCode, join.body).toBe(200);
    const attempt = join.json().attempt;
    expect(JSON.stringify(attempt)).not.toMatch(
      /"(?:guestId|tokenHash|workspaceId|alias|score|correctness)":/,
    );
    expect(
      (await app.inject({ method: "GET", url: `/v1/survey-rooms/${room.id}/attempt`, headers }))
        .statusCode,
    ).toBe(401);
    const incomplete = await app.inject({
      method: "POST",
      url: `/v1/survey-rooms/${room.id}/submit`,
      headers: guestHeaders,
      payload: { idempotencyKey: randomUUID(), expectedRevision: 0, responses: {} },
    });
    expect(incomplete.statusCode).toBe(422);
    expect(incomplete.json().error.message).toContain("Question 1");
    const responses: Record<string, unknown> = {};
    for (const { question } of attempt.content.items)
      responses[question.id] =
        question.type === "poll"
          ? { kind: "poll", choiceIds: [question.choices[0].id] }
          : { kind: "rating", value: 4 };
    const save = await app.inject({
      method: "POST",
      url: `/v1/survey-rooms/${room.id}/draft`,
      headers: guestHeaders,
      payload: { idempotencyKey: randomUUID(), expectedRevision: 0, responses },
    });
    expect(save.statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/v1/survey-rooms/${room.id}/attempt`,
          headers: guestHeaders,
        })
      ).json().attempt.responses,
    ).toEqual(responses);
    const finalBody = { idempotencyKey: randomUUID(), expectedRevision: 1, responses };
    const final = await app.inject({
      method: "POST",
      url: `/v1/survey-rooms/${room.id}/submit`,
      headers: guestHeaders,
      payload: finalBody,
    });
    expect(final.statusCode).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/v1/survey-rooms/${room.id}/submit`,
          headers: guestHeaders,
          payload: finalBody,
        })
      ).json(),
    ).toEqual(final.json());
    const report = await app.inject({
      method: "GET",
      url: `/v1/survey-rooms/${room.id}/results`,
      headers,
    });
    expect(report.json().results).toMatchObject({ suppressed: true, submittedCount: 1 });
    expect(JSON.stringify(report.json())).not.toMatch(/responses|guestId|receipt|alias/);
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/v1/survey-rooms/${room.id}/results`,
          headers: guestHeaders,
        })
      ).statusCode,
    ).toBe(401);
    expect((await repository.getLiveRoomCode(room.code, new Date()))?.artifactType).toBe(
      "feedback_room",
    );
  });
  it("gates new creation and publication while retaining accepted read/edit/submit routes", async () => {
    const { app, headers, config } = await fixture();
    const create = await app.inject({
      method: "POST",
      url: "/v1/surveys",
      headers,
      payload: { idempotencyKey: randomUUID(), templateId: "icebreaker-poll" },
    });
    const id = create.json().survey.id;
    await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/publish`,
      headers,
      payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
    });
    const shared = await app.inject({
      method: "POST",
      url: `/v1/surveys/${id}/rooms`,
      headers,
      payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
    });
    expect(shared.statusCode, shared.body).toBe(201);
    const room = shared.json().room;
    const guestHeaders = { authorization: `Bearer ${randomBytes(32).toString("hex")}` };
    const joined = await app.inject({
      method: "POST",
      url: "/v1/survey-rooms/join",
      headers: guestHeaders,
      payload: { code: room.code },
    });
    expect(joined.statusCode, joined.body).toBe(200);
    config.FEATURE_SURVEYS = false;
    expect(
      (await app.inject({ method: "GET", url: "/v1/surveys/templates/event-feedback", headers }))
        .statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/surveys",
          headers,
          payload: { idempotencyKey: randomUUID() },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ method: "GET", url: `/v1/surveys/${id}`, headers })).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ method: "GET", url: "/v1/auth/me", headers })).json().productFeatures
        .surveys,
    ).toBe(false);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/v1/surveys/${id}/publish`,
          headers,
          payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/v1/survey-rooms/${room.id}/attempt`,
          headers: guestHeaders,
        })
      ).statusCode,
    ).toBe(200);
    const responses = Object.fromEntries(
      joined
        .json()
        .attempt.content.items.map(
          ({
            question,
          }: {
            question: { id: string; type: string; choices?: { id: string }[]; min?: number };
          }) => [
            question.id,
            question.type === "poll"
              ? { kind: "poll", choiceIds: [question.choices![0]!.id] }
              : { kind: "rating", value: question.min },
          ],
        ),
    );
    const submitted = await app.inject({
      method: "POST",
      url: `/v1/survey-rooms/${room.id}/submit`,
      headers: guestHeaders,
      payload: { idempotencyKey: randomUUID(), expectedRevision: 0, responses },
    });
    expect(submitted.statusCode, submitted.body).toBe(200);
    expect(submitted.json().attempt.finalized).toBe(true);
    const saved = await app.inject({
      method: "PUT",
      url: `/v1/surveys/${id}`,
      headers,
      payload: {
        idempotencyKey: randomUUID(),
        expectedRevision: 0,
        draft: { ...create.json().survey.draft, title: "Editable during a creation pause" },
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
  });
  it("rejects graded templates and invalid pagination", async () => {
    const { app, headers } = await fixture();
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/v1/surveys",
          headers,
          payload: { idempotencyKey: randomUUID(), templateId: "misconception-check" },
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (await app.inject({ method: "GET", url: "/v1/surveys?limit=51", headers })).statusCode,
    ).toBe(400);
  });
});
