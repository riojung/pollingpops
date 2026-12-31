import { RoundDebriefNotesSchema } from "@openround/contracts";
import { ApiClientError, apiFetch } from "./api";
import {
  fetchRoundEvidence,
  isEligibleRow,
  matchesBinding,
  matchesExactRoundEvidence,
  matchesReportPointer,
  matchesRoundEvidence,
  roundReviewPath,
  type RoundReviewBinding,
  type RoundReviewEvidence,
  type RoundReviewSource,
} from "./round-private-review";

export interface RoundDebriefFields {
  observation: string;
  nextAction: string;
}

export interface RoundDebriefFinding {
  evidence: RoundReviewEvidence;
  reportPointer: string;
  sourceLabel: string;
}

export interface RoundDebriefCandidate extends RoundDebriefFinding {
  sourceRevision: string;
}

export interface RoundDebriefPreview extends RoundDebriefFinding {
  binding: RoundReviewBinding;
  expiresAt: string;
}

export interface PrivateRoundDebrief extends RoundDebriefFinding, RoundDebriefFields {
  binding: RoundReviewBinding;
  revision: number;
  updatedAt: string;
}

export function validRoundDebriefFields({ observation, nextAction }: RoundDebriefFields) {
  return RoundDebriefNotesSchema.safeParse({ observation, nextAction }).success;
}

export async function fetchRoundDebriefAvailability(
  source: RoundReviewSource,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const result = await apiFetch<{ enabled?: unknown; reportId?: unknown } | null>(
    `${roundReviewPath(source)}/debrief-availability`,
    { cache: "no-store", signal },
  );
  signal.throwIfAborted();
  if (typeof result?.enabled !== "boolean") {
    throw new Error("Private debrief availability could not be verified");
  }
  return result.enabled && result.reportId === source.reportId;
}

export async function previewRoundDebriefFinding(
  source: RoundReviewSource,
  { evidence: expected, reportPointer, sourceLabel, sourceRevision }: RoundDebriefCandidate,
  signal: AbortSignal,
): Promise<RoundDebriefPreview> {
  const selection = await fetchRoundEvidence(source, [expected.id], signal);
  const evidence = selection.selectedEvidence[0];
  const { binding, expiresAt } = selection;
  if (
    !binding ||
    !evidence ||
    !matchesExactRoundEvidence(selection, [expected.id]) ||
    binding.sourceRevision !== sourceRevision ||
    !matchesRoundEvidence(expected, evidence)
  ) {
    throw new ApiClientError("Finding unavailable", "EVIDENCE_REVIEW_CHANGED", 409);
  }
  return { evidence, reportPointer, sourceLabel, binding, expiresAt };
}

function validDebriefFinding({ evidence, reportPointer, sourceLabel }: RoundDebriefFinding) {
  return (
    evidence.kind !== "initial_accuracy" &&
    isEligibleRow(evidence) &&
    typeof reportPointer === "string" &&
    matchesReportPointer(evidence, reportPointer) &&
    typeof sourceLabel === "string" &&
    sourceLabel.trim().length > 0
  );
}

function verifyCurrentDebrief(source: RoundReviewSource, current: PrivateRoundDebrief) {
  const { binding, revision, updatedAt } = current;
  if (
    binding.sourceKind !== "round_report" ||
    binding.sourceId !== source.reportId ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    !Number.isFinite(Date.parse(updatedAt)) ||
    !validRoundDebriefFields(current) ||
    !validDebriefFinding(current)
  ) {
    throw new Error("Private debrief does not match the current report");
  }
  return current;
}

export async function fetchPrivateRoundDebrief(source: RoundReviewSource, signal: AbortSignal) {
  signal.throwIfAborted();
  const { current, findings, reportId, sourceRevision } = await apiFetch<{
    current: PrivateRoundDebrief | null;
    findings: RoundDebriefFinding[];
    reportId?: string;
    sourceRevision?: string;
  }>(`${roundReviewPath(source)}/debrief`, { cache: "no-store", signal });
  signal.throwIfAborted();
  if (current !== null) return { current: verifyCurrentDebrief(source, current), findings: [] };
  if (reportId !== source.reportId) {
    throw new Error("Private debrief findings do not match the current report");
  }
  if (findings.length === 0) return { current: null, findings: [] };
  if (
    typeof sourceRevision !== "string" ||
    !sourceRevision.trim() ||
    !findings.every(validDebriefFinding) ||
    new Set(findings.map(({ evidence }) => evidence.id)).size !== findings.length
  ) {
    throw new Error("Private debrief findings do not match the current report");
  }
  return { current: null, findings: findings.map((finding) => ({ ...finding, sourceRevision })) };
}

export async function savePrivateRoundDebrief(
  source: RoundReviewSource,
  finding: RoundDebriefPreview | PrivateRoundDebrief,
  fields: RoundDebriefFields,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if ("expiresAt" in finding && Date.parse(finding.expiresAt) <= Date.now()) {
    throw new ApiClientError("Finding expired", "EVIDENCE_REVIEW_CHANGED", 409);
  }
  const { evidence, binding } = finding;
  const expectedRevision = "revision" in finding ? finding.revision : 0;
  const { observation, nextAction } = RoundDebriefNotesSchema.parse(fields);
  const { current } = await apiFetch<{ current: PrivateRoundDebrief }>(
    `${roundReviewPath(source)}/debrief`,
    {
      method: "PUT",
      cache: "no-store",
      signal,
      body: JSON.stringify({
        expectedRevision,
        evidenceId: evidence.id,
        expectedBinding: binding,
        observation,
        nextAction,
      }),
    },
  );
  signal.throwIfAborted();
  const saved = verifyCurrentDebrief(source, current);
  if (
    saved.revision !== expectedRevision + 1 ||
    saved.observation !== observation ||
    saved.nextAction !== nextAction ||
    !matchesBinding(binding, saved.binding) ||
    !matchesRoundEvidence(evidence, saved.evidence) ||
    saved.reportPointer !== finding.reportPointer ||
    saved.sourceLabel !== finding.sourceLabel
  ) {
    throw new Error("The debrief save could not be verified");
  }
  return saved;
}
