import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { MemoryRepository, type PresentationRecord } from "@openround/db";
import {
  PRESENTATION_AI_JOB_CANCELLATION_MEDIA_TYPE,
  PresentationTextLanguageSchema,
  PresentationDraftSchema,
  PresentationQuestionSuggestionsJobSchema,
  presentationQuestionSuggestionsSourceDigest,
  presentationQuestionSuggestionSource,
  type PresentationQuestionSuggestionsJob,
  type PresentationSceneNode,
} from "@openround/contracts";
import { buildApp } from "../src/app.js";
import { MemorySessionCache } from "../src/cache.js";
import { ConfigSchema } from "../src/config.js";
import { verifyEmailAndSignIn } from "./support/email-auth.js";
import {
  cancelPresentationAiJob,
  expectPresentationAiJobResponses,
  testPresentationAiModelVersion,
} from "./support/presentation-ai-job-responses.js";
import { nativeSceneBlock } from "./support/presentation-native-scene.js";
import type { PresentationQuestionSuggestionsProvider } from "../src/presentation-question-suggestions-provider.js";

const workspaceId = "10000000-0000-4000-8000-00000000e012";
const localeMediaType = "application/vnd.pollingpops.question-locales+json";
const originalText = "  Agree on a shared purpose before starting the project.  ";
const generated = {
  suggestions: [
    {
      kind: "discussion",
      prompt: "How could agreeing on a shared purpose affect your project?",
      citations: [{ locator: "body 1 paragraph 1", excerpt: "Agree on a shared purpose" }],
    },
    {
      kind: "reflection",
      prompt: "When have you agreed on a shared purpose before starting a project?",
      citations: [{ locator: "body 1 paragraph 1", excerpt: "before starting the project." }],
    },
  ],
};
const nodeId = "Selected:Title-Upper";
let app: FastifyInstance | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  await app?.close();
  app = undefined;
});

