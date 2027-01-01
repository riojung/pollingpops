import { verifyEmailAndSignIn } from "./support/email-auth.js";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as db from "@openround/db";
import {
  fingerprintAuthoringAiProvider,
  type AuthoringAiProviderProfile,
} from "@openround/control-plane";
import {
  PresentationContentSchema,
  QuizDraftSchema,
  type QuizDraft,
  type SummarySourceKind,
} from "@openround/contracts";
import {
  MemoryRepository,
  createPlatformRepository,
  createPresentationSessionRepository,
  createRoundSummaryApprovalRepository,
  createSessionSummaryRepository,
  createSurveyRepository,
  type QuizVersionRecord,
  type RoundSummaryDraftSelection,
} from "@openround/db";
import { createGameState } from "@openround/game-engine";
import { buildApp } from "../src/app.js";
import { ConfigSchema } from "../src/config.js";
import { MemorySessionCache } from "../src/cache.js";
import { generateReport } from "../src/reporting.js";
import { generatePresentationReport } from "../src/presentation-reporting.js";
import { hashToken } from "../src/security.js";
import type { createSessionSummaryExportService } from "../src/session-summary-export.js";

const apps: FastifyInstance[] = [];
const summaryProfile: AuthoringAiProviderProfile = {
  schemaVersion: 1,
  id: "synthetic-round-summary",
  revision: 1,
  adapter: "openai_compatible",
  endpoint: "http://127.0.0.1:11434/v1/chat/completions",
  provider: "ollama",
  model: "qwen3:8b",
  modelVersion: "synthetic-qwen-revision",
  processingRegion: "local",
  storageRegion: "local",
  dataClass: "approved_report_aggregates",
  structuredOutput: true,
  operations: ["round_summary"],
  status: "active",
};
const summaryFingerprint = fingerprintAuthoringAiProvider(summaryProfile);

