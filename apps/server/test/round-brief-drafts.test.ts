import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPlatformRepository,
  createRoundBriefJobRepository,
  MemoryRepository,
} from "@openround/db";
import { buildApp } from "../src/app.js";
import { MemorySessionCache } from "../src/cache.js";
import { ConfigSchema } from "../src/config.js";
import { hashToken } from "../src/security.js";

const path = "/v1/authoring/round-brief/drafts";
const approved = {
  title: "Fractions & equivalent forms",
  description: "Compare two expressions of the same fraction.",
};
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  vi.restoreAllMocks();
});

async function fixture(overrides: Record<string, string> = {}) {
  const workspaceId = randomUUID();
  const repository = new MemoryRepository({ initialWorkspaceId: workspaceId, initialPlan: "team" });
  const config = ConfigSchema.parse({
    NODE_ENV: "test",
    ALLOW_IN_MEMORY: "true",
    COMMUNITY_MODE: "false",
    FEATURE_UX_BETA: "true",
    FEATURE_BUILDER_V2: "true",
    UX_BETA_WORKSPACE_ALLOWLIST: workspaceId,
    FEATURE_ROUND_CLIENT_PROTOCOL: "true",
    CORE_PARITY_WORKSPACE_ALLOWLIST: workspaceId,
    LOG_LEVEL: "silent",
    ...overrides,
  });
  const generate = vi.fn();
  const { app: server } = await buildApp(config, {
    repository,
    cache: new MemorySessionCache(),
    authoringAssistant: { providerName: "fixture", modelName: "fixture", generate },
  });
  app = server;

  async function signIn() {
    const now = new Date();
    const tokenHash = randomUUID();
    await repository.createMagicToken({
      id: randomUUID(),
      tokenHash,
      email: `${randomUUID()}@example.test`,
      segment: "workplace",
      policyVersion: "test",
      expiresAt: new Date(now.getTime() + 60_000),
      consumedAt: null,
    });
    const actor = (await repository.consumeMagicToken(tokenHash, now))!;
    const sessionToken = randomUUID();
    await repository.createCreatorSession({
      id: randomUUID(),
      userId: actor.userId,
      tokenHash: hashToken(sessionToken),
      activeWorkspaceId: actor.workspaceId,
      expiresAt: new Date(now.getTime() + 60 * 60_000),
    });
    return { ...actor, headers: { cookie: `${config.COOKIE_NAME}=${sessionToken}` } };
  }

  const owner = await signIn();
  const requestId = randomUUID();
  function submit(
    payload: Record<string, unknown> = {},
    headers: Record<string, string> = owner.headers,
    expectedActorId = owner.userId,
    expectedWorkspaceId = owner.workspaceId,
  ) {
    const query = new URLSearchParams({ expectedActorId, expectedWorkspaceId });
    return server.inject({
      method: "POST",
      url: `${path}?${query}`,
      headers,
      payload: { requestId, ...approved, ...payload },
    });
  }

  async function selectWorkspace(
    actor: typeof owner,
    selectedWorkspaceId: string,
    role: "editor" | "viewer",
  ) {
    repository.workspaceMembers.set(`${selectedWorkspaceId}:${actor.userId}`, {
      workspaceId: selectedWorkspaceId,
      userId: actor.userId,
      role,
      joinedAt: new Date(),
    });
    const selected = await server.inject({
      method: "POST",
      url: `/v1/workspaces/${selectedWorkspaceId}/select`,
      headers: actor.headers,
    });
    expect(selected.statusCode, selected.body).toBe(200);
  }

  return { server, repository, owner, signIn, selectWorkspace, submit, requestId, generate };
}

