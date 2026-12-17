import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { MemoryRepository } from "@openround/db";
import { afterEach, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { MemorySessionCache } from "../src/cache.js";
import { ConfigSchema } from "../src/config.js";
import { hashToken } from "../src/security.js";

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
  vi.restoreAllMocks();
});

async function fixture(title = "Fraction checkpoint") {
  const initialWorkspaceId = randomUUID();
  const repository = new MemoryRepository({ initialWorkspaceId, initialPlan: "team" });
  const config = ConfigSchema.parse({
    NODE_ENV: "test",
    ALLOW_IN_MEMORY: "true",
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
    if (workspaceId) {
      repository.workspaceMembers.set(`${activeWorkspaceId}:${actor.userId}`, {
        workspaceId: activeWorkspaceId,
        userId: actor.userId,
        role,
        joinedAt: now,
      });
    }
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
      ...actor,
      workspaceId: activeWorkspaceId,
      templates: (suffix = "", method: "GET" | "POST" | "DELETE" = "GET", payload?: object) =>
        server.inject({ url: `/v1/round-templates${suffix}?${query}`, method, headers, payload }),
    };
  }

  const owner = await signIn();
  const sourceId = randomUUID();
  const recheckId = randomUUID();
  const prompt = "Which fraction equals one half?";
  const question = {
    id: randomUUID(),
    type: "single_select" as const,
    prompt,
    purpose: "diagnostic" as const,
    timeLimitSeconds: 20,
    basePoints: 500,
    explanation: "Two fourths reduce to one half.",
    mediaId: null,
    mediaAlt: null,
    linkedRecheckQuestionId: recheckId,
    sourceCitations: [
      {
        sourceName: "Private workbook",
        sourceDigest: "a".repeat(64),
        locator: "Page 1",
        excerpt: "Only the source Round keeps this excerpt.",
      },
    ],
    choices: [
      { id: randomUUID(), label: "2/4", isCorrect: true },
      { id: randomUUID(), label: "1/4", isCorrect: false },
    ],
  };
  const draft = {
    title,
    description: "Compare equivalent fractions.",
    questions: [
      question,
      {
        ...question,
        id: recheckId,
        prompt: "Which representation puts one half on a number line?",
        delivery: "recheck" as const,
        linkedRecheckQuestionId: null,
      },
    ],
  };
  await repository.createQuiz({
    id: sourceId,
    workspaceId: owner.workspaceId,
    title: draft.title,
    description: draft.description,
    status: "draft",
    currentVersionId: null,
    draft,
    lastEditedBy: owner.userId,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return { repository, owner, sourceId, draft, question, signIn };
}

it("saves a reviewed private template and replays an independent Round remix", async () => {
  const { owner, repository, sourceId, draft, question } = await fixture();
  const preview = await owner.templates(`/source/${sourceId}`);
  expect(preview.statusCode, preview.body).toBe(200);
  expect(preview.headers["cache-control"]).toBe("private, no-store");
  const reviewed = preview.json();
  expect(reviewed.draft.questions[0]).toMatchObject({
    prompt: question.prompt,
    linkedRecheckQuestionId: draft.questions[1]!.id,
  });
  expect(preview.body).not.toContain("Private workbook");
  expect((await owner.templates()).json()).toEqual({ templates: [] });

  const id = randomUUID();
  const save = { id, sourceId, sourceRevision: reviewed.sourceRevision };
  const saved = await owner.templates("", "POST", save);
  expect(saved.statusCode, saved.body).toBe(201);
  expect((await owner.templates("", "POST", save)).statusCode).toBe(200);
  expect((await owner.templates()).json().templates).toMatchObject([
    { id, title: draft.title, questionCount: 2 },
  ]);
  await repository.updateQuiz(owner.workspaceId, sourceId, { ...draft, title: "New source title" });
  const stale = await owner.templates("", "POST", { ...save, id: randomUUID() });
  expect(stale.statusCode, stale.body).toBe(409);
  const snapshot = await owner.templates(`/${id}`);
  expect(snapshot.json().template.draft).toEqual(reviewed.draft);

  const use = {
    requestId: randomUUID(),
    title: "Fractions & their equivalents",
    description: "Compare the diagrams.\nThen try the recheck.",
  };
  const attempts = await Promise.all([
    owner.templates(`/${id}/use`, "POST", use),
    owner.templates(`/${id}/use`, "POST", use),
  ]);
  expect(attempts.map(({ statusCode }) => statusCode).sort(), attempts[0].body).toEqual([200, 201]);
  const copyId = attempts[0].json().quiz.id;
  expect(attempts[1].json().quiz.id).toBe(copyId);
  expect(copyId).not.toBe(sourceId);
  const copy = await repository.getQuiz(owner.workspaceId, copyId);
  expect(copy).toMatchObject({
    title: use.title,
    description: use.description,
    status: "draft",
    currentVersionId: null,
    folderId: null,
    tags: [],
    draft: { ...reviewed.draft, title: use.title, description: use.description },
  });
  expect(copy?.draft.questions[0]?.sourceCitations).toBeUndefined();
  expect(
    (await owner.templates(`/${id}/use`, "POST", { ...use, title: "Different" })).statusCode,
  ).toBe(409);
  expect((await owner.templates(`/${id}`, "DELETE")).statusCode).toBe(204);
  expect((await owner.templates(`/${id}/use`, "POST", use)).json().quiz.id).toBe(copyId);
  expect(
    (await owner.templates(`/${id}/use`, "POST", { ...use, requestId: randomUUID() })).statusCode,
  ).toBe(404);
});

it("reuses a saved template with a literal angle-bracket title", async () => {
  const title = "<button>";
  const { owner, repository, sourceId } = await fixture(title);
  const id = randomUUID();
  const saved = await owner.templates("", "POST", { id, sourceId, sourceRevision: 0 });
  expect(saved.statusCode, saved.body).toBe(201);

  const detail = await owner.templates(`/${id}`);
  expect(detail.statusCode, detail.body).toBe(200);
  const { draft } = detail.json().template;
  expect(draft.title).toBe(title);
  const use = { requestId: randomUUID(), title: draft.title, description: draft.description };
  const blank = await owner.templates(`/${id}/use`, "POST", { ...use, title: "  " });
  expect(blank.statusCode, blank.body).toBe(400);
  const reused = await owner.templates(`/${id}/use`, "POST", use);
  expect(reused.statusCode, reused.body).toBe(201);
  const copy = await repository.getQuiz(owner.workspaceId, reused.json().quiz.id);
  expect(copy).toMatchObject({ title, draft: { title } });
});

it("keeps templates private from other workspace editors and rejects downgraded owners", async () => {
  const { owner, repository, sourceId, signIn } = await fixture();
  const other = await signIn(owner.workspaceId);
  const id = randomUUID();
  const saved = await owner.templates("", "POST", { id, sourceId, sourceRevision: 0 });
  expect(saved.statusCode, saved.body).toBe(201);
  expect((await other.templates()).json()).toEqual({ templates: [] });
  expect((await other.templates(`/${id}`)).statusCode).toBe(404);
  expect((await other.templates(`/${id}`, "DELETE")).statusCode).toBe(404);
  const use = { requestId: randomUUID(), title: "Follow-up on fractions", description: "" };
  expect((await other.templates(`/${id}/use`, "POST", use)).statusCode).toBe(404);

  const membership = repository.workspaceMembers.get(`${owner.workspaceId}:${owner.userId}`)!;
  membership.role = "viewer";
  expect((await owner.templates(`/${id}`)).statusCode).toBe(403);
  expect((await owner.templates(`/${id}/use`, "POST", use)).statusCode).toBe(403);
});

it("recovers a remix that commits just before another tab removes the template", async () => {
  const { owner, repository, sourceId } = await fixture();
  const id = randomUUID();
  const saved = await owner.templates("", "POST", { id, sourceId, sourceRevision: 0 });
  expect(saved.statusCode, saved.body).toBe(201);
  const use = { requestId: randomUUID(), title: "Fraction warm-up", description: "" };
  const retry = () => owner.templates(`/${id}/use`, "POST", use);
  let committedId: string | undefined;
  vi.spyOn(repository, "getPrivateRoundTemplate").mockImplementationOnce(async () => {
    const committed = await retry();
    expect(committed.statusCode, committed.body).toBe(201);
    committedId = committed.json().quiz.id;
    expect((await owner.templates(`/${id}`, "DELETE")).statusCode).toBe(204);
    return null;
  });
  const recovered = await retry();
  expect(recovered.statusCode, recovered.body).toBe(200);
  expect(recovered.json().quiz.id).toBe(committedId);
});
