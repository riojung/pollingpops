import { apiFetch } from "./api";
import { sessionSummaryPath } from "./session-summary-client";

export const ROUND_REVIEW_EVIDENCE_LIMIT = 12;
export const ROUND_DRAFT_OBSERVATION_LIMIT = 3;

export interface RoundReviewSource {
  reportId: string;
  sessionId: string;
}

export interface RoundReviewEvidence {
  id: string;
  kind: "initial_accuracy" | "question_accuracy" | "linked_recovery" | "revote_recovery";
  numerator: number;
  denominator: number;
  percent: number;
}

export interface RoundReviewCitation {
  evidence: RoundReviewEvidence;
  reportPointer: string;
}

export interface RoundReviewBinding {
  sourceKind: "round_report";
  sourceId: string;
  sourceRevision: string;
  disclosureRevision: number;
  evidenceRevision: string;
}

export interface RoundEvidenceSelection {
  reportId: string;
  expiresAt: string;
  eligibleEvidence: RoundReviewEvidence[];
  initialAccuracyRequires: string[] | null;
  selectedEvidence: RoundReviewEvidence[];
  ineligibleEvidenceIds: string[];
  binding: RoundReviewBinding | null;
  canGenerateDraft?: boolean;
}

interface RoundEvidenceApproval {
  id: string;
  evidenceIds: string[];
  binding: RoundReviewBinding;
  createdAt: string;
  expiresAt: string;
}

export interface RoundReviewRow {
  evidenceId: string;
  hidden: boolean;
}

interface CitedRoundItem {
  evidenceId: string;
  evidencePointer: string;
  evidenceRevision: string;
  text: string;
}

export interface RoundReviewRows {
  observations: RoundReviewRow[];
  nextSteps: RoundReviewRow[];
}

export type RoundReviewSection = keyof RoundReviewRows;
export type RoundReviewState = "editing" | "approved";

interface RoundSummaryDraft {
  purpose: "private_review";
  binding: RoundReviewBinding;
  evidence: RoundReviewEvidence[];
  observations: CitedRoundItem[];
  nextSteps: Array<CitedRoundItem & { action: "review_and_recheck" }>;
  savedAt: string;
}

export interface PrivateRoundReview {
  approval: RoundEvidenceApproval;
  draft: RoundSummaryDraft;
  review: {
    revision: number;
    state: RoundReviewState;
    updatedAt: string | null;
    observations: Array<CitedRoundItem & RoundReviewRow>;
    nextSteps: Array<CitedRoundItem & RoundReviewRow & { action: "review_and_recheck" }>;
  };
}

export function roundReviewPath(source: RoundReviewSource) {
  return sessionSummaryPath({ kind: "round", id: source.sessionId });
}

function approvalPath(source: RoundReviewSource, approvalId: string) {
  return `${roundReviewPath(source)}/evidence-approvals/${encodeURIComponent(approvalId)}`;
}

export function matchesBinding(expected: RoundReviewBinding, binding: RoundReviewBinding) {
  return (
    binding.sourceKind === "round_report" &&
    binding.sourceId === expected.sourceId &&
    binding.sourceRevision === expected.sourceRevision &&
    binding.disclosureRevision === expected.disclosureRevision &&
    binding.evidenceRevision === expected.evidenceRevision
  );
}

function sameEvidenceIds(left: readonly string[], right: readonly string[]) {
  const ids = new Set(right);
  return (
    left.length === right.length &&
    left.length === ids.size &&
    new Set(left).size === ids.size &&
    left.every((id) => ids.has(id))
  );
}

