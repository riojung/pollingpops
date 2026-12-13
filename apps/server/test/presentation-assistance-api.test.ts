import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { createAuthoringAiAttemptRepository, MemoryRepository } from "@openround/db";
import {
  PRESENTATION_AI_JOB_CANCELLATION_MEDIA_TYPE,
  PRESENTATION_ASSISTANCE_LOCALES_ACCEPT,
  PRESENTATION_ASSISTANCE_LOCALES_MEDIA_TYPE,
  PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION,
  PRESENTATION_LANGUAGE_SCENE_SCHEMA_VERSION,
  PRESENTATION_STYLED_DOCUMENT_SCHEMA_VERSION,
  PRESENTATION_STYLED_SCENE_SCHEMA_VERSION,
  PresentationAssistanceJobSchema,
  PresentationDraftSchema,
  PresentationTextLanguageSchema,
  type AuthoringApplyReceiptV1,
  type PresentationAssistanceJob,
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
import type { PresentationAssistanceProvider } from "../src/presentation-assistance-provider.js";

const workspaceId = "10000000-0000-4000-8000-000000000006";
const outline =
  "Agree on a shared purpose before starting the project.\nChoose an owner for every agreed action.\nReview progress together at the next meeting.";
const rawOutput = {
  slides: [
    {
      title: "Purpose",
      body: "Agree on the purpose.",
      citations: [{ locator: "outline line 1", excerpt: "Agree on a shared purpose" }],
    },
    {
      title: "Ownership",
      body: "Choose the owners.",
      citations: [{ locator: "outline line 2", excerpt: "Choose an owner" }],
    },
    {
      title: "Review",
      body: "Review progress together.",
      citations: [{ locator: "outline line 3", excerpt: "Review progress together" }],
    },
  ],
};
let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});
async function fixture(
  generate: PresentationAssistanceProvider["generate"] | null = vi
    .fn()
    .mockResolvedValue(rawOutput),
  modelName = "bounded-test",
  initialSlide: "classic" | "native" = "classic",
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
      presentationAssistanceProvider: generate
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
  const email = `assistance-${randomUUID()}@example.com`;
  const requested = await app.inject({
    method: "POST",
    url: "/v1/auth/magic-link",
    payload: { email, segment: "education", acceptPolicies: true },
  });
  const token = new URL(requested.json<{ debugUrl: string }>().debugUrl).searchParams.get("token")!;
  const verified = await verifyEmailAndSignIn(app, `/v1/auth/verify?token=${token}`, email);
  const setCookie = verified.headers["set-cookie"]!;
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : setCookie).split(";")[0]!;
  const created = await app.inject({
    method: "POST",
    url: "/v1/presentations",
    headers: { cookie },
    payload: { title: "Existing project", description: "Preserve this description", initialSlide },
  });
  expect(created.statusCode).toBe(201);
  const presentation = created.json<{
    presentation: { id: string; draftRevision: number; draft: { blocks: Array<{ id: string }> } };
  }>().presentation;
  const request = {
    schemaVersion: 1 as const,
    requestId: randomUUID(),
    presentationId: presentation.id,
    sourceName: "Project outline",
    outline,
    slideCount: 3,
  };
  const post = (payload: unknown = request, headers?: Record<string, string>) =>
    app!.inject({
      method: "POST",
      url: "/v1/presentation-assistance/jobs",
      headers: { cookie, ...headers },
      payload: payload as object,
    });
  const get = (accept?: string) =>
    app!.inject({
      method: "GET",
      url: `/v1/presentation-assistance/jobs/${request.requestId}?presentationId=${presentation.id}`,
      headers: { cookie, ...(accept ? { accept } : {}) },
    });
  const query = (path: "status" | "jobs", accept?: string) =>
    app!.inject({
      method: "GET",
      url: `/v1/presentation-assistance/${path}?presentationId=${presentation.id}`,
      headers: { cookie, ...(accept ? { accept } : {}) },
    });
  return { ...built, repository, cookie, presentation, request, post, get, query };
}

