import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  authoringDraftContentHash,
  AuthoringApplyReceiptV1Schema,
  PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION,
  PRESENTATION_LANGUAGE_SCENE_SCHEMA_VERSION,
  type InsertAuthoringProposalsIntoPresentation,
  type PresentationDraft,
} from "@openround/contracts";
import { createPlatformRepository, MemoryRepository } from "@openround/db";
import { assistanceIdentity } from "../../../packages/db/test/support/presentation-assistance-conformance.js";
import {
  legacySourceProposalImportHash,
  presentationSourceJobFixture,
} from "../../../packages/db/test/support/presentation-creation-conformance.js";
import { summaryMember } from "../../../packages/db/test/support/session-summary-conformance.js";
import { buildApp } from "../src/app.js";
import { MemorySessionCache } from "../src/cache.js";
import { ConfigSchema } from "../src/config.js";
import { verifyEmailAndSignIn } from "./support/email-auth.js";
import { designSceneBlock } from "./support/presentation-native-scene.js";

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});
async function fixture(overrides: Record<string, string> = {}) {
  const workspaceId = "10000000-0000-4000-8000-000000000001";
  const repository = new MemoryRepository({ initialWorkspaceId: workspaceId });
  const built = await buildApp(
    ConfigSchema.parse({
      NODE_ENV: "test",
      ALLOW_IN_MEMORY: "true",
      COMMUNITY_MODE: "false",
      FEATURE_UX_BETA: "true",
      UX_BETA_WORKSPACE_ALLOWLIST: workspaceId,
      FEATURE_BUILDER_V2: "true",
      FEATURE_PRESENTATIONS: "true",
      AUTH_DEBUG_MAGIC_LINKS: "true",
      LOG_LEVEL: "silent",
      ...overrides,
    }),
    { repository, cache: new MemorySessionCache() },
  );
  app = built.app;
  const email = `creation-${randomUUID()}@example.com`;
  const magic = await app.inject({
    method: "POST",
    url: "/v1/auth/magic-link",
    payload: { email, segment: "education", acceptPolicies: true },
  });
  const token = new URL(magic.json<{ debugUrl: string }>().debugUrl).searchParams.get("token")!;
  const verified = await verifyEmailAndSignIn(app, `/v1/auth/verify?token=${token}`, email);
  const setCookie = verified.headers["set-cookie"]!;
  const cookie = (Array.isArray(setCookie) ? setCookie[0]! : setCookie).split(";")[0]!;
  const actor = [...repository.users.values()].find((user) => user.email === email)!;
  const request = {
    title: "Outline draft",
    initialSlide: "native" as const,
    creationRequestId: randomUUID(),
    creationContext: { actorId: actor.userId, workspaceId },
  };
  const post = (payload: unknown = request, url = "/v1/presentations/outline-drafts") =>
    app!.inject({
      method: "POST",
      url,
      headers: { cookie, "content-type": "application/json" },
      payload: JSON.stringify(payload),
    });
  return { ...built, repository, actor, request, post, cookie, workspaceId };
}
describe("stable presentation creation API", () => {
  it("creates once, recovers current edits with 200 and records no extra audit or allowance", async () => {
    const f = await fixture();
    const created = await f.post();
    expect(created.statusCode).toBe(201);
    const presentation = created.json().presentation;
    expect(presentation).toMatchObject({
      draftRevision: 0,
      status: "draft",
      currentVersionId: null,
      draft: { schemaVersion: 7, blocks: [{ kind: "content", scene: { schemaVersion: 3 } }] },
    });
    expect(created.headers["cache-control"]).toContain("no-store");
    const saved = await app!.inject({
      method: "PUT",
      url: `/v1/presentations/${presentation.id}/draft`,
      headers: { cookie: f.cookie },
      payload: {
        draft: { ...presentation.draft, title: "Manual title" },
        expectedRevision: 0,
        mutationId: randomUUID(),
        schemaVersion: 2,
      },
    });
    expect(saved.statusCode).toBe(200);
    const replay = await f.post({
      ...f.request,
      title: " Outline draft ",
      creationRequestId: f.request.creationRequestId.toUpperCase(),
      creationContext: {
        actorId: f.actor.userId.toUpperCase(),
        workspaceId: f.workspaceId.toUpperCase(),
      },
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toMatchObject({
      presentation: { id: presentation.id, draftRevision: 1, title: "Manual title" },
    });
    expect(await f.presentations.listPresentations(f.workspaceId)).toHaveLength(1);
    expect(
      await f.presentations.listPresentationHistory(f.workspaceId, presentation.id),
    ).toHaveLength(2);
    expect(
      f.repository.audits.filter((audit) => audit.action === "presentation.create"),
    ).toHaveLength(1);
    expect(await f.repository.countAuthoringJobsSince(f.workspaceId, new Date(0))).toBe(0);
    expect((await f.post({ ...f.request, description: "Changed intent" })).statusCode).toBe(409);
  });
  it("rejects incomplete dedicated creation and stale contexts before any mutation", async () => {
    const f = await fixture();
    for (const payload of [
      { title: "Unkeyed" },
      { ...f.request, initialSlide: "classic" },
      { ...f.request, outline: "Do not store source during creation" },
    ])
      expect((await f.post(payload)).statusCode).toBe(400);
    for (const creationContext of [
      { ...f.request.creationContext, actorId: randomUUID() },
      { ...f.request.creationContext, workspaceId: randomUUID() },
    ])
      expect((await f.post({ ...f.request, creationContext })).statusCode).toBe(409);
    expect(await f.presentations.listPresentations(f.workspaceId)).toEqual([]);
  });
  it("preserves unkeyed creation and supports explicit stable keys on the original endpoint", async () => {
    const f = await fixture();
    const first = await f.post({ title: "Ordinary" }, "/v1/presentations"),
      second = await f.post({ title: "Ordinary" }, "/v1/presentations");
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(first.json().presentation.id).not.toBe(second.json().presentation.id);
    expect((await f.post(f.request, "/v1/presentations")).statusCode).toBe(201);
    expect((await f.post()).statusCode).toBe(200);
    expect(
      (
        await f.post(
          { title: "Missing context", creationRequestId: randomUUID() },
          "/v1/presentations",
        )
      ).statusCode,
    ).toBe(400);
  });
  it("returns 410 for deleted targets and rechecks current role on a replay", async () => {
    const f = await fixture();
    const created = await f.post(),
      id = created.json().presentation.id as string;
    await f.presentations.archivePresentation(f.workspaceId, id, true);
    expect((await f.post()).json().presentation.status).toBe("archived");
    expect(await f.presentations.deletePresentation(f.workspaceId, id)).toBe("deleted");
    expect((await f.post()).statusCode).toBe(410);
    const member = f.repository.workspaceMembers.get(`${f.workspaceId}:${f.actor.userId}`)!;
    member.role = "viewer";
    expect((await f.post()).statusCode).toBe(403);
    expect(await f.presentations.listPresentations(f.workspaceId, true)).toEqual([]);
  });
});

const reviewedBriefPath = "/v1/presentations/reviewed-brief-drafts";
function reviewedBriefRequest({
  creationRequestId,
  creationContext,
}: Awaited<ReturnType<typeof fixture>>["request"]) {
  return {
    title: "Visite à la bibliothèque",
    description: "Préparer la première visite.",
    language: "fr-FR",
    creationRequestId,
    creationContext,
    reviewed: true,
    slides: [
      {
        title: "Pour commencer",
        body: "Passez en revue le plan de la visite.",
        speakerNotes: "PRIVATE facilitation cue",
      },
      {
        title: "Prochaines étapes",
        body: "Choisissez ce que vous voulez explorer.",
        speakerNotes: "Invitez le groupe à poser une question.",
      },
    ],
  };
}

describe("reviewed brief to new Presentation", () => {
  it("atomically creates the selected native slides, and returns current edits on retry", async () => {
    const f = await fixture();
    const request = reviewedBriefRequest(f.request);
    const create = (payload: unknown = request) => f.post(payload, reviewedBriefPath);
    const responses = await Promise.all([create(), create(), create()]);
    expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([200, 200, 201]);
    const { presentation } = responses[0]!.json();
    expect(presentation).toMatchObject({
      title: request.title,
      currentVersionId: null,
      publishedDraftRevision: null,
      draftRevision: 0,
      status: "draft",
      draft: {
        title: request.title,
        description: request.description,
        schemaVersion: PRESENTATION_LANGUAGE_DOCUMENT_SCHEMA_VERSION,
        blocks: request.slides.map(({ title, body, speakerNotes }) => ({
          kind: "content",
          textElements: [],
          mediaId: null,
          speakerNotes,
          scene: {
            schemaVersion: PRESENTATION_LANGUAGE_SCENE_SCHEMA_VERSION,
            design: { theme: "paper", font: "sans", spacing: "relaxed" },
            nodes: [
              { type: "text", role: "title", text: title, lang: "fr" },
              { type: "text", role: "body", text: body, lang: "fr" },
            ],
          },
        })),
      },
    });
    for (const response of responses) {
      expect(response.json().presentation.id).toBe(presentation.id);
      expect(response.headers["cache-control"]).toContain("no-store");
    }
    expect(
      await f.presentations.listPresentationHistory(f.workspaceId, presentation.id),
    ).toMatchObject([{ revision: 0, draft: presentation.draft }]);
    const library = await f.presentations.listPresentations(f.workspaceId);
    expect(library).toHaveLength(1);
    expect(JSON.stringify(library)).not.toContain(request.slides[0]!.speakerNotes);
    expect(await f.repository.countAuthoringJobsSince(f.workspaceId, new Date(0))).toBe(0);
    expect(
      f.repository.audits.filter(({ action }) => action === "presentation.create"),
    ).toHaveLength(1);

    const saved = await app!.inject({
      method: "PUT",
      url: `/v1/presentations/${presentation.id}/draft`,
      headers: { cookie: f.cookie },
      payload: {
        draft: { ...presentation.draft, title: "Edited in the builder" },
        expectedRevision: 0,
        mutationId: randomUUID(),
        schemaVersion: 2,
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const replay = await create({
      ...request,
      title: ` ${request.title} `,
      creationRequestId: request.creationRequestId.toUpperCase(),
      slides: request.slides.map((slide) => ({
        ...slide,
        speakerNotes: ` ${slide.speakerNotes} `,
      })),
    });
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json().presentation).toMatchObject({
      id: presentation.id,
      draftRevision: 1,
      title: "Edited in the builder",
    });
  });

  it("rejects changed slide order, text, notes, language or creation mode on the same key", async () => {
    const f = await fixture();
    const request = reviewedBriefRequest(f.request);
    const create = (payload: unknown = request) => f.post(payload, reviewedBriefPath);
    const created = await create();
    expect(created.statusCode).toBe(201);
    for (const slides of [
      request.slides.slice(0, 1),
      [...request.slides].reverse(),
      [{ ...request.slides[0]!, title: "Changed title" }, request.slides[1]!],
      [{ ...request.slides[0]!, body: "Changed body" }, request.slides[1]!],
      [{ ...request.slides[0]!, speakerNotes: "Changed cue" }, request.slides[1]!],
    ]) {
      const conflict = await create({ ...request, slides });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.body).not.toContain(request.slides[0]!.speakerNotes);
    }
    expect((await create({ ...request, language: "en-CA" })).statusCode).toBe(409);
    expect(
      (
        await f.post({
          title: request.title,
          description: request.description,
          creationRequestId: request.creationRequestId,
          creationContext: request.creationContext,
          initialSlide: "native",
        })
      ).statusCode,
    ).toBe(409);
    const id = created.json().presentation.id as string;
    await f.presentations.archivePresentation(f.workspaceId, id, true);
    expect(await f.presentations.deletePresentation(f.workspaceId, id)).toBe("deleted");
    expect((await create()).statusCode).toBe(410);
  });

  it("recovers an accepted draft when only the beta builder gate closes", async () => {
    const f = await fixture();
    const request = reviewedBriefRequest(f.request);
    const create = (payload: unknown = request) => f.post(payload, reviewedBriefPath);
    const first = await create();
    expect(first.statusCode, first.body).toBe(201);
    const { presentation } = first.json();
    const platform = createPlatformRepository(f.repository);
    const policy = await platform.saveFeaturePolicy({
      expectedRevision: 0,
      features: { builderV2: { enabled: false, plans: ["team"] } },
    });
    const revision = await app!.inject({
      method: "PUT",
      url: `/v1/presentations/${presentation.id}/draft`,
      headers: { cookie: f.cookie },
      payload: {
        draft: { ...presentation.draft, title: "Plan actualisé" },
        expectedRevision: 0,
        mutationId: randomUUID(),
        schemaVersion: 2,
      },
    });
    expect(revision.statusCode, revision.body).toBe(200);
    const replay = await create();
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json().presentation).toMatchObject({
      id: presentation.id,
      title: "Plan actualisé",
      draftRevision: 1,
    });
    expect((await create({ ...request, title: "Titre modifié" })).statusCode).toBe(409);
    expect((await create({ ...request, creationRequestId: randomUUID() })).statusCode).toBe(404);
    expect(await f.presentations.listPresentations(f.workspaceId)).toHaveLength(1);

    const member = f.repository.workspaceMembers.get(`${f.workspaceId}:${f.actor.userId}`)!;
    member.role = "viewer";
    expect((await create()).statusCode).toBe(403);
    member.role = "owner";
    await platform.updateWorkspaceStatus(f.workspaceId, "suspended");
    expect((await create()).statusCode).toBe(404);
    await platform.updateWorkspaceStatus(f.workspaceId, "active");
    await platform.saveFeaturePolicy({
      expectedRevision: policy.revision,
      features: { presentations: { enabled: false, plans: ["team"] } },
    });
    expect((await create()).statusCode).toBe(404);

    await f.presentations.archivePresentation(f.workspaceId, presentation.id, true);
    expect(await f.presentations.deletePresentation(f.workspaceId, presentation.id)).toBe(
      "deleted",
    );
    await platform.saveFeaturePolicy({
      expectedRevision: policy.revision + 1,
      features: { builderV2: { enabled: false, plans: ["team"] } },
    });
    expect((await create()).statusCode).toBe(410);
    expect((await create({ ...request, language: "en-CA" })).statusCode).toBe(409);
  });

  it("rejects absent review, unknown fields, untrusted identity and viewer writes", async () => {
    const f = await fixture();
    const request = reviewedBriefRequest(f.request);
    const create = (payload: unknown) => f.post(payload, reviewedBriefPath);
    for (const payload of [
      { ...request, reviewed: false },
      { ...request, language: undefined },
      { ...request, language: "fr-fr" },
      { ...request, creationContext: undefined },
      { ...request, slides: [] },
      { ...request, slides: [...request.slides, ...request.slides] },
      { ...request, prompt: "Do not store this source" },
      { ...request, slides: [{ ...request.slides[0], scene: {} }] },
    ]) {
      const invalid = await create(payload);
      expect(invalid.statusCode).toBe(400);
      expect(invalid.headers["cache-control"]).toContain("no-store");
    }
    const stale = await create({
      ...request,
      creationContext: { ...request.creationContext, workspaceId: randomUUID() },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe("PRESENTATION_BRIEF_IDENTITY_CHANGED");
    const member = f.repository.workspaceMembers.get(`${f.workspaceId}:${f.actor.userId}`)!;
    member.role = "viewer";
    expect((await create(request)).statusCode).toBe(403);
    expect(await f.presentations.listPresentations(f.workspaceId)).toEqual([]);
  });

  it.each(["FEATURE_BUILDER_V2", "FEATURE_PRESENTATIONS"])(
    "rejects reviewed brief creation when %s is disabled",
    async (feature) => {
      const f = await fixture({ [feature]: "false" });
      expect((await f.post(reviewedBriefRequest(f.request), reviewedBriefPath)).statusCode).toBe(
        404,
      );
      expect(await f.presentations.listPresentations(f.workspaceId)).toEqual([]);
      if (feature === "FEATURE_BUILDER_V2") expect((await f.post()).statusCode).toBe(201);
    },
  );
});

describe("reviewed source to new Presentation", () => {
  it("accepts a reviewed selection once, retries across source erasure and rejects changed intent", async () => {
    const f = await fixture();
    const { job, output } = await presentationSourceJobFixture(f.repository, {
      userId: f.actor.userId,
      workspaceId: f.workspaceId,
    });
    const request = {
      mutationId: randomUUID(),
      proposalHash: authoringDraftContentHash(output),
      title: "Library itinerary",
      selectedContentSlideIds: output.contentSlideProposals!.map(({ id }) => id).reverse(),
      selectedQuestionIds: [],
    };
    const apply = (payload: unknown = request, jobId = job.id) =>
      f.post(payload, `/v1/authoring/jobs/${jobId}/apply-presentation`);
    const changedHash = "f".repeat(64);
    expect((await apply({ ...request, proposalHash: changedHash })).statusCode).toBe(409);
    expect((await apply({ ...request, proposalHash: undefined })).statusCode).toBe(400);
    expect(await f.presentations.listPresentations(f.workspaceId)).toEqual([]);

    const responses = await Promise.all(Array.from({ length: 5 }, () => apply()));
    expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([200, 200, 200, 200, 201]);
    const receipt = AuthoringApplyReceiptV1Schema.parse(responses[0]!.json().receipt);
    expect(receipt).toEqual({
      schemaVersion: 1,
      mutationId: request.mutationId,
      jobId: job.id,
      destination: "presentation",
      artifactId: responses[0]!.json().presentation.id,
    });
    for (const response of responses) {
      expect(response.json()).toMatchObject({
        receipt,
        presentation: {
          id: receipt.artifactId,
          currentVersionId: null,
          status: "draft",
          draft: {
            title: request.title,
            blocks: [
              {
                kind: "content",
                textElements: expect.arrayContaining([
                  expect.objectContaining({
                    role: "title",
                    text: "Library arrival",
                  }),
                ]),
              },
              {
                kind: "content",
                textElements: expect.arrayContaining([
                  expect.objectContaining({
                    role: "title",
                    text: "Morning entrance",
                  }),
                ]),
              },
            ],
          },
        },
      });
      expect(response.headers["cache-control"]).toContain("no-store");
      expect(response.body).not.toContain(request.proposalHash);
    }
    const storedJob = f.repository.authoringJobs.get(job.id)!;
    storedJob.expiresAt = new Date(Date.now() - 1);
    expect((await apply({ ...request, mutationId: randomUUID() })).statusCode).toBe(404);
    await f.repository.purgeExpired(new Date());
    expect(f.repository.authoringJobs.has(job.id)).toBe(false);
    const replay = await apply({
      ...request,
      title: ` ${request.title} `,
      selectedContentSlideIds: [...request.selectedContentSlideIds].reverse(),
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().receipt).toEqual(receipt);
    for (const payload of [
      { ...request, title: "Updated itinerary" },
      { ...request, proposalHash: changedHash },
      { ...request, selectedContentSlideIds: request.selectedContentSlideIds.slice(0, 1) },
      { ...request, selectedQuestionIds: undefined },
    ])
      expect((await apply(payload)).statusCode).toBe(409);
    expect((await apply(request, randomUUID())).statusCode).toBe(409);
    expect(await f.presentations.listPresentations(f.workspaceId)).toHaveLength(1);
    expect(
      await f.presentations.listPresentationHistory(f.workspaceId, receipt.artifactId),
    ).toHaveLength(1);
    expect(
      f.repository.audits.filter(({ action }) => action === "presentation.source_proposal.apply"),
    ).toHaveLength(1);

    await f.presentations.archivePresentation(f.workspaceId, receipt.artifactId, true);
    expect(await f.presentations.deletePresentation(f.workspaceId, receipt.artifactId)).toBe(
      "deleted",
    );
    expect((await apply()).statusCode).toBe(410);
    const member = f.repository.workspaceMembers.get(`${f.workspaceId}:${f.actor.userId}`)!;
    member.role = "viewer";
    expect((await apply()).statusCode).toBe(403);
  });

  it("accepts legacy unkeyed payloads while the source is available", async () => {
    const f = await fixture();
    const { job } = await presentationSourceJobFixture(f.repository, {
      userId: f.actor.userId,
      workspaceId: f.workspaceId,
    });
    const url = `/v1/authoring/jobs/${job.id}/apply-presentation`;
    const first = await f.post({}, url);
    const second = await f.post({}, url);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(first.json()).not.toHaveProperty("receipt");
    expect(first.json().presentation.id).not.toBe(second.json().presentation.id);
    expect(first.json().presentation.draft.title).toBe("Library visit");
    f.repository.authoringJobs.get(job.id)!.expiresAt = new Date(Date.now() - 1);
    expect((await f.post({}, url)).statusCode).toBe(404);
  });
});

async function insertionFixture() {
  const f = await fixture();
  const { job, output } = await presentationSourceJobFixture(f.repository, {
    userId: f.actor.userId,
    workspaceId: f.workspaceId,
  });
  const created = await f.post({ title: "Itinerary" }, "/v1/presentations");
  expect(created.statusCode).toBe(201);
  const presentation = created.json<{ presentation: { id: string; draft: PresentationDraft } }>()
    .presentation;
  const request = {
    authoringJobId: job.id,
    proposalHash: authoringDraftContentHash(output),
    selectedContentSlideIds: output.contentSlideProposals!.map(({ id }) => id).reverse(),
    afterBlockId: presentation.draft.blocks[0]!.id,
    expectedRevision: 0,
    mutationId: randomUUID(),
  };
  const insert = (payload: unknown = request) =>
    f.post(payload, `/v1/presentations/${presentation.id}/blocks/source-proposals`);
  return { ...f, job, output, presentation, request, insert };
}

function legacyInsertionBinding(
  f: Awaited<ReturnType<typeof insertionFixture>>,
  request: InsertAuthoringProposalsIntoPresentation,
) {
  return {
    workspaceId: f.workspaceId,
    presentationId: f.presentation.id,
    expectedRevision: request.expectedRevision,
    mutationId: request.mutationId,
    draftHash: legacySourceProposalImportHash({ ...request, authoringJobId: f.job.id }),
  };
}

function mixedVersionInsertion(f: Awaited<ReturnType<typeof insertionFixture>>, uppercase = false) {
  const proposals = f.output.contentSlideProposals!;
  const mutationId = "abcdef01-2345-4678-89ab-cdef12345678";
  const request = {
    ...f.request,
    mutationId: uppercase ? mutationId.toUpperCase() : mutationId,
    selectedContentSlideIds: proposals
      .map(({ id }) => id)
      .toSorted()
      .toReversed(),
    selectedQuestionIds: [],
  };
  const blockIds = proposals.map(({ id }) => {
    // The previous writer used the case-sensitive wire UUID as a deterministic seed.
    const hex = createHash("sha256")
      .update(`${request.mutationId}:source-block:content:${id}`)
      .digest("hex");
    const variant = (8 + (Number.parseInt(hex[16]!, 16) & 3)).toString(16);
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  });
  return { request, blockIds };
}

describe("reviewed source insertion into an existing Presentation", () => {
  it("blocks trusted-source applies while the workspace is suspended and recovers both accepted receipts when active", async () => {
    const f = await insertionFixture();
    const createRequest = {
      mutationId: randomUUID(),
      proposalHash: f.request.proposalHash,
      selectedContentSlideIds: f.request.selectedContentSlideIds,
    };
    const create = (payload = createRequest) =>
      f.post(payload, `/v1/authoring/jobs/${f.job.id}/apply-presentation`);
    const created = await create();
    expect(created.statusCode).toBe(201);
    const inserted = await f.insert();
    expect(inserted.statusCode).toBe(200);

    const platform = createPlatformRepository(f.repository);
    await platform.updateWorkspaceStatus(f.workspaceId, "suspended");
    expect((await create({ ...createRequest, mutationId: randomUUID() })).statusCode).toBe(403);
    expect((await create()).statusCode).toBe(403);
    expect(
      (await f.insert({ ...f.request, expectedRevision: 1, mutationId: randomUUID() })).statusCode,
    ).toBe(403);
    expect((await f.insert()).statusCode).toBe(403);

    await platform.updateWorkspaceStatus(f.workspaceId, "active");
    expect((await create()).json().receipt).toEqual(created.json().receipt);
    expect((await f.insert()).json()).toEqual(inserted.json());
  });
  it("recovers a reviewed request accepted by the previous writer after source erasure", async () => {
    const f = await insertionFixture();
    const { request, blockIds } = mixedVersionInsertion(f);
    const existing = f.presentation.draft.blocks[0]!;
    const accepted = await f.presentations.updatePresentationDraft({
      ...legacyInsertionBinding(f, request),
      editorId: f.actor.userId,
      draft: {
        ...f.presentation.draft,
        blocks: [existing, ...blockIds.map((id) => ({ ...existing, id }))],
      },
    });
    expect(accepted?.draftRevision).toBe(1);
    f.repository.authoringJobs.delete(f.job.id);

    const recovered = await f.insert(request);
    expect(recovered.statusCode).toBe(200);
    expect(recovered.json()).toMatchObject({
      insertedBlockIds: blockIds,
      receipt: { draftRevision: 1, mutationId: request.mutationId.toLowerCase() },
    });
    expect(
      (
        await f.insert({
          ...request,
          selectedContentSlideIds: request.selectedContentSlideIds.toReversed(),
        })
      ).statusCode,
    ).toBe(409);
  });

  it.each(["lowercase", "uppercase"])(
    "lets the previous writer replay a new insert with the original binding and %s seed",
    async (casing) => {
      const f = await insertionFixture();
      const { request, blockIds } = mixedVersionInsertion(f, casing === "uppercase");
      const accepted = await f.insert(request);
      expect(accepted.statusCode).toBe(200);
      const draft = accepted.json<{ presentation: { draft: PresentationDraft } }>().presentation
        .draft;
      // The previous route detected its deterministic IDs and skipped reinsertion before replaying.
      const replay = await f.presentations.updatePresentationDraft({
        ...legacyInsertionBinding(f, request),
        editorId: f.actor.userId,
        draft,
      });
      expect(replay).toMatchObject({ draftRevision: 1, draft });
      expect(accepted.json().insertedBlockIds).toEqual(blockIds);

      const legacyRetry = await f.insert({ ...request, proposalHash: undefined });
      expect(legacyRetry.statusCode).toBe(200);
      expect(legacyRetry.json()).toEqual(accepted.json());
      expect(
        await f.presentations.listPresentationHistory(f.workspaceId, f.presentation.id),
      ).toHaveLength(2);
    },
  );

  it("returns the accepted revision and ordered IDs for concurrent and later source-free replays", async () => {
    const f = await insertionFixture();
    const responses = await Promise.all([f.insert(), f.insert(), f.insert()]);
    expect(responses.map((response) => response.statusCode)).toEqual([200, 200, 200]);
    const first = responses[0]!.json();
    expect(AuthoringApplyReceiptV1Schema.parse(first.receipt)).toEqual({
      schemaVersion: 1,
      mutationId: f.request.mutationId,
      jobId: f.job.id,
      destination: "presentation",
      artifactId: f.presentation.id,
      draftRevision: 1,
    });
    const blocks = first.presentation.draft.blocks.slice(1);
    expect(blocks.map(({ kind }: { kind: string }) => kind)).toEqual([
      "content",
      "question",
      "content",
    ]);
    expect(first.insertedBlockIds).toEqual(blocks.map(({ id }: { id: string }) => id));
    for (const response of responses) {
      expect(response.headers.etag).toBe('"draft-1"');
      expect(response.json()).toEqual(first);
    }
    expect(
      f.repository.audits.filter(({ action }) => action === "presentation.source_proposal.insert"),
    ).toHaveLength(1);

    const saved = await app!.inject({
      method: "PUT",
      url: `/v1/presentations/${f.presentation.id}/draft`,
      headers: { cookie: f.cookie },
      payload: {
        schemaVersion: 2,
        draft: { ...f.presentation.draft, title: "Manual edit" },
        expectedRevision: 1,
        mutationId: randomUUID(),
      },
    });
    expect(saved.statusCode).toBe(200);
    f.repository.authoringJobs.get(f.job.id)!.expiresAt = new Date(0);
    expect(
      (await f.insert({ ...f.request, expectedRevision: 2, mutationId: randomUUID() })).statusCode,
    ).toBe(404);
    await f.repository.purgeExpired(new Date());
    const lookup = vi.spyOn(f.repository, "getAuthoringJob");
    const replay = await f.insert({ ...f.request, authoringJobId: f.job.id.toUpperCase() });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual(first);
    for (const changed of [
      { proposalHash: "a".repeat(64) },
      { authoringJobId: randomUUID() },
      { expectedRevision: 2 },
      { afterBlockId: null },
      { selectedContentSlideIds: f.request.selectedContentSlideIds.toReversed() },
      {
        selectedQuestionIds: [],
        selectedContentSlideIds: [f.output.contentSlideProposals![0]!.id],
      },
    ]) {
      expect((await f.insert({ ...f.request, ...changed })).json().error.code).toBe("CONFLICT");
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(await f.presentations.getPresentation(f.workspaceId, f.presentation.id)).toMatchObject({
      title: "Manual edit",
      draftRevision: 2,
    });
    await f.presentations.archivePresentation(f.workspaceId, f.presentation.id, true);
    expect((await f.insert()).statusCode).toBe(409);
    f.repository.workspaceMembers.get(`${f.workspaceId}:${f.actor.userId}`)!.role = "viewer";
    expect((await f.insert()).statusCode).toBe(403);
  });

  it("recovers a legacy import with omitted selections and the original intent hash", async () => {
    const f = await insertionFixture();
    const legacyMutationId = f.request.mutationId.toUpperCase();
    const existingBlock = f.presentation.draft.blocks[0]!;
    const checkpoint = f.output.checkpointSet.questions[0]!;
    const imported = [
      { ...existingBlock, id: randomUUID() },
      { kind: "question" as const, id: randomUUID(), question: checkpoint },
    ];
    const legacyRequest = {
      ...f.request,
      mutationId: legacyMutationId,
      proposalHash: undefined,
      selectedContentSlideIds: undefined,
    };
    await f.presentations.updatePresentationDraft({
      ...legacyInsertionBinding(f, legacyRequest),
      editorId: f.actor.userId,
      draft: { ...f.presentation.draft, blocks: [existingBlock, ...imported] },
    });
    f.repository.authoringJobs.delete(f.job.id);
    const replay = await f.insert(legacyRequest);
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toMatchObject({
      insertedBlockIds: imported.map(({ id }) => id),
      receipt: { draftRevision: 1, mutationId: f.request.mutationId, jobId: f.job.id },
    });
    expect((await f.insert({ ...legacyRequest, afterBlockId: null })).json().error.code).toBe(
      "CONFLICT",
    );
  });

  it("checks the reviewed source and draft revision on fresh inserts", async () => {
    const f = await insertionFixture();
    expect((await f.insert({ ...f.request, proposalHash: "a".repeat(64) })).statusCode).toBe(409);
    expect((await f.insert({ ...f.request, expectedRevision: 1 })).json().error.code).toBe(
      "STALE_DRAFT",
    );
    const lookup = f.repository.getAuthoringJob.bind(f.repository);
    vi.spyOn(f.repository, "getAuthoringJob").mockImplementation(async (workspaceId, jobId) => {
      const job = await lookup(workspaceId, jobId);
      f.repository.authoringJobs.delete(jobId);
      return job;
    });
    expect((await f.insert()).statusCode).toBe(404);
    expect(await f.presentations.getPresentation(f.workspaceId, f.presentation.id)).toMatchObject({
      draftRevision: 0,
    });
    expect(
      f.repository.audits.filter(({ action }) => action === "presentation.source_proposal.insert"),
    ).toHaveLength(0);
  });
});

describe("private Presentation template API", () => {
  async function templateFixture(withImage = false) {
    const f = await fixture();
    const created = await f.post();
    expect(created.statusCode, created.body).toBe(201);
    const { presentation } = created.json<{
      presentation: { id: string; draft: PresentationDraft };
    }>();
    const mediaId = withImage ? randomUUID() : null;
    if (mediaId) {
      await f.repository.createMediaAsset({
        id: mediaId,
        workspaceId: f.workspaceId,
        objectKey: `templates/${mediaId}.png`,
        mimeType: "image/png",
        sizeBytes: 128,
        scanStatus: "pending",
        altText: "Upload metadata",
        createdAt: new Date(),
      });
    }
    const block = mediaId ? designSceneBlock([mediaId]) : presentation.draft.blocks[0];
    const saved = await f.app.inject({
      method: "PUT",
      url: `/v1/presentations/${presentation.id}/draft`,
      headers: { cookie: f.cookie },
      payload: {
        expectedRevision: 0,
        mutationId: randomUUID(),
        schemaVersion: 2,
        draft: {
          ...presentation.draft,
          blocks: [{ ...block, speakerNotes: "Private facilitator note" }],
        },
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const scope = {
      expectedActorId: f.actor.userId,
      expectedWorkspaceId: f.workspaceId,
    };
    const templates = (
      suffix = "",
      method: "GET" | "POST" | "DELETE" = "GET",
      payload?: object,
      query = scope,
    ) =>
      f.app.inject({
        method,
        url: `/v1/presentation-templates${suffix}?${new URLSearchParams(query)}`,
        headers: { cookie: f.cookie },
        payload,
      });
    return { ...f, presentation, templates, mediaId };
  }

  it("previews a sanitized snapshot, saves once, and recovers a remix after removal", async () => {
    const { templates, presentation, presentations, workspaceId, repository } =
      await templateFixture();
    const source = await templates(`/source/${presentation.id}`);
    expect(source.statusCode, source.body).toBe(200);
    expect(source.headers["cache-control"]).toBe("private, no-store");
    const { sourceRevision, draft } = source.json<{
      sourceRevision: number;
      draft: PresentationDraft;
    }>();
    expect(sourceRevision).toBe(1);
    expect(draft.blocks).toMatchObject([{ speakerNotes: "", scene: { schemaVersion: 3 } }]);
    expect(source.body).not.toContain("Private facilitator note");
    const save = { id: randomUUID(), sourceId: presentation.id, sourceRevision };
    const saved = await templates("", "POST", save);
    expect(saved.statusCode, saved.body).toBe(201);
    expect((await templates("", "POST", save)).statusCode).toBe(200);
    expect((await templates()).json()).toMatchObject({
      templates: [{ id: save.id, title: draft.title, blockCount: 1 }],
    });
    expect((await templates(`/${save.id}`)).json()).toMatchObject({ template: { draft } });

    const intent = { requestId: randomUUID(), title: "Next workshop", description: "New audience" };
    const copied = await templates(`/${save.id}/use`, "POST", intent);
    expect(copied.statusCode, copied.body).toBe(201);
    const newId = copied.json().presentation.id;
    expect(newId).not.toBe(presentation.id);
    expect(await presentations.getPresentation(workspaceId, newId)).toMatchObject({
      status: "draft",
      currentVersionId: null,
      draftRevision: 0,
      draft: { ...draft, title: intent.title, description: intent.description },
    });
    expect(
      (await templates(`/${save.id}/use`, "POST", { ...intent, title: "Different intent" }))
        .statusCode,
    ).toBe(409);
    expect((await templates(`/${save.id}`, "DELETE")).statusCode).toBe(204);
    expect((await templates(`/${save.id}`)).statusCode).toBe(404);
    const retry = await templates(`/${save.id}/use`, "POST", intent);
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json()).toEqual(copied.json());
    expect(await presentations.listPresentations(workspaceId)).toHaveLength(2);
    expect(
      repository.audits.filter(
        (audit) => audit.action === "presentation.create" && audit.targetId === newId,
      ),
    ).toMatchObject([{ metadata: { source: "private_presentation_template" } }]);
    expect(await repository.countAuthoringJobsSince(workspaceId, new Date(0))).toBe(0);
  });

  it("rechecks image availability during review, save and remix", async () => {
    const { templates, presentation, repository, presentations, workspaceId, mediaId } =
      await templateFixture(true);
    const loadSingleImage = vi.spyOn(repository, "getMediaAsset");
    const sourcePath = `/source/${presentation.id}`;
    const save = { id: randomUUID(), sourceId: presentation.id, sourceRevision: 1 };
    const unavailable = { error: { code: "PRESENTATION_TEMPLATE_MEDIA_UNAVAILABLE" } };
    const pendingPreview = await templates(sourcePath);
    expect(pendingPreview.statusCode, pendingPreview.body).toBe(409);
    expect(pendingPreview.json()).toMatchObject(unavailable);
    const prematureSave = await templates("", "POST", save);
    expect(prematureSave.statusCode, prematureSave.body).toBe(409);
    expect(prematureSave.json()).toMatchObject(unavailable);

    const asset = repository.mediaAssets.get(mediaId!)!;
    asset.scanStatus = "clean";
    const reviewed = await templates(sourcePath);
    expect(reviewed.statusCode, reviewed.body).toBe(200);
    expect(reviewed.json().draft.blocks[0].scene.nodes).toContainEqual(
      expect.objectContaining({ type: "image", mediaId, altText: expect.any(String) }),
    );
    expect(reviewed.body).not.toContain(asset.objectKey);
    expect((await templates("", "POST", save)).statusCode).toBe(201);
    const style = await templates(`/${save.id}/style`);
    expect(style.statusCode, style.body).toBe(200);
    expect(style.body).not.toContain(mediaId);

    const intent = { requestId: randomUUID(), title: "Next workshop", description: "" };
    const usePath = `/${save.id}/use`;
    asset.scanStatus = "rejected";
    const unavailableTemplate = await templates(`/${save.id}`);
    expect(unavailableTemplate.statusCode, unavailableTemplate.body).toBe(409);
    expect(unavailableTemplate.json()).toMatchObject(unavailable);
    const rejected = await templates(usePath, "POST", intent);
    expect(rejected.statusCode, rejected.body).toBe(409);
    expect(rejected.json()).toMatchObject(unavailable);
    expect(await presentations.listPresentations(workspaceId)).toHaveLength(1);

    asset.scanStatus = "clean";
    const copied = await templates(usePath, "POST", intent);
    expect(copied.statusCode, copied.body).toBe(201);
    expect(
      await presentations.getPresentation(workspaceId, copied.json().presentation.id),
    ).toMatchObject({
      draft: { blocks: reviewed.json().draft.blocks },
    });
    asset.scanStatus = "rejected";
    expect((await templates("", "POST", save)).statusCode).toBe(200);
    const exactRetry = await templates(usePath, "POST", intent);
    expect(exactRetry.statusCode, exactRetry.body).toBe(200);
    expect(exactRetry.json()).toEqual(copied.json());
    expect(await presentations.listPresentations(workspaceId)).toHaveLength(2);
    expect(loadSingleImage).not.toHaveBeenCalled();
  });

  it("rejects scoped media previews after the account or workspace changes", async () => {
    const { app, actor, workspaceId, cookie, repository, mediaId, storage } =
      await templateFixture(true);
    repository.mediaAssets.get(mediaId!)!.scanStatus = "clean";
    const url = `/v1/media/${mediaId}`;
    const correct = { expectedActorId: actor.userId, expectedWorkspaceId: workspaceId };
    const signDownload = vi
      .spyOn(storage, "createDownloadUrl")
      .mockResolvedValue("https://storage.example.test/review-image.png");
    for (const query of [
      { ...correct, expectedActorId: randomUUID() },
      { ...correct, expectedWorkspaceId: randomUUID() },
    ]) {
      const response = await app.inject({
        method: "GET",
        url: `${url}?${new URLSearchParams(query)}`,
        headers: { cookie },
      });
      expect(response.statusCode, response.body).toBe(409);
      expect(response.json().error.code).toBe("PRESENTATION_TEMPLATE_IDENTITY_CHANGED");
    }
    const missingWorkspace = await app.inject({
      method: "GET",
      url: `${url}?expectedActorId=${actor.userId}`,
      headers: { cookie },
    });
    expect(missingWorkspace.statusCode, missingWorkspace.body).toBe(400);
    expect(signDownload).not.toHaveBeenCalled();

    for (const target of [url, `${url}?${new URLSearchParams(correct)}`]) {
      const response = await app.inject({ method: "GET", url: target, headers: { cookie } });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.json().media.id).toBe(mediaId);
    }
  });

  it("lets the owner delete an image retained only by a removed editor's template", async () => {
    const {
      app,
      actor,
      cookie,
      mediaId,
      presentation,
      presentations,
      repository,
      storage,
      workspaceId,
    } = await templateFixture(true);
    repository.mediaAssets.get(mediaId!)!.scanStatus = "clean";
    const editor = await assistanceIdentity(repository);
    await summaryMember(repository, actor, editor, "editor");
    await presentations.savePrivatePresentationTemplate({
      workspaceId,
      actorId: editor.userId,
      id: randomUUID(),
      sourceId: presentation.id,
      sourceRevision: 1,
    });
    await presentations.archivePresentation(workspaceId, presentation.id, true);
    expect(await presentations.deletePresentation(workspaceId, presentation.id)).toBe("deleted");

    const deleteObject = vi.spyOn(storage, "deleteAsset").mockResolvedValue(undefined);
    const deleteImage = () =>
      app.inject({ method: "DELETE", url: `/v1/media/${mediaId}`, headers: { cookie } });
    expect((await deleteImage()).statusCode).toBe(409);
    const removal = await app.inject({
      method: "DELETE",
      url: `/v1/workspace/members/${editor.userId}`,
      headers: { cookie },
    });
    expect(removal.statusCode, removal.body).toBe(204);
    const deleted = await deleteImage();
    expect(deleted.statusCode, deleted.body).toBe(204);
    expect(deleteObject).toHaveBeenCalledOnce();
  });

  it("rejects an outdated draft review or a changed account and workspace", async () => {
    const { templates, presentation, workspaceId } = await templateFixture();
    const staleSource = await templates("", "POST", {
      id: randomUUID(),
      sourceId: presentation.id,
      sourceRevision: 0,
    });
    expect(staleSource.statusCode, staleSource.body).toBe(409);
    expect(staleSource.json().error.code).toBe("PRESENTATION_TEMPLATE_SOURCE_CHANGED");
    const staleScope = await templates("", "GET", undefined, {
      expectedActorId: randomUUID(),
      expectedWorkspaceId: workspaceId,
    });
    expect(staleScope.statusCode, staleScope.body).toBe(409);
    expect(staleScope.json().error.code).toBe("PRESENTATION_TEMPLATE_IDENTITY_CHANGED");
    expect((await templates()).json()).toEqual({ templates: [] });
  });

  it("recovers an accepted template save after authoring is paused", async () => {
    const { templates, presentation, repository, workspaceId, actor } = await templateFixture();
    const save = { id: randomUUID(), sourceId: presentation.id, sourceRevision: 1 };
    const accepted = await templates("", "POST", save);
    expect(accepted.statusCode, accepted.body).toBe(201);

    const platform = createPlatformRepository(repository);
    await platform.saveFeaturePolicy({
      expectedRevision: 0,
      features: { presentations: { enabled: false, plans: ["team"] } },
    });
    const replay = await templates("", "POST", save);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(accepted.json());
    expect((await templates("", "POST", { ...save, sourceRevision: 0 })).statusCode).toBe(409);
    expect((await templates(`/source/${presentation.id}`)).statusCode).toBe(404);
    expect((await templates("", "POST", { ...save, id: randomUUID() })).statusCode).toBe(404);
    expect((await templates()).json().templates).toHaveLength(1);
    repository.workspaceMembers.get(`${workspaceId}:${actor.userId}`)!.role = "viewer";
    expect((await templates("", "POST", save)).statusCode).toBe(403);
  });
});
