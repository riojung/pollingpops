import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Plan } from "@openround/contracts";
import {
  MemoryRepository,
  SurveyError,
  createPlatformRepository,
  createSurveyRepository,
} from "../src/index.js";
import { expectReviewedBriefSurveyCreation } from "./support/reviewed-brief-survey-conformance.js";
import { surveyPagesFixture } from "./support/survey-pages-conformance.js";
import {
  expectSurveyLibraryConformance,
  expectFeedbackConformance,
  expectFeedbackPaginationConformance,
} from "./support/feedback-library-conformance.js";
import {
  expectSurveyConformance,
  expectSurveyCreationUpgradeConformance,
  expectSurveyPasswordConformance,
  surveyFixture,
} from "./support/survey-conformance.js";

async function fixture() {
  const repository = new MemoryRepository();
  const tokenHash = randomUUID();
  await repository.createMagicToken({
    id: randomUUID(),
    email: `survey-${randomUUID()}@example.com`,
    segment: "education",
    tokenHash,
    policyVersion: "test",
    expiresAt: new Date(Date.now() + 60000),
    consumedAt: null,
  });
  const creator = (await repository.consumeMagicToken(tokenHash, new Date()))!;
  return { repository, creator, surveys: createSurveyRepository(repository) };
}

function reviewedBriefInput(workspaceId: string, actorId: string) {
  return {
    id: randomUUID(),
    workspaceId,
    actorId,
    creationRequestId: randomUUID(),
    requestId: randomUUID(),
    reviewedIntentDigest: "a".repeat(64),
    language: "en-CA" as const,
    draft: { ...surveyFixture(), schemaVersion: 2 as const },
    featurePolicyRevision: 0,
  };
}

