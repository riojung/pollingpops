import { randomUUID } from "node:crypto";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { roundBriefExcerptLimits, roundBriefLimits } from "@openround/contracts";
import { createPlatformRepository, MemoryRepository } from "@openround/db";
import { buildApp } from "../src/app.js";
import { MemorySessionCache } from "../src/cache.js";
import { ConfigSchema } from "../src/config.js";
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
  return Response.json({ done: true, message: { content: JSON.stringify(value) } });
}

function historyFrom(response: LightMyRequestResponse, priorPrompt = prompt) {
  expect(response.statusCode, response.body).toBe(200);
  const { brief, historyReceipt } = response.json<{
    brief: typeof output.brief;
    historyReceipt: string;
  }>();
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
});

async function fixture(overrides: Record<string, string> = {}) {
  const workspaceId = randomUUID();
  const repository = new MemoryRepository({ initialWorkspaceId: workspaceId });
  const provider = vi.fn<typeof fetch>(async () => providerResponse(output));
  vi.stubGlobal("fetch", provider);
  const config = ConfigSchema.parse({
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
  });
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
    return result.app;
  }
  let server = await startServer();
  async function restart() {
    await server.close();
    server = await startServer();
  }
  let ownerCount = 0;
  async function signIn() {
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
  const status = (actor = owner) => server.inject({ url: actor.url, headers: actor.headers });
  const generate = (
    payload: Record<string, unknown> = { prompt, language, excerpts },
    actor = owner,
  ) => server.inject({ method: "POST", url: actor.url, headers: actor.headers, payload });
  return { server, repository, provider, owner, signIn, status, generate, restart };
}

describe("Round brief local generation", () => {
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
      ...output,
      historyReceipt: expect.stringMatching(receiptPattern),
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
    expect(response.json()).toEqual({ ...revisedOutput, historyReceipt: revisedHistory.receipt });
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
    expect((await f.generate(input)).statusCode).toBe(429);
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
    {
      AUTHORING_AI_PRIMARY_USAGE_PROFILE: JSON.stringify({
        endpoint,
        provider: "ollama",
        model: "qwen3:8b",
        billingAccount: "test-only",
        inputTokenLimit: 8_192,
      }),
      AUTHORING_AI_MONTHLY_TOKEN_LIMIT: "0",
    },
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
    expect(failed.statusCode, failed.body).toBe(502);
    expect(failed.json().error.code).toBe("ROUND_BRIEF_GENERATION_FAILED");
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

  it("allows prompt-only generation and charges attempted calls against the local plan cap", async () => {
    const f = await fixture();
    const withoutExcerpts = { prompt, language, excerpts: [] };
    const promptOnlyOutput = { ...output, summary: [] };
    f.provider
      .mockResolvedValueOnce(providerResponse(promptOnlyOutput))
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(providerResponse(promptOnlyOutput));
    const generated = await f.generate(withoutExcerpts);
    const history = historyFrom(generated);
    expect(generated.json()).toEqual({ ...promptOnlyOutput, historyReceipt: history.receipt });
    expect((await f.generate(withoutExcerpts)).statusCode).toBe(502);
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

  it("caps a paid workspace at 25 attempts per UTC month", async () => {
    const f = await fixture();
    await f.repository.setPlan(f.owner.workspaceId, "pro");
    for (let attempt = 1; attempt <= 26; attempt += 1) {
      const result = await f.server.inject({
        method: "POST",
        url: f.owner.url,
        headers: f.owner.headers,
        remoteAddress: `192.0.2.${attempt}`,
        payload: { prompt, language, excerpts },
      });
      expect(result.statusCode, result.body).toBe(attempt <= 25 ? 200 : 429);
    }
    expect(f.provider).toHaveBeenCalledTimes(25);
  });

  it("bounds concurrent generation to one per workspace and two globally", async () => {
    const f = await fixture();
    const second = await f.signIn();
    const third = await f.signIn();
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
    const pending = Promise.all([f.generate(), f.generate(payload, second)]);
    try {
      await vi.waitFor(() => expect(f.provider).toHaveBeenCalledTimes(2));
      expect((await f.generate()).statusCode).toBe(429);
      expect((await f.generate(payload, third)).statusCode).toBe(429);
      expect(f.provider).toHaveBeenCalledTimes(2);
    } finally {
      release();
      await pending;
    }
    expect((await f.generate(payload, third)).statusCode).toBe(200);
  });
});
