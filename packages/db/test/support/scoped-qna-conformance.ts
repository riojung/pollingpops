import { createHash, randomInt, randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { PresentationQnaTranscriptQuestion, ScopedQnaCommand } from "@openround/contracts";
import { ScopedQnaPageSchema } from "@openround/contracts";
import type {
  Repository,
  PresentationSessionRepository,
  AudienceScopeRepository,
  ScopedQnaRepository,
} from "../../src/index.js";
import { presentationSessionConformanceContent } from "./presentation-session-conformance.js";

type ScopedQnaFixture = {
  repository: Repository;
  sessions: PresentationSessionRepository;
  scopes: AudienceScopeRepository;
  qna: ScopedQnaRepository;
  workspaceId: string;
  presentationId: string;
  presentationVersionId: string;
  createdBy: string;
};

function createSession(input: ScopedQnaFixture, now: Date) {
  return input.sessions.createSession({
    id: randomUUID(),
    workspaceId: input.workspaceId,
    presentationId: input.presentationId,
    presentationVersionId: input.presentationVersionId,
    title: "Shared Q&A",
    content: presentationSessionConformanceContent(),
    code: String(randomInt(1_000_000, 10_000_000)),
    status: "active",
    phase: "lobby",
    currentBlockIndex: -1,
    revision: 0,
    createdBy: input.createdBy,
    createdAt: now,
    updatedAt: now,
    finishedAt: null,
    liveExpiresAt: new Date(now.getTime() + 600_000),
    retentionExpiresAt: new Date(now.getTime() + 86_400_000),
  });
}

export async function expectScopedQnaConformance(
  input: ScopedQnaFixture & { beforeDelete?: (scopeId: string) => Promise<void> },
) {
  const now = new Date();
  const session = await createSession(input, now);
  const hashes = {
    host: createHash("sha256").update(randomUUID()).digest("hex"),
    companion: createHash("sha256").update(randomUUID()).digest("hex"),
    stage: createHash("sha256").update(randomUUID()).digest("hex"),
    participant: createHash("sha256").update(randomUUID()).digest("hex"),
    other: createHash("sha256").update(randomUUID()).digest("hex"),
  };
  const credentialIds: Record<string, string> = {};
  for (const role of ["host", "companion", "stage"] as const) {
    credentialIds[role] = randomUUID();
    await input.sessions.createCredential({
      id: credentialIds[role]!,
      workspaceId: input.workspaceId,
      sessionId: session.id,
      role,
      tokenHash: hashes[role],
      createdAt: now,
      expiresAt: session.liveExpiresAt,
      revokedAt: null,
    });
  }
  for (const role of ["participant", "other"] as const)
    await input.sessions.addParticipant({
      id: randomUUID(),
      workspaceId: input.workspaceId,
      sessionId: session.id,
      nickname: role === "participant" ? "PRIVATE ALIAS" : "Other",
      tokenHash: hashes[role],
      joinedAt: now,
      lastSeenAt: now,
    });
  await input.scopes.activatePresentation({
    workspaceId: input.workspaceId,
    sessionId: session.id,
    idempotencyKey: randomUUID(),
    now,
  });
  const baseline = (await input.sessions.getSessionById(session.id))!;
  const context = (role: keyof typeof hashes) => ({
    workspaceId: input.workspaceId,
    scopeId: session.id,
    tokenHash: hashes[role],
    now,
  });
  const page = (role: keyof typeof hashes, limit = 50, cursor?: string) =>
    input.qna.page({ ...context(role), limit, ...(cursor ? { cursor } : {}) });
  const command = (role: keyof typeof hashes, command: ScopedQnaCommand) =>
    input.qna.mutate({ ...context(role), command });
  const spotlightPage = (role: keyof typeof hashes) =>
    input.qna.page({ ...context(role), limit: 50, includeSpotlight: true });
  const spotlight = (
    role: keyof typeof hashes,
    questionId: string | null,
    expectedQuestionId: string | null,
  ) => input.qna.setSpotlight({ ...context(role), questionId, expectedQuestionId });
  const stageSpotlight = (at = now) =>
    input.qna.getStageSpotlight({ workspaceId: input.workspaceId, scopeId: session.id, now: at });
  await expect(page("stage")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  await expect(
    command("stage", { type: "question.create", body: "No", idempotencyKey: randomUUID() }),
  ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  expect(ScopedQnaPageSchema.parse(await page("host"))).toMatchObject({
    schemaVersion: 1,
    audienceSeq: 1,
    lifecycle: "open",
    questions: [],
    settings: { participantReplies: false },
  });
  await expect(
    command("companion", { type: "question.create", body: "No", idempotencyKey: randomUUID() }),
  ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  await expect(
    input.qna.page({ ...context("host"), workspaceId: randomUUID(), limit: 50 }),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(input.qna.page({ ...context("host"), limit: 51 })).rejects.toMatchObject({
    code: "CONFLICT",
  });
  await expect(
    input.qna.page({ ...context("host"), limit: 50, cursor: "broken" }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  for (const invalidId of [
    "-".repeat(36),
    "0".repeat(36),
    "12345678-1234-1234-1234-12345678901-",
  ]) {
    const cursor = Buffer.from(JSON.stringify([now.toISOString(), invalidId])).toString(
      "base64url",
    );
    await expect(input.qna.page({ ...context("host"), limit: 50, cursor })).rejects.toMatchObject({
      code: "CONFLICT",
      message: "The Q&A pagination cursor is invalid; refresh the list",
    });
  }
  for (const invalidDate of [
    "-271821-04-20T00:00:00.000Z",
    "-004713-11-23T23:59:59.999Z",
    "+275760-09-13T00:00:00.001Z",
    "not-a-date",
  ]) {
    const cursor = Buffer.from(JSON.stringify([invalidDate, randomUUID()])).toString("base64url");
    await expect(input.qna.page({ ...context("host"), limit: 50, cursor })).rejects.toMatchObject({
      code: "CONFLICT",
      message: "The Q&A pagination cursor is invalid; refresh the list",
    });
  }
  for (const validDate of [
    "-004713-11-24T00:00:00.000Z",
    "-004713-11-24T00:00:00.001Z",
    "0000-01-01T00:00:00.000Z",
    "+275760-09-13T00:00:00.000Z",
  ]) {
    const cursor = Buffer.from(JSON.stringify([validDate, randomUUID()])).toString("base64url");
    expect(await input.qna.page({ ...context("host"), limit: 50, cursor })).toMatchObject({
      questions: [],
      nextCursor: null,
    });
  }
  const settings = {
    enabled: true,
    displayMode: "anonymous_public" as const,
    moderationMode: "pre" as const,
    participantReplies: false as const,
  };
  await expect(
    command("companion", {
      type: "settings.update",
      settings,
      expectedAudienceSeq: 1,
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  await command("host", {
    type: "settings.update",
    settings,
    expectedAudienceSeq: 1,
    idempotencyKey: randomUUID(),
  });
  const creation: ScopedQnaCommand = {
    type: "question.create",
    body: "MODERATED TEXT",
    idempotencyKey: randomUUID(),
  };
  const [first, duplicate] = await Promise.all([
    command("participant", creation),
    command("participant", creation),
  ]);
  expect([first.duplicate, duplicate.duplicate].filter(Boolean)).toHaveLength(1);
  expect(first.receipt).toEqual(duplicate.receipt);
  expect(first.receipt.audienceSeq).toBe(3);
  expect(await page("other")).toMatchObject({ questions: [] });
  expect(await page("companion")).toMatchObject({ questions: [] });
  expect(await page("participant")).toMatchObject({
    questions: [{ body: "MODERATED TEXT", author: { displayName: "You" }, status: "pending" }],
  });
  expect(await page("host")).toMatchObject({
    questions: [{ author: { displayName: "PRIVATE ALIAS" } }],
  });
  await expect(command("participant", { ...creation, body: "different" })).rejects.toMatchObject({
    code: "CONFLICT",
  });
  const questionId = first.receipt.resourceId;
  expect(await spotlightPage("host")).toHaveProperty("spotlightQuestionId", null);
  expect(await stageSpotlight()).toBeNull();
  await expect(spotlight("host", questionId, null)).rejects.toMatchObject({
    code: "MODERATION_REQUIRED",
  });
  await expect(spotlight("host", randomUUID(), null)).rejects.toMatchObject({ code: "NOT_FOUND" });
  const vote: ScopedQnaCommand = {
    type: "vote.set",
    questionId,
    voted: true,
    idempotencyKey: randomUUID(),
  };
  await expect(command("other", vote)).rejects.toMatchObject({ code: "MODERATION_REQUIRED" });
  const publish: ScopedQnaCommand = {
    type: "question.moderate",
    questionId,
    status: "published",
    label: null,
    banAuthor: false,
    expectedAudienceSeq: 3,
    idempotencyKey: randomUUID(),
  };
  await expect(command("host", { ...publish, expectedAudienceSeq: 2 })).rejects.toMatchObject({
    code: "CONFLICT",
  });
  await expect(command("companion", publish)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  await command("host", publish);
  const seqBeforeSpotlight = (await page("host")).audienceSeq;
  for (const role of ["companion", "participant", "stage"] as const)
    await expect(spotlight(role, questionId, null)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  expect(await spotlight("host", questionId.toUpperCase(), null)).toEqual({
    spotlightQuestionId: questionId,
  });
  expect(await spotlight("host", questionId, null)).toEqual({ spotlightQuestionId: questionId });
  expect(await page("host")).not.toHaveProperty("spotlightQuestionId");
  expect(await spotlightPage("host")).toMatchObject({
    spotlightQuestionId: questionId,
    audienceSeq: seqBeforeSpotlight,
  });
  expect(await spotlightPage("participant")).not.toHaveProperty("spotlightQuestionId");
  expect(await spotlightPage("companion")).not.toHaveProperty("spotlightQuestionId");
  expect(await stageSpotlight()).toEqual({ questionId, body: "MODERATED TEXT" });
  expect(
    await input.qna.getStageSpotlight({ workspaceId: randomUUID(), scopeId: session.id, now }),
  ).toBeNull();
  for (const role of ["other", "companion"] as const) {
    const view = await page(role);
    expect(view.questions[0]!.author.displayName).toBe("Anonymous");
    expect(JSON.stringify(view)).not.toContain("PRIVATE ALIAS");
    expect(view.questions[0]).not.toHaveProperty("participantId");
    expect(view.questions[0]).not.toHaveProperty("moderationParticipantId");
  }
  await command("other", vote);
  expect((await command("other", vote)).duplicate).toBe(true);
  await command("other", { ...vote, idempotencyKey: randomUUID() });
  expect((await page("other")).questions[0]).toMatchObject({ voteCount: 1, votedByMe: true });
  expect((await page("host")).questions[0]!.votedByMe).toBe(false);
  const second = (
    await command("participant", {
      type: "question.create",
      body: "Second",
      idempotencyKey: randomUUID(),
    })
  ).receipt.resourceId;
  const firstPage = await page("host", 1);
  const secondPage = await page("host", 1, firstPage.nextCursor!);
  expect(secondPage.questions).toHaveLength(1);
  expect(secondPage.questions[0]!.id).not.toBe(firstPage.questions[0]!.id);
  expect(secondPage.nextCursor).toBeNull();
  const moderate = async (id: string, status: typeof publish.status) =>
    command("host", {
      ...publish,
      questionId: id,
      status,
      expectedAudienceSeq: (await page("host")).audienceSeq,
      idempotencyKey: randomUUID(),
    });
  const setEnabled = async (enabled: boolean) =>
    command("host", {
      type: "settings.update",
      settings: { ...settings, enabled },
      expectedAudienceSeq: (await page("host")).audienceSeq,
      idempotencyKey: randomUUID(),
    });
  await moderate(second, "published");
  await expect(spotlight("host", second, null)).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await spotlight("host", second, questionId.toUpperCase())).toEqual({
    spotlightQuestionId: second,
  });
  expect(await stageSpotlight()).toEqual({ questionId: second, body: "Second" });
  await expect(spotlight("host", null, questionId)).rejects.toMatchObject({ code: "CONFLICT" });
  expect(await spotlight("host", null, second)).toEqual({ spotlightQuestionId: null });
  expect(await stageSpotlight()).toBeNull();
  await moderate(second, "pending");
  await spotlight("host", questionId, null);
  await setEnabled(false);
  expect(await stageSpotlight()).toBeNull();
  expect(await spotlightPage("host")).not.toHaveProperty("spotlightQuestionId");
  await expect(spotlight("host", questionId, null)).rejects.toMatchObject({ code: "QNA_DISABLED" });
  await setEnabled(true);
  expect(await stageSpotlight()).toBeNull();
  await spotlight("host", questionId, null);
  const removing: ScopedQnaCommand = {
    ...publish,
    status: "removed",
    banAuthor: true,
    expectedAudienceSeq: (await page("host")).audienceSeq,
    idempotencyKey: randomUUID(),
  };
  await command("host", removing);
  expect(await stageSpotlight()).toBeNull();
  expect(await spotlightPage("host")).toHaveProperty("spotlightQuestionId", null);
  expect((await page("host")).questions.find((q) => q.id === questionId)!.body).toBe("");
  expect((await page("participant")).questions.find((q) => q.id === questionId)!.body).toBe("");
  expect((await page("other")).questions).toEqual([]);
  await expect(
    command("participant", {
      type: "question.create",
      body: "Banned",
      idempotencyKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  expect((await command("participant", creation)).receipt).toEqual(first.receipt);
  await expect(
    command("host", {
      ...publish,
      idempotencyKey: randomUUID(),
      expectedAudienceSeq: (await page("host")).audienceSeq,
    }),
  ).rejects.toMatchObject({ code: "CONFLICT" });
  await moderate(second, "published");
  await spotlight("host", second, null);
  await moderate(second, "answered");
  expect(await stageSpotlight()).toBeNull();
  await moderate(second, "published");
  expect(await spotlightPage("host")).toHaveProperty("spotlightQuestionId", null);
  await spotlight("host", second, null);
  expect(await stageSpotlight(session.liveExpiresAt)).toBeNull();
  expect(await input.sessions.getSessionById(session.id)).toMatchObject({
    revision: baseline.revision,
    eventSeq: baseline.eventSeq,
  });
  // All committed notices are strict metadata; process restart reclaims the same event.
  let events = 0;
  while (true) {
    const event = await input.scopes.claimOutbox(now, new Date(now.getTime() + 10_000));
    if (!event) break;
    expect(event.event.payload).toEqual({ kind: "presentation" });
    expect(JSON.stringify(event.event)).not.toContain("MODERATED TEXT");
    expect(event.event.audienceSeq).toBeGreaterThan(0);
    expect(
      await input.scopes.completeOutbox(
        input.workspaceId,
        event.event.eventId,
        event.leaseToken!,
        now,
      ),
    ).toBe(true);
    events++;
  }
  expect(events).toBe((await page("host")).audienceSeq);
  await input.sessions.revokeCredential(
    input.workspaceId,
    session.id,
    credentialIds.companion!,
    now,
  );
  await expect(page("companion")).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  await input.sessions.transitionSession({
    workspaceId: input.workspaceId,
    sessionId: session.id,
    expectedRevision: baseline.revision,
    phase: "finished",
    status: "finished",
    currentBlockIndex: -1,
    occurredAt: now,
    event: { type: "presentation.finished", blockId: null, blockIndex: -1 },
  });
  expect(await page("host")).toMatchObject({ lifecycle: "closed" });
  expect(await spotlightPage("host")).not.toHaveProperty("spotlightQuestionId");
  expect(await stageSpotlight()).toBeNull();
  await expect(spotlight("host", null, second)).rejects.toMatchObject({ code: "ROOM_CLOSED" });
  expect((await command("participant", creation)).duplicate).toBe(true);
  await expect(
    command("other", { type: "question.create", body: "Closed", idempotencyKey: randomUUID() }),
  ).rejects.toMatchObject({ code: "ROOM_CLOSED" });
  const account = await input.repository.exportAccount(input.createdBy);
  expect(JSON.stringify(account)).not.toContain(hashes.host);
  expect(JSON.stringify(account)).not.toContain("MODERATED TEXT");
  await input.beforeDelete?.(session.id);
  await input.sessions.deleteSession(input.workspaceId, session.id, now);
  await expect(page("host")).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect(await stageSpotlight()).toBeNull();
  expect(await input.scopes.claimOutbox(now, new Date(now.getTime() + 10_000))).toBeNull();
  return { sessionId: session.id };
}

export async function expectScopedQnaTranscriptConformance(
  input: ScopedQnaFixture & { otherWorkspaceId: string },
) {
  const now = new Date();
  const cases = [
    { status: "not_enabled", activeScope: false, enabled: true, publicCount: 0 },
    { status: "available", activeScope: true, enabled: true, publicCount: 0 },
    { status: "suppressed", activeScope: true, enabled: true, publicCount: 1 },
    { status: "suppressed", activeScope: true, enabled: true, publicCount: 4 },
    { status: "not_enabled", activeScope: true, enabled: false, publicCount: 5 },
    { status: "available", activeScope: true, enabled: true, publicCount: 5 },
  ];
  for (const scenario of cases) {
    const session = await createSession(input, now);
    const context = { workspaceId: input.workspaceId, scopeId: session.id, now };
    expect(await input.qna.getTranscript({ ...context, limit: 30 })).toBeNull();
    const expected: PresentationQnaTranscriptQuestion[] = [];
    let audienceSeq: number | null = null;
    if (scenario.activeScope) {
      const { scope } = await input.scopes.activatePresentation({
        workspaceId: input.workspaceId,
        sessionId: session.id,
        idempotencyKey: randomUUID(),
        now,
      });
      audienceSeq = scope.audienceSeq;
      const host = createHash("sha256").update(randomUUID()).digest("hex");
      const author = createHash("sha256").update(randomUUID()).digest("hex");
      await input.sessions.createCredential({
        id: randomUUID(),
        workspaceId: input.workspaceId,
        sessionId: session.id,
        role: "host",
        tokenHash: host,
        createdAt: now,
        expiresAt: session.liveExpiresAt,
        revokedAt: null,
      });
      await input.sessions.addParticipant({
        id: randomUUID(),
        workspaceId: input.workspaceId,
        sessionId: session.id,
        nickname: "Private author alias",
        tokenHash: author,
        joinedAt: now,
        lastSeenAt: now,
      });
      const command = async (tokenHash: string, command: ScopedQnaCommand, at = now) => {
        const { receipt } = await input.qna.mutate({ ...context, tokenHash, command, now: at });
        audienceSeq = receipt.audienceSeq;
        return receipt.resourceId;
      };
      const setEnabled = (enabled: boolean) =>
        command(host, {
          type: "settings.update",
          settings: {
            enabled,
            displayMode: "alias_public",
            moderationMode: "pre",
            participantReplies: false,
          },
          expectedAudienceSeq: audienceSeq!,
          idempotencyKey: randomUUID(),
        });
      await setEnabled(true);
      const statuses = [
        ...Array.from({ length: scenario.publicCount }, (_, index) =>
          index === 0 ? ("answered" as const) : ("published" as const),
        ),
        "pending",
        "dismissed",
        "removed",
      ] as const;
      for (const [index, status] of statuses.entries()) {
        // Allow the submitter's next rate window after the first three rows. Each
        // group has matching timestamps so the cursor must also use the UUID.
        const at = new Date(now.getTime() + (index >= 3 ? 60_000 : 0));
        const body = `Question ${index + 1}`;
        const id = await command(
          author,
          { type: "question.create", body, idempotencyKey: randomUUID() },
          at,
        );
        if (status === "pending") continue;
        await command(
          host,
          {
            type: "question.moderate",
            questionId: id,
            status,
            label: "Private label",
            banAuthor: false,
            expectedAudienceSeq: audienceSeq!,
            idempotencyKey: randomUUID(),
          },
          at,
        );
        if (status === "published" || status === "answered") {
          const voteCount = index === 0 ? 1 : 0;
          if (voteCount)
            await command(author, {
              type: "vote.set",
              questionId: id,
              voted: true,
              idempotencyKey: randomUUID(),
            });
          expected.push({ id, body, status, voteCount, createdAt: at.toISOString() });
        }
      }
      if (!scenario.enabled) await setEnabled(false);
    }

    await input.sessions.transitionSession({
      workspaceId: input.workspaceId,
      sessionId: session.id,
      expectedRevision: session.revision,
      phase: "finished",
      status: "finished",
      currentBlockIndex: -1,
      occurredAt: new Date(now.getTime() + 60_000),
      event: { type: "presentation.finished", blockId: null, blockIndex: -1 },
    });
    const read = { ...context, now: session.liveExpiresAt };
    const all = await input.qna.getTranscript({ ...read, limit: 2_000 });
    expected.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    expect(all).toEqual({
      status: scenario.status,
      audienceSeq,
      questions: scenario.status === "available" ? expected : [],
      nextCursor: null,
    });
    if (scenario.status !== "available" || !expected.length) continue;

    const first = await input.qna.getTranscript({ ...read, limit: 1 });
    expect(first).toMatchObject({
      status: "available",
      audienceSeq,
      questions: expected.slice(0, 1),
    });
    expect(first?.nextCursor).toEqual(expect.any(String));
    expect(
      await input.qna.getTranscript({ ...read, limit: 4, cursor: first!.nextCursor! }),
    ).toEqual({
      status: "available",
      audienceSeq,
      questions: expected.slice(1),
      nextCursor: null,
    });
    expect(await input.qna.getInsightsSequence(read)).toBe(audienceSeq);
    expect(
      await input.qna.getTranscript({ ...read, workspaceId: input.otherWorkspaceId, limit: 30 }),
    ).toBeNull();
    expect(
      await input.qna.getTranscript({ ...read, now: session.retentionExpiresAt, limit: 30 }),
    ).toBeNull();
    await expect(input.qna.getTranscript({ ...read, limit: 2_001 })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    await expect(
      input.qna.getTranscript({ ...read, limit: 30, cursor: "broken" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await input.repository.claimWorkspaceMediaDeletion(input.workspaceId);
    expect(await input.qna.getTranscript({ ...read, limit: 30 })).toBeNull();
  }
}
