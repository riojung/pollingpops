# AI-11 Round report qualification

**Status.** No authorized, non-fixture Round report has been identified. Real report
qualification and processing approval are pending. PR #425 evaluated synthetic cases. PR #426
added private evidence review and tested it with fixture reports. PR #427 added binding checks
for exact selections and private citation lookup. The saved approval and draft workflow below
covers private facilitator review.

## Review one report

Use an active workspace and organization with Session Summaries enabled. Choose a finished Round
with a ready report in its retention window. Confirm the session's origin and applicable consent
or notice with the report owner. If no existing report is available, arrange a controlled Round
with real participants under an approved notice and consent process.

As a signed-in workspace owner or editor, use `POST /v1/session-summaries/round/:id/evidence-review`
with the Round session ID. The response uses `Cache-Control: no-store`.

1. Send `{"evidenceIds": []}` to inventory the report. `eligibleEvidence` lists checkpoint accuracy
   and paired recovery rows. `initialAccuracyRequires` lists the checkpoint IDs required to request
   Round-wide initial accuracy. A `null` value means the total is unavailable. Inventory requests
   return `binding: null`.
2. Send up to 12 unique evidence IDs for exact selection. Verify that `selectedEvidence` contains
   every requested row and reconcile each numerator and denominator to the report. If any requested
   ID is ineligible, `selectedEvidence` is empty and `ineligibleEvidenceIds` identifies which IDs
   could not be accepted with that selection. The review returns a `binding` only for a complete,
   nonempty selection from a ready, retained report with a generation timestamp and an available
   source revision. During an upgrade, review remains available with `binding: null` until
   migration 142 provides source revisions.
3. Record the selected `evidenceIds` and returned `binding` with `reportId`, `reportGeneratedAt`,
   `policyVersion`, and `expiresAt` in the private qualification record. To recheck the selection,
   send the original `evidenceIds` and the recorded binding as `expectedBinding`. The endpoint
   checks the binding and returns the review with its current `binding`.

The binding contains `sourceKind` (`round_report`), `sourceId` (the report UUID), `sourceRevision`,
`disclosureRevision`, and `evidenceRevision` (a SHA-256 digest of the selected count rows and
their scope). Existing reports use their report UUID as the initial source revision. Payload
writes assign a fresh opaque UUID even when the report ID and generation time stay the same.
Reuse requires the same actor, workspace, session, delivered quiz version, report revision,
disclosure revision, retention bound, and exact evidence set.

## Save a private evidence approval and draft

Saving requires database migration 143. Evidence review remains available during the upgrade.

1. To approve the exact evidence set for private review, send
   `{evidenceIds, expectedBinding}` to `POST /v1/session-summaries/round/:id/evidence-approvals`.
   Use the IDs and binding returned by evidence review. Save the returned approval ID with the
   private qualification record.
2. Open the approval with `GET /v1/session-summaries/round/:id/evidence-approvals/:approvalId`.
   Each successful approval or draft response returns `200` with `approval` (`id`, `evidenceIds`,
   `binding`, `createdAt`, and `expiresAt`) and `draft`. The `draft` is `null` until a draft is
   saved. A saved draft includes `savedAt`, the bound evidence, observations, next steps, and
   their citations.
3. Save a draft with `PUT /v1/session-summaries/round/:id/evidence-approvals/:approvalId/draft`.
   Send `observations` as a list of one to three unique approved evidence IDs and `nextSteps`
   as a list of up to two `{evidenceId, action: "review_and_recheck"}` objects. Each next step
   references a distinct selected observation with a numerator below its denominator.

An exact retry returns the existing approval or draft with its original timestamps while the
binding is current. Each approval holds one immutable draft selection. A different valid draft
selection returns `409 SUMMARY_DRAFT_ALREADY_SAVED`.

The approving workspace owner or editor can access the receipt and draft while their access,
the source report revision, and the disclosure policy remain current. Responses use
`Cache-Control: no-store`. Expiry is bounded by the source report and its retention, and deleting
the report removes the saved approval and draft. The server stores IDs, revision metadata, and
constrained selections. It regenerates draft text and citations from the verified count projection
for the same revision. Manual draft preparation uses zero provider requests.

## Review the saved draft privately

In a ready Round report, open **Review private summary**. A workspace owner or editor can open
their current saved draft, or confirm selected evidence and create a first draft. The first
draft uses up to three selected observations and the full confirmed set as correction choices.

Choose another approved evidence row to correct a statement or citation. Hide rows to leave
them out of the approval. A visible next step requires a visible observation that cites the
same evidence. Choose **Save changes** to return to the review later, or **Approve private
summary** and confirm the visible rows. At least one observation must be visible. Confirmation
locks that private review.

