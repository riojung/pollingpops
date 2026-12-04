import { verifyEmailAndSignIn } from "./support/email-auth.js";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import {
  AuthoringJobSchema,
  authoringDraftContentHash,
  PresentationTextLanguageSchema,
  type AuthoringJob,
} from "@openround/contracts";
import { createPlatformRepository, MemoryRepository } from "@openround/db";
import type { AuthoringAssistant } from "../src/authoring-assistant.js";
import { buildApp } from "../src/app.js";
import { MemorySessionCache } from "../src/cache.js";
import { ConfigSchema } from "../src/config.js";

let app: FastifyInstance | undefined;
const BETA_WORKSPACE_ID = "10000000-0000-4000-8000-000000000006";

afterEach(async () => {
  if (app) await app.close();
  app = undefined;
});

async function signIn(target: FastifyInstance, email: string) {
  const requested = await target.inject({
    method: "POST",
    url: "/v1/auth/magic-link",
    payload: { email, segment: "education", acceptPolicies: true },
  });
  const token = new URL(requested.json<{ debugUrl: string }>().debugUrl).searchParams.get("token")!;
  const verified = await verifyEmailAndSignIn(target, `/v1/auth/verify?token=${token}`, email);
  const setCookie = verified.headers["set-cookie"]!;
  return (Array.isArray(setCookie) ? setCookie[0]! : setCookie).split(";")[0]!;
}

function testAssistant(): AuthoringAssistant {
  return {
    providerName: "approved-test-provider",
    modelName: "grounded-test-model",
    generate: vi.fn().mockResolvedValue({
      title: "Energy isolation",
      description: "Generated for human review.",
      conceptKey: "energy-isolation",
      citations: [
        {
          locator: "paragraph 1",
          excerpt: "Lockout physically isolates hazardous energy",
        },
      ],
      main: {
        type: "single_select",
        prompt: "What physically isolates hazardous energy?",
        purpose: "diagnostic",
        confidence: "required",
        explanation: "Lockout provides physical isolation.",
        timeLimitSeconds: 30,
        citationIndexes: [0],
        choices: [
          {
            label: "Lockout",
            isCorrect: true,
            rationale: "It provides physical isolation.",
            misconceptionLabel: null,
          },
          {
            label: "A warning sign",
            isCorrect: false,
            rationale: "A sign does not isolate energy.",
            misconceptionLabel: "warning-is-isolation",
          },
        ],
      },
      recheck: {
        type: "single_select",
        prompt: "Which action separates a machine from hazardous energy before maintenance?",
        purpose: "practice",
        confidence: "optional",
        explanation: "Apply lockout before maintenance.",
        timeLimitSeconds: 30,
        citationIndexes: [0],
        choices: [
          {
            label: "Apply lockout",
            isCorrect: true,
            rationale: "It separates the energy source.",
            misconceptionLabel: null,
          },
          {
            label: "Post a reminder",
            isCorrect: false,
            rationale: "A reminder is not isolation.",
            misconceptionLabel: "communication-is-control",
          },
        ],
      },
    }),
  };
}

function config() {
  return ConfigSchema.parse({
    NODE_ENV: "test",
    ALLOW_IN_MEMORY: "true",
    COMMUNITY_MODE: "false",
    FEATURE_UX_BETA: "true",
    UX_BETA_WORKSPACE_ALLOWLIST: BETA_WORKSPACE_ID,
    FEATURE_PRESENTATIONS: "true",
    AUTH_DEBUG_MAGIC_LINKS: "true",
    LOG_LEVEL: "silent",
  });
}

