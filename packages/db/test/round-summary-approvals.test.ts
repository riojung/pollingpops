import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { LegacyReportSchema } from "@openround/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createAuthoringAiRegistryRepository,
  createPlatformRepository,
  createRoundSummaryApprovalRepository,
  MemoryRepository,
  PostgresRepository,
  type CreatorContext,
  type MemoryPlatformRepository,
  type Repository,
  type RoundSummaryApprovalScope,
  type RoundSummaryDraftReviewInput,
  type RoundSummaryDraftSelection,
} from "../src/index.js";
import {
  dropPostgresTestDatabase,
  preparePostgresTestRuntime,
} from "./support/postgres-test-runtime.js";
import { assistanceIdentity } from "./support/presentation-assistance-conformance.js";
import { createRoundReportFixture } from "./support/report-history-evidence-conformance.js";
import { summaryMember } from "./support/session-summary-conformance.js";

const selection: RoundSummaryDraftSelection = {
  observations: ["question-1", "recovery-1"],
  nextSteps: [{ evidenceId: "question-1", action: "review_and_recheck" }],
};
const different: RoundSummaryDraftSelection = {
  observations: ["question-1"],
  nextSteps: [],
};
const draftReview: RoundSummaryDraftReviewInput = {
  expectedRevision: 0,
  state: "editing",
  observations: [
    { evidenceId: "question-2", hidden: false },
    { evidenceId: "recovery-1", hidden: true },
  ],
  nextSteps: [{ evidenceId: "question-2", hidden: false }],
};
const anyCurrentEvidence = { disclosureRevision: 1, matchesEvidence: () => true };
const debriefInput = {
  expectedRevision: 0,
  observation: "The group asked to see the comparison again.",
  nextAction: "Start the next Round with a paired comparison.",
};

async function fixture(repository: Repository, finished = true, creator?: CreatorContext) {
  const owner = creator ?? (await assistanceIdentity(repository));
  const { workspaceId } = owner;
  const round = await createRoundReportFixture(repository, owner);
  const session = await round.createSession(finished);
  const report = LegacyReportSchema.parse({
    id: randomUUID(),
    sessionId: session.id,
    status: "ready",
    generatedAt: round.now.toISOString(),
    expiresAt: round.expiresAt.toISOString(),
    metrics: { participantCount: 6, completedCount: 6, answerCount: 6, accuracyPercent: 50 },
    questions: [],
    participants: [],
  });
  await repository.saveReport(workspaceId, report);
  const versioned = (await repository.getVersionedReportBySession(workspaceId, session.id))!;
  const approvals = createRoundSummaryApprovalRepository(repository);
  const input = {
    workspaceId,
    actorId: owner.userId,
    sessionId: session.id,
    quizVersionId: session.quizVersionId,
    reportId: report.id,
    reportRevision: versioned.revision,
    disclosureRevision: 1,
    evidenceRevision: "a".repeat(64),
    evidenceIds: ["question-1", "recovery-1"],
    expiresAt: new Date(round.now.getTime() + 60_000),
    now: round.now,
  };
  const scope = (approvalId: string) => ({
    workspaceId,
    actorId: input.actorId,
    sessionId: session.id,
    now: input.now,
    approvalId,
  });
  return { owner, session, report, approvals, input, scope };
}

async function licensedFixture(repository: Repository) {
  const owner = await assistanceIdentity(repository);
  const platform = createPlatformRepository(repository);
  const organization = await platform.createOrganization({
    name: "Licensed approvals test",
    actorId: owner.userId,
    accountType: "organization",
    licenseUnit: "user",
  });
  await platform.applySubscriptionSnapshot({
    organizationId: organization.id,
    customerId: null,
    subscriptionId: null,
    status: "active",
    licenseQuantity: 1,
    licenseUnit: "user",
    offerId: null,
    paidThrough: null,
    graceUntil: null,
    legacyPlan: "team",
  });
  const licenses = await platform.getOrganizationUserLicenses(organization.id, owner.userId);
  const workspaceId = licenses.assignments[0]!.workspaceId;
  return {
    ...(await fixture(repository, true, { ...owner, workspaceId })),
    platform,
    organization,
  };
}

async function reviewFixture(repository: Repository) {
  const f = await fixture(repository);
  const input = { ...f.input, evidenceIds: [...f.input.evidenceIds, "question-2"] };
  const approval = (await f.approvals.saveApproval(input))!;
  const scope = f.scope(approval.id);
  return { ...f, input, approval, reviewScope: scope };
}

async function debriefFixture(repository: Repository) {
  const f = await fixture(repository);
  const input = { ...f.input, evidenceIds: ["question-1"] };
  const approval = (await f.approvals.saveApproval(input))!;
  const login = await creatorLogin(repository, f.owner);
  const scope = (approvalId: string) => ({ ...f.scope(approvalId), creatorSessionId: login.id });
  return { ...f, input, approval, login, scope, debriefScope: scope(approval.id) };
}

async function creatorLogin(
  repository: Repository,
  actor: CreatorContext,
  overrides: { createdAt?: Date; expiresAt?: Date } = {},
) {
  const id = randomUUID();
  const tokenHash = randomUUID();
  await repository.createCreatorSession({
    id,
    tokenHash,
    userId: actor.userId,
    activeWorkspaceId: actor.workspaceId,
    expiresAt: new Date(Date.now() + 120_000),
    ...overrides,
  });
  return { id, tokenHash };
}

async function generationDispatchScope(
  repository: Repository,
  scope: RoundSummaryApprovalScope,
  creatorSessionId: string,
) {
  const registry = createAuthoringAiRegistryRepository(repository);
  const provider = { id: randomUUID(), revision: 1, fingerprint: "a".repeat(64) };
  const action = {
    ...provider,
    actorId: "synthetic-summary-provider-operator",
    requestId: randomUUID(),
    reason: "Qualify a synthetic Round summary deployment",
  };
  await registry.register({
    ...action,
    profile: {
      id: provider.id,
      revision: provider.revision,
      provider: "synthetic",
      model: "synthetic",
      modelVersion: "1",
      processingRegion: "test",
      storageRegion: "test",
      structuredOutput: true,
      operations: ["round_summary"],
    },
  });
  await registry.recordTest({ ...action, expectedVersion: 1, result: "passed" });
  const reviewer = { ...action, actorId: "synthetic-summary-provider-reviewer" };
  expect(await registry.approve({ ...reviewer, expectedVersion: 2 })).toMatchObject({
    status: "approved",
  });
  return {
    scope: { ...scope, creatorSessionId, provider },
    revoke: () => registry.revoke({ ...reviewer, expectedVersion: 3 }),
  };
}

