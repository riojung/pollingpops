import { randomUUID } from "node:crypto";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPlatformRepository, MemoryRepository } from "@openround/db";
import { buildApp } from "../src/app.js";
import { MemorySessionCache } from "../src/cache.js";
import { ConfigSchema } from "../src/config.js";
import { requestPinAndSignIn, signInFromVerificationResponse } from "./support/email-auth.js";

const url = "/v1/authoring/round-brief/inputs";
const starter = { id: "team-retrospective", locale: "fr-FR" };
let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function cookieHeader(response: LightMyRequestResponse) {
  return { cookie: String(response.headers["set-cookie"]).split(";")[0]! };
}

async function fixture() {
  const workspaceId = randomUUID();
  const repository = new MemoryRepository({ initialWorkspaceId: workspaceId });
  const generate = vi.fn();
  const built = await buildApp(
    ConfigSchema.parse({
      NODE_ENV: "test",
      ALLOW_IN_MEMORY: "true",
      COMMUNITY_MODE: "false",
      FEATURE_UX_BETA: "true",
      FEATURE_BUILDER_V2: "true",
      UX_BETA_WORKSPACE_ALLOWLIST: workspaceId,
      LOG_LEVEL: "silent",
    }),
    {
      repository,
      cache: new MemorySessionCache(),
      authoringAssistant: { providerName: "fixture", modelName: "fixture", generate },
    },
  );
  app = built.app;
  const server = built.app;
  const signIn = async (email: string) => {
    const registration = await server.inject({
      method: "POST",
      url: "/v1/auth/magic-link",
      payload: { email, segment: "workplace", acceptPolicies: true },
    });
    const response = await signInFromVerificationResponse(server, registration, email);
    return authenticate(response);
  };
  async function authenticate(response: LightMyRequestResponse) {
    const headers = cookieHeader(response);
    const result = await server.inject({ url: "/v1/auth/me", headers });
    expect(result.statusCode, result.body).toBe(200);
    const creator = result.json<{ creator: { userId: string; workspaceId: string } }>().creator;
    return { headers, actorId: creator.userId, workspaceId: creator.workspaceId };
  }
  const owner = await signIn("brief-owner@example.com");
  expect(owner.workspaceId).toBe(workspaceId);
  const round = await repository.createQuiz({
    id: randomUUID(),
    workspaceId,
    title: "A private Round",
    description: "An approved lesson description.",
    draft: {
      title: "A private Round",
      description: "An approved lesson description.",
      questions: [
        {
          id: randomUUID(),
          type: "numeric",
          prompt: "PRIVATE_CHECKPOINT",
          explanation: "PRIVATE_EXPLANATION",
          correctValue: "91827",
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
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const member = async () => {
    const email = "brief-editor@example.com";
    const invited = await server.inject({
      method: "POST",
      url: "/v1/workspace/invitations",
      headers: owner.headers,
      payload: { email, role: "editor" },
    });
    expect(invited.statusCode, invited.body).toBe(201);
    const token = new URL(invited.json().debugUrl).searchParams.get("token");
    const accepted = await server.inject({
      method: "POST",
      url: "/v1/invitations/accept",
      payload: { token, acceptPolicies: true },
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    return authenticate(await requestPinAndSignIn(server, email));
  };
  const send = (input: Record<string, unknown>, actor = owner) =>
    server.inject({
      method: "POST",
      url,
      headers: actor.headers,
      payload: { actorId: actor.actorId, workspaceId: actor.workspaceId, ...input },
    });
  return { server, repository, owner, round, generate, signIn, member, send };
}

describe("Round brief input review", () => {
  it("returns and re-verifies the exact bounded projections without jobs, provider work or artifact writes", async () => {
    const f = await fixture();
    const before = await f.repository.listQuizzes(f.owner.workspaceId);
    const response = await f.send({ mode: "resolve", roundId: f.round.id, starter });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    const reviewed = response.json();
    const starters = await f.server.inject({
      url: `/v1/starters?locale=${starter.locale}`,
      headers: f.owner.headers,
    });
    expect(starters.statusCode, starters.body).toBe(200);
    const catalog = starters.json();
    const summary = catalog.starters.find(
      (candidate: { id: string }) => candidate.id === starter.id,
    );
    expect(reviewed).toEqual({
      round: {
        ref: {
          id: f.round.id,
          revision: f.round.draftRevision,
          digest: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
        title: f.round.draft.title,
        description: f.round.draft.description,
      },
      starter: {
        ref: {
          ...starter,
          contentVersion: catalog.contentVersion,
          digest: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
        title: summary.title,
        description: summary.description,
        audience: summary.guide.audience,
        durationMinutes: summary.guide.minutes,
      },
    });
    expect(response.body).not.toMatch(/PRIVATE_CHECKPOINT|PRIVATE_EXPLANATION|91827|facilitation/);
    const refs = { mode: "verify", round: reviewed.round.ref, starter: reviewed.starter.ref };
    for (let attempt = 0; attempt < 2; attempt++) {
      const verified = await f.send(refs);
      expect(verified.statusCode, verified.body).toBe(200);
      expect(verified.headers["cache-control"]).toBe("private, no-store");
      expect(verified.json()).toEqual(reviewed);
    }
    expect(await f.repository.listQuizzes(f.owner.workspaceId)).toEqual(before);
    expect(await f.repository.listAuthoringJobs(f.owner.workspaceId, 10)).toEqual([]);
    expect(f.generate).not.toHaveBeenCalled();
  });

  it("rejects stale revisions, altered digests and catalog versions, archived or deleted Rounds, and cross-workspace IDs", async () => {
    const f = await fixture();
    const resolved = await f.send({ mode: "resolve", roundId: f.round.id, starter });
    expect(resolved.statusCode, resolved.body).toBe(200);
    const reviewed = resolved.json();
    for (const refs of [
      { round: { ...reviewed.round.ref, digest: "0".repeat(64) } },
      { starter: { ...reviewed.starter.ref, locale: "en-CA" } },
      { starter: { ...reviewed.starter.ref, contentVersion: "stale" } },
      { starter: { ...reviewed.starter.ref, digest: "0".repeat(64) } },
    ]) {
      const stale = await f.send({ mode: "verify", ...refs });
      expect(stale.statusCode, stale.body).toBe(409);
      expect(stale.json()).not.toHaveProperty("round");
      expect(stale.json()).not.toHaveProperty("starter");
    }

    // A change to a field outside the projection still invalidates the reviewed draft revision.
    const draft = { ...f.round.draft, questions: [] };
    await f.repository.updateQuiz(f.owner.workspaceId, f.round.id, draft);
    const changed = await f.send({
      mode: "verify",
      round: reviewed.round.ref,
      starter: reviewed.starter.ref,
    });
    expect(changed.statusCode, changed.body).toBe(409);
    expect(changed.json()).not.toHaveProperty("starter");
    const refreshed = await f.send({ mode: "resolve", roundId: f.round.id });
    expect(refreshed.statusCode, refreshed.body).toBe(200);
    expect(refreshed.json().round.ref.revision).toBeGreaterThan(reviewed.round.ref.revision);

    const foreign = await f.signIn("brief-foreign@example.com");
    expect(foreign.workspaceId).not.toBe(f.owner.workspaceId);
    const foreignRound = await f.repository.createQuiz({
      ...f.round,
      id: randomUUID(),
      workspaceId: foreign.workspaceId,
    });
    const foreignRead = await f.send({ mode: "resolve", roundId: foreignRound.id });
    expect(foreignRead.statusCode, foreignRead.body).toBe(404);
    expect(foreignRead.body).not.toContain(f.round.draft.title);

    const unnamedRound = await f.repository.createQuiz({
      ...f.round,
      id: randomUUID(),
      draft: { title: "", description: f.round.description, questions: [] },
    });
    const unnamedRead = await f.send({ mode: "resolve", roundId: unnamedRound.id });
    expect(unnamedRead.statusCode, unnamedRead.body).toBe(404);
    expect(unnamedRead.body).not.toContain(f.round.draft.description);

    await f.repository.archiveQuiz(f.owner.workspaceId, f.round.id, true);
    const refs = { mode: "verify", round: refreshed.json().round.ref };
    const archived = await f.send(refs);
    expect(archived.statusCode, archived.body).toBe(404);
    expect(await f.repository.deleteQuiz(f.owner.workspaceId, f.round.id)).toBe("deleted");
    const deleted = await f.send(refs);
    expect(deleted.statusCode, deleted.body).toBe(404);
    expect(deleted.body).not.toContain(f.round.draft.description);
  });

  it("rechecks current access, feature policy, and expected identity on every request", async () => {
    const f = await fixture();
    const choice = { mode: "resolve", roundId: f.round.id };
    const unauthenticated = await f.server.inject({ method: "POST", url, payload: choice });
    expect(unauthenticated.statusCode).toBe(401);
    for (const identity of [{ actorId: randomUUID() }, { workspaceId: randomUUID() }]) {
      const mismatch = await f.send({ ...choice, ...identity });
      expect(mismatch.statusCode, mismatch.body).toBe(409);
      expect(mismatch.body).not.toContain(f.round.draft.title);
    }
    const editor = await f.member();
    const resolved = await f.send(choice, editor);
    expect(resolved.statusCode, resolved.body).toBe(200);
    const refs = { mode: "verify", round: resolved.json().round.ref };
    await f.repository.updateWorkspaceMemberRole(f.owner.workspaceId, editor.actorId, "viewer");
    const demoted = await f.send(refs, editor);
    expect(demoted.statusCode, demoted.body).toBe(403);
    expect(demoted.body).not.toContain(f.round.draft.title);

    const platform = createPlatformRepository(f.repository);
    const saved = await platform.saveFeaturePolicy({
      expectedRevision: 0,
      features: { builderV2: { enabled: false, plans: [] } },
    });
    const paused = await f.send(refs);
    expect(paused.statusCode, paused.body).toBe(404);
    const uxDisabled = await platform.saveFeaturePolicy({
      expectedRevision: saved.revision,
      features: {
        builderV2: { enabled: true, plans: ["free", "pro", "team"] },
        uxBeta: { enabled: false, plans: [] },
      },
    });
    expect(uxDisabled.revision).toBeGreaterThan(saved.revision);
    const disabled = await f.send(refs);
    expect(disabled.statusCode, disabled.body).toBe(404);
  });

  it.each(["workspace", "organization"] as const)(
    "blocks resolve and verify after the %s is suspended",
    async (scope) => {
      const f = await fixture();
      const choice = { mode: "resolve", roundId: f.round.id, starter };
      const resolved = await f.send(choice);
      expect(resolved.statusCode, resolved.body).toBe(200);
      const reviewed = resolved.json();
      const refs = { mode: "verify", round: reviewed.round.ref, starter: reviewed.starter.ref };
      const platform = createPlatformRepository(f.repository);
      if (scope === "workspace") {
        await platform.updateWorkspaceStatus(f.owner.workspaceId, "suspended");
      } else {
        const organization = await platform.getOrganizationForWorkspace(f.owner.workspaceId);
        await platform.updateOrganizationStatus(organization!.id, "suspended");
      }

      for (const input of [
        choice,
        refs,
        { mode: "resolve", starter },
        { mode: "verify", starter: refs.starter },
      ]) {
        const blocked = await f.send(input);
        expect(blocked.statusCode, input.mode).toBe(403);
        expect(blocked.json()).not.toHaveProperty("round");
        expect(blocked.json()).not.toHaveProperty("starter");
      }
    },
  );

  it("bounds input and rejects empty selections, raw text, and unsupported refs", async () => {
    const f = await fixture();
    for (const selection of [
      { mode: "resolve" },
      { mode: "verify" },
      { mode: "resolve", roundId: f.round.id, prompt: "Do not accept a prompt" },
      {
        mode: "verify",
        round: { id: f.round.id, revision: 0, digest: "0".repeat(64), text: "Extra" },
      },
      { mode: "resolve", starter: { id: "unlisted", locale: "en-CA" } },
      { mode: "resolve", starter: { ...starter, locale: "unlisted" } },
    ]) {
      const invalid = await f.send(selection);
      expect(invalid.statusCode, invalid.body).toBe(400);
      expect(invalid.body).not.toContain(f.round.draft.title);
    }
    const large = await f.send({ mode: "resolve", prompt: "a".repeat(20_000) });
    expect(large.statusCode, large.body).toBe(413);
  });
});
