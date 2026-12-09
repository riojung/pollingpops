import { createHash, randomUUID } from "node:crypto";
import { expect } from "vitest";
import { SurveyContentSchema } from "@openround/contracts/surveys";
import {
  createPlatformRepository,
  createSurveyRepository,
  type CreatorContext,
  type Repository,
} from "../../src/index.js";
import { surveyFixture } from "./survey-conformance.js";

export async function expectReviewedBriefSurveyCreation(
  repository: Repository,
  actor: CreatorContext,
) {
  const surveys = createSurveyRepository(repository);
  const draft = SurveyContentSchema.parse({ ...surveyFixture(), schemaVersion: 2 });
  const input = {
    id: randomUUID(),
    workspaceId: actor.workspaceId,
    actorId: actor.userId,
    creationRequestId: randomUUID(),
    requestId: randomUUID(),
    reviewedIntentDigest: createHash("sha256").update(JSON.stringify(draft)).digest("hex"),
    featurePolicyRevision:
      (await createPlatformRepository(repository).getFeaturePolicy())?.revision ?? 0,
    language: "en-CA" as const,
    draft,
  };
  const results = await Promise.all(
    Array.from({ length: 3 }, () => surveys.createReviewedBrief(input)),
  );
  expect(results.map((result) => result.status).sort()).toEqual([
    "created",
    "replayed",
    "replayed",
  ]);
  expect(results.map((result) => result.survey.id)).toEqual([input.id, input.id, input.id]);
  expect(await surveys.list(actor.workspaceId)).toMatchObject([
    {
      id: input.id,
      status: "draft",
      versionId: null,
      publishedRevision: null,
      revision: 0,
      provenance: { source: "reviewed_brief", version: 1, language: "en-CA" },
      draft,
    },
  ]);
  expect(await surveys.listRooms(actor.workspaceId)).toEqual([]);
  const audits = await repository.listAuditEvents(actor.workspaceId, null, 20);
  expect(audits.filter(({ action }) => action === "survey.created")).toMatchObject([
    {
      targetType: "survey",
      targetId: input.id,
      actorId: actor.userId,
      metadata: { source: "reviewed_brief", contentLocale: "en-CA", contentVersion: 1 },
    },
  ]);

  const updated = await surveys.save(
    actor.workspaceId,
    input.id,
    { ...draft, title: "Reviewed in the Survey editor" },
    0,
    randomUUID(),
  );
  const retry = await surveys.createReviewedBrief(input);
  expect(retry).toEqual({ status: "replayed", survey: updated });
  await expect(
    surveys.createReviewedBrief({ ...input, actorId: randomUUID() }),
  ).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  for (const changed of [
    { ...input, language: "fr-FR" as const },
    { ...input, reviewedIntentDigest: "a".repeat(64) },
  ]) {
    await expect(surveys.createReviewedBrief(changed)).rejects.toMatchObject({
      code: "IDEMPOTENCY_CONFLICT",
    });
  }
  const published = await surveys.publish(actor.workspaceId, input.id, 1, randomUUID(), null);
  expect(published).toMatchObject({ status: "published", versionId: expect.any(String) });
  const room = await surveys.createRoom(actor.workspaceId, input.id, 1, randomUUID(), {
    code: "6119390",
    closesAt: new Date(Date.now() + 86_400_000).toISOString(),
    expiresAt: new Date(Date.now() + 172_800_000).toISOString(),
    windowDays: 1,
    participantLimit: 20,
  });
  expect(room.content).toEqual(updated.draft);
  expect(room.content).not.toHaveProperty("provenance");
}
