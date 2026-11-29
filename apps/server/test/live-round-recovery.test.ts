import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LiveRecoveryResponseSchema,
  type HostCommand,
  type SessionStaffRole,
} from "@openround/contracts";
import { MemoryRepository } from "@openround/db";
import { createGameState } from "@openround/game-engine";
import { buildApp } from "../src/app.js";
import { ConfigSchema } from "../src/config.js";
import { hashToken } from "../src/security.js";

const apps: FastifyInstance[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const app of apps.splice(0)) await app.close();
});

function checkpoint(prompt: string) {
  return {
    id: randomUUID(),
    type: "true_false" as const,
    prompt,
    choices: [
      { id: randomUUID(), label: "True", isCorrect: true },
      { id: randomUUID(), label: "False", isCorrect: false },
    ],
    timeLimitSeconds: 60,
    basePoints: 1_000,
    explanation: `Explanation for ${prompt}`,
    mediaId: null,
    mediaAlt: null,
  };
}

async function fixture(
  options: { practiceSource?: boolean; decisionReplayEnabled?: boolean } = {},
) {
  const repository = new MemoryRepository();
  const { app, sessions } = await buildApp(
    ConfigSchema.parse({
      NODE_ENV: "test",
      ALLOW_IN_MEMORY: "true",
      COMMUNITY_MODE: "true",
      LOG_LEVEL: "silent",
    }),
    { repository },
  );
  apps.push(app);
  const recheck = {
    ...checkpoint("What changes in this example?"),
    delivery: "recheck" as const,
    purpose: "practice" as const,
    basePoints: 0,
  };
  const diagnostic = {
    ...checkpoint("How does the original example work?"),
    linkedRecheckQuestionId: recheck.id,
    ...(options.practiceSource ? { purpose: "practice" as const } : {}),
  };
  const unrelatedRecheck = { ...recheck, ...checkpoint("An unrelated recheck"), basePoints: 0 };
  const unrelatedDiagnostic = {
    ...checkpoint("An unrelated diagnostic"),
    linkedRecheckQuestionId: unrelatedRecheck.id,
  };
  const sessionId = randomUUID();
  const workspaceId = randomUUID();
  const hostId = randomUUID();
  const hostToken = randomUUID();
  const state = createGameState({
    sessionId,
    code: "4678912",
    quiz: {
      title: "Linked live recovery",
      description: "",
      questions: [diagnostic, recheck, unrelatedDiagnostic, unrelatedRecheck],
    },
    settings: {
      audienceLimit: 20,
      scoringMode: "accuracy",
      resultVisibility: "private",
      allowLateJoin: true,
      nicknamePolicy: "custom",
    },
  });
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 60_000);
  await repository.createSession({
    id: sessionId,
    workspaceId,
    hostId,
    hostTokenHash: hashToken(hostToken),
    quizVersionId: randomUUID(),
    decisionReplayEnabled: options.decisionReplayEnabled,
    state,
    expiresAt,
    retentionExpiresAt: expiresAt,
    createdAt: now,
    updatedAt: now,
  });

  const command = async (action: HostCommand["action"], fields: Partial<HostCommand> = {}) => {
    const current = (await repository.getSessionById(sessionId))!;
    return sessions.hostCommand({
      action,
      sessionId,
      hostToken,
      commandId: randomUUID(),
      expectedVersion: current.state.version,
      ...fields,
    });
  };
  const read = (roundId: string, token: string = hostToken) =>
    app.inject({
      method: "GET",
      url: `/v1/sessions/${sessionId}/rounds/${roundId}/live-recovery`,
      headers: { authorization: `Bearer ${token}` },
    });
  const join = (count: number) =>
    Promise.all(
      Array.from({ length: count }, (_, index) =>
        sessions.join({ code: state.code, nickname: `Learner ${index + 1}` }),
      ),
    );
  const answer = async (participantToken: string, roundId: string, choiceId: string) => {
    await expect(
      sessions.answer({
        sessionId,
        participantToken,
        roundId,
        choiceId,
        idempotencyKey: randomUUID(),
      }),
    ).resolves.toMatchObject({ accepted: true });
  };
  const staff = async (role: SessionStaffRole) => {
    const token = randomUUID();
    const credential = await repository.createSessionStaffCredential({
      id: randomUUID(),
      workspaceId,
      sessionId,
      role,
      label: role,
      createdBy: hostId,
      tokenHash: hashToken(token),
      embedPolicyKeyHash: null,
      embedAllowedOrigins: [],
      revokedAt: null,
      createdAt: now,
      expiresAt,
    });
    return { token, credential };
  };
  return {
    sessionId,
    workspaceId,
    command,
    read,
    join,
    answer,
    staff,
    snapshot: (credentials: Omit<Parameters<typeof sessions.snapshot>[0], "sessionId">) =>
      sessions.snapshot({ ...credentials, sessionId }),
    diagnostic,
    recheck,
    unrelatedRecheck,
    repository,
  };
}