function generationDispatchConformance(getRepository: () => Repository) {
  it("requires the exact live creator session in the approved workspace with a writer role", async () => {
    const repository = getRepository();
    const { approvals, input, owner, scope } = await fixture(repository);
    const approval = (await approvals.saveApproval(input))!;
    const login = await creatorLogin(repository, owner);
    const replacement = await creatorLogin(repository, owner);
    const { scope: dispatch } = await generationDispatchScope(
      repository,
      scope(approval.id),
      login.id,
    );
    expect(await approvals.getGenerationDispatch(dispatch)).toEqual({ status: "ready", approval });
    expect(
      await approvals.getGenerationDispatch({ ...dispatch, creatorSessionId: randomUUID() }),
    ).toEqual({ status: "unavailable" });

    const editor = await assistanceIdentity(repository);
    await summaryMember(repository, owner, editor, "editor");
    const editorLogin = await creatorLogin(repository, {
      ...editor,
      workspaceId: input.workspaceId,
    });
    expect(
      await approvals.getGenerationDispatch({ ...dispatch, creatorSessionId: editorLogin.id }),
    ).toEqual({ status: "unavailable" });
    const editorApproval = (await approvals.saveApproval({ ...input, actorId: editor.userId }))!;
    const editorDispatch = {
      provider: dispatch.provider,
      ...scope(editorApproval.id),
      actorId: editor.userId,
      creatorSessionId: editorLogin.id,
    };
    expect(await approvals.getGenerationDispatch(editorDispatch)).toEqual({
      status: "ready",
      approval: editorApproval,
    });
    expect(
      await repository.setCreatorSessionWorkspace(
        editorLogin.tokenHash,
        editor.userId,
        editor.workspaceId,
      ),
    ).toBe(true);
    expect(await approvals.getGenerationDispatch(editorDispatch)).toEqual({
      status: "unavailable",
    });
    expect(
      await repository.setCreatorSessionWorkspace(
        editorLogin.tokenHash,
        editor.userId,
        input.workspaceId,
      ),
    ).toBe(true);
    await repository.updateWorkspaceMemberRole(input.workspaceId, editor.userId, "viewer");
    expect(await approvals.getGenerationDispatch(editorDispatch)).toEqual({
      status: "unavailable",
    });

    await repository.revokeCreatorSession(login.tokenHash, login.id);
    expect(await approvals.getGenerationDispatch(dispatch)).toEqual({ status: "unavailable" });
    expect(
      await approvals.getGenerationDispatch({ ...dispatch, creatorSessionId: replacement.id }),
    ).toEqual({ status: "ready", approval });
  });

  it("rejects both absolute and idle creator session expiry independently of approval expiry", async () => {
    const repository = getRepository();
    const { approvals, input, owner, scope } = await fixture(repository);
    const approval = (await approvals.saveApproval(input))!;
    const absolute = await creatorLogin(repository, owner, { expiresAt: input.now });
    const idle = await creatorLogin(repository, owner, {
      createdAt: new Date(input.now.getTime() - 86_400_000),
    });
    const { scope: dispatch } = await generationDispatchScope(
      repository,
      scope(approval.id),
      absolute.id,
    );
    for (const creatorSessionId of [absolute.id, idle.id]) {
      expect(await approvals.getGenerationDispatch({ ...dispatch, creatorSessionId })).toEqual({
        status: "unavailable",
      });
    }
    expect(await approvals.getApproval(scope(approval.id))).toEqual(approval);
  });

  it("checks both operator pauses and the exact current retained report approval", async () => {
    const repository = getRepository();
    const { approvals, input, owner, report, scope } = await fixture(repository);
    const approval = (await approvals.saveApproval(input))!;
    const login = await creatorLogin(repository, owner);
    const { scope: dispatch, revoke } = await generationDispatchScope(
      repository,
      scope(approval.id),
      login.id,
    );
    const platform = createPlatformRepository(repository);
    for (const worker of ["authoring", "authoring-ai"]) {
      try {
        await platform.setWorkerControl(worker, true);
        expect(await approvals.getGenerationDispatch(dispatch)).toEqual({ status: "paused" });
        expect(
          await approvals.getGenerationDispatch({ ...dispatch, now: input.expiresAt }),
        ).toEqual({ status: "unavailable" });
      } finally {
        await platform.setWorkerControl(worker, false);
      }
    }
    await repository.setWorkspaceAuthoringAiOperation({
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      operation: "round_brief",
      enabled: false,
    });
    expect(await approvals.getGenerationDispatch(dispatch)).toEqual({ status: "ready", approval });
    expect(
      await approvals.getGenerationDispatch({
        ...dispatch,
        provider: { ...dispatch.provider, fingerprint: "f".repeat(64) },
      }),
    ).toEqual({ status: "provider_unavailable" });
    const setSummary = (enabled: boolean) =>
      repository.setWorkspaceAuthoringAiOperation({
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        operation: "round_summary",
        enabled,
      });
    expect(await setSummary(false)).toBe(true);
    expect(await approvals.getGenerationDispatch(dispatch)).toEqual({
      status: "provider_unavailable",
    });
    expect(await setSummary(true)).toBe(true);
    expect(await revoke()).toMatchObject({ status: "revoked" });
    expect(await approvals.getGenerationDispatch(dispatch)).toEqual({
      status: "provider_unavailable",
    });
    await repository.saveReport(input.workspaceId, report);
    expect(await approvals.getGenerationDispatch(dispatch)).toEqual({ status: "unavailable" });
  });
}

function reviewConformance(getRepository: () => Repository) {
  it("saves private corrections, replays one committed request, and keeps approval terminal", async () => {
    const { approvals, reviewScope } = await reviewFixture(getRepository());
    expect(await approvals.getDraftReview(reviewScope)).toBeNull();
    expect(await approvals.findLatestDraftReview(reviewScope, anyCurrentEvidence)).toBeNull();
    expect(await approvals.saveDraftReview(reviewScope, draftReview)).toBeNull();

    const original = (await approvals.saveDraft(reviewScope, selection))!.approval;
    expect(await approvals.getDraftReview(reviewScope)).toEqual({
      approval: original,
      review: null,
    });
    expect(await approvals.findLatestDraftReview(reviewScope, anyCurrentEvidence)).toEqual({
      approval: original,
      review: null,
    });
    const [saved, replay] = await Promise.all([
      approvals.saveDraftReview(reviewScope, draftReview),
      approvals.saveDraftReview(reviewScope, structuredClone(draftReview)),
    ]);
    expect(saved).toEqual({
      status: "saved",
      approval: original,
      review: {
        revision: 1,
        state: draftReview.state,
        observations: draftReview.observations,
        nextSteps: draftReview.nextSteps,
        updatedAt: expect.any(Date),
      },
    });
    expect(replay).toEqual(saved);
    expect(await approvals.getApproval(reviewScope)).toEqual(original);
    expect(
      await approvals.saveDraftReview(reviewScope, {
        ...draftReview,
        observations: [...draftReview.observations].reverse(),
      }),
    ).toEqual({ status: "conflict" });
    const approve = { ...draftReview, expectedRevision: 1, state: "approved" as const };
    const approved = await approvals.saveDraftReview(reviewScope, approve);
    expect(approved).toMatchObject({ status: "saved", review: { state: "approved", revision: 2 } });
    expect(await approvals.saveDraftReview(reviewScope, approve)).toEqual(approved);
    expect(await approvals.saveDraftReview(reviewScope, draftReview)).toEqual({
      status: "conflict",
    });
    expect(
      await approvals.saveDraftReview(reviewScope, {
        ...approve,
        expectedRevision: 2,
        state: "editing",
      }),
    ).toEqual({ status: "conflict" });
  });

  it("validates fixed lengths, approved evidence, and coherent hidden selections", async () => {
    const { approvals, reviewScope } = await reviewFixture(getRepository());
    await approvals.saveDraft(reviewScope, selection);
    for (const correction of [
      { observations: draftReview.observations.slice(0, 1) },
      { nextSteps: [] },
      { observations: [draftReview.observations[0]!, draftReview.observations[0]!] },
      { nextSteps: [{ evidenceId: "question-3", hidden: true }] },
      { nextSteps: [{ evidenceId: "question-1", hidden: false }] },
      { nextSteps: [{ evidenceId: "recovery-1", hidden: false }] },
      { observations: [{ evidenceId: "question-3", hidden: false }, draftReview.observations[0]!] },
      {
        state: "approved" as const,
        observations: draftReview.observations.map((item) => ({ ...item, hidden: true })),
        nextSteps: [{ evidenceId: "question-1", hidden: true }],
      },
    ]) {
      expect(
        await approvals.saveDraftReview(reviewScope, { ...draftReview, ...correction }),
      ).toBeNull();
    }
    expect((await approvals.getDraftReview(reviewScope))?.review).toBeNull();
    expect(
      await approvals.saveDraftReview(reviewScope, {
        ...draftReview,
        observations: draftReview.observations.map((item) => ({ ...item, hidden: true })),
        nextSteps: [{ evidenceId: "question-1", hidden: true }],
      }),
    ).toMatchObject({
      status: "saved",
      review: { revision: 1, nextSteps: [{ evidenceId: "question-1", hidden: true }] },
    });
  });

  it("commits one of two differing concurrent requests for the same revision", async () => {
    const { approvals, reviewScope } = await reviewFixture(getRepository());
    await approvals.saveDraft(reviewScope, selection);
    await approvals.saveDraftReview(reviewScope, draftReview);
    const expectedRevision = 1;
    const edits = await Promise.all([
      approvals.saveDraftReview(reviewScope, { ...draftReview, expectedRevision }),
      approvals.saveDraftReview(reviewScope, {
        ...draftReview,
        expectedRevision,
        nextSteps: [{ evidenceId: "question-1", hidden: true }],
      }),
    ]);
    expect(edits.map((result) => result?.status).sort()).toEqual(["conflict", "saved"]);
    const saved = edits.find((result) => result?.status === "saved");
    expect((await approvals.getDraftReview(reviewScope))?.review).toEqual(saved?.review);
    expect(saved?.review.revision).toBe(2);
  });

  it("finds the latest current draft in actor scope and refuses expired or replaced sources", async () => {
    const repository = getRepository();
    const { approvals, input, owner, report, reviewScope } = await reviewFixture(repository);
    await approvals.saveDraft(reviewScope, selection);
    const prior = await approvals.saveDraftReview(reviewScope, draftReview);
    expect(prior).toMatchObject({ status: "saved" });
    const editor = await assistanceIdentity(repository);
    await summaryMember(repository, owner, editor, "editor");
    const wrongActor = { ...reviewScope, actorId: editor.userId };
    expect(await approvals.getDraftReview(wrongActor)).toBeNull();
    expect(await approvals.findLatestDraftReview(wrongActor, anyCurrentEvidence)).toBeNull();
    expect(await approvals.saveDraftReview(wrongActor, draftReview)).toBeNull();
    const nextNow = new Date(input.now.getTime() + 2_000);
    const next = (await approvals.saveApproval({
      ...input,
      now: nextNow,
      evidenceRevision: "b".repeat(64),
    }))!;
    const latestScope = { ...reviewScope, approvalId: next.id, now: nextNow };
    expect(
      (await approvals.findLatestDraftReview(latestScope, anyCurrentEvidence))?.approval.id,
    ).toBe(reviewScope.approvalId);
    const latest = (await approvals.saveDraft(latestScope, selection))!.approval;
    expect(await approvals.findLatestDraftReview(latestScope, anyCurrentEvidence)).toEqual({
      approval: latest,
      review: null,
    });
    const expired = { ...reviewScope, now: input.expiresAt };
    expect(await approvals.getDraftReview(expired)).toBeNull();
    expect(await approvals.findLatestDraftReview(expired, anyCurrentEvidence)).toBeNull();
    expect(await approvals.saveDraftReview(expired, draftReview)).toBeNull();
    await repository.saveReport(input.workspaceId, report);
    expect(await approvals.getDraftReview(reviewScope)).toBeNull();
    expect(await approvals.findLatestDraftReview(reviewScope, anyCurrentEvidence)).toBeNull();
    expect(await approvals.saveDraftReview(reviewScope, draftReview)).toBeNull();
  });

  it("discovers an older current draft when later drafts have stale bindings", async () => {
    const { approvals, approval, input, reviewScope, scope } = await reviewFixture(getRepository());
    const original = (await approvals.saveDraft(reviewScope, selection))!.approval;
    const matching = {
      disclosureRevision: input.disclosureRevision,
      matchesEvidence: (candidate: { evidenceRevision: string }) =>
        candidate.evidenceRevision === approval.evidenceRevision,
    };
    const later = new Date(input.now.getTime() + 2_000);
    // Force PostgreSQL discovery to continue past a full page of same-policy stale drafts.
    for (let index = 0; index < 32; index++) {
      const staleEvidence = (await approvals.saveApproval({
        ...input,
        now: later,
        evidenceRevision: index.toString(16).padStart(64, "0"),
      }))!;
      expect(
        await approvals.saveDraft({ ...scope(staleEvidence.id), now: later }, selection),
      ).toMatchObject({ status: "saved" });
    }
    const staleDisclosure = (await approvals.saveApproval({
      ...input,
      now: later,
      disclosureRevision: input.disclosureRevision + 1,
      evidenceRevision: "c".repeat(64),
    }))!;
    expect(
      await approvals.saveDraft({ ...scope(staleDisclosure.id), now: later }, selection),
    ).toMatchObject({
      status: "saved",
    });
    const discoveryScope = { ...reviewScope, now: later };
    expect(await approvals.findLatestDraftReview(discoveryScope, matching)).toEqual({
      approval: original,
      review: null,
    });
    expect(
      await approvals.findLatestDraftReview(discoveryScope, {
        ...matching,
        matchesEvidence: ({ evidenceRevision }) =>
          evidenceRevision === staleDisclosure.evidenceRevision,
      }),
    ).toBeNull();
  });
}