describe("Approved Round brief draft creation", () => {
  it("creates one ordinary editable draft across concurrent and lost-response retries", async () => {
    const f = await fixture();
    const attempts = await Promise.all([f.submit(), f.submit()]);
    expect(
      attempts.map((response) => response.statusCode).sort(),
      attempts.map((r) => r.body).join("\n"),
    ).toEqual([200, 201]);
    const result = attempts[0].json();
    expect(result).toEqual({ quiz: { id: expect.any(String) } });
    expect(attempts[1].json()).toEqual(result);
    expect(attempts[0].headers["cache-control"]).toBe("private, no-store");
    const id: string = result.quiz.id;
    const quizUrl = `/v1/quizzes/${id}`;
    const read = await f.server.inject({ url: quizUrl, headers: f.owner.headers });
    expect(read.statusCode, read.body).toBe(200);
    const draft = {
      ...approved,
      questions: [],
      category: "general",
      experiencePreset: { id: "pops", version: 1 },
    };
    expect(read.json()).toMatchObject({
      quiz: {
        ...approved,
        workspaceId: f.owner.workspaceId,
        lastEditedBy: f.owner.userId,
        status: "draft",
        draftRevision: 0,
        publishedDraftRevision: null,
        folderId: null,
        tags: [],
        draft,
      },
      currentVersion: null,
    });
    expect(read.json().quiz.draft).toEqual(draft);
    const editedTitle = "Edited in the normal Round editor";
    const edited = await f.server.inject({
      method: "PATCH",
      url: quizUrl,
      headers: f.owner.headers,
      payload: { ...draft, title: editedTitle },
    });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.json().quiz.draft).toEqual({ ...draft, title: editedTitle });

    const retry = await f.submit();
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json()).toEqual(result);
    const library = await f.server.inject({ url: "/v1/quizzes", headers: f.owner.headers });
    expect(library.json().quizzes).toMatchObject([{ id, title: editedTitle }]);
    expect(await f.repository.listSessionIds(f.owner.workspaceId)).toEqual([]);
    expect(await f.repository.listAuthoringJobs(f.owner.workspaceId, 10)).toEqual([]);
    expect(
      await createRoundBriefJobRepository(f.repository).get(
        {
          id: f.requestId,
          actorId: f.owner.userId,
          workspaceId: f.owner.workspaceId,
        },
        new Date(),
      ),
    ).toBeNull();
    expect(f.generate).not.toHaveBeenCalled();
  });

  it("accepts an empty description and rejects an altered or archived confirmation", async () => {
    const f = await fixture();
    const created = await f.submit({ description: "" });
    expect(created.statusCode, created.body).toBe(201);
    const id: string = created.json().quiz.id;
    expect(await f.repository.getQuiz(f.owner.workspaceId, id)).toMatchObject({ description: "" });
    const conflict = await f.submit({ description: "A differently approved objective" });
    expect(conflict.statusCode, conflict.body).toBe(409);
    expect(conflict.json().error.code).toBe("IDEMPOTENCY_CONFLICT");

    const archived = await f.server.inject({
      method: "POST",
      url: `/v1/quizzes/${id}/archive`,
      headers: f.owner.headers,
      payload: { archived: true },
    });
    expect(archived.statusCode, archived.body).toBe(200);
    const replay = await f.submit({ description: "" });
    expect(replay.statusCode, replay.body).toBe(410);
    expect(replay.json().error.code).toBe("ROUND_BRIEF_DRAFT_TARGET_UNAVAILABLE");
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual([]);
    expect(await f.repository.listQuizzes(f.owner.workspaceId, true)).toMatchObject([{ id }]);
  });

  it("recovers a committed draft after the builder beta is disabled", async () => {
    const f = await fixture();
    const created = await f.submit();
    expect(created.statusCode, created.body).toBe(201);
    const platform = createPlatformRepository(f.repository);
    await platform.saveFeaturePolicy({
      expectedRevision: 0,
      features: {
        builderV2: { enabled: true, plans: ["team"] },
        uxBeta: { enabled: false, plans: ["team"] },
      },
    });

    const retried = await f.submit();
    expect(retried.statusCode, retried.body).toBe(200);
    expect(retried.json()).toEqual(created.json());
    const fresh = await f.submit({ requestId: randomUUID() });
    expect(fresh.statusCode, fresh.body).toBe(404);
    const changed = await f.submit({ title: "A different Round" });
    expect(changed.statusCode, changed.body).toBe(409);

    await platform.updateWorkspaceStatus(f.owner.workspaceId, "suspended");
    const suspended = await f.submit();
    expect(suspended.statusCode, suspended.body).toBe(404);
    await platform.updateWorkspaceStatus(f.owner.workspaceId, "active");
    const organization = await platform.getOrganizationForWorkspace(f.owner.workspaceId);
    await platform.updateOrganizationStatus(organization!.id, "suspended");
    const restricted = await f.submit();
    expect(restricted.statusCode, restricted.body).toBe(404);
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toHaveLength(1);
  });

  it("rolls back the draft and receipt when the creation audit fails", async () => {
    const f = await fixture();
    vi.spyOn(f.repository, "recordAudit").mockRejectedValueOnce(new Error("Audit write failed"));
    const failed = await f.submit();
    expect(failed.statusCode, failed.body).toBe(500);
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual([]);
    const creationAudits = async () =>
      (await f.repository.listAuditEvents(f.owner.workspaceId, null, 10)).filter(
        ({ action }) => action === "quiz.create",
      );
    expect(await creationAudits()).toEqual([]);

    const created = await f.submit();
    expect(created.statusCode, created.body).toBe(201);
    const { quiz } = created.json();
    expect((await f.submit()).json()).toEqual({ quiz });
    expect(await creationAudits()).toEqual([
      expect.objectContaining({
        actorId: f.owner.userId,
        targetId: quiz.id,
        metadata: { source: "round_brief" },
      }),
    ]);
  });

  it("rejects unapproved fields and missing or invalid confirmation data", async () => {
    const f = await fixture();
    for (const payload of [
      { prompt: "Original creator prompt" },
      { history: {} },
      { excerpts: [] },
      { brief: {} },
      { title: " " },
      { title: "Embedded\u0000null" },
      { description: "Unpaired surrogate \uD800" },
      { description: "x".repeat(401) },
      { description: undefined },
      { requestId: "absent" },
    ]) {
      const response = await f.submit(payload);
      expect(response.statusCode, response.body).toBe(400);
      expect(response.json().error.code).toBe("VALIDATION_ERROR");
    }
    const noIdentity = await f.server.inject({
      method: "POST",
      url: path,
      headers: f.owner.headers,
      payload: { requestId: f.requestId, ...approved },
    });
    expect(noIdentity.statusCode, noIdentity.body).toBe(400);
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual([]);
  });

  it("requires the reviewed actor and their active workspace with edit access", async () => {
    const f = await fixture();
    const other = await f.signIn();
    await f.selectWorkspace(other, f.owner.workspaceId, "editor");
    expect((await f.submit({}, {})).statusCode).toBe(401);
    const wrongActor = await f.submit({}, other.headers);
    expect(wrongActor.statusCode, wrongActor.body).toBe(409);
    expect(wrongActor.json().error.code).toBe("ROUND_BRIEF_IDENTITY_CHANGED");

    await f.selectWorkspace(f.owner, other.workspaceId, "editor");
    const wrongWorkspace = await f.submit();
    expect(wrongWorkspace.statusCode, wrongWorkspace.body).toBe(409);
    expect(wrongWorkspace.json().error.code).toBe("ROUND_BRIEF_IDENTITY_CHANGED");

    await f.selectWorkspace(other, f.owner.workspaceId, "viewer");
    const viewer = await f.submit({}, other.headers, other.userId);
    expect(viewer.statusCode, viewer.body).toBe(403);
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual([]);
    expect(await f.repository.listQuizzes(other.workspaceId)).toEqual([]);
    await f.selectWorkspace(other, f.owner.workspaceId, "editor");
    const editor = await f.submit({}, other.headers, other.userId);
    expect(editor.statusCode, editor.body).toBe(201);
  });

  it("blocks creation when the builder beta, workspace, or organization is unavailable", async () => {
    const f = await fixture({ FEATURE_BUILDER_V2: "false" });
    const platform = createPlatformRepository(f.repository);
    const organization = await platform.getOrganizationForWorkspace(f.owner.workspaceId);
    const expectUnavailable = async () => {
      const response = await f.submit();
      expect(response.statusCode, response.body).toBe(404);
      expect(response.json().error.code).toBe("ROUND_BRIEF_DRAFT_UNAVAILABLE");
    };
    await expectUnavailable();
    const betaDisabled = await platform.saveFeaturePolicy({
      expectedRevision: 0,
      features: {
        builderV2: { enabled: true, plans: ["team"] },
        uxBeta: { enabled: false, plans: ["team"] },
      },
    });
    await expectUnavailable();
    await platform.saveFeaturePolicy({
      expectedRevision: betaDisabled.revision,
      features: {
        builderV2: { enabled: true, plans: ["team"] },
        uxBeta: { enabled: true, plans: ["team"] },
      },
    });
    await platform.updateWorkspaceStatus(f.owner.workspaceId, "suspended");
    await expectUnavailable();
    await platform.updateWorkspaceStatus(f.owner.workspaceId, "active");
    await platform.updateOrganizationStatus(organization!.id, "suspended");
    await expectUnavailable();
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual([]);
    await platform.updateOrganizationStatus(organization!.id, "active");
    const restored = await f.submit();
    expect(restored.statusCode, restored.body).toBe(201);
  });

  it("rejects a workspace suspended after the request's availability check", async () => {
    const f = await fixture();
    const platform = createPlatformRepository(f.repository);
    const create = f.repository.createImportedQuiz.bind(f.repository);
    vi.spyOn(f.repository, "createImportedQuiz").mockImplementationOnce(async (...args) => {
      await platform.updateWorkspaceStatus(f.owner.workspaceId, "suspended");
      return create(...args);
    });
    const response = await f.submit();
    expect(response.statusCode, response.body).toBe(404);
    expect(response.json().error.code).toBe("ROUND_BRIEF_DRAFT_UNAVAILABLE");
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual([]);
    await platform.updateWorkspaceStatus(f.owner.workspaceId, "active");
    expect((await f.submit()).statusCode).toBe(201);
  });

  it("does not replay a structured Round import that used the same request ID", async () => {
    const f = await fixture();
    const input = {
      format: "bulk",
      encoding: "text",
      data: "Review the procedure\n* Complete the check\n- Skip the check",
      title: approved.title,
    };
    const preview = await f.server.inject({
      method: "POST",
      url: "/v1/quizzes/import/preview",
      headers: f.owner.headers,
      payload: input,
    });
    expect(preview.statusCode, preview.body).toBe(200);
    const { creationContext, previewFingerprint } = preview.json();
    const imported = await f.server.inject({
      method: "POST",
      url: "/v1/quizzes/import/confirm",
      headers: f.owner.headers,
      payload: { ...input, creationContext, previewFingerprint, idempotencyKey: f.requestId },
    });
    expect(imported.statusCode, imported.body).toBe(201);
    const response = await f.submit();
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json().error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toMatchObject([
      { id: imported.json().quiz.id },
    ]);
  });
});
