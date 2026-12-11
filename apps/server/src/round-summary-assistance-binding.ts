import { createHash } from "node:crypto";
import type { Report } from "@openround/contracts";
import { z } from "zod";
import type { RoundSummaryEvidence } from "./round-summary-assistance-evidence.js";
import { safeHashEqual } from "./security.js";
import { projectedRoundRecovery } from "./session-summary-projection.js";

// Increment when disclosure or citation mapping changes for a Round summary draft.
export const ROUND_SUMMARY_DISCLOSURE_REVISION = 1;

export const RoundReportEvidenceBindingSchema = z.strictObject({
  sourceKind: z.literal("round_report"),
  sourceId: z.uuid(),
  sourceRevision: z.uuid(),
  disclosureRevision: z.number().int().positive(),
  evidenceRevision: z.string().regex(/^[0-9a-f]{64}$/),
});

type RoundSummaryEvidenceSource =
  | {
      kind: "round_report";
      workspaceId: string;
      actorId: string;
      sessionId: string;
      quizVersionId: string;
      reportId: string;
      reportRevision: string;
      expiresAt: string;
    }
  | { kind: "synthetic_fixture"; fixtureId: string; fixtureRevision: string };

type RoundSummaryEvidenceBinding = Readonly<{
  sourceKind: RoundSummaryEvidenceSource["kind"];
  sourceId: string;
  sourceRevision: string;
  disclosureRevision: number;
  evidenceRevision: string;
}>;

export type RoundSummaryBoundEvidence = Readonly<{
  binding: RoundSummaryEvidenceBinding;
  evidence: readonly Readonly<RoundSummaryEvidence>[];
}>;

/** Bind an exact, already eligible selection before taking any asynchronous generation step. */
export function bindRoundSummaryEvidence(
  source: RoundSummaryEvidenceSource,
  evidence: readonly RoundSummaryEvidence[],
): RoundSummaryBoundEvidence {
  const sourceId = source.kind === "round_report" ? source.reportId : source.fixtureId;
  const sourceRevision =
    source.kind === "round_report" ? source.reportRevision : source.fixtureRevision;
  const scope =
    source.kind === "round_report"
      ? [
          source.workspaceId,
          source.actorId,
          source.sessionId,
          source.quizVersionId,
          source.expiresAt,
        ]
      : [];
  const rows = evidence.map(({ id, kind, numerator, denominator, percent }) =>
    Object.freeze({ id, kind, numerator, denominator, percent }),
  );
  // Digest only the already selected count triples and source metadata. The stored report
  // revision identifies the frozen report without exposing a hash of withheld contents.
  const evidenceRevision = createHash("sha256")
    .update(
      JSON.stringify([
        source.kind,
        sourceId,
        sourceRevision,
        scope,
        ROUND_SUMMARY_DISCLOSURE_REVISION,
        rows,
      ]),
    )
    .digest("hex");

  return Object.freeze({
    binding: Object.freeze({
      sourceKind: source.kind,
      sourceId,
      sourceRevision,
      disclosureRevision: ROUND_SUMMARY_DISCLOSURE_REVISION,
      evidenceRevision,
    }),
    evidence: Object.freeze(rows),
  });
}

/** Compare expected revisions after applying current access and disclosure checks. */
export function roundReportBindingMatches(
  expected: z.infer<typeof RoundReportEvidenceBindingSchema>,
  current: RoundSummaryEvidenceBinding,
) {
  return (
    current.sourceKind === expected.sourceKind &&
    current.sourceId === expected.sourceId &&
    current.sourceRevision === expected.sourceRevision &&
    current.disclosureRevision === expected.disclosureRevision &&
    safeHashEqual(current.evidenceRevision, expected.evidenceRevision)
  );
}

/** Map a verified evidence row to the exact location in its frozen private report. */
export function roundSummaryCitationPointer(
  report: Report,
  evidence: RoundSummaryEvidence,
): string | null {
  switch (evidence.kind) {
    case "initial_accuracy":
      return "initialAccuracy" in report ? "/initialAccuracy" : null;
    case "question_accuracy": {
      const index = Number(evidence.id.slice("question-".length)) - 1;
      return report.questions[index] ? `/questions/${index}` : null;
    }
    case "linked_recovery":
    case "revote_recovery": {
      if (!("recovery" in report)) return null;
      const index = Number(evidence.id.slice("recovery-".length)) - 1;
      const row = projectedRoundRecovery(report)[index];
      const reportIndex = row ? report.recovery.indexOf(row) : -1;
      return reportIndex >= 0 ? `/recovery/${reportIndex}` : null;
    }
  }
}
