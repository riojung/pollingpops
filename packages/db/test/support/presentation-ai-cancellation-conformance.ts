import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type {
  PresentationAssistanceClaim,
  PresentationQuestionSuggestionsClaim,
  PresentationTextAssistanceClaim,
  Repository,
} from "../../src/index.js";
import {
  assistanceFence,
  assistanceIdentity,
  assistanceProposal,
} from "./presentation-assistance-conformance.js";
import {
  questionFence,
  questionInsertion,
  questionProposal,
  questionSuggestionsFixture,
  readyQuestionSuggestions,
} from "./presentation-question-suggestions-conformance.js";
import { textFence, textProposal } from "./presentation-text-assistance-conformance.js";
import { summaryMember } from "./session-summary-conformance.js";

export const presentationAiQueues = [
  "assistance",
  "text_assistance",
  "question_suggestions",
] as const;
type Queue = (typeof presentationAiQueues)[number];

function cancellationQueue(
  f: Awaited<ReturnType<typeof questionSuggestionsFixture>>,
  queue: Queue,
) {
  const complete = (
    claim:
      | PresentationAssistanceClaim
      | PresentationTextAssistanceClaim
      | PresentationQuestionSuggestionsClaim,
    now: Date,
  ) => {
    const modelVersion = "cancellation-test";
    if ("outline" in claim) {
      return f.outlineJobs.complete({
        ...assistanceFence(claim, now),
        proposal: { ...assistanceProposal(claim), modelVersion },
      });
    }
    if ("originalText" in claim) {
      return f.textJobs.complete({
        ...textFence(claim, now),
        proposal: { ...textProposal(claim), modelVersion },
      });
    }
    return f.jobs.complete({
      ...questionFence(claim, now),
      proposal: { ...questionProposal(claim), modelVersion },
    });
  };
  const { jobs, prepareCreate } = {
    assistance: {
      jobs: f.outlineJobs,
      prepareCreate: (actorId = f.actor.userId) => {
        const input = { ...f.outlineCreate(), actorId };
        return () => f.outlineJobs.create(input);
      },
    },
    text_assistance: {
      jobs: f.textJobs,
      prepareCreate: (actorId = f.actor.userId) => {
        const input = { ...f.textCreate(), actorId };
        return () => f.textJobs.create(input);
      },
    },
    question_suggestions: {
      jobs: f.jobs,
      prepareCreate: (actorId = f.actor.userId) => {
        const input = { ...f.create(), actorId };
        return () => f.jobs.create(input);
      },
    },
  }[queue];
  return { jobs, prepareCreate, create: (actorId?: string) => prepareCreate(actorId)(), complete };
}