export function isEligibleRow(row: RoundReviewEvidence) {
  const { id, kind, numerator, denominator, percent } = row;
  return (
    ((kind === "initial_accuracy" && id === "initial-accuracy") ||
      (kind === "question_accuracy" && /^question-[1-9]\d{0,2}$/.test(id)) ||
      ((kind === "linked_recovery" || kind === "revote_recovery") &&
        /^recovery-[1-9]\d{0,2}$/.test(id))) &&
    Number.isSafeInteger(numerator) &&
    Number.isSafeInteger(denominator) &&
    numerator >= 0 &&
    numerator <= denominator &&
    denominator >= 5 &&
    percent === Math.round((numerator / denominator) * 1000) / 10
  );
}

export function matchesRoundEvidence(expected: RoundReviewEvidence, evidence: RoundReviewEvidence) {
  return (
    evidence.id === expected.id &&
    evidence.kind === expected.kind &&
    evidence.numerator === expected.numerator &&
    evidence.denominator === expected.denominator &&
    evidence.percent === expected.percent
  );
}

function isLive(expiresAt: string) {
  return Date.parse(expiresAt) > Date.now();
}

export function matchesExactRoundEvidence(
  selection: RoundEvidenceSelection,
  requestedIds: string[],
) {
  return (
    selection.binding?.sourceId === selection.reportId &&
    selection.binding.sourceKind === "round_report" &&
    selection.ineligibleEvidenceIds.length === 0 &&
    selection.selectedEvidence.length > 0 &&
    selection.selectedEvidence.length <= ROUND_REVIEW_EVIDENCE_LIMIT &&
    sameEvidenceIds(
      selection.selectedEvidence.map(({ id }) => id),
      requestedIds,
    )
  );
}

export async function fetchRoundEvidence(
  source: RoundReviewSource,
  evidenceIds: string[],
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const selection = await apiFetch<RoundEvidenceSelection>(
    `${roundReviewPath(source)}/evidence-review`,
    {
      method: "POST",
      cache: "no-store",
      signal,
      body: JSON.stringify({ evidenceIds }),
    },
  );
  signal.throwIfAborted();
  if (
    selection.reportId !== source.reportId ||
    !isLive(selection.expiresAt) ||
    !selection.eligibleEvidence.every(isEligibleRow) ||
    !selection.selectedEvidence.every(isEligibleRow)
  )
    throw new Error("Round evidence does not match the current report");
  return selection;
}

function currentRoundReview(source: RoundReviewSource, current: PrivateRoundReview | null) {
  if (current === null) return null;
  const { approval, draft, review } = current;
  const visible = new Set(
    review.observations.filter(({ hidden }) => !hidden).map(({ evidenceId }) => evidenceId),
  );
  function validCitation(item: CitedRoundItem & RoundReviewRow) {
    const index = draft.evidence.findIndex(({ id }) => id === item.evidenceId);
    return (
      index >= 0 &&
      item.evidencePointer === `/evidence/${index}` &&
      item.evidenceRevision === approval.binding.evidenceRevision &&
      typeof item.hidden === "boolean"
    );
  }
  if (
    approval.binding.sourceId !== source.reportId ||
    !isLive(approval.expiresAt) ||
    draft.purpose !== "private_review" ||
    !matchesBinding(approval.binding, draft.binding) ||
    !sameEvidenceIds(
      draft.evidence.map(({ id }) => id),
      approval.evidenceIds,
    ) ||
    !draft.evidence.every(isEligibleRow) ||
    !Number.isSafeInteger(review.revision) ||
    review.revision < 0 ||
    (review.state !== "editing" && review.state !== "approved") ||
    review.observations.length !== draft.observations.length ||
    review.nextSteps.length !== draft.nextSteps.length ||
    new Set(review.observations.map(({ evidenceId }) => evidenceId)).size !==
      review.observations.length ||
    new Set(review.nextSteps.map(({ evidenceId }) => evidenceId)).size !==
      review.nextSteps.length ||
    (review.state === "approved" && visible.size === 0) ||
    !review.observations.every(validCitation) ||
    !review.nextSteps.every(
      (item) =>
        item.action === "review_and_recheck" &&
        (item.hidden || visible.has(item.evidenceId)) &&
        validCitation(item) &&
        draft.evidence.some((row) => row.id === item.evidenceId && row.numerator < row.denominator),
    )
  )
    throw new Error("Private summary does not match the current report");
  return current;
}