function conformance(getRepository: () => Repository) {
  it("replays approval and draft saves without extending expiry or replacing a selection", async () => {
    const { approvals, input, scope } = await fixture(getRepository());
    const [first, second] = await Promise.all([
      approvals.saveApproval(input),
      approvals.saveApproval(input),
    ]);
    const { now, ...fields } = input;
    expect(first).toEqual({
      ...fields,
      id: expect.any(String),
      createdAt: expect.any(Date),
      draft: null,
    });
    expect(first!.createdAt.getTime()).toBeGreaterThanOrEqual(now.getTime());
    expect(second).toEqual(first);
    const identity = scope(first!.id);
    expect(await approvals.getApproval(identity)).toEqual(first);
    expect(await approvals.saveApproval({ ...input, evidenceIds: ["recovery-1"] })).toBeNull();
    expect(
      await approvals.saveDraft(identity, { observations: ["question-2"], nextSteps: [] }),
    ).toBeNull();

    const [saved, replay] = await Promise.all([
      approvals.saveDraft(identity, selection),
      approvals.saveDraft(identity, structuredClone(selection)),
    ]);
    expect(saved).toEqual({
      status: "saved",
      approval: { ...first, draft: { selection, savedAt: expect.any(Date) } },
    });
    expect(saved!.approval.draft!.savedAt.getTime()).toBeGreaterThanOrEqual(
      first!.createdAt.getTime(),
    );
    expect(replay).toEqual(saved);
    expect(await approvals.saveDraft(identity, different)).toEqual({
      status: "conflict",
      approval: saved!.approval,
    });
    expect(await approvals.getApproval(identity)).toEqual(saved!.approval);
    expect(
      await approvals.saveApproval({
        ...input,
        expiresAt: new Date(input.expiresAt.getTime() + 1_000),
      }),
    ).toEqual(saved!.approval);
    expect(await approvals.getApproval({ ...identity, now: input.expiresAt })).toBeNull();
    expect(await approvals.saveDraft({ ...identity, now: input.expiresAt }, selection)).toBeNull();
  });

  it("requires current owner or editor authority and scopes approvals to their actor and Round", async () => {
    const repository = getRepository();
    const { owner, approvals, input, scope } = await fixture(repository);
    const editor = await assistanceIdentity(repository);
    await summaryMember(repository, owner, editor, "editor");
    const editorInput = { ...input, actorId: editor.userId };
    const own = (await approvals.saveApproval(input))!;
    const other = (await approvals.saveApproval(editorInput))!;
    expect(own.id).not.toBe(other.id);
    const identity = scope(own.id);
    for (const wrongScope of [
      { ...identity, actorId: editor.userId },
      { ...identity, sessionId: randomUUID() },
      { ...identity, workspaceId: editor.workspaceId },
    ]) {
      expect(await approvals.getApproval(wrongScope)).toBeNull();
      expect(await approvals.saveDraft(wrongScope, selection)).toBeNull();
    }
    await repository.updateWorkspaceMemberRole(input.workspaceId, editor.userId, "viewer");
    const editorScope = { ...scope(other.id), actorId: editor.userId };
    expect(await approvals.getApproval(editorScope)).toBeNull();
    expect(await approvals.saveDraft(editorScope, selection)).toBeNull();
    expect(await approvals.saveApproval(editorInput)).toBeNull();
    await repository.removeWorkspaceMember(input.workspaceId, editor.userId);
    await summaryMember(repository, owner, editor, "editor");
    expect(await approvals.getApproval(editorScope)).toBeNull();
    const reapproved = await approvals.saveApproval(editorInput);
    expect(reapproved).not.toBeNull();
    expect(reapproved!.id).not.toBe(other.id);
  });

  it("fails closed when the source is unfinished, unavailable, or replaced", async () => {
    const repository = getRepository();
    const { approvals, input, report, scope } = await fixture(repository);
    const active = await fixture(repository, false);
    expect(await active.approvals.saveApproval(active.input)).toBeNull();
    for (const mismatch of [
      { quizVersionId: randomUUID() },
      { reportId: randomUUID() },
      { reportRevision: randomUUID() },
    ]) {
      expect(await approvals.saveApproval({ ...input, ...mismatch })).toBeNull();
    }
    const approved = (await approvals.saveApproval(input))!;
    await repository.saveReport(input.workspaceId, {
      ...report,
      status: "failed",
      generatedAt: null,
    });
    expect(await approvals.getApproval(scope(approved.id))).toBeNull();
    expect(await approvals.saveDraft(scope(approved.id), selection)).toBeNull();
    await repository.saveReport(input.workspaceId, report);
    const current = (await repository.getVersionedReportBySession(
      input.workspaceId,
      input.sessionId,
    ))!;
    expect(await approvals.saveApproval(input)).toBeNull();
    const renewedInput = {
      ...input,
      reportRevision: current.revision,
      evidenceRevision: "b".repeat(64),
    };
    const renewed = (await approvals.saveApproval(renewedInput))!;
    expect(renewed.id).not.toBe(approved.id);
    await repository.claimWorkspaceMediaDeletion(input.workspaceId);
    expect(await approvals.saveApproval(renewedInput)).toBeNull();
    expect(await approvals.getApproval(scope(renewed.id))).toBeNull();
    expect(await approvals.saveDraft(scope(renewed.id), selection)).toBeNull();
  });

  it("requires active workspace and organization status", async () => {
    const repository = getRepository();
    const { approvals, input, scope } = await fixture(repository);
    const approved = (await approvals.saveApproval(input))!;
    const platform = createPlatformRepository(repository);
    const organization = (await platform.getOrganizationForWorkspace(input.workspaceId))!;
    await platform.updateOrganizationStatus(organization.id, "suspended");
    expect(await approvals.getApproval(scope(approved.id))).toBeNull();
    expect(await approvals.saveDraft(scope(approved.id), selection)).toBeNull();
    expect(await approvals.saveApproval(input)).toBeNull();
    await platform.updateOrganizationStatus(organization.id, "active");
    await platform.updateWorkspaceStatus(input.workspaceId, "suspended");
    expect(await approvals.getApproval(scope(approved.id))).toBeNull();
    expect(await approvals.saveDraft(scope(approved.id), selection)).toBeNull();
    expect(await approvals.saveApproval(input)).toBeNull();
  });

  it("applies effective creator licensing unless the deployment is in community mode", async () => {
    const repository = getRepository();
    const { approvals, input, owner, scope, platform, organization } =
      await licensedFixture(repository);
    const record = (await approvals.saveApproval(input))!;
    const login = await creatorLogin(repository, owner);
    const { scope: dispatch } = await generationDispatchScope(
      repository,
      scope(record.id),
      login.id,
    );
    expect(await approvals.getGenerationDispatch(dispatch)).toEqual({
      status: "ready",
      approval: record,
    });
    await platform.setOrganizationCommercialHold(organization.id, true, "Fixture hold");
    expect(await approvals.getGenerationDispatch(dispatch)).toEqual({ status: "unavailable" });
    expect(await approvals.getApproval(scope(record.id))).toBeNull();
    expect(await approvals.saveDraft(scope(record.id), selection)).toBeNull();
    expect(await approvals.saveApproval({ ...input, evidenceRevision: "b".repeat(64) })).toBeNull();
    const community = createRoundSummaryApprovalRepository(repository, { communityMode: true });
    expect(await community.getGenerationDispatch(dispatch)).toEqual({
      status: "ready",
      approval: record,
    });
    expect(await community.getApproval(scope(record.id))).toEqual(record);
    expect((await community.saveDraft(scope(record.id), selection))?.status).toBe("saved");
    await platform.updateWorkspaceStatus(input.workspaceId, "suspended");
    expect(await community.getApproval(scope(record.id))).toBeNull();
  });

  it("rejects replay after the source retention is shortened and caps new approvals", async () => {
    const repository = getRepository();
    const { approvals, input, session, scope } = await fixture(repository);
    const approved = (await approvals.saveApproval(input))!;
    const retentionExpiresAt = new Date(input.now.getTime() + 30_000);
    await repository.saveSession({ ...session, retentionExpiresAt }, session.state.version);
    expect(await approvals.getApproval(scope(approved.id))).toBeNull();
    expect(await approvals.saveDraft(scope(approved.id), selection)).toBeNull();
    expect(await approvals.saveApproval(input)).toBeNull();
    const renewed = await approvals.saveApproval({ ...input, evidenceRevision: "b".repeat(64) });
    expect(renewed?.expiresAt).toEqual(retentionExpiresAt);
  });

  it("removes expired approvals through repository retention", async () => {
    const repository = getRepository();
    const { approvals, input, scope } = await fixture(repository);
    const approval = (await approvals.saveApproval(input))!;
    await repository.purgeExpired(input.expiresAt);
    expect(await approvals.getApproval(scope(approval.id))).toBeNull();
  });
}

