import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "./api";
import {
  evidenceReplacements,
  fetchPrivateRoundReview,
  generateFirstRoundDraft,
  resolveRoundReviewCitation,
  saveFirstRoundDraft,
  savePrivateRoundReview,
  updateReviewRow,
  type PrivateRoundReview,
} from "./round-private-review";

vi.mock("./api", () => ({ apiFetch: vi.fn() }));

const reportId = "00000000-0000-4000-8000-000000000001";
const sessionId = "00000000-0000-4000-8000-000000000002";
const approvalId = "00000000-0000-4000-8000-000000000003";
const binding = {
  sourceKind: "round_report" as const,
  sourceId: reportId,
  sourceRevision: "00000000-0000-4000-8000-000000000004",
  disclosureRevision: 1,
  evidenceRevision: "a".repeat(64),
};
const evidence = [
  {
    id: "question-1",
    kind: "question_accuracy" as const,
    numerator: 5,
    denominator: 7,
    percent: 71.4,
  },
  {
    id: "question-2",
    kind: "question_accuracy" as const,
    numerator: 7,
    denominator: 7,
    percent: 100,
  },
  {
    id: "question-3",
    kind: "question_accuracy" as const,
    numerator: 3,
    denominator: 7,
    percent: 42.9,
  },
];
const selectedEvidence = evidence.slice(0, 2);
const approval = {
  id: approvalId,
  evidenceIds: selectedEvidence.map(({ id }) => id),
  binding,
  createdAt: "2026-12-01T12:00:00.000Z",
  expiresAt: "2099-12-01T12:00:00.000Z",
};
const item = {
  evidenceId: "question-1",
  evidencePointer: "/evidence/0",
  evidenceRevision: binding.evidenceRevision,
  text: "5 of 7 responses to question 1 were correct (71.4%).",
};
const current: PrivateRoundReview = {
  approval,
  draft: {
    purpose: "private_review",
    binding,
    evidence: selectedEvidence,
    observations: [item],
    nextSteps: [],
    savedAt: approval.createdAt,
  },
  review: {
    state: "editing",
    revision: 0,
    updatedAt: null,
    observations: [{ ...item, hidden: false }],
    nextSteps: [],
  },
};
const selection = {
  reportId,
  binding,
  selectedEvidence,
  ineligibleEvidenceIds: [],
  expiresAt: approval.expiresAt,
  eligibleEvidence: evidence,
  initialAccuracyRequires: null,
};
const rows = {
  observations: [
    { evidenceId: "question-1", hidden: false },
    { evidenceId: "question-3", hidden: false },
  ],
  nextSteps: [{ evidenceId: "question-1", hidden: false }],
};
const source = { reportId, sessionId };
const basePath = `/v1/session-summaries/round/${sessionId}`;

beforeEach(() => vi.mocked(apiFetch).mockReset());

describe("private Round review rows", () => {
  it("offers unique approved replacements and only evidence of misses for next steps", () => {
    expect(evidenceReplacements(evidence, rows, "observations", 0).map(({ id }) => id)).toEqual([
      "question-1",
      "question-2",
    ]);
    expect(evidenceReplacements(evidence, rows, "nextSteps", 0).map(({ id }) => id)).toEqual([
      "question-1",
      "question-3",
    ]);
  });

  it("hides dependent next steps when a visible observation is hidden or corrected", () => {
    for (const replacement of [
      { evidenceId: "question-1", hidden: true },
      { evidenceId: "question-2", hidden: false },
    ]) {
      const updated = updateReviewRow(evidence, rows, "observations", 0, replacement);
      expect(updated.observations[0]).toEqual(replacement);
      expect(updated.nextSteps).toEqual([{ evidenceId: "question-1", hidden: true }]);
      expect(updateReviewRow(evidence, updated, "nextSteps", 0, rows.nextSteps[0]!)).toBe(updated);
      expect(
        updateReviewRow(evidence, updated, "nextSteps", 0, {
          evidenceId: "question-3",
          hidden: false,
        }).nextSteps[0],
      ).toEqual({ evidenceId: "question-3", hidden: false });
    }
  });

  it("rejects duplicate evidence, unknown evidence, and a next step without missed responses", () => {
    expect(updateReviewRow(evidence, rows, "observations", 0, rows.observations[1]!)).toBe(rows);
    expect(
      updateReviewRow(evidence, rows, "observations", 0, {
        evidenceId: "question-4",
        hidden: false,
      }),
    ).toBe(rows);
    expect(
      updateReviewRow(evidence, rows, "nextSteps", 0, {
        evidenceId: "question-2",
        hidden: true,
      }),
    ).toBe(rows);
  });
});