describe("self-paced Survey storage", () => {
  it("creates a reviewed brief once and preserves its provenance only on the Survey", async () => {
    const { repository, creator } = await fixture();
    await expectReviewedBriefSurveyCreation(repository, creator);
  });
  it("creates no Survey or receipt when the reviewed creation audit fails", async () => {
    const { repository, creator, surveys } = await fixture();
    const input = reviewedBriefInput(creator.workspaceId, creator.userId);
    const writeAudit = repository.recordAudit.bind(repository);
    let visibleBeforeAudit = false;
    const audit = vi.spyOn(repository, "recordAudit").mockImplementationOnce(async (...args) => {
      await writeAudit(...args);
      visibleBeforeAudit = repository.hasLibraryArtifact(creator.workspaceId, "survey", input.id);
      throw new Error("Audit unavailable");
    });
    await expect(surveys.createReviewedBrief(input)).rejects.toThrow("Audit unavailable");
    expect(visibleBeforeAudit).toBe(false);
    expect(await surveys.list(creator.workspaceId)).toEqual([]);
    expect(await repository.listAuditEvents(creator.workspaceId, null, 10)).toEqual([]);
    expect(await surveys.createReviewedBrief(input)).toMatchObject({ status: "created" });
    expect(audit).toHaveBeenCalledTimes(2);
  });
  it("discards reviewed Survey pages when the plan changes while the audit is staged", async () => {
    const { repository, creator, surveys } = await fixture();
    const { workspaceId, userId } = creator;
    await repository.setPlan(workspaceId, "pro");
    const input = {
      ...reviewedBriefInput(workspaceId, userId),
      draft: surveyPagesFixture(),
      pagePolicy: { communityMode: false, allowsPlan: (plan: Plan) => plan === "pro" },
    };
    const writeAudit = repository.recordAudit.bind(repository);
    vi.spyOn(repository, "recordAudit").mockImplementationOnce(async (...args) => {
      await writeAudit(...args);
      await repository.setPlan(workspaceId, "free");
    });

    await expect(surveys.createReviewedBrief(input)).rejects.toMatchObject({
      code: "SURVEY_PAGES_NOT_ENABLED",
    });
    expect(await surveys.list(workspaceId)).toEqual([]);
    expect(await repository.listAuditEvents(workspaceId, null, 10)).toEqual([]);
    await repository.setPlan(workspaceId, "pro");
    expect(await surveys.createReviewedBrief(input)).toMatchObject({ status: "created" });
  });
  it("rejects reviewed creation when the editor becomes a viewer while the audit is staged", async () => {
    const { repository, creator, surveys } = await fixture();
    const { workspaceId } = creator;
    const now = new Date();
    const tokenHash = randomUUID();
    await repository.createWorkspaceInvitation({
      id: randomUUID(),
      workspaceId,
      email: `editor-${randomUUID()}@example.com`,
      role: "editor",
      tokenHash,
      invitedBy: creator.userId,
      expiresAt: new Date(now.getTime() + 60_000),
      acceptedAt: null,
      revokedAt: null,
      createdAt: now,
    });
    const editor = (await repository.acceptWorkspaceInvitation(tokenHash, now, "test"))!;
    const input = reviewedBriefInput(workspaceId, editor.userId);
    const writeAudit = repository.recordAudit.bind(repository);
    vi.spyOn(repository, "recordAudit").mockImplementationOnce(async (...args) => {
      await writeAudit(...args);
      await repository.updateWorkspaceMemberRole(workspaceId, editor.userId, "viewer");
    });

    await expect(surveys.createReviewedBrief(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await repository.getCreatorByUserId(editor.userId, workspaceId)).toMatchObject({
      role: "viewer",
    });
    expect(await surveys.list(workspaceId)).toEqual([]);
    expect(await repository.listAuditEvents(workspaceId, null, 10)).toEqual([]);
    await repository.updateWorkspaceMemberRole(workspaceId, editor.userId, "editor");
    expect(await surveys.createReviewedBrief(input)).toMatchObject({ status: "created" });
  });
  it.each(["feature policy", "workspace status", "organization status"])(
    "rejects reviewed creation when the %s changes while the audit is staged",
    async (changed) => {
      const { repository, creator, surveys } = await fixture();
      const { workspaceId, userId } = creator;
      const input = reviewedBriefInput(workspaceId, userId);
      const platform = createPlatformRepository(repository);
      const organization = (await platform.getOrganizationForWorkspace(workspaceId))!;
      const writeAudit = repository.recordAudit.bind(repository);
      vi.spyOn(repository, "recordAudit").mockImplementationOnce(async (...args) => {
        await writeAudit(...args);
        if (changed === "feature policy") {
          await platform.saveFeaturePolicy({
            expectedRevision: 0,
            features: { surveys: { enabled: false, plans: [] } },
          });
        } else if (changed === "workspace status") {
          await platform.updateWorkspaceStatus(workspaceId, "suspended");
        } else {
          await platform.updateOrganizationStatus(organization.id, "suspended");
        }
      });

      await expect(surveys.createReviewedBrief(input)).rejects.toBeInstanceOf(SurveyError);
      expect(await surveys.list(workspaceId)).toEqual([]);
      expect(await repository.listAuditEvents(workspaceId, null, 10)).toEqual([]);
    },
  );
  it("releases reviewed creation when a platform transaction is waiting on a Survey read", async () => {
    const { repository, creator, surveys } = await fixture();
    const { workspaceId, userId } = creator;
    const input = reviewedBriefInput(workspaceId, userId);
    const platform = createPlatformRepository(repository);
    const writeAudit = repository.recordAudit.bind(repository);
    let read: Promise<unknown> | undefined;
    vi.spyOn(repository, "recordAudit").mockImplementationOnce(async (...args) => {
      await writeAudit(...args);
      await new Promise<void>((started) => {
        read = platform.withTransaction(async () => {
          started();
          return surveys.get(workspaceId, input.id);
        });
      });
    });

    await expect(surveys.createReviewedBrief(input)).rejects.toBeInstanceOf(SurveyError);
    await expect(read).resolves.toBeNull();
    expect(await surveys.createReviewedBrief(input)).toMatchObject({ status: "created" });
  });
  it("persists room passwords and replays matching protected and legacy open creations", async () => {
    const { repository, creator } = await fixture();
    await expectSurveyPasswordConformance(repository, creator.workspaceId);
    const exported = JSON.stringify(await repository.exportAccount(creator.userId));
    expect(exported).not.toContain("stable-salted-verifier");
    expect(exported).not.toContain("joinPasswordHash");
  });
  it("orders private feedback newest-first with stable tied-time pagination and deleted anchors", async () => {
    const { repository, creator } = await fixture();
    await expectFeedbackPaginationConformance(repository, creator);
  });
  it("shares Library organization and private favorites without changing published evidence", async () => {
    const { repository, creator } = await fixture();
    await expectSurveyLibraryConformance(repository, creator);
  });
  it("persists private feedback with exact retries, contact permission, export, retention and deletion", async () => {
    const { repository, creator } = await fixture();
    await expectFeedbackConformance(repository, creator);
  });
  it("replays v1 creation receipts after a version-only writer upgrade without relaxing conflicts", async () => {
    const { repository, creator } = await fixture();
    await expectSurveyCreationUpgradeConformance(repository, creator.workspaceId);
  });
  it("conforms for revisions, frozen sharing, resume, finalization, privacy and retention", async () => {
    const { repository, creator } = await fixture();
    await expectSurveyConformance(repository, creator.workspaceId);
    await expectSurveyConformance(repository, creator.workspaceId, 2);
  });
  it("serializes concurrent publications and applies the shared Round/Survey quota", async () => {
    const { repository, creator, surveys } = await fixture();
    const draft = surveyFixture();
    const ids = Array.from({ length: 5 }, () => randomUUID());
    for (const id of ids) await surveys.create(creator.workspaceId, id, draft, randomUUID());
    const results = await Promise.allSettled(
      ids.map((id) => surveys.publish(creator.workspaceId, id, 0, randomUUID(), 4)),
    );
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(4);
    const quizId = randomUUID();
    const now = new Date();
    const content = { ...draft, questions: draft.items.map((item) => item.question) };
    await repository.createQuiz({
      id: quizId,
      workspaceId: creator.workspaceId,
      title: content.title,
      description: "",
      draft: content,
      status: "draft",
      currentVersionId: null,
      createdAt: now,
      updatedAt: now,
    });
    const version = {
      id: randomUUID(),
      workspaceId: creator.workspaceId,
      quizId,
      version: 1,
      content,
      contentHash: randomUUID(),
      publishedAt: now,
    };
    await expect(repository.publishQuiz(version, 4, 0)).rejects.toMatchObject({ limit: 4 });
    await repository.publishQuiz(version, 5, 0);
    const newId = randomUUID();
    await surveys.create(creator.workspaceId, newId, draft, randomUUID());
    await expect(
      surveys.publish(creator.workspaceId, newId, 0, randomUUID(), 5),
    ).rejects.toMatchObject({ limit: 5 });
    await repository.archiveQuiz(creator.workspaceId, quizId, true);
    await surveys.publish(creator.workspaceId, newId, 0, randomUUID(), 5);
    await expect(
      repository.archiveQuiz(creator.workspaceId, quizId, false, 5),
    ).rejects.toMatchObject({ limit: 5 });
  });
});
