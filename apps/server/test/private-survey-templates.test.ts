import { randomUUID } from "node:crypto";
import { MemoryRepository, createSurveyRepository } from "@openround/db";
import type { FastifyInstance } from "fastify";
import { afterEach, expect, it } from "vitest";
import { surveyFixture } from "../../../packages/db/test/support/survey-conformance.js";
import { buildApp } from "../src/app.js";
import { MemorySessionCache } from "../src/cache.js";
import { ConfigSchema } from "../src/config.js";
import { hashToken } from "../src/security.js";

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function fixture() {
  const initialWorkspaceId = randomUUID();
  const repository = new MemoryRepository({
    initialWorkspaceId,
    initialPlan: "team",
  });
  const config = ConfigSchema.parse({
    NODE_ENV: "test",
    ALLOW_IN_MEMORY: "true",
    COMMUNITY_MODE: "true",
    FEATURE_AUDIENCE_SCOPES: "true",
    FEATURE_FEEDBACK_ROOMS: "true",
    FEATURE_SURVEYS: "true",
    CORE_PARITY_WORKSPACE_ALLOWLIST: initialWorkspaceId,
    LOG_LEVEL: "silent",
  });
  const { app: server } = await buildApp(config, { repository, cache: new MemorySessionCache() });
  app = server;
  async function signIn(workspaceId?: string, role: "editor" | "viewer" = "editor") {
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
    const activeWorkspaceId = workspaceId ?? actor.workspaceId;
    if (workspaceId)
      repository.workspaceMembers.set(`${workspaceId}:${actor.userId}`, {
        workspaceId,
        userId: actor.userId,
        role,
        joinedAt: now,
      });
    const token = randomUUID();
    await repository.createCreatorSession({
      id: randomUUID(),
      userId: actor.userId,
      tokenHash: hashToken(token),
      activeWorkspaceId,
      expiresAt: new Date(now.getTime() + 60 * 60_000),
    });
    const headers = { cookie: `${config.COOKIE_NAME}=${token}` };
    const query = new URLSearchParams({
      expectedActorId: actor.userId,
      expectedWorkspaceId: activeWorkspaceId,
    });
    return {
      workspaceId: activeWorkspaceId,
      headers,
      templates: (suffix = "", method: "GET" | "POST" | "DELETE" = "GET", payload?: object) =>
        server.inject({ url: `/v1/survey-templates${suffix}?${query}`, method, headers, payload }),
    };
  }
  const owner = await signIn();
  const surveys = createSurveyRepository(repository);
  const sourceId = randomUUID();
  const draft = surveyFixture();
  await surveys.create(owner.workspaceId, sourceId, draft, randomUUID());
  return { server, owner, signIn, surveys, sourceId, draft };
}

it("keeps a private Survey snapshot and replays the independent draft after template removal", async () => {
  const { owner, signIn, surveys, sourceId, draft } = await fixture();
  const source = await owner.templates(`/source/${sourceId}`);
  expect(source.statusCode, source.body).toBe(200);
  expect(source.headers["cache-control"]).toBe("private, no-store");
  expect(source.json()).toEqual({ sourceRevision: 0, draft });
  const id = randomUUID();
  const request = { id, sourceId, sourceRevision: 0 };
  const saved = await owner.templates("", "POST", request);
  expect(saved.statusCode, saved.body).toBe(201);
  expect(saved.json().template).toMatchObject({ id, title: draft.title, questionCount: 2 });
  expect(await owner.templates("", "POST", request)).toMatchObject({ statusCode: 200 });
  await surveys.save(
    owner.workspaceId,
    sourceId,
    { ...draft, title: "Edited source" },
    0,
    randomUUID(),
  );
  const stale = await owner.templates("", "POST", { ...request, id: randomUUID() });
  expect(stale.statusCode).toBe(409);
  expect(stale.json().error.code).toBe("SURVEY_TEMPLATE_SOURCE_CHANGED");

  const editor = await signIn(owner.workspaceId);
  expect((await editor.templates()).json()).toEqual({ templates: [] });
  expect((await editor.templates(`/${id}`)).statusCode).toBe(404);
  expect((await editor.templates(`/${id}/structure`)).statusCode).toBe(404);
  const outsideWorkspace = await signIn();
  expect((await outsideWorkspace.templates(`/${id}/structure`)).statusCode).toBe(404);
  const viewer = await signIn(owner.workspaceId, "viewer");
  expect((await viewer.templates(`/source/${sourceId}`)).statusCode).toBe(403);
  expect((await viewer.templates(`/${id}/structure`)).statusCode).toBe(403);
  expect((await owner.templates(`/${id}`)).json().template.draft).toEqual(draft);

  const useBody = {
    requestId: randomUUID(),
    title: "Remixed workshop",
    description: "Next cohort",
  };
  expect((await editor.templates(`/${id}/use`, "POST", useBody)).statusCode).toBe(404);
  const used = await owner.templates(`/${id}/use`, "POST", useBody);
  expect(used.statusCode, used.body).toBe(201);
  const remix = await surveys.get(owner.workspaceId, used.json().survey.id);
  expect(remix).toMatchObject({
    status: "draft",
    revision: 0,
    versionId: null,
    publishedRevision: null,
    folderId: null,
    draft: { title: useBody.title, description: useBody.description },
  });
  expect(remix).not.toHaveProperty("provenance");
  expect(remix?.id).not.toBe(sourceId);
  expect(remix?.draft.items[0]?.question.id).not.toBe(draft.items[0]?.question.id);
  expect(remix?.draft.items.map(({ question }) => question.prompt)).toEqual(
    draft.items.map(({ question }) => question.prompt),
  );

  expect((await owner.templates(`/${id}`, "DELETE")).statusCode).toBe(204);
  const retry = await owner.templates(`/${id}/use`, "POST", useBody);
  expect(retry.statusCode, retry.body).toBe(200);
  expect(retry.json()).toEqual(used.json());
  expect(
    (await owner.templates(`/${id}/use`, "POST", { ...useBody, requestId: randomUUID() }))
      .statusCode,
  ).toBe(404);
});

it("requires the authenticated actor and active workspace on private template requests", async () => {
  const { server, owner } = await fixture();
  const response = await server.inject({
    url: `/v1/survey-templates?expectedActorId=${randomUUID()}&expectedWorkspaceId=${owner.workspaceId}`,
    headers: owner.headers,
  });
  expect(response.statusCode, response.body).toBe(409);
  expect(response.json().error.code).toBe("SURVEY_TEMPLATE_IDENTITY_CHANGED");
});