describe("private Round review request scope", () => {
  it("waits for the explicit exact selection before recording the approval and first draft", async () => {
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({ approval, draft: null })
      .mockResolvedValueOnce({ approval, draft: current.draft })
      .mockResolvedValueOnce({ current });
    const signal = new AbortController().signal;

    await expect(saveFirstRoundDraft(source, selection, signal)).resolves.toEqual(current);

    expect(apiFetch).toHaveBeenNthCalledWith(1, `${basePath}/evidence-approvals`, {
      method: "POST",
      cache: "no-store",
      signal,
      body: JSON.stringify({ evidenceIds: ["question-1", "question-2"], expectedBinding: binding }),
    });
    expect(apiFetch).toHaveBeenNthCalledWith(
      2,
      `${basePath}/evidence-approvals/${approvalId}/draft`,
      {
        method: "PUT",
        cache: "no-store",
        signal,
        body: JSON.stringify({ observations: ["question-1", "question-2"], nextSteps: [] }),
      },
    );
    expect(apiFetch).toHaveBeenNthCalledWith(
      3,
      `${basePath}/evidence-approvals/${approvalId}/review`,
      {
        cache: "no-store",
        signal,
      },
    );
  });

  it("generates on the exact approval without sending evidence or text to the generation route", async () => {
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({ approval, draft: null })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ current });
    const signal = new AbortController().signal;

    await expect(
      generateFirstRoundDraft(source, { ...selection, canGenerateDraft: true }, signal),
    ).resolves.toEqual(current);

    expect(apiFetch).toHaveBeenCalledTimes(3);
    expect(apiFetch).toHaveBeenNthCalledWith(1, `${basePath}/evidence-approvals`, {
      method: "POST",
      cache: "no-store",
      signal,
      body: JSON.stringify({ evidenceIds: ["question-1", "question-2"], expectedBinding: binding }),
    });
    expect(apiFetch).toHaveBeenNthCalledWith(
      2,
      `${basePath}/evidence-approvals/${approvalId}/generate-draft`,
      { method: "POST", cache: "no-store", signal },
    );
    expect(apiFetch).toHaveBeenNthCalledWith(
      3,
      `${basePath}/evidence-approvals/${approvalId}/review`,
      { cache: "no-store", signal },
    );
  });

  it.each([undefined, false])("requires explicit generation eligibility (%s)", async (allowed) => {
    await expect(
      generateFirstRoundDraft(
        source,
        { ...selection, canGenerateDraft: allowed },
        new AbortController().signal,
      ),
    ).rejects.toThrow();
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it.each([
    { ...approval, evidenceIds: ["question-1", "question-3"] },
    { ...approval, binding: { ...binding, disclosureRevision: 2 } },
  ])(
    "stops before generation when the approval does not match the reviewed selection",
    async (receipt) => {
      vi.mocked(apiFetch).mockResolvedValueOnce({ approval: receipt, draft: null });
      await expect(
        generateFirstRoundDraft(
          source,
          { ...selection, canGenerateDraft: true },
          new AbortController().signal,
        ),
      ).rejects.toThrow();
      expect(apiFetch).toHaveBeenCalledTimes(1);
    },
  );

  it("opens an existing draft on the same approval without generating it again", async () => {
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({ approval, draft: current.draft })
      .mockResolvedValueOnce({ current });
    const signal = new AbortController().signal;

    await expect(
      generateFirstRoundDraft(source, { ...selection, canGenerateDraft: true }, signal),
    ).resolves.toEqual(current);
    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(apiFetch).toHaveBeenNthCalledWith(
      2,
      `${basePath}/evidence-approvals/${approvalId}/review`,
      { cache: "no-store", signal },
    );
  });

  it("leaves a failed generation for an explicit retry or manual save", async () => {
    const failure = new Error("Generation unavailable");
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({ approval, draft: null })
      .mockRejectedValueOnce(failure);
    const signal = new AbortController().signal;
    const eligibleSelection = { ...selection, canGenerateDraft: true };

    await expect(generateFirstRoundDraft(source, eligibleSelection, signal)).rejects.toBe(failure);
    expect(apiFetch).toHaveBeenCalledTimes(2);

    vi.mocked(apiFetch)
      .mockResolvedValueOnce({ approval, draft: null })
      .mockResolvedValueOnce({ approval, draft: current.draft })
      .mockResolvedValueOnce({ current });
    await expect(saveFirstRoundDraft(source, eligibleSelection, signal)).resolves.toEqual(current);
    expect(apiFetch).toHaveBeenNthCalledWith(
      4,
      `${basePath}/evidence-approvals/${approvalId}/draft`,
      {
        method: "PUT",
        cache: "no-store",
        signal,
        body: JSON.stringify({ observations: ["question-1", "question-2"], nextSteps: [] }),
      },
    );
  });

  it("rejects a different approval when resuming a previously saved draft", async () => {
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({ approval, draft: current.draft })
      .mockResolvedValueOnce({
        current: { ...current, approval: { ...approval, id: sessionId } },
      });
    const signal = new AbortController().signal;

    await expect(saveFirstRoundDraft(source, selection, signal)).rejects.toThrow();
    expect(apiFetch).toHaveBeenNthCalledWith(
      2,
      `${basePath}/evidence-approvals/${approvalId}/review`,
      {
        cache: "no-store",
        signal,
      },
    );
  });

  it("discards a late receipt and never starts the next write after the scope closes", async () => {
    const controller = new AbortController();
    vi.mocked(apiFetch).mockImplementationOnce(async () => {
      await Promise.resolve();
      return { approval, draft: null };
    });

    const pending = saveFirstRoundDraft(source, selection, controller.signal);
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it("accepts the current cited rows and rejects an equivalent cross-report result", async () => {
    const otherBinding = { ...binding, sourceId: sessionId };
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({ current })
      .mockResolvedValueOnce({
        current: {
          ...current,
          approval: { ...approval, binding: otherBinding },
          draft: { ...current.draft, binding: otherBinding },
        },
      });

    await expect(fetchPrivateRoundReview(source, new AbortController().signal)).resolves.toEqual(
      current,
    );
    await expect(fetchPrivateRoundReview(source, new AbortController().signal)).rejects.toThrow();
  });

  it("resolves a replacement with the full original approval and preserves the exact report pointer", async () => {
    const recovered = {
      id: "recovery-2",
      kind: "revote_recovery" as const,
      numerator: 3,
      denominator: 6,
      percent: 50,
    };
    const approvedIds = [...approval.evidenceIds, recovered.id];
    const original = {
      ...current,
      approval: { ...approval, evidenceIds: approvedIds },
      draft: { ...current.draft, evidence: [...selectedEvidence, recovered] },
    };
    const citation = { evidence: recovered, reportPointer: "/recovery/2" };
    vi.mocked(apiFetch).mockResolvedValue({ binding, citation });
    const signal = new AbortController().signal;

    await expect(
      resolveRoundReviewCitation(source, original, recovered.id, signal),
    ).resolves.toEqual(citation);
    expect(apiFetch).toHaveBeenCalledExactlyOnceWith(`${basePath}/evidence-review`, {
      method: "POST",
      cache: "no-store",
      signal,
      body: JSON.stringify({
        evidenceIds: approvedIds,
        expectedBinding: binding,
        citationId: "recovery-2",
      }),
    });
  });

  it("rejects unapproved rows, stale bindings, and mismatched report pointers", async () => {
    const signal = new AbortController().signal;
    await expect(
      resolveRoundReviewCitation(source, current, "question-3", signal),
    ).rejects.toThrow();
    expect(apiFetch).not.toHaveBeenCalled();

    const citation = { evidence: selectedEvidence[0]!, reportPointer: "/questions/0" };
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({ binding: { ...binding, sourceRevision: sessionId }, citation })
      .mockResolvedValueOnce({ binding, citation: { ...citation, reportPointer: "/questions/1" } });
    await expect(
      resolveRoundReviewCitation(source, current, "question-1", signal),
    ).rejects.toThrow();
    await expect(
      resolveRoundReviewCitation(source, current, "question-1", signal),
    ).rejects.toThrow();
  });

  it("submits only constrained changes with the current revision and verifies approval", async () => {
    const approved: PrivateRoundReview = {
      ...current,
      review: { ...current.review, state: "approved", revision: 1, updatedAt: approval.createdAt },
    };
    vi.mocked(apiFetch).mockResolvedValue({ current: approved });
    const signal = new AbortController().signal;

    await expect(
      savePrivateRoundReview(source, current, "approved", current.review, signal),
    ).resolves.toEqual(approved);
    expect(apiFetch).toHaveBeenCalledWith(`${basePath}/evidence-approvals/${approvalId}/review`, {
      method: "PUT",
      cache: "no-store",
      signal,
      body: JSON.stringify({
        expectedRevision: 0,
        state: "approved",
        observations: [{ evidenceId: "question-1", hidden: false }],
        nextSteps: [],
      }),
    });
  });
});
