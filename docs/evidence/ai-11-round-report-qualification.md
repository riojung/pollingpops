# AI-11 Round report qualification

**Status.** No authorized, non-fixture Round report has been identified. Real report
qualification and processing approval are pending. PR #425 evaluated synthetic cases. PR #426
added private evidence review and tested it with fixture reports. The current work adds binding
checks for exact selections and private citation lookup.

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

## Resolve a private citation

Send the original `evidenceIds`, `expectedBinding`, and `citationId` to the same endpoint. To
resolve a draft citation, use the draft item's `evidenceId` as the `citationId`. The response is
`{binding, citation: {evidence, reportPointer}}`. The citation contains one selected count row
and its JSON pointer relative to the private report. Use the returned `evidence` as the
version-checked value. The pointer identifies a location within that particular report revision.
Keep the pointer and binding within private review.

A stale binding returns `409 EVIDENCE_REVIEW_CHANGED`. Review the current report and selection
again when eligible. Current access and source availability checks also apply to citation
lookup. Lost access or an unavailable source ends the review.

For manual reconciliation of a `recovery-N` row, keep the report's recovery order and first skip
rows with fewer than five initially incorrect participants who answered both checkpoints or with
an unavailable recovery percentage. Number the remaining rows starting at 1. Apply the scored
and assessed checkpoint checks after numbering, so an ineligible row can leave a gap in the
eligible IDs. Use the position to reconcile rows with identical counts.

The endpoint checks eligibility. Approval is recorded manually. The review creates no provider
request, job, saved approval, report snapshot, share link, or export.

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

Record the private source reference and environment, report ID and generation time, expiry,
binding, session origin and applicable consent or notice reference, workspace approver and
reviewer, review date, approved evidence IDs, and the permitted purpose and audience. Keep report
content, access details and consent records in the approved private evidence store.

Record processing approval separately, including any allowed provider, exact model and deployment,
processing location, retention and deletion terms. Until that approval exists, the scope is
private eligibility review. Keep the first pilot private. Recheck access, expiry, report version
and disclosure before reuse. A missing report or lost access ends the qualification.

[Synthetic evaluation](ai-01-evaluation.md#evaluate-synthetic-round-summaries) ·
[Session Summary disclosure](../idea-005-session-summaries-plan.md#evidence-and-privacy) ·
[AI processing policy](../ai-product-strategy-2026-12.md#provider-setup-and-model-selection)