export async function fetchPrivateRoundReview(
  source: RoundReviewSource,
  signal: AbortSignal,
  approvalId?: string,
) {
  signal.throwIfAborted();
  const path = approvalId
    ? `${approvalPath(source, approvalId)}/review`
    : `${roundReviewPath(source)}/private-review`;
  const { current } = await apiFetch<{ current: PrivateRoundReview | null }>(path, {
    cache: "no-store",
    signal,
  });
  signal.throwIfAborted();
  return currentRoundReview(source, current);
}

export function saveFirstRoundDraft(
  source: RoundReviewSource,
  selection: RoundEvidenceSelection,
  signal: AbortSignal,
) {
  return createFirstRoundDraft(source, selection, signal, "manual");
}

export async function generateFirstRoundDraft(
  source: RoundReviewSource,
  selection: RoundEvidenceSelection,
  signal: AbortSignal,
) {
  if (selection.canGenerateDraft !== true) {
    throw new Error("Draft generation is unavailable for this evidence");
  }
  return createFirstRoundDraft(source, selection, signal, "generate");
}

async function createFirstRoundDraft(
  source: RoundReviewSource,
  selection: RoundEvidenceSelection,
  signal: AbortSignal,
  method: "manual" | "generate",
) {
  const { binding, selectedEvidence } = selection;
  const evidenceIds = selectedEvidence.map(({ id }) => id);
  if (
    !binding ||
    selection.reportId !== source.reportId ||
    !isLive(selection.expiresAt) ||
    !matchesExactRoundEvidence(selection, evidenceIds)
  )
    throw new Error("Review the exact evidence before saving");
  signal.throwIfAborted();
  const { approval, draft } = await apiFetch<{
    approval: RoundEvidenceApproval;
    draft: RoundSummaryDraft | null;
  }>(`${roundReviewPath(source)}/evidence-approvals`, {
    method: "POST",
    cache: "no-store",
    signal,
    body: JSON.stringify({ evidenceIds, expectedBinding: binding }),
  });
  signal.throwIfAborted();
  if (
    !isLive(approval.expiresAt) ||
    !matchesBinding(binding, approval.binding) ||
    !sameEvidenceIds(approval.evidenceIds, evidenceIds)
  )
    throw new Error("The evidence approval does not match the current selection");
  if (!draft) {
    const path = approvalPath(source, approval.id);
    if (method === "generate") {
      await apiFetch(`${path}/generate-draft`, { method: "POST", cache: "no-store", signal });
    } else {
      await apiFetch(`${path}/draft`, {
        method: "PUT",
        cache: "no-store",
        signal,
        body: JSON.stringify({
          observations: evidenceIds.slice(0, ROUND_DRAFT_OBSERVATION_LIMIT),
          nextSteps: [],
        }),
      });
    }
    signal.throwIfAborted();
  }
  const current = await fetchPrivateRoundReview(source, signal, approval.id);
  if (
    !current ||
    current.approval.id !== approval.id ||
    !matchesBinding(binding, current.approval.binding) ||
    !sameEvidenceIds(evidenceIds, current.approval.evidenceIds)
  )
    throw new Error("The new draft does not match its evidence approval");
  return current;
}

export function matchesReportPointer(evidence: RoundReviewEvidence, pointer: string) {
  if (evidence.kind === "initial_accuracy") return pointer === "/initialAccuracy";
  if (evidence.kind === "question_accuracy") {
    return pointer === `/questions/${Number(evidence.id.slice("question-".length)) - 1}`;
  }
  // Recovery evidence is numbered after eligibility filtering. The resolver maps
  // that ID back to its position in the report's full recovery array.
  return /^\/recovery\/(0|[1-9]\d*)$/.test(pointer);
}