Migration 144 adds storage for review revisions. The private report review endpoint returns the
approving creator’s newest draft that matches the current report, disclosure policy, and evidence
binding. If no draft matches, the creator can select evidence again. Review storage must be
available before the dialog offers first-draft creation. The dialog opens a newly saved draft
using its exact approval ID.

The review update compares the expected revision, preserves the original draft selection, and
returns the revision saved by that request. If another tab advances the review, reload it after a
revision conflict. Report replacement, expiry, and loss of access make the saved review unavailable.

## Generate a draft in the internal pilot

After recording processing approval for the exact selection, put its `binding.evidenceRevision`
in the development API environment as `ROUND_SUMMARY_PILOT_EVIDENCE_REVISION`. Keep that value in
the private environment. It pins one evidence set, actor, report version, retention bound and
disclosure policy. Leave it unset to keep generation disabled. The API accepts generation only
in a non-production development runtime with credential-free Qwen3 8B at the fixed loopback
Ollama endpoint `http://127.0.0.1:11434/v1/chat/completions`. Use a direct development process on
the same machine as Ollama.

Open **Review private summary**, choose the approved rows, then review the exact counts. Choose
**Generate private draft** to send those counts for inference. The request uses the saved
approval ID. It submits the evidence IDs, kinds, counts and percentages to Ollama. Report
identifiers, authored prompts, and participant data stay in Polling Pops. The model returns
evidence IDs and permitted follow-up actions. Polling Pops verifies the selection and renders all
statements and citations from the frozen report. Results are available only to the approving
facilitator in private review.

Immediately before dispatch, generation checks the live creator session, operator AI pause, and
retained evidence approval together. The development API allows one in-flight request per process
and rate-limits attempts. After inference, it checks the report and access again before saving.
Reopening an existing draft uses zero inference requests. Manual evidence review and drafting
remain available if the AI registry cannot be read. Removing the pilot setting disables new
inference.

## Resolve a private citation

Send the original `evidenceIds`, `expectedBinding`, and `citationId` to the `evidence-review`
endpoint. To resolve a draft citation, use the draft item's `evidenceId` as the `citationId`.
The response is `{binding, citation: {evidence, reportPointer}}`. Use the returned count row
in `evidence` as the version-checked value. The JSON pointer identifies the row's location
within that particular private report revision. Keep the pointer and binding within private
review. **View evidence** shows the verified count and report location for the selected row.

A stale binding returns `409 EVIDENCE_REVIEW_CHANGED`. Review the current report and selection
again when eligible. Current access and source availability checks also apply to citation
lookup. Lost access or an unavailable source ends the review.

For manual reconciliation of a `recovery-N` row, keep the report's recovery order and first skip
rows with fewer than five initially incorrect participants who answered both checkpoints or with
an unavailable recovery percentage. Number the remaining rows starting at 1. Apply the scored
and assessed checkpoint checks after numbering, so an ineligible row can leave a gap in the
eligible IDs. Use the position to reconcile rows with identical counts.

Evidence review and citation lookup are read-only. The approval endpoint records the explicit
evidence selection.

## Evidence eligible for approval

| Evidence                          | Approval rule                                                                                                                                                                                                                                                     |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Scored checkpoint accuracy        | An independently disclosable assessed checkpoint with at least five respondents. Use correct responses over scored responses.                                                                                                                                     |
| Linked recheck or revote recovery | Both checkpoints use scored types and assessed purposes. At least five participants answered the original checkpoint incorrectly and answered both. Use the number correct on the follow-up over that eligible pair count.                                        |
| Round-wide initial accuracy       | At least five distinct scorable contributors. Include every potentially contributing assessed checkpoint in the same selection. Each checkpoint must be independently disclosable, and their correct and response counts must sum to the reported initial totals. |

Exclude withheld and undersampled results, opinion distributions, raw answers, participant text,
aliases, rosters and individual histories, response timings, confidence or demographic breakdowns,
and private feedback. Keep authored prompts, titles, labels, report identifiers and links outside
any first-pilot model request. Recovery describes paired responses within the session.

## Private approval record

Record the saved approval ID, private source reference and environment, report ID and generation
time, expiry, binding, session origin and applicable consent or notice reference, workspace
approver and reviewer, review date, approved evidence IDs, and the permitted purpose and
audience. Keep report content, access details and consent records in the approved private
evidence store.

Record processing approval separately, including any allowed provider, exact model and deployment,
processing location, retention and deletion terms. Until that approval exists, keep use to
private evidence review and draft preparation. Keep the first pilot private. Recheck access,
expiry, report version and disclosure before reuse. A missing report or lost access ends the
qualification.

[Synthetic evaluation](ai-01-evaluation.md#evaluate-synthetic-round-summaries) ·
[Session Summary disclosure](../idea-005-session-summaries-plan.md#evidence-and-privacy) ·
[AI processing policy](../ai-product-strategy-2026-12.md#provider-setup-and-model-selection)
