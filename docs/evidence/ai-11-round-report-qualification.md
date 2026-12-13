# AI-11 Round report qualification

**Status.** PR #432 added provider qualification, deployment controls, and shared metering to
the private Round summary pilot. The merged build passed [synthetic preflight](#synthetic-preflight).
Real Round qualification, processing approval, and facilitator validation are pending.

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
For the provider walkthrough, follow steps 1–2 and confirm `draft: null`. The generation request
creates the first draft for that approval.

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

Apply migration 145. Set `AUTHORING_AI_MODE=openai_compatible` on the API. A summary-only
deployment can leave `AUTHORING_AI_ENDPOINT` empty. The deployment mode `disabled` blocks
provider generation and keeps manual draft review available.

Configure `AUTHORING_AI_ROUND_SUMMARY_PROVIDER_PROFILE` in Control and the API with
`dataClass: "approved_report_aggregates"` and `operations: ["round_summary"]`. In Control's
AI provider registry, register the exact revision, run its synthetic test, and have a separate
authorized operator approve it. The test sends synthetic counts using the generation protocol.
It checks strict JSON Schema on hosted endpoints and native structured output on loopback
Ollama. If a summary deployment was qualified with the earlier generic probe, register and
test a new revision. Check that the workspace permits **Round summary drafts** under AI
settings.

For local qualification, run the development API and Control directly on the machine running
credential-free Qwen3 8B at `http://127.0.0.1:11434/v1/chat/completions`.
For a separately qualified hosted provider, use HTTPS and a named, versioned credential slot
from the API's credential map. Give Control its own probe credential for that slot. Configure
`AUTHORING_AI_ROUND_SUMMARY_USAGE_PROFILE` on the API for the exact endpoint, provider, and model
with the qualified input ceiling and, for USD budgets, both token rates. Fixed loopback Ollama
has a default zero-cost metering profile. For hosted billing statements, use the
[Round summary reconciliation workflow](../quick-start.md#reconcile-provider-charges).

Verify the separately recorded processing decision covers the exact `binding.evidenceRevision`
and approved deployment fingerprint. In the private API environment, set
`ROUND_SUMMARY_PILOT_EVIDENCE_REVISION` to that evidence revision and
`ROUND_SUMMARY_PILOT_PROVIDER_FINGERPRINT` to the fingerprint shown for the approved Round
summary revision in Control. Both pins are required. A new deployment fingerprint requires a
new processing decision before generation.

Open **Review private summary**, choose the approved rows, then review the exact counts. Choose
**Generate private draft** to send those counts for inference. The request uses the saved
approval ID. It submits the evidence IDs, kinds, counts and percentages to the approved provider. Report
identifiers, authored prompts, and participant data stay in Polling Pops. The model returns
evidence IDs and permitted follow-up actions. Polling Pops verifies the selection and renders all
statements and citations from the frozen report. Results are available only to the approving
facilitator in private review.

Immediately before dispatch, generation checks the live creator session, workspace AI setting,
operator pause, provider approval and retained evidence approval together. The shared AI ledger
allows one in-flight Round summary per workspace and applies the workspace's monthly attempt,
token and configured USD limits. It settles provider-reported token usage and keeps a
conservative reservation when usage is missing. After inference, the API rechecks report
access and provider approval before saving. Reopening an existing draft uses zero inference
requests. Manual evidence review and drafting remain available during a pause or budget block.
Clear either pilot pin to disable new inference.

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

Record the processing decision separately in the approved private evidence store. Include the
authorized approver, decision and date, and a restricted reference to the dated decision. Bind the
record to the exact evidence revision and authorized provider, model and deployment, including
processing location and retention and deletion terms. Verify the approval and its scope before
setting the pilot pin. Until approval exists, use private evidence review and manual draft
preparation. Recheck access, expiry, report version and disclosure before reuse. A missing report
or lost access ends the qualification.

## Validate with a facilitator

Use the workspace owner or editor who holds the evidence approval. Record the application build
and verify the restricted processing approval reference before enabling generation. As that
facilitator, confirm `GET /v1/session-summaries/round/:id/private-review` returns `current: null`
and the exact saved evidence approval returns `draft: null`. If either check finds a draft, use
a fresh authorized Round with its own approval.

| Task                      | Pass condition                                                                                                                                                                                                                                                 |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Review the selection      | The facilitator reconciles the numerator and denominator for each selected row, identifies the approved evidence that will go to the model, and can find the manual draft option.                                                                              |
| Generate and verify       | The facilitator explicitly requests a draft. A successful provider call produces a new draft for the exact approval. Each observation and follow-up resolves through **View evidence** to the expected frozen report row. Every stated count matches that row. |
| Correct and approve       | The facilitator corrects a citation using another approved row when one is available, hides or restores a row, saves, and explicitly approves the private summary. Reopening shows the approved revision and its visible rows.                                 |
| Recover from invalidation | The facilitator checks a citation in the open synthetic draft after the operator rewrites its report. The citation is rejected as stale. After **Reload review**, the old draft is absent and the facilitator can find current eligible evidence.              |

Run generation without concurrent inference or manual draft writes in the pilot environment.
Confirm the generation request succeeds and the exact approval now has a saved draft. For
Ollama, match the run to one successful `POST /api/chat` in its access log by timestamp and
status. For a hosted deployment, use the attempt's provider request metadata. Record the
outcome and new draft's save time in the private record. Keep provider request and response
contents out of the record.

For invalidation, use a separate ready synthetic Round with a saved, open draft. Have a test
operator use the fixture's `saveReport` path to change a synthetic checkpoint prompt while
keeping the report and session IDs, ready status, and eligible rows intact. This advances the
report revision while the facilitator stays on the same report.
[Synthetic rewrite test](../../apps/server/test/session-summary-api.test.ts#L1747)

For each task, record pass, fail, or skipped with the reason. Capture where the facilitator needed
help, whether they would use the draft, and any follow-up changes they requested. Record the
facilitator's decision and the review date in the approved private evidence store. Keep report
references, evidence counts, and consent records there. Qualification requires a pass for every
task, including the facilitator's synthetic invalidation check, and resolution of any issue
affecting privacy or evidence accuracy. Failed or skipped tasks keep qualification pending.

## Synthetic preflight

From the repository root, install workspace dependencies and run Ollama with `qwen3:8b`
installed on `127.0.0.1:11434`. Run the preflight without an environment proxy.

```sh
ai11_preflight_dir=$(mktemp -d)
pnpm ai:evaluate --native-round-summary --output "$ai11_preflight_dir/result"
```

The command runs both synthetic fixtures through the pilot's native Round summary adapter.
The eligible fixture requires one successful `POST /api/chat` and a valid cited draft. The
all-withheld fixture requires zero generation requests. The command writes request metadata
and fixture outcomes to `report.json` in the output directory. Add `--include-review` to inspect
the synthetic draft and its evidence pointers locally.

On December 13, 2026, the eligible fixture sent two eligible aggregate rows and received HTTP 200. The generated citations resolved to the approved rows and evidence revision. The
all-withheld fixture made zero generation requests.
[Recorded native preflight result](ai-11-native-ollama-preflight.json)

The focused API and provider tests cover approval and
deployment gates, reconciliation, private review and reopen, and same-ID report replacement.

```sh
pnpm --filter @openround/server test test/session-summary-api.test.ts test/round-summary-generation.test.ts test/round-summary-assistance-draft.test.ts test/round-summary-assistance-evidence.test.ts test/authoring-ai-reconcile.test.ts
pnpm --filter @openround/control-plane test test/authoring-ai-probe.test.ts test/authoring-ai-registry.test.ts
```

The PR #430 rehearsal also used local Qwen3 8B to generate a fixture draft in the API, resolve
its citations, save a correction and hidden row, and reopen the approved revision. Replacing the
fixture report invalidated the old citation and removed the draft from discovery. The
[facilitator walkthrough](#validate-with-a-facilitator) remains pending on the real Round.

[Synthetic evaluation](ai-01-evaluation.md#evaluate-synthetic-round-summaries) ·
[Session Summary disclosure](../idea-005-session-summaries-plan.md#evidence-and-privacy) ·
[AI processing policy](../ai-product-strategy-2026-12.md#provider-setup-and-model-selection)
