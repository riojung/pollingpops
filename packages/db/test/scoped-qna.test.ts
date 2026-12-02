import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createScopedQnaRepository,
  createAudienceScopeRepository,
  createPresentationSessionRepository,
  MemoryRepository,
} from "../src/index.js";
import {
  expectScopedQnaConformance,
  expectScopedQnaTranscriptConformance,
} from "./support/scoped-qna-conformance.js";

async function createScopedQnaFixture() {
  const repository = new MemoryRepository();
  const qna = createScopedQnaRepository(repository);
  const token = randomUUID();
  await repository.createMagicToken({
    id: randomUUID(),
    email: "scoped@example.com",
    segment: "education",
    tokenHash: token,
    policyVersion: "test",
    expiresAt: new Date(Date.now() + 60_000),
    consumedAt: null,
  });
  const creator = (await repository.consumeMagicToken(token, new Date()))!;
  return {
    repository,
    qna,
    scopes: createAudienceScopeRepository(repository),
    sessions: createPresentationSessionRepository(repository),
    workspaceId: creator.workspaceId,
    presentationId: randomUUID(),
    presentationVersionId: randomUUID(),
    createdBy: creator.userId,
  };
}

describe("scoped Q&A", () => {
  it("shares durable rules for moderation, privacy, receipts, votes, lifecycle and deletion", async () => {
    const fixture = await createScopedQnaFixture();
    expect(createScopedQnaRepository(fixture.repository)).toBe(fixture.qna);
    await expectScopedQnaConformance(fixture);
  });

  it("shares transcript rules for public questions, privacy, pagination and retention", async () => {
    await expectScopedQnaTranscriptConformance({
      ...(await createScopedQnaFixture()),
      otherWorkspaceId: randomUUID(),
    });
  });
});