describe("Presentation outline assistance API", () => {
  it("requires locale opt-in even for explicitly selected English and protects unnegotiated cancellations", async () => {
    const f = await fixture();
    const accept = PRESENTATION_ASSISTANCE_LOCALES_ACCEPT;
    const localized = { ...f.request, outputLanguage: "en" };
    expect((await f.query("status")).json().status).not.toHaveProperty("outputLanguages");
    expect((await f.query("status", accept)).json().status.outputLanguages).toEqual(
      PresentationTextLanguageSchema.options,
    );
    for (const unsupported of [
      "application/json",
      PRESENTATION_AI_JOB_CANCELLATION_MEDIA_TYPE,
      `${PRESENTATION_ASSISTANCE_LOCALES_MEDIA_TYPE};q=0, */*`,
    ]) {
      const rejected = await f.post(localized, { accept: unsupported });
      expect(rejected.statusCode, rejected.body).toBe(406);
      expect(rejected.json().error.code).toBe("NOT_ACCEPTABLE");
    }
    const invalid = await f.post({ ...localized, outputLanguage: "zh-hant" }, { accept });
    expect(invalid.statusCode, invalid.body).toBe(400);
    expect((await f.query("status")).json().status.used).toBe(0);

    const queued = await f.post(localized, { accept });
    expect(queued.statusCode, queued.body).toBe(202);
    const job = PresentationAssistanceJobSchema.parse(queued.json().job);
    expect(job).toMatchObject({
      outputLanguage: "en",
      requestContract: { promptVersion: 2, inputLocale: null, outputLocale: "en" },
    });
    const replay = await f.post(localized, { accept });
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json().job).toEqual(job);
    expect((await f.post({ ...localized, outputLanguage: "fr" }, { accept })).statusCode).toBe(409);
    expect((await f.post()).statusCode).toBe(409);

    const legacy = await f.post({ ...f.request, requestId: randomUUID() });
    expect(legacy.statusCode, legacy.body).toBe(202);
    expect(legacy.json().job).not.toHaveProperty("outputLanguage");
    expect((await f.query("jobs")).json().jobs).toEqual([legacy.json().job]);
    expect((await f.query("jobs", accept)).json().jobs).toEqual(
      expect.arrayContaining([job, expect.objectContaining({ id: legacy.json().job.id })]),
    );
    expect((await f.get()).statusCode).toBe(406);
    const cancel = (header: string) =>
      cancelPresentationAiJob(
        f.app,
        "/v1/presentation-assistance/jobs",
        f.cookie,
        f.request,
        header,
      );
    expect((await cancel(PRESENTATION_AI_JOB_CANCELLATION_MEDIA_TYPE)).statusCode).toBe(406);
    expect((await f.get(accept)).json().job.status).toBe("pending");
    const canceled = await cancel(PRESENTATION_ASSISTANCE_LOCALES_MEDIA_TYPE);
    expect(canceled.statusCode, canceled.body).toBe(200);
    expect(canceled.json().job).toMatchObject({
      outputLanguage: "en",
      requestContract: job.requestContract,
      canceledAt: expect.any(String),
    });
    expect((await f.query("jobs")).json().jobs).toEqual([legacy.json().job]);
  });

  it("dispatches the admitted outline language and tags reviewed native slide text on insertion", async () => {
    const generated = {
      slides: rawOutput.slides.map((slide) => ({
        ...slide,
        title: `目的 (${slide.title})`,
        body: "チームで目標を話し合う。",
      })),
    };
    const generate = vi.fn().mockResolvedValue(generated);
    const f = await fixture(generate);
    const accept = PRESENTATION_ASSISTANCE_LOCALES_ACCEPT;
    const admitted = await f.post(
      { ...f.request, outputLanguage: "ja" },
      { accept, "accept-language": "fr" },
    );
    expect(admitted.statusCode, admitted.body).toBe(202);
    expect(await f.presentationAssistanceWorker.runOnce()).toBe("completed");
    expect(generate).toHaveBeenCalledExactlyOnceWith({
      sourceName: f.request.sourceName,
      outline: f.request.outline,
      slideCount: f.request.slideCount,
      outputLanguage: "ja",
    });
    const job = PresentationAssistanceJobSchema.parse((await f.get(accept)).json().job);
    const slide = job.proposal!.slides[0]!;
    expect(job).toMatchObject({ outputLanguage: "ja", proposal: { outputLanguage: "ja" } });
    expect(slide.citations).toEqual(rawOutput.slides[0]!.citations);

    const payload = {
      schemaVersion: 1,
      jobId: job.id,
      proposalHash: job.proposalHash,
      selectedSlideIds: [slide.id],
      reviewed: true,
      expectedRevision: f.presentation.draftRevision,
      mutationId: randomUUID(),
      afterBlockId: f.presentation.draft.blocks[0]!.id,
    };
    const insert = () =>
      f.app.inject({
        method: "POST",
        url: `/v1/presentations/${f.presentation.id}/blocks/assistance-proposals`,
        headers: { cookie: f.cookie, accept },
        payload,
      });
    const inserted = await insert();
    expect(inserted.statusCode, inserted.body).toBe(200);
    const result = inserted.json();
    const draft = PresentationDraftSchema.parse(result.presentation.draft);
    expect(draft.schemaVersion).toBe(PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION);
    expect(draft.blocks[0]).toMatchObject({
      citations: slide.citations,
      scene: {
        schemaVersion: PRESENTATION_LANGUAGE_SCENE_SCHEMA_VERSION,
        nodes: [
          { role: "title", lang: "ja", text: slide.title },
          { role: "body", lang: "ja", text: slide.body },
        ],
      },
    });
    expect((await insert()).json()).toEqual(result);
  });

  it("cancels an in-flight outline without retaining the late proposal or charging admission twice", async () => {
    let started!: () => void, release!: (value: unknown) => void;
    const began = new Promise<void>((resolve) => {
      started = resolve;
    });
    const generated = new Promise<unknown>((resolve) => {
      release = resolve;
    });
    const f = await fixture(async () => {
      started();
      return generated;
    });
    expect((await f.post()).statusCode).toBe(202);
    const running = f.presentationAssistanceWorker.runOnce();
    await began;
    const cancel = () =>
      cancelPresentationAiJob(f.app, "/v1/presentation-assistance/jobs", f.cookie, f.request);
    const canceled = await cancel().finally(() => release(rawOutput));
    expect(await running).toBe("superseded");
    expect(canceled.statusCode, canceled.body).toBe(200);
    expect(canceled.headers["cache-control"]).toBe("private, no-store");
    const job = PresentationAssistanceJobSchema.parse(canceled.json().job);
    expect(job).toMatchObject({ status: "failed", proposal: null, proposalHash: null });
    expect(job).toHaveProperty("canceledAt", expect.any(String));
    expect((await cancel()).json().job).toEqual(job);
    const legacy = (await f.get()).json().job;
    expect(legacy).not.toHaveProperty("canceledAt");
    expect(legacy).toMatchObject({ status: "failed", proposal: null });
    expect((await f.post()).statusCode).toBe(200);
    expect(await f.presentationAssistanceWorker.runOnce()).toBe("idle");
    const status = await f.app.inject({
      method: "GET",
      url: `/v1/presentation-assistance/status?presentationId=${f.presentation.id}`,
      headers: { cookie: f.cookie },
    });
    expect(status.json()).toMatchObject({ status: { used: 1, active: 0 } });
  });

  it("skips provider dispatch when the claim is canceled during final authorization", async () => {
    const generate = vi.fn().mockResolvedValue(rawOutput);
    const f = await fixture(generate);
    expect((await f.post()).statusCode).toBe(202);
    let started!: () => void, release!: () => void;
    const began = new Promise<void>((resolve) => {
      started = resolve;
    });
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const authorize = f.presentationAssistance.authorize.bind(f.presentationAssistance);
    vi.spyOn(f.presentationAssistance, "authorize").mockImplementationOnce(async (actor, id) => {
      const presentation = await authorize(actor, id);
      started();
      await wait;
      return presentation;
    });
    const running = f.presentationAssistanceWorker.runOnce();
    await began;
    const response = await cancelPresentationAiJob(
      f.app,
      "/v1/presentation-assistance/jobs",
      f.cookie,
      f.request,
    ).finally(release);
    expect(response.statusCode, response.body).toBe(200);
    expect(await running).toBe("superseded");
    expect(generate).not.toHaveBeenCalled();
    const attempts = createAuthoringAiAttemptRepository(f.repository);
    expect(await attempts.getMonthlyAttemptUsage(workspaceId, new Date())).toBe(0);
  });

  it("recovers an outline apply that commits between the first receipt lookup and cancellation", async () => {
    const f = await fixture();
    expect((await f.post()).statusCode).toBe(202);
    expect(await f.presentationAssistanceWorker.runOnce()).toBe("completed");
    const job = PresentationAssistanceJobSchema.parse((await f.get()).json().job);
    const payload = {
      schemaVersion: 1,
      jobId: job.id,
      proposalHash: job.proposalHash,
      selectedSlideIds: [job.proposal!.slides[0]!.id],
      reviewed: true,
      expectedRevision: f.presentation.draftRevision,
      mutationId: randomUUID(),
      afterBlockId: f.presentation.draft.blocks[0]!.id,
    };
    const apply = (body = payload) =>
      f.app.inject({
        method: "POST",
        url: `/v1/presentations/${f.presentation.id}/blocks/assistance-proposals`,
        headers: { cookie: f.cookie },
        payload: body,
      });
    let accepted: unknown;
    vi.spyOn(f.presentations, "recoverPresentationDraftMutation").mockImplementationOnce(
      async () => {
        const winner = await apply();
        expect(winner.statusCode, winner.body).toBe(200);
        accepted = winner.json();
        const canceled = await cancelPresentationAiJob(
          f.app,
          "/v1/presentation-assistance/jobs",
          f.cookie,
          f.request,
        );
        expect(canceled.statusCode, canceled.body).toBe(200);
        return null;
      },
    );
    const replay = await apply();
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(accepted);
    const rejected = await apply({ ...payload, mutationId: randomUUID() });
    expect(rejected.statusCode).toBe(409);
    expect(rejected.json().error.code).toBe("AUTHORING_JOB_CANCELED");
  });

  it("preserves v1 job responses and exposes versioned metadata by opt-in", async () => {
    const f = await fixture();
    const job = await expectPresentationAiJobResponses({
      app: f.app,
      path: "/v1/presentation-assistance/jobs",
      cookie: f.cookie,
      payload: f.request,
      operation: "presentation_outline",
      runWorker: () => f.presentationAssistanceWorker.runOnce(),
      parseJob: PresentationAssistanceJobSchema.parse,
    });
    const applied = await f.app.inject({
      method: "POST",
      url: `/v1/presentations/${f.presentation.id}/blocks/assistance-proposals`,
      headers: { cookie: f.cookie },
      payload: {
        schemaVersion: 1,
        jobId: job.id,
        proposalHash: job.proposalHash,
        selectedSlideIds: [job.proposal!.slides[0]!.id],
        reviewed: true,
        expectedRevision: f.presentation.draftRevision,
        mutationId: randomUUID(),
        afterBlockId: f.presentation.draft.blocks[0]!.id,
      },
    });
    expect(applied.statusCode, applied.body).toBe(200);
  });

  it("refuses unsupported provider identities before spending an allowance", async () => {
    const generate = vi.fn(),
      f = await fixture(generate, "m".repeat(121));
    expect((await f.post()).statusCode).toBe(503);
    const status = await app!.inject({
      method: "GET",
      url: `/v1/presentation-assistance/status?presentationId=${f.presentation.id}`,
      headers: { cookie: f.cookie },
    });
    expect(status.json()).toMatchObject({ status: { enabled: false, used: 0, remaining: 3 } });
    expect(generate).not.toHaveBeenCalled();
  });
  it("shows the unchanged free allowance and stores nothing when the provider is disabled", async () => {
    const f = await fixture(null);
    const status = await app!.inject({
      method: "GET",
      url: `/v1/presentation-assistance/status?presentationId=${f.presentation.id}`,
      headers: { cookie: f.cookie },
    });
    expect(status.json()).toMatchObject({
      status: { enabled: false, monthlyLimit: 3, used: 0, remaining: 3, maxActiveJobs: 2 },
    });
    expect((await f.post()).statusCode).toBe(503);
    expect((await f.get()).statusCode).toBe(404);
    expect(f.repository.authoringJobs.size).toBe(0);
  });

  it("deduplicates generation and inserts only explicitly reviewed selected native slides with exact apply receipts", async () => {
    const generate = vi.fn().mockResolvedValue(rawOutput),
      f = await fixture(generate);
    const queued = await f.post();
    expect(queued.statusCode).toBe(202);
    expect(queued.body).not.toContain(outline);
    expect((await f.post()).statusCode).toBe(200);
    const caseEquivalent = await f.post({
      ...f.request,
      requestId: f.request.requestId.toUpperCase(),
      presentationId: f.presentation.id.toUpperCase(),
    });
    expect(caseEquivalent.statusCode).toBe(200);
    expect(caseEquivalent.json().job.id).toBe(f.request.requestId);
    const upperRead = await app!.inject({
      method: "GET",
      url: `/v1/presentation-assistance/jobs/${f.request.requestId.toUpperCase()}?presentationId=${f.presentation.id.toUpperCase()}`,
      headers: { cookie: f.cookie },
    });
    expect(upperRead.statusCode).toBe(200);
    expect(upperRead.json().job.id).toBe(f.request.requestId);
    expect((await f.post({ ...f.request, outline: `${outline} Changed source.` })).statusCode).toBe(
      409,
    );
    const original = await f.presentations.getPresentation(workspaceId, f.presentation.id);
    expect(await f.presentationAssistanceWorker.runOnce()).toBe("completed");
    expect(generate).toHaveBeenCalledOnce();
    expect(generate).toHaveBeenCalledWith({
      sourceName: f.request.sourceName,
      outline,
      slideCount: 3,
    });
    expect(await f.presentations.getPresentation(workspaceId, f.presentation.id)).toEqual(original);
    const reviewed = await f.get(),
      job = PresentationAssistanceJobSchema.parse(
        reviewed.json<{ job: PresentationAssistanceJob }>().job,
      );
    expect(job.proposal!.reviewWarning).toContain("Claims are unverified");
    const input = {
      schemaVersion: 1,
      jobId: job.id,
      proposalHash: job.proposalHash,
      selectedSlideIds: job.proposal!.slides.slice(0, 2).map(({ id }) => id),
      reviewed: true,
      expectedRevision: 0,
      mutationId: randomUUID(),
      afterBlockId: f.presentation.draft.blocks[0]!.id,
    };
    const insert = (payload: unknown = input) =>
      app!.inject({
        method: "POST",
        url: `/v1/presentations/${f.presentation.id}/blocks/assistance-proposals`,
        headers: { cookie: f.cookie },
        payload: payload as object,
      });
    expect((await insert({ ...input, reviewed: false })).statusCode).toBe(400);
    expect((await insert({ ...input, proposalHash: "a".repeat(64) })).statusCode).toBe(409);
    expect((await insert({ ...input, selectedSlideIds: [randomUUID()] })).statusCode).toBe(422);
    const applied = await insert();
    expect(applied.statusCode, applied.body).toBe(200);
    const result = applied.json<{
      presentation: {
        id: string;
        status: string;
        currentVersionId: null;
        draftRevision: number;
        draft: unknown;
      };
      insertedBlockIds: string[];
      receipt: AuthoringApplyReceiptV1;
    }>();
    expect(result.presentation).toMatchObject({
      id: f.presentation.id,
      status: "draft",
      currentVersionId: null,
      draftRevision: 1,
    });
    expect(result.receipt).toEqual({
      schemaVersion: 1,
      mutationId: input.mutationId,
      jobId: job.id,
      destination: "presentation",
      artifactId: f.presentation.id,
      draftRevision: 1,
    });
    const draft = PresentationDraftSchema.parse(result.presentation.draft);
    expect(draft.description).toBe("Preserve this description");
    expect(draft.blocks).toHaveLength(2);
    expect(draft.blocks[0]).toMatchObject({
      kind: "content",
      textElements: [],
      scene: {
        schemaVersion: 6,
        nodes: [
          { type: "text", role: "title", text: "Purpose" },
          { type: "text", role: "body" },
        ],
      },
      citations: rawOutput.slides[0]!.citations,
      sourceDisclosure: { conversionNotes: [job.proposal!.reviewWarning] },
    });
    const replay = await insert();
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(result);
    const upperReplay = await insert({
      ...input,
      jobId: input.jobId.toUpperCase(),
      selectedSlideIds: input.selectedSlideIds.map((id) => id.toUpperCase()),
      mutationId: input.mutationId.toUpperCase(),
      afterBlockId: input.afterBlockId.toUpperCase(),
    });
    expect(upperReplay.statusCode).toBe(200);
    expect(upperReplay.json()).toEqual(result);
    expect(
      (await insert({ ...input, selectedSlideIds: [job.proposal!.slides[2]!.id] })).statusCode,
    ).toBe(409);
    expect(
      (await f.presentations.getPresentation(workspaceId, f.presentation.id))?.draftRevision,
    ).toBe(1);
    expect(f.repository.authoringJobs.size).toBe(0);
    const status = await app!.inject({
      method: "GET",
      url: `/v1/presentation-assistance/status?presentationId=${f.presentation.id}`,
      headers: { cookie: f.cookie },
    });
    expect(status.json()).toMatchObject({ status: { used: 1, remaining: 2, active: 0 } });
    await f.presentations.updatePresentationDraft({
      workspaceId,
      presentationId: f.presentation.id,
      draft: { ...draft, description: "A later edit after insertion" },
      expectedRevision: 1,
      mutationId: randomUUID(),
      draftHash: "later-edit-after-assistance",
      editorId: original!.lastEditedBy!,
    });
    const stale = await insert({ ...input, mutationId: randomUUID(), afterBlockId: null });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe("STALE_DRAFT");
    expect(
      await f.presentationAssistance.jobs.purgeExpired(new Date(Date.now() + 25 * 60 * 60_000)),
    ).toContain(job.id);
    const recovered = await insert();
    expect(recovered.statusCode).toBe(200);
    expect(recovered.json()).toEqual(result);
    expect(
      (await f.presentations.getPresentation(workspaceId, f.presentation.id))?.draftRevision,
    ).toBe(2);
  });

  it("replaces the exact default native starter with three reviewed slides and recovers its receipt", async () => {
    const f = await fixture(undefined, undefined, "native");
    expect((await f.post()).statusCode).toBe(202);
    expect(await f.presentationAssistanceWorker.runOnce()).toBe("completed");
    const job = PresentationAssistanceJobSchema.parse((await f.get()).json().job);
    const input = {
      schemaVersion: 1,
      jobId: job.id,
      proposalHash: job.proposalHash,
      selectedSlideIds: job.proposal!.slides.map(({ id }) => id),
      reviewed: true,
      expectedRevision: 0,
      mutationId: randomUUID(),
      afterBlockId: f.presentation.draft.blocks[0]!.id,
    };
    const insert = () =>
      app!.inject({
        method: "POST",
        url: `/v1/presentations/${f.presentation.id}/blocks/assistance-proposals`,
        headers: { cookie: f.cookie },
        payload: input,
      });
    const applied = await insert();
    expect(applied.statusCode, applied.body).toBe(200);
    const result = applied.json();
    const draft = PresentationDraftSchema.parse(result.presentation.draft);
    expect(draft.blocks).toHaveLength(3);
    expect(draft.blocks.map(({ id }) => id)).toEqual(result.insertedBlockIds);
    expect(draft.blocks.some(({ id }) => id === input.afterBlockId)).toBe(false);
    expect(result.presentation).toMatchObject({
      draftRevision: 1,
      currentVersionId: null,
      status: "draft",
    });
    expect((await insert()).json()).toEqual(result);
    expect(
      (await f.presentations.getPresentation(workspaceId, f.presentation.id))?.draftRevision,
    ).toBe(1);
  });

  it.each([
    "design",
    "motionBackground",
    "localizedPalette",
    "geometry",
    "richText",
    "groups",
    "shape",
    "layout",
    "notes",
    "citations",
    "disclosure",
    "hidden",
    "text",
  ] as const)(
    "preserves authored native starters during reviewed insertion (%s)",
    async (customization) => {
      const f = await fixture(undefined, undefined, "native");
      const current = (await f.presentations.getPresentation(workspaceId, f.presentation.id))!;
      const draft = structuredClone(current.draft),
        starter = draft.blocks[0]!;
      if (starter.kind !== "content" || !starter.scene) throw new Error("Expected native starter");
      const scene = starter.scene,
        title = scene.nodes[0]!,
        body = scene.nodes[1]!;
      if (title.type !== "text" || body.type !== "text") throw new Error("Expected native text");
      switch (customization) {
        case "design":
          scene.design!.theme = "midnight";
          break;
        case "motionBackground":
          draft.schemaVersion = 17;
          scene.schemaVersion = 8;
          scene.design!.motionBackground = "waves";
          break;
        case "localizedPalette":
          draft.schemaVersion = PRESENTATION_STYLED_DOCUMENT_SCHEMA_VERSION;
          scene.schemaVersion = PRESENTATION_STYLED_SCENE_SCHEMA_VERSION;
          scene.design!.palette = "forest";
          break;
        case "geometry":
          title.frame.x = 8;
          title.frame.width = 85;
          break;
        case "richText":
          body.richText = { paragraphs: [{ kind: "paragraph", runs: [{ text: "", bold: true }] }] };
          break;
        case "groups":
          draft.schemaVersion = 8;
          scene.schemaVersion = 4;
          scene.groups = [{ id: "custom-group", nodeIds: [title.id, body.id] }];
          break;
        case "shape":
          scene.nodes.push({
            id: "custom-shape",
            type: "shape",
            shape: "rectangle",
            color: "blue",
            label: "",
            frame: { x: 5, y: 5, width: 5, height: 5 },
          });
          scene.readingOrder.push("custom-shape");
          break;
        case "layout":
          starter.layout = "callout";
          break;
        case "notes":
          starter.speakerNotes = "Private authored notes";
          break;
        case "citations":
          starter.citations = [{ locator: "Original", excerpt: "Original evidence" }];
          break;
        case "disclosure":
          starter.sourceDisclosure = {
            sourceName: "Original",
            sourceDigest: "a".repeat(64),
            provider: "original",
            model: "original",
          };
          break;
        case "hidden":
          draft.schemaVersion = 13;
          starter.hidden = true;
          break;
        case "text":
          body.text = "Authored content";
          break;
      }
      const saved = await app!.inject({
        method: "PUT",
        url: `/v1/presentations/${f.presentation.id}/draft`,
        headers: { cookie: f.cookie },
        payload: { schemaVersion: 2, draft, expectedRevision: 0, mutationId: randomUUID() },
      });
      expect(saved.statusCode, saved.body).toBe(200);
      const accept =
        customization === "localizedPalette" ? PRESENTATION_ASSISTANCE_LOCALES_ACCEPT : undefined;
      const admitted = accept
        ? await f.post({ ...f.request, outputLanguage: "en" }, { accept })
        : await f.post();
      expect(admitted.statusCode, admitted.body).toBe(202);
      expect(await f.presentationAssistanceWorker.runOnce()).toBe("completed");
      const job = PresentationAssistanceJobSchema.parse((await f.get(accept)).json().job);
      const applied = await app!.inject({
        method: "POST",
        url: `/v1/presentations/${f.presentation.id}/blocks/assistance-proposals`,
        headers: { cookie: f.cookie },
        payload: {
          schemaVersion: 1,
          jobId: job.id,
          proposalHash: job.proposalHash,
          selectedSlideIds: job.proposal!.slides.map(({ id }) => id),
          reviewed: true,
          expectedRevision: 1,
          mutationId: randomUUID(),
          afterBlockId: starter.id,
        },
      });
      expect(applied.statusCode, applied.body).toBe(200);
      const inserted = PresentationDraftSchema.parse(applied.json().presentation.draft);
      expect(inserted.blocks).toHaveLength(4);
      expect(inserted.blocks[0]).toEqual(starter);
      if (customization === "motionBackground") {
        expect(inserted.schemaVersion).toBe(17);
        for (const block of inserted.blocks)
          expect(block).toMatchObject({
            scene: { schemaVersion: 8, design: { motionBackground: "waves" } },
          });
      }
      if (customization === "localizedPalette") {
        expect(inserted.schemaVersion).toBe(PRESENTATION_STYLED_DOCUMENT_SCHEMA_VERSION);
        for (const block of inserted.blocks.slice(1))
          expect(block).toMatchObject({
            scene: {
              schemaVersion: PRESENTATION_STYLED_SCENE_SCHEMA_VERSION,
              design: { palette: "forest" },
              nodes: [{ lang: "en" }, { lang: "en" }],
            },
          });
      }
    },
  );

  it.each([
    ["classic", "append"],
    ["classic", "replace"],
    ["native", "replace"],
  ] as const)(
    "preserves case-equivalent saved block identities and document14 topology on assistance insertion (%s, %s)",
    async (initialSlide, scenario) => {
      const f = await fixture(undefined, undefined, initialSlide);
      const initial = (await f.presentations.getPresentation(workspaceId, f.presentation.id))!;
      const anchorId = "ABCDEFAB-CDEF-4ABC-8DEF-ABCDEFABCDEF";
      const tailId = "bcdefabc-defa-4bcd-8efa-bcdefabcdefa";
      const sectionId = "cdefabcd-efab-4cde-8fab-cdefabcdefab";
      const starter = initial.draft.blocks[0]!;
      expect(starter.kind).toBe("content");
      const draft = PresentationDraftSchema.parse({
        ...initial.draft,
        schemaVersion: 14,
        blocks:
          scenario === "append"
            ? [
                {
                  ...starter,
                  id: anchorId,
                  textElements: [
                    {
                      id: "existing-title",
                      role: "title",
                      text: "Keep this existing slide",
                      region: "top_center",
                      order: 0,
                    },
                  ],
                  citations: [{ locator: "Original source", excerpt: "Original evidence" }],
                  sourceDisclosure: {
                    sourceName: "Existing source",
                    sourceDigest: "b".repeat(64),
                    provider: "original-provider",
                    model: "original-model",
                  },
                },
                { ...starter, id: tailId, speakerNotes: "Keep the following slide" },
              ]
            : [{ ...starter, id: anchorId }],
        sections: [
          {
            id: sectionId,
            title: "Existing chapter",
            blockIds: [anchorId.toLowerCase(), ...(scenario === "append" ? [tailId] : [])],
          },
        ],
        spatial: {
          schemaVersion: 1,
          frames: [{ blockId: anchorId.toLowerCase(), x: 6400, y: 4800, width: 640, height: 360 }],
        },
      });
      const saved = await app!.inject({
        method: "PUT",
        url: `/v1/presentations/${f.presentation.id}/draft`,
        headers: { cookie: f.cookie },
        payload: { schemaVersion: 2, draft, expectedRevision: 0, mutationId: randomUUID() },
      });
      expect(saved.statusCode, saved.body).toBe(200);
      expect(saved.json().presentation.draft).toEqual(draft);
      expect((await f.post()).statusCode).toBe(202);
      expect(await f.presentationAssistanceWorker.runOnce()).toBe("completed");
      const job = PresentationAssistanceJobSchema.parse((await f.get()).json().job);
      const input = {
        schemaVersion: 1,
        jobId: job.id,
        proposalHash: job.proposalHash,
        selectedSlideIds: job.proposal!.slides.slice(0, 2).map(({ id }) => id),
        reviewed: true,
        expectedRevision: 1,
        mutationId: randomUUID(),
        afterBlockId: scenario === "append" ? anchorId.toLowerCase() : null,
      };
      const insert = (payload: unknown = input) =>
        app!.inject({
          method: "POST",
          url: `/v1/presentations/${f.presentation.id}/blocks/assistance-proposals`,
          headers: { cookie: f.cookie },
          payload: payload as object,
        });
      const applied = await insert();
      expect(applied.statusCode, applied.body).toBe(200);
      const result = applied.json<{
        presentation: { draftRevision: number; draft: unknown };
        insertedBlockIds: string[];
      }>();
      const insertedDraft = PresentationDraftSchema.parse(result.presentation.draft);
      expect(result.presentation.draftRevision).toBe(2);
      expect(result.insertedBlockIds).toHaveLength(2);
      expect(insertedDraft).toEqual({
        ...draft,
        blocks:
          scenario === "append"
            ? [draft.blocks[0], ...insertedDraft.blocks.slice(1, 3), draft.blocks[1]]
            : insertedDraft.blocks,
        sections:
          scenario === "append"
            ? draft.sections
            : [{ ...draft.sections![0], blockIds: result.insertedBlockIds }],
        spatial:
          scenario === "append"
            ? draft.spatial
            : {
                ...draft.spatial,
                frames: [{ ...draft.spatial!.frames[0], blockId: result.insertedBlockIds[0] }],
              },
      });
      expect(insertedDraft.blocks.map((block) => block.id)).toEqual([
        ...(scenario === "append" ? [anchorId] : []),
        ...result.insertedBlockIds,
        ...(scenario === "append" ? [tailId] : []),
      ]);
      for (const block of insertedDraft.blocks.filter(({ id }) =>
        result.insertedBlockIds.includes(id),
      ))
        expect(block.sourceDisclosure).toMatchObject({
          sourceName: job.proposal!.sourceName,
          sourceDigest: job.proposal!.sourceDigest,
          provider: job.proposal!.provider,
          model: job.proposal!.model,
        });
      expect((await insert()).json()).toEqual(result);
      expect(
        (
          await insert({
            ...input,
            afterBlockId: input.afterBlockId?.toUpperCase() ?? null,
          })
        ).json(),
      ).toEqual(result);
      expect(
        (await insert({ ...input, selectedSlideIds: [job.proposal!.slides[2]!.id] })).statusCode,
      ).toBe(409);
      expect(
        (await f.presentations.getPresentation(workspaceId, f.presentation.id))?.draftRevision,
      ).toBe(2);
    },
  );

  it("preserves the draft on invalid evidence and reports only a static error", async () => {
    const generate = vi.fn().mockResolvedValue({
      slides: rawOutput.slides.map((slide) => ({
        ...slide,
        citations: [{ locator: "invented page", excerpt: "PRIVATE rejected provider text" }],
      })),
    });
    const f = await fixture(generate);
    const before = await f.presentations.getPresentation(workspaceId, f.presentation.id);
    await f.post();
    expect(await f.presentationAssistanceWorker.runOnce()).toBe("failed");
    const response = await f.get();
    expect(response.json()).toMatchObject({
      job: { status: "failed", error: { code: "INVALID_OUTPUT" }, proposal: null },
    });
    expect(response.body).not.toContain("PRIVATE");
    expect(await f.presentations.getPresentation(workspaceId, f.presentation.id)).toEqual(before);
  });

  it("rechecks current editor authority before accepting in-flight generation and exposing proposals", async () => {
    let started!: () => void, release!: (value: unknown) => void;
    const began = new Promise<void>((resolve) => {
      started = resolve;
    });
    const generated = new Promise<unknown>((resolve) => {
      release = resolve;
    });
    const f = await fixture(async () => {
      started();
      return generated;
    });
    await f.post();
    const running = f.presentationAssistanceWorker.runOnce();
    await began;
    const actor = [...f.repository.users.values()][0]!;
    actor.role = "viewer";
    f.repository.workspaceMembers.get(`${workspaceId}:${actor.userId}`)!.role = "viewer";
    release(rawOutput);
    expect(["failed", "superseded"]).toContain(await running);
    expect((await f.get()).statusCode).toBe(403);
    expect((await f.post()).statusCode).toBe(403);
    expect(
      (await f.presentations.getPresentation(workspaceId, f.presentation.id))?.draftRevision,
    ).toBe(0);
  });

  it("retries unavailable providers at most three times while preserving the draft", async () => {
    const generate = vi.fn().mockRejectedValue(new Error("PRIVATE provider source/secret")),
      f = await fixture(generate);
    const before = await f.presentations.getPresentation(workspaceId, f.presentation.id);
    await f.post();
    const now = new Date();
    expect(await f.presentationAssistanceWorker.runOnce(now)).toBe("retry_scheduled");
    expect(await f.presentationAssistanceWorker.runOnce(new Date(now.getTime() + 10_000))).toBe(
      "retry_scheduled",
    );
    expect(await f.presentationAssistanceWorker.runOnce(new Date(now.getTime() + 30_000))).toBe(
      "failed",
    );
    expect(await f.presentationAssistanceWorker.runOnce(new Date(now.getTime() + 60_000))).toBe(
      "idle",
    );
    expect(generate).toHaveBeenCalledTimes(3);
    const job = await f.get();
    expect(job.json()).toMatchObject({ job: { status: "failed", attempts: 3 } });
    expect(job.body).not.toContain("PRIVATE");
    expect(await f.presentations.getPresentation(workspaceId, f.presentation.id)).toEqual(before);
  });

  it("rejects stale revision and unavailable targets without changing the current deck", async () => {
    const f = await fixture();
    await f.post();
    await f.presentationAssistanceWorker.runOnce();
    const job = (await f.get()).json<{ job: PresentationAssistanceJob }>().job;
    const current = (await f.presentations.getPresentation(workspaceId, f.presentation.id))!;
    await f.presentations.updatePresentationDraft({
      workspaceId,
      presentationId: current.id,
      draft: { ...current.draft, description: "A later edit" },
      expectedRevision: 0,
      mutationId: randomUUID(),
      draftHash: "later-author-edit",
      editorId: current.lastEditedBy!,
    });
    const before = await f.presentations.getPresentation(workspaceId, current.id);
    const response = await app!.inject({
      method: "POST",
      url: `/v1/presentations/${current.id}/blocks/assistance-proposals`,
      headers: { cookie: f.cookie },
      payload: {
        schemaVersion: 1,
        jobId: job.id,
        proposalHash: job.proposalHash,
        selectedSlideIds: [job.proposal!.slides[0]!.id],
        reviewed: true,
        expectedRevision: 0,
        mutationId: randomUUID(),
        afterBlockId: null,
      },
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: "STALE_DRAFT" } });
    expect(await f.presentations.getPresentation(workspaceId, current.id)).toEqual(before);
    expect(
      (
        await app!.inject({
          method: "GET",
          url: `/v1/presentation-assistance/jobs/${job.id}?presentationId=${randomUUID()}`,
          headers: { cookie: f.cookie },
        })
      ).statusCode,
    ).toBe(404);
  });

  it("fences expiry that happens after reviewing the job but before the draft commit", async () => {
    const f = await fixture();
    await f.post();
    await f.presentationAssistanceWorker.runOnce();
    const job = (await f.get()).json<{ job: PresentationAssistanceJob }>().job;
    const update = f.presentations.updatePresentationDraft.bind(f.presentations);
    vi.spyOn(f.presentations, "updatePresentationDraft").mockImplementationOnce(async (input) => {
      await f.presentationAssistance.jobs.purgeExpired(new Date(Date.now() + 25 * 60 * 60_000));
      return update(input);
    });
    const before = await f.presentations.getPresentation(workspaceId, f.presentation.id);
    const response = await app!.inject({
      method: "POST",
      url: `/v1/presentations/${f.presentation.id}/blocks/assistance-proposals`,
      headers: { cookie: f.cookie },
      payload: {
        schemaVersion: 1,
        jobId: job.id,
        proposalHash: job.proposalHash,
        selectedSlideIds: [job.proposal!.slides[0]!.id],
        reviewed: true,
        expectedRevision: 0,
        mutationId: randomUUID(),
        afterBlockId: null,
      },
    });
    expect(response.statusCode, response.body).toBe(409);
    expect(await f.presentations.getPresentation(workspaceId, f.presentation.id)).toEqual(before);
  });

  it("expires sources before generation and respects the shared monthly allowance and active cap", async () => {
    const generate = vi.fn().mockResolvedValue(rawOutput),
      f = await fixture(generate);
    await f.post();
    expect((await f.post({ ...f.request, requestId: randomUUID() })).statusCode).toBe(202);
    expect((await f.post({ ...f.request, requestId: randomUUID() })).statusCode).toBe(429);
    expect(
      await f.presentationAssistanceWorker.runOnce(new Date(Date.now() + 24 * 60 * 60_000 + 1_000)),
    ).toBe("idle");
    expect(generate).not.toHaveBeenCalled();
    expect((await f.post({ ...f.request, requestId: randomUUID() })).statusCode).toBe(202);
    expect((await f.post({ ...f.request, requestId: randomUUID() })).statusCode).toBe(429);
  });
});
