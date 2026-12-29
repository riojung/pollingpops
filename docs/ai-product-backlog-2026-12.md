# AI implementation backlog

December 2, 2026. Sequence from the [AI product strategy](ai-product-strategy-2026-12.md).
The current source-grounded and Presentation capabilities are the baseline for reuse. The AI-01
local evaluation slice is implemented. The [release ledger](release-readiness.json) remains the source for hosted
qualification. The [product delivery plan](product-market-delivery-plan-2026-12.md) records the
decisions for Recovery Loop research, disclosure, and commercial rollout.
The chat and visual creation checkpoints were updated December 8, 2026.

## Delivery order

| Milestone                 | Customer outcome                                                                                                     | Items                                                                                                              | Status                                                                                                                                                                                                                        |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Foundation                | An operator can evaluate a model and explain which workspaces and tasks may use it.                                  | [AI-01](#ai-01-provider-evaluation-and-release-evidence)–[AI-04](#ai-04-shared-authoring-job-and-receipt-contract) | Local baseline, provider controls, budgets, cancellation, language selection and synthetic lifecycle validation. First-pass authoring results cover all twelve languages. Fluent review and hosted qualification remain open. |
| First creation feature    | A facilitator turns a brief or approved document into a Round and verifies it before publishing.                     | [AI-05](#ai-05-source-brief-and-cited-summary)–[AI-06](#ai-06-create-a-round-and-recovery-loop)                    | P1. The local beta supports individual edits and AI rewrites with undo, rehearsal of the selection, and Apply to an editable Round draft.                                                                                     |
| Four-format creation      | The same entry point creates a Presentation, Survey, or Idea Board. Each opens in the normal edit or setup workflow. | [AI-07](#ai-07-create-an-editable-presentation)–[AI-10](#ai-10-contextual-editing-and-product-help)                | P1. Review cited Presentation slides, Survey questions, and Idea Board setup suggestions. Contextual Help cites reviewed public guides and explains workspace access.                                                         |
| Visual creation and reuse | A creator can review editable visuals and reuse an approved design as a template.                                    | [AI-18](#ai-18-editable-visual-composition)–[AI-20](#ai-20-generated-illustrations-and-asset-review)               | P1. All four formats support private templates and Create with AI reuse. Idea Boards can also use a layout from an owned workshop canvas. Richer layouts, organization publishing, and generated images remain open.          |
| Evidence after delivery   | A facilitator gets a cited reading of approved report data and can prepare the next session.                         | [AI-11](#ai-11-post-session-summary-from-approved-evidence)–[AI-12](#ai-12-evidence-to-next-session)               | P1. Private Round review with provider approval and shared usage metering. Real report qualification and follow-up actions remain open.                                                                                       |
| Expanded assistance       | Qualified institutions can opt into additional model routes, document formats and facilitation assistance.           | [AI-13](#ai-13-second-provider-and-managed-workspace-profiles)–[AI-17](#ai-17-packaging-and-release-qualification) | Conditional. Pilot packaging begins alongside AI-06.                                                                                                                                                                          |

Sizes are relative review scope. **S** fits one reviewable change, **M** needs several coordinated
changes, and **L** should ship as the listed checkpoints. Owners below are responsible roles.

## Foundation and first creation feature

### AI-01 Provider evaluation and release evidence

**P0 · M · Local baseline measured · AI engineering, product research and privacy.** Start with a synthetic
fixture pack for the existing authoring tasks. Run the same scored and unscored outputs
through two capability tiers. Use an independent rubric for source entailment, answer accuracy,
distinct rechecks, teaching usefulness, neutral wording and language quality. Report first-pass
validity, correction time, accepted artifacts, p50/p95 latency and measured cost. Include long,
conflicting, scanned and multilingual sources, as well as transient failures. Keep exact
model/endpoint/region settings and sources for per-model rates in the evaluation record.

**Acceptance.** One reproducible synthetic run compares the existing pathway and at least two
qualified candidate configurations or records the rejected configuration and reason. Failures
classify schema shape, unsupported claims, policy/availability, and cost separately. Show where a
cheap model is sufficient and where escalation helps. Complete the provider approval record for
the exact allowed data class before enabling hosted requests with real materials.
[Existing approval record](evidence/privacy-legal-approval.md)

**Current progress.** The reusable runner and nine synthetic cases are available through
`pnpm ai:evaluate`. The local Qwen3 8B run exercises existing Round and Presentation adapters,
their validators, and the source extractor. Independent scoring, correction and acceptance
measurements, qualified candidate comparisons, and hosted provider approval are still pending.
[Evaluation instructions, rubric, and baseline](evidence/ai-01-evaluation.md)

### AI-02 Approved provider registry and workspace controls

**P0 · L · Compatible routing and rotation implemented · Platform, security and workspace UX.** Add one
server-side resolver consumed by both HTTP admission and worker execution. Register approved
deployments by stable ID, adapter, model version, processing and storage region, capabilities,
secret reference, allowed data class, and status. Add an operator-only synthetic test and
versioned approval action. Give a workspace owner a use-case switch and a clear reason if an
operation is unavailable. Input/provider settings remain server-owned. The community profile
continues to accept its existing deployment-managed endpoint.

**Checkpoints.** (1) Compatibility adapter and policy resolution. (2) One native adapter if the
evaluation selects it. (3) Operator and workspace settings with audit and activation controls.

**Acceptance.** Configuration and capability checks match in both processes. Missing credentials,
unsupported structured output, paused operations, and revoked workspace policy fail before egress.
Recheck policy and the selected deployment on job claim and immediately before outbound send.
Existing drafts and accepted receipts remain accessible through normal permissions. Only eligible,
operator-approved fallbacks can execute. Verify role changes, secret rotation and pause behavior
against synthetic transport fixtures. [Current production gate](runbooks/production-readiness.md)

**Current progress.** One optional deployment-managed profile binds the existing compatible
adapter to an exact endpoint, model, credentials setting, and allowed creator-source operations.
Workspace owners can pause each existing AI operation. Admission and both worker modes use the
same policy, with a fresh check immediately before generation. Operator pauses preserve queued
sources and retry allowances. Changes to the shared source-drafting preference are serialized
with new admission. Existing proposals and receipts retain their normal access. The operator registry stores
immutable profile revisions, a synthetic structured-response result, a separate operator's
approval, and audit events. Deployments can require registry approval on new requests and on
worker claim and send. Named credential slots bind a nonsecret credential version to an approved
revision. A separately approved standby in the same regions can take over eligible operations
before an attempt sends source content. The local Qwen3 8B transport probe passed. Hosted
qualification and a real rotation rehearsal on a qualified hosted route remain pending. A
native adapter selection depends on AI-01's comparison evidence.
[Configuration and workspace controls](quick-start.md#manage-workspace-ai-availability) ·
[Operator approval](quick-start.md#qualify-an-ai-provider-revision) ·
[Rotation and standby setup](quick-start.md#rotate-credentials-and-qualify-a-standby)

[PR #466](https://github.com/riojung/pollingpops/pull/466) added managed OpenAI, Claude,
and Gemini presets for Create with AI. Control supports an independently approved active
revision, per-format model routing, workspace spend limits, and an AI usage widget. Routing
for in-deck assistance, trusted-source authoring, and Round summaries remains independently
configured. Hosted approval and comparative evaluation remain open.

### AI-03 Job budgets, observability and independent pause

**P0 · M · Implementation ready for provider qualification · Platform and operations.** Reuse the
shared monthly admission ledger. Add
atomic per-workspace operation concurrency and budget reservation with per-call timeout,
input/output token and response-size ceilings. Reconcile billed attempts independently of the
single customer request charge. Surface queue age, approved route, sanitized failure and retry
reason, and usage for existing and new queues. Separate the AI outbound pause from deterministic
visual conversion.

**Acceptance.** Concurrent submissions and worker retries cannot exceed the authorized budget.
Canceled, failed and abandoned jobs reconcile their reservation. The service exposes bounded
queue and outcome metrics with no sensitive identifiers or text. Simulate 429, timeout, missing
usage, outage, and paused-provider recovery. An author can continue manually with their saved
draft. See the [existing queue health implementation](../packages/db/src/platform-postgres.ts).

**Current progress.** API and jobs reserve from a shared workspace attempt budget at outbound
time, with a separate concurrency limit per workspace and operation. Final authorization blocks
refund unsent reservations. Expired unresolved reservations retain their budget charge and
release concurrency. Compatible authoring adapters bound serialized input, output tokens,
response bytes, and timeout. Control includes an audited outbound pause and aggregate queue age,
attempt status, routes, and sanitized outcomes. Qualified compatible routes can reserve optional
workspace token and USD budgets before dispatch, settle against reported usage, and retain
conservative holds when usage is missing. Control distinguishes reported usage, estimated spend,
reconciled charges, and holds. Operators can reconcile verified per-request statements with a
restricted CLI. Hosted route ceilings, price and statement qualification, and an operational
reconciliation rehearsal on hosted evidence remain pending.
[Execution budgets and pause controls](quick-start.md#manage-ai-execution-budgets-and-pause-provider-calls)

### AI-04 Shared authoring job and receipt contract

**P0 · M · Shared apply receipts, cancellation and language selection implemented · Contracts,
data and editor engineering.** Give authoring queues typed, versioned requests that record the operation,
destination, request ID, selected source digest, locales, and prompt and output schema versions.
Record the qualified model version when available. Use the existing artifact mutation paths to
return a receipt for each accepted apply.

**Acceptance.** Repeat the same request or apply after a lost acknowledgement and get the
original receipt. A changed request with the same key returns a conflict. Draft revisions fence
concurrent edits. Cancel, source expiry, account erasure and workspace change stop late output
and block new apply. Preserve historical drafts and replay semantics using compatibility
readers. [Recovery Pack request binding](../apps/server/src/recovery-pack-source-routes.ts)

**Current progress.** Trusted-source submissions can use a stable request ID scoped to the actor
and workspace. Exact retries recover the accepted job without another allowance charge. The
versioned job descriptor binds the selected source digest and prompt and output schema versions.
The legacy descriptor leaves locales unspecified and records the qualified model version when available.
New Round and Presentation drafts use a shared apply receipt that binds the mutation ID, source
job, destination, and created draft. A reviewed proposal hash fences creation. Accepted receipts
can recover an existing draft after the source expires, when the caller retains edit access.
Existing browser retry identities live in the current authoring view.

New in-deck outline, text, and question jobs use the same versioned contract. Text and question
requests bind the selected slide and its draft revision. Text requests also bind the selected
node and operation. Locale metadata reflects the supported translation choices and selected
question output language. Updated editors request this metadata explicitly. Existing v1 readers
can still review and apply English question proposals using the same hash. Applying a reviewed proposal returns a receipt
with the accepted draft revision. Exact retries recover that revision from retained mutation
history, including after a later deck edit or source expiry.

Source-grounded Recovery Pack creation returns a shared receipt on request. It identifies the
initial draft revision even after the Pack is edited. Trusted-source insertion into an existing
Presentation returns the accepted revision and exact inserted blocks. The editor keeps the
original request body and mutation ID when retrying the same selection in its current view.
New mutations retain the ordered block IDs and reviewed proposal hash. The mutation fingerprint
matches the previous API's so exact retries can cross an upgrade or rollback. Historical
insertions use retained draft history when it can recover the result exactly.

Trusted-source and in-deck outline, text, and question jobs can be canceled while queued, running,
or ready for review. Cancellation clears retained source content and generated proposals, blocks new
applies, and keeps accepted draft changes and their receipts recoverable. A retry returns the same
cancellation timestamp while the job is retained. Workers stop canceled claims before sending or
discard late output if the provider had already received the request. Provider attempts that were
sent remain subject to normal accounting. [Cancel an AI authoring job](quick-start.md#cancel-an-ai-authoring-job)

Trusted-source jobs can request one of the twelve languages already supported by Presentation text
translation. The selection travels with the immutable job and is part of exact request replay.
Generated checkpoint wording targets that language. Evidence excerpts, extracted slides, and
source-derived Pack interventions retain their source wording. An omitted selection uses the
job's default language behavior. Older APIs cannot accept a localized submission, and older
workers cannot claim one. [Choose a language for generated checkpoints](quick-start.md#choose-a-language-for-generated-checkpoints)

On a synthetic fractions lesson, the local Qwen3 8B smoke check produced French checkpoints
with English evidence excerpts and passed the existing grounding and output validators. A
Traditional Chinese attempt on the same source omitted a choice label and was rejected.

In-deck discussion and reflection questions offer the same twelve output languages. The
selected language is bound to the saved slide, job, and reviewed proposal. Each proposal
preserves the exact source excerpts in their authored language. A local Qwen3 8B smoke run
produced two French questions with three verbatim English citations from a synthetic slide.
[Choose a discussion question language](user-guide.md#suggest-discussion-questions-with-ai)

In-deck outline jobs can also request a language for generated slide titles and bodies. The
explicit choice is bound to the request, proposal and inserted native text. Default outline jobs
retain their original behavior. Review and exact retry recover the chosen language without
translating citations or saving the outline to browser storage.
[Choose an outline output language](user-guide.md#turn-an-outline-into-editable-slides)
Local Qwen3 8B on Ollama produced three Japanese slides and five exact English citations from
one synthetic outline using the structured response format.

The lifecycle regression suite covers trusted-source jobs, the three in-deck Presentation
queues, and Round Brief jobs. It checks retention, account erasure, workspace and editor access
changes, discarded late output, and recovery of accepted receipts with current authorization.
[Lifecycle validation](evidence/ai-04-authoring-lifecycle.md)

The local Qwen3 8B authoring matrix covers all twelve languages across checkpoints, outlines,
discussion and reflection, and translation. Production validators accepted 35 of 48 first
attempts. The synthetic review identified missing fields, citation errors, recheck quality gaps
and a Japanese translation that reversed a pre-send condition.
[Multilingual evaluation](evidence/ai-04-multilingual-authoring-evaluation.md)

The direct local Qwen3 8B preset now requests JSON Schema for trusted-source checkpoints and
discussion suggestions. On the same fixture matrix, checkpoints rose from 5/12 to 12/12 and
discussion suggestions rose from 8/12 to 12/12. The full matrix accepted 46/48. The assisted
review still found source-meaning errors in accepted drafts.
[Structured authoring follow-up](evidence/ai-04-structured-authoring-evaluation.md)

Localized outlines on the direct local Qwen3 route now select source references. Polling Pops
copies the verbatim excerpts and preserves their original line numbers. The outline subset
rose from 10/12 to 12/12 accepted drafts. All 36 citations, including the Spanish and Japanese
drafts' citations, matched their original lines.
[Outline citation evaluation](evidence/ai-04-outline-citation-evaluation.md)

Japanese Presentation translation now distinguishes prohibitions before a prerequisite
from prohibitions after an event. The Japanese card fixture preserves the check-before-send
rule, and the follow-up passed all twelve timing checks and four focused permission and
timing probes in assisted review. Three further Japanese probes preserved product names
verbatim and distinguished planned agendas from recorded minutes. The delivery-command
follow-up preserved the instruction and the check-before-sending rule in six Japanese
card runs. All four timing and permission probes passed again.
Italian and Portuguese translations now have guidance for the person responsible for
the shift. The local card probes kept the recipient, delivery command, and timing rule.
The paired-role probes assigned the log and checklist to the intended recipients.
Spanish and Portuguese translations now share a one-field response schema on the
qualified local Qwen3 route. The full twelve-language translation matrix passed
structural validation after the Spanish fix.
[Translation fidelity evaluation](evidence/ai-04-translation-fidelity-evaluation.md)

For explicitly English output, the qualified local checkpoint prompt asks the recheck
to apply the main question's source rule in a new case. It directs the model to retain
the rule's conditions and verify that the keyed answer fits the question type. The
conditional-return fixture covers the two required checks and the superseded shelf.
French recheck guidance is available in four opt-in local evaluation cases. The card
calculation and bilingual sorting recheck kept supported keys and verbatim links.
The card repeat returned to recall. The conditional and conflicting-source cases still
need complete keyed actions and consistent treatment of unresolved rules.
Checkpoint validation now keeps the original
excerpt when a provider changes its apostrophe typography and accepts misconception
labels whose length previously left a trailing separator.
[Checkpoint recheck evaluation](evidence/ai-04-checkpoint-recheck-evaluation.md)

**Pending.** Qualify French checkpoint rechecks on held-out sources before enabling the
guidance in the app, then extend the evaluation to other languages. Improve reflection
usefulness and meaning preservation across more translation inputs. Expand representative
fixtures and have fluent reviewers check wording and how well excerpts support each claim.
Qualify the approved hosted deployments before broader rollout.

### AI-05 Source brief and cited summary

**P1 · M · After AI-01–04 for live provider use · Source authoring and UX.** Add **Create with AI**
with a single prompt, an editable brief, and a preview beside the chat. Infer the requested format
with visible, editable audience, duration, language, and style defaults. Support a prompt-only
brief, pasted text, scanned PDF/DOCX/PPTX within the current limit, authorized items in My workspace,
and eligible built-in starters. Organization library and Shared with me inputs need separate
qualification. Show extraction status, selected sections, omissions, and exact source excerpts.
Carry the approved brief into the artifact generator. Run previews and source recovery against
synthetic fixtures while production approvals are pending.

**Checkpoints.** (1) Prompt and editable Round brief preview. (2) Revision-bound sources and
eligible starter references with per-turn provider input review. (3) Follow-up revision of the
same brief. (4) Explicit handoff to a new editable Round in My workspace. Checkpoint proposals,
artifact-level revision and undo belong to the AI-06 Round adapter.

**Acceptance.** The provider receives only the displayed, approved inputs for the turn. At
dispatch, reauthorize pinned sources and any history derived from them for the current selection
and provider policy. Capture actual outbound requests to verify that earlier quotes and
paraphrases are excluded after deselection, deletion, permission revocation, or policy changes.
Cover changes while queued and a follow-up with an eligible source still selected. A stale
approval stops dispatch until the creator reviews the refreshed inputs. Citation IDs and
matching excerpts must come from the exact outbound selection. Empty, encrypted, failed, or
truncated extraction receives a specific recovery action. Prompt-only output labels assumptions.
A creator can inspect, revise, discard, and retry the brief with keyboard and on mobile. Verify
scan failure, long-source coverage, and untrusted instructions embedded in a document.
[Current source flow](quick-start.md#optional-enable-source-grounded-authoring)

**Current progress.** Authors with the beta Round builder can open **Create with AI** from
**Create** and try a prompt about a fictional topic. The browser turns the prompt into an editable
Round brief with audience, duration, language, and style defaults, an objective, and assumptions
to verify. Discard returns to the prompt. In browser preview mode, prompt text and edits stay in
the tab. The preview creates no Library draft. [Prompt-only evaluation](evidence/ai-01-evaluation.md#ai-05-prompt-only-round-brief)

Beta authors can also select one named, active Round in My workspace and one built-in Round
starter. Each turn displays the prompt, selected titles and descriptions, and the starter’s
available audience and duration defaults. The review pins the current Round draft revision, the
starter catalog version and locale, and the exact projected content of each selection. Approval
rechecks workspace and role access and both pins. Browser preview stays available when the local
provider is disabled. [Source review endpoint](../apps/server/src/round-brief-input-routes.ts)

The same turn can include pasted text or one PDF, DOCX, or PPTX. Pasted text is split into
paragraphs in the browser. A document is sent to the workspace server only when the author
chooses to scan and inspect it. The server scans the file, extracts readable text in an isolated
worker, and returns a bounded preview by page, paragraph, or slide. Authors select up to six
excerpts and see their text and any omission notices before approving. The file and extracted
text have no persistent authoring record. Documents with image-only pages need a text-based
copy or pasted text. [Document inspection](../apps/server/src/round-brief-document-routes.ts)

An opt-in development pilot runs brief generation through Qwen3 8B on the same host. The
review shows the full prompt, output language, selected excerpts, and the exact Library Round
and starter metadata the provider will receive. The queue stores references for those catalog
selections. The worker resolves them again and fences the Library revision, workspace, access,
and session at dispatch. A changed, archived, deleted, or unavailable source requires a new
review before another generation. Catalog metadata is planning context. Summary citations point
to exact quotes in the selected pasted or scanned excerpts. Facilitators still review whether
the quote supports the summary. Generation creates a short-lived private job result before any
explicit Library save.
[Local setup](quick-start.md#try-local-round-brief-generation)

Follow-up revisions keep the current brief visible while the facilitator writes the next
instruction and reviews the selected excerpts again. The previous prompt and generated brief
are optional. When included, the review shows their exact contents before approval. A
short-lived receipt binds that context to the same actor, workspace, and exact excerpt and
catalog selections. Changing or removing a source leaves the previous turn out of the new
request. An expired receipt requires another approval before generation can continue without the
previous turn.
The tab keeps the revision composer and manual edits. Only the approved inputs for the
current turn enter its private job.

Round briefs share monthly workspace admission receipts, execution attempt limits, provider
usage settlement, and the operator pause with other authoring queues. Local Ollama reports input
and output tokens to the shared ledger. The worker rechecks the creating session, workspace and
AI policy, and history expiry before dispatch. Canceling a job clears its private context. The
context-size check runs before admission, so oversized inputs can be corrected without using a
workspace job or attempt.

After reviewing either a browser preview or an Ollama result, a beta author can select **Create
Round draft**. It saves the edited title and learning objective as the Round title and description,
opens the normal Round editor, and lists the draft in **Library → My workspace → Rounds**. The
draft starts with zero questions. The authoring action sends those two fields and a request ID
and uses no AI jobs or provider calls. Retrying an unconfirmed save reuses the same request ID
and recovers the same draft.

**Pending.** Complete multilingual quality, source entailment, and hosted provider qualification
before rollout. Organization library and Shared with me inputs need separate qualification.
Qualify OCR under AI-14.
AI-06 owns the checkpoint proposal, rehearsal, and reviewed Apply workflow.

### AI-06 Create a Round and Recovery Loop

**P1 · L · After the AI-05 brief and source checkpoints (1–2) · Round authoring, learning evidence
and product research.** Start with a small set of ordinary assessed items and one reviewed
diagnostic → intervention → distinct recheck. Add an unscored poll-only option after its schema
and editor fixtures pass. Preview each proposed purpose, key, distractor rationale, confidence
policy, and source citation. Let the facilitator choose which items to apply to a new draft.
Reuse the existing Recovery Pack path for a selected plan where eligible. Before Apply, validate
the selected proposal revision with the existing Round content schema. Pass the resulting draft
to the [Round rehearsal component](../apps/web/app/quiz/[id]/preview/round-rehearsal.tsx) for
presenter and participant previews inside chat. Use the experience preset and eligible question
images described in AI-18. Apply creates a new Library draft and opens the normal editor.

**Checkpoints.** (1) Cited Round proposal, in-chat rehearsal, and explicit Apply to a new draft.
(2) Selected-item revision and undo on proposal revisions, plus a reviewed intervention and
distinct recheck. (3) Pilot the full publish, rehearse, live delivery and retained report workflow.

**Acceptance.** Existing validators enforce supported formats, distinct choices, numeric units,
valid keys and linkage. A human checks whether the recheck tests the same concept with a
different scenario. Prompt-only assessment drafts clearly request key verification. Verify the
rehearsal presents the current revision and keeps test answers local. Assert that opening,
revising, and discarding the preview create zero Library drafts or sessions. Apply checks the
reviewed proposal revision, and an exact retry returns the same saved draft. The normal report
reconciles eligible, paired, recovered and unresolved counts. Compare time and substantive
corrections to the manual baseline before extending scored formats.
[First Recovery Loop path](product-market-delivery-plan-2026-12.md#pm-02-first-recovery-loop-path)

**Current progress.** Local beta authors can review the brief and approved source inputs, then
request two scored single-choice practice questions, a diagnostic, a facilitator intervention,
and a distinct linked recheck. The proposal shows the suggested key, reasoning, distractor
feedback, confidence policy, and exact quotes from selected excerpts where available. Existing
Round validation checks the choices, ordering, and link. The facilitator checks the keys and
whether the recheck measures the same concept in a different scenario. In-chat rehearsal uses
that proposal in the existing Round preview, with presenter notes for the intervention and a
participant view for trying the diagnostic and linked recheck. Catalog pins are checked again
before rehearsal. Test answers stay in the browser and are cleared when returning to review.
Facilitators can select practice questions independently and select the diagnostic and linked
recheck together. Rehearsal uses that selection. **Apply to new Round draft** verifies the
proposal revision and current catalog access, saves the selected questions in proposal order,
and opens the editor. A retry of the same confirmation recovers the saved draft.
Facilitators can edit a single-choice proposal's prompt, choices, key, and feedback in
review. Undo restores the previous version of that question in the same tab. Rehearsal uses
the edits, and Apply saves only selected questions and their current edits. The linked
diagnostic and recheck keep their original relationship. A facilitator can also request a
rewrite of one question after reviewing its current text, rewrite direction, output language,
and the proposal's original approved sources. The worker checks the proposal and source
access before dispatch. The suggestion stays separate until the facilitator accepts it, and
acceptance uses the same revision and undo path as manual editing.

**Pending.** Qualify rewrite quality against the manual baseline, including answer keys and
whether a rewritten linked question assesses the same concept in a different scenario.
The intervention and original citations are available in private review. Saving a durable
intervention needs the Recovery Pack workflow. Verify live delivery and retained evidence
against the manual baseline. Unscored polls, more scored formats, and editable visuals need
their respective qualification.

## Four-format creation and assistance

### AI-07 Create an editable Presentation

**P1 · L · After AI-05, independently qualified from AI-06 · Presentation authoring.** Build an
outline, a small set of native editable slides, speaker cue drafts and appropriately placed
interactions from the reviewed brief. Use current templates and deterministic scene layout. Offer
preservation of original slides through the current visual import flow. Support an explicit insert
position in an existing saved draft.

**Acceptance.** Approve individual slides and interactions. Text boxes fit or surface overflow,
reading order is usable, and notes stay staff-only. The preview separates source statements
and generated facilitation suggestions. Insertion is revision-bound, retry-safe and leaves other
blocks and saved assets intact. Verify Stage, Preview and participant projections for accepted
drafts. [Existing native outline generator](evidence/presentation-e12-outline-assistance.md)

**Current progress.** A beta creator can take a prompt-only brief from **Create with AI**,
review an opening, discussion, and next-steps slide, and select which slides to keep. The
browser prepares the outline from the reviewed objective and planning fields. Assumptions and
facilitation cues are shown separately as private speaker notes. Confirmation creates one native,
unpublished Library draft and opens it in the regular editor. An exact retry in the same tab
recovers that draft. The handoff uses the existing creation receipts and zero additional AI jobs.
[Create a Presentation from a brief](quick-start.md#create-a-presentation-from-a-reviewed-brief)

The standard provider-backed review can propose up to three slides from the reviewed brief alone
or with approved sources. Brief-only generation sends only the approved brief and flags slides and
polls for review without citations. The browser preview is still available without a generation
job. A source-backed turn can include a Library Round from My workspace, a built-in starter,
and selected pasted or scanned excerpts. The creator reviews the exact text before spending
one shared authoring job.
The API rechecks the catalog selection at admission and immediately before sending it. Each
source-backed slide has an exact quotation and source locator. The creator checks each claim against
the quoted passage, then chooses the slides to save. Citations and facilitator cues stay in
private draft fields. The saved text and layout remain editable, and the original creation
receipt supports exact retry.

Creators can choose **Extended** during input review to request four to six concise slides from
the same approved brief and sources. The approved length is carried by the job and enforced on
its result. Later slides keep per-slide and per-poll approval, citations, and revision-bound
creation or insertion. The extended mode uses the existing provider output and usage limits.
In a local Ollama smoke test on a synthetic English fractions brief, Qwen3 8B returned six
brief-only slides in 15.8 seconds and five source-backed slides in 16.2 seconds. The application
validated one exact citation on each of the five sourced slides.
[Review Presentation length](quick-start.md#generate-cited-presentation-slides-from-reviewed-sources)

Each cited slide can also offer one unscored opinion poll. The creator reviews its exact
question and choices, then approves it separately from the slide. Approved polls follow their
approved slides as native editable interaction blocks in both new drafts and saved-deck
insertions. Older slide-only proposals remain usable.

If the reviewed excerpts include a complete two-column comparison, the local model can nominate
one eligible excerpt for a slide. Polling Pops builds an editable native bar chart directly from
the excerpt's labels and values. The creator reviews the source and accessible data table, then
approves the chart separately when creating a draft or inserting a slide.

When a slide cites a reviewed excerpt of two to four consecutively numbered steps, Polling Pops
can offer one editable sequence diagram using the exact source order and labels. The creator
checks the ordered steps and the source, then approves the diagram separately.

From the cited slide review, an editor can also choose a saved Presentation in **My workspace**
and insert selected slides before the first block or after a specific block. Confirmation binds
the destination revision and position. If the draft has changed, the editor reviews the updated
order and confirms a position again. An exact retry recovers the saved insertion. The operation
uses the same draft history and keeps the published version, existing blocks, and media intact.

**Pending.** Qualify whether generated claims accurately reflect their citations across sources
and languages. Verify poll relevance and choice neutrality with facilitators, and check the
published decks with participants before rollout.
Original slide preservation uses the editor's visual import. AI-18 tracks richer editable
visual layouts.

### AI-08 Create a self-paced Survey

**P1 · M · After AI-05 · Surveys and UX research.** Draft neutral polls and ratings, labelled
scales, required/optional decisions and an estimated length. Generate separate Survey artifacts
with creator-side provenance. Reuse pages where supported by the existing editor. Defer branch
authoring and wider question formats to their own approved capabilities.

**Acceptance.** The output passes the Survey contract and contains only supported opinion
types. Validate balanced scales, distinct choices, accessible ordering, publication, responder
completion and whole-report withholding for applicable conditional Surveys. No response content
is used by the creation job. [Survey contract](../packages/contracts/src/surveys.ts) ·
[Disclosure policy](survey-branching-disclosure-policy.md)

**Current progress.** With Create with AI and Surveys enabled, a creator can review a
single-choice opinion poll and a labelled 1–5 rating from a prompt-only brief. The preview
uses the brief's language and shows the estimated response time. The creator chooses which
questions to keep and marks each required or optional. Apply opens one unpublished draft in
the regular Survey editor. Exact retries recover the same draft, and its origin and language
are recorded for creators. The preview and save use zero additional AI jobs.
[Create a Survey from a reviewed brief](quick-start.md#create-a-survey-from-a-reviewed-brief)

The local Ollama pilot can generate up to three Survey questions from an approved brief alone
or with pasted or scanned excerpts, a Library Round, or a built-in starter. Catalog inputs are
limited to the text shown for review. Source-backed polls and ratings show exact quotations.
The review flags brief-only results as uncited and asks the creator to check their wording and
response choices. The creator approves
each question and its response requirement before saving. The Survey generation uses one
shared authoring job. Saving uses zero additional jobs. Creator provenance distinguishes
AI-generated drafts from browser previews and records the provider, model, and digest of the
reviewed brief or approved sources for generated drafts. Quotes stay in the private review.
[Generate cited Survey questions](quick-start.md#generate-cited-survey-questions)

When Survey pages are enabled, creators can place page breaks between approved questions in
either review. **Preview Survey** uses the respondent controls to show the exact selected
questions, response requirements, and page order before saving. The preview is read-only.
The draft opens in the regular editor with the reviewed questions and page breaks.

**Pending.** Evaluate question neutrality, source relevance, and language quality across
representative briefs. Validate page grouping and respondent completion with facilitators and
participants, and qualify reporting disclosure before broader rollout. Branch authoring and
wider formats remain separate work.

### AI-09 Create a facilitated Idea Board

**P1 · M · After AI-05 · Boards and workshop research.** Convert a brief or approved source
into an agenda, contribution prompts, suggested groups and clearly labelled facilitator starter
ideas. Show a preview and apply to the private Board setup using current launch authority.
Keep contributed ideas and official vote totals outside the generation input.

**Acceptance.** The facilitator can inspect and select each suggestion, retry safely, and
prepare moderation and voting using the existing Board controls. Seed content records its
origin and facilitator approval and stays outside participant contribution and ballot metrics.
Check partial apply, unavailable Board creation, and mobile review.
[Board delivery plan](idea-006-brainstorming-boards-plan.md)

**Current progress.** Beta authors can take a prompt-only brief into a review of a contribution
prompt, agenda, suggested group names, and starter ideas. Each suggestion requires a separate
selection. An accepted save opens an editable draft in Boards, with anonymous participation
and moderation enabled. The agenda, suggested groups, and starter ideas are private facilitator
notes. They stay outside shared Board views, participant submissions, and ballots. The preview
and save use zero additional AI jobs.
[Create an Idea Board from a reviewed brief](quick-start.md#create-an-idea-board-from-a-reviewed-brief)

The local Ollama pilot also proposes a contribution prompt, agenda, suggested groups, and
starter ideas from a reviewed brief alone or with approved excerpts, a Library Round, or a
built-in starter. Per-suggestion approval applies in both modes. The review shows exact quotes
for source-backed suggestions and flags brief-only suggestions as uncited. Saving checks the proposal revision and current source access. It adds only the
approved setup to an editable Board and records approval in the creation audit. Citations
stay in the private review. Generation uses one shared authoring job and saving uses zero.
[Generate Idea Board setup with citations](quick-start.md#generate-idea-board-setup-with-citations)

A Qwen3 8B smoke run returned seven suggestions with exact citations from one synthetic
source. The Chromium and WebKit checks exercised selection, private review, and save recovery.

**Workshop preview** shows the selected contribution prompt as participants will see it, and
the selected agenda, groups, and starter ideas in a separate facilitator view. Changing the
suggestion approvals immediately updates the preview of what will be saved.

From the saved Board, creators with Canvas Boards enabled can preview a built-in workshop
layout and attach it as an editable Canvas. Retries recover the same attachment. The template
provides the starting layout, while the approved facilitator notes stay in the Board setup.

**Pending.** Qualify source relevance, suggestion quality across supported languages, and
moderation and voting outcomes with facilitators before broader rollout.

### AI-10 Contextual editing and product Help

**P1 · M · After AI-02, with artifact edits depending on AI-04 · Frontend, product content and
accessibility.** First add cited help from versioned public guides and current role-visible
capability status. Cover setup, editor, Library, Sessions, live controls, Results, export and
sharing, and workspace administration. Add selected-item rewrite, simplify and translate in the
first eligible editors. Measure whether users find a next action without leaving the workflow.

**Acceptance.** Suggested steps cite current dates/versions and destinations. The assistant
uses deterministic server-provided availability reasons. It abstains or offers the linked help
page when it lacks evidence. A user can inspect and undo edits, and explicit apply checks
permissions and revision. No hidden data enters support answers. Test across the supported
interface locales and with keyboard and narrow screens.

**Current progress.** Workspace Help offers nine task topics from reviewed public guides.
Citations link to the written steps and show the review date. The workspace header opens the
matching topic where a direct mapping exists. Round editing, session setup, and host controls
open Help in a separate tab. Guidance uses the signed-in workspace's role, settings permissions,
and CSV export grant reason. For decisions that depend on a report or session, Help points
creators to that workflow to check the item's access. Unsupported topics and missing evidence
offer the guide catalog. Task selection uses local application logic and zero AI jobs.
[Find contextual Help](quick-start.md#find-contextual-help)

**Pending.** Measure next-action completion with facilitators. Expand the reviewed guide
coverage using observed support needs. Add selected-item rewrite, simplification, and translation
with preview, explicit revision-checked apply, and undo in the first eligible editors.

## Report evidence and follow-up

### AI-11 Post-session summary from approved evidence

**P1 · L · Provider controls and metering implemented, real report qualification pending · Reporting and privacy.** Start with a synthetic
report-to-summary prototype, then one eligible Round report. Use the existing aggregate
projection to compute counts, sample rules and withheld states before constructing the model
input. Every drafted observation or next step includes an evidence pointer that opens the
corresponding report data. A creator can correct, hide and approve it in a private summary.

**Acceptance.** Each number and claim reconciles with the frozen report and deterministic
denominators. A small or withheld sample produces qualified wording or no draft. Report
deletion, role changes, expiry and a revised disclosure policy invalidate saved suggestions.
Public links and downloads use their existing disclosure projection and explicit approval.
Add Presentations, Surveys and Boards only after each projection qualifies.
[Session Summaries](idea-005-session-summaries-plan.md) · [Survey disclosure](survey-branching-disclosure-policy.md)

**Current progress.** The synthetic prototype selects approved accuracy and recovery rows from
the existing Round aggregate projection and renders deterministic counts, denominators and
evidence pointers. The withheld fixture produces no inference request. The private evidence-review
endpoint lets workspace owners and editors inventory eligible rows and validate an exact selection
against a ready, retained Round report. Round-wide initial accuracy requires every potentially
contributing assessed checkpoint to be selected, independently disclosable and reconciled to the
reported totals. Selection validation runs without inference. Synthetic drafts carry a binding to
the frozen evidence and disclosure revision. The private endpoint binds exact report selections
and resolves one cited count row and its report pointer after checking the binding and current
access. The approving workspace owner or editor can record an exact evidence selection and save
one immutable draft selection under that approval. Round Results now opens the current private
draft for review. A facilitator can choose another approved evidence row to correct a citation,
hide or show rows, save changes, and explicitly approve the visible summary. Review revisions
preserve the original draft and detect competing changes. The private API rebuilds the cited
wording from the same verified report revision and disclosure policy. Receipts, drafts, and
reviews expire with their source and are removed on report deletion.
The private pilot supports a separately registered, tested and approved Round summary
deployment, including development Qwen3 8B on Ollama or a qualified hosted HTTPS provider.
An explicit generation request requires the exact approved evidence revision and deployment
fingerprint. Only approved aggregate rows reach the provider. The app validates the returned
selections, rechecks the report and access, then saves the draft. Round summaries use the
shared workspace AI attempt, token and USD limits. Control shows usage totals. Operators can
reconcile verified hosted provider charges with the billing CLI.
[Synthetic summary evaluation](evidence/ai-01-evaluation.md#evaluate-synthetic-round-summaries) ·
[Round evidence qualification](evidence/ai-11-round-report-qualification.md)

**Pending.** Identify an authorized non-fixture Round, record its evidence and processing
approvals, and exercise the full workflow with a real facilitator, including draft invalidation.
[Facilitator validation tasks](evidence/ai-11-round-report-qualification.md#validate-with-a-facilitator)
Qualify an actual production provider and verify its billing and metering before broader enablement.
Review sharing and export disclosures separately. Qualify Presentations, Surveys and Boards
before expanding the workflow to those reports.

### AI-12 Evidence to next session

**P1 proposal · M · Evidence gated · Learning evidence and product research.** From one eligible
unresolved concept, prepare an editable next-session warm-up from a pre-reviewed checkpoint or
suggest a follow-up draft where source evidence supports it. Show the paired count, a current
version reference, and what the proposed activity is intended to check. Evaluate the same task
against manual creation and the matched competitor workflow.

**Acceptance.** Each accepted follow-up can be traced to both the exact report snapshot and
approved source. The workflow preserves original accuracy/paired recovery definitions and
ordinary publish and participation controls. Implement real-data writes only after PM-03 or
equivalent observed demand and the applicable disclosure acceptance. R2-04 delayed-probe
qualification remains separate. [PM-03 and R2-04](product-market-delivery-plan-2026-12.md)

## Conditional expansion and rollout

### AI-13 Second provider and managed workspace profiles

**P2 · M · After AI-01–03 and measured need · Platform and partner engineering.** Qualify the
next provider for a demonstrated cost, quality, or managed regional requirement. Offer a
workspace choice among approved deployment profiles. Evaluate partner-managed credentials
only after isolation, audited rotation, spend ownership and support are established.

**Acceptance.** Prove exact model and processing region, input and retention policy match,
independent budgets, per-workspace secret isolation, and rollback. A fallback keeps the
workspace's approved data treatment and produces an auditable decision. Record why the second
route was added, including evidence from a pilot or contracted requirement.

### AI-14 Expanded document understanding

**P2 · M · After AI-05 and extraction evidence · Media and security.** Count missed work caused by
scans, diagrams, tables or source length. Qualify one narrow OCR or multimodal insertion when it
would materially improve the first draft. Make selected page images and extraction uncertainty
visible. Evaluate other file sources independently, including import compatibility and rights.

**Acceptance.** Verify page and section provenance, OCR fidelity on representative documents,
limits on bytes/pages and worker cost, private scans, cleanup, and inaccessible input recovery.
Protect existing small-document latency and keep an editable manual path.

### AI-15 Moderated response themes and Q&A assistance

**P2 · L · Purpose and privacy gated · Moderation, Boards, Surveys and privacy.** Validate one
bounded task first, such as labelling proposed groups from selected moderated Board ideas. Later
consider opt-in rewrite of a participant's own question, duplicate grouping, or drafting a private,
source-cited answer for host review. Approved free text requires purpose-specific notice,
eligibility, role and deletion review before evaluation on real submissions.

**Acceptance.** The facilitator previews changes with source links and can undo them. Official
vote counts, participant visibility, moderation decisions and anonymity rules come from normal
product controls. A report or group respects its applicable disclosure threshold. Edits and
deletion can remove stale suggestions. [Board decision research](competitor-backlog-2026-10-27.md#r2-08-board-priorities-into-documented-decisions)

### AI-16 Private live facilitator suggestions

**P2 · M · Research gated · Live experience and learning evidence.** In rehearsal, test one
recommendation from eligible aggregate state, such as suggesting a pre-approved recovery
card for a known misconception. Qualify a private host or Companion surface after observation.
Refresh or discard suggestions when the block, available evidence or authority changes.

**Acceptance.** A model delay, outage or stale cue leaves host commands, response acknowledgements,
scoring, timing and reveal on their normal path. The facilitator selects the approved next action.
No audience audio or individual submissions enter the pilot. [Recovery Loop evidence](runbooks/phase0-evidence-campaign.md)

### AI-17 Packaging and release qualification

**P1 pilot with later rollout · M · After AI-01, alongside AI-06 · Product, operations and legal.**
Test a clearly described generation allowance and show usage, cost controls and ways to continue
manually. Evaluate an optional allowance or governed provider profile before selecting a paid
offer. Run one unassisted facilitator cohort per selected workflow, with a manual baseline and
quality/cost thresholds agreed before collecting results.

**Acceptance.** The owner can explain what counts as a job, see an estimate before confirming, and
recover or retry a failed attempt. Validate creator acceptance, sustainable cost per accepted
artifact, provider terms, customer notice, deletion, support, accessibility and operational pause
on the exact candidate. Update Help and public claims only for qualified operations.
[PM-05](product-market-delivery-plan-2026-12.md#pm-05-test-the-offer-and-onboarding-message) ·
[Release readiness](runbooks/production-readiness.md)

## Visual creation and reusable templates

### AI-18 Editable visual composition

**P1 · M · After the AI-05 brief, alongside AI-06 and AI-07 · Design, accessibility, and
authoring.** Apply an existing experience preset and eligible scanned question images with alt
text to a Round. Compose Presentations from the model's typed plan with native layout roles and
editable sequence, comparison, and worked-example patterns. Additional Round visual blocks
require a separate contract, editor, and renderer change. Extend to Survey page hierarchy and
editable Board layouts as their adapters land. Use the destination's native preview components.

**Checkpoints.** Preview and apply one Round with an experience preset and a purposeful question
image. Add editable Presentation composition with a source-backed chart or diagram. Adapt the
small set of patterns for Survey and Board where their current contracts support them.

**Acceptance.** The Round preset, eligible media references, and alt text survive Apply and reopen
in the editor. Native Presentation content and labels are editable, and chart values reconcile with
the approved input. Check reading order, contrast, text fit at projector and mobile sizes, alt
text, and keyboard review. A scoped visual revision preserves accepted wording and interactions.
Compare time to a usable draft, visual rework, and preview failures with existing templates on the
same tasks. [Round draft contract](../packages/contracts/src/index.ts) · [Native Presentation composition](../apps/web/lib/presentation-designs.ts)

**Current progress.** In Create with AI, authors with Round Experiences enabled can choose
an existing preset during question proposal review. Presenter and participant rehearsal
use the selected preset with the reviewed questions. Apply saves that preset in the editable
Library draft. Retrying an unconfirmed save uses the same preset and receipt request.
Authors can also attach a scanned workspace image to a selected question, edit its alternative
text, and review it in rehearsal. Apply saves those images and descriptions with the questions.
The shared media scan and access checks run outside the AI generation path.
[Review and rehearse proposed questions](quick-start.md#try-local-round-brief-generation)

For Presentations, a selected complete comparison excerpt can supply an editable native bar
chart. Review shows the exact data and source. Separate approval saves the chart in a new draft or
inserts it into a saved draft alongside its slide. The original source reference remains private.
One local Qwen3 8B run selected a reviewed two-row comparison and produced an editable bar chart
with the exact values, 8.5 and 12. Representative data and languages still need evaluation.
[Prepare and review a chart](quick-start.md#generate-cited-presentation-slides-from-reviewed-sources)

Presentation review also offers an editable sequence diagram from an eligible numbered excerpt
cited by the slide. The preview shows the full excerpt and ordered steps. Saving copies those
steps and connections into the native slide and keeps the citation in private draft fields.
One local Qwen3 8B run cited an approved synthetic procedure and produced a publishable slide
with all three exact steps in order.
[Prepare and review a sequence diagram](quick-start.md#generate-cited-presentation-slides-from-reviewed-sources)

Survey review can now rehearse the selected questions and page breaks with the respondent
controls before saving. Idea Board review previews the participant starting view and the
private facilitator setup from the same selections used for draft creation.
[Survey and Idea Board previews](quick-start.md#create-a-survey-from-a-reviewed-brief)

Saved Idea Boards can open the native canvas template library to preview and attach a built-in
editable workshop layout. This completes the initial Board layout workflow for both
prompt-only and source-backed drafts.

**Pending.** Qualify Presentation charts and sequence diagrams, Survey previews, and Board
setup and canvas layouts on representative tasks, languages, and screens. Compare visual
usefulness and rework with existing templates.

### AI-19 Save and remix AI-assisted templates

**P1 · M · After the first accepted artifact workflow · Library, design, and permissions.** Save
an approved artifact design as a reusable private template with editable defaults and
placeholders. In Create chat, allow an approved starter to seed structure, visual style, or both.
Use the existing independent-draft pattern. Add organization publishing after curator permissions
and media reuse are supported for the chosen artifact.

**Acceptance.** A preview shows copied design elements and placeholders before save. Each remix
uses current authoring permissions and creates a new draft. Session history, responses, and
private evidence remain with their originating artifacts. Shared versions require a reviewer and
use the appropriate Library scope. Verify media ownership, permission changes, and retry without
duplicates. [Templates gallery](../apps/web/app/templates/page.tsx) · [Organization template work](workspace-experience-backlog-2026-11.md)

**Current progress.** An editor can review and save an immutable private template from a saved
Round, including an approved AI-generated draft. The snapshot keeps question structure, known
answers, linked rechecks, and the Round experience. Source citations, uploaded images, and
Recovery Pack provenance stay with the original. The author can preview, reuse, or remove a
template from My Round templates, linked from both Templates and Create with AI. Reuse creates an
independent editable draft with the reviewed title and description and uses zero AI jobs. Current
workspace and authoring permissions apply at creation, and exact retries recover a committed
draft. In Create with AI, the question-generation review also lets the author select structure,
visual style, or both from a saved template. Compatible structures include one to four
standalone scored single-choice questions, or a diagnostic and linked recheck with up to two
preceding practice questions. Each question retains its two to four answer slots through review,
rehearsal, editing, rewrite, and Apply. The template supplies the reviewed delivery settings
and native preset while the proposal supplies new questions. Private wording
and answer keys stay outside inference. The proposal uses the approved settings in rehearsal and
rechecks the owner-scoped template before provider dispatch and fresh Apply.
[Save and reuse a private Round template](quick-start.md#save-and-reuse-a-private-round-template) ·
[Review proposed Round questions](quick-start.md#review-proposed-round-questions)

One synthetic Qwen3 8B run on local Ollama generated three new questions with the
selected Campus preset, exact 20/35/45-second timers, 100/200/300 points, and the linked recheck.
The provider request and response passed the current application validators. A standalone
Qwen3 8B run also passed the validators with two and four choices, the approved timers,
points, confidence settings, and the Campus preset. Manual inspection found equivalent
fraction answers marked incorrect. Facilitator review of answer keys remains required.

Private Presentation templates use the same review and independent draft workflow. The
author can save and reuse the editable slide content, interactions, layout, preset, transition,
and reviewed image placements of a saved deck. The template omits notes, excerpts, and source or
AI provenance. The author can manage templates in My Presentation templates and reuse a reviewed
title and description without a provider job. The source revision is pinned when saving, and an
exact retry of a committed remix recovers the new draft. Save and remix each verify that the
placed images are available, scan-clean workspace assets. The private template and its remix
each retain the assets while they are referenced.
[Save and reuse a private Presentation template](quick-start.md#save-and-reuse-a-private-presentation-template)

The provider-backed Presentation review can preview a private template’s static slide design,
experience preset, transition, and eligible title and body frame positions on new drafts.
Authors can reuse style, layout, or both. Layout follows the original proposal slide order
and can place approved bar charts and sequence diagrams in a matching private template's
frames. Sequence diagrams reuse step frames and arrow attachment points when the number
of steps matches. Chart values, diagram labels, and citations come from the current approved
source. Slides without a matching layout use their standard frames. Fresh creation verifies the reviewed
digests against a single template snapshot under the current owner and workspace. Generation
uses the original approved brief and source inputs. An unavailable template keeps the slide
selections available for another review, and an exact retry recovers an already-created draft.
[Reuse a private Presentation template style](quick-start.md#reuse-a-private-presentation-template-style)
· [Reuse a private Presentation template layout](quick-start.md#reuse-a-private-presentation-template-layout)

The generated Presentation review can also reuse section grouping at matching visible
content positions. Authors can review the groups on their own or alongside style and layout.
Each group takes its title from its first selected slide and includes the approved polls
for its slides. Empty groups are omitted. The server checks the
reviewed grouping against the same owner-scoped template as the other options and preserves it
through an exact creation retry. Original section names stay outside the draft and generation.
[Reuse private Presentation template sections](quick-start.md#reuse-private-presentation-template-sections)

Generated Presentation drafts can reuse the timer from an eligible single-choice opinion poll.
A match requires the same original proposal slide position and choice count. The author reviews
the timer and approves the generated poll. Unmatched polls keep their standard timers.
The save verifies the owner-scoped timing reference and keeps it tied to the exact
retry. Template prompts and choices stay outside the provider request and new draft.
[Reuse private Presentation template poll timing](quick-start.md#reuse-private-presentation-template-poll-timing)

Create with AI can also reuse an eligible native image at a matching visible template
content position. The author separately approves an image for each selected proposal
slide and previews it in its saved frames. The private template supplies the image, alt text,
crop, and frame geometry. The reviewed proposal supplies the wording. This step happens after
generation. Fresh creation rechecks the pinned template, current authoring access, and selected
scan-clean images. Exact retries recover the committed draft after template removal.
[Reuse private Presentation template images](quick-start.md#reuse-private-presentation-template-images)

Private Survey templates support revision-bound review of a saved Survey, including a reviewed
AI draft. They retain editable polls, ratings, required settings, and page groupings. Templates
are scoped to their author and workspace. Remix creates a new unpublished Survey with fresh
question, option, and page IDs. The original keeps its publication, runs, responses, and AI
provenance. Reads and an exact committed retry continue when new creation is paused. Fresh paged
copies require the page writer. Conditional Surveys remain outside template reuse.
[Save and reuse a private Survey template](quick-start.md#save-and-reuse-a-private-survey-template)

In Create with AI, authors can preview a private Survey template's page grouping and required
settings on the first three positions of a provider-backed proposal. Approval stays tied to
original proposal positions and omits empty pages. Only the template's settings are used at
draft creation. Template wording stays outside inference and fresh creation rechecks the
reviewed structure under the current owner and workspace. An exact retry recovers the saved
draft after template removal.
[Reuse private Survey template settings](quick-start.md#reuse-private-survey-template-settings-in-create-with-ai)

Private Idea Board templates preserve the reviewed contribution prompt, workshop settings,
and facilitator notes from a retained Board, including a closed workshop. Reuse opens a new
editable draft with its own deadlines and an empty collection. Participant activity, provenance,
media, and the linked canvas stay with the original workshop. The new Board can attach a built-in
canvas layout through its normal authoring workflow.
[Save and reuse a private Idea Board template](quick-start.md#save-and-reuse-a-private-idea-board-template)

Create with AI can also preview and apply a private Idea Board template's participant identity
mode, moderation, and vote budget to a new provider-backed draft. The new Board uses the
approved prompt and facilitator notes from the current proposal. The template supplies only
settings and stays outside generation. Fresh creation verifies the reviewed settings in the
current author and workspace scope. Exact retries recover an existing draft after removal.
[Reuse private Idea Board template settings](quick-start.md#reuse-private-idea-board-template-settings-in-create-with-ai)

From an Idea Board, facilitators can preview eligible blank frames, stickies, and simple
shapes from one of their retained workshop canvases in the same workspace. The preview and
new editable canvas keep nested frames and connectors bound to copied objects. Attachments
have fresh object IDs and team visibility. Fresh attachment checks the reviewed source
revision and current access. The original wording, connector labels, media, and participant
activity stay with the source workshop. When the structured layout exceeds the size limit,
the facilitator can review and copy the eligible top-level shapes if they fit.
[Reuse a workshop canvas layout](quick-start.md#reuse-a-workshop-canvas-layout)

Eligible text-only Presentation layouts also support one explicitly marked text placeholder
per slide. Authors can fill an optional field in the generated slide review and see its
native frame and fit check before saving. The selected template snapshot determines which
slots can be filled. The author’s text is saved as an editable native text box alongside the
reviewed content and citations, without another provider job.
[Fill a template text placeholder](quick-start.md#fill-a-presentation-template-text-placeholder)

Extended Presentation proposals can reuse eligible layouts, text placeholders, sections,
poll timers, and images through the sixth visible template content position. All selections
follow the original proposal order. An author who reviewed the earlier three-position
preview can still create a draft using that exact review.
[Reuse a private Presentation template layout](quick-start.md#reuse-a-private-presentation-template-layout)

**Pending.** Qualify generated Round questions with facilitators and expand to additional
question types and longer sequences. Validate extended Presentation creation and template
reuse with facilitators.
Extend Presentation structure to other interaction types and settings and to layouts for branched
diagrams and other multi-object slides.
Qualify grouped and rotated workshop objects and connectors with loose ends before expanding
canvas reuse. Survey and Idea Board template pilots still need facilitator and participant
validation. Organization publishing depends on curator permissions and review for the chosen
format.

### AI-20 Generated illustrations and asset review

**P2 · M · After AI-18 and approval of the image operation · Media, design, and operations.** Offer
an optional cover or scenario illustration in an eligible Round, Presentation, or Canvas Board.
Use the workspace's approved image route. Preview a replacement, attribution or generation
provenance, and editable alt text. Save approved assets through the scoped media pipeline.

**Acceptance.** Text and interactions remain editable throughout. Each asset's authorization,
generation purpose, receipt, and retention are traceable. Verify failed and canceled renders,
safe retry, scoped media deletion, and draft usability when asset generation is delayed. Include
image spend and corrections in cost per accepted artifact. Compare usefulness and visual quality
against existing approved imagery on representative tasks. [Media workflow](quick-start.md#optional-enable-visual-presentation-import)

## Status at this planning checkpoint

The existing authoring and Presentation operations have a reproducible local AI-01 baseline.
AI-02 includes workspace settings, a compatible provider registry, synthetic qualification,
operator approval and revocation, versioned credential rotation, and an approved standby route.
Hosted qualification remains open. AI-03 has execution-attempt, token, and USD budgets, bounded
transport, provider usage settlement and reconciliation, observability, and the independent
pause. AI-04 covers keyed trusted-source submissions and shared receipts for Round and
Presentation creation, in-deck outline, text, and question queues, Recovery Pack creation, and
trusted-source insertion into existing Presentations. It also covers explicit cancellation of
trusted-source and in-deck jobs, plus explicit output language selection for trusted-source
checkpoints, in-deck outlines and discussion questions. Synthetic lifecycle tests cover expiry,
erasure and access changes across the shared queues. The local JSON Schema follow-up passed all
24 checkpoint and discussion cases across twelve languages. The later outline-only run passed
all twelve cases with exact source citations. The subsequent translation run preserved the
check-before-send rule in all twelve languages and passed four additional timing and permission
probes in assisted review. The Japanese wording follow-up passed three synthetic name and
document-type checks. The Italian and Portuguese follow-up preserved the shift lead
recipient in both card and paired-role probes. Spanish and Portuguese translations
use a one-field response schema on the qualified local route. Independent fluent
review, evidence relevance, broader translation fidelity and hosted release
qualification remain pending.
AI-05 has a prompt-only beta preview, revision-bound Round and starter review, and a development
Ollama pilot that produces editable Round briefs and cited summaries from selected excerpts.
The pilot runs initial and follow-up turns through the shared authoring job and usage ledgers.
My workspace Round and built-in starter metadata can inform either turn after per-turn review
and dispatch-time reauthorization. Beta authors can save the reviewed title and learning
objective to an editable Library Round draft.
AI-06 has local review, manual editing and per-turn AI rewriting of individual questions,
undo, rehearsal of the selected questions, and Apply into a new Library draft. Rewrite
quality and full Recovery Loop delivery and reporting qualification remain open.
AI-07 supports local provider generation for Presentations from a reviewed brief alone or with
cited Library Round and starter metadata or selected excerpts. Standard proposals contain up to
three slides. Extended proposals contain four to six. Creators can approve cited slides, opinion
polls, a source-backed bar chart, and an editable sequence diagram individually when creating a
draft or inserting into an existing one at a reviewed position. Citation quality and facilitator
and participant qualification remain pending.
AI-08 supports editable Survey creation with local provider generation from a reviewed brief
alone or with approved sources. Creators approve questions individually, group them when page
authoring is enabled, and preview the selected Survey using the respondent controls.
Multilingual question quality, facilitator and respondent validation, and rollout qualification
remain open.
AI-09 supports creation from a reviewed brief alone or with cited sources using the local
provider, with individually approved suggestions, a workshop preview, and editable private
facilitator notes. Facilitator qualification remains open.
AI-10 has cited contextual Help and workspace availability guidance. Contextual editing and
facilitator usability validation remain open. AI-11 has a synthetic summary evaluator, private
Round evidence approvals, cited draft review, versioned provider approval controls, and shared
metering. The pilot is restricted to one exact evidence revision and deployment. Real report
qualification, processing approval, facilitator validation, and production provider
qualification remain pending. Sharing and export have separate approval work.
AI-18 has Round presets and scanned question images, editable Presentation charts and sequence
diagrams from approved excerpts, a Survey respondent preview, and an Idea Board workshop
preview with editable canvas templates from the saved Board. Representative visual qualification
remains open.
AI-19 supports private Round, Presentation, Survey, and Idea Board template review, saving, reuse
into new drafts, and removal. Direct Presentation remix also keeps reviewed workspace image
placements in the editable draft.
The Round review in Create with AI can seed new proposals with eligible structure and style.
The Presentation review can apply a private template's eligible slide layouts, style,
section grouping, and poll timing to a new draft. Authors can also fill eligible text
placeholders and approve template images. The Survey review can apply a private template's
page grouping and required settings to generated questions. The Idea Board
review can apply participant identity, moderation, and vote settings to an approved
workshop proposal. Facilitators can also
preview and reuse eligible nested frames, shapes, and connectors from an owned workshop canvas.
AI-12–AI-17 and AI-20 cover evidence follow-up, expanded assistance, rollout, and generated
illustrations.
One synthetic English brief passed local Qwen3 8B validation for all three newly supported
prompt-only formats. Presentation returned three slides, Survey returned three questions, and
Idea Board returned seven suggestions. Earlier runs exposed factual claims, overlapping Survey
choices, and transport timeouts. One passing brief does not establish quality or latency across
languages or workspaces.

Hosted model approval, independent review, and measured facilitator outcomes remain pending.