describe("authoring assistant API", () => {
  it("binds a chosen output locale to the exact trusted-source request and keeps source evidence unchanged", async () => {
    const repository = new MemoryRepository({ initialWorkspaceId: BETA_WORKSPACE_ID });
    const assistant = testAssistant();
    const built = await buildApp(config(), {
      repository,
      cache: new MemorySessionCache(),
      authoringAssistant: assistant,
    });
    app = built.app;
    const headers = { cookie: await signIn(app, "ai-language@example.com") };
    const source = {
      requestId: randomUUID(),
      sourceType: "pasted_text",
      sourceName: "Safety guide",
      text: "Lockout physically isolates hazardous energy before maintenance. A warning sign does not provide isolation.",
    };
    const submit = (outputLocale: string, path = "/v1/authoring/jobs/localized") =>
      built.app.inject({
        method: "POST",
        url: path,
        headers,
        payload: { ...source, outputLocale },
      });
    const status = () => built.app.inject({ method: "GET", url: "/v1/authoring/status", headers });
    expect((await status()).json().status.outputLocales).toEqual(
      PresentationTextLanguageSchema.options,
    );
    expect((await submit("fr-FR")).statusCode).toBe(400);
    const missingKey = await built.app.inject({
      method: "POST",
      url: "/v1/authoring/jobs/localized",
      headers,
      payload: { ...source, requestId: undefined, outputLocale: "fr" },
    });
    expect(missingKey.statusCode).toBe(400);
    expect(repository.authoringJobs.size).toBe(0);

    const admitted = await submit("fr");
    expect(admitted.statusCode, admitted.body).toBe(202);
    const job = AuthoringJobSchema.parse(admitted.json().job);
    expect(job.outputLocale).toBe("fr");
    expect(job.requestContract).toMatchObject({ requestId: source.requestId, outputLocale: null });
    expect(admitted.body).not.toContain(source.text);
    const retry = await submit("fr");
    expect(retry.statusCode, retry.body).toBe(200);
    expect(retry.json().job).toEqual(admitted.json().job);
    expect((await submit("es")).statusCode).toBe(409);
    expect((await submit("fr", "/v1/authoring/jobs")).statusCode).toBe(409);
    expect((await status()).json().status.used).toBe(1);

    expect(await built.authoringWorker.runOnce()).toBe("completed");
    expect(assistant.generate).toHaveBeenCalledOnce();
    expect(vi.mocked(assistant.generate).mock.calls[0]?.[2]).toBe("fr");
    const list = await built.app.inject({ method: "GET", url: "/v1/authoring/jobs", headers });
    expect(list.json().jobs).toMatchObject([
      {
        id: job.id,
        outputLocale: "fr",
        status: "ready",
        output: {
          citations: expect.arrayContaining([
            expect.objectContaining({
              excerpt: "Lockout physically isolates hazardous energy",
            }),
          ]),
        },
      },
    ]);
  });

  it("shares the authoring admission rate limit between default and localized submissions", async () => {
    const built = await buildApp(config(), {
      repository: new MemoryRepository({ initialWorkspaceId: BETA_WORKSPACE_ID }),
      cache: new MemorySessionCache(),
      authoringAssistant: testAssistant(),
    });
    app = built.app;
    const headers = { cookie: await signIn(app, "ai-language-limit@example.com") };
    const source = {
      sourceType: "pasted_text",
      sourceName: "Safety guide",
      text: "Lockout physically isolates hazardous energy before maintenance. A warning sign does not provide isolation.",
    };
    const submit = (localized: boolean) =>
      built.app.inject({
        method: "POST",
        url: localized ? "/v1/authoring/jobs/localized" : "/v1/authoring/jobs",
        headers,
        payload: localized ? { ...source, requestId: randomUUID(), outputLocale: "fr" } : source,
      });
    for (let i = 0; i < 10; i++) await submit(i % 2 === 0);
    expect((await submit(false)).statusCode).toBe(429);
    expect((await submit(true)).statusCode).toBe(429);
  });

  it("enforces workspace and operator controls while recovering previously admitted jobs", async () => {
    const repository = new MemoryRepository({ initialWorkspaceId: BETA_WORKSPACE_ID });
    const assistant = testAssistant();
    const built = await buildApp(config(), {
      repository,
      cache: new MemorySessionCache(),
      authoringAssistant: assistant,
    });
    app = built.app;
    const cookie = await signIn(app, "ai-settings@example.com");
    const headers = { cookie };
    const settingsUrl = `/v1/account/workspace/ai?expectedWorkspaceId=${BETA_WORKSPACE_ID}`;
    const create = () =>
      built.app.inject({
        method: "POST",
        url: "/v1/authoring/jobs",
        headers,
        payload: {
          sourceType: "pasted_text",
          sourceName: "Synthetic safety notes",
          text: "Lockout physically isolates hazardous energy before any maintenance is performed.",
        },
      });
    const admitted = await create();
    expect(admitted.statusCode).toBe(202);
    const { job } = admitted.json<{ job: { id: string } }>();

    const wrongWorkspace = await app.inject({
      method: "PATCH",
      url: `/v1/account/workspace/ai?expectedWorkspaceId=${randomUUID()}`,
      headers,
      payload: { operation: "round_source", enabled: false },
    });
    expect(wrongWorkspace.statusCode).toBe(409);

    const disabled = await app.inject({
      method: "PATCH",
      url: settingsUrl,
      headers,
      payload: { operation: "round_source", enabled: false },
    });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.headers["cache-control"]).toBe("private, no-store");
    expect(disabled.json()).toMatchObject({
      operations: {
        round_source: { enabled: false, available: false, reason: "workspace_disabled" },
      },
    });
    expect((await create()).statusCode).toBe(503);
    expect(
      (await app.inject({ method: "GET", url: `/v1/authoring/jobs/${job.id}`, headers }))
        .statusCode,
    ).toBe(200);
    expect(await built.authoringWorker.runOnce()).toBe("failed");
    expect(assistant.generate).not.toHaveBeenCalled();

    await createPlatformRepository(repository).setWorkerControl("authoring", true);
    const enabled = await app.inject({
      method: "PATCH",
      url: settingsUrl,
      headers,
      payload: { operation: "round_source", enabled: true },
    });
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json()).toMatchObject({
      operations: {
        round_source: { enabled: true, available: false, reason: "operator_paused" },
      },
    });
    expect((await create()).statusCode).toBe(503);
    await createPlatformRepository(repository).setWorkerControl("authoring", false);
    expect((await create()).statusCode).toBe(202);
  });

  it("reports a disabled deployment and refuses to retain a source", async () => {
    const repository = new MemoryRepository({ initialWorkspaceId: BETA_WORKSPACE_ID });
    const built = await buildApp(config(), {
      repository,
      cache: new MemorySessionCache(),
      authoringAssistant: null,
      scanner: { scan: vi.fn().mockResolvedValue({ clean: true, signature: null }) },
    });
    app = built.app;
    const cookie = await signIn(app, "disabled-authoring@example.com");

    const status = await app.inject({
      method: "GET",
      url: "/v1/authoring/status",
      headers: { cookie },
    });
    expect(status.statusCode).toBe(200);
    expect(status.headers["cache-control"]).toBe("private, no-store");
    expect(status.json()).toMatchObject({
      status: {
        enabled: false,
        fileUploadAvailable: false,
        monthlyLimit: 3,
        used: 0,
        remaining: 3,
      },
    });
    const attempted = await app.inject({
      method: "POST",
      url: "/v1/authoring/jobs",
      headers: { cookie },
      payload: {
        sourceType: "pasted_text",
        sourceName: "Private notes",
        text: "This source is long enough to pass request validation but must not be stored.",
      },
    });
    expect(attempted.statusCode).toBe(503);
    expect(attempted.json()).toMatchObject({ error: { code: "AUTHORING_DISABLED" } });
    expect(repository.authoringJobs.size).toBe(0);
  });

  it("reports unavailable file upload and still accepts pasted text without a scanner", async () => {
    const repository = new MemoryRepository({ initialWorkspaceId: BETA_WORKSPACE_ID });
    const built = await buildApp(config(), {
      repository,
      cache: new MemorySessionCache(),
      authoringAssistant: testAssistant(),
      scanner: null,
    });
    app = built.app;
    const cookie = await signIn(app, "unscanned-authoring@example.com");

    const status = await app.inject({
      method: "GET",
      url: "/v1/authoring/status",
      headers: { cookie },
    });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({
      status: { enabled: true, fileUploadAvailable: false, monthlyLimit: 3, used: 0, remaining: 3 },
    });

    const uploaded = await app.inject({
      method: "POST",
      url: "/v1/authoring/jobs",
      headers: { cookie },
      payload: {
        sourceType: "pdf",
        sourceName: "Handout.pdf",
        mimeType: "application/pdf",
        encoding: "base64",
        data: Buffer.from("%PDF-test-source").toString("base64"),
      },
    });
    expect(uploaded.statusCode).toBe(503);
    expect(uploaded.json()).toMatchObject({ error: { code: "AUTHORING_DISABLED" } });
    expect(repository.authoringJobs.size).toBe(0);

    const pasted = await app.inject({
      method: "POST",
      url: "/v1/authoring/jobs",
      headers: { cookie },
      payload: {
        sourceType: "pasted_text",
        sourceName: "Safety guide",
        text: "Lockout physically isolates hazardous energy before maintenance.",
      },
    });
    expect(pasted.statusCode).toBe(202);
    expect(repository.authoringJobs.size).toBe(1);
  });

  it("cancels a queued source while generation is disabled and recovers the same cancellation", async () => {
    const repository = new MemoryRepository({ initialWorkspaceId: BETA_WORKSPACE_ID });
    const assistant = testAssistant();
    const built = await buildApp(config(), {
      repository,
      cache: new MemorySessionCache(),
      authoringAssistant: assistant,
      scanner: { scan: vi.fn().mockResolvedValue({ clean: true, signature: null }) },
    });
    app = built.app;
    const headers = { cookie: await signIn(app, "source-cancel@example.com") };
    const payload = {
      requestId: randomUUID(),
      sourceType: "pdf",
      sourceName: "Private handout.pdf",
      mimeType: "application/pdf",
      encoding: "base64",
      data: Buffer.from("%PDF-private-source").toString("base64"),
    };
    const submit = () =>
      built.app.inject({ method: "POST", url: "/v1/authoring/jobs", headers, payload });
    const admitted = await submit();
    expect(admitted.statusCode).toBe(202);
    const { id } = admitted.json<{ job: AuthoringJob }>().job;
    const jobUrl = `/v1/authoring/jobs/${id}`;
    const cancel = (expectedWorkspaceId = BETA_WORKSPACE_ID) =>
      built.app.inject({
        method: "POST",
        url: `${jobUrl}/cancel?expectedWorkspaceId=${expectedWorkspaceId}`,
        headers,
      });
    expect((await cancel(randomUUID())).statusCode).toBe(409);
    expect(repository.authoringJobs.get(id)?.status).toBe("pending");
    await createPlatformRepository(repository).setWorkerControl("authoring-ai", true);
    const disabled = await app.inject({
      method: "PATCH",
      url: `/v1/account/workspace/ai?expectedWorkspaceId=${BETA_WORKSPACE_ID}`,
      headers,
      payload: { operation: "round_source", enabled: false },
    });
    expect(disabled.statusCode).toBe(200);
    const canceled = await cancel();
    expect(canceled.statusCode, canceled.body).toBe(200);
    expect(canceled.headers["cache-control"]).toBe("private, no-store");
    expect(canceled.json()).toMatchObject({
      job: { id, status: "failed", canceledAt: expect.any(String), output: null, error: null },
    });
    expect((await cancel()).json()).toEqual(canceled.json());
    expect((await submit()).json()).toEqual(canceled.json());
    expect((await app.inject({ method: "GET", url: jobUrl, headers })).json()).toEqual(
      canceled.json(),
    );
    const list = await app.inject({ method: "GET", url: "/v1/authoring/jobs", headers });
    expect(list.json()).toEqual({ jobs: [canceled.json().job] });
    expect(repository.authoringJobs.get(id)).toMatchObject({
      sourceText: null,
      sourceBlob: null,
      output: null,
    });
    expect(await built.authoringWorker.runOnce()).toBe("idle");
    expect(assistant.generate).not.toHaveBeenCalled();
    expect(await repository.countAuthoringJobsSince(BETA_WORKSPACE_ID, new Date(0))).toBe(1);
    repository.authoringJobs.get(id)!.expiresAt = new Date(0);
    const expired = await cancel();
    const missing = await app.inject({
      method: "POST",
      url: `/v1/authoring/jobs/${randomUUID()}/cancel`,
      headers,
    });
    expect(expired.statusCode).toBe(404);
    expect(missing.statusCode).toBe(expired.statusCode);
    expect(expired.json().error).toMatchObject({
      code: "NOT_FOUND",
      message: missing.json().error.message,
    });
  });

  it("replays keyed source admission and Round apply without another charge or draft", async () => {
    const repository = new MemoryRepository({ initialWorkspaceId: BETA_WORKSPACE_ID });
    const assistant = testAssistant();
    const built = await buildApp(config(), {
      repository,
      cache: new MemorySessionCache(),
      authoringAssistant: assistant,
    });
    app = built.app;
    const cookie = await signIn(app, "source-replay@example.com");
    const payload = {
      requestId: randomUUID(),
      sourceType: "pasted_text",
      sourceName: "Safety guide",
      text: "Lockout physically isolates hazardous energy before maintenance. A warning sign does not provide isolation.",
    };
    const submit = (source = payload, expectedWorkspaceId = BETA_WORKSPACE_ID) =>
      built.app.inject({
        method: "POST",
        url: `/v1/authoring/jobs?expectedWorkspaceId=${expectedWorkspaceId}`,
        headers: { cookie },
        payload: source,
      });
    expect((await submit(payload, randomUUID())).statusCode).toBe(409);
    expect(repository.authoringJobs.size).toBe(0);
    const submissions = await Promise.all([submit(), submit()]);
    expect(submissions.map(({ statusCode }) => statusCode).sort()).toEqual([200, 202]);
    const [job, replay] = submissions.map((result) => result.json<{ job: AuthoringJob }>().job);
    expect(replay!.id).toBe(job!.id);
    expect(job!.requestContract).toMatchObject({
      schemaVersion: 1,
      requestId: payload.requestId,
      operation: "round_source",
      destination: "source_proposal",
      sourceDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
      inputLocale: null,
      outputLocale: null,
      promptVersion: 1,
      outputSchemaVersion: 1,
    });
    expect(submissions[0]!.body).not.toContain(payload.text);
    expect(submissions[0]!.headers["cache-control"]).toBe("private, no-store");
    expect((await submit({ ...payload, sourceName: "Changed source name" })).statusCode).toBe(409);
    expect(await built.authoringWorker.runOnce()).toBe("completed");
    expect(assistant.generate).toHaveBeenCalledOnce();
    await createPlatformRepository(repository).setWorkerControl("authoring-ai", true);
    const pausedReplay = await submit();
    expect(pausedReplay.statusCode).toBe(200);
    expect(pausedReplay.json()).toMatchObject({ job: { id: job!.id, status: "ready" } });

    const reviewed = await built.app.inject({
      method: "GET",
      url: `/v1/authoring/jobs/${job!.id}`,
      headers: { cookie },
    });
    const output = reviewed.json<{ job: AuthoringJob }>().job.output;
    const applyInput = {
      mutationId: randomUUID(),
      proposalHash: authoringDraftContentHash(output),
      title: "Reviewed Round",
    };
    const apply = (input = applyInput) =>
      built.app.inject({
        method: "POST",
        url: `/v1/authoring/jobs/${job!.id}/apply`,
        headers: { cookie },
        payload: input,
      });
    expect((await apply({ ...applyInput, proposalHash: "b".repeat(64) })).statusCode).toBe(409);
    const applications = await Promise.all([apply(), apply()]);
    expect(applications.map(({ statusCode }) => statusCode).sort()).toEqual([200, 201]);
    const accepted = applications[0]!.json();
    expect(accepted.receipt).toEqual({
      schemaVersion: 1,
      mutationId: applyInput.mutationId,
      jobId: job!.id,
      destination: "round",
      artifactId: accepted.quiz.id,
    });
    expect(applications[1]!.json().receipt).toEqual(accepted.receipt);
    expect((await apply({ ...applyInput, title: "Different draft" })).statusCode).toBe(409);

    const canceled = await app.inject({
      method: "POST",
      url: `/v1/authoring/jobs/${job!.id}/cancel`,
      headers: { cookie },
    });
    expect(canceled.statusCode, canceled.body).toBe(200);
    expect(canceled.json()).toMatchObject({
      job: { status: "failed", output: null, canceledAt: expect.any(String) },
    });
    const rejected = await apply({ ...applyInput, mutationId: randomUUID() });
    expect(rejected.statusCode).toBe(409);
    expect(rejected.json().error.code).toBe("AUTHORING_JOB_CANCELED");
    expect((await apply()).json().receipt).toEqual(accepted.receipt);

    repository.authoringJobs.get(job!.id)!.expiresAt = new Date(0);
    expect((await submit()).statusCode).toBe(404);
    expect((await apply({ ...applyInput, mutationId: randomUUID() })).statusCode).toBe(404);
    expect((await apply()).json().receipt).toEqual(accepted.receipt);
    expect(repository.authoringJobs.size).toBe(1);
    expect(repository.quizzes.size).toBe(1);
    expect(
      repository.audits.filter(({ action }) => action === "authoring.job.create"),
    ).toMatchObject([
      {
        workspaceId: BETA_WORKSPACE_ID,
        targetType: "authoring_job",
        targetId: job!.id,
        requestId: submissions.find(({ statusCode }) => statusCode === 202)!.headers[
          "x-request-id"
        ],
        metadata: { sourceType: payload.sourceType },
      },
    ]);
    expect(
      repository.audits.filter(({ action }) => action === "authoring.job.apply"),
    ).toMatchObject([
      {
        workspaceId: BETA_WORKSPACE_ID,
        targetType: "quiz",
        targetId: accepted.quiz.id,
        requestId: applications.find(({ statusCode }) => statusCode === 201)!.headers[
          "x-request-id"
        ],
        metadata: { authoringJobId: job!.id },
      },
    ]);
  });

  it("queues, processes, reviews, and explicitly applies an unpublished draft", async () => {
    const repository = new MemoryRepository({ initialWorkspaceId: BETA_WORKSPACE_ID });
    const assistant = testAssistant();
    const built = await buildApp(config(), {
      repository,
      cache: new MemorySessionCache(),
      authoringAssistant: assistant,
    });
    app = built.app;
    const cookie = await signIn(app, "enabled-authoring@example.com");
    const source =
      "Lockout physically isolates hazardous energy before maintenance. A warning sign does not provide isolation.";

    const queued = await app.inject({
      method: "POST",
      url: "/v1/authoring/jobs",
      headers: { cookie },
      payload: { sourceType: "pasted_text", sourceName: "Safety guide", text: source },
    });
    expect(queued.statusCode).toBe(202);
    expect(queued.body).not.toContain(source);
    const jobId = queued.json<{ job: { id: string } }>().job.id;

    const workerResult = await built.authoringWorker.runOnce();
    const persistedJob = repository.authoringJobs.get(jobId);
    expect(workerResult, persistedJob?.lastError ?? "Authoring worker failed").toBe("completed");
    const disabled = await app.inject({
      method: "PATCH",
      url: `/v1/account/workspace/ai?expectedWorkspaceId=${BETA_WORKSPACE_ID}`,
      headers: { cookie },
      payload: { operation: "round_source", enabled: false },
    });
    expect(disabled.statusCode).toBe(200);
    const reviewed = await app.inject({
      method: "GET",
      url: `/v1/authoring/jobs/${jobId}`,
      headers: { cookie },
    });
    expect(reviewed.json()).toMatchObject({
      job: {
        status: "ready",
        output: {
          provider: "approved-test-provider",
          checkpointSet: { title: "Energy isolation" },
        },
      },
    });
    const proposal = reviewed.json<{
      job: {
        output: {
          contentSlideProposals: Array<{ id: string; title: string }>;
          checkpointSet: {
            questions: Array<{ id: string; choices?: Array<{ id: string }> }>;
          };
        };
      };
    }>().job.output;
    expect(proposal.contentSlideProposals).toEqual([
      expect.objectContaining({
        title: "Lockout physically isolates hazardous energy before maintenance.",
      }),
    ]);
    expect(reviewed.body).not.toContain(source);

    const beforeConfirmation = await app.inject({
      method: "GET",
      url: "/v1/presentations",
      headers: { cookie },
    });
    expect(beforeConfirmation.json()).toMatchObject({ presentations: [] });

    const applied = await app.inject({
      method: "POST",
      url: `/v1/authoring/jobs/${jobId}/apply`,
      headers: { cookie },
      payload: {},
    });
    expect(applied.statusCode).toBe(201);
    expect(applied.json()).toMatchObject({
      quiz: { status: "draft", currentVersionId: null, tags: ["ai-assisted"] },
    });
    const presentationApplied = await app.inject({
      method: "POST",
      url: `/v1/authoring/jobs/${jobId}/apply-presentation`,
      headers: { cookie },
      payload: {},
    });
    expect(presentationApplied.statusCode).toBe(201);
    expect(presentationApplied.json()).toMatchObject({
      presentation: {
        status: "draft",
        currentVersionId: null,
        draft: {
          title: "Energy isolation",
          sourceDisclosure: {
            sourceName: "Safety guide",
            provider: "approved-test-provider",
            model: "grounded-test-model",
          },
          blocks: [
            {
              kind: "content",
              textElements: expect.arrayContaining([
                expect.objectContaining({
                  role: "title",
                  text: "Lockout physically isolates hazardous energy before maintenance.",
                }),
              ]),
              citations: [{ locator: "paragraph 1" }],
            },
            { kind: "question", citations: [{ locator: "paragraph 1" }] },
            { kind: "question", citations: [{ locator: "paragraph 1" }] },
          ],
        },
      },
    });
    expect(repository.audits.map((audit) => audit.action)).toEqual(
      expect.arrayContaining([
        "authoring.job.create",
        "authoring.job.apply",
        "presentation.source_proposal.apply",
      ]),
    );

    const created = await app.inject({
      method: "POST",
      url: "/v1/presentations",
      headers: { cookie },
      payload: { title: "Existing presentation", description: "" },
    });
    const target = created.json<{
      presentation: { id: string; draftRevision: number; draft: { blocks: Array<{ id: string }> } };
    }>().presentation;
    const mutationId = randomUUID();
    const insertionPayload = {
      authoringJobId: jobId,
      selectedContentSlideIds: [proposal.contentSlideProposals[0]!.id],
      // Selecting either half brings the complete Recovery pair across.
      selectedQuestionIds: [proposal.checkpointSet.questions[0]!.id],
      afterBlockId: target.draft.blocks[0]!.id,
      expectedRevision: target.draftRevision,
      mutationId,
    };
    const inserted = await app.inject({
      method: "POST",
      url: `/v1/presentations/${target.id}/blocks/source-proposals`,
      headers: { cookie },
      payload: insertionPayload,
    });
    expect(inserted.statusCode).toBe(200);
    const insertedBody = inserted.json<{
      insertedBlockIds: string[];
      presentation: {
        draftRevision: number;
        draft: {
          blocks: Array<{
            id: string;
            kind: "content" | "question";
            citations?: Array<{ locator: string; excerpt: string }>;
            question?: {
              id: string;
              linkedRecheckQuestionId: string | null;
              choices?: Array<{ id: string }>;
            };
            sourceDisclosure?: { provider: string; sourceDigest: string };
          }>;
        };
      };
    }>();
    expect(insertedBody.insertedBlockIds).toHaveLength(3);
    expect(insertedBody.presentation.draft.blocks.slice(1).map(({ kind }) => kind)).toEqual([
      "content",
      "question",
      "question",
    ]);
    const insertedQuestions = insertedBody.presentation.draft.blocks
      .slice(1)
      .filter((block) => block.kind === "question");
    expect(insertedQuestions[0]?.question?.id).not.toBe(proposal.checkpointSet.questions[0]!.id);
    expect(insertedQuestions[0]?.question?.linkedRecheckQuestionId).toBe(
      insertedQuestions[1]?.question?.id,
    );
    expect(insertedQuestions[0]?.question?.choices?.map(({ id }) => id)).not.toEqual(
      proposal.checkpointSet.questions[0]!.choices?.map(({ id }) => id),
    );
    expect(insertedBody.presentation.draft.blocks[1]?.citations).toEqual([
      expect.objectContaining({ locator: "paragraph 1" }),
    ]);
    expect(insertedBody.presentation.draft.blocks[1]?.sourceDisclosure).toMatchObject({
      provider: "approved-test-provider",
      sourceDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
    });

    const canceled = await app.inject({
      method: "POST",
      url: `/v1/authoring/jobs/${jobId}/cancel`,
      headers: { cookie },
    });
    expect(canceled.statusCode, canceled.body).toBe(200);
    const legacyRoundReplay = await app.inject({
      method: "POST",
      url: `/v1/authoring/jobs/${jobId}/apply`,
      headers: { cookie },
      payload: {},
    });
    expect(legacyRoundReplay.statusCode, legacyRoundReplay.body).toBe(201);
    expect(legacyRoundReplay.json().quiz.id).toBe(applied.json().quiz.id);
    expect(repository.quizzes.size).toBe(1);

    const newPresentation = await app.inject({
      method: "POST",
      url: `/v1/authoring/jobs/${jobId}/apply-presentation`,
      headers: { cookie },
      payload: {
        mutationId: randomUUID(),
        proposalHash: authoringDraftContentHash(reviewed.json<{ job: AuthoringJob }>().job.output!),
      },
    });
    expect(newPresentation.statusCode).toBe(409);
    expect(newPresentation.json().error.code).toBe("AUTHORING_JOB_CANCELED");

    const retriedInsertion = await app.inject({
      method: "POST",
      url: `/v1/presentations/${target.id}/blocks/source-proposals`,
      headers: { cookie },
      payload: insertionPayload,
    });
    expect(retriedInsertion.statusCode).toBe(200);
    expect(retriedInsertion.json()).toMatchObject({
      insertedBlockIds: insertedBody.insertedBlockIds,
      presentation: { draftRevision: 1 },
    });
    expect(
      retriedInsertion.json<{
        presentation: { draft: { blocks: unknown[] } };
      }>().presentation.draft.blocks,
    ).toHaveLength(4);
    const newInsertion = await app.inject({
      method: "POST",
      url: `/v1/presentations/${target.id}/blocks/source-proposals`,
      headers: { cookie },
      payload: { ...insertionPayload, mutationId: randomUUID(), expectedRevision: 1 },
    });
    expect(newInsertion.statusCode).toBe(409);
    expect(newInsertion.json().error.code).toBe("AUTHORING_JOB_CANCELED");
  });

  it.each(["default", "ja"] as const)(
    "accepts a %s private file request above the global JSON body limit",
    async (locale) => {
      const repository = new MemoryRepository({ initialWorkspaceId: BETA_WORKSPACE_ID });
      const scan = vi.fn().mockResolvedValue({ clean: true, signature: null });
      const built = await buildApp(config(), {
        repository,
        cache: new MemorySessionCache(),
        authoringAssistant: testAssistant(),
        scanner: { scan },
      });
      app = built.app;
      const cookie = await signIn(app, "file-authoring@example.com");
      const status = await app.inject({
        method: "GET",
        url: "/v1/authoring/status",
        headers: { cookie },
      });
      expect(status.statusCode).toBe(200);
      expect(status.json()).toMatchObject({ status: { enabled: true, fileUploadAvailable: true } });
      expect(scan).not.toHaveBeenCalled();

      const fakePdf = Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(180_000, 32)]);
      const queued = await app.inject({
        method: "POST",
        url: locale === "default" ? "/v1/authoring/jobs" : "/v1/authoring/jobs/localized",
        headers: { cookie },
        payload: {
          sourceType: "pdf",
          sourceName: "Large handout.pdf",
          mimeType: "application/pdf",
          encoding: "base64",
          data: fakePdf.toString("base64"),
          ...(locale === "default" ? {} : { requestId: randomUUID(), outputLocale: locale }),
        },
      });
      expect(queued.statusCode, queued.body).toBe(202);
      expect(queued.json().job.outputLocale).toBe(locale === "default" ? undefined : locale);
      expect(scan).toHaveBeenCalledExactlyOnceWith(fakePdf);
    },
  );

  it("rejects an in-flight file upload when the owner disables Round source authoring", async () => {
    const repository = new MemoryRepository({ initialWorkspaceId: BETA_WORKSPACE_ID });
    let markScanStarted!: () => void;
    let releaseScan!: () => void;
    const scanStarted = new Promise<void>((resolve) => {
      markScanStarted = resolve;
    });
    const scanReleased = new Promise<void>((resolve) => {
      releaseScan = resolve;
    });
    const built = await buildApp(config(), {
      repository,
      cache: new MemorySessionCache(),
      authoringAssistant: testAssistant(),
      scanner: {
        async scan() {
          markScanStarted();
          await scanReleased;
          return { clean: true, signature: null };
        },
      },
    });
    app = built.app;
    const cookie = await signIn(app, "file-authoring-opt-out@example.com");
    const upload = app
      .inject({
        method: "POST",
        url: "/v1/authoring/jobs",
        headers: { cookie },
        payload: {
          sourceType: "pdf",
          sourceName: "Handout.pdf",
          mimeType: "application/pdf",
          encoding: "base64",
          data: Buffer.from("%PDF-test-source").toString("base64"),
        },
      })
      .then((response) => response);

    try {
      await Promise.race([
        scanStarted,
        upload.then(({ statusCode }) => {
          throw new Error(`Upload returned ${statusCode} before the scan started`);
        }),
      ]);
      const disabled = await app.inject({
        method: "PATCH",
        url: `/v1/account/workspace/ai?expectedWorkspaceId=${BETA_WORKSPACE_ID}`,
        headers: { cookie },
        payload: { operation: "round_source", enabled: false },
      });
      expect(disabled.statusCode).toBe(200);
      expect(disabled.json()).toMatchObject({
        operations: { round_source: { enabled: false, available: false } },
      });
    } finally {
      releaseScan();
    }

    const rejected = await upload;
    expect(rejected.statusCode).toBe(503);
    expect(rejected.json()).toMatchObject({ error: { code: "AUTHORING_DISABLED" } });
    expect(repository.authoringJobs.size).toBe(0);
    expect(repository.audits.some((audit) => audit.action === "authoring.job.create")).toBe(false);
    const status = await app.inject({
      method: "GET",
      url: "/v1/authoring/status",
      headers: { cookie },
    });
    expect(status.json()).toMatchObject({ status: { enabled: false, used: 0, remaining: 3 } });
  });

  it("rejects file sources before retention when malware scanning fails", async () => {
    const repository = new MemoryRepository({ initialWorkspaceId: BETA_WORKSPACE_ID });
    const built = await buildApp(config(), {
      repository,
      cache: new MemorySessionCache(),
      authoringAssistant: testAssistant(),
      scanner: { scan: vi.fn().mockResolvedValue({ clean: false, signature: "test-signature" }) },
    });
    app = built.app;
    const cookie = await signIn(app, "unsafe-file-authoring@example.com");
    const fakePdf = Buffer.from("%PDF-test-source");
    const response = await app.inject({
      method: "POST",
      url: "/v1/authoring/jobs",
      headers: { cookie },
      payload: {
        sourceType: "pdf",
        sourceName: "unsafe.pdf",
        mimeType: "application/pdf",
        encoding: "base64",
        data: fakePdf.toString("base64"),
      },
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ error: { code: "ANSWER_INVALID" } });
    expect(repository.authoringJobs.size).toBe(0);
  });
});
