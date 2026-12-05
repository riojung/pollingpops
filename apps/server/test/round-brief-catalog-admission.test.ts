import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  roundBriefCatalogRefs,
  type RoundBrief,
  type RoundBriefInputs,
  type RoundBriefJob,
} from "@openround/contracts";
import { createRoundBriefJobRepository, MemoryRepository } from "@openround/db";
import { buildApp } from "../src/app.js";
import { MemorySessionCache } from "../src/cache.js";
import { ConfigSchema } from "../src/config.js";
import { signInFromVerificationResponse } from "./support/email-auth.js";

const path = "/v1/authoring/round-brief/generation";
const prompt = "Plan a group reflection";
const language = "en-CA";
const brief: RoundBrief = {
  title: "Workshop retrospective",
  audience: "Workshop participants",
  durationMinutes: 15,
  language,
  style: "Discussion",
  objective: "Identify one improvement for next time.",
  assumptions: ["Participants attended the workshop."],
};

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function fixture() {
  const workspaceId = randomUUID();
  const repository = new MemoryRepository({ initialWorkspaceId: workspaceId });
  const provider = vi.fn<typeof fetch>().mockRejectedValue(new Error("Unexpected provider call"));
  vi.stubGlobal("fetch", provider);
  const { app: server } = await buildApp(
    ConfigSchema.parse({
      NODE_ENV: "test",
      OPENROUND_DEPLOYMENT_ENVIRONMENT: "development",
      ALLOW_IN_MEMORY: "true",
      COMMUNITY_MODE: "false",
      ROUND_BRIEF_LOCAL_GENERATION: "true",
      AUTHORING_AI_MODE: "openai_compatible",
      AUTHORING_AI_ENDPOINT: "http://127.0.0.1:11434/v1/chat/completions",
      AUTHORING_AI_MODEL: "qwen3:8b",
      AUTHORING_AI_PROVIDER_NAME: "ollama",
      FEATURE_UX_BETA: "true",
      FEATURE_BUILDER_V2: "true",
      UX_BETA_WORKSPACE_ALLOWLIST: workspaceId,
      LOG_LEVEL: "silent",
    }),
    {
      repository,
      cache: new MemorySessionCache(),
      mailer: {
        sendAccountVerification: vi.fn().mockResolvedValue(undefined),
        sendSignInPin: vi.fn().mockResolvedValue(undefined),
        sendWorkspaceInvitation: vi.fn().mockResolvedValue(undefined),
      },
    },
  );
  app = server;
  const email = "round-brief-catalog-owner@example.com";
  const registration = await server.inject({
    method: "POST",
    url: "/v1/auth/magic-link",
    payload: { email, segment: "workplace", acceptPolicies: true },
  });
  const signedIn = await signInFromVerificationResponse(server, registration, email);
  const headers = { cookie: String(signedIn.headers["set-cookie"]).split(";")[0]! };
  const me = await server.inject({ url: "/v1/auth/me", headers });
  const { creator } = me.json<{ creator: { userId: string; workspaceId: string } }>();
  expect(creator.workspaceId).toBe(workspaceId);
  const query = new URLSearchParams({
    expectedActorId: creator.userId,
    expectedWorkspaceId: workspaceId,
  });
  const draft = {
    title: "Private Library title",
    description: "Private Library notes",
    questions: [],
  };
  const round = await repository.createQuiz({
    id: randomUUID(),
    workspaceId,
    title: draft.title,
    description: draft.description,
    draft,
    status: "draft",
    currentVersionId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const review = async () => {
    const resolved = await server.inject({
      method: "POST",
      url: "/v1/authoring/round-brief/inputs",
      headers,
      payload: {
        mode: "resolve",
        actorId: creator.userId,
        workspaceId,
        roundId: round.id,
        starter: { id: "team-retrospective", locale: "fr-FR" },
      },
    });
    expect(resolved.statusCode, resolved.body).toBe(200);
    return resolved.json<RoundBriefInputs>();
  };
  const submit = (input: Record<string, unknown>) =>
    server.inject({
      method: "POST",
      url: `${path}?${query}`,
      headers,
      payload: { requestId: randomUUID(), prompt, language, excerpts: [], ...input },
    });
  const jobs = createRoundBriefJobRepository(repository);
  const claim = () => jobs.claim(new Date(), new Date(Date.now() + 60_000));
  const job = (id: string) => server.inject({ url: `${path}/${id}?${query}`, headers });

  return { workspaceId, repository, provider, round, review, submit, job, claim, jobs };
}

describe("Round brief catalog admission", () => {
  it("queues only verified refs and leaves stale submissions without an admission", async () => {
    const f = await fixture();
    const original = roundBriefCatalogRefs(await f.review())!;
    await f.repository.updateQuiz(f.workspaceId, f.round.id, {
      ...f.round.draft,
      description: "Changed notes",
    });
    const requestId = randomUUID();
    for (const catalog of [
      original,
      { round: { ...original.round!, id: randomUUID() } },
      { starter: { ...original.starter!, contentVersion: "stale-version" } },
      { starter: { ...original.starter!, digest: "0".repeat(64) } },
    ]) {
      const response = await f.submit({ requestId, catalog });
      expect(response.statusCode, response.body).toBe(422);
      expect(response.headers["cache-control"]).toBe("private, no-store");
      expect(response.json()).toHaveProperty("error.code", "ROUND_BRIEF_CATALOG_STALE");
      expect(response.body).not.toContain(f.round.title);
      expect(await f.claim()).toBeNull();
    }

    const catalog = roundBriefCatalogRefs(await f.review())!;
    const admitted = await f.submit({ requestId, catalog });
    expect(admitted.statusCode, admitted.body).toBe(202);
    expect(admitted.json()).toEqual({
      id: requestId,
      status: "pending",
      expiresAt: expect.any(String),
    });
    expect((await f.claim())?.payload).toEqual({ prompt, language, excerpts: [], catalog });
    expect(f.provider).not.toHaveBeenCalled();
  });

  it("binds previous private context to the exact catalog selection", async () => {
    const f = await fixture();
    const reviewed = await f.review();
    const catalog = roundBriefCatalogRefs(reviewed)!;
    const admitted = await f.submit({ catalog });
    expect(admitted.statusCode, admitted.body).toBe(202);
    const claim = (await f.claim())!;
    expect(
      await f.jobs.beginDispatch(claim, () => new Date(), {
        featurePolicyRevision: 0,
        catalog: reviewed,
      }),
    ).toBeTruthy();
    expect(await f.jobs.complete(claim, { brief, summary: [] }, new Date())).toBe(true);
    const ready = (await f.job(claim.id)).json<RoundBriefJob>();
    expect(ready.result?.historyReceipt).toBeTruthy();

    const history = { prompt, brief, receipt: ready.result?.historyReceipt };
    const revision = { prompt: "Make this a ten-minute activity", history };
    for (const selection of [undefined, { starter: catalog.starter }, { round: catalog.round }]) {
      const response = await f.submit({ ...revision, catalog: selection });
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toHaveProperty("error.code", "ROUND_BRIEF_HISTORY_STALE");
      expect(await f.claim()).toBeNull();
    }

    await f.repository.updateQuiz(f.workspaceId, f.round.id, {
      ...f.round.draft,
      description: "Changed notes",
    });
    const stale = await f.submit({ ...revision, catalog });
    expect(stale.statusCode, stale.body).toBe(422);
    expect(stale.json()).toHaveProperty("error.code", "ROUND_BRIEF_CATALOG_STALE");
    const changed = await f.submit({
      ...revision,
      catalog: roundBriefCatalogRefs(await f.review()),
    });
    expect(changed.statusCode, changed.body).toBe(422);
    expect(changed.json()).toHaveProperty("error.code", "ROUND_BRIEF_HISTORY_STALE");
    expect(await f.claim()).toBeNull();
    expect(f.provider).not.toHaveBeenCalled();
  });
});
