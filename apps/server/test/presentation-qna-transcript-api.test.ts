import { randomUUID } from "node:crypto";
import { PresentationQnaTranscriptPageSchema } from "@openround/contracts";
import { createPlatformRepository, MemoryRepository } from "@openround/db";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { presentationInsightsFixture } from "../../../packages/db/test/support/presentation-insights-conformance.js";
import { buildApp } from "../src/app.js";
import { AuthService } from "../src/auth.js";
import { MemorySessionCache } from "../src/cache.js";
import { ConfigSchema } from "../src/config.js";
import { ConsoleMailer } from "../src/mailer.js";
import { PresentationReportWorker } from "../src/presentation-report-worker.js";
import { hashToken } from "../src/security.js";

const apps: FastifyInstance[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

type SeedQuestion = {
  body: string;
  status?: "published" | "answered" | "dismissed" | "removed";
};

async function fixture(
  options: { questions?: SeedQuestion[]; live?: boolean; ready?: boolean } = {},
) {
  const repository = new MemoryRepository();
  const f = await presentationInsightsFixture(repository, "qna-transcript");
  const context = { workspaceId: f.actor.workspaceId, scopeId: f.session.id, now: f.now };
  const seeded: string[] = [];
  if (options.questions) {
    await f.scopes.activatePresentation({
      ...context,
      sessionId: f.session.id,
      idempotencyKey: randomUUID(),
    });
    let tokenHash = f.participantHash;
    for (const [index, question] of options.questions.entries()) {
      if (index > 0 && index % 5 === 0) {
        tokenHash = hashToken(randomUUID());
        await f.sessions.addParticipant({
          id: randomUUID(),
          workspaceId: f.actor.workspaceId,
          sessionId: f.session.id,
          nickname: `PRIVATE_ALIAS_${index}`,
          tokenHash,
          joinedAt: f.now,
          lastSeenAt: f.now,
        });
      }
      const { receipt } = await f.qna.mutate({
        ...context,
        tokenHash,
        command: { type: "question.create", body: question.body, idempotencyKey: randomUUID() },
      });
      if (question.status)
        await f.qna.mutate({
          ...context,
          tokenHash: f.hostHash,
          command: {
            type: "question.moderate",
            questionId: receipt.resourceId,
            status: question.status,
            label: "PRIVATE_MODERATION_LABEL",
            banAuthor: false,
            expectedAudienceSeq: receipt.audienceSeq,
            idempotencyKey: randomUUID(),
          },
        });
      seeded.push(receipt.resourceId);
    }
  }
  if (!options.live) await f.finish();
  if (!options.live && options.ready !== false)
    await new PresentationReportWorker(f.sessions, 30_000).runUntilIdle();

  const config = ConfigSchema.parse({
    NODE_ENV: "test",
    ALLOW_IN_MEMORY: "true",
    COMMUNITY_MODE: "false",
    LOG_LEVEL: "silent",
  });
  repository.plans.set(f.actor.workspaceId, "pro");
  const cache = new MemorySessionCache();
  const admission = vi.spyOn(cache, "consumeRateLimit");
  const { app } = await buildApp(config, { repository, cache });
  apps.push(app);
  const { sessionToken } = await new AuthService(
    repository,
    new ConsoleMailer(),
    config,
  ).issueCreatorSession(f.actor);
  const headers = { cookie: `${config.COOKIE_NAME}=${sessionToken}` };
  const request = (suffix = "", id = f.session.id) =>
    app.inject({ url: `/v1/presentation-sessions/${id}/qna-transcript${suffix}`, headers });
  return { ...f, repository, context, seeded, admission, app, request, sessionToken };
}

const publicQuestions: SeedQuestion[] = Array.from({ length: 5 }, (_, index) => ({
  body: `Public question ${index + 1}`,
  status: "published",
}));

describe("Presentation Q&A transcript API", () => {
  it("pages retained public questions and produces one complete formula-safe UTF-8 CSV", async () => {
    const questions: SeedQuestion[] = [
      { body: '=1+2\n, "café"', status: "answered" },
      { body: "＠café", status: "published" },
      ...Array.from({ length: 30 }, (_, index) => ({
        body: `Public question ${index + 1}`,
        status: "published" as const,
      })),
      { body: "PRIVATE_PENDING" },
      { body: "PRIVATE_DISMISSED", status: "dismissed" },
      { body: "PRIVATE_REMOVED", status: "removed" },
    ];
    const f = await fixture({ questions });
    const firstResponse = await f.request("", f.session.id.toUpperCase());
    expect(firstResponse.statusCode, firstResponse.body).toBe(200);
    const first = PresentationQnaTranscriptPageSchema.parse(firstResponse.json());
    expect(first.questions).toHaveLength(30);
    expect(first.canExport).toBe(true);
    expect(first.nextCursor).toEqual(expect.any(String));
    const secondResponse = await f.request(`?cursor=${encodeURIComponent(first.nextCursor!)}`);
    expect(secondResponse.statusCode, secondResponse.body).toBe(200);
    const second = PresentationQnaTranscriptPageSchema.parse(secondResponse.json());
    expect(second.nextCursor).toBeNull();
    expect(second.audienceSeq).toBe(first.audienceSeq);
    expect([...first.questions, ...second.questions].map((q) => q.id).sort()).toEqual(
      f.seeded.slice(0, 32).sort(),
    );
    const csv = await f.request(".csv");
    expect(csv.statusCode, csv.body).toBe(200);
    expect(csv.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(csv.headers["content-disposition"]).toContain("attachment");
    expect(csv.body).toMatch(/^\uFEFFcreated_at,status,vote_count,question\r\n/);
    expect(csv.body.split("\r\n")).toHaveLength(34);
    expect(csv.body).toContain(',answered,0,"\'=1+2\n, ""café"""');
    expect(csv.body).toContain(",published,0,'＠café");
    expect(csv.body).not.toContain(f.seeded[0]);
    for (const response of [firstResponse, secondResponse, csv]) {
      expect(response.body).not.toMatch(/PRIVATE_|alias|label|participantId|authorId/);
      expect(response.headers["cache-control"]).toContain("no-store");
      expect(response.headers["referrer-policy"]).toBe("no-referrer");
      expect(response.headers["x-content-type-options"]).toBe("nosniff");
    }
  });

  it("requires a current creator cookie and permits only the session workspace owner or editor", async () => {
    const f = await fixture({ questions: publicQuestions });
    const read = vi.spyOn(f.qna, "getTranscript");
    const other = await presentationInsightsFixture(f.repository, "another-workspace");
    for (const suffix of ["", ".csv"]) {
      const noCookie = await f.app.inject({
        url: `/v1/presentation-sessions/${f.session.id}/qna-transcript${suffix}`,
        headers: { authorization: `Bearer ${f.hostHash}` },
      });
      expect(noCookie.statusCode).toBe(401);
      expect((await f.request(suffix, other.session.id)).statusCode).toBe(404);
      f.repository.users.get(f.actor.userId)!.role = "viewer";
      expect((await f.request(suffix)).statusCode).toBe(404);
    }
    expect(read).not.toHaveBeenCalled();
    f.repository.users.get(f.actor.userId)!.role = "editor";
    expect((await f.request()).statusCode).toBe(200);
    expect((await f.request(".csv")).statusCode).toBe(200);
  });

  it("requires a finished session and a ready report bound to that session", async () => {
    const f = await fixture({ live: true });
    const read = vi.spyOn(f.qna, "getTranscript");
    expect((await f.request()).statusCode).toBe(409);
    await f.finish();
    expect((await f.request(".csv")).statusCode).toBe(409);
    await new PresentationReportWorker(f.sessions, 30_000).runUntilIdle();
    const report = (await f.sessions.getReport(f.actor.workspaceId, f.session.id))!;
    vi.spyOn(f.sessions, "getReport").mockResolvedValue({
      ...report,
      payload: { ...(report.payload as object), sessionId: randomUUID() },
    });
    expect((await f.request()).statusCode).toBe(404);
    expect(read).not.toHaveBeenCalled();
  });

  it("uses explanatory states for suppressed and never-enabled Q&A and preserves an empty list", async () => {
    const suppressed = await fixture({ questions: publicQuestions.slice(0, 4) });
    expect((await suppressed.request()).json()).toMatchObject({
      status: "suppressed",
      questions: [],
      nextCursor: null,
      canExport: false,
    });
    const suppressedCsv = await suppressed.request(".csv");
    expect(suppressedCsv.statusCode).toBe(409);
    expect(suppressedCsv.json().error.code).toBe("QNA_TRANSCRIPT_SUPPRESSED");
    expect(suppressedCsv.headers["content-disposition"]).toBeUndefined();

    const disabled = await fixture();
    expect((await disabled.request()).json()).toMatchObject({
      status: "not_enabled",
      audienceSeq: null,
      questions: [],
      canExport: false,
    });
    const disabledCsv = await disabled.request(".csv");
    expect(disabledCsv.statusCode).toBe(404);
    expect(disabledCsv.json().error.code).toBe("QNA_TRANSCRIPT_NOT_ENABLED");

    const empty = await fixture({ questions: [] });
    expect((await empty.request()).json()).toMatchObject({
      status: "available",
      questions: [],
      canExport: true,
    });
    expect((await empty.request(".csv")).body).toBe(
      "\uFEFFcreated_at,status,vote_count,question\r\n",
    );
  });

  it.each(["role", "cookie", "workspace", "report", "session", "scope"] as const)(
    "withholds text if %s authority changes after reading it",
    async (kind) => {
      const f = await fixture({ questions: publicQuestions });
      const original = f.qna.getTranscript.bind(f.qna);
      vi.spyOn(f.qna, "getTranscript").mockImplementationOnce(async (input) => {
        const result = await original(input);
        const { workspaceId, userId } = f.actor;
        if (kind === "role") f.repository.users.get(userId)!.role = "viewer";
        if (kind === "cookie") await f.repository.revokeCreatorSession(hashToken(f.sessionToken));
        if (kind === "workspace") await f.repository.claimWorkspaceMediaDeletion(workspaceId);
        if (kind === "report") {
          const report = (await f.sessions.getReport(workspaceId, f.session.id))!;
          vi.spyOn(f.sessions, "getReport").mockResolvedValue({
            ...report,
            expiresAt: new Date(0),
          });
        }
        if (kind === "session") {
          const session = (await f.sessions.getSessionForWorkspace(workspaceId, f.session.id))!;
          vi.spyOn(f.sessions, "getSessionForWorkspace").mockResolvedValue({
            ...session,
            retentionExpiresAt: new Date(0),
          });
        }
        if (kind === "scope") {
          const scope = (await f.scopes.get(workspaceId, f.session.id))!;
          vi.spyOn(f.scopes, "get").mockResolvedValue({ ...scope, expiresAt: new Date(0) });
        }
        return result;
      });
      const response = await f.request(".csv");
      expect(response.statusCode, response.body).toBe(404);
      expect(response.body).not.toContain("Public question");
      expect(response.headers["content-disposition"]).toBeUndefined();
    },
  );

  it("retries a stale sequence once and withholds text when both attempts are stale", async () => {
    const f = await fixture({ questions: publicQuestions });
    const current = (await f.qna.getTranscript({ ...f.context, limit: 30 }))!;
    const stale = {
      ...current,
      audienceSeq: current.audienceSeq! - 1,
      questions: [{ ...current.questions[0]!, body: "STALE_QUESTION_BODY" }],
    };
    const read = vi.spyOn(f.qna, "getTranscript").mockResolvedValueOnce(stale);
    const fresh = await f.request();
    expect(fresh.statusCode, fresh.body).toBe(200);
    expect(fresh.json().questions).toHaveLength(5);
    expect(fresh.body).not.toContain("STALE_QUESTION_BODY");
    expect(read).toHaveBeenCalledTimes(2);

    read.mockClear().mockResolvedValue(stale);
    const blocked = await f.request(".csv");
    expect(blocked.statusCode, blocked.body).toBe(409);
    expect(blocked.json().error.code).toBe("QNA_TRANSCRIPT_CHANGED");
    expect(blocked.body).not.toContain("STALE_QUESTION_BODY");
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each(["operator_policy", "plan_limit"] as const)(
    "applies current %s to CSV at delivery while keeping editor transcript access",
    async (reason) => {
      const f = await fixture({ questions: publicQuestions });
      const original = f.qna.getTranscript.bind(f.qna);
      vi.spyOn(f.qna, "getTranscript").mockImplementationOnce(async (input) => {
        const result = await original(input);
        if (reason === "operator_policy")
          await createPlatformRepository(f.repository).saveFeaturePolicy({
            expectedRevision: 0,
            features: { csvExport: { enabled: false, plans: [] } },
          });
        else f.repository.plans.set(f.actor.workspaceId, "free");
        return result;
      });
      const csv = await f.request(".csv");
      expect(csv.statusCode, csv.body).toBe(402);
      expect(csv.json().error).toMatchObject({
        code: "ENTITLEMENT_LIMIT",
        details: { unavailableReason: reason },
      });
      expect(csv.body).not.toContain("Public question");
      const page = await f.request();
      expect(page.statusCode, page.body).toBe(200);
      expect(page.json()).toMatchObject({ canExport: false, questions: expect.any(Array) });
    },
  );

  it("validates selectors, rate limits reads, and returns no CSV attachment over the export limit", async () => {
    const f = await fixture({ questions: publicQuestions });
    const read = vi.spyOn(f.qna, "getTranscript");
    expect((await f.request("", "invalid")).statusCode).toBe(422);
    expect((await f.request("?limit=100")).statusCode).toBe(422);
    expect((await f.request("?cursor=x&cursor=y")).statusCode).toBe(422);
    expect((await f.request(".csv?cursor=x")).statusCode).toBe(422);
    f.admission.mockResolvedValueOnce(false);
    const limited = await f.request();
    expect(limited.statusCode).toBe(429);
    expect(limited.headers["retry-after"]).toBe("60");
    expect(read).not.toHaveBeenCalled();
    expect((await f.request("?cursor=malformed")).statusCode).toBe(422);
    const snapshot = (await f.qna.getTranscript({ ...f.context, limit: 30 }))!;
    read.mockResolvedValueOnce({ ...snapshot, nextCursor: "has-overflow" });
    const overflow = await f.request(".csv");
    expect(overflow.statusCode).toBe(413);
    expect(overflow.json().error.code).toBe("QNA_TRANSCRIPT_LIMIT");
    expect(overflow.body).not.toContain("Public question");
    expect(overflow.headers["content-disposition"]).toBeUndefined();
    expect(read).toHaveBeenLastCalledWith({
      workspaceId: f.actor.workspaceId,
      scopeId: f.session.id,
      limit: 2000,
    });
  });
});