async function approveSummaryProvider(repository: MemoryRepository, profile = summaryProfile) {
  const registry = db.createAuthoringAiRegistryRepository(repository);
  const action = {
    id: profile.id,
    revision: profile.revision,
    actorId: "synthetic-operator",
    reason: "Qualify approved aggregates for this test",
    requestId: randomUUID(),
  };
  await registry.register({
    ...action,
    profile,
    fingerprint: fingerprintAuthoringAiProvider(profile),
  });
  await registry.recordTest({ ...action, expectedVersion: 1, result: "passed" });
  const reviewer = { ...action, actorId: "synthetic-reviewer" };
  expect(await registry.approve({ ...reviewer, expectedVersion: 2 })).toMatchObject({
    status: "approved",
  });
  return () => registry.revoke({ ...reviewer, expectedVersion: 3 });
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

async function signIn(app: FastifyInstance, email: string) {
  const magic = await app.inject({
    method: "POST",
    url: "/v1/auth/magic-link",
    payload: { email, segment: "workplace", acceptPolicies: true },
  });
  const token = new URL(magic.json().debugUrl).searchParams.get("token");
  const verified = await verifyEmailAndSignIn(app, `/v1/auth/verify?token=${token}`, email);
  return { cookie: String(verified.headers["set-cookie"]).split(";")[0]! };
}

async function fixture(
  options: {
    enabled?: boolean;
    plan?: "free" | "pro";
    allowlisted?: boolean;
    localSummaryProvider?: boolean;
    unapprovedSummaryProvider?: boolean;
    summaryTokenLimit?: string;
    summaryExports?: ReturnType<typeof createSessionSummaryExportService>;
  } = {},
) {
  const workspaceId = randomUUID();
  const repository = new MemoryRepository({
    initialWorkspaceId: workspaceId,
    initialPlan: options.plan ?? "pro",
  });
  const config = ConfigSchema.parse({
    NODE_ENV: "test",
    ALLOW_IN_MEMORY: "true",
    COMMUNITY_MODE: "false",
    LOG_LEVEL: "silent",
    WEB_ORIGIN: "http://localhost:3000",
    PUBLIC_API_URL: "http://localhost:4000",
    FEATURE_SESSION_SUMMARIES: String(options.enabled ?? true),
    FEATURE_AUDIENCE_SCOPES: "true",
    FEATURE_FEEDBACK_ROOMS: "true",
    FEATURE_SURVEYS: "true",
    CORE_PARITY_WORKSPACE_ALLOWLIST: options.allowlisted === false ? "" : workspaceId,
    ...(options.localSummaryProvider
      ? {
          OPENROUND_DEPLOYMENT_ENVIRONMENT: "development",
          AUTHORING_AI_MODE: "openai_compatible",
          AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE: JSON.stringify(summaryProfile),
          ROUND_SUMMARY_PILOT_PROVIDER_FINGERPRINT: summaryFingerprint,
          AUTHORING_AI_MONTHLY_TOKEN_LIMIT: options.summaryTokenLimit,
        }
      : {}),
  });
  const revokeSummaryProvider =
    options.localSummaryProvider && !options.unapprovedSummaryProvider
      ? await approveSummaryProvider(repository)
      : undefined;
  const built = await buildApp(config, {
    repository,
    cache: new MemorySessionCache(),
    summaryExports: options.summaryExports,
  });
  const app = built.app;
  apps.push(app);
  const headers = await signIn(app, "summary-fixture@example.test");
  const creator = (await repository.getCreatorBySession(
    hashToken(headers.cookie.slice(headers.cookie.indexOf("=") + 1)),
    new Date(),
  ))!;
  return { ...built, repository, config, workspaceId, creator, headers, revokeSummaryProvider };
}

async function source(
  f: Awaited<ReturnType<typeof fixture>>,
  kind: SummarySourceKind,
  roundVersion?: QuizVersionRecord,
) {
  const now = new Date();
  const expiry = new Date(Date.now() + 30 * 86400_000);
  const id = randomUUID();
  if (kind === "round") {
    const state = createGameState({
      sessionId: id,
      code: "7123456",
      quiz: roundVersion?.content ?? {
        title: "Synthetic frozen Round",
        description: "",
        questions: [],
      },
      settings: {
        audienceLimit: 20,
        scoringMode: "accuracy",
        resultVisibility: "private",
        allowLateJoin: true,
        nicknamePolicy: "custom",
      },
    });
    state.phase = "finished";
    await f.repository.createSession({
      id,
      workspaceId: f.workspaceId,
      quizVersionId: roundVersion?.id ?? randomUUID(),
      hostId: f.creator.userId,
      hostTokenHash: hashToken("synthetic-private-host"),
      state,
      expiresAt: now,
      retentionExpiresAt: expiry,
      createdAt: now,
      updatedAt: now,
    });
    const report = generateReport(state, expiry);
    report.participants.push({
      participantId: randomUUID(),
      nickname: "EXCLUDED_SYNTHETIC_IDENTITY",
      score: 0,
      correctCount: 0,
      answerCount: 0,
    });
    await f.repository.saveReport(f.workspaceId, report);
    return { kind, id };
  }
  if (kind === "presentation") {
    const sessions = createPresentationSessionRepository(f.repository);
    const content = PresentationContentSchema.parse({
      schemaVersion: 2,
      title: "Synthetic Presentation",
      description: "",
      blocks: [
        {
          id: randomUUID(),
          kind: "question",
          question: {
            id: randomUUID(),
            type: "poll",
            prompt: "Synthetic Presentation poll",
            purpose: "opinion",
            confidence: "off",
            delivery: "main",
            conceptKeys: [],
            linkedRecheckQuestionId: null,
            timeLimitSeconds: 20,
            basePoints: 0,
            explanation: "",
            mediaId: null,
            mediaAlt: null,
            choices: [
              { id: randomUUID(), label: "Synthetic choice A", isCorrect: false },
              { id: randomUUID(), label: "Synthetic choice B", isCorrect: false },
            ],
          },
        },
      ],
    });
    await sessions.createSession({
      id,
      workspaceId: f.workspaceId,
      presentationId: randomUUID(),
      presentationVersionId: randomUUID(),
      title: content.title,
      content,
      code: "8123456",
      status: "active",
      phase: "lobby",
      currentBlockIndex: 0,
      revision: 0,
      createdBy: f.creator.userId,
      createdAt: now,
      updatedAt: now,
      finishedAt: null,
      liveExpiresAt: expiry,
      retentionExpiresAt: expiry,
    });
    const finished = (await sessions.transitionSession({
      workspaceId: f.workspaceId,
      sessionId: id,
      expectedRevision: 0,
      phase: "finished",
      currentBlockIndex: 0,
      status: "finished",
      event: { type: "presentation.finished", blockIndex: null, blockId: null },
    }))!;
    const job = (await sessions.claimReportJob(new Date(), new Date(Date.now() + 60_000)))!;
    const report = generatePresentationReport({
      session: finished,
      participants: [],
      responses: [],
      timeline: [],
    });
    report.leaderboard.push({
      id: randomUUID(),
      nickname: "EXCLUDED_SYNTHETIC_IDENTITY",
      score: 0,
      rank: 1,
    });
    await sessions.completeReportJob(job, {
      reportId: job.reportId,
      sessionId: id,
      schemaVersion: report.schemaVersion,
      payload: report,
      generatedAt: now,
    });
    return { kind, id };
  }
  const created = await f.app.inject({
    method: "POST",
    url: "/v1/surveys",
    headers: f.headers,
    payload: { idempotencyKey: randomUUID(), templateId: "training-feedback" },
  });
  expect(created.statusCode, created.body).toBe(201);
  const surveyId = created.json().survey.id;
  const published = await f.app.inject({
    method: "POST",
    url: `/v1/surveys/${surveyId}/publish`,
    headers: f.headers,
    payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
  });
  expect(published.statusCode, published.body).toBe(200);
  const shared = await f.app.inject({
    method: "POST",
    url: `/v1/surveys/${surveyId}/rooms`,
    headers: f.headers,
    payload: { idempotencyKey: randomUUID(), expectedRevision: 0 },
  });
  expect(shared.statusCode, shared.body).toBe(201);
  const roomId = shared.json().room.id;
  const closed = await f.app.inject({
    method: "POST",
    url: `/v1/survey-rooms/${roomId}/close`,
    headers: f.headers,
    payload: { idempotencyKey: randomUUID() },
  });
  expect(closed.statusCode, closed.body).toBe(204);
  return { kind, id: roomId };
}

const path = (s: { kind: string; id: string }) => `/v1/session-summaries/${s.kind}/${s.id}`;
const featuresPath = (s: { kind: string; id: string }) =>
  `/v1/session-summaries/features?${new URLSearchParams(s)}`;

function scoredCheckpoint() {
  return {
    id: randomUUID(),
    prompt: "Synthetic private checkpoint",
    type: "single_select" as const,
    timeLimitSeconds: 20,
    basePoints: 1000,
    explanation: "",
    mediaId: null,
    mediaAlt: null,
    choices: [
      { id: randomUUID(), label: "Synthetic private correct", isCorrect: true },
      { id: randomUUID(), label: "Synthetic private incorrect", isCorrect: false },
    ],
  };
}

async function sourceWithPublishedRound(
  f: Awaited<ReturnType<typeof fixture>>,
  content: QuizDraft,
) {
  const now = new Date();
  const quiz = await f.repository.createQuiz({
    id: randomUUID(),
    workspaceId: f.workspaceId,
    title: content.title,
    description: content.description,
    draft: content,
    status: "draft",
    currentVersionId: null,
    createdAt: now,
    updatedAt: now,
  });
  const version = await f.repository.publishQuiz({
    id: randomUUID(),
    workspaceId: f.workspaceId,
    quizId: quiz.id,
    version: 1,
    content,
    contentHash: hashToken(JSON.stringify(content)),
    publishedAt: now,
  });
  const round = await source(f, "round", version);
  const report = (await f.repository.getReportBySession(f.workspaceId, round.id))!;
  return { round, report };
}

async function sourceWithScoredCheckpoint(
  f: Awaited<ReturnType<typeof fixture>>,
  correctAnswers: readonly number[] = [5],
) {
  const checkpoints = correctAnswers.map((correct) => ({ question: scoredCheckpoint(), correct }));
  const content = QuizDraftSchema.parse({
    title: "Synthetic frozen Round",
    description: "",
    questions: checkpoints.map(({ question }) => question),
  });
  const { round, report } = await sourceWithPublishedRound(f, content);
  report.metrics.participantCount = 7;
  report.metrics.answerCount = checkpoints.length * 7;
  report.questions = checkpoints.map(({ question, correct }) => ({
    questionId: question.id,
    prompt: question.prompt,
    responses: 7,
    correct,
    accuracyPercent: Math.round((correct / 7) * 1000) / 10,
    difficult: false,
  }));
  await f.repository.saveReport(f.workspaceId, report);
  return { round, report };
}

const checkpointDraftSelection: RoundSummaryDraftSelection = {
  observations: ["question-1"],
  nextSteps: [{ evidenceId: "question-1", action: "review_and_recheck" }],
};

async function reviewScoredCheckpoint(
  f: Awaited<ReturnType<typeof fixture>>,
  round: { kind: string; id: string },
  evidenceIds = checkpointDraftSelection.observations,
) {
  const reviewRequest = {
    method: "POST",
    url: `${path(round)}/evidence-review`,
    headers: f.headers,
    payload: { evidenceIds },
  } as const;
  const review = await f.app.inject(reviewRequest);
  expect(review.statusCode, review.body).toBe(200);
  const binding = review.json().binding;
  expect(binding).toBeTruthy();
  const approveRequest = {
    ...reviewRequest,
    url: `${path(round)}/evidence-approvals`,
    payload: { ...reviewRequest.payload, expectedBinding: binding },
  };
  return { reviewRequest, review: review.json(), binding, approveRequest };
}

async function savePrivateReviewDraft(
  f: Awaited<ReturnType<typeof fixture>>,
  round: { kind: string; id: string },
  evidenceIds: string[],
) {
  const { reviewRequest, binding, approveRequest } = await reviewScoredCheckpoint(
    f,
    round,
    evidenceIds,
  );
  const approved = await f.app.inject(approveRequest);
  expect(approved.statusCode, approved.body).toBe(200);
  const approvalUrl = `${approveRequest.url}/${approved.json().approval.id}`;
  const saved = await f.app.inject({
    method: "PUT",
    url: `${approvalUrl}/draft`,
    headers: f.headers,
    payload: {
      observations: ["question-1", "question-2"],
      nextSteps: [{ evidenceId: "question-2", action: "review_and_recheck" }],
    },
  });
  expect(saved.statusCode, saved.body).toBe(200);
  return {
    reviewRequest,
    binding,
    saved: saved.json(),
    updateRequest: { method: "PUT", url: `${approvalUrl}/review`, headers: f.headers } as const,
  };
}

function summaryProviderResponse(selection: unknown) {
  return Response.json({
    done: true,
    message: { content: JSON.stringify(selection) },
    prompt_eval_count: 49,
    eval_count: 21,
  });
}

async function approvedGeneration(
  { app }: Awaited<ReturnType<typeof fixture>>,
  reviewed: Awaited<ReturnType<typeof reviewScoredCheckpoint>>,
) {
  const approved = await app.inject(reviewed.approveRequest);
  expect(approved.statusCode, approved.body).toBe(200);
  const { approval } = approved.json();
  const url = `${reviewed.approveRequest.url}/${approval.id}`;
  return {
    approval,
    url,
    request: {
      method: "POST",
      url: `${url}/generate-draft`,
      headers: reviewed.approveRequest.headers,
    } as const,
  };
}

async function publish(
  f: Awaited<ReturnType<typeof fixture>>,
  s: { kind: string; id: string },
  extra = {},
) {
  const payload = {
    idempotencyKey: randomUUID(),
    expiresInDays: 7,
    allowDownloads: true,
    nextSteps: "Synthetic creator next steps",
    ...extra,
  };
  const response = await f.app.inject({
    method: "POST",
    url: `${path(s)}/shares`,
    headers: f.headers,
    payload,
  });
  expect(response.statusCode, response.body).toBe(201);
  const body = response.json();
  const url = new URL(body.url);
  return {
    body,
    payload,
    publicPath: `/v1/shared-session-summaries/${body.share.id}`,
    headers: { authorization: `Bearer ${new URLSearchParams(url.hash.slice(1)).get("token")}` },
  };
}

describe("session summary APIs", () => {
  it("saves a private debrief against one approved finding and reopens only the current revision", async () => {
    const render = vi.fn(async () => ({
      bytes: Buffer.from("%PDF-SYNTHETIC"),
      contentType: "application/pdf" as const,
      extension: "pdf" as const,
    }));
    const f = await fixture({
      localSummaryProvider: true,
      summaryExports: { render, close: async () => {} },
    });
    const { round, report } = await sourceWithScoredCheckpoint(f, [5, 4]);
    const { binding } = await reviewScoredCheckpoint(f, round);
    const other = await reviewScoredCheckpoint(f, round, ["question-2"]);
    const provider = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", provider);
    const url = `${path(round)}/debrief`;
    const read = () => f.app.inject({ url, headers: f.headers });
    const notes = {
      expectedRevision: 0,
      expectedBinding: binding,
      evidenceId: "question-1",
      observation: "Synthetic note: the room paused when the example changed.",
      nextAction: "Synthetic action: recheck the same concept next week.",
    };
    const save = (payload: typeof notes) =>
      f.app.inject({ method: "PUT", url, headers: f.headers, payload });

    expect((await f.app.inject({ url })).statusCode).toBe(401);
    const empty = await read();
    expect(empty.statusCode, empty.body).toBe(200);
    expect(empty.json()).toMatchObject({
      current: null,
      reportId: report.id,
      sourceRevision: binding.sourceRevision,
      findings: [
        {
          evidence: { id: "question-1" },
          reportPointer: "/questions/0",
          sourceLabel: report.questions[0]!.prompt,
        },
        {
          evidence: { id: "question-2" },
          reportPointer: "/questions/1",
          sourceLabel: report.questions[1]!.prompt,
        },
      ],
    });
    expect((await save({ ...notes, observation: "\uD800" })).statusCode).toBe(422);
    const first = await save({ ...notes, observation: `  ${notes.observation}  ` });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.headers["cache-control"]).toContain("no-store");
    expect(first.json()).toEqual({
      current: {
        revision: 1,
        observation: notes.observation,
        nextAction: notes.nextAction,
        updatedAt: expect.any(String),
        evidence: {
          id: "question-1",
          kind: "question_accuracy",
          numerator: 5,
          denominator: 7,
          percent: 71.4,
        },
        binding,
        reportPointer: "/questions/0",
        sourceLabel: report.questions[0]!.prompt,
      },
      findings: [],
    });
    expect((await save(notes)).json()).toEqual(first.json());
    expect((await read()).json()).toEqual(first.json());
    const repin = await save({
      ...notes,
      expectedBinding: other.binding,
      evidenceId: "question-2",
    });
    expect(repin.statusCode, repin.body).toBe(409);
    expect(repin.json().error.code).toBe("DEBRIEF_CHANGED");

    const revised = await save({ ...notes, expectedRevision: 1, nextAction: "Recheck tomorrow." });
    expect(revised.statusCode, revised.body).toBe(200);
    expect(revised.json().current).toMatchObject({ revision: 2, nextAction: "Recheck tomorrow." });
    expect((await save(notes)).json().error.code).toBe("DEBRIEF_CHANGED");
    expect((await read()).json()).toEqual(revised.json());
    expect(await f.repository.getReportBySession(f.workspaceId, round.id)).toEqual(report);

    const link = await publish(f, round);
    const shared = await f.app.inject({ url: link.publicPath, headers: link.headers });
    expect(shared.statusCode, shared.body).toBe(200);
    const exported = await f.app.inject({
      method: "POST",
      url: `${link.publicPath}/export`,
      headers: link.headers,
      payload: { format: "pdf" },
    });
    expect(exported.statusCode, exported.body).toBe(200);
    expect(render).toHaveBeenCalledOnce();
    const preview = await f.app.inject({ url: path(round), headers: f.headers });
    const privateReview = await f.app.inject({
      url: `${path(round)}/private-review`,
      headers: f.headers,
    });
    for (const projection of [
      shared.body,
      preview.body,
      privateReview.body,
      JSON.stringify(render.mock.calls),
    ]) {
      expect(projection).not.toContain(notes.observation);
      expect(projection).not.toContain("Recheck tomorrow.");
    }
    expect(provider).not.toHaveBeenCalled();

    f.repository.users.get(f.creator.userId)!.role = "viewer";
    const revoked = await read();
    expect(revoked.statusCode).toBe(403);
    expect(revoked.body).not.toContain(notes.observation);
    f.repository.users.get(f.creator.userId)!.role = "owner";
    await f.repository.deleteSession(f.workspaceId, round.id);
    expect((await read()).statusCode).toBe(404);
  });

  it("offers private debrief availability only for an enabled, versioned Round report", async () => {
    const f = await fixture({ enabled: false });
    const { round, report } = await sourceWithScoredCheckpoint(f);
    const url = `${path(round)}/debrief-availability`;
    const read = () => f.app.inject({ url, headers: f.headers });
    const disabled = { enabled: false, reportId: null };
    expect((await read()).json()).toEqual(disabled);
    expect((await f.app.inject({ url })).statusCode).toBe(401);
    f.config.FEATURE_SESSION_SUMMARIES = true;
    const enabled = await read();
    expect(enabled.headers["cache-control"]).toContain("no-store");
    expect(enabled.json()).toEqual({ enabled: true, reportId: report.id });
    await publish(f, round);
    f.config.FEATURE_SESSION_SUMMARIES = false;
    expect((await f.app.inject({ url: featuresPath(round), headers: f.headers })).json()).toEqual({
      enabled: true,
    });
    expect((await read()).json()).toEqual(disabled);
    f.config.FEATURE_SESSION_SUMMARIES = true;
    const versioned = vi.spyOn(f.repository, "getVersionedReportBySession").mockResolvedValue(null);
    expect((await read()).json()).toEqual(disabled);
    versioned.mockRestore();
    f.repository.users.get(f.creator.userId)!.role = "viewer";
    expect((await read()).json()).toEqual(disabled);
  });

  it.each(["GET", "PUT"] as const)(
    "rejects a private debrief %s if its creator session is revoked after the route checks",
    async (method) => {
      const f = await fixture();
      const { round } = await sourceWithScoredCheckpoint(f);
      const { binding } = await reviewScoredCheckpoint(f, round);
      const url = `${path(round)}/debrief`;
      const original = {
        expectedRevision: 0,
        expectedBinding: binding,
        evidenceId: "question-1",
        observation: "Synthetic private observation",
        nextAction: "Synthetic next action",
      };
      const first = await f.app.inject({
        method: "PUT",
        url,
        headers: f.headers,
        payload: original,
      });
      expect(first.statusCode, first.body).toBe(200);

      const currentCreator = f.repository.getCreatorBySession.bind(f.repository);
      let checks = 0;
      vi.spyOn(f.repository, "getCreatorBySession").mockImplementation(async (tokenHash, now) => {
        const creator = await currentCreator(tokenHash, now);
        if (++checks === 3) await f.repository.revokeCreatorSession(tokenHash);
        return creator;
      });
      const response = await f.app.inject({
        method,
        url,
        headers: f.headers,
        ...(method === "PUT"
          ? { payload: { ...original, expectedRevision: 1, observation: "Edit after logout" } }
          : {}),
      });
      expect(checks).toBeGreaterThanOrEqual(3);
      expect(response.statusCode, response.body).toBe(404);
      expect(response.body).not.toContain(original.observation);
      const replacementToken = randomUUID();
      await f.repository.createCreatorSession({
        id: randomUUID(),
        userId: f.creator.userId,
        activeWorkspaceId: f.workspaceId,
        tokenHash: hashToken(replacementToken),
        expiresAt: new Date(Date.now() + 60_000),
      });
      const headers = { cookie: `${f.config.COOKIE_NAME}=${replacementToken}` };
      const reopened = await f.app.inject({ url, headers });
      expect(reopened.statusCode, reopened.body).toBe(200);
      expect(reopened.json().current).toMatchObject({
        revision: 1,
        observation: original.observation,
      });
    },
  );

  it("withholds the private debrief picker when the report changes during the read", async () => {
    const f = await fixture();
    const { round, report } = await sourceWithScoredCheckpoint(f);
    const readVersion = f.repository.getVersionedReportBySession.bind(f.repository);
    let reads = 0;
    vi.spyOn(f.repository, "getVersionedReportBySession").mockImplementation(async (...args) => {
      const loaded = await readVersion(...args);
      if (++reads === 2) {
        report.questions[0]!.responses = 4;
        report.questions[0]!.correct = 2;
        report.questions[0]!.accuracyPercent = 50;
        report.metrics.answerCount = 4;
        await f.repository.saveReport(f.workspaceId, report);
      }
      return loaded;
    });
    const request = { url: `${path(round)}/debrief`, headers: f.headers };
    const stale = await f.app.inject(request);
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json()).toMatchObject({ error: { code: "EVIDENCE_REVIEW_CHANGED" } });
    expect(stale.json()).not.toHaveProperty("findings");
    const current = await f.app.inject(request);
    expect(current.statusCode, current.body).toBe(200);
    expect(current.json().findings).toEqual([]);
  });

  it("rejects a private debrief for withheld evidence or an outdated report review", async () => {
    const f = await fixture();
    const { round, report } = await sourceWithScoredCheckpoint(f, [5, 4]);
    const withheldCheckpoint = report.questions[1]!;
    withheldCheckpoint.responses = 3;
    withheldCheckpoint.correct = 2;
    withheldCheckpoint.accuracyPercent = 66.7;
    report.metrics.answerCount = 10;
    await f.repository.saveReport(f.workspaceId, report);
    const { binding, review } = await reviewScoredCheckpoint(f, round);
    expect(review.eligibleEvidence).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "question-2" })]),
    );
    const url = `${path(round)}/debrief`;
    const save = (evidenceId: string) =>
      f.app.inject({
        method: "PUT",
        url,
        headers: f.headers,
        payload: {
          expectedRevision: 0,
          expectedBinding: binding,
          evidenceId,
          observation: "Synthetic observation",
          nextAction: "Synthetic next action",
        },
      });

    const withheld = await save("question-2");
    expect(withheld.statusCode, withheld.body).toBe(409);
    expect(withheld.json().error.code).toBe("EVIDENCE_REVIEW_CHANGED");
    expect((await save("initial-accuracy")).statusCode).toBe(422);
    report.metrics.participantCount = 8;
    await f.repository.saveReport(f.workspaceId, report);
    const stale = await save("question-1");
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json().error.code).toBe("EVIDENCE_REVIEW_CHANGED");
    expect((await f.app.inject({ url, headers: f.headers })).json()).toMatchObject({
      current: null,
    });
  });

  it("sends only the manually approved frozen evidence to local Round summary generation", async () => {
    const f = await fixture({ localSummaryProvider: true });
    const { round } = await sourceWithScoredCheckpoint(f, [5, 4, 6]);
    const selected = await reviewScoredCheckpoint(f, round, ["question-1", "question-3"]);
    const different = await reviewScoredCheckpoint(f, round, ["question-2"]);
    const { request, url, approval } = await approvedGeneration(f, selected);
    const other = await approvedGeneration(f, different);
    const provider = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => summaryProviderResponse(checkpointDraftSelection));
    vi.stubGlobal("fetch", provider);

    const disabled = await f.app.inject(request);
    expect(disabled.statusCode, disabled.body).toBe(503);
    expect(disabled.json()).toMatchObject({ error: { code: "SUMMARY_GENERATION_UNAVAILABLE" } });
    Object.assign(f.config, {
      ROUND_SUMMARY_PILOT_EVIDENCE_REVISION: selected.binding.evidenceRevision,
    });
    const ready = await f.app.inject(selected.reviewRequest);
    expect(ready.json()).toMatchObject({ canGenerateDraft: true });
    expect((await f.app.inject(different.reviewRequest)).json().canGenerateDraft).toBeUndefined();
    expect((await f.app.inject(other.request)).statusCode).toBe(503);
    const platform = createPlatformRepository(f.repository);
    await platform.setWorkerControl("authoring-ai", true);
    expect((await f.app.inject(selected.reviewRequest)).json().canGenerateDraft).toBeUndefined();
    expect((await f.app.inject(request)).statusCode).toBe(503);
    await platform.setWorkerControl("authoring-ai", false);
    expect(provider).not.toHaveBeenCalled();

    const generated = await f.app.inject(request);
    expect(generated.statusCode, generated.body).toBe(200);
    expect(generated.headers["cache-control"]).toContain("no-store");
    expect(provider).toHaveBeenCalledOnce();
    const [endpoint, options] = provider.mock.calls[0]!;
    expect(endpoint).toBe("http://127.0.0.1:11434/api/chat");
    const outbound = JSON.parse(String(options?.body));
    expect(JSON.parse(outbound.messages[1].content)).toEqual({
      evidence: selected.review.selectedEvidence,
    });
    expect(JSON.stringify(outbound)).not.toContain(approval.id);
    expect(generated.json()).toMatchObject({
      approval,
      draft: {
        binding: selected.binding,
        observations: [
          {
            evidenceId: "question-1",
            text: "5 of 7 responses to question 1 were correct (71.4%).",
          },
        ],
        nextSteps: [{ evidenceId: "question-1", action: "review_and_recheck" }],
      },
    });
    const reload = await f.app.inject({ url: `${url}/review`, headers: f.headers });
    expect(reload.json()).toMatchObject({ current: generated.json() });
    expect((await f.app.inject(request)).json()).toEqual(generated.json());
    expect(provider).toHaveBeenCalledOnce();
    const attempts = db.createAuthoringAiAttemptRepository(f.repository);
    expect(await attempts.getMonthlyAttemptUsage(f.workspaceId, new Date())).toBe(1);
    expect(
      (await attempts.summary()).find(({ operation }) => operation === "round_summary"),
    ).toMatchObject({ attempts: 1, usage: { reported: 1, inputTokens: "49", outputTokens: "21" } });
  });

  it.each([
    "unapproved",
    "wrong deployment",
    "deployment disabled",
    "workspace disabled",
    "token budget",
  ] as const)("withholds provider dispatch when the %s gate fails", async (blocked) => {
    const f = await fixture({
      localSummaryProvider: true,
      unapprovedSummaryProvider: blocked === "unapproved",
      summaryTokenLimit: blocked === "token budget" ? "0" : undefined,
    });
    const { round } = await sourceWithScoredCheckpoint(f);
    const selected = await reviewScoredCheckpoint(f, round);
    f.config.ROUND_SUMMARY_PILOT_EVIDENCE_REVISION = selected.binding.evidenceRevision;
    if (blocked === "wrong deployment")
      f.config.ROUND_SUMMARY_PILOT_PROVIDER_FINGERPRINT = "f".repeat(64);
    if (blocked === "deployment disabled") f.config.AUTHORING_AI_MODE = "disabled";
    if (blocked === "workspace disabled")
      expect(
        await f.repository.setWorkspaceAuthoringAiOperation({
          workspaceId: f.workspaceId,
          actorId: f.creator.userId,
          operation: "round_summary",
          enabled: false,
        }),
      ).toBe(true);
    const { request, url } = await approvedGeneration(f, selected);
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const response = await f.app.inject(request);
    expect(response.statusCode, response.body).toBe(blocked === "token budget" ? 429 : 503);
    expect(fetcher).not.toHaveBeenCalled();
    expect(
      await db
        .createAuthoringAiAttemptRepository(f.repository)
        .getMonthlyAttemptUsage(f.workspaceId, new Date()),
    ).toBe(0);
    if (blocked === "deployment disabled") {
      const review = await f.app.inject(selected.reviewRequest);
      expect(review.statusCode, review.body).toBe(200);
      expect(review.json().canGenerateDraft).toBeUndefined();
      const manual = await f.app.inject({
        method: "PUT",
        url: `${url}/draft`,
        headers: f.headers,
        payload: checkpointDraftSelection,
      });
      expect(manual.statusCode, manual.body).toBe(200);
    }
  });

  it("settles eligible hosted generation using provider tokens and the dedicated price profile", async () => {
    const f = await fixture();
    const profile: AuthoringAiProviderProfile = {
      ...summaryProfile,
      id: "synthetic-hosted-summary",
      endpoint: "https://round-summary.example.test/v1/chat/completions",
      provider: "synthetic-provider",
      model: "synthetic-model",
      credentialRef: "summary",
      credentialVersion: "v1",
    };
    await approveSummaryProvider(f.repository, profile);
    const { round } = await sourceWithScoredCheckpoint(f);
    const selected = await reviewScoredCheckpoint(f, round);
    Object.assign(f.config, {
      AUTHORING_AI_MODE: "openai_compatible",
      AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE: profile,
      AUTHORING_AI_CREDENTIALS: { summary: { version: "v1", apiKey: "synthetic-credential" } },
      AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE: {
        endpoint: profile.endpoint,
        provider: profile.provider,
        model: profile.model,
        billingAccount: "synthetic",
        inputTokenLimit: 4096,
        pricing: { inputUsdMicrosPerMillion: 1_000_000, outputUsdMicrosPerMillion: 2_000_000 },
      },
      ROUND_SUMMARY_PILOT_EVIDENCE_REVISION: selected.binding.evidenceRevision,
      ROUND_SUMMARY_PILOT_PROVIDER_FINGERPRINT: fingerprintAuthoringAiProvider(profile),
    });
    const { request } = await approvedGeneration(f, selected);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json(
        {
          choices: [{ message: { content: JSON.stringify(checkpointDraftSelection) } }],
          usage: { prompt_tokens: 49, completion_tokens: 21, total_tokens: 70 },
        },
        { headers: { "x-request-id": "synthetic-provider-request" } },
      ),
    );
    vi.stubGlobal("fetch", fetcher);
    const response = await f.app.inject(request);
    expect(response.statusCode, response.body).toBe(200);
    expect(fetcher).toHaveBeenCalledWith(
      profile.endpoint,
      expect.objectContaining({
        headers: expect.objectContaining({ "x-client-request-id": expect.any(String) }),
      }),
    );
    expect(
      (await db.createAuthoringAiAttemptRepository(f.repository).summary()).find(
        ({ operation }) => operation === "round_summary",
      ),
    ).toMatchObject({
      attempts: 1,
      usage: { reported: 1, inputTokens: "49", outputTokens: "21", estimatedUsdMicros: "91" },
    });
  });

  it("rechecks registry approval after reserving and releases an unsent attempt", async () => {
    const f = await fixture({ localSummaryProvider: true });
    const { round } = await sourceWithScoredCheckpoint(f);
    const selected = await reviewScoredCheckpoint(f, round);
    f.config.ROUND_SUMMARY_PILOT_EVIDENCE_REVISION = selected.binding.evidenceRevision;
    const { request } = await approvedGeneration(f, selected);
    const attempts = db.createAuthoringAiAttemptRepository(f.repository);
    const reserve = attempts.reserve.bind(attempts);
    const reserveSpy = vi.spyOn(attempts, "reserve").mockImplementation(async (input) => {
      const reservation = await reserve(input);
      expect(reservation).toBe("reserved");
      expect(await f.revokeSummaryProvider!()).toMatchObject({ status: "revoked" });
      return reservation;
    });
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const response = await f.app.inject(request);
    expect(response.statusCode, response.body).toBe(503);
    expect(reserveSpy).toHaveBeenCalledOnce();
    expect(fetcher).not.toHaveBeenCalled();
    expect(await attempts.getMonthlyAttemptUsage(f.workspaceId, new Date())).toBe(0);
  });

  it("rejects unsupported provider picks and leaves the approved evidence available for manual drafting", async () => {
    const f = await fixture({ localSummaryProvider: true });
    const { round } = await sourceWithScoredCheckpoint(f, [5, 4]);
    const selected = await reviewScoredCheckpoint(f, round, ["question-1"]);
    Object.assign(f.config, {
      ROUND_SUMMARY_PILOT_EVIDENCE_REVISION: selected.binding.evidenceRevision,
    });
    const { request, url } = await approvedGeneration(f, selected);
    const provider = vi
      .fn<typeof fetch>()
      .mockResolvedValue(summaryProviderResponse({ observations: ["question-2"], nextSteps: [] }));
    vi.stubGlobal("fetch", provider);
    const generated = await f.app.inject(request);
    expect(generated.statusCode, generated.body).toBe(502);
    expect(generated.json()).toMatchObject({ error: { code: "SUMMARY_GENERATION_FAILED" } });
    expect((await f.app.inject({ url, headers: f.headers })).json().draft).toBeNull();

    const manual = await f.app.inject({
      method: "PUT",
      url: `${url}/draft`,
      headers: f.headers,
      payload: checkpointDraftSelection,
    });
    expect(manual.statusCode, manual.body).toBe(200);
  });

  it("keeps exact manual evidence review available when the AI registry cannot be read", async () => {
    const createRegistry = db.createAuthoringAiRegistryRepository;
    const readDispatchState = vi.fn().mockRejectedValue(new Error("Synthetic registry outage"));
    vi.spyOn(db, "createAuthoringAiRegistryRepository").mockImplementation((repository) => {
      const registry = createRegistry(repository);
      vi.spyOn(registry, "getDispatchState").mockImplementation(readDispatchState);
      return registry;
    });
    const f = await fixture({ localSummaryProvider: true });
    const { round } = await sourceWithScoredCheckpoint(f, [5, 4]);
    const pilot = await reviewScoredCheckpoint(f, round, ["question-1"]);
    const other = await reviewScoredCheckpoint(f, round, ["question-2"]);
    f.config.ROUND_SUMMARY_PILOT_EVIDENCE_REVISION = pilot.binding.evidenceRevision;
    readDispatchState.mockClear();

    const unrelated = await f.app.inject(other.reviewRequest);
    expect(unrelated.statusCode, unrelated.body).toBe(200);
    expect(unrelated.json()).toEqual(other.review);
    expect(readDispatchState).not.toHaveBeenCalled();
    const matching = await f.app.inject(pilot.reviewRequest);
    expect(matching.statusCode, matching.body).toBe(200);
    expect(matching.json()).toEqual(pilot.review);
    expect(readDispatchState).toHaveBeenCalledOnce();
    const { url } = await approvedGeneration(f, pilot);
    const manual = await f.app.inject({
      method: "PUT",
      url: `${url}/draft`,
      headers: f.headers,
      payload: checkpointDraftSelection,
    });
    expect(manual.statusCode, manual.body).toBe(200);
  });

  it.each([
    { change: "operator pauses generation", status: 503, code: "SUMMARY_GENERATION_UNAVAILABLE" },
    { change: "creator session is revoked", status: 404, code: "SUMMARY_UNAVAILABLE" },
  ])(
    "does not send evidence if the $change after the initial checks",
    async ({ change, status, code }) => {
      const f = await fixture({ localSummaryProvider: true });
      const { round } = await sourceWithScoredCheckpoint(f);
      const selected = await reviewScoredCheckpoint(f, round, ["question-1"]);
      f.config.ROUND_SUMMARY_PILOT_EVIDENCE_REVISION = selected.binding.evidenceRevision;
      const { request } = await approvedGeneration(f, selected);
      const provider = vi
        .fn<typeof fetch>()
        .mockImplementation(async () => summaryProviderResponse(checkpointDraftSelection));
      vi.stubGlobal("fetch", provider);

      const getCreator = f.repository.getCreatorBySession.bind(f.repository);
      let checks = 0;
      let changed = false;
      vi.spyOn(f.repository, "getCreatorBySession").mockImplementation(async (tokenHash, now) => {
        const creator = await getCreator(tokenHash, now);
        checks += 1;
        if (checks === 3) {
          // The provider path has loaded the approval and is rechecking request access.
          if (change === "operator pauses generation") {
            await createPlatformRepository(f.repository).setWorkerControl("authoring-ai", true);
          } else {
            await f.repository.revokeCreatorSession(tokenHash);
          }
          changed = true;
        }
        return creator;
      });

      const response = await f.app.inject(request);
      expect(changed).toBe(true);
      expect(response.statusCode, response.body).toBe(status);
      expect(response.json()).toMatchObject({ error: { code } });
      expect(provider).not.toHaveBeenCalled();
    },
  );

  it.each([
    { change: "report is replaced", status: 409, code: "EVIDENCE_REVIEW_CHANGED" },
    { change: "reviewer loses access", status: 404, code: "SUMMARY_UNAVAILABLE" },
  ])(
    "discards provider output if the $change during generation",
    async ({ change, status, code }) => {
      const f = await fixture({ localSummaryProvider: true });
      const { round, report } = await sourceWithScoredCheckpoint(f, [5, 4]);
      const selected = await reviewScoredCheckpoint(f, round, ["question-1"]);
      Object.assign(f.config, {
        ROUND_SUMMARY_PILOT_EVIDENCE_REVISION: selected.binding.evidenceRevision,
      });
      const { request } = await approvedGeneration(f, selected);
      let signalStarted!: () => void;
      let finishOutput!: (response: Response) => void;
      const started = new Promise<void>((resolve) => {
        signalStarted = resolve;
      });
      const output = new Promise<Response>((resolve) => {
        finishOutput = resolve;
      });
      vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>().mockImplementation(async () => {
          signalStarted();
          return output;
        }),
      );

      const generation = f.app.inject(request).then((response) => response);
      await Promise.race([started, generation]);
      const reviewer = f.repository.users.get(f.creator.userId)!;
      try {
        const competing = await f.app.inject(request);
        expect(competing.statusCode, competing.body).toBe(409);
        expect(competing.json()).toMatchObject({
          error: { code: "SUMMARY_GENERATION_IN_PROGRESS" },
        });
        if (change === "report is replaced") {
          report.questions[0]!.prompt = "Replaced checkpoint";
          await f.repository.saveReport(f.workspaceId, report);
        } else {
          reviewer.role = "viewer";
        }
      } finally {
        finishOutput(summaryProviderResponse(checkpointDraftSelection));
      }
      const discarded = await generation;
      expect(discarded.statusCode, discarded.body).toBe(status);
      expect(discarded.json()).toEqual({
        error: expect.objectContaining({ code }),
      });
      reviewer.role = "owner";
      const latest = await f.app.inject({
        url: `${path(round)}/private-review`,
        headers: f.headers,
      });
      expect(latest.json()).toEqual({ current: null });
    },
  );

  it("keeps corrected and hidden Round summary rows through reload and final private approval", async () => {
    const f = await fixture();
    const { round } = await sourceWithScoredCheckpoint(f, [5, 4, 6]);
    const currentRequest = { url: `${path(round)}/private-review`, headers: f.headers };
    const beforeDraft = await f.app.inject(currentRequest);
    expect(beforeDraft.statusCode, beforeDraft.body).toBe(200);
    expect(beforeDraft.json()).toEqual({ current: null });

    const { saved, reviewRequest, binding, updateRequest } = await savePrivateReviewDraft(
      f,
      round,
      ["question-1", "question-2", "question-3"],
    );
    const { draft } = saved;
    const initial = await f.app.inject(currentRequest);
    expect(initial.statusCode, initial.body).toBe(200);
    expect(initial.headers["cache-control"]).toContain("no-store");
    expect(initial.json()).toEqual({
      current: {
        ...saved,
        review: {
          revision: 0,
          state: "editing",
          updatedAt: null,
          observations: [
            { ...draft.observations[0], hidden: false },
            { ...draft.observations[1], hidden: false },
          ],
          nextSteps: [{ ...draft.nextSteps[0], hidden: false }],
        },
      },
    });

    const edit = {
      expectedRevision: 0,
      state: "editing",
      observations: [
        { evidenceId: "question-1", hidden: true },
        { evidenceId: "question-3", hidden: false },
      ],
      nextSteps: [{ evidenceId: "question-2", hidden: true }],
    };
    const edited = await f.app.inject({ ...updateRequest, payload: edit });
    expect(edited.statusCode, edited.body).toBe(200);
    expect(edited.headers["cache-control"]).toContain("no-store");
    const correctedCitation = {
      evidenceId: "question-3",
      evidencePointer: "/evidence/2",
      evidenceRevision: binding.evidenceRevision,
      hidden: false,
    };
    const expectedObservations = [
      { ...draft.observations[0], hidden: true },
      { ...correctedCitation, text: "6 of 7 responses to question 3 were correct (85.7%)." },
    ];
    expect(edited.json()).toEqual({
      current: {
        ...saved,
        review: {
          revision: 1,
          state: "editing",
          updatedAt: expect.any(String),
          observations: expectedObservations,
          nextSteps: [{ ...draft.nextSteps[0], hidden: true }],
        },
      },
    });
    const reloaded = await f.app.inject(currentRequest);
    expect(reloaded.statusCode, reloaded.body).toBe(200);
    expect(reloaded.json()).toEqual(edited.json());

    const reportCitation = await f.app.inject({
      ...reviewRequest,
      payload: { ...reviewRequest.payload, expectedBinding: binding, citationId: "question-3" },
    });
    expect(reportCitation.statusCode, reportCitation.body).toBe(200);
    expect(reportCitation.json()).toEqual({
      binding,
      citation: { evidence: draft.evidence[2], reportPointer: "/questions/2" },
    });

    const finalRequest = {
      ...updateRequest,
      payload: {
        ...edit,
        expectedRevision: 1,
        state: "approved",
        nextSteps: [{ evidenceId: "question-3", hidden: false }],
      },
    };
    const finalized = await f.app.inject(finalRequest);
    expect(finalized.statusCode, finalized.body).toBe(200);
    expect(finalized.json()).toEqual({
      current: {
        ...saved,
        review: {
          revision: 2,
          state: "approved",
          updatedAt: expect.any(String),
          observations: expectedObservations,
          nextSteps: [
            {
              ...correctedCitation,
              action: "review_and_recheck",
              text: "Review the results for question 3 and consider checking the same concept again.",
            },
          ],
        },
      },
    });
    const replay = await f.app.inject(finalRequest);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(finalized.json());
    const reopen = await f.app.inject({
      ...updateRequest,
      payload: { ...edit, expectedRevision: 2 },
    });
    expect(reopen.statusCode, reopen.body).toBe(409);
    expect(reopen.json()).toMatchObject({ error: { code: "REVIEW_REVISION_CHANGED" } });
    expect((await f.app.inject(currentRequest)).json()).toEqual(finalized.json());

    const link = await publish(f, round);
    const publicRead = await f.app.inject({ url: link.publicPath, headers: link.headers });
    expect(publicRead.statusCode, publicRead.body).toBe(200);
    expect(publicRead.json().summary.nextSteps).toBe(link.payload.nextSteps);
    for (const body of [JSON.stringify(link.body), publicRead.body]) {
      expect(body).not.toContain(saved.approval.id);
      expect(body).not.toMatch(
        /private_review|evidenceRevision|review_and_recheck|6 of 7 responses/,
      );
    }
  });

  it("rejects invalid and conflicting private reviews and keeps the current review actor-scoped", async () => {
    const f = await fixture();
    const { round, report } = await sourceWithScoredCheckpoint(f, [5, 4, 6]);
    const { reviewRequest, updateRequest } = await savePrivateReviewDraft(f, round, [
      "question-1",
      "question-2",
    ]);
    const currentRequest = { url: `${path(round)}/private-review`, headers: f.headers };
    const firstEdit = {
      expectedRevision: 0,
      state: "editing",
      observations: [
        { evidenceId: "question-1", hidden: true },
        { evidenceId: "question-2", hidden: false },
      ],
      nextSteps: [{ evidenceId: "question-2", hidden: false }],
    };
    const otherEdit = {
      ...firstEdit,
      observations: firstEdit.observations.map((row) => ({ ...row, hidden: !row.hidden })),
      nextSteps: [{ evidenceId: "question-2", hidden: true }],
    };
    const privateProse = "SYNTHETIC_UNAPPROVED_REVIEW_TEXT";
    for (const payload of [
      {
        ...firstEdit,
        observations: [{ evidenceId: "question-3", hidden: false }, firstEdit.observations[1]!],
      },
      { ...firstEdit, nextSteps: [{ evidenceId: "question-1", hidden: false }] },
      {
        ...otherEdit,
        state: "approved",
        observations: otherEdit.observations.map((row) => ({ ...row, hidden: true })),
      },
      { ...firstEdit, text: privateProse },
    ]) {
      const invalid = await f.app.inject({ ...updateRequest, payload });
      expect(invalid.statusCode, invalid.body).toBe(422);
      expect(invalid.body).not.toContain(privateProse);
    }

    const competing = await Promise.all(
      [firstEdit, otherEdit].map((payload) => f.app.inject({ ...updateRequest, payload })),
    );
    expect(competing.map(({ statusCode }) => statusCode).sort()).toEqual([200, 409]);
    const accepted = competing.find(({ statusCode }) => statusCode === 200)!;
    const conflict = competing.find(({ statusCode }) => statusCode === 409)!;
    expect(conflict.json()).toMatchObject({ error: { code: "REVIEW_REVISION_CHANGED" } });
    expect(accepted.json()).toMatchObject({ current: { review: { revision: 1 } } });
    expect((await f.app.inject(currentRequest)).json()).toEqual(accepted.json());

    const editorHeaders = await signIn(f.app, "private-summary-review-editor@example.test");
    const { userId } = (await f.repository.getCreatorBySession(
      hashToken(editorHeaders.cookie.slice(editorHeaders.cookie.indexOf("=") + 1)),
      new Date(),
    ))!;
    f.repository.workspaceMembers.set(`${f.workspaceId}:${userId}`, {
      workspaceId: f.workspaceId,
      userId,
      role: "editor",
      joinedAt: new Date(),
    });
    const selected = await f.app.inject({
      method: "POST",
      url: `/v1/workspaces/${f.workspaceId}/select`,
      headers: editorHeaders,
    });
    expect(selected.statusCode, selected.body).toBe(200);
    expect((await f.app.inject({ ...reviewRequest, headers: editorHeaders })).statusCode).toBe(200);
    const editorRead = await f.app.inject({ ...currentRequest, headers: editorHeaders });
    expect(editorRead.statusCode, editorRead.body).toBe(200);
    expect(editorRead.json()).toEqual({ current: null });
    const editorDraft = await f.app.inject({ url: updateRequest.url, headers: editorHeaders });
    expect(editorDraft.statusCode, editorDraft.body).toBe(404);
    const editorWrite = await f.app.inject({
      ...updateRequest,
      headers: editorHeaders,
      payload: firstEdit,
    });
    expect(editorWrite.statusCode, editorWrite.body).toBe(404);

    report.questions[0]!.prompt = "Synthetic replacement after private review";
    await f.repository.saveReport(f.workspaceId, report);
    const replaced = await f.app.inject(currentRequest);
    expect(replaced.statusCode, replaced.body).toBe(200);
    expect(replaced.json()).toEqual({ current: null });
    const staleWrite = await f.app.inject({
      ...updateRequest,
      payload: { ...firstEdit, expectedRevision: 1 },
    });
    expect(staleWrite.statusCode, staleWrite.body).toBe(404);
  });

  it("opens the private review for the requested approval when another draft exists", async () => {
    const f = await fixture();
    const { round } = await sourceWithScoredCheckpoint(f, [5, 4, 6]);
    const first = await savePrivateReviewDraft(f, round, ["question-1", "question-2"]);
    const second = await savePrivateReviewDraft(f, round, [
      "question-1",
      "question-2",
      "question-3",
    ]);
    expect(first.saved.approval.id).not.toBe(second.saved.approval.id);

    const reopened = await f.app.inject({ url: first.updateRequest.url, headers: f.headers });
    expect(reopened.statusCode, reopened.body).toBe(200);
    expect(reopened.headers["cache-control"]).toContain("no-store");
    expect(reopened.json()).toMatchObject({
      current: { ...first.saved, review: { revision: 0, state: "editing" } },
    });
  });

  it("acknowledges the committed review even if another writer advances it before the response", async () => {
    const f = await fixture();
    const { round } = await sourceWithScoredCheckpoint(f, [5, 4, 6]);
    const { saved, updateRequest } = await savePrivateReviewDraft(f, round, [
      "question-1",
      "question-2",
    ]);
    const approvals = createRoundSummaryApprovalRepository(f.repository);
    const scope = {
      workspaceId: f.workspaceId,
      actorId: f.creator.userId,
      sessionId: round.id,
      approvalId: saved.approval.id,
      now: new Date(),
    };
    const firstEdit = {
      expectedRevision: 0,
      state: "editing" as const,
      observations: [
        { evidenceId: "question-1", hidden: true },
        { evidenceId: "question-2", hidden: false },
      ],
      nextSteps: [{ evidenceId: "question-2", hidden: false }],
    };
    const getCreator = f.repository.getCreatorBySession.bind(f.repository);
    const creatorCheck = vi.spyOn(f.repository, "getCreatorBySession");
    let advanced = false;
    creatorCheck.mockImplementation(async (token, now) => {
      if (!advanced && (await approvals.getDraftReview(scope))?.review?.revision === 1) {
        advanced = true;
        expect(
          await approvals.saveDraftReview(scope, {
            ...firstEdit,
            expectedRevision: 1,
            state: "approved",
          }),
        ).toMatchObject({ status: "saved", review: { revision: 2, state: "approved" } });
      }
      return getCreator(token, now);
    });

    const savedResponse = await f.app.inject({ ...updateRequest, payload: firstEdit });
    creatorCheck.mockRestore();
    expect(advanced).toBe(true);
    expect(savedResponse.statusCode, savedResponse.body).toBe(200);
    expect(savedResponse.json()).toMatchObject({
      current: { review: { revision: 1, state: "editing", observations: firstEdit.observations } },
    });
    const current = await f.app.inject({ url: updateRequest.url, headers: f.headers });
    expect(current.json()).toMatchObject({
      current: { review: { revision: 2, state: "approved" } },
    });
  });

  it("skips obsolete disclosure and evidence bindings during private review discovery", async () => {
    const f = await fixture();
    const { round } = await sourceWithScoredCheckpoint(f, [5, 4, 6]);
    const evidenceIds = ["question-1", "question-2"];
    const { binding, review } = await reviewScoredCheckpoint(f, round, evidenceIds);
    const approvals = createRoundSummaryApprovalRepository(f.repository);
    const sessionScope = {
      workspaceId: f.workspaceId,
      actorId: f.creator.userId,
      sessionId: round.id,
    };
    const request = { url: `${path(round)}/private-review`, headers: f.headers };
    const saveOutdatedDraft = async (disclosureRevision: number, savedAt: Date) => {
      const approval = await approvals.saveApproval({
        ...sessionScope,
        quizVersionId: f.repository.sessions.get(round.id)!.quizVersionId,
        reportId: binding.sourceId,
        reportRevision: binding.sourceRevision,
        disclosureRevision,
        evidenceRevision: hashToken(`synthetic-stale-binding-${disclosureRevision}`),
        evidenceIds,
        expiresAt: new Date(review.expiresAt),
        now: savedAt,
      });
      if (!approval) throw new Error("Expected the stored approval fixture");
      const draft = await approvals.saveDraft(
        { ...sessionScope, approvalId: approval.id, now: savedAt },
        checkpointDraftSelection,
      );
      expect(draft?.status).toBe("saved");
      return `${path(round)}/evidence-approvals/${approval.id}/review`;
    };

    const oldPolicyUrl = await saveOutdatedDraft(binding.disclosureRevision + 1, new Date());
    const empty = await f.app.inject(request);
    expect(empty.statusCode, empty.body).toBe(200);
    expect(empty.json()).toEqual({ current: null });

    const valid = await savePrivateReviewDraft(f, round, evidenceIds);
    const staleDigestUrl = await saveOutdatedDraft(
      binding.disclosureRevision,
      new Date(Date.parse(valid.saved.draft.savedAt) + 1),
    );
    const latest = await f.app.inject(request);
    expect(latest.statusCode, latest.body).toBe(200);
    expect(latest.json()).toMatchObject({ current: valid.saved });
    for (const url of [oldPolicyUrl, staleDigestUrl]) {
      const stale = await f.app.inject({ url, headers: f.headers });
      expect(stale.statusCode, stale.body).toBe(409);
      expect(stale.json()).toMatchObject({ error: { code: "EVIDENCE_REVIEW_CHANGED" } });
    }
  });

  it("saves one private draft from an exact approval and resolves its citation", async () => {
    const f = await fixture();
    const { round } = await sourceWithScoredCheckpoint(f);
    const { reviewRequest, review, binding, approveRequest } = await reviewScoredCheckpoint(
      f,
      round,
    );

    const approved = await f.app.inject(approveRequest);
    expect(approved.statusCode, approved.body).toBe(200);
    expect(approved.headers["cache-control"]).toContain("no-store");
    const { approval } = approved.json();
    expect(approved.json()).toEqual({
      approval: {
        id: expect.any(String),
        evidenceIds: checkpointDraftSelection.observations,
        binding,
        createdAt: expect.any(String),
        expiresAt: expect.any(String),
      },
      draft: null,
    });
    expect(Date.parse(approval.expiresAt)).toBeGreaterThan(Date.parse(approval.createdAt));
    expect(Date.parse(approval.expiresAt)).toBeLessThanOrEqual(Date.parse(review.expiresAt));
    const readRequest = { url: `${approveRequest.url}/${approval.id}`, headers: f.headers };
    const saveRequest = {
      ...readRequest,
      method: "PUT",
      url: `${readRequest.url}/draft`,
      payload: checkpointDraftSelection,
    } as const;
    const beforeSave = await f.app.inject(readRequest);
    expect(beforeSave.statusCode, beforeSave.body).toBe(200);
    expect(beforeSave.json()).toEqual(approved.json());
    const repeatedApproval = await f.app.inject(approveRequest);
    expect(repeatedApproval.statusCode, repeatedApproval.body).toBe(200);
    expect(repeatedApproval.json()).toEqual(approved.json());

    const saved = await f.app.inject(saveRequest);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.headers["cache-control"]).toContain("no-store");
    const evidence = {
      id: "question-1",
      kind: "question_accuracy",
      numerator: 5,
      denominator: 7,
      percent: 71.4,
    };
    const citation = {
      evidenceId: evidence.id,
      evidencePointer: "/evidence/0",
      evidenceRevision: binding.evidenceRevision,
    };
    expect(saved.json()).toEqual({
      approval,
      draft: {
        savedAt: expect.any(String),
        purpose: "private_review",
        binding,
        evidence: [evidence],
        observations: [
          { ...citation, text: "5 of 7 responses to question 1 were correct (71.4%)." },
        ],
        nextSteps: [
          {
            ...citation,
            action: "review_and_recheck",
            text: "Review the results for question 1 and consider checking the same concept again.",
          },
        ],
      },
    });
    const reportCitation = await f.app.inject({
      ...reviewRequest,
      payload: { ...reviewRequest.payload, expectedBinding: binding, citationId: evidence.id },
    });
    expect(reportCitation.statusCode, reportCitation.body).toBe(200);
    expect(reportCitation.json()).toEqual({
      binding,
      citation: { evidence, reportPointer: "/questions/0" },
    });

    const replay = await f.app.inject(saveRequest);
    expect(replay.statusCode, replay.body).toBe(200);
    expect(replay.json()).toEqual(saved.json());
    const conflict = await f.app.inject({
      ...saveRequest,
      payload: { ...checkpointDraftSelection, nextSteps: [] },
    });
    expect(conflict.statusCode, conflict.body).toBe(409);
    expect(conflict.json()).toMatchObject({ error: { code: "SUMMARY_DRAFT_ALREADY_SAVED" } });
    const read = await f.app.inject(readRequest);
    expect(read.statusCode, read.body).toBe(200);
    expect(read.headers["cache-control"]).toContain("no-store");
    expect(read.json()).toEqual(saved.json());
    const approvedAgain = await f.app.inject(approveRequest);
    expect(approvedAgain.statusCode, approvedAgain.body).toBe(200);
    expect(approvedAgain.json()).toEqual(saved.json());

    expect(
      await createSessionSummaryRepository(f.repository).getSnapshot(f.workspaceId, round),
    ).toBeNull();
    const preview = await f.app.inject({ url: path(round), headers: f.headers });
    expect(preview.statusCode, preview.body).toBe(200);
    const link = await publish(f, round);
    const publicRead = await f.app.inject({ url: link.publicPath, headers: link.headers });
    expect(publicRead.statusCode, publicRead.body).toBe(200);
    expect(publicRead.json().summary).toEqual({
      ...preview.json().summary,
      nextSteps: link.payload.nextSteps,
    });
    for (const responseBody of [preview.body, JSON.stringify(link.body), publicRead.body]) {
      expect(responseBody).not.toContain(approval.id);
      expect(responseBody).not.toMatch(/private_review|evidenceRevision|review_and_recheck/);
    }
  });

  it("rejects unsupported selections and keeps an approval scoped to its creator", async () => {
    const f = await fixture();
    const { round } = await sourceWithScoredCheckpoint(f);
    const { reviewRequest, approveRequest } = await reviewScoredCheckpoint(f, round);
    const approved = await f.app.inject(approveRequest);
    expect(approved.statusCode, approved.body).toBe(200);
    const readRequest = { url: `${approveRequest.url}/${approved.json().approval.id}` };
    const saveRequest = {
      method: "PUT",
      url: `${readRequest.url}/draft`,
      payload: checkpointDraftSelection,
    } as const;
    const privateProse = "SYNTHETIC_UNAPPROVED_PROSE";
    for (const payload of [
      { ...checkpointDraftSelection, observations: ["question-2"], nextSteps: [] },
      {
        ...checkpointDraftSelection,
        nextSteps: [{ evidenceId: "question-1", action: "publish" }],
      },
      { ...checkpointDraftSelection, summary: privateProse },
    ]) {
      const invalid = await f.app.inject({ ...saveRequest, headers: f.headers, payload });
      expect(invalid.statusCode, invalid.body).toBe(422);
      expect(invalid.body).not.toContain(privateProse);
    }
    const afterInvalid = await f.app.inject({ ...readRequest, headers: f.headers });
    expect(afterInvalid.statusCode, afterInvalid.body).toBe(200);
    expect(afterInvalid.json()).toEqual(approved.json());
    const saved = await f.app.inject({ ...saveRequest, headers: f.headers });
    expect(saved.statusCode, saved.body).toBe(200);

    expect((await f.app.inject(readRequest)).statusCode).toBe(401);
    expect((await f.app.inject(saveRequest)).statusCode).toBe(401);
    const editorHeaders = await signIn(f.app, "another-summary-editor@example.test");
    expect((await f.app.inject({ ...readRequest, headers: editorHeaders })).statusCode).toBe(404);
    const { userId } = (await f.repository.getCreatorBySession(
      hashToken(editorHeaders.cookie.slice(editorHeaders.cookie.indexOf("=") + 1)),
      new Date(),
    ))!;
    f.repository.workspaceMembers.set(`${f.workspaceId}:${userId}`, {
      workspaceId: f.workspaceId,
      userId,
      role: "editor",
      joinedAt: new Date(),
    });
    const selected = await f.app.inject({
      method: "POST",
      url: `/v1/workspaces/${f.workspaceId}/select`,
      headers: editorHeaders,
    });
    expect(selected.statusCode, selected.body).toBe(200);
    expect((await f.app.inject({ ...reviewRequest, headers: editorHeaders })).statusCode).toBe(200);
    expect((await f.app.inject({ ...readRequest, headers: editorHeaders })).statusCode).toBe(404);
    expect((await f.app.inject({ ...saveRequest, headers: editorHeaders })).statusCode).toBe(404);

    f.repository.users.get(f.creator.userId)!.role = "viewer";
    expect((await f.app.inject(approveRequest)).statusCode).toBe(403);
    expect((await f.app.inject({ ...readRequest, headers: f.headers })).statusCode).toBe(403);
    expect((await f.app.inject({ ...saveRequest, headers: f.headers })).statusCode).toBe(403);
  });

  it.each(["replaced", "expired", "deleted"] as const)(
    "withholds a saved private draft when its Round report is %s",
    async (change) => {
      const f = await fixture();
      const { round, report } = await sourceWithScoredCheckpoint(f);
      const { reviewRequest, binding, approveRequest } = await reviewScoredCheckpoint(f, round);
      const approved = await f.app.inject(approveRequest);
      expect(approved.statusCode, approved.body).toBe(200);
      const readRequest = {
        url: `${approveRequest.url}/${approved.json().approval.id}`,
        headers: f.headers,
      };
      const saveRequest = {
        ...readRequest,
        method: "PUT",
        url: `${readRequest.url}/draft`,
        payload: checkpointDraftSelection,
      } as const;
      expect((await f.app.inject(saveRequest)).statusCode).toBe(200);

      if (change === "replaced") {
        report.questions[0]!.prompt = "Synthetic replacement with the same report ID";
        await f.repository.saveReport(f.workspaceId, report);
        const replacement = await f.app.inject(reviewRequest);
        expect(replacement.statusCode, replacement.body).toBe(200);
        expect(replacement.json().reportId).toBe(report.id);
        expect(replacement.json().binding.sourceRevision).not.toBe(binding.sourceRevision);
        const stale = await f.app.inject(approveRequest);
        expect(stale.statusCode, stale.body).toBe(409);
        expect(stale.json()).toMatchObject({ error: { code: "EVIDENCE_REVIEW_CHANGED" } });
      } else if (change === "expired") {
        f.repository.sessions.get(round.id)!.retentionExpiresAt = new Date(Date.now() - 1000);
      } else {
        await f.repository.deleteSession(f.workspaceId, round.id);
      }

      for (const request of [readRequest, saveRequest]) {
        const unavailable = await f.app.inject(request);
        expect(unavailable.statusCode, unavailable.body).toBe(404);
        expect(unavailable.json()).not.toHaveProperty("approval");
        expect(unavailable.json()).not.toHaveProperty("draft");
      }
    },
  );

  it.each(["workspace suspended", "role downgraded", "report replaced"] as const)(
    "withholds a private draft when its source or access changes during reconstruction (%s)",
    async (change) => {
      const f = await fixture();
      const { round, report } = await sourceWithScoredCheckpoint(f);
      const { approveRequest } = await reviewScoredCheckpoint(f, round);
      const approved = await f.app.inject(approveRequest);
      expect(approved.statusCode, approved.body).toBe(200);
      const url = `${approveRequest.url}/${approved.json().approval.id}`;
      const saved = await f.app.inject({
        method: "PUT",
        url: `${url}/draft`,
        headers: f.headers,
        payload: checkpointDraftSelection,
      });
      expect(saved.statusCode, saved.body).toBe(200);

      const loadReport = f.repository.getVersionedReportBySession.bind(f.repository);
      vi.spyOn(f.repository, "getVersionedReportBySession")
        .mockImplementationOnce(loadReport)
        .mockImplementationOnce(async (workspaceId, sessionId) => {
          const value = await loadReport(workspaceId, sessionId);
          if (change === "workspace suspended") {
            await createPlatformRepository(f.repository).updateWorkspaceStatus(
              workspaceId,
              "suspended",
            );
          } else if (change === "role downgraded") {
            f.repository.users.get(f.creator.userId)!.role = "viewer";
            f.repository.workspaceMembers.get(`${workspaceId}:${f.creator.userId}`)!.role =
              "viewer";
          } else {
            report.questions[0]!.prompt =
              "Synthetic report replacement during draft reconstruction";
            await f.repository.saveReport(workspaceId, report);
          }
          return value;
        });

      const response = await f.app.inject({ url, headers: f.headers });
      expect(response.statusCode, response.body).toBe(404);
      expect(response.json()).not.toHaveProperty("approval");
      expect(response.json()).not.toHaveProperty("draft");
    },
  );

  it("rejects a stored draft from a different disclosure revision", async () => {
    const f = await fixture();
    const { round, report } = await sourceWithScoredCheckpoint(f);
    const { review, binding, approveRequest } = await reviewScoredCheckpoint(f, round);
    const approvals = createRoundSummaryApprovalRepository(f.repository);
    const scope = { workspaceId: f.workspaceId, actorId: f.creator.userId, sessionId: round.id };
    const stored = await approvals.saveApproval({
      ...scope,
      quizVersionId: f.repository.sessions.get(round.id)!.quizVersionId,
      reportId: report.id,
      reportRevision: binding.sourceRevision,
      disclosureRevision: binding.disclosureRevision + 1,
      evidenceRevision: binding.evidenceRevision,
      evidenceIds: checkpointDraftSelection.observations,
      expiresAt: new Date(review.expiresAt),
      now: new Date(),
    });
    expect(stored).not.toBeNull();
    expect(
      await approvals.saveDraft(
        { ...scope, approvalId: stored!.id, now: new Date() },
        checkpointDraftSelection,
      ),
    ).toMatchObject({ status: "saved" });

    const response = await f.app.inject({
      url: `${approveRequest.url}/${stored!.id}`,
      headers: f.headers,
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: {
        code: "EVIDENCE_REVIEW_CHANGED",
        message: expect.any(String),
      },
    });
  });

  it("allows private Round evidence review only in the source workspace", async () => {
    const f = await fixture();
    const s = await source(f, "round");
    const url = `${path(s)}/evidence-review`;
    const request = { method: "POST", url, payload: { evidenceIds: [] } } as const;

    expect((await f.app.inject(request)).statusCode).toBe(401);
    const session = f.repository.sessions.get(s.id)!;
    session.workspaceId = randomUUID();
    expect((await f.app.inject({ ...request, headers: f.headers })).statusCode).toBe(404);
    session.workspaceId = f.workspaceId;
    const review = await f.app.inject({ ...request, headers: f.headers });
    expect(review.statusCode, review.body).toBe(200);
    expect(review.headers["cache-control"]).toContain("no-store");
    expect(review.json()).toMatchObject({
      policyVersion: 1,
      reportId: expect.any(String),
      reportGeneratedAt: expect.any(String),
      expiresAt: expect.any(String),
      eligibleEvidence: [],
      initialAccuracyRequires: null,
      selectedEvidence: [],
      ineligibleEvidenceIds: [],
    });
    expect(review.body).not.toContain("Synthetic");
    expect(
      await createSessionSummaryRepository(f.repository).getSnapshot(f.workspaceId, s),
    ).toBeNull();

    const duplicates = await f.app.inject({
      ...request,
      headers: f.headers,
      payload: { evidenceIds: ["question-1", "question-1"] },
    });
    expect(duplicates.statusCode).toBe(422);
    const member = f.repository.users.get(f.creator.userId)!;
    member.role = "editor";
    f.config.FEATURE_SESSION_SUMMARIES = false;
    expect((await f.app.inject({ ...request, headers: f.headers })).statusCode).toBe(404);
    f.config.FEATURE_SESSION_SUMMARIES = true;
    expect((await f.app.inject({ ...request, headers: f.headers })).statusCode).toBe(200);
    const platform = createPlatformRepository(f.repository);
    await platform.updateWorkspaceStatus(f.workspaceId, "suspended");
    expect((await f.app.inject({ ...request, headers: f.headers })).statusCode).toBe(404);
    await platform.updateWorkspaceStatus(f.workspaceId, "active");
    const organization = (await platform.getOrganizationForWorkspace(f.workspaceId))!;
    await platform.updateOrganizationStatus(organization.id, "suspended");
    expect((await f.app.inject({ ...request, headers: f.headers })).statusCode).toBe(404);
    await platform.updateOrganizationStatus(organization.id, "active");
    member.role = "viewer";
    expect((await f.app.inject({ ...request, headers: f.headers })).statusCode).toBe(403);
  });

  it("keeps Round summaries and evidence review available before report revisions are deployed", async () => {
    const f = await fixture();
    const { round: s, report } = await sourceWithScoredCheckpoint(f);
    const versionedReads = vi
      .spyOn(f.repository, "getVersionedReportBySession")
      .mockResolvedValue(null);

    const summaries = createSessionSummaryRepository(f.repository);
    expect(await summaries.getSnapshot(f.workspaceId, s)).toBeNull();
    const preview = await f.app.inject({ url: path(s), headers: f.headers });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().summary.questions).toMatchObject([
      { accuracy: { correct: 5, responses: 7, percent: 71.4 } },
    ]);
    expect(await summaries.getSnapshot(f.workspaceId, s)).toBeNull();
    const firstShare = await publish(f, s);
    expect(firstShare.body.replayed).toBe(false);

    const review = (evidenceIds: string[]) =>
      f.app.inject({
        method: "POST",
        url: `${path(s)}/evidence-review`,
        headers: f.headers,
        payload: { evidenceIds },
      });
    const evidence = {
      id: "question-1",
      kind: "question_accuracy",
      numerator: 5,
      denominator: 7,
      percent: 71.4,
    };
    const inventory = await review([]);
    expect(inventory.statusCode).toBe(200);
    expect(inventory.json()).toMatchObject({
      reportId: report.id,
      eligibleEvidence: [evidence],
      selectedEvidence: [],
      ineligibleEvidenceIds: [],
      binding: null,
    });
    expect(versionedReads).not.toHaveBeenCalled();
    const selection = await review([evidence.id]);
    expect(selection.statusCode).toBe(200);
    expect(selection.json()).toMatchObject({
      reportId: report.id,
      selectedEvidence: [evidence],
      ineligibleEvidenceIds: [],
      binding: null,
    });
  });

  it("withholds private Round evidence when workspace deletion starts during report retrieval", async () => {
    const f = await fixture();
    const s = await source(f, "round");
    const getSource = f.repository.getReportBySession.bind(f.repository);
    vi.spyOn(f.repository, "getReportBySession").mockImplementationOnce(
      async (workspaceId, sessionId) => {
        const report = await getSource(workspaceId, sessionId);
        await f.repository.claimWorkspaceMediaDeletion(workspaceId);
        return report;
      },
    );

    const review = await f.app.inject({
      method: "POST",
      url: `${path(s)}/evidence-review`,
      headers: f.headers,
      payload: { evidenceIds: [] },
    });

    expect(await f.repository.workspaceDeletionStarted(f.workspaceId)).toBe(true);
    expect(await getSource(f.workspaceId, s.id)).toMatchObject({ status: "ready" });
    expect(review.statusCode).toBe(404);
    expect(review.json()).toEqual({
      error: { code: "SUMMARY_UNAVAILABLE", message: "This summary is unavailable or has expired" },
    });
  });

  it("reviews exact eligible report counts and still requires a retained, ready source", async () => {
    const f = await fixture();
    const s = await source(f, "round");
    const session = f.repository.sessions.get(s.id)!;
    const quiz = QuizDraftSchema.parse({
      title: "Synthetic private title",
      questions: Array.from({ length: 2 }, scoredCheckpoint),
    });
    session.state.quiz = quiz;
    const report = (await f.repository.getReportBySession(f.workspaceId, s.id))!;
    report.metrics.participantCount = 7;
    report.metrics.answerCount = 11;
    report.questions = quiz.questions.map(({ id, prompt }, index) => ({
      questionId: id,
      prompt,
      responses: index === 0 ? 7 : 4,
      correct: index === 0 ? 5 : 3,
      accuracyPercent: index === 0 ? 71.4 : 75,
      difficult: false,
    }));
    await f.repository.saveReport(f.workspaceId, report);

    const review = (evidenceIds: string[], extra: Record<string, unknown> = {}) =>
      f.app.inject({
        method: "POST",
        url: `${path(s)}/evidence-review`,
        headers: f.headers,
        payload: { evidenceIds, ...extra },
      });
    const evidence = {
      id: "question-1",
      kind: "question_accuracy",
      numerator: 5,
      denominator: 7,
      percent: 71.4,
    };
    const valid = await review(["question-1"]);
    expect(valid.statusCode, valid.body).toBe(200);
    expect(valid.json()).toEqual({
      policyVersion: 1,
      reportId: report.id,
      reportGeneratedAt: report.generatedAt,
      expiresAt: session.retentionExpiresAt.toISOString(),
      eligibleEvidence: [evidence],
      initialAccuracyRequires: null,
      selectedEvidence: [evidence],
      ineligibleEvidenceIds: [],
      binding: {
        sourceKind: "round_report",
        sourceId: report.id,
        sourceRevision: expect.any(String),
        disclosureRevision: 1,
        evidenceRevision: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    });
    expect(valid.body).not.toContain("Synthetic private");
    expect((await review(["question-1", "question-2"])).json()).toMatchObject({
      binding: null,
      selectedEvidence: [],
      ineligibleEvidenceIds: ["question-2"],
    });

    const binding = valid.json().binding;
    const citation = { expectedBinding: binding, citationId: "question-1" };
    const matched = await review(["question-1"], citation);
    expect(matched.statusCode, matched.body).toBe(200);
    expect(matched.json()).toEqual({
      binding,
      citation: { evidence, reportPointer: "/questions/0" },
    });
    expect((await review(["question-1"], { citationId: "question-1" })).statusCode).toBe(422);
    expect(
      (await review(["question-1"], { ...citation, citationId: "question-2" })).statusCode,
    ).toBe(404);
    const stalePolicy = await review(["question-1"], {
      ...citation,
      expectedBinding: { ...binding, disclosureRevision: binding.disclosureRevision + 1 },
    });
    expect(stalePolicy.statusCode).toBe(409);
    expect(stalePolicy.json()).not.toHaveProperty("eligibleEvidence");
    const member = f.repository.users.get(f.creator.userId)!;
    member.role = "viewer";
    expect((await review(["question-1"], citation)).statusCode).toBe(403);
    member.role = "owner";
    const loadReport = f.repository.getVersionedReportBySession.bind(f.repository);
    vi.spyOn(f.repository, "getVersionedReportBySession").mockImplementationOnce(
      async (workspaceId, sessionId) => {
        const retained = await loadReport(workspaceId, sessionId);
        member.role = "viewer";
        return retained;
      },
    );
    expect((await review(["question-1"], citation)).statusCode).toBe(404);
    member.role = "owner";

    const mismatchedSelection = await review(["question-1", "question-2"], citation);
    expect(mismatchedSelection.statusCode).toBe(409);
    expect(mismatchedSelection.json()).not.toHaveProperty("citation");

    report.questions[0]!.prompt = "Synthetic rewritten report checkpoint";
    await f.repository.saveReport(f.workspaceId, report);
    const replacement = await review(["question-1"]);
    expect(replacement.json()).toMatchObject({
      reportId: report.id,
      reportGeneratedAt: report.generatedAt,
      selectedEvidence: [evidence],
    });
    expect(replacement.json().binding.sourceRevision).not.toBe(binding.sourceRevision);
    expect((await review(["question-1"], citation)).statusCode).toBe(409);

    await f.repository.saveReport(f.workspaceId, { ...report, status: "pending" });
    expect((await review(["question-1"])).statusCode).toBe(404);
    await f.repository.saveReport(f.workspaceId, report);
    session.retentionExpiresAt = new Date(Date.now() - 1000);
    expect((await review(["question-1"])).statusCode).toBe(404);
  });

  it.each([
    { change: "replaced", status: 409, code: "EVIDENCE_REVIEW_CHANGED" },
    { change: "deleted", status: 404, code: "SUMMARY_UNAVAILABLE" },
  ])(
    "withholds a citation when its report is $change during access checks",
    async ({ change, status, code }) => {
      const f = await fixture();
      const { round: s, report } = await sourceWithScoredCheckpoint(f);

      const url = `${path(s)}/evidence-review`;
      const evidenceIds = ["question-1"];
      const first = await f.app.inject({
        method: "POST",
        url,
        headers: f.headers,
        payload: { evidenceIds },
      });
      expect(first.statusCode).toBe(200);
      const expectedBinding = first.json().binding;
      expect(expectedBinding).toBeTruthy();

      const checkDeletion = f.repository.workspaceDeletionStarted.bind(f.repository);
      vi.spyOn(f.repository, "workspaceDeletionStarted").mockImplementationOnce(
        async (workspaceId) => {
          if (change === "deleted") {
            await f.repository.deleteSession(workspaceId, s.id);
          } else {
            report.questions[0]!.prompt = "Synthetic replacement during citation lookup";
            await f.repository.saveReport(workspaceId, report);
          }
          return checkDeletion(workspaceId);
        },
      );
      const response = await f.app.inject({
        method: "POST",
        url,
        headers: f.headers,
        payload: { evidenceIds, expectedBinding, citationId: "question-1" },
      });
      expect(response.statusCode, response.body).toBe(status);
      expect(response.json()).toMatchObject({ error: { code } });
      expect(response.json()).not.toHaveProperty("citation");
    },
  );

  it("keeps private debrief recovery sources accurate when earlier report rows are withheld", async () => {
    const f = await fixture();
    const opinion = {
      ...scoredCheckpoint(),
      purpose: "opinion",
      delivery: "recheck",
      basePoints: 0,
    };
    const first = { ...scoredCheckpoint(), linkedRecheckQuestionId: opinion.id };
    const second = { ...scoredCheckpoint(), prompt: "Synthetic source for the third recovery row" };
    const content = QuizDraftSchema.parse({
      title: "Synthetic Round with an opinion follow-up",
      questions: [first, second, opinion],
    });
    const { round: s, report } = await sourceWithPublishedRound(f, content);
    if (!("recovery" in report)) throw new Error("The fixture requires a paired recovery report");
    report.metrics.participantCount = 12;
    report.metrics.answerCount = 41;
    report.questions = [first, second].map(({ id, prompt }) => ({
      questionId: id,
      prompt,
      responses: 12,
      correct: 3,
      accuracyPercent: 25,
      difficult: true,
    }));
    const recovery = (
      sourceQuestionId: string,
      recheckQuestionId: string,
      eligible: number,
    ): (typeof report.recovery)[number] => ({
      sourceQuestionId,
      recheckQuestionId,
      sourceRoundId: randomUUID(),
      recheckRoundId: randomUUID(),
      evidenceType: sourceQuestionId === recheckQuestionId ? "revote" : "linked_recheck",
      recovered: eligible / 2,
      initiallyIncorrectWithBoth: eligible,
      recoveryPercent: 50,
      smallSample: eligible < 5,
    });
    report.recovery = [
      recovery(first.id, first.id, 4),
      recovery(first.id, opinion.id, 6),
      recovery(second.id, second.id, 6),
    ];
    await f.repository.saveReport(f.workspaceId, report);

    const review = (evidenceIds: string[], extra: Record<string, unknown> = {}) =>
      f.app.inject({
        method: "POST",
        url: `${path(s)}/evidence-review`,
        headers: f.headers,
        payload: { evidenceIds, ...extra },
      });
    const valid = await review(["recovery-2"]);
    expect(valid.statusCode, valid.body).toBe(200);
    expect(valid.json().eligibleEvidence.map(({ id }: { id: string }) => id)).toEqual([
      "question-1",
      "question-2",
      "recovery-2",
    ]);
    expect(valid.json()).toMatchObject({
      selectedEvidence: [
        { id: "recovery-2", kind: "revote_recovery", numerator: 3, denominator: 6, percent: 50 },
      ],
      ineligibleEvidenceIds: [],
    });
    expect(
      (
        await review(["recovery-2"], {
          expectedBinding: valid.json().binding,
          citationId: "recovery-2",
        })
      ).json(),
    ).toMatchObject({ citation: { reportPointer: "/recovery/2" } });
    expect((await review(["recovery-1", "recovery-2"])).json()).toMatchObject({
      selectedEvidence: [],
      ineligibleEvidenceIds: ["recovery-1"],
    });
    const preview = await f.app.inject({ url: path(s), headers: f.headers });
    expect(preview.json().summary.recovery).toHaveLength(2);

    const url = `${path(s)}/debrief`;
    const debrief = await f.app.inject({ url, headers: f.headers });
    const reviewed = valid.json();
    const finding = {
      evidence: reviewed.selectedEvidence[0],
      reportPointer: "/recovery/2",
      sourceLabel: second.prompt,
    };
    expect(debrief.statusCode, debrief.body).toBe(200);
    expect(
      debrief
        .json()
        .findings.filter(
          ({ evidence }: { evidence: { kind: string } }) => evidence.kind === "revote_recovery",
        ),
    ).toEqual([finding]);
    const saved = await f.app.inject({
      method: "PUT",
      url,
      headers: f.headers,
      payload: {
        expectedRevision: 0,
        expectedBinding: reviewed.binding,
        evidenceId: "recovery-2",
        observation: "Synthetic observation",
        nextAction: "Synthetic next action",
      },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().current).toMatchObject(finding);
    expect((await f.app.inject({ url, headers: f.headers })).json().current).toMatchObject(finding);
  });

  it.each(["revocation", "source deletion", "publisher demotion"] as const)(
    "withholds rendered bytes when %s occurs during export",
    async (mode) => {
      let duringRender = async () => {};
      const f = await fixture({
        summaryExports: {
          render: async () => {
            await duringRender();
            return {
              bytes: Buffer.from("%PDF-SYNTHETIC_SHOULD_NOT_ESCAPE"),
              contentType: "application/pdf",
              extension: "pdf",
            };
          },
          close: async () => {},
        },
      });
      const s = await source(f, "round");
      const link = await publish(f, s);
      duringRender = async () => {
        if (mode === "revocation")
          await f.app.inject({
            method: "DELETE",
            url: `${path(s)}/shares/${link.body.share.id}`,
            headers: f.headers,
          });
        if (mode === "source deletion") await f.repository.deleteSession(f.workspaceId, s.id);
        if (mode === "publisher demotion")
          f.repository.users.get(f.creator.userId)!.role = "viewer";
      };
      const response = await f.app.inject({
        method: "POST",
        url: `${link.publicPath}/export`,
        headers: link.headers,
        payload: { format: "pdf" },
      });
      expect(response.statusCode, response.body).toBe(404);
      expect(response.body).not.toContain("SHOULD_NOT_ESCAPE");
    },
  );

  it.each(["round", "presentation", "survey"] as const)(
    "publishes and downloads one aggregate %s snapshot, then revokes every format",
    async (kind) => {
      const f = await fixture();
      const s = await source(f, kind);
      const preview = await f.app.inject({ url: path(s), headers: f.headers });
      expect(preview.statusCode, preview.body).toBe(200);
      expect(preview.json().capabilities).toMatchObject({
        canCreateShare: true,
        canRevokeShare: true,
        downloadFormats: ["pdf", "png", "xlsx"],
      });
      const link = await publish(f, s);
      expect(new URL(link.body.url).search).toBe("");
      expect(link.body).not.toHaveProperty("tokenHash");
      const publicRead = await f.app.inject({ url: link.publicPath, headers: link.headers });
      expect(publicRead.statusCode, publicRead.body).toBe(200);
      expect(publicRead.headers["cache-control"]).toContain("no-store");
      expect(publicRead.headers["x-robots-tag"]).toContain("noindex");
      expect(publicRead.json().summary).toEqual({
        ...preview.json().summary,
        nextSteps: link.payload.nextSteps,
      });
      expect(publicRead.body).not.toMatch(
        /EXCLUDED|tokenHash|actorId|workspaceId|participantId|sessionId|leaderboard/,
      );
      for (const [format, mime, signature] of [
        ["pdf", "application/pdf", "%PDF"],
        ["png", "image/png", "PNG"],
        ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "PK"],
      ] as const) {
        const download = await f.app.inject({
          method: "POST",
          url: `${link.publicPath}/export`,
          headers: link.headers,
          payload: { format, locale: "ja-JP" },
        });
        expect(download.statusCode, download.body.slice(0, 200)).toBe(200);
        expect(download.headers["content-type"]).toContain(mime);
        expect(download.rawPayload.subarray(0, 8).toString("latin1")).toContain(signature);
      }
      const replay = await f.app.inject({
        method: "POST",
        url: `${path(s)}/shares`,
        headers: f.headers,
        payload: link.payload,
      });
      expect(replay.statusCode, replay.body).toBe(200);
      expect(replay.json()).toMatchObject({
        url: null,
        replayed: true,
        share: { id: link.body.share.id },
      });
      const revoke = await f.app.inject({
        method: "DELETE",
        url: `${path(s)}/shares/${link.body.share.id}`,
        headers: f.headers,
      });
      expect(revoke.statusCode, revoke.body).toBe(204);
      expect((await f.app.inject({ url: link.publicPath, headers: link.headers })).statusCode).toBe(
        404,
      );
      for (const format of ["pdf", "png", "xlsx"])
        expect(
          (
            await f.app.inject({
              method: "POST",
              url: `${link.publicPath}/export`,
              headers: link.headers,
              payload: { format },
            })
          ).statusCode,
        ).toBe(404);
    },
  );

  it("preserves accepted reads, exact retries and revocation while new writers are paused", async () => {
    const f = await fixture();
    const s = await source(f, "round");
    const link = await publish(f, s);
    f.config.FEATURE_SESSION_SUMMARIES = false;
    expect((await f.app.inject({ url: featuresPath(s), headers: f.headers })).json()).toEqual({
      enabled: true,
    });
    expect(
      (await f.app.inject({ url: path(s), headers: f.headers })).json().capabilities.canCreateShare,
    ).toBe(false);
    const replay = await f.app.inject({
      method: "POST",
      url: `${path(s)}/shares`,
      headers: f.headers,
      payload: link.payload,
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().replayed).toBe(true);
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: `${path(s)}/shares`,
          headers: f.headers,
          payload: { ...link.payload, idempotencyKey: randomUUID() },
        })
      ).statusCode,
    ).toBe(404);
    expect((await f.app.inject({ url: link.publicPath, headers: link.headers })).statusCode).toBe(
      200,
    );
    expect(
      (
        await f.app.inject({
          method: "DELETE",
          url: `${path(s)}/shares/${link.body.share.id}`,
          headers: f.headers,
        })
      ).statusCode,
    ).toBe(204);
  });

  it.each(["round", "presentation", "survey"] as const)(
    "keeps paused feature probes scoped to the retained %s source",
    async (kind) => {
      const f = await fixture();
      const retained = await source(f, kind);
      const unrelated = await source(f, kind);
      await publish(f, retained);
      for (const gate of ["flag", "allowlist"] as const) {
        f.config.FEATURE_SESSION_SUMMARIES = gate !== "flag";
        f.config.CORE_PARITY_WORKSPACE_ALLOWLIST = gate === "allowlist" ? [] : [f.workspaceId];
        for (const [s, enabled] of [
          [retained, true],
          [unrelated, false],
          [{ kind, id: randomUUID() }, false],
        ] as const) {
          const response = await f.app.inject({ url: featuresPath(s), headers: f.headers });
          expect(response.statusCode, response.body).toBe(200);
          expect(response.json()).toEqual({ enabled });
        }
      }
      f.config.FEATURE_SESSION_SUMMARIES = false;
      const magic = await f.app.inject({
        method: "POST",
        url: "/v1/auth/magic-link",
        payload: {
          email: "summary-outsider@example.test",
          segment: "workplace",
          acceptPolicies: true,
        },
      });
      const token = new URL(magic.json().debugUrl).searchParams.get("token");
      const verified = await verifyEmailAndSignIn(
        f.app,
        `/v1/auth/verify?token=${token}`,
        "summary-outsider@example.test",
      );
      const cookie = String(verified.headers["set-cookie"]).split(";")[0]!;
      expect(
        (await f.app.inject({ url: featuresPath(retained), headers: { cookie } })).json(),
      ).toEqual({ enabled: false });
      if (kind === "round") await f.repository.deleteSession(f.workspaceId, retained.id);
      else if (kind === "presentation")
        await f.presentationSessions.deleteSession(f.workspaceId, retained.id);
      else await createSurveyRepository(f.repository).deleteRoom(f.workspaceId, retained.id);
      expect(
        (await f.app.inject({ url: featuresPath(retained), headers: f.headers })).json(),
      ).toEqual({ enabled: false });
    },
  );

  it.each(["round", "presentation", "survey"] as const)(
    "does not enable paused features for an expired %s snapshot",
    async (kind) => {
      const f = await fixture();
      const s = await source(f, kind);
      const preview = await f.app.inject({ url: path(s), headers: f.headers });
      expect(preview.statusCode, preview.body).toBe(200);
      const now = new Date();
      await createSessionSummaryRepository(f.repository).getOrCreateSnapshot({
        workspaceId: f.workspaceId,
        source: s,
        actorId: f.creator.userId,
        summary: preview.json().summary,
        expiresAt: new Date(now.getTime() + 60_000),
        now,
      });
      f.config.FEATURE_SESSION_SUMMARIES = false;
      expect((await f.app.inject({ url: featuresPath(s), headers: f.headers })).json()).toEqual({
        enabled: true,
      });
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(now.getTime() + 60_000);
      try {
        const response = await f.app.inject({ url: featuresPath(s), headers: f.headers });
        expect(response.statusCode, response.body).toBe(200);
        expect(response.json()).toEqual({ enabled: false });
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("validates strict source query parameters before enabling feature controls", async () => {
    const f = await fixture();
    const id = randomUUID();
    for (const query of [
      "",
      "?kind=round",
      `?id=${id}`,
      `?kind=unknown&id=${id}`,
      "?kind=round&id=invalid",
      `?kind=round&id=${id}&extra=true`,
      `?kind=round&kind=survey&id=${id}`,
    ]) {
      const response = await f.app.inject({
        url: `/v1/session-summaries/features${query}`,
        headers: f.headers,
      });
      expect(response.statusCode, response.body).toBe(422);
      expect(response.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    }
    expect(
      (await f.app.inject({ url: featuresPath({ kind: "round", id }), headers: f.headers })).json(),
    ).toEqual({ enabled: true });
  });

  it("rejects viewers, mismatched retries, missing/wrong capabilities and public note changes", async () => {
    const f = await fixture();
    const s = await source(f, "round");
    const link = await publish(f, s);
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: `${path(s)}/shares`,
          headers: f.headers,
          payload: { ...link.payload, nextSteps: "Changed intent" },
        })
      ).statusCode,
    ).toBe(409);
    expect((await f.app.inject({ url: link.publicPath })).statusCode).toBe(404);
    expect(
      (
        await f.app.inject({
          url: link.publicPath,
          headers: { authorization: `Bearer ${"a".repeat(43)}` },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: `${link.publicPath}/export`,
          headers: link.headers,
          payload: { format: "pdf", nextSteps: "Changed public intent" },
        })
      ).statusCode,
    ).toBe(422);
    f.repository.users.get(f.creator.userId)!.role = "viewer";
    expect((await f.app.inject({ url: path(s), headers: f.headers })).statusCode).toBe(200);
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: `${path(s)}/shares`,
          headers: f.headers,
          payload: { idempotencyKey: randomUUID() },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await f.app.inject({
          method: "DELETE",
          url: `${path(s)}/shares/${link.body.share.id}`,
          headers: f.headers,
        })
      ).statusCode,
    ).toBe(403);
    expect((await f.app.inject({ url: link.publicPath, headers: link.headers })).statusCode).toBe(
      404,
    );
  });

  it("fences source deletion and links with downloads disabled", async () => {
    const f = await fixture();
    const s = await source(f, "round");
    const link = await publish(f, s, { allowDownloads: false });
    expect(
      (await f.app.inject({ url: link.publicPath, headers: link.headers })).json().downloadFormats,
    ).toEqual([]);
    expect(
      (
        await f.app.inject({
          method: "POST",
          url: `${link.publicPath}/export`,
          headers: link.headers,
          payload: { format: "pdf" },
        })
      ).statusCode,
    ).toBe(404);
    await f.repository.deleteSession(f.workspaceId, s.id);
    expect((await f.app.inject({ url: link.publicPath, headers: link.headers })).statusCode).toBe(
      404,
    );
    expect(
      (await f.app.inject({ url: `${path(s)}/shares`, headers: f.headers })).json().shares,
    ).toEqual([]);
  });

  it.each([{ enabled: false }, { allowlisted: false }, { plan: "free" as const }])(
    "does not grant new sharing under %o",
    async (options) => {
      const f = await fixture(options);
      const s = await source(f, "round");
      const response = await f.app.inject({
        method: "POST",
        url: `${path(s)}/shares`,
        headers: f.headers,
        payload: { idempotencyKey: randomUUID() },
      });
      expect(response.statusCode).toBe(options.plan === "free" ? 402 : 404);
      expect(
        (await f.app.inject({ url: `${path(s)}/shares`, headers: f.headers })).json().shares,
      ).toEqual([]);
    },
  );
});