function debriefConformance(getRepository: () => Repository) {
  it("saves and reopens a private debrief with an exact retry and revision checks", async () => {
    const repository = getRepository();
    const { approvals, approval, debriefScope, input } = await debriefFixture(repository);
    const source = await repository.getVersionedReportBySession(input.workspaceId, input.sessionId);
    expect(await approvals.findDebrief(debriefScope, input.disclosureRevision)).toEqual({
      current: null,
      reportRevision: input.reportRevision,
    });
    expect(
      await approvals.saveDebrief(debriefScope, { ...debriefInput, expectedRevision: 1 }),
    ).toEqual({ status: "conflict", approval });
    const first = await approvals.saveDebrief(debriefScope, debriefInput);
    const firstRecord = {
      observation: debriefInput.observation,
      nextAction: debriefInput.nextAction,
      revision: 1,
      updatedAt: expect.any(Date),
    };
    expect(first).toEqual({ status: "saved", approval, debrief: firstRecord });
    expect(await approvals.saveDebrief(debriefScope, debriefInput)).toEqual(first);
    expect(await approvals.findDebrief(debriefScope, input.disclosureRevision)).toEqual({
      current: { approval, debrief: firstRecord },
      reportRevision: input.reportRevision,
    });
    expect(await approvals.findDebrief(debriefScope, input.disclosureRevision + 1)).toEqual({
      current: null,
      reportRevision: input.reportRevision,
    });

    const edit = { ...debriefInput, nextAction: "Recheck the result next week." };
    expect(await approvals.saveDebrief(debriefScope, edit)).toEqual({
      status: "conflict",
      approval,
    });
    const next = { ...edit, expectedRevision: 1 };
    const [revised, retry] = await Promise.all([
      approvals.saveDebrief(debriefScope, next),
      approvals.saveDebrief(debriefScope, next),
    ]);
    expect(revised).toEqual({
      status: "saved",
      approval,
      debrief: { ...firstRecord, nextAction: next.nextAction, revision: 2 },
    });
    expect(retry).toEqual(revised);
    expect(await approvals.saveDebrief(debriefScope, debriefInput)).toEqual({
      status: "conflict",
      approval,
    });
    expect(await approvals.getApproval(debriefScope)).toEqual(approval);
    expect(
      await repository.getVersionedReportBySession(input.workspaceId, input.sessionId),
    ).toEqual(source);
    const exported = JSON.stringify(await repository.exportAccount(input.actorId));
    expect(exported).not.toContain(debriefInput.observation);
    expect(exported).not.toContain(next.nextAction);
  });

  it("pins one eligible finding across concurrent first saves and keeps facilitators isolated", async () => {
    const repository = getRepository();
    const { owner, approvals, approval, debriefScope, input, scope } =
      await debriefFixture(repository);
    const alternate = (await approvals.saveApproval({
      ...input,
      evidenceRevision: "b".repeat(64),
      evidenceIds: ["recovery-1"],
    }))!;
    const editor = await assistanceIdentity(repository);
    await summaryMember(repository, owner, editor, "editor");
    const editorApproval = (await approvals.saveApproval({ ...input, actorId: editor.userId }))!;
    const editorLogin = await creatorLogin(repository, {
      ...editor,
      workspaceId: input.workspaceId,
    });
    const editorScope = {
      ...scope(editorApproval.id),
      actorId: editor.userId,
      creatorSessionId: editorLogin.id,
    };
    const competing = { ...debriefInput, observation: "The competing first observation." };
    const [first, second] = await Promise.all([
      approvals.saveDebrief(debriefScope, debriefInput),
      approvals.saveDebrief(scope(alternate.id), competing),
    ]);
    const winner = first?.status === "saved" ? first : second;
    const loser = first?.status === "saved" ? second : first;
    expect(winner?.status).toBe("saved");
    expect(loser).toEqual({ status: "conflict", approval: winner?.approval });
    expect(
      await approvals.saveDebrief(
        scope(winner?.approval.id === approval.id ? alternate.id : approval.id),
        { ...debriefInput, expectedRevision: 1 },
      ),
    ).toEqual(loser);
    expect(await approvals.findDebrief(editorScope, input.disclosureRevision)).toEqual({
      current: null,
      reportRevision: input.reportRevision,
    });
    expect(
      await approvals.saveDebrief({ ...debriefScope, actorId: editor.userId }, debriefInput),
    ).toBeNull();
    expect(await approvals.saveDebrief(editorScope, debriefInput)).toMatchObject({
      status: "saved",
      approval: editorApproval,
    });
    expect(await approvals.findDebrief(debriefScope, input.disclosureRevision)).toMatchObject({
      current: { approval: winner?.approval },
    });
  });

  it("requires the initiating creator session for reads, writes, and exact retries", async () => {
    const repository = getRepository();
    const { approvals, debriefScope, input, login, owner } = await debriefFixture(repository);
    const first = await approvals.saveDebrief(debriefScope, debriefInput);
    expect(first).toMatchObject({ status: "saved", debrief: { revision: 1 } });
    const editor = await assistanceIdentity(repository);
    await summaryMember(repository, owner, editor, "editor");
    const otherActor = await creatorLogin(repository, {
      ...editor,
      workspaceId: owner.workspaceId,
    });
    const absolute = await creatorLogin(repository, owner, { expiresAt: input.now });
    const idle = await creatorLogin(repository, owner, {
      createdAt: new Date(input.now.getTime() - 86_400_000),
    });
    const switched = await creatorLogin(repository, owner);
    await summaryMember(repository, editor, owner, "editor");
    expect(
      await repository.setCreatorSessionWorkspace(
        switched.tokenHash,
        owner.userId,
        editor.workspaceId,
      ),
    ).toBe(true);
    await repository.revokeCreatorSession(login.tokenHash, login.id);
    for (const creatorSessionId of [
      randomUUID(),
      otherActor.id,
      absolute.id,
      idle.id,
      switched.id,
      login.id,
    ]) {
      const inactive = { ...debriefScope, creatorSessionId };
      expect(await approvals.findDebrief(inactive, input.disclosureRevision)).toBeNull();
      expect(await approvals.saveDebrief(inactive, debriefInput)).toBeNull();
      expect(
        await approvals.saveDebrief(inactive, { ...debriefInput, expectedRevision: 1 }),
      ).toBeNull();
    }
    const replacement = await creatorLogin(repository, owner);
    expect(
      await approvals.findDebrief(
        { ...debriefScope, creatorSessionId: replacement.id },
        input.disclosureRevision,
      ),
    ).toMatchObject({ current: { debrief: { revision: 1 } } });
  });

  it("requires one question or recovery finding and bounded nonblank private text", async () => {
    const { approvals, input, scope, debriefScope } = await debriefFixture(getRepository());
    for (const evidenceIds of [["initial-accuracy"], ["question-1", "recovery-1"]]) {
      const approval = (await approvals.saveApproval({
        ...input,
        evidenceIds,
        evidenceRevision: (evidenceIds.length + 1).toString().repeat(64),
      }))!;
      expect(await approvals.saveDebrief(scope(approval.id), debriefInput)).toBeNull();
    }
    for (const patch of [
      { observation: " \n\t " },
      { observation: "x".repeat(1001) },
      { nextAction: " \t" },
      { nextAction: "x".repeat(401) },
      { observation: "before\u0000after" },
      { observation: "before\ud800after" },
      { expectedRevision: -1 },
    ]) {
      expect(await approvals.saveDebrief(debriefScope, { ...debriefInput, ...patch })).toBeNull();
    }
    expect(await approvals.findDebrief(debriefScope, input.disclosureRevision)).toEqual({
      current: null,
      reportRevision: input.reportRevision,
    });
    // ICU and other PostgreSQL collations can classify these differently from JavaScript trim.
    for (const [expectedRevision, text] of [
      "\u0085",
      "\u001c",
      "\u001d",
      "\u001e",
      "\u001f",
      "📝",
    ].entries()) {
      expect(
        await approvals.saveDebrief(debriefScope, {
          expectedRevision,
          observation: text,
          nextAction: text,
        }),
      ).toMatchObject({ status: "saved", debrief: { observation: text, nextAction: text } });
    }
  });

  it("withdraws debrief access after actor removal, source replacement, or approval expiry", async () => {
    const repository = getRepository();
    const { approvals, input, owner, report, scope, debriefScope } =
      await debriefFixture(repository);
    const editor = await assistanceIdentity(repository);
    await summaryMember(repository, owner, editor, "editor");
    const editorApproval = (await approvals.saveApproval({ ...input, actorId: editor.userId }))!;
    const editorLogin = await creatorLogin(repository, {
      ...editor,
      workspaceId: input.workspaceId,
    });
    const editorScope = {
      ...scope(editorApproval.id),
      actorId: editor.userId,
      creatorSessionId: editorLogin.id,
    };
    expect(await approvals.saveDebrief(editorScope, debriefInput)).toMatchObject({
      status: "saved",
    });
    await repository.updateWorkspaceMemberRole(input.workspaceId, editor.userId, "viewer");
    expect(await approvals.findDebrief(editorScope, input.disclosureRevision)).toBeNull();
    expect(await approvals.saveDebrief(editorScope, debriefInput)).toBeNull();
    await repository.removeWorkspaceMember(input.workspaceId, editor.userId);
    await summaryMember(repository, owner, editor, "editor");
    const relogin = await creatorLogin(repository, { ...editor, workspaceId: input.workspaceId });
    const reopened = { ...editorScope, creatorSessionId: relogin.id };
    expect(await approvals.findDebrief(reopened, input.disclosureRevision)).toEqual({
      current: null,
      reportRevision: input.reportRevision,
    });
    const reapproved = (await approvals.saveApproval({ ...input, actorId: editor.userId }))!;
    expect(
      await approvals.saveDebrief({ ...reopened, approvalId: reapproved.id }, debriefInput),
    ).toMatchObject({ status: "saved", approval: reapproved });

    expect(await approvals.saveDebrief(debriefScope, debriefInput)).toMatchObject({
      status: "saved",
    });
    const expired = { ...debriefScope, now: input.expiresAt };
    expect(await approvals.findDebrief(expired, input.disclosureRevision)).toEqual({
      current: null,
      reportRevision: input.reportRevision,
    });
    expect(await approvals.saveDebrief(expired, debriefInput)).toBeNull();
    await repository.saveReport(input.workspaceId, report);
    expect(await approvals.findDebrief(debriefScope, input.disclosureRevision)).toMatchObject({
      current: null,
      reportRevision: expect.not.stringMatching(input.reportRevision),
    });
    expect(await approvals.saveDebrief(debriefScope, debriefInput)).toBeNull();
    const current = (await repository.getVersionedReportBySession(
      input.workspaceId,
      input.sessionId,
    ))!;
    const nextApproval = (await approvals.saveApproval({
      ...input,
      reportRevision: current.revision,
      evidenceRevision: "d".repeat(64),
    }))!;
    const nextScope = scope(nextApproval.id);
    expect(await approvals.saveDebrief(nextScope, debriefInput)).toMatchObject({ status: "saved" });
    const platform = createPlatformRepository(repository);
    await platform.updateWorkspaceStatus(input.workspaceId, "suspended");
    expect(await approvals.findDebrief(nextScope, input.disclosureRevision)).toBeNull();
    expect(await approvals.saveDebrief(nextScope, debriefInput)).toBeNull();
  });
}