export async function resolveRoundReviewCitation(
  source: RoundReviewSource,
  current: PrivateRoundReview,
  citationId: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const { binding, evidenceIds, expiresAt } = current.approval;
  const expected = current.draft.evidence.find(({ id }) => id === citationId);
  if (
    binding.sourceId !== source.reportId ||
    !isLive(expiresAt) ||
    !evidenceIds.includes(citationId) ||
    !expected
  )
    throw new Error("The citation is outside the approved evidence");

  const resolved = await apiFetch<{ binding: RoundReviewBinding; citation: RoundReviewCitation }>(
    `${roundReviewPath(source)}/evidence-review`,
    {
      method: "POST",
      cache: "no-store",
      signal,
      body: JSON.stringify({ evidenceIds, expectedBinding: binding, citationId }),
    },
  );
  signal.throwIfAborted();
  const { evidence, reportPointer } = resolved.citation;
  if (
    !isLive(expiresAt) ||
    !matchesBinding(binding, resolved.binding) ||
    !matchesRoundEvidence(expected, evidence) ||
    typeof reportPointer !== "string" ||
    !matchesReportPointer(evidence, reportPointer)
  )
    throw new Error("The citation does not match the approved report evidence");
  return { evidence, reportPointer };
}

export async function savePrivateRoundReview(
  source: RoundReviewSource,
  previous: PrivateRoundReview,
  state: RoundReviewState,
  rows: RoundReviewRows,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const serialize = ({ evidenceId, hidden }: RoundReviewRow) => ({ evidenceId, hidden });
  const { current } = await apiFetch<{ current: PrivateRoundReview }>(
    `${approvalPath(source, previous.approval.id)}/review`,
    {
      method: "PUT",
      cache: "no-store",
      signal,
      body: JSON.stringify({
        expectedRevision: previous.review.revision,
        state,
        observations: rows.observations.map(serialize),
        nextSteps: rows.nextSteps.map(serialize),
      }),
    },
  );
  signal.throwIfAborted();
  const verified = currentRoundReview(source, current);
  if (
    !verified ||
    verified.approval.id !== previous.approval.id ||
    verified.review.revision !== previous.review.revision + 1 ||
    verified.review.state !== state ||
    !matchesBinding(previous.approval.binding, verified.approval.binding)
  ) {
    throw new Error("The saved review does not match its evidence approval");
  }
  return verified;
}

function hasVisibleObservation(rows: RoundReviewRows, evidenceId: string) {
  return rows.observations.some((item) => item.evidenceId === evidenceId && !item.hidden);
}

export function evidenceReplacements(
  evidence: RoundReviewEvidence[],
  rows: RoundReviewRows,
  section: RoundReviewSection,
  index: number,
) {
  const reserved = new Set(
    rows[section].filter((_, i) => i !== index).map(({ evidenceId }) => evidenceId),
  );
  return evidence.filter(
    (row) =>
      !reserved.has(row.id) && (section === "observations" || row.numerator < row.denominator),
  );
}

export function updateReviewRow(
  evidence: RoundReviewEvidence[],
  rows: RoundReviewRows,
  section: RoundReviewSection,
  index: number,
  replacement: RoundReviewRow,
) {
  if (
    !evidenceReplacements(evidence, rows, section, index).some(
      ({ id }) => id === replacement.evidenceId,
    ) ||
    (section === "nextSteps" &&
      !replacement.hidden &&
      !hasVisibleObservation(rows, replacement.evidenceId))
  )
    return rows;

  const next = {
    ...rows,
    [section]: rows[section].map((row, i) => (i === index ? replacement : row)),
  };
  if (section === "observations") {
    next.nextSteps = next.nextSteps.map((row) =>
      hasVisibleObservation(next, row.evidenceId) ? row : { ...row, hidden: true },
    );
  }
  return next;
}