async function fixture(
  generate: PresentationQuestionSuggestionsProvider["generate"] | null = vi
    .fn()
    .mockResolvedValue(generated),
  modelName = "bounded-test",
) {
  const repository = new MemoryRepository({ initialWorkspaceId: workspaceId });
  const built = await buildApp(
    ConfigSchema.parse({
      NODE_ENV: "test",
      ALLOW_IN_MEMORY: "true",
      COMMUNITY_MODE: "false",
      FEATURE_UX_BETA: "true",
      UX_BETA_WORKSPACE_ALLOWLIST: workspaceId,
      FEATURE_PRESENTATIONS: "true",
      AUTH_DEBUG_MAGIC_LINKS: "true",
      LOG_LEVEL: "silent",
    }),
    {
      repository,
      cache: new MemorySessionCache(),
      mailer: {
        async sendAccountVerification() {},
        async sendSignInPin() {},
        async sendWorkspaceInvitation() {},
      },
      presentationAssistanceProvider: {
        providerName: "approved-test",
        modelName: "bounded-test",
        async generate() {
          return {};
        },
      },
      presentationQuestionSuggestionsProvider: generate
        ? {
            providerName: "approved-test",
            modelName,
            modelVersion: testPresentationAiModelVersion,
            generate,
          }
        : null,
    },
  );
  app = built.app;
  const email = `question-suggestions-${randomUUID()}@example.com`;
  const requested = await app.inject({
    method: "POST",
    url: "/v1/auth/magic-link",
    payload: { email, segment: "education", acceptPolicies: true },
  });
  const token = new URL(requested.json<{ debugUrl: string }>().debugUrl).searchParams.get("token")!;
  const signedIn = await verifyEmailAndSignIn(app, `/v1/auth/verify?token=${token}`, email);
  const cookies = signedIn.headers["set-cookie"]!;
  const cookie = (Array.isArray(cookies) ? cookies[0]! : cookies).split(";")[0]!;
  const created = await app.inject({
    method: "POST",
    url: "/v1/presentations",
    headers: { cookie },
    payload: { title: "Existing project" },
  });
  expect(created.statusCode).toBe(201);
  const initial = created.json<{ presentation: PresentationRecord }>().presentation;
  const block = nativeSceneBlock([], "Shared purpose");
  (block.scene.nodes as PresentationSceneNode[]).push({
    id: "Source:Body",
    type: "text",
    role: "body",
    text: originalText,
    frame: { x: 7, y: 31, width: 86, height: 59 },
  });
  block.scene.nodes = block.scene.nodes.map((node) =>
    node.type === "text" && node.role === "title"
      ? { ...node, id: nodeId }
      : node.type === "connector"
        ? { ...node, from: { ...node.from, nodeId } }
        : node,
  );
  block.scene.readingOrder = block.scene.nodes.map((node) => node.id);
  const presentation = (await built.presentations.updatePresentationDraft({
    workspaceId,
    presentationId: initial.id,
    draft: PresentationDraftSchema.parse({ ...initial.draft, schemaVersion: 13, blocks: [block] }),
    expectedRevision: 0,
    mutationId: randomUUID(),
    editorId: initial.lastEditedBy!,
    draftHash: "initial-native-slide",
  }))!;
  const request = {
    schemaVersion: 1 as const,
    requestId: randomUUID(),
    presentationId: presentation.id,
    blockId: block.id,
    outputLanguage: "en" as const,
    expectedRevision: 1,
    sourceDigest: presentationQuestionSuggestionsSourceDigest(
      (() => {
        const value = presentationQuestionSuggestionSource(block);
        if (!value.supported) throw new Error("fixture source");
        return value.source;
      })(),
    ),
  };
  const post = (payload: unknown = request, headers: Record<string, string> = {}) =>
    app!.inject({
      method: "POST",
      url: "/v1/presentation-question-suggestions/jobs",
      headers: { cookie, ...headers },
      payload: payload as object,
    });
  const get = (accept?: string) =>
    app!.inject({
      method: "GET",
      url: `/v1/presentation-question-suggestions/jobs/${request.requestId}?presentationId=${presentation.id}`,
      headers: { cookie, ...(accept ? { accept } : {}) },
    });
  const list = (accept?: string) =>
    app!.inject({
      method: "GET",
      url: `/v1/presentation-question-suggestions/jobs?presentationId=${presentation.id}`,
      headers: { cookie, ...(accept ? { accept } : {}) },
    });
  const status = (accept?: string) =>
    app!.inject({
      method: "GET",
      url: `/v1/presentation-question-suggestions/status?presentationId=${presentation.id}`,
      headers: { cookie, ...(accept ? { accept } : {}) },
    });
  const apply = (job: PresentationQuestionSuggestionsJob, overrides: object = {}) =>
    app!.inject({
      method: "POST",
      url: `/v1/presentations/${presentation.id}/question-suggestions/insert`,
      headers: { cookie },
      payload: {
        schemaVersion: 1,
        jobId: job.id,
        proposalHash: job.proposalHash,
        blockId: block.id,
        suggestionId: job.proposal!.suggestions[0]!.id,
        sourceDigest: request.sourceDigest,
        reviewed: true,
        expectedRevision: 1,
        mutationId: randomUUID(),
        ...overrides,
      },
    });
  const edit = async (change: (draft: PresentationRecord["draft"]) => void) => {
    const current = (await built.presentations.getPresentation(workspaceId, presentation.id))!;
    const draft = structuredClone(current.draft);
    change(draft);
    return built.presentations.updatePresentationDraft({
      workspaceId,
      presentationId: current.id,
      draft: PresentationDraftSchema.parse(draft),
      expectedRevision: current.draftRevision,
      mutationId: randomUUID(),
      editorId: current.lastEditedBy!,
      draftHash: randomUUID(),
    });
  };
  return {
    ...built,
    repository,
    presentation,
    cookie,
    block,
    request,
    post,
    get,
    list,
    status,
    apply,
    edit,
  };
}
async function ready(f: Awaited<ReturnType<typeof fixture>>) {
  const created = await f.post();
  expect(created.statusCode, created.body).toBe(202);
  expect(await f.presentationQuestionSuggestionsWorker.runOnce()).toBe("completed");
  return PresentationQuestionSuggestionsJobSchema.parse(
    (await f.get()).json<{ job: PresentationQuestionSuggestionsJob }>().job,
  );
}