describe("Private Round summary approvals in memory", () => {
  conformance(() => new MemoryRepository());
  reviewConformance(() => new MemoryRepository());
  debriefConformance(() => new MemoryRepository());
  generationDispatchConformance(() => new MemoryRepository());

  it("requires the session's effective writer role as well as the stored workspace membership", async () => {
    const repository = new MemoryRepository();
    const { approvals, input, owner, scope } = await fixture(repository);
    const approval = (await approvals.saveApproval(input))!;
    const login = await creatorLogin(repository, owner);
    const { scope: dispatch } = await generationDispatchScope(
      repository,
      scope(approval.id),
      login.id,
    );
    // Primary workspace sessions resolve the mirrored role on the user record.
    repository.users.get(owner.userId)!.role = "viewer";
    expect(await approvals.getGenerationDispatch(dispatch)).toEqual({ status: "unavailable" });
  });

  it("rejects work expiring while an in-flight platform transaction is finishing", async () => {
    const repository = new MemoryRepository();
    const { approvals, input, scope } = await fixture(repository);
    const platform = createPlatformRepository(repository) as MemoryPlatformRepository;
    const expiresAt = new Date(Date.now() + 120);
    const short = { ...input, expiresAt };
    const approved = (await approvals.saveApproval(short))!;
    let announce!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      announce = resolve;
    });
    const fence = new Promise<void>((resolve) => {
      release = resolve;
    });
    const blocked = platform.memoryStore.transaction("read", async () => {
      announce();
      await fence;
    });
    await entered;
    const pending = [
      approvals.getApproval(scope(approved.id)),
      approvals.saveDraft(scope(approved.id), selection),
      approvals.saveApproval({ ...short, evidenceRevision: "b".repeat(64) }),
    ];
    try {
      await delay(Math.max(0, expiresAt.getTime() - Date.now()) + 20);
    } finally {
      release();
      await blocked;
    }
    expect(await Promise.all(pending)).toEqual([null, null, null]);
  });

  it("honors a stored report expiry earlier than its Round retention", async () => {
    const repository = new MemoryRepository();
    const { approvals, input, report, scope } = await fixture(repository);
    const expiresAt = new Date(input.now.getTime() + 30_000);
    await repository.saveReport(input.workspaceId, {
      ...report,
      expiresAt: expiresAt.toISOString(),
    });
    const current = (await repository.getVersionedReportBySession(
      input.workspaceId,
      input.sessionId,
    ))!;
    const revision = { ...input, reportRevision: current.revision };
    const approval = await approvals.saveApproval(revision);
    expect(approval?.expiresAt).toEqual(expiresAt);
    expect(await approvals.getApproval({ ...scope(approval!.id), now: expiresAt })).toBeNull();
    expect(await approvals.saveApproval({ ...revision, now: expiresAt })).toBeNull();
  });
});