export async function expectPresentationAiCancellation(
  repository: Repository,
  queue: Queue,
  checkStorage?: (queue: Queue, ids: string[]) => Promise<void>,
) {
  const f = await questionSuggestionsFixture(repository);
  const { jobs, prepareCreate, create, complete } = cancellationQueue(f, queue);
  const editor = await assistanceIdentity(repository);
  try {
    await summaryMember(repository, f.actor, editor, "viewer");
    const createPending = prepareCreate();
    const pending = (await createPending()).job;
    const pendingInput = { ...f.context, jobId: pending.id, actorId: editor.userId };
    await expect(jobs.cancel(pendingInput)).resolves.toBeNull();
    await expect(
      jobs.cancel({ ...f.context, jobId: pending.id, presentationId: randomUUID() }),
    ).resolves.toBeNull();
    await expect(jobs.get({ ...f.context, jobId: pending.id })).resolves.toMatchObject({
      status: "pending",
    });

    await repository.updateWorkspaceMemberRole(f.actor.workspaceId, editor.userId, "editor");
    const [canceledPending, duplicateCancel] = await Promise.all([
      jobs.cancel(pendingInput),
      jobs.cancel(pendingInput),
    ]);
    expect(canceledPending).toMatchObject({
      status: "failed",
      canceledAt: f.now.toISOString(),
      proposal: null,
      proposalHash: null,
      error: { code: "SOURCE_UNAVAILABLE" },
    });
    expect(duplicateCancel).toEqual(canceledPending);
    await expect(createPending()).resolves.toEqual({ status: "duplicate", job: canceledPending });
    await expect(jobs.usage({ ...f.context, since: f.since })).resolves.toEqual({
      used: 1,
      active: 0,
    });

    const inFlight = (await create()).job;
    const leaseUntil = new Date(f.now.getTime() + 30_000);
    const claim = (await jobs.claim(f.now, leaseUntil))!;
    const fence = {
      jobId: claim.id,
      attempt: claim.attempt,
      leaseToken: claim.leaseToken,
      now: f.now,
    };
    expect(claim.id).toBe(inFlight.id);
    await expect(jobs.hasActiveClaim(fence)).resolves.toBe(true);
    await expect(jobs.hasActiveClaim({ ...fence, attempt: claim.attempt + 1 })).resolves.toBe(
      false,
    );
    await expect(jobs.hasActiveClaim({ ...fence, leaseToken: randomUUID() })).resolves.toBe(false);
    await expect(jobs.hasActiveClaim({ ...fence, now: leaseUntil })).resolves.toBe(false);
    const cancelTime = new Date(f.now.getTime() + 1000);
    const claimInput = { ...f.context, jobId: inFlight.id, now: cancelTime };
    const canceledClaim = await jobs.cancel(claimInput);
    expect(canceledClaim).toMatchObject({ status: "failed", canceledAt: cancelTime.toISOString() });
    await expect(
      jobs.cancel({ ...claimInput, now: new Date(cancelTime.getTime() + 1000) }),
    ).resolves.toEqual(canceledClaim);
    await expect(jobs.hasActiveClaim({ ...fence, now: cancelTime })).resolves.toBe(false);
    await expect(complete(claim, cancelTime)).resolves.toBe(false);
    await expect(
      jobs.fail({ ...fence, now: cancelTime, errorCode: "PROVIDER_UNAVAILABLE", terminal: true }),
    ).resolves.toBe(false);
    await expect(
      jobs.defer({ ...fence, now: cancelTime, availableAt: leaseUntil, previousErrorCode: null }),
    ).resolves.toBe(false);

    const ready = (await create()).job;
    const readyClaim = (await jobs.claim(f.now, leaseUntil))!;
    expect(readyClaim.id).toBe(ready.id);
    await expect(complete(readyClaim, f.now)).resolves.toBe(true);
    const readyInput = { ...f.context, jobId: ready.id, now: cancelTime };
    const canceledReady = await jobs.cancel(readyInput);
    expect(canceledReady).toMatchObject({
      status: "failed",
      canceledAt: cancelTime.toISOString(),
      proposal: null,
      proposalHash: null,
    });
    await expect(jobs.get(readyInput)).resolves.toEqual(canceledReady);
    expect(await jobs.list(f.context)).toEqual(
      expect.arrayContaining([canceledPending, canceledClaim, canceledReady]),
    );
    await expect(jobs.claim(cancelTime, leaseUntil)).resolves.toBeNull();
    await checkStorage?.(queue, [pending.id, inFlight.id, ready.id]);

    const failed = (await create()).job;
    const failedClaim = (await jobs.claim(f.now, leaseUntil))!;
    expect(failedClaim.id).toBe(failed.id);
    await expect(
      jobs.fail({
        jobId: failed.id,
        attempt: failedClaim.attempt,
        leaseToken: failedClaim.leaseToken,
        now: f.now,
        errorCode: "PROVIDER_UNAVAILABLE",
        terminal: true,
      }),
    ).resolves.toBe(true);
    const failedInput = { ...f.context, jobId: failed.id, now: cancelTime };
    await expect(jobs.cancel(failedInput)).resolves.toEqual(await jobs.get(failedInput));
    expect(await jobs.get(failedInput)).not.toHaveProperty("canceledAt");

    const revoked = (await create(editor.userId)).job;
    await repository.updateWorkspaceMemberRole(f.actor.workspaceId, editor.userId, "viewer");
    const scrubbed = await jobs.cancel({ ...f.context, jobId: revoked.id, now: cancelTime });
    expect(scrubbed).toMatchObject({ status: "failed", error: { code: "SOURCE_UNAVAILABLE" } });
    expect(scrubbed).not.toHaveProperty("canceledAt");

    const pastRetention = new Date(f.now.getTime() + 25 * 60 * 60_000);
    await expect(jobs.purgeExpired(pastRetention)).resolves.toContain(ready.id);
    const expired = await jobs.cancel({ ...readyInput, now: pastRetention });
    expect(expired).toMatchObject({ status: "expired", error: { code: "EXPIRED" } });
    expect(expired).not.toHaveProperty("canceledAt");
  } finally {
    await repository.deleteAccount(editor.userId);
    await repository.deleteAccount(f.actor.userId);
  }
}

export async function expectCanceledQuestionsPreserveApplyReceipts(repository: Repository) {
  const f = await questionSuggestionsFixture(repository);
  try {
    const ready = await readyQuestionSuggestions(f);
    const application = questionInsertion(f, ready);
    const accepted = await f.presentations.updatePresentationDraft(application);
    expect(accepted?.draft.blocks).toHaveLength(2);
    await expect(f.jobs.cancel({ ...f.context, jobId: ready.jobId })).resolves.toMatchObject({
      status: "failed",
      canceledAt: f.now.toISOString(),
    });
    await expect(f.presentations.updatePresentationDraft(application)).resolves.toEqual(accepted);
    await expect(
      f.presentations.updatePresentationDraft({
        ...questionInsertion(f, ready),
        expectedRevision: accepted!.draftRevision,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  } finally {
    await repository.deleteAccount(f.actor.userId);
  }
}