describe("Reviewed native question suggestions API", () => {
  it("negotiates localized jobs without exposing them to older clients or canceling on an unnegotiated request", async () => {
    const generate = vi.fn().mockResolvedValue(generated),
      f = await fixture(generate);
    const localized = { ...f.request, outputLanguage: "fr" };
    const headers = { accept: localeMediaType };
    expect((await f.status()).json().status).not.toHaveProperty("outputLanguages");
    expect((await f.status(localeMediaType)).json().status.outputLanguages).toEqual(
      PresentationTextLanguageSchema.options,
    );
    for (const accept of [
      "application/json",
      PRESENTATION_AI_JOB_CANCELLATION_MEDIA_TYPE,
      `${localeMediaType};q=0, */*`,
    ]) {
      const unavailable = await f.post(localized, { accept });
      expect(unavailable.statusCode, unavailable.body).toBe(406);
      expect(unavailable.json().error.code).toBe("NOT_ACCEPTABLE");
    }
    const invalid = await f.post({ ...localized, outputLanguage: "zh-hant" }, headers);
    expect(invalid.statusCode, invalid.body).toBe(400);
    expect((await f.status()).json().status.used).toBe(0);
    expect(generate).not.toHaveBeenCalled();

    const admitted = await f.post(localized, headers);
    expect(admitted.statusCode, admitted.body).toBe(202);
    const job = PresentationQuestionSuggestionsJobSchema.parse(admitted.json().job);
    expect(job).toMatchObject({
      outputLanguage: "fr",
      requestContract: { promptVersion: 2, inputLocale: null, outputLocale: "fr" },
    });
    const retried = await f.post(localized, headers);
    expect(retried.statusCode, retried.body).toBe(200);
    expect(retried.json().job).toEqual(job);
    expect((await f.post({ ...localized, outputLanguage: "es" }, headers)).statusCode).toBe(409);
    expect((await f.post(f.request)).statusCode).toBe(409);
    const english = await f.post({ ...f.request, requestId: randomUUID() });
    expect(english.statusCode, english.body).toBe(202);
    expect((await f.list()).json().jobs).toEqual([english.json().job]);
    expect((await f.list(localeMediaType)).json().jobs).toEqual(
      expect.arrayContaining([job, expect.objectContaining({ outputLanguage: "en" })]),
    );
    expect((await f.get()).statusCode).toBe(406);
    const cancel = (accept: string) =>
      cancelPresentationAiJob(
        f.app,
        "/v1/presentation-question-suggestions/jobs",
        f.cookie,
        f.request,
        accept,
      );
    const unavailableCancel = await cancel(PRESENTATION_AI_JOB_CANCELLATION_MEDIA_TYPE);
    expect(unavailableCancel.statusCode, unavailableCancel.body).toBe(406);
    expect((await f.get(localeMediaType)).json().job.status).toBe("pending");
    const canceled = await cancel(localeMediaType);
    expect(canceled.statusCode, canceled.body).toBe(200);
    expect(canceled.json().job).toMatchObject({
      outputLanguage: "fr",
      requestContract: job.requestContract,
      canceledAt: expect.any(String),
      proposal: null,
    });
    expect((await f.list()).json().jobs).toEqual([english.json().job]);
  });

  it("uses the admitted language and exact source even when the editor uses another language", async () => {
    const localizedOutput = structuredClone(generated);
    localizedOutput.suggestions[0]!.prompt =
      "共通の目的を決めると、プロジェクトにどう影響しますか？";
    localizedOutput.suggestions[1]!.prompt =
      "プロジェクトを始める前に共通の目的を決めたことはありますか？";
    const generate = vi.fn().mockResolvedValue(localizedOutput),
      f = await fixture(generate);
    const admitted = await f.post(
      { ...f.request, outputLanguage: "ja" },
      { accept: localeMediaType, "accept-language": "es" },
    );
    expect(admitted.statusCode, admitted.body).toBe(202);
    expect(await f.presentationQuestionSuggestionsWorker.runOnce()).toBe("completed");
    expect(generate).toHaveBeenCalledExactlyOnceWith({
      title: "Shared purpose",
      sections: [{ locator: "body 1 paragraph 1", text: originalText }],
      outputLanguage: "ja",
    });
    const job = PresentationQuestionSuggestionsJobSchema.parse(
      (await f.get(localeMediaType)).json().job,
    );
    expect(job.proposal).toMatchObject({
      sourceDigest: f.request.sourceDigest,
      outputLanguage: "ja",
      suggestions: localizedOutput.suggestions,
      modelVersion: testPresentationAiModelVersion,
    });
    const accepted = await f.apply(job);
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(accepted.json().presentation.draft.blocks).toMatchObject([
      f.presentation.draft.blocks[0],
      {
        kind: "question",
        question: { prompt: localizedOutput.suggestions[0]!.prompt },
        citations: localizedOutput.suggestions[0]!.citations,
      },
    ]);
  });

  it("preserves an accepted insertion receipt after canceling the retained question proposal", async () => {
    const f = await fixture(),
      job = await ready(f);
    const mutationId = randomUUID();
    const inserted = await f.apply(job, { mutationId });
    expect(inserted.statusCode, inserted.body).toBe(200);
    const response = await cancelPresentationAiJob(
      f.app,
      "/v1/presentation-question-suggestions/jobs",
      f.cookie,
      f.request,
    );
    expect(response.statusCode, response.body).toBe(200);
    expect(PresentationQuestionSuggestionsJobSchema.parse(response.json().job)).toMatchObject({
      status: "failed",
      canceledAt: expect.any(String),
      proposal: null,
    });
    const replayed = await f.apply(job, { mutationId });
    expect(replayed.statusCode, replayed.body).toBe(200);
    expect(replayed.json()).toEqual(inserted.json());
    const rejected = await f.apply(job, { expectedRevision: 2 });
    expect(rejected.statusCode).toBe(409);
    expect(rejected.json().error.code).toBe("AUTHORING_JOB_CANCELED");
  });

  it("preserves v1 job responses and exposes versioned metadata by opt-in", async () => {
    const f = await fixture();
    const job = await expectPresentationAiJobResponses({
      app: f.app,
      path: "/v1/presentation-question-suggestions/jobs",
      cookie: f.cookie,
      payload: f.request,
      operation: "presentation_questions",
      runWorker: () => f.presentationQuestionSuggestionsWorker.runOnce(),
      parseJob: PresentationQuestionSuggestionsJobSchema.parse,
    });
    const applied = await f.apply(job);
    expect(applied.statusCode, applied.body).toBe(200);
  });

  it("does not generate until explicit admission, sends only selected wording and inserts exactly one normal opinion activity", async () => {
    const generate = vi.fn().mockResolvedValue(generated),
      f = await fixture(generate);
    expect(generate).not.toHaveBeenCalled();
    const before = structuredClone(f.presentation.draft);
    const job = await ready(f);
    expect(generate).toHaveBeenCalledExactlyOnceWith({
      title: "Shared purpose",
      sections: [{ locator: "body 1 paragraph 1", text: originalText }],
      outputLanguage: "en",
    });
    expect(job.proposal?.suggestions).toHaveLength(2);
    expect((await f.presentations.getPresentation(workspaceId, f.presentation.id))?.draft).toEqual(
      before,
    );
    expect((await f.apply(job, { reviewed: false })).statusCode).toBe(400);
    const accepted = await f.apply(job);
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(accepted.json()).toMatchObject({
      jobId: job.id,
      sourceBlockId: f.block.id,
      sourceDigest: f.request.sourceDigest,
    });
    const draft = accepted.json().presentation.draft;
    expect(draft.blocks).toHaveLength(2);
    expect(draft.blocks[0]).toEqual(before.blocks[0]);
    expect(draft.blocks[1]).toMatchObject({
      kind: "question",
      question: { type: "open_text", purpose: "opinion", basePoints: 0, confidence: "off" },
    });
    expect(draft.blocks[1]).not.toHaveProperty("provenance");
    expect((await f.status()).json().status).toMatchObject({
      used: 1,
      remaining: 2,
      active: 0,
      maxActiveJobs: 2,
    });
  });
  it("recovers exact admission and accepted mutation after later source edits and private expiry", async () => {
    const f = await fixture(),
      job = await ready(f),
      mutationId = randomUUID();
    const accepted = await f.apply(job, { mutationId });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().receipt).toEqual({
      schemaVersion: 1,
      mutationId,
      jobId: job.id,
      destination: "presentation",
      artifactId: f.presentation.id,
      draftRevision: 2,
    });
    const stale = await f.apply(job);
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe("STALE_DRAFT");
    await f.edit((draft) => {
      const source = draft.blocks[0]!;
      if (source.kind === "content")
        source.scene!.nodes = source.scene!.nodes.map((node) =>
          node.type === "text" && node.role === "body"
            ? { ...node, text: "Later authored wording" }
            : node,
        );
    });
    expect((await f.post()).statusCode).toBe(200);
    expect(
      await f.presentationQuestionSuggestions.jobs.purgeExpired(
        new Date(Date.now() + 25 * 60 * 60_000),
      ),
    ).toContain(job.id);
    const replay = await f.apply(job, { mutationId });
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(accepted.json());
    expect(
      (await f.presentations.getPresentation(workspaceId, f.presentation.id))?.draftRevision,
    ).toBe(3);
    const changedIntent = await f.apply(job, { mutationId, suggestionId: randomUUID() });
    expect(changedIntent.statusCode).toBe(409);
    expect(changedIntent.json().error.code).toBe("CONFLICT");
    expect((await f.apply(job, { expectedRevision: 3 })).statusCode).toBe(409);
  });
  it("rejects changed source/language before provider invocation while retaining exact admitted retries", async () => {
    const generate = vi.fn().mockResolvedValue(generated),
      f = await fixture(generate);
    expect((await f.post()).statusCode).toBe(202);
    await f.edit((draft) => {
      draft.schemaVersion = 16;
      const source = draft.blocks[0]!;
      if (source.kind === "content")
        source.scene = {
          ...source.scene!,
          schemaVersion: 7,
          nodes: source.scene!.nodes.map((node) =>
            node.type === "text" ? { ...node, lang: "fr" } : node,
          ),
        };
    });
    expect((await f.post()).statusCode).toBe(200);
    expect(await f.presentationQuestionSuggestionsWorker.runOnce()).toBe("failed");
    expect(generate).not.toHaveBeenCalled();
    expect((await f.get()).json().job.error.code).toBe("SOURCE_UNAVAILABLE");
    expect(
      (await f.post({ ...f.request, requestId: randomUUID(), expectedRevision: 2 })).statusCode,
    ).toBe(409);
  });
  it("fences changed proposal, suggestion and latest-source rebase without changing the deck", async () => {
    const f = await fixture(),
      job = await ready(f);
    expect((await f.apply(job, { proposalHash: "a".repeat(64) })).statusCode).toBe(409);
    expect((await f.apply(job, { suggestionId: randomUUID() })).statusCode).toBe(409);
    await f.edit((draft) => {
      const source = draft.blocks[0]!;
      if (source.kind === "content")
        source.scene!.readingOrder = [...source.scene!.readingOrder].reverse();
    });
    expect((await f.apply(job, { expectedRevision: 2 })).statusCode).toBe(409);
    expect(
      (await f.presentations.getPresentation(workspaceId, f.presentation.id))?.draft.blocks,
    ).toHaveLength(1);
  });
  it("fails closed when optional provider is absent and sanitizes provider failures", async () => {
    const disabled = await fixture(null);
    expect((await disabled.status()).json().status.enabled).toBe(false);
    expect((await disabled.post()).statusCode).toBe(503);
    await app!.close();
    app = undefined;
    const generate = vi.fn().mockRejectedValue(new Error("PRIVATE_PROVIDER_PROMPT_AND_SECRET")),
      f = await fixture(generate);
    expect((await f.post()).statusCode).toBe(202);
    expect(await f.presentationQuestionSuggestionsWorker.runOnce()).toBe("retry_scheduled");
    const output = (await f.get()).body;
    expect(output).not.toContain("PRIVATE_PROVIDER");
    expect(JSON.parse(output).job.error.code).toBe("PROVIDER_UNAVAILABLE");
  });
  it("rejects invented evidence as terminal invalid output", async () => {
    const invalid = structuredClone(generated);
    invalid.suggestions[0]!.citations[0]!.excerpt = "Not present in selected source";
    const f = await fixture(vi.fn().mockResolvedValue(invalid));
    expect((await f.post()).statusCode).toBe(202);
    expect(await f.presentationQuestionSuggestionsWorker.runOnce()).toBe("failed");
    expect((await f.get()).json().job.error.code).toBe("INVALID_OUTPUT");
  });
  it("fails the Japanese job if the provider returns English questions", async () => {
    const generate = vi.fn().mockResolvedValue(generated),
      f = await fixture(generate);
    const admitted = await f.post(
      { ...f.request, outputLanguage: "ja" },
      { accept: localeMediaType },
    );
    expect(admitted.statusCode, admitted.body).toBe(202);
    expect(await f.presentationQuestionSuggestionsWorker.runOnce()).toBe("failed");
    expect(generate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ outputLanguage: "ja" }),
    );
    expect((await f.get(localeMediaType)).json().job).toMatchObject({
      status: "failed",
      attempts: 1,
      proposal: null,
      proposalHash: null,
      error: { code: "INVALID_OUTPUT" },
    });
  });
  it("bounds override providers by a deadline and retries no more than three claimed attempts", async () => {
    const generate = vi.fn().mockRejectedValue(new Error("PRIVATE transient provider failure")),
      f = await fixture(generate);
    expect((await f.post()).statusCode).toBe(202);
    const now = Date.now();
    expect(await f.presentationQuestionSuggestionsWorker.runOnce(new Date(now))).toBe(
      "retry_scheduled",
    );
    expect(await f.presentationQuestionSuggestionsWorker.runOnce(new Date(now + 5000))).toBe(
      "retry_scheduled",
    );
    expect(await f.presentationQuestionSuggestionsWorker.runOnce(new Date(now + 15000))).toBe(
      "failed",
    );
    expect(await f.presentationQuestionSuggestionsWorker.runOnce(new Date(now + 30000))).toBe(
      "idle",
    );
    expect(generate).toHaveBeenCalledTimes(3);
    expect((await f.get()).json().job.error.code).toBe("ATTEMPTS_EXHAUSTED");
    expect((await f.status()).json().status.used).toBe(1);
    await app!.close();
    app = undefined;
    const stalled = await fixture(vi.fn(() => new Promise<unknown>(() => {})));
    expect((await stalled.post()).statusCode).toBe(202);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const run = stalled.presentationQuestionSuggestionsWorker.runOnce();
    await vi.advanceTimersByTimeAsync(45000);
    expect(await run).toBe("retry_scheduled");
  });
  it("rechecks current editor authority before new generation and reviewed insertion", async () => {
    const f = await fixture(),
      job = await ready(f);
    const key = `${workspaceId}:${f.presentation.lastEditedBy}`;
    const member = f.repository.workspaceMembers.get(key)!;
    f.repository.workspaceMembers.set(key, { ...member, role: "viewer" });
    const user = f.repository.users.get(f.presentation.lastEditedBy!)!;
    f.repository.users.set(user.userId, { ...user, role: "viewer" });
    expect((await f.apply(job)).statusCode).toBe(403);
    expect((await f.post({ ...f.request, requestId: randomUUID() })).statusCode).toBe(403);
    expect(
      (await f.presentations.getPresentation(workspaceId, f.presentation.id))?.draft.blocks,
    ).toHaveLength(1);
  });
});