const adminUrl = process.env.TEST_DATABASE_ADMIN_URL;
const runtimeUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!(adminUrl && runtimeUrl))("Private Round summary approvals in PostgreSQL", () => {
  const database = `round_summary_approval_${randomUUID().replaceAll("-", "").slice(0, 24)}`;
  let created = false;
  let repository: PostgresRepository;
  let administrator: PostgresRepository;

  beforeAll(async () => {
    await preparePostgresTestRuntime(adminUrl!, runtimeUrl!);
    const cluster = new PostgresRepository(adminUrl!);
    try {
      await cluster.pool.query(`CREATE DATABASE "${database}"`);
      created = true;
    } finally {
      await cluster.close();
    }
    const admin = new URL(adminUrl!);
    const runtime = new URL(runtimeUrl!);
    admin.pathname = runtime.pathname = `/${database}`;
    administrator = new PostgresRepository(admin.toString());
    await administrator.migrate();
    repository = new PostgresRepository(runtime.toString());
    await repository.initialize();
  }, 60_000);

  afterAll(async () => {
    await repository?.close();
    await administrator?.close();
    if (created) {
      const cluster = new PostgresRepository(adminUrl!);
      try {
        await dropPostgresTestDatabase(cluster.pool, database);
      } finally {
        await cluster.close();
      }
    }
  });

  conformance(() => repository);
  reviewConformance(() => repository);
  debriefConformance(() => repository);
  generationDispatchConformance(() => repository);

  it("enforces debrief ownership and note checks, and cascades erasure through the approval", async () => {
    const { approvals, approval, input, debriefScope } = await debriefFixture(repository);
    expect(await approvals.saveDebrief(debriefScope, debriefInput)).toMatchObject({
      status: "saved",
    });
    const client = await repository.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [input.workspaceId]);
      expect((await client.query("SELECT approval_id FROM round_summary_debriefs")).rows).toEqual(
        [],
      );
      await client.query("SELECT set_config('app.round_summary_actor_id',$1,true)", [randomUUID()]);
      expect((await client.query("SELECT approval_id FROM round_summary_debriefs")).rows).toEqual(
        [],
      );
      await client.query("SELECT set_config('app.round_summary_actor_id',$1,true)", [
        input.actorId,
      ]);
      expect((await client.query("SELECT approval_id FROM round_summary_debriefs")).rows).toEqual([
        { approval_id: approval.id },
      ]);
      for (const note of ["\ufeff", "📝".repeat(501)]) {
        await client.query("SAVEPOINT invalid_note");
        await expect(
          client.query("UPDATE round_summary_debriefs SET observation=$1, revision=revision+1", [
            note,
          ]),
        ).rejects.toMatchObject({ code: "23514" });
        await client.query("ROLLBACK TO SAVEPOINT invalid_note");
      }
      await expect(
        client.query("UPDATE round_summary_debriefs SET approval_id=$1", [randomUUID()]),
      ).rejects.toMatchObject({ code: "42501" });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    await repository.purgeExpired(input.expiresAt);
    expect(
      (
        await administrator.pool.query(
          "SELECT approval_id FROM round_summary_debriefs WHERE approval_id=$1",
          [approval.id],
        )
      ).rows,
    ).toEqual([]);
  });

  it("returns debrief unavailable on a pre-migration database without blocking approvals", async () => {
    const { approvals, approval, input, debriefScope } = await debriefFixture(repository);
    expect(await approvals.debriefStorageAvailable()).toBe(true);
    await administrator.pool.query(
      "ALTER TABLE round_summary_debriefs RENAME TO debriefs_unavailable",
    );
    try {
      expect(await approvals.debriefStorageAvailable()).toBe(false);
      expect(await approvals.findDebrief(debriefScope, input.disclosureRevision)).toBeNull();
      expect(await approvals.saveDebrief(debriefScope, debriefInput)).toBeNull();
      expect(await approvals.getApproval(debriefScope)).toEqual(approval);
    } finally {
      await administrator.pool.query(
        "ALTER TABLE debriefs_unavailable RENAME TO round_summary_debriefs",
      );
    }
  });

  it("cascades a stored review on approval retention and scopes restricted runtime reads", async () => {
    const { approvals, input, reviewScope } = await reviewFixture(repository);
    await approvals.saveDraft(reviewScope, selection);
    expect(await approvals.saveDraftReview(reviewScope, draftReview)).toMatchObject({
      status: "saved",
    });
    const client = await repository.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('app.workspace_id',$1,true), set_config('app.round_summary_actor_id',$2,true)",
        [input.workspaceId, input.actorId],
      );
      expect(
        (await client.query("SELECT approval_id FROM round_summary_draft_reviews")).rows,
      ).toEqual([]);
      await client.query(
        "SELECT set_config('app.round_summary_review_approval_id',$1,true), set_config('app.round_summary_review_session_id',$2,true)",
        [reviewScope.approvalId, reviewScope.sessionId],
      );
      expect(
        (await client.query("SELECT approval_id FROM round_summary_draft_reviews")).rows,
      ).toEqual([{ approval_id: reviewScope.approvalId }]);
      await client.query("SELECT set_config('app.round_summary_actor_id',$1,true)", [randomUUID()]);
      expect(
        (await client.query("SELECT approval_id FROM round_summary_draft_reviews")).rows,
      ).toEqual([]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    await repository.purgeExpired(input.expiresAt);
    expect(
      (
        await administrator.pool.query(
          "SELECT approval_id FROM round_summary_draft_reviews WHERE approval_id=$1",
          [reviewScope.approvalId],
        )
      ).rows,
    ).toEqual([]);
    expect(await approvals.getDraftReview(reviewScope)).toBeNull();
  });

  it("keeps original drafts usable before the draft review migration", async () => {
    const { approvals, reviewScope } = await reviewFixture(repository);
    expect(await approvals.draftReviewStorageAvailable()).toBe(true);
    await administrator.pool.query(
      "ALTER TABLE round_summary_draft_reviews RENAME TO unavailable_round_summary_draft_reviews",
    );
    try {
      expect(await approvals.draftReviewStorageAvailable()).toBe(false);
      expect(await approvals.saveDraft(reviewScope, selection)).toMatchObject({ status: "saved" });
      expect(await approvals.getApproval(reviewScope)).toMatchObject({ draft: { selection } });
      expect(await approvals.getDraftReview(reviewScope)).toBeNull();
      expect(await approvals.findLatestDraftReview(reviewScope, anyCurrentEvidence)).toBeNull();
      expect(await approvals.saveDraftReview(reviewScope, draftReview)).toBeNull();
    } finally {
      await administrator.pool.query(
        "ALTER TABLE unavailable_round_summary_draft_reviews RENAME TO round_summary_draft_reviews",
      );
    }
    expect(await approvals.draftReviewStorageAvailable()).toBe(true);
  });

  async function waitForLock(pattern: string) {
    for (let index = 0; index < 100; index++) {
      const status = await administrator.pool.query(
        "SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE $2",
        [database, pattern],
      );
      if (status.rowCount) return true;
      await delay(10);
    }
    return false;
  }

  it("withholds a private debrief when the creator login switches while the report is locked", async () => {
    const { approvals, debriefScope, input, login, owner } = await debriefFixture(repository);
    expect(await approvals.saveDebrief(debriefScope, debriefInput)).toMatchObject({
      status: "saved",
    });
    const destination = await assistanceIdentity(repository);
    await summaryMember(repository, destination, owner, "editor");
    const blocker = await administrator.pool.connect();
    let pending: ReturnType<typeof approvals.findDebrief> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM reports WHERE id=$1 FOR UPDATE", [input.reportId]);
      pending = approvals.findDebrief(debriefScope, input.disclosureRevision);
      expect(await waitForLock("%FROM reports WHERE workspace_id=%")).toBe(true);
      expect(
        await repository.setCreatorSessionWorkspace(
          login.tokenHash,
          owner.userId,
          destination.workspaceId,
        ),
      ).toBe(true);
      await blocker.query("COMMIT");
      expect(await pending).toBeNull();
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await pending?.catch(() => undefined);
    }
  });

  it.each(["revoked", "expired"])(
    "rolls back a debrief edit when its login is %s while waiting on the debrief row",
    async (status) => {
      const { approvals, approval, debriefScope, input, owner } = await debriefFixture(repository);
      expect(await approvals.saveDebrief(debriefScope, debriefInput)).toMatchObject({
        status: "saved",
      });
      const expiresAt = new Date(Date.now() + 1_000);
      const login = await creatorLogin(
        repository,
        owner,
        status === "expired" ? { expiresAt } : {},
      );
      const blocker = await administrator.pool.connect();
      let pending: ReturnType<typeof approvals.saveDebrief> | undefined;
      try {
        await blocker.query("BEGIN");
        await blocker.query(
          "SELECT revision FROM round_summary_debriefs WHERE approval_id=$1 FOR UPDATE",
          [approval.id],
        );
        pending = approvals.saveDebrief(
          { ...debriefScope, creatorSessionId: login.id },
          {
            ...debriefInput,
            observation: "The lesson plan needs a change.",
            expectedRevision: 1,
          },
        );
        expect(await waitForLock("%UPDATE round_summary_debriefs%")).toBe(true);
        if (status === "revoked") {
          await blocker.query(
            "UPDATE creator_sessions SET revoked_at=clock_timestamp() WHERE id=$1",
            [login.id],
          );
        } else {
          await delay(Math.max(0, expiresAt.getTime() - Date.now()) + 20);
        }
        await blocker.query("COMMIT");
        expect(await pending).toBeNull();
        expect(await approvals.findDebrief(debriefScope, input.disclosureRevision)).toMatchObject({
          current: { debrief: { observation: debriefInput.observation, revision: 1 } },
        });
      } finally {
        await blocker.query("ROLLBACK");
        blocker.release();
        await pending?.catch(() => undefined);
      }
    },
  );

  it("samples the operator pause after a dispatch waits on its report lock", async () => {
    const { approvals, input, owner, scope } = await fixture(repository);
    const approval = (await approvals.saveApproval(input))!;
    const login = await creatorLogin(repository, owner);
    const { scope: dispatch } = await generationDispatchScope(
      repository,
      scope(approval.id),
      login.id,
    );
    const platform = createPlatformRepository(repository);
    const blocker = await administrator.pool.connect();
    let pending: ReturnType<typeof approvals.getGenerationDispatch> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM reports WHERE id=$1 FOR UPDATE", [input.reportId]);
      pending = approvals.getGenerationDispatch(dispatch);
      expect(await waitForLock("%FROM reports WHERE workspace_id=%")).toBe(true);
      await platform.setWorkerControl("authoring-ai", true);
      await blocker.query("COMMIT");
      expect(await pending).toEqual({ status: "paused" });
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await pending?.catch(() => undefined);
      await platform.setWorkerControl("authoring-ai", false);
    }
  });

  it("does not commit a review update that waits past approval expiry", async () => {
    const { approvals, input, reviewScope } = await reviewFixture(repository);
    const expiresAt = new Date(Date.now() + 750);
    const approval = (await approvals.saveApproval({
      ...input,
      expiresAt,
      evidenceRevision: "c".repeat(64),
    }))!;
    const scope = { ...reviewScope, approvalId: approval.id };
    await approvals.saveDraft(scope, selection);
    expect(await approvals.saveDraftReview(scope, draftReview)).toMatchObject({ status: "saved" });
    const blocker = await administrator.pool.connect();
    let pending: ReturnType<typeof approvals.saveDraftReview> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query(
        "SELECT revision FROM round_summary_draft_reviews WHERE approval_id=$1 FOR UPDATE",
        [approval.id],
      );
      pending = approvals.saveDraftReview(scope, {
        ...draftReview,
        expectedRevision: 1,
        state: "approved",
      });
      expect(await waitForLock("%UPDATE round_summary_draft_reviews%")).toBe(true);
      await delay(Math.max(0, expiresAt.getTime() - Date.now()) + 30);
      await blocker.query("COMMIT");
      expect(await pending).toBeNull();
      expect(
        (
          await administrator.pool.query(
            "SELECT revision,state FROM round_summary_draft_reviews WHERE approval_id=$1",
            [approval.id],
          )
        ).rows,
      ).toEqual([{ revision: 1, state: "editing" }]);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await pending?.catch(() => undefined);
    }
  });

  it("returns unavailable when approval erasure wins a concurrent review insert", async () => {
    const { approvals, reviewScope } = await reviewFixture(repository);
    await approvals.saveDraft(reviewScope, selection);
    const blocker = await administrator.pool.connect();
    let pending: ReturnType<typeof approvals.saveDraftReview> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("DELETE FROM round_summary_approvals WHERE id=$1", [
        reviewScope.approvalId,
      ]);
      pending = approvals.saveDraftReview(reviewScope, draftReview);
      expect(await waitForLock("%INSERT INTO round_summary_draft_reviews%")).toBe(true);
      await blocker.query("COMMIT");
      expect(await pending).toBeNull();
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await pending?.catch(() => undefined);
    }
  });

  it("serializes with ownership transfer before taking workspace and membership row locks", async () => {
    const { owner, approvals, input } = await fixture(repository);
    const successor = await assistanceIdentity(repository);
    await summaryMember(repository, owner, successor, "editor");
    const blocker = await administrator.pool.connect();
    let transfer: Promise<void> | undefined;
    let pending: ReturnType<typeof approvals.saveApproval> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query(
        "SELECT user_id FROM workspace_members WHERE workspace_id=$1 AND user_id=$2 FOR UPDATE",
        [input.workspaceId, input.actorId],
      );
      transfer = createPlatformRepository(repository).transferWorkspaceOwnership(
        input.workspaceId,
        input.actorId,
        successor.userId,
      );
      void transfer.catch(() => undefined);
      expect(await waitForLock("%UPDATE workspace_members SET role='editor'%")).toBe(true);
      pending = approvals.saveApproval(input);
      void pending.catch(() => undefined);
      expect(await waitForLock("%pg_advisory_xact_lock_shared%")).toBe(true);
      await blocker.query("COMMIT");
      await transfer;
      expect(await pending).not.toBeNull();
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await Promise.allSettled([transfer, pending]);
    }
  });

  it("does not accept a draft while a licensed workspace policy update is in flight", async () => {
    const { approvals, input, scope, organization } = await licensedFixture(repository);
    const record = (await approvals.saveApproval(input))!;
    const blocker = await administrator.pool.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 73501))", [
        `org:${organization.id}`,
      ]);
      await blocker.query("SELECT id FROM organizations WHERE id=$1 FOR UPDATE", [organization.id]);
      await blocker.query(
        `INSERT INTO platform_records(kind,id,organization_id,data)
         VALUES('commercial_hold',$1,$2,'{"held":true}')`,
        [organization.id, organization.id],
      );
      expect(await approvals.saveDraft(scope(record.id), selection)).toBeNull();
      await blocker.query("COMMIT");
      expect(await approvals.getApproval(scope(record.id))).toBeNull();
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
    }
  });

  it("rejects approval creation if it expires while waiting on the source", async () => {
    const { approvals, input } = await fixture(repository);
    const blocker = await administrator.pool.connect();
    let pending: ReturnType<typeof approvals.saveApproval> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM reports WHERE id=$1 FOR UPDATE", [input.reportId]);
      const expiresAt = new Date(Date.now() + 500);
      pending = approvals.saveApproval({ ...input, expiresAt });
      expect(await waitForLock("%FROM reports WHERE workspace_id=%")).toBe(true);
      await delay(Math.max(0, expiresAt.getTime() - Date.now()) + 30);
      await blocker.query("COMMIT");
      expect(await pending).toBeNull();
      expect(
        (
          await administrator.pool.query(
            "SELECT id FROM round_summary_approvals WHERE session_id=$1",
            [input.sessionId],
          )
        ).rows,
      ).toEqual([]);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await pending?.catch(() => undefined);
    }
  });

  it("rolls back a draft that expires while waiting on the approval row", async () => {
    const { approvals, input, scope } = await fixture(repository);
    const expiresAt = new Date(Date.now() + 500);
    const approval = (await approvals.saveApproval({ ...input, expiresAt }))!;
    const blocker = await administrator.pool.connect();
    let pending: ReturnType<typeof approvals.saveDraft> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM round_summary_approvals WHERE id=$1 FOR UPDATE", [
        approval.id,
      ]);
      pending = approvals.saveDraft(scope(approval.id), selection);
      expect(await waitForLock("%UPDATE round_summary_approvals%")).toBe(true);
      await delay(Math.max(0, expiresAt.getTime() - Date.now()) + 30);
      await blocker.query("COMMIT");
      expect(await pending).toBeNull();
      expect(
        (
          await administrator.pool.query(
            "SELECT draft_saved_at FROM round_summary_approvals WHERE id=$1",
            [approval.id],
          )
        ).rows,
      ).toEqual([{ draft_saved_at: null }]);
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await pending?.catch(() => undefined);
    }
  });

  it.each([true, false])(
    "rejects expired approval creation or replay after a unique-key wait (commit=%s)",
    async (commit) => {
      const { approvals, input } = await fixture(repository);
      const blocker = await administrator.pool.connect();
      let pending: ReturnType<typeof approvals.saveApproval> | undefined;
      const id = randomUUID();
      try {
        await blocker.query("BEGIN");
        const expiresAt = new Date(Date.now() + 500);
        await blocker.query(
          `INSERT INTO round_summary_approvals
          (id, workspace_id, actor_id, session_id, quiz_version_id, report_id, report_revision,
           disclosure_revision, evidence_revision, evidence_ids, created_at, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            id,
            input.workspaceId,
            input.actorId,
            input.sessionId,
            input.quizVersionId,
            input.reportId,
            input.reportRevision,
            input.disclosureRevision,
            input.evidenceRevision,
            input.evidenceIds,
            input.now,
            expiresAt,
          ],
        );
        pending = approvals.saveApproval({ ...input, expiresAt });
        expect(await waitForLock("%INSERT INTO round_summary_approvals%")).toBe(true);
        await delay(Math.max(0, expiresAt.getTime() - Date.now()) + 30);
        await blocker.query(commit ? "COMMIT" : "ROLLBACK");
        expect(await pending).toBeNull();
        expect(
          (
            await administrator.pool.query(
              "SELECT id FROM round_summary_approvals WHERE session_id=$1",
              [input.sessionId],
            )
          ).rows,
        ).toEqual(commit ? [{ id }] : []);
      } finally {
        await blocker.query("ROLLBACK");
        blocker.release();
        await pending?.catch(() => undefined);
      }
    },
  );

  it("rechecks report replacement after waiting for a source lock before saving a draft", async () => {
    const { approvals, input, scope } = await fixture(repository);
    const approval = (await approvals.saveApproval(input))!;
    const blocker = await administrator.pool.connect();
    let pending: ReturnType<typeof approvals.saveDraft> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("UPDATE reports SET metrics=metrics WHERE id=$1", [input.reportId]);
      pending = approvals.saveDraft(scope(approval.id), selection);
      let waiting = false;
      for (let index = 0; index < 100 && !waiting; index++) {
        const status = await administrator.pool.query(
          "SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND wait_event_type='Lock' AND query LIKE '%reports%'",
          [database],
        );
        waiting = Boolean(status.rowCount);
        if (!waiting) await delay(10);
      }
      expect(waiting).toBe(true);
      await blocker.query("COMMIT");
      expect(await pending).toBeNull();
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await pending?.catch(() => undefined);
    }
  });

  it("enforces actor RLS and cascades stored approvals on session and account erasure", async () => {
    const { owner, approvals, input, scope } = await fixture(repository);
    const actor = await assistanceIdentity(repository);
    await summaryMember(repository, owner, actor, "editor");
    const own = (await approvals.saveApproval(input))!;
    const other = (await approvals.saveApproval({ ...input, actorId: actor.userId }))!;
    const client = await repository.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.workspace_id',$1,true)", [input.workspaceId]);
      expect((await client.query("SELECT id FROM round_summary_approvals")).rows).toEqual([]);
      await client.query("SELECT set_config('app.round_summary_actor_id',$1,true)", [
        input.actorId,
      ]);
      expect((await client.query("SELECT id FROM round_summary_approvals")).rows).toEqual([
        { id: own.id },
      ]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
    await repository.deleteUserIdentity(actor.userId);
    expect(
      (
        await administrator.pool.query("SELECT id FROM round_summary_approvals WHERE id=$1", [
          other.id,
        ])
      ).rows,
    ).toEqual([]);
    expect(await approvals.getApproval(scope(own.id))).toEqual(own);
    await repository.deleteSession(input.workspaceId, input.sessionId);
    expect(
      (
        await administrator.pool.query("SELECT id FROM round_summary_approvals WHERE id=$1", [
          own.id,
        ])
      ).rows,
    ).toEqual([]);
  });

  it("keeps the original binding on report replacement and cascades report erasure", async () => {
    const { approvals, input, report, scope } = await fixture(repository);
    const approval = (await approvals.saveApproval(input))!;
    await repository.saveReport(input.workspaceId, { ...report, id: randomUUID() });
    expect(await approvals.getApproval(scope(approval.id))).toBeNull();
    expect(
      (
        await administrator.pool.query(
          "SELECT report_id,report_revision FROM round_summary_approvals WHERE id=$1",
          [approval.id],
        )
      ).rows,
    ).toEqual([{ report_id: input.reportId, report_revision: input.reportRevision }]);
    await administrator.pool.query("DELETE FROM reports WHERE session_id=$1", [input.sessionId]);
    expect(
      (
        await administrator.pool.query("SELECT id FROM round_summary_approvals WHERE id=$1", [
          approval.id,
        ])
      ).rows,
    ).toEqual([]);
    expect(await repository.getSessionById(input.sessionId)).not.toBeNull();
  });

  it("returns unavailable on a pre-migration database without blocking report reads or retention", async () => {
    const { approvals, input, owner, report, scope } = await fixture(repository);
    const login = await creatorLogin(repository, owner);
    const identity = scope(randomUUID());
    const { scope: dispatch } = await generationDispatchScope(repository, identity, login.id);
    await administrator.pool.query(
      "ALTER TABLE round_summary_approvals RENAME TO temporarily_unavailable",
    );
    try {
      expect(await approvals.saveApproval(input)).toBeNull();
      expect(await approvals.getApproval(identity)).toBeNull();
      expect(await approvals.getGenerationDispatch(dispatch)).toEqual({ status: "unavailable" });
      expect(await approvals.saveDraft(identity, selection)).toBeNull();
      expect(await repository.getReport(input.workspaceId, input.reportId)).toEqual(report);
      await expect(repository.purgeExpired(input.now)).resolves.toBeDefined();
    } finally {
      await administrator.pool.query(
        "ALTER TABLE temporarily_unavailable RENAME TO round_summary_approvals",
      );
    }
  });
});