describe("live linked Round recovery", () => {
  it("pairs durable accepted answers only after reveal, privately and through standings", async () => {
    const room = await fixture();
    const learners = await room.join(9);
    const initial = await room.command("start");
    await Promise.all(
      learners
        .slice(0, 8)
        .map((learner, index) =>
          room.answer(
            learner.participantToken,
            initial.roundId!,
            room.diagnostic.choices[index === 6 ? 0 : 1]!.id,
          ),
        ),
    );
    await room.command("lock");
    await room.command("reveal");
    expect((await room.read(initial.roundId!)).statusCode).toBe(409);
    const recheck = await room.command("recheck.open", { recheckMode: "linked" });
    expect((await room.read(recheck.roundId!)).statusCode).toBe(409);
    await Promise.all(
      learners.flatMap((learner, index) =>
        index === 7
          ? []
          : room.answer(
              learner.participantToken,
              recheck.roundId!,
              room.recheck.choices[index < 3 || index > 4 ? 0 : 1]!.id,
            ),
      ),
    );
    await room.command("kick", { participantId: learners[5]!.participantId });
    await room.command("lock");
    expect((await room.read(recheck.roundId!)).statusCode).toBe(409);
    const answerRead = vi.spyOn(room.repository, "getRecoveryAnswerCorrectness");
    await room.command("reveal");

    const presenter = await room.staff("presenter");
    const cohost = await room.staff("cohost");
    expect((await room.read(recheck.roundId!, presenter.token)).statusCode).toBe(401);
    expect((await room.read(recheck.roundId!, learners[0]!.participantToken)).statusCode).toBe(401);
    const measured = await room.read(recheck.roundId!, cohost.token);
    const expected = {
      evidence: {
        status: "measured",
        recovered: 3,
        initiallyIncorrectWithBoth: 5,
        diagnosticPrompt: room.diagnostic.prompt,
        diagnosticExplanation: room.diagnostic.explanation,
      },
    };
    expect(measured.statusCode).toBe(200);
    expect(measured.headers["cache-control"]).toBe("private, no-store");
    expect(measured.json()).toEqual(expected);
    await room.command("show_leaderboard");
    expect((await room.read(recheck.roundId!)).json()).toEqual(expected);
    expect(answerRead).toHaveBeenCalledExactlyOnceWith(
      room.workspaceId,
      room.sessionId,
      initial.roundId,
      recheck.roundId,
    );

    const readSession = room.repository.getSessionById.bind(room.repository);
    const reads = vi.spyOn(room.repository, "getSessionById");
    reads.mockImplementationOnce(readSession).mockImplementationOnce(async (...args) => {
      await room.repository.revokeSessionStaff(
        room.workspaceId,
        room.sessionId,
        cohost.credential.id,
      );
      return readSession(...args);
    });
    expect((await room.read(recheck.roundId!, cohost.token)).statusCode).toBe(401);
    reads.mockImplementationOnce(readSession).mockImplementationOnce(async (...args) => {
      await room.command("next");
      return readSession(...args);
    });
    const stale = await room.read(recheck.roundId!);
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).not.toHaveProperty("evidence");
  });

  it("keeps one disclosure and suppresses it when a paired participant is removed", async () => {
    const room = await fixture();
    const learners = await room.join(7);
    const initial = await room.command("start");
    await Promise.all(
      learners.map((learner, index) =>
        room.answer(
          learner.participantToken,
          initial.roundId!,
          room.diagnostic.choices[index === 6 ? 0 : 1]!.id,
        ),
      ),
    );
    await room.command("lock");
    await room.command("reveal");
    const recheck = await room.command("recheck.open", { recheckMode: "linked" });
    await Promise.all(
      learners.map((learner, index) =>
        room.answer(
          learner.participantToken,
          recheck.roundId!,
          room.recheck.choices[index < 4 ? 0 : 1]!.id,
        ),
      ),
    );
    await room.command("lock");
    await room.command("reveal");
    const measured = (await room.read(recheck.roundId!)).json();
    expect(measured).toMatchObject({
      evidence: { status: "measured", recovered: 4, initiallyIncorrectWithBoth: 6 },
    });
    await room.command("kick", { participantId: learners[6]!.participantId });
    expect((await room.read(recheck.roundId!)).json()).toEqual(measured);

    const host = await room.command("kick", { participantId: learners[0]!.participantId });
    expect(host.liveRecoveryInvalidated).toBe(true);
    expect((await room.read(recheck.roundId!)).json()).toEqual({
      evidence: {
        status: "unavailable",
        diagnosticPrompt: room.diagnostic.prompt,
        diagnosticExplanation: room.diagnostic.explanation,
      },
    });
    expect(
      (
        await room.snapshot({
          participantToken: learners[1]!.participantToken,
          role: "participant",
        })
      ).liveRecoveryInvalidated,
    ).toBeUndefined();
    const presenter = await room.staff("presenter");
    expect(
      (await room.snapshot({ role: "presenter", hostToken: presenter.token }))
        .liveRecoveryInvalidated,
    ).toBeUndefined();
    await room.command("next");
    expect(
      (await room.repository.getSessionById(room.sessionId))?.state.frozenLiveRecovery,
    ).toBeUndefined();
  });

  it.each([true, false])(
    "pairs Practice sources and verifies pre-rollout explanations with replay %s",
    async (decisionReplayEnabled) => {
      const room = await fixture({ practiceSource: true, decisionReplayEnabled });
      const learners = await room.join(5);
      const initial = await room.command("start");
      await Promise.all(
        learners.map((learner) =>
          room.answer(learner.participantToken, initial.roundId!, room.diagnostic.choices[1]!.id),
        ),
      );
      await room.command("lock");
      const save = room.repository.saveSession.bind(room.repository);
      vi.spyOn(room.repository, "saveSession").mockImplementationOnce((session, ...args) => {
        delete session.state.rounds[initial.roundId!]!.revealedAtMs;
        return save(session, ...args);
      });
      await room.command("reveal");
      const recheck = await room.command("recheck.open", { recheckMode: "linked" });
      await Promise.all(
        learners.map((learner) =>
          room.answer(learner.participantToken, recheck.roundId!, room.recheck.choices[0]!.id),
        ),
      );
      await room.command("lock");
      await room.command("reveal");
      expect((await room.read(recheck.roundId!)).json()).toEqual({
        evidence: {
          status: "measured",
          recovered: 5,
          initiallyIncorrectWithBoth: 5,
          diagnosticPrompt: room.diagnostic.prompt,
          ...(decisionReplayEnabled ? { diagnosticExplanation: room.diagnostic.explanation } : {}),
        },
      });
    },
  );

  it("reveals the answer if evidence capture fails and leaves the live result unavailable", async () => {
    const room = await fixture();
    await room.command("start");
    await room.command("lock");
    const recheck = await room.command("recheck.open", { recheckMode: "linked" });
    await room.command("lock");
    const answerRead = vi
      .spyOn(room.repository, "getRecoveryAnswerCorrectness")
      .mockRejectedValueOnce(new Error("Evidence lookup failed"));
    expect((await room.command("reveal")).phase).toBe("question_reveal");
    expect((await room.read(recheck.roundId!)).json()).toEqual({
      evidence: { status: "unavailable", diagnosticPrompt: room.diagnostic.prompt },
    });
    expect(answerRead).toHaveBeenCalledTimes(1);
  });

  it.each([
    [0, { status: "unavailable" }],
    [4, { status: "withheld" }],
    [5, { status: "measured", recovered: 0, initiallyIncorrectWithBoth: 5 }],
  ])(
    "keeps %s eligible pairs distinct and hides the unrevealed explanation",
    async (count, evidence) => {
      const room = await fixture();
      const learners = await room.join(count);
      const initial = await room.command("start");
      await Promise.all(
        learners.map((learner) =>
          room.answer(learner.participantToken, initial.roundId!, room.diagnostic.choices[1]!.id),
        ),
      );
      await room.command("lock");
      const recheck = await room.command("recheck.open", { recheckMode: "linked" });
      await Promise.all(
        learners.map((learner) =>
          room.answer(learner.participantToken, recheck.roundId!, room.recheck.choices[1]!.id),
        ),
      );
      await room.command("lock");
      await room.command("reveal");
      const result = await room.read(recheck.roundId!);
      expect(result.statusCode).toBe(200);
      expect(result.json()).toEqual({
        evidence: { ...evidence, diagnosticPrompt: room.diagnostic.prompt },
      });
    },
  );

  it.each(["linked", "revote"] as const)(
    "declines %s evidence without the authored link",
    async (mode) => {
      const room = await fixture();
      await room.command("start");
      await room.command("lock");
      await room.command("reveal");
      const recheck = await room.command("recheck.open", {
        recheckMode: mode,
        ...(mode === "linked" ? { recheckQuestionId: room.unrelatedRecheck.id } : {}),
      });
      await room.command("lock");
      await room.command("reveal");
      const result = await room.read(recheck.roundId!);
      expect(result.statusCode).toBe(mode === "linked" ? 200 : 409);
      if (mode === "linked") expect(result.json()).toEqual({ evidence: { status: "unavailable" } });
    },
  );

  it("validates measured counts and rejects paired data in withheld and unavailable responses", () => {
    const valid = {
      status: "measured",
      recovered: 3,
      initiallyIncorrectWithBoth: 5,
      diagnosticPrompt: "Diagnostic",
    };
    expect(LiveRecoveryResponseSchema.safeParse({ evidence: valid }).success).toBe(true);
    for (const patch of [
      { status: "withheld" },
      { status: "unavailable" },
      { initiallyIncorrectWithBoth: 4 },
      { recovered: 6 },
      { participantIds: [randomUUID()] },
    ]) {
      expect(
        LiveRecoveryResponseSchema.safeParse({ evidence: { ...valid, ...patch } }).success,
      ).toBe(false);
    }
  });
});
