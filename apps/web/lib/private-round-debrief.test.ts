import { beforeEach, expect, it, vi } from "vitest";
import { apiFetch } from "./api";
import type * as ApiModule from "./api";
import {
  fetchPrivateRoundDebrief,
  fetchRoundDebriefAvailability,
  previewRoundDebriefFinding,
  savePrivateRoundDebrief,
} from "./private-round-debrief";

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof ApiModule>()),
  apiFetch: vi.fn(),
}));

const source = {
  reportId: "00000000-0000-4000-8000-000000000081",
  sessionId: "00000000-0000-4000-8000-000000000082",
};
const finding = {
  evidence: {
    id: "recovery-1",
    kind: "linked_recovery" as const,
    numerator: 4,
    denominator: 6,
    percent: 66.7,
  },
  reportPointer: "/recovery/1",
  sourceLabel: "Choose the stronger comparison",
};
const binding = {
  sourceKind: "round_report" as const,
  sourceId: source.reportId,
  sourceRevision: "report-revision",
  evidenceRevision: "evidence-revision",
  disclosureRevision: 1,
};
const expiresAt = "2099-12-01T00:00:00.000Z";
const selection = {
  reportId: source.reportId,
  binding,
  expiresAt,
  eligibleEvidence: [finding.evidence],
  selectedEvidence: [finding.evidence],
  ineligibleEvidenceIds: [],
};
const signal = () => new AbortController().signal;

beforeEach(() => vi.mocked(apiFetch).mockReset());

it.each([
  [{ enabled: true, reportId: source.reportId }, true],
  [{ enabled: true, reportId: source.sessionId }, false],
  [{ enabled: false, reportId: null }, false],
])("only enables a debrief for the requested report (%j)", async (response, available) => {
  vi.mocked(apiFetch).mockResolvedValueOnce(response);
  await expect(fetchRoundDebriefAvailability(source, signal())).resolves.toBe(available);
});

it("loads the verified source description and freezes the finding to that report revision", async () => {
  vi.mocked(apiFetch).mockResolvedValueOnce({
    current: null,
    findings: [finding],
    reportId: source.reportId,
    sourceRevision: binding.sourceRevision,
  });
  await expect(fetchPrivateRoundDebrief(source, signal())).resolves.toEqual({
    current: null,
    findings: [{ ...finding, sourceRevision: binding.sourceRevision }],
  });
});

it("withholds picker findings for a different report", async () => {
  vi.mocked(apiFetch).mockResolvedValueOnce({
    current: null,
    findings: [finding],
    reportId: source.sessionId,
    sourceRevision: binding.sourceRevision,
  });
  await expect(fetchPrivateRoundDebrief(source, signal())).rejects.toThrow(
    "do not match the current report",
  );
});

it.each([
  { ...selection, binding: { ...binding, sourceRevision: "other-revision" } },
  { ...selection, selectedEvidence: [{ ...finding.evidence, numerator: 3, percent: 50 }] },
])("rejects a preview when its report revision or exact counts changed", async (changed) => {
  vi.mocked(apiFetch).mockResolvedValueOnce(changed);
  await expect(
    previewRoundDebriefFinding(
      source,
      { ...finding, sourceRevision: binding.sourceRevision },
      signal(),
    ),
  ).rejects.toMatchObject({ code: "EVIDENCE_REVIEW_CHANGED" });
});

it("keeps the authored label and original report row after a successful preview", async () => {
  vi.mocked(apiFetch).mockResolvedValueOnce(selection);
  await expect(
    previewRoundDebriefFinding(
      source,
      { ...finding, sourceRevision: binding.sourceRevision },
      signal(),
    ),
  ).resolves.toEqual({ ...finding, binding, expiresAt });
});

it("cannot confirm a saved finding with a different authored label", async () => {
  const fields = { observation: "The example helped.", nextAction: "Offer a new example." };
  vi.mocked(apiFetch).mockResolvedValueOnce({
    current: {
      ...finding,
      ...fields,
      binding,
      sourceLabel: "An unrelated checkpoint",
      revision: 1,
      updatedAt: "2026-12-01T00:00:00.000Z",
    },
  });
  await expect(
    savePrivateRoundDebrief(source, { ...finding, binding, expiresAt }, fields, signal()),
  ).rejects.toThrow("The debrief save could not be verified");
});
