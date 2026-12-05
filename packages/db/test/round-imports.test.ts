import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { MemoryRepository } from "../src/index.js";
import {
  expectActiveRoundImport,
  expectRoundImportAuthority,
  expectRoundImportDeletion,
  expectRoundImportRecovery,
  roundImportAudit,
  roundImportFixture,
} from "./support/round-import-conformance.js";

describe("Round import receipts in memory", () => {
  it("serializes confirmation and recovers current content", async () =>
    expectRoundImportRecovery(new MemoryRepository()));
  it("requires an active organization and workspace for qualified creation and receipt reads", async () =>
    expectActiveRoundImport(new MemoryRepository()));
  it("isolates actors and workspaces and checks current authority", async () =>
    expectRoundImportAuthority(new MemoryRepository()));
  it("retains consumed identities after archive and deletion", async () =>
    expectRoundImportDeletion(new MemoryRepository()));
  it("keeps the draft, receipt and audit private until the audit succeeds", async () => {
    const repository = new MemoryRepository();
    const f = await roundImportFixture(repository);
    const record = f.record();
    const { workspaceId } = record;
    const options = { requireActiveOrganization: true };
    const writeAudit = repository.recordAudit.bind(repository);
    const write = vi.spyOn(repository, "recordAudit").mockImplementationOnce(async (...args) => {
      await writeAudit(...args);
      expect(await repository.listAuditEvents(workspaceId, null, 20)).toEqual([]);
      expect(await repository.listQuizzes(workspaceId)).toEqual([]);
      expect(await repository.getImportedQuiz(f.identity(), options)).toBeNull();
      throw new Error("import audit probe failure");
    });
    await expect(
      repository.createImportedQuiz(record, f.identity(), {
        ...options,
        audit: roundImportAudit(record, "failed-import"),
      }),
    ).rejects.toThrow("import audit probe failure");
    expect(await repository.listAuditEvents(workspaceId, null, 20)).toEqual([]);
    expect(await repository.listQuizzes(workspaceId)).toEqual([]);
    expect(await repository.listQuizDraftHistory(workspaceId, record.id, 20)).toEqual([]);
    expect(await repository.getImportedQuiz(f.identity(), options)).toBeNull();

    const audit = roundImportAudit(record, "retried-import");
    expect(
      await repository.createImportedQuiz(record, f.identity(), { ...options, audit }),
    ).toMatchObject({
      status: "created",
      quiz: { id: record.id },
    });
    expect(
      await repository.createImportedQuiz(record, f.identity(), { ...options, audit }),
    ).toMatchObject({
      status: "duplicate",
      quiz: { id: record.id },
    });
    expect(await repository.listAuditEvents(workspaceId, null, 20)).toEqual([
      expect.objectContaining(audit),
    ]);
    expect(write).toHaveBeenCalledTimes(2);
  });
  it("rolls back draft/history and retains no receipt when initial references fail", async () => {
    const repository = new MemoryRepository(),
      f = await roundImportFixture(repository);
    const record = f.record();
    record.draft.questions = [
      {
        id: randomUUID(),
        type: "single_select",
        prompt: "Review the procedure",
        choices: [
          { id: randomUUID(), label: "Complete check", isCorrect: true },
          { id: randomUUID(), label: "Skip check", isCorrect: false },
        ],
        timeLimitSeconds: 20,
        basePoints: 1000,
        explanation: "",
        mediaId: randomUUID(),
        mediaAlt: "Unavailable private reference",
      },
    ];
    await expect(repository.createImportedQuiz(record, f.identity())).rejects.toThrow(
      "unavailable in this workspace",
    );
    expect(await repository.listQuizzes(f.actor.workspaceId)).toEqual([]);
    expect(repository.quizDraftHistory.size).toBe(0);
    expect(await repository.getImportedQuiz(f.identity())).toBeNull();
    expect((await repository.createImportedQuiz(f.record(), f.identity())).status).toBe("created");
  });
});
