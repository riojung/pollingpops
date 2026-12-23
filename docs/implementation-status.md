# Phased delivery status

This repository implements the technical P0 baseline and the differentiated Recovery Loop through
the source-grounded authoring, self-paced follow-up, and institution-integration foundation. It
does not turn calendar, demand, legal, research, provider, certification, or production-observation
gates into software claims. `Polling Pops` is a working identity pending independent name and
trademark review.

## Staged implementation plan checkpoint

### Private Presentation Q&A transcript

The [P1 reporting backlog](slido-feature-gap-analysis-and-development-plan-2026-10.md#analytics-reports-and-portability)
adds a post-session workflow to the existing Presentation report. Workspace owners and editors
can review published and answered questions, page through older entries, and download the complete
eligible transcript where CSV export is enabled. The transcript excludes author fields, internal
moderation labels and nonpublic questions. It applies the existing five-public-question floor to
positive samples and distinguishes empty, withheld and inactive Q&A. The current creator session,
workspace role, retained report and Q&A sequence are checked before returning each page or export.

The transcript reads the stored scoped Q&A records directly. Public share links, insights and
summary exports use aggregate data.
[Facilitator guide](user-guide.md#review-presentation-qa-after-finish) · [API](api.md#private-presentation-qa-transcript)

Local verification passed 40 server tests, 42 focused web tests, and shared Memory and
PostgreSQL 18 conformance. Browser journeys in desktop Chromium and mobile WebKit verified private
report access, pagination, CSV download, accessibility checks and the Stage spotlight regression.

### Presentation Q&A stage spotlight

Merged in [PR #372](https://github.com/riojung/pollingpops/pull/372), the Presentation delivery
completes the E04/Q07 host-to-stage workflow alongside the Round spotlight in
[PR #368](https://github.com/riojung/pollingpops/pull/368). Hosts select a
published question in the moderated queue, replace it, or hide it to restore the current slide.
The dedicated Stage polls for the same selection in normal and Slide-only views. It receives
only the selected question ID and text and preserves open inline reveals on the covered slide.
Open host Q&A panels also poll for the selection and retain their loaded questions. The selection
clears on moderation, Q&A disablement, and finish. Participant Q&A uses its own event sequence.
[Facilitator guide](user-guide.md#collect-presentation-qa) · [Migration and rollback](runbooks/upgrade.md#presentation-qa-stage-spotlight)

The host-to-stage flow checks keyboard focus, host tab synchronization, Stage reload, slide-only
mode, a near-limit question, restoration of an open inline reveal, moderation, finish, and the
participant event sequence in desktop Chromium and mobile WebKit. Scoped API tests checked pass
revocation during a read and opt-in response compatibility. PostgreSQL 18 conformance verified
the selection lifecycle and existing Round spotlight behavior under the restricted runtime role.

### Round Q&A projector spotlight

The E04/Q07 Round spotlight gives hosts and cohosts a complete workflow in the existing Q&A queue.
Select a published question to show its text on the dedicated projector, replace it with another
question, or hide it to return to the Round. Separate projector tabs follow the same selection on
reload. The spotlight clears from the display when the question leaves Published, Q&A is disabled,
or the Round finishes. Participant screens and private moderation details retain their existing
views and access rules.
[Backlog scope](slido-feature-gap-analysis-and-development-plan-2026-10.md#qa-and-ideas-improvements)
· [Facilitator guide](user-guide.md#audience-qa) · [Migration and rollback](runbooks/upgrade.md#round-qa-projector-spotlight)

Local verification covered the full host-to-projector path in desktop Chromium and mobile WebKit,
plus the beta host drawer in Chromium. It checked keyboard focus, replace and hide actions,
projector reload, moderation, Round finish, and a scoped accessibility scan. The restricted
PostgreSQL 17 suite passed 200 tests, including concurrent moderation and stale hides. The API
tests verified host and cohost writes, presenter read-only access, revocation and disable/re-enable.

Review follow-up verified that retained Rounds deny access after host identity deletion and that an
in-flight GET or PATCH response omits the spotlight when the staff pass is revoked during the read.
Participant clients acknowledge spotlight events without fetching Q&A or interaction data during
normal delivery. Projector text fits a near-limit question at 1440 × 900 and remains readable with
vertical scrolling in smaller windows.

### R2-00 Recovery Loop comparison

The comparison protocol and scorecard merged in
[PR #329](https://github.com/riojung/pollingpops/pull/329) at `4aba391`.

The [comparison protocol](runbooks/phase0-evidence-campaign.md#wooclap-head-to-head-recovery-loop-test)
and [private scorecard](evidence/session-observation.md#wooclap-recovery-loop-comparison) are ready
for research-owner and independent review. The primary task uses matched, authored diagnostic
and recheck questions with a common response deadline. It measures first use from the first arm
of facilitators new to both tools and requires evidence from the current run. Separate optional
runs cover Wooclap's same-question revote and AI-generated follow-up.

The production beta build and Chromium Recovery Loop case passed for Kit A on the PR #328
baseline. A local production beta build and separate Kit B Chromium rehearsal passed on
`4aba391`. Five anonymous guests submitted high-confidence answers for each kit. Kit B's host
visibly locked its diagnostic and linked recheck about 30 seconds after the open command.
The report verified 0/5 correct on the diagnostic, 4/5 paired recoveries, and one unresolved
response for the concept.

On November 27, 2026, both Polling Pops kits passed the production beta Chromium preflight on
the `211655e5` baseline with five independent synthetic guests each. Both verified saved receipts
after reload, 0/5 correct diagnostic responses, 4/5 correct recheck responses, 4/5 paired recoveries,
and one unresolved response. The server recorded a 30-second response deadline and locked each
question 30.057–30.062 seconds after opening. The host view showed each lock 4–6 milliseconds
later. Recheck receipts appeared 5.154–5.201 seconds after opening.

The same build passed the standalone practice assignment and the Round, Presentation, and Survey
Session Summary publication, download, and revocation checks. Multi-site assignment and
assistive-technology observations remain pending.

On November 25, 2026, the live Wooclap Starter workspace showed 0 of 5 active questions used
before the rehearsal. Staff saved two synthetic events, each with two answer-keyed MCQs,
Certainty Check, 30-second timers, and host-controlled result display. Kit A's lobby showed
five anonymous guest connections. The smoke test submitted one high-confidence diagnostic
and recheck response per event. Both rechecks visibly closed in about 31 seconds from the host
open command. The live certainty view showed the confident wrong diagnostic answer, and the
Starter Grid placed both responses on one anonymous row in each event with 0/1 and 1/1 correct.

On November 27, 2026, the Wooclap Starter workspace showed 0 of 5 active questions used, and a
fresh synthetic Kit A copy reached the host lobby. The browser blocked opening the guest join
link during that attempt. Later live Wooclap runs exercised both kits with five scripted
responders per kit. The results view showed 0/5 correct on the diagnostic, 4/5 correct on the
recheck, and five responders with both answers in each kit.

| Kit | Correct diagnostic | Correct recheck | Paired responders | Observed recheck confirmation | Host-visible recheck closure |
| --- | ------------------ | --------------- | ----------------- | ----------------------------- | ---------------------------- |
| A   | 0/5                | 4/5             | 5/5               | 14.6 s after opening          | 31.8 s after opening         |
| B   | 0/5                | 4/5             | 5/5               | 7.9 s after opening           | 32.2 s after opening         |

Kit B's first diagnostic attempt needed a retry because the initial submissions did not register
through the certainty confirmation step. The results view retained five earlier guest rows
without responses. Kit B therefore had ten guest records and five responders in the paired
analysis.

Wooclap preflight verification remains pending for both kits. The private preflight record still
needs evidence that the closed diagnostic distribution was visible before reveal, along with
saved response receipts, per-guest recheck submission timing, and available certainty evidence
for all five responders in each kit.

Independent review of the matched kits and protocol, the observed facilitator comparison, and
reconciliation of scored attempts are pending. The Phase 0 decision also requires the frozen
campaign cohort, reviewed real sessions, and accepted usability evidence.
[R2-00 backlog item](competitor-backlog-2026-10-27.md#r2-00-establish-demand-and-select-the-next-increment)

On the PR #329 merge, scanner freshness and API/dependency smoke passed. Browser media smoke
failed and remains a release-readiness follow-up.
[PR #329 production smoke](https://github.com/riojung/pollingpops/actions/runs/45662651009)

### Session Summary recovery and learning-sequence rehearsal

Merged in [PR #328](https://github.com/riojung/pollingpops/pull/328) at `47781fb`.

The WX-11 update gives Round, Presentation and Survey reports a way to retry failed
Session Summary availability checks. The dialog loads preview and link history independently.
Creators can retry either read while retaining the preview and draft notes when link history
fails. Authority and source changes discard stale responses. The retry controls use read
requests and the existing share commands keep their exact-request behavior.

The WX-13 [development lab](learning-sequence-privacy-design.md#synthetic-browser-rehearsal)
compares an ordered checklist with independently opened activities over the same synthetic
Presentation reading and practice. The lab uses pinned fixtures and tab-local state. Real
assignment handoffs, shared-browser storage and partner observations remain pending.

The production beta build and 94 focused tests passed. The initial eight Summary browser cases
covered failed-read recovery, keyboard focus, and publication, download and revocation across
Round, Presentation and Survey. The review follow-up passed eight browser cases for the
sharing pause and keyboard link refresh. A Next development browser case observed Strict Mode
abort and restart both Summary reads, then verified that the preview and link list loaded.

The lab passed 12 browser cases covering keyboard navigation, 320px reflow and automated
accessibility, interrupted access, and tab-local state. Its development route returned 404
in the production beta server.

The production smoke workflow verifies the active ClamAV signature database through the API
scanner metric before testing uploads. Seven simulated startup scenarios passed. On the exact
PR #328 merge, the main run passed the scanner freshness step and API and dependency smoke.
The later Browser media smoke step failed, so the full production smoke is still open.
[PR #328 main production smoke run](https://github.com/riojung/pollingpops/actions/runs/45641356978)

### WX-04 collection review status

Merged in [PR #325](https://github.com/riojung/pollingpops/pull/325) at `2956341`.

The read-only `collection-status` command validates the current packet and every decision before
reporting progress for one of the four template collections. It lists pending entries and change
requests with their item IDs and links into the original `review.html`. Both the report and review
navigation use the same collection membership. Human editorial and native-language acceptance
remain pending. See the [reviewer workflow](evidence/native-language-review.md#check-one-collections-progress).

All 43 localization review tests passed. Fresh CLI exports for all ten locales each reported
17 pending Event feedback entries. The Korean full-packet check still reported 804 pending
entries and exited with status 2. Script type checks, lint and formatting passed.

### WX-11 Source assistance availability recovery

Merged in [PR #324](https://github.com/riojung/pollingpops/pull/324) at `16f26c8`.
The shared Source assistance panel gives Round and Presentation creators, including those
inserting into an existing Presentation, and Recovery Pack creators a **Retry availability**
action. It reads current provider, file-scanner and monthly allowance status independently
of proposal history. A failed check leaves saved proposals available for review and blocks
new generation until a successful check. A provider or allowance rejection invalidates the
status used for submission and preserves the pasted text or selected file. The next status
read determines the appropriate guidance, since a file-scanner error can use the same code
as a missing provider. Retry only reads availability and never resends the source. A pending
history request after an accepted submission does not block availability recovery.

The existing Presentation insertion dialog retains pasted text across same-workspace locale
and permission changes while the dialog stays open. If a submission was accepted during a
permission change, the panel shows the saved proposal and refreshes its allowance and history.
A change of workspace or creator starts a new panel. The availability guidance is available
in all ten locales. Native-language acceptance remains pending.

Local verification passed 112 focused tests, the production beta build, and 16 browser cases
across desktop Chromium and Firefox, mobile Chromium, and mobile WebKit. Browser coverage
includes retry while history is pending, accepted proposals across permission changes, source
and import draft creation, locale changes, and job adoption during a concurrent Recovery Pack
action.

### WX-04 collection review navigation

Merged in [PR #323](https://github.com/riojung/pollingpops/pull/323) at `7d832fa`.
The [native-language packet](evidence/native-language-review.md#review-the-four-template-collections)
now links directly to existing reviewer items for Team meetings, Training and onboarding,
Workshops, and Event feedback. The four sections cover 20 format-qualified templates and
62 existing items, including the separate Event experience Round and Survey guides.
Review links name their destination in the screen reader's links list, and return links move
keyboard focus to the named collection or template. The full 804-item packet and decision
checker retain their scope. Human editorial and native-language acceptance remain pending for
all four collections.

All 41 localization review tests and the script type check passed. Ten local packets at
baseline `2d57437` with the navigation changes bound to their source files validated with
804 pending decisions each. The Korean packet passed checks for 63 distinct navigation names,
keyboard return to the collection and both Event experience template headings, and reflow
at 1280px and 320px in Chromium and 320px in WebKit.
Long item context keys exposed narrow-screen overflow during the first check. The regenerated
packets wrap those keys.

### WX-11 Presentation provider setup explanations

Merged in [PR #322](https://github.com/riojung/pollingpops/pull/322) at `2d57437`.
Presentation Text assistance and Question suggestions explain when new requests need an
approved provider. Both dialogs point to the deployment operator and the equivalent manual
editing task. The notice follows a disabled status, a generation preflight that finds the
provider unavailable, or a definitive `AUTHORING_DISABLED` rejection. Manual guidance appears
when editing is available. Question suggestions names the editor's localized Add question
command and the free question starters. Retrying availability reads the current status.
A pending submit preflight cannot replace the status of a reopened dialog. Existing proposal
review, exact-request recovery, and the separate allowance and active-job explanations still
apply. Both notices are available in all ten locales. Native-language acceptance remains pending.

Local verification passed 187 focused tests, the production beta build, and eight browser cases
across desktop Chromium and Firefox, mobile Chromium, and mobile WebKit. The text fixture now
opens Writing assistance before clicking Rewrite text. Mobile WebKit passed in isolation after
the combined run failed during page setup and sign-in.

The review follow-up passed 244 focused tests, including both reopen races and the localized
command label. The production beta build passed again. A stronger availability retry
assertion passed in desktop and mobile Chromium by waiting for the refreshed allowance.

### WX-06 conditional Survey disclosure review preparation

The [review brief](survey-branching-disclosure-review.md) merged in
[PR #321](https://github.com/riojung/pollingpops/pull/321) at `9b04ac8`. It records the product
and privacy decisions needed for C3. A synthetic replay demonstrates when answer variation
withholds the entire result, including two runs with 210 submissions that produce different outcomes.
The current API boundary check covers direct results, summary previews, fresh shares and all
download formats, including a selected-question image. C3 frozen results, C4 sharing and export
qualification, and B3 condition authoring remain pending.

### WX-13 ordered learning sequence identity and privacy

The [learner identity and privacy design](learning-sequence-privacy-design.md) merged in
[PR #320](https://github.com/riojung/pollingpops/pull/320) at `0b21465`. It proposes a
browser-local checklist for pinned Presentation reading and untimed choice practice. Each
assignment retains independent access, attempts, resume, and reporting. The first candidate
keeps sequence progress self-marked and on the learner's browser. The evaluation compares the
ordered checklist with separately shared links and specifies expiry, source and assignment
withdrawal, and accessible resume, skip, and retry.

Focused checks on the existing assignment flows passed (21 server and 11 web tests).
`pnpm research:check` reported the Phase 0 gate pending. Product, learning delivery,
privacy and security acceptance, accessibility qualification, and observed partner evidence
remain open before runtime selection.

### WX-12 first integration provider evaluation

The [integration evaluation](integration-provider-evaluation.md) merged in
[PR #319](https://github.com/riojung/pollingpops/pull/319) at `0179deb`. It recommends Microsoft
PowerPoint desktop for the first feasibility test with a live in-slide display, explicit browser
controls, and guest QR/link fallback for an existing Presentation room.
Managed Office validation and paying-partner evidence remain pending before production selection.

### WX-08 fixed-budget allocation discovery

The [allocation workflow protocol](allocation-workflow-discovery.md) merged in
[PR #318](https://github.com/riojung/pollingpops/pull/318) at `871a646` and defines a synthetic
100-point task, comparisons against ranking and Board voting, and evidence criteria
for a recurring decision that depends on each participant's fixed-budget tradeoffs. Partner
observation and surface selection remain pending before runtime work.

### WX-14 organization template collection curator design

The [curator design](organization-template-curator-design.md) merged in
[PR #317](https://github.com/riojung/pollingpops/pull/317) at `7153684` and proposes an
owner-appointed grant for organization-wide template collections. It keeps publication preview
and copy under the existing Library authority and defines revocation, scoped discovery, and
audit. Product, organization access, and security acceptance remain open before runtime work.

### WX-10 Round report comparison disclosure design

The [report comparison design](report-comparison-disclosure-design.md) merged in
[PR #316](https://github.com/riojung/pollingpops/pull/316) at `a7f3975` and proposes a private
initial-accuracy view for two finished deliveries of the same published Round. It
defines collection-window evidence, withholding in the comparison view, and source withdrawal.
Product acceptance of the narrower milestone, learning-evidence acceptance, and a privacy
decision across existing report surfaces remain open before runtime work.

### WX-09 moderator-only Q&A pass design

The [moderator pass design](moderator-pass-design.md) merged in
[PR #315](https://github.com/riojung/pollingpops/pull/315) at `3f573ce` and proposes a scoped pass
for Live Presentation Q&A with explicit queue actions, immediate server-side invalidation,
and transactional audit. It records qualification for both the new credential and the
isolated queue. Product, security, and privacy acceptance remain open before runtime work.

### WX-07 recurring check-ins discovery, November 23, 2026

The [eligibility and disclosure design](recurring-check-ins-design.md) merged in
[PR #314](https://github.com/riojung/pollingpops/pull/314) at `00119a7` and proposes
manually opened, rating-only check-ins. It separates per-run credential limits, collection,
disclosure and retention, and records synthetic qualification cases. Product and human privacy
acceptance remain open before runtime selection.

### WX-04 Event feedback template collection, November 23, 2026

Merged through PR #313 at `0877465`. Templates groups five
existing originals for live and self-paced feedback, a facilitated demo, and a content-only
event talk. The Event experience Round and Survey show distinct facilitator guides and use
their existing type-specific copy workflows. The [editorial record](evidence/event-feedback-editorial-review-2026-11.md)
tracks verification and pending human editorial and native-language acceptance.

### WX-04 Workshops template collection, November 23, 2026

Merged through PR #312 at `61d1094`. The Templates collection groups
five existing originals for setting expectations, practising a skill, or planning a later session.
It includes two Rounds, a facilitated Presentation, a worked-example Presentation, and a
learning-needs Survey. Preview and independent draft creation use the existing workflows.
The [editorial record](evidence/workshops-editorial-review-2026-11.md) documents the localized
facilitator guides, verification and pending human acceptance.

### WX-04 Training and onboarding template collection, November 23, 2026

Merged through PR #311 at `01e9765`. Templates groups
the New-hire knowledge check and Feedback skills Rounds, the Training and recovery and Welcome
and first steps Presentations, and the First-month onboarding Survey. Creators can preview each
original with facilitator guidance and make an independent draft through the existing copy paths.
The [editorial record](evidence/training-onboarding-editorial-review-2026-11.md) tracks the original
content, checks and pending human and native-language review.

### Round staff availability explanations, November 23, 2026

Merged through PR #310 at `70b7e60`. Round hosts see whether
cohosting is unavailable because of saved Round coverage, operator policy, or a plan limitation.
Secure embed setup shows the missing HTTPS origin requirement before an issuance attempt.
Existing credentials remain revocable when availability is unknown. See the
[workspace backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### Board launch availability explanations, November 23, 2026

Merged through PR #309 at `03bbb7e`. The Boards library, creation
chooser and Workshop controls explain an operational launch pause or an inactive organization or
workspace using the existing authorization and launch policy. See the
[workspace backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### Board creation availability explanations, November 22, 2026

Merged through PR #308 at `db9c48a`. Board creation displays
workspace feature-policy reasons for Team Canvas and Workshop options in the library and chooser
using the effective decisions already enforced by the creation routes. See the
[workspace backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### Presentation navigator resize landmark, November 22, 2026

Merged through PR #307 at `c1aa6c4`. The desktop resize control sits within the existing
Presentation map landmark and retains pointer, keyboard, and local width preference behavior. See the
[workspace backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### Presentation visual import availability explanations, November 22, 2026

Merged through PR #306 at `9e045a1`. Presentation authors
see the reason for a confirmed upload restriction and can retry a failed availability check in
the dialog. Existing conversion review and exact acknowledgement recovery use the same routes.
See the [workspace backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### Checkpoint-set export availability explanations, November 22, 2026

Merged through PR #305 at `00a8932`. The current and classic
Rounds dashboards explain whether the workspace plan or operator policy blocks JSON, CSV and QTI
exports. Export requests use the same grant and return a scoped denial if access changes. See the
[workspace backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### LTI registration availability explanations, November 22, 2026

Merged through PR #304 at `b2f3b31`. Workspace Settings
explains whether institution policy, deployment configuration, or the absence of an active
learning-platform registration blocks LTI. The matched owner-only registration read supplies
the status. See the
[workspace backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### Source-assisted authoring upload availability

Merged through PR #303 at `362be9b`. The authoring form
identifies deployments where the provider is enabled but file scanning is unconfigured. It
explains the unavailable upload option and keeps pasted text available. See the
[workspace backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### Live Presentation launch availability reasons

Merged through PR #302 at `977f074`. Live Presentation setup explains whether deployment
rollout settings or explicit feature policy
blocks a launch under the selected funding option. The current workspace and event credit reads
provide the respective decisions. Both messages are localized in all ten catalogs. See the
[workspace backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### Retained Round report export availability reasons

Merged through PR #301 at `77232f8`. Manage data
and Conversation explain export restrictions using the applicable saved room coverage or current
workspace decision. The report and transcript download routes resolve the same grant. See the
[workspace backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### Workspace CSV export availability reasons, November 21, 2026

Merged through PR #300 at `0c36c94`. Plan and usage explains the effective workspace CSV export
grant using a plan limit, operator policy or generic unavailable message. The two reasons are
localized in all ten account catalogs. See the
[workspace backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### Live-brand save availability reasons

Merged through PR #299 at `23c74a5`. Appearance
uses the effective brand save grant and the reason returned by the same theme response. After
a denial, workspace managers can check save access again in Appearance and keep their preview
edits. A denial that arrives on another Settings tab clears there when the user returns to
Appearance. The availability and recovery messages are localized in all ten catalogs. See the
[workspace backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### Checkpoint-set import availability reasons

Merged through PR #298 at `9d4706d`.
Create and Dashboard use an optional server-supplied reason for unavailable checkpoint-set import.
Preview and confirmation denials carry the current reason. The plan and operator policy messages
are localized in all ten locale catalogs, with a generic fallback for missing or unfamiliar
reasons. See the [workspace backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### Checkpoint-set import availability, November 20, 2026

Merged through PR #297 at `68d24f1`. Creator and
legacy import use the effective portability entitlement to explain unavailable access. The ten
locale catalogs display the same availability message if the server rejects preview or
confirmation, and the API retains `402 ENTITLEMENT_LIMIT`. The existing import permission and
receipt behavior still govern new creation and exact retries. See the
[workspace backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### Independent settings-section recovery, November 20, 2026

WX-11F merged through PR #296 at `68b8716` and keeps Workspace settings usable when a People or LTI
registration read is pending or unavailable. Each section can retry its read in place. A successful
member change can also recover from a failed list refresh through the same retry. Required account
data and the initial authority check still gate the page. See the
[settings recovery record](workspace-settings-recovery.md#independent-section-recovery).

### Capability availability copy, November 20, 2026

WX-11E merged through PR #295 at `b6e1770` and clarifies CSV export, live-brand saving and
billing access in Workspace settings. The labels follow effective availability and appear in all
ten configured locales. Export and branding rejections describe availability for the current
workspace or room. Focused tests cover a Free workspace with CSV export enabled, a Pro
workspace with exports and branding disabled, and Community and hosted billing states.
See the [delivery backlog](workspace-experience-backlog-2026-11.md#wx-11-consistent-surfaces-and-commercial-explanations).

### Library recovery and keyboard continuity, November 20, 2026

WX-11D merged through PR #294 at `2f5782d` and keeps failed-page Retry below retained All content rows
and gives pagination a stable named footer through pending, error and final-page completion.
Initial Retry focuses the results region; toolbar and no-match Clear filters focus search and center it in view.
Synchronous focus handoff avoids reclaiming deliberately moved focus when a request completes.
Instant nearest scrolling keeps the footer visible only while it retains focus under the same query/authority.

The existing pager, exact totals versus loaded counts, cursor recovery, authority fences and shared
actions remain. No server, contract, database or grant change is introduced. See the
[scope and acceptance record](library-recovery-focus.md). Sessions, Results and Workspace
initialization merged in PRs #291–293. Availability copy merged in PR #295.

The final full repository check passes, including 6,491 web tests, all application builds and
compiled startup. All 88 focused tests and 12 browser cases pass across desktop/mobile Chromium
and mobile WebKit, with visible focus, scoped axe/reflow, appearance and shared-permission coverage.

### Workspace settings initialization and recovery, November 20, 2026

WX-11C merged through PR #293 at `223095c` and adds an explicit loading/unavailable/ready boundary
to the account route. A complete set of current required GETs commits together before settings
navigation or account-dependent forms render. Failed reads cannot masquerade as personal-account
defaults, empty membership or absent institution setup. Retry repeats reads only and preserves
hash selection, with abort/generation guards and deliberate keyboard-focus handoff.

Authority-first loading preserves signed-in personal-account fallback and the sign-in return path;
peripheral 401 and transient failures stay recoverable. Permission helpers, owner restrictions,
organization license exclusions, payment paths, mutations and confirmations remain unchanged.
See the [scope, trade-offs and acceptance record](workspace-settings-recovery.md). WX-11F
adds independent subsection recovery through PR #296.

### Results workspace recovery and keyboard continuity, November 19, 2026

WX-11B merged through PR #292 at `6e85bcf` and improves the existing Results overview across Rounds,
Practice, Presentations and Surveys. Failed first reads no longer imply a successful zero count;
filtered empty states foreground Clear filters rather than suggesting no history exists. Reset
returns focus to the typed search input, and Retry hands focus to a stable named busy panel.
Static placeholders preserve layout while trusted retained rows and lower-bound counts keep
their existing meaning. Native date fields fit their own filter columns at 320px.

No report calculation, disclosure rule, grant, endpoint, Pack attribution or evidence destination
changes. See the [Results scope and acceptance record](results-workspace-polish.md). WX-11C Workspace
initialization and recovery and WX-11D Library recovery merged in PRs #293–294. Independent
subsection recovery and authoritative capability explanations remain pending. Survey C3/C4/B3
remain pending privacy acceptance.

### Sessions workspace recovery and action hierarchy, November 19, 2026

WX-11A merged through PR #291 at `26f7a8c` and adds initial-history Retry, filtered-empty Clear
filters with search focus, explicit loading states and one dominant permitted action per session
card. Active Rounds and Presentations foreground Resume; reports remain secondary there and
lead retained history. Existing Survey sharing/results permissions, counts, query/pagination
semantics, destinations, credentials and deletion confirmation remain unchanged.

The selected work is limited to Sessions and reuses existing localized copy and interface tokens.
See the [scope and acceptance record](sessions-workspace-polish.md). WX-11B Results is merged;
WX-11C Workspace initialization and recovery and WX-11D Library recovery merged in PRs #293–294.
Survey C3/C4/B3 remain pending privacy acceptance.

### Conditional Survey disclosure controls, November 19, 2026

WX-06C2 merged through PR #290 at `d6f3fd3` and adds an isolated whole-report disclosure
candidate. Its proposed aggregate-v4/source-v4 contract releases a closed report only when
every complete joint contribution pattern has at least five finalized submissions. Any rare
pattern withholds the whole report, including its total. C1's suppressed-only aggregate-v3
contract and all existing runtime/writer paths stay unchanged.

The automated bound covers Boolean cohorts over the report's fixed contribution predicates.
It does not establish differential privacy, verified-person anonymity, protection against
known-answer/status-oracle attacks or safety across multiple releases. Utility costs, remaining
human privacy acceptance and C3/C4's required single immutable outcome/withdrawal protocol are
recorded in the [C2 policy qualification](survey-branching-disclosure-policy.md). No live report
or conditional authoring grant is enabled by this candidate.

### Conditional Survey reporting foundation, November 19, 2026

WX-06C1 merged through PR #289 at `01df23d` and adds an isolated proposed aggregate-v3
contract for source content v4, internal finalized-response counting, and a strict withheld-only
projection. Eligible, answered, eligible-unanswered and logic-skipped counts form explicit
partitions. Coverage uses eligible submissions; answer distributions use answered respondents.
Finalized rows are normalized and validated without silently dropping hidden or invalid answers.

The public proposal contains no counts, distributions or respondent paths, even after closure or
above five submissions. Adversarial qualification fixtures demonstrate direct, complementary,
nested and overlapping-cohort risks; historical aggregate-v2 bytes stay unchanged. No runtime
results, summary/export path, new writer or feature grant is enabled. C2 disclosure qualification,
C3 result readers and C4 summaries/exports/lifecycle remain prerequisites for B3 authoring.
See the [counting and privacy record](survey-branching-results.md).

### Public product website, November 19, 2026

The public-site increment merged through PR #288 at `ce79b19` and replaces the large
homepage join card with product discovery and local illustrative interactions. A compact
seven-digit Join form remains in the navigation. Ten feature pages, four use-case pages,
nine original public examples and six guides describe current capabilities with availability,
privacy and evidence boundaries. Public routes bypass creator-session checks; template use
still requires the existing authenticated workflow. Light/dark/System appearance and localized
navigation reuse existing controls. New long-form editorial copy is explicitly English.
See the [research, claim matrix and follow-up scope](public-product-experience-2026-11.md).
Commercial/legal qualification, native-language acceptance and observed usability remain open.

### Workspace experience: current position, November 23, 2026

The selected P1 deliveries in WX-01–05 are merged, including Home/start/resume, template discovery
and preview/use, All content Library, all four named curated collections, and creation navigation,
import preview and durable Round starter-copy recovery.
Survey ordered-page readers (WX-06A1, PR #284) and
opt-in page authoring (WX-06A2, PR #285 at `4dcefcc`) are also merged. The default-off `surveyPages`
capability preserves existing v2 creation and published links; enabling it remains an explicit
operator policy decision.

WX-06B1 merged through PR #286 at `f08ccbd`, following the owner's earlier single-choice
**page visibility** decision. B2 merged through PR #287 at `ed011d0` and adds
v1–4 frozen-content/storage readers, reader negotiation, eligible-page navigation, cascading
answer removal, revision-safe replacement saves/retries/resume, and retained read-only inspection.
Migration 118 expands four version checks only. Mutation schemas and effective writers remain
v1–3; conditional publication, launch, Library sharing and copies stay disabled. V4 results,
summaries and derived exports remain unavailable. C1 counting/withheld contracts are merged;
C2's candidate disclosure policy is merged with human privacy acceptance open. C3/C4 runtime
results/export integration and lifecycle qualification must precede
B3 condition authoring and its explicit grant. Existing lifecycle/RLS/privacy guarantees
and historical request hashes remain unchanged.
See the [conditional-page decisions](survey-branching.md) and
[complete delivery backlog](workspace-experience-backlog-2026-11.md).

WX-07–10 and WX-12–14 remain scoped work. WX-11A–F merged through PR #296. Checkpoint-set import
availability copy merged in PR #297, import reasons in PR #298, live-brand save reasons in PR #299
and workspace CSV export reasons in PR #300. Retained Round report export reasons merged in
PR #301, live Presentation launch availability reasons in PR #302 and source upload availability
in PR #303. LTI availability explanations merged in PR #304 and checkpoint-set export reasons in
PR #305. Visual import explanations merged in PR #306 and the navigator resize landmark fix in
PR #307. Board creation feature-policy explanations merged in PR #308. Operational and organization
Board launch explanations merged in PR #309. Round staff availability merged in PR #310,
completing the named WX-11 software scope. Native-language acceptance remains pending.
Recurring check-ins and the browser-local learning sequence proposal need product and privacy
acceptance. The moderator pass design needs product, security, and privacy acceptance.
Round report comparison needs product, learning-evidence, and disclosure acceptance.
The curator design for organization collections needs product, organization access, and
security acceptance. Native integrations need managed-device feasibility and partner
evidence for the recommended PowerPoint candidate.
Code completion does not advance the release-readiness ledger or human/native-language acceptance.

### WX-04 Team meetings template collection

The selected increment, merged through PR #273, groups five existing originals:
two Rounds, two Presentations and one follow-up Survey. Collection selection survives format
changes and browser navigation; existing catalogs, previews and independent-copy factories remain
the source of content and actions. The two Rounds now have four opinion questions each, and the
four-item collaboration Survey has an optional context item. Guides add audience/time estimates,
preparation, interpretation limits and practical follow-up. Opinion choices remain unscored and
include neutral alternatives.

Ten-locale seed content and complete collection guides enter source-bound review packets.
The [editorial record](evidence/team-meetings-editorial-review-2026-11.md) distinguishes automated
content/code checks from pending human editorial and native-language acceptance. No migration,
publication-format change, dependency, new asset or customer-outcome claim is introduced.
WX-05 creation/source-intake checkpoints A/B/C are merged through PRs #281–283.

### WX-03 All content Library discovery

WX-01 and WX-02 merged in PR #271. WX-03 merged in PR #272 at `edac7b6` and
adds All content across Rounds, Presentations and Surveys for workspace, organization and direct
sharing scopes. Search/filter/sort work on authorized server metadata before pagination; exact
result totals remain distinct from loaded rows. Existing explicit content-type management links
keep their grid/list, folder, favorite and bulk-action workflows.

The workspace query uses a metadata UNION and stable keysets under current workspace/user authority
and forced PostgreSQL RLS. Shared queries reuse current membership, source and publication grants;
optional facets are explicitly requested so strict older clients retain their original response.
Migration113 adds indexes; forward migration114 makes their lowercase title keys canonical.
No publication format, response format, sharing grant or participant
identity model changes. Cursor boundaries do not grant access or imply a retained collection snapshot.

The [Library discovery reference](library-discovery.md) records filtering/count semantics,
compatibility, deployment prerequisites and qualification. The selected WX-04 editorial collection
and WX-05 creation/source-intake checkpoints are merged; later work is tracked in the
[workspace backlog](workspace-experience-backlog-2026-11.md).

### Workspace start and template reuse November 17, 2026

The `codex/workspace-experience-foundation` slice follows the product owner's Wayground/Mentimeter
benchmark request. Home foregrounds active sessions, concise creation/template destinations and
existing work before secondary evidence. The scoped first-session checklist remains available in
a small disclosure; existing summary authorization, sample labels and canonical actions remain.

Templates is a direct core navigation destination. Format query links, browser history and the
legacy Designs hash select the appropriate catalog. Empty Library states link to the matching
format. Round/Survey catalog browsing pairs summaries with substantial read-only previews and an
explicit independent-copy action; compact card/dialog callers and specialized Presentation previews
remain supported. Actor/workspace/language/rights changes fence stale content and copy navigation.

The [benchmark](workspace-experience-benchmark-2026-11.md) distinguishes public marketing,
help-documented behavior, supplied screenshot observations and actual repository capability.
The [delivery backlog](workspace-experience-backlog-2026-11.md) scopes fourteen increments and
reuses existing IDEA/R2 parents. Larger Survey, recurrence, response-format, comparison and native
integration candidates are not implemented by this first slice. Local verification is recorded in
the workspace implementation notes; commercial/public release gates remain separate.

### Expanded presentation designs and full application November 13, 2026

The `codex/presentation-expanded-designs` iteration grows the visual library from eight to
30 original collections, with 240 coordinated editable layouts. The 22 additions cover
business strategy, reporting, marketing, roadmaps, technology, research, education, creative
work, wellbeing, sustainability and community presentations. Ten discovery categories now
include Corporate, Creative, Academic, Nature, Playful and Geometric alongside the four
existing visual styles. Collections can belong to more than one useful category.

Eight further Canva sets were inspected at cover and interior level. Their abstract product
patterns inform original native compositions; competitor artwork and assets are not bundled.
All 30 collections have distinct example narratives in the existing ten languages, providing
300 localized decks and 2,400 publication-valid layout recipes. The original eight recipes
retain their compositions and identifiers.

Applying a design to an existing presentation now defaults to **Full design**: authored
content moves into the collection's actual composition, with new artwork and typography.
**Colors and fonts** explicitly retains the previous style-only behavior. Preview and commit
use the same transformation; apply remains one undo/autosave transaction. Content, meaningful
object IDs, rich text, notes, citations, motion and activities are preserved. Imported canvases,
connected diagrams, grouped/interactive/rotated content, or layouts that cannot fit safely retain
their geometry and show a clear notice. The base-color theme control identifies collection
palettes as **From presentation design**; explicit base-color overrides keep the applied layout.

The gallery initially shows twelve covers, searches the full catalog and reveals twelve more
on demand with keyboard focus on the first new collection. Eight-slide preview decks are built
when opened, avoiding eager construction of all 240 scenes. Typed composition modules and the
shared composer allow additions without a new contract, migration, subscription or dependency.

Validation: `VITEST_MAX_WORKERS=1 pnpm check` passes with 8,941 tests and 526 existing
opt-in skips, including formatting, lint, types, all four production build tasks and compiled
server startup. All 245 focused tests and 4,913 web tests pass. Eight targeted production browser
checks pass across desktop Chromium/Firefox and phone Chromium/WebKit, including repeat
application, font changes, retained text layout, preview/apply/undo/reload and base-color overrides.
The initial complete-catalog browser qualification passed 24 journeys and 960 rendered layout
checks with no text overflow. The 64 original layout object arrays remain byte-identical to `d82eeab`.
Captures and receipts are under `artifacts/presentation-expanded-designs/`; the final repository
checkpoint is `pre-pr-qualification.json`.

Review corrections preserve page markers when moving between footer and header designs,
including after an intervening font/style change. Full design retains the original slide geometry
when text still cannot fit at the minimum size; the preview discloses that fallback.

The [additional-template benchmark and original briefs](evidence/presentation-expanded-designs-2026-11.md)
record inspected sources and scope. Local automated validation does not advance hosted,
native-language human review or physical-device acceptance gates.

### Authored presentation collections November 13, 2026

The `codex/presentation-designed-collections` iteration replaces the initial design recipes
with eight original, coordinated visual collections and 64 native layouts. Nine individually
inspected Canva sets informed the design benchmark; covers and one interior from each were
reviewed, without copying their assets or claiming a verified popularity ranking.

Studio, Editorial, Midnight, Blueprint, Terracotta, Signal, Monograph and Canvas now have
family-specific compositions, typography, decorative geometry, palettes and localized example
headlines. Business proposals, brand stories, startup pitches, project plans, wellbeing workshops,
creative briefs, portfolios and team workshops have distinct visual identities. The compact
gallery emphasizes covers and purposes; full-size preview and a scrollable layout strip expose
each coordinated set. Existing style application preserves authored content and geometry.

Bounded named palettes, text typography and decorative-shape appearance opt into scene 9 and
document 18. Migration 108 adds database validation for the new fields and version floors;
older migrations and stored presentation bytes remain unchanged. Native, ordinary and activity
views, public sharing and static exports retain the palette. Text and geometry stay editable;
image areas are clearly labeled placeholders rather than unlicensed stock imagery.
Switching the collection font clears only conflicting text-font overrides; other typography,
content and object geometry remain intact.
Explicit object colors replace collection palette paints while retaining outline and border
treatments. Formatted text uses readable palette colors in mobile reading and accessible
outline views; recolored dark placeholders retain contrasting labels in web and static exports.

Validation: `VITEST_MAX_WORKERS=1 pnpm check` passes with 8,774 tests and 526 opt-in
skips, including formatting, lint, types, all four production build tasks and compiled startup.
All 80 localized example decks (640 layout recipes) pass publication validation. Twenty
production browser journeys pass across desktop Chromium/Firefox and phone Chromium/WebKit,
including all 64 English layouts' text fit, large cover type, layout diversity, German/Korean
creation, editable save/reload, existing-content preservation, insertion and retry recovery.
Regressions cover explicit shape colors, contrasting placeholder labels and formatted-text
contrast in mobile and accessible-outline views, including private sharing.
Five styled PostgreSQL tests plus 33 PostgreSQL regressions pass on an isolated local cluster;
strict version/null, field, budget, semantic and privacy fences are retained. The temporary
cluster was stopped. Independent read-only review has no unresolved actionable findings.
Captures and a source receipt are under `artifacts/presentation-designed-collections/`.

See the [individual-template benchmark and original design briefs](evidence/presentation-designed-collections-2026-11.md).
Local automated results do not advance hosted, native-language or physical-device acceptance.

### Presentation design library November 13, 2026

The `codex/presentation-design-library` source adds a separate Presentation design collection
alongside the existing content templates. Eight original families provide 64 native layouts:
Studio, Editorial, Midnight, Blueprint, Terracotta, Signal, Monograph and Canvas. All ten
creation languages have discovery, preview and illustrative slide copy. Templates → Designs,
the dedicated design starting point and the editor's Presentation designs control expose the
same collection. The template library retains its existing Rounds default.

Applying style to a content slide or the whole presentation preserves objects, geometry,
rich text, language, notes, media references, questions and existing motion. Ordinary content
slides use the established native adapter. Activities inherit nearby visible content styling;
image-based imports retain the colors in their artwork. Adding one layout is a separate,
undoable operation with fresh IDs and its own selected design. New-design creation freezes
the account-scoped creation and draft requests for idempotent retries, including lost POST
acknowledgements and gallery remounts. Failed attempts expose a localized Start another action
that creates a fresh presentation while keeping any previously created draft unchanged.
Preview includes authenticated images and a complete
reading alternative. Static exports now retain inherited static palettes/fonts on activities
as well as native and ordinary pages.

Validation: `VITEST_MAX_WORKERS=1 pnpm check` passes with 8,746 tests and 521 opt-in skips,
including formatting, lint, types, all four production builds and compiled startup. All 64
layout recipes pass publication validation. Twelve production browser journeys pass across
desktop Chromium/Firefox and phone Chromium/WebKit: separate discovery, real layout previews,
German/Korean copy, keyboard focus, accessibility/reflow, lost creation acknowledgements,
editable creation, content/motion preservation, undo/redo, scope isolation, layout insertion
and save/reload. A real revision-conflict scenario verifies safe retries and fresh creation
without changing the previously edited target. The browser fixture also passes a separate
TypeScript check. Independent read-only reviews verified the addressed motion, byte-budget,
creation-lifecycle and retained-attempt recovery issues.
Local captures and a source receipt are under `artifacts/presentation-designs/`.

See [design research and behavior](evidence/presentation-design-library-2026-11.md). The
collection adds no dependency, external asset service, per-use AI request or schema migration.
Hosted, native-language, customer and physical-device acceptance gates remain separate.

### Workspace palette refinement November 13, 2026

The `codex/workspace-muted-colors` source refines the workspace colors below into a
shared neutral and sage palette across Library, Sessions, Results, Home and Assignments.
Type previews and icons use neutral surfaces and text, with one sage selected-tab treatment.
Routine draft and processing badges are neutral; published and active work use soft sage.
Status icons and translated labels carry the lifecycle meaning, with red reserved for work
that needs attention. Full-height colored card rails are removed. Host, Resume and report
actions follow the charcoal primary-button style; Edit and Assign use neutral outlined
buttons. Unselected favorite stars and Results widget dividers are also neutral.

Validation: 51 focused contrast and signal tests, web lint, formatting and a production beta
build pass. Four production browser journeys pass across desktop Chromium/Firefox and phone
Chromium/WebKit, covering both themes, grid/list density, resolved text contrast, action
eligibility, keyboard focus, forced colors and German labels. Local fixture screenshots and
metrics are under `artifacts/workspace-colors/`. An independent read-only CSS review found
no actionable issues. This local styling refinement does not advance release acceptance gates.

### Workspace type and lifecycle colors November 12, 2026

The `codex/workspace-semantic-colors` source adds shared type, lifecycle and action
signals across Library, Sessions, Results, Home and Assignments. Round content uses
blue, Presentations violet, Surveys teal and Practice amber. Status badges retain their
translated labels and add decorative icons: drafts/processing/scheduled work use amber,
published/ready work green, active/open work blue, expired/failed work red, and completed
or archived work neutral. Thin card rails make the same states visible in grid and list
views. Host, Resume, Edit, result and assignment actions have distinct treatments while
keeping their existing destinations and eligibility.

Both themes use contrast-checked colors, keyboard focus and forced-color fallbacks.
Report lifecycle colors remain independent of scores; genuine zero accuracy and absent
evidence retain their existing meaning. Compact dimensions, full wrapping titles,
permissions and destructive-action confirmations are preserved. Local screenshots and
resolved color/density measurements are under `artifacts/workspace-colors/`; this slice
does not advance hosted, native-language, customer or physical-device acceptance.

Validation: `pnpm check` passes with 8,537 tests and 514 opt-in skips, including
406 web suites / 4,597 tests, lint/types, all four production build tasks and compiled
server startup smoke. The browser fixture also passes a separate strict TypeScript check.
The existing Library/Sessions/Results workflows pass 12 browser cases. After the final
forced-color refinement, four mixed-state journeys pass against a fresh production beta
build across desktop Chromium/Firefox and phone Chromium/WebKit. They cover both themes,
grid/list density, German labels, keyboard focus including hover in forced colors,
translated status text/icons, actual action eligibility and resolved text contrast.
The final web production build and 51 focused palette/signal tests also pass.

### Built-in Presentation motion backgrounds November 12, 2026

The `codex/presentation-motion-backgrounds` source adds six optional original backgrounds:
Aurora, Soft waves, Floating orbs, Gradient mesh, Flowing ribbons and Star drift. Creators
choose a preset in Slide tools → Layout → Design, preview the selected option and apply
it with the existing design controls. Static remains the default. No motion builder,
remote media, new dependency, generation allowance or paid asset is required.

The shared decorative renderer supports native slides, ordinary slides with inherited
design and audience activities. Motion respects reduced-motion preferences and pauses
in hidden tabs/offscreen surfaces. Local pause/play persists across slide changes without
editing the document or submitting an activity response. Thumbnails and layout comparisons
remain still. PNG, PDF, readable HTML, offline HTML and print preserve static-export
semantics with a deterministic still composition. All new system copy covers ten locales.

Optional `design.motionBackground` opts into scene8/document17; omission leaves historical
content and appearance unchanged. Copy, recovery, assistance, publication, sharing and
assignments preserve the token/version. Append-only migration107 extends PostgreSQL
validators and delivery/response fences without rewriting existing JSON or hashes. See the
[compatibility notes](presentation-implementation-plan-2026-11.md#built-in-motion-backgrounds--november-12-2026).

Validation: `VITEST_MAX_WORKERS=1 pnpm check` passes 8,590 tests with 518 standard
opt-in skips, formatting, lint, types, all four production build tasks and compiled-server
startup. Eight production-browser cases pass across desktop Chromium/Firefox and phone
Chromium/WebKit. These check real animation timelines for all six presets, save/Undo/Redo,
bulk design, static thumbnails, None, private-reader/presenter playback, pause persistence,
readable-but-unwritable storage, and Korean 320px reduced-motion/keyboard/touch/Axe behavior.
Twenty-three PostgreSQL checks pass against an isolated PostgreSQL17 instance, including
version17 draft/history/publication/share/assignment writes, live navigation/reveal/response
fences and invalid-token/version rejection. The temporary instance was removed afterward.
Renderer tests cover all 24 preset/palette combinations and deterministic PNG/PDF/HTML
snapshots. Captures and the source-bound receipt are under `artifacts/presentation-motion/`.
These local checks do not establish physical-device, manual accessibility or hosted release
acceptance, and no existing release gate is advanced.

The November 13 review follow-up preserves scene8 in generic node updates when text has
language metadata, so manual edits and pronunciation changes remain valid on motion slides
and after motion is disabled. Migration107 also extends the existing question-suggestion
source projector to scene8 while retaining its text-only projection, limits and digests.
PostgreSQL coverage exercises job admission, claim, completion, apply and exact retries
with active and cleared motion; historical migration104 is unchanged. The focused reviewer
confirmed both reported compatibility defects are resolved.

Follow-up validation passes `VITEST_MAX_WORKERS=1 pnpm check`: 8,594 tests, 521 standard
opt-in skips, all production builds and compiled-server startup. Twelve selected production
browser cases pass across the same four profiles, including actual manual editing and
pronunciation add/clear/reload on motion slides and scene8 retention after None. The focused
PostgreSQL suggestion/motion suites pass 15 tests; the isolated instance was removed.
The current source-bound receipt is `artifacts/presentation-motion/review-fixes-2026-11-13.json`.

### Customer template collection November 12, 2026

The `codex/customer-template-collection` source strengthens existing original templates
for actual creator tasks. All 96 slides across the twelve native Presentation decks use
Editorial, Briefing or Workshop visual families, with covers, callouts, comparisons,
processes, a timeline, editable tables/charts and closing actions. The gallery filters
these families and the preview exposes each slide's presenter guidance. All 21
Presentation IDs and their ten creation languages remain available.

Eight existing Round starters now contain four to eight substantive questions and
localized guidance for preparation, facilitation, interpretation and follow-up. Knowledge
packs retain meaningful answer keys and linked rechecks; preference and feedback questions
remain unscored. Four of these starters also provide complete eight-question Surveys,
with participant introductions and explicitly optional items. The Survey catalog curates
six feedback scenarios while all seventeen compatible legacy template IDs retain preview
and creation support. The remaining starters are preserved, not declared editorially
upgraded by this slice.

Round and Survey previews use dedicated read-only dialogs. Survey preview and creation
share the same factory, including introductions and required flags. Copies remain
independent, existing permissions and exact retries remain in place, and ordinary template
creation requires neither AI generation nor paid stock assets. Native-language review
packets include the current content, guides and preview copy without accepting any review
decision. See the [reference comparison and delivered scope](presentation-implementation-plan-2026-11.md#customer-template-collection--november-12-2026).

This collection still needs native-language editorial review and observed customer
adaptation/facilitation before a market-readiness claim. Existing hosted, accessibility,
customer and release gates are unchanged. The branch starts independently from main;
the preceding workspace-color PR remains separate.

Validation: `VITEST_MAX_WORKERS=1 pnpm check` passes 8,502 tests with 514 standard
opt-in skips, formatting, lint, type checks, all four production build tasks and compiled
server startup. Sixteen distinct selected production-browser cases pass across desktop
Chromium/Firefox and phone Chromium/WebKit. Those journeys cover all 96 English native
slides for text/shape fit, shared data views, presenter guides, independent editable copies,
publication preservation and Round/Survey preview-to-creation fidelity. An additional 24
representative German/Korean slides per profile retain complete public text and content
language with no text/shape or page-width overflow. The browser fixtures pass strict
TypeScript, scoped lint and formatting. Local captures and measurements are recorded under
`artifacts/customer-templates/`.

### Compact workspace collections November 12, 2026

The `codex/workspace-compact-layout` source applies Home's compact header sizing and
shared spacing to workspace collections. Library, Sessions and Results use smaller grid
cards and horizontal desktop list rows, with inline metadata and actions. Discover and
template galleries use smaller previews and grouped actions; Assignments, Idea board
cards, Groups and folders share the reduced spacing. Long content wraps, Library
descriptions remain bounded snippets, and touch controls keep their larger targets.
Existing filtering, selection, favorites, permissions, evidence and preview behavior is
preserved. Local browser qualification and validation results are recorded with this slice;
this does not advance hosted, native-language, customer or physical-device acceptance.

At a 1440px desktop viewport, the synthetic collection fixtures show four grid columns,
Library cards around 283px and list rows around 117px, Round session cards around 248px
and list rows around 98px, and assignment rows around 105px. Richer evidence and long
titles grow naturally. The browser journeys cover both themes, all collection types,
German/Korean Library labels, keyboard selection and menus, 44px touch targets, and
Groups form reflow at 320, 768, 900 and 1024px. Captures and measurements are under
`artifacts/workspace-density/`.

Validation: `pnpm check` passes with 8,459 tests and 514 opt-in skips, including lint,
type checks, production builds and server startup smoke. Four-profile density journeys
and the existing collection workflows pass 14 distinct selected production-browser
cases. The new browser fixtures also pass a separate strict TypeScript check. Supporting
browser Axe/keyboard/reflow checks do not establish manual accessibility acceptance.

### Option B report evidence and recovery November 12, 2026

The `codex/option-b-report-clarity` source corrects Round history/Home summaries that
presented unanswered assessments as `0%`, preserving genuine measured zeros and immutable
stored reports. Presentation report reads and captured exports now fence auth/workspace
changes, late responses and canonical context changes. Exhausted transient reads have an
honest unavailable state and explicit retry. The report controls and embedded Session
insights panel cover all ten locales while original authored/report text and existing
CSV/readable-summary downloads remain unchanged. See the
[implementation record](option-b-ux-implementation.md#report-evidence-and-recovery--november-12-2026).
Manual/native-language/customer/device/hosted acceptance and the 15 pending release gates
remain separate work; no staging environment is selected.

### Home overview and compact recent work November 12, 2026

The `codex/home-insights-workspace` source adds four linked Home widgets for accessible
work, active sessions, completion across recent assignments and ready recent reports.
A compact Next up panel prioritizes live work, an open assignment closing soon, an
editable draft and a ready report. It uses the existing authorized Home summary, with
no new endpoint or per-item detail fetches. Counts do not imply personal ownership or
unique participants; missing attempt evidence remains distinct from zero completion.
Recent result/assignment samples are labelled, and capped session counts use a lower
bound. Empty suggestions do not claim all work is complete.

Recent work uses icon-led rows with wrapping titles, status, counts, timestamps and
canonical actions, removing the old 215px card minimum. Home opts into a compact header;
phone layouts retain the global Create menu and avoid a duplicate page-level control.
New copy covers all ten configured locales. Keyboard focus, loading/retry, long labels,
light/dark themes and forced-color controls have dedicated browser coverage. The
[implementation record](home-workspace-overview.md) records data boundaries and validation.

The repository gate passes 8,403 tests with 513 standard opt-in skips, including all
403 web suites / 4,466 tests, all four production build tasks and compiled-server startup.
Focused tests, strict browser-fixture types and the dedicated beta build also pass.
Twelve selected production-browser cases pass across
desktop Chromium/Firefox and phone Chromium/WebKit. Synthetic desktop rows measure
64–77px against the removed 215px minimum; responsive rows preserve complete titles and
canonical actions. Manual acceptance and existing release gates remain unchanged.

The review follow-up keeps Accessible work as an aggregate summary with separate Library
and Boards links, covering board-only viewers and legacy summaries with missing board
totals. All 87 focused tests, 12 selected browser cases, types/lint and normal/beta
production builds pass for the review fix. The focused reviewer confirms that navigation
mismatch is resolved.

### Option B local acceptance preparation November 11, 2026

The `codex/option-b-acceptance` source adds a shared macOS browser runner that resolves
the local Firefox profile-startup blocker, production keyboard/reflow journeys, and a
source-bound language-review exporter/checker. Qualification corrects clipped Create
menus, Escape focus return, template-preview keyboard containment and German Results
card-header overflow. Ten locale packets
contain 374 review entries each; all decisions remain pending. English remains reference
material and language Preview labels remain in place. See the
[implementation record](option-b-ux-implementation.md#local-acceptance-preparation--november-11-2026)
and [native-language review workflow](evidence/native-language-review.md).

The repository gate passes **8,377 tests** with 513 standard opt-in skips, all four
production builds and compiled-server startup. All **28 distinct selected production-browser
cases** pass across desktop Chromium/Firefox and phone Chromium/WebKit, including the
corrected keyboard and Results reflow journeys. The review HTML passes eight standalone
Chromium/Firefox cases across German/Korean and desktop/320px widths, with no active
content, external requests or horizontal overflow.

The named Option B software follow-ups are implemented. Customer observation, native
review, manual assistive-technology/browser-zoom/physical-device checks, hosted
qualification and deferred public launch content remain acceptance work. No staging
environment is selected. The release ledger remains **0 complete / 15 pending**; no
manual review or external approval is inferred from local automation.

### Option B remaining software follow-ups November 11, 2026

The `codex/option-b-remaining` source preserves Pack practice work and implements the last
two software follow-ups named in the prior checkpoint: shared practice management and
creation-locale templates/defaults. Shared practice now has grouped responsive sections,
ten-locale feedback/date/count rendering, and actor/permission/stale-response guards.
All 21 Presentation templates and 36 Round starters (17 Survey-compatible) create localized
editable content in the ten supported languages, with English as default. Presentation
catalogs load individually. Newly created question/data/Pack headings and local question
starter scaffolds capture their creation language; UI language changes preserve existing
content, frozen sources, private links, previews, pending bodies and retry identities.

The [implementation record](option-b-ux-implementation.md#remaining-software-follow-ups--november-11-2026)
records exact scope and final validation. The repository gate passes **8,339 tests** with
513 standard opt-in skips, all four production builds and compiled-server startup. All
**12 distinct selected production-browser cases** pass across desktop Chromium and 320px
Chromium/WebKit phone viewports, including Axe/overflow and exact-request recovery checks.
Native-language review, customer observation,
manual accessibility/device checks, hosted qualification and deferred public launch content
remain open; the release ledger retains **0 complete / 15 pending** gates.

### Option B Pack practice November 11, 2026

The `codex/option-b-pack-practice` source extends all ten configured UI locales to Pack
practice setup, frozen previews, private-link receipts and source attribution in Assignments
and Results, with English as default. Known setup diagnostics follow the selected language;
unknown diagnostics retain their original English text. Form values, English title defaults,
authored content, published source identity, private URLs and downloaded CSV bytes retain
their meanings. Changing language preserves form state, pending creation and exact retry
identity. Receipt feedback follows the selected language without recopying, refocusing or
recording a share event. Scoped layout and focus styles accommodate long content and labels.

The repository gate passes 8,160 tests with 513 standard opt-in skips, all four production
build tasks and compiled-server startup. After browser testing exposed a German visible-label/
accessible-name mismatch, collection view controls now use matching full labels across all
ten locales. Final verification passes all 394 web suites / 4,287 tests, web types, scoped
lint and fresh normal/beta production web builds. Twelve distinct selected production-browser
cases pass across desktop Chromium and 320px phone Chromium/WebKit, including the new
localized creation/receipt journey and unchanged Pack practice regressions. The
[implementation record](option-b-ux-implementation.md#pack-practice-follow-up--november-11-2026)
records the verification scope. Shared `/practice/[id]` management and creation-locale
templates/default content remain implementation follow-ups. Hosted qualification, customer
observation, native-language review, manual accessibility/physical-device checks and the
deferred launch-facing content remain release work.

### Round live workspace refinement November 11, 2026

The `codex/round-live-workspace` source improves the Round host and participant layouts.
Hosts get a four-part room summary, visible Audience access, secondary tools that expand
in normal flow, separate question/standings cards and a guidance column that stacks below
1024px. Desktop primary, Audience and More controls share one header row whether tools are
open or closed. Controls use centered 44px targets; narrow screens use accessible icons and
wrap complete controls for long translations. A shared modern live interface uses crisp
sans-serif type, slate surfaces, restrained violet accents and coherent light/dark/high-contrast
states. Participant review and completion use a continuous aligned column with restrained
headings, compact live standings, a modest single-person result and bounded multi-person
final standings. Stored experience themes and presenter appearance remain unchanged.

All 392 web suites / 4,192 tests pass, alongside web lint/types and fresh normal, beta and
core production web builds. Fifteen distinct selected production-browser cases pass: six
core competition/privacy/recheck cases and nine beta cases across desktop Chromium and
phone Chromium/WebKit. Checks include the full save/reload/reveal/final journey, retained
receipts, 320px overflow/Axe, control geometry and the 1024px sidebar crossover. Browser
review caught and corrected an overly tall phone command bar; fixture expectations now
reflect the intentional absence of a single-person podium. The
[implementation record](option-b-ux-implementation.md#round-live-workspace-refinement--november-11-2026)
keeps this local verification separate from pending release qualification. No server,
protocol, scoring, authored content or stored theme contract changes are included.

The Round review follow-up corrects nested-surface contrast in Audience/chat/Q&A, staff and
responsive participant rows, reactions and Pulse. Three additional populated-surface browser
cases pass across desktop Chromium and 320px phone Chromium/WebKit, with scoped Axe,
computed palette checks and real conversation/staff data. Desktop covers light, dark and
app/system high contrast. Fresh normal/beta builds and scoped static checks pass. The
independent focused reviewer confirms the original finding is resolved; the implementation
record includes corrected rerun scope.

### Option B Pack tools November 11, 2026

The `codex/option-b-pack-tools` source extends selected-language guidance to Pack library/
editing, source review/approval, export review, Round/Presentation insertion and updates,
facilitator references and practice entry points. All ten configured locales retain English
as default. Authored/generated/default content and canonical source/recovery/version/request
identities retain their meanings. The repository gate passes 8,066 tests with 513 standard
opt-in skips, all four production builds and server startup. All 392 web suites / 4,183 tests
pass. Final web types, scoped lint and fresh normal/beta builds pass after a small German
placeholder refinement. Fifty distinct selected production-browser cases pass across desktop
Chromium and phone Chromium/WebKit, including fifteen new localized cases. The
[Option B implementation record](option-b-ux-implementation.md) preserves verification scope,
screenshot review and corrected fixture reruns. Pack practice setup, preview, private-link receipts and attribution remain a
separate follow-up, alongside creation-locale templates/default content, hosted/manual/
native-language/customer acceptance and deferred public launch content.

### Option B source workflows November 10, 2026

The `codex/option-b-source-workflows` source extends all ten configured UI locales to local
question starters, AI discussion suggestion review/recovery, visual imports and trusted-source
dialog guidance. Launch/resume controls, source attribution and explicit known system
feedback follow the selected language. Original source/proposal text, file and review values,
English question-generation contracts and exact recovery identities retain their meanings.

The trusted-source dialog follows actual editor permission, including changes during its
prerequisite save. Permission transitions retain focus inside that dialog; closing a resumed
discussion proposal returns focus to its visible Resume control. Review controls wrap on
narrow screens and retain shared focus/surface tokens.

The repository gate passes 7,947 tests with 513 standard opt-in skips, all four production
builds and server startup. After the focused follow-ups, all 386 web suites / 4,066 tests,
web types and fresh normal/beta web builds pass, bringing validated repository coverage to
7,949 passing tests. Forty-four distinct selected production-browser cases pass across
desktop Chromium and phone Chromium/WebKit, including twelve new localized cases. The
[Option B implementation record](option-b-ux-implementation.md) preserves corrected reruns,
focus repairs and verification scope. Creation-locale template/default content and Pack
library/editor tools remain follow-ups. Hosted, native-language/customer, manual
accessibility/device and deferred public launch acceptance remain release work.

### Option B assistance review and recovery November 10, 2026

The `codex/option-b-assistance-recovery` source extends all ten configured locales to
outline proposals, text rewrite/shorten/translation review and recovery, and local layout
comparison. Resume controls and the latest-text-edit attribution follow the selected UI
language; authored/generated wording, source excerpts and provenance stay unchanged.
The three typed catalogs expose 218 keys, including 22 references to existing translations.

UI language stays outside controller, actor, storage and request identity. Explicit source
and target languages, review/selection state, source/revision fences and exact receipt
retries keep their existing meanings. Local layout review retains authored content,
reading order, geometry semantics and ordinary history. Dialogs share surface/focus tokens
and wrap long controls on narrow screens.

The repository gate passes 7,790 tests with 513 standard opt-in skips, all four production
builds and compiled-server startup; web validation covers 381 suites / 3,907 tests. The
fresh beta production build passes. Fifty-one distinct selected production-browser cases
pass across desktop Chromium and phone Chromium/WebKit, including nine new localized
review/recovery/layout cases. The [Option B implementation record](option-b-ux-implementation.md)
preserves scope, corrected fixture reruns and pending hosted acceptance. Creation-locale
template/default content, discussion/source-import assistance and Pack library/editor tools
remain follow-ups. Hosted, native-language/customer, manual accessibility/device and
deferred launch-facing acceptance remain release work.

### Option B audience and navigation follow-up November 10, 2026

The `codex/option-b-audience-navigation` source extends all ten configured locales to
native audience controls, accessible outline, detail dialogs, chart guidance, branch
authoring and shared host/Companion navigation. Host navigation entry and acknowledgement
recovery guidance use the same selected-language copy as the shared controls. Branch
authoring now explicitly respects canonical read-only and mutation-busy state.

The new catalogs expose 96 typed keys, reusing nineteen existing translations. Authored
text/language, labels, URLs, data, stored IDs, branch thresholds, history fields, broadcast
authority and exact command retries retain their existing meanings. Templates and sample
data remain saved content; this slice does not translate existing drafts or generate
different sample values when the interface language changes.

The repository gate passes 7,621 tests with 513 standard opt-in skips, all four production
builds and compiled-server startup. Final integrated web validation passes 378 suites /
3,800 tests, bringing the validated repository suites to 7,683 passing tests. Final web
types, integration lint and fresh normal/beta production builds pass. Fifty-eight distinct
selected production-browser cases pass across desktop Chromium and phone Chromium/WebKit,
including final navigation focus/spacing, passive-preview keyboard access and advanced
image/map requalification. The [Option B implementation record](option-b-ux-implementation.md)
distinguishes corrected reruns, local runtime interruption and remaining hosted acceptance.

Creation-locale template/default content, assistance review/recovery and Pack library/editor
tools remain pending. Hosted qualification of this source, native-language/customer review,
manual accessibility/device checks and deferred launch-facing content remain release work.

### Option B specialized native editors November 10, 2026

The `codex/option-b-specialist-editors` source extends all ten configured locales to
rich-text, table/chart, video and interaction-authoring controls, including overview/map
and known validation/recovery feedback. Mounted locale changes retain staged input,
selection, invalid entries and source feedback. Authored content/language, URLs, stored
enums, history, data revision fences, local-only preview and canonical viewer behavior
retain their existing meanings.

The repository gate passes 7,575 tests with 513 standard opt-in skips, all four production
builds and compiled-server startup; web validation covers 372 suites / 3,692 tests.
Forty-six distinct selected production-browser cases pass across desktop Chromium and phone
Chromium/WebKit, including six new Korean editor cases and affected advanced image/map
journeys. The preceding PR #227 hosted matrix now passes, including WebKit within its
45-minute budget; this is baseline evidence and does not qualify the new specialist source.

The [Option B implementation record](option-b-ux-implementation.md) preserves scope and
verification. Remaining native audience/template copy, branching/shared navigation,
assistance review/recovery and Pack library/editor tools remain pending. Hosted
qualification of this source, native-language/customer review, manual accessibility/device
checks and deferred launch-facing content remain release work.

### Option B native editor shell follow-up November 10, 2026

The `codex/option-b-native-editor` source extends the selected locale to ordinary native
editing, insertion menus, image-upload guidance and access/reading-order controls, while
preserving authored content/language, stored enums/geometry/order and existing permission
and history boundaries. The separate specialized editors, shared branching/navigation,
assistance review/recovery and Pack library/editor tools remain pending.

The previous phone WebKit beta run exhausted its 30-minute job budget at case 125/132,
without a recorded assertion failure, and skipped five later phases. Its beta budget is
now 45 minutes; other projects retain 30 and every test/step/assertion remains in place.
Fresh hosted acceptance of the resulting source remains pending. Repository validation
completes 7,452 passing tests with 513 standard opt-in skips, formatting/lint/types,
all four production builds and compiled-server startup. All 368 web suites / 3,569 tests
pass; the final three inspector-label follow-ups pass 155 focused tests, web types, scoped
lint and fresh normal/beta web builds. Thirty-seven distinct selected production-browser
cases pass across desktop Chromium and phone Chromium/WebKit. The implementation record
distinguishes final reruns from distinct counts and preserves the pending hosted gate. The
[Option B implementation record](option-b-ux-implementation.md) retains scope and evidence;
manual/customer/native-language/device checks and deferred launch-facing content remain
release work.

### Option B editor and Companion follow-up November 10, 2026

The `codex/option-b-editor-companion` source extends selected-language guidance to native
object selection and geometry, design/composition/fit controls, Sections and spatial
navigation, and the Presentation Companion shell and auxiliary pickers. All ten configured
locales are retained with English as default. Authored content and its language annotations,
stored geometry/enums, playback order, aggregate privacy and exact command retries retain
their existing meanings. Spatial controls use shared surface, focus and disabled tokens.

Canonical read-only permission now disables Sections and native mutation controls while
retaining selection, inspection and preview. Current-permission guards cover captured
callbacks, deferred history writes, undo/redo and active native gestures.

The integrated repository gate passes 7,426 tests and all four builds/startup checks.
After the authored-language and stage-sizing follow-ups, all 3,547 web tests and web type
checking pass. Fresh normal/beta production builds and 51 distinct selected desktop/phone
browser cases pass, including a final twelve-case qualification after Companion's responsive
layout fix. Scoped lint, formatting and diff checks pass. The verification record distinguishes
these local results from the pending hosted matrix and local Firefox profile limitation.

The [Option B implementation record](option-b-ux-implementation.md) preserves scope and
verification. Detailed native text/data/video/interaction inspectors, authoring assistance
and Pack library/editor tools remain pending. Customer observation, native-language review,
manual accessibility/device qualification, the full hosted matrix and deferred launch-facing
content remain release work.

### Option B specialist workflows November 10, 2026

The `codex/option-b-secondary-flows` source extends selected-language controls and recovery
guidance to Round staff/embed tools, follow-up access management and participation, and
Q&A/text moderation across the ten configured locales. Staff writes prevent duplicate
creation; one-time links retain visible copy recovery. Follow-up actions respect canonical
owner/editor permissions and session deletion stays owner-only. Read-only users retain
access metadata; Q&A observers cannot compose replies. Authored content, credential
transport, privacy projections and exact retry identities retain their existing meanings.

Integration fixes restore preview/delivery styling parity, distinguish activity preview
landmarks, close imported-Round popovers without covering the next action, and correct
the participant brand/self label. Direct follow-up visits now load the shared delivery
catalog, preventing internal keys and narrow-screen overflow. The repository gate passes
7,331 tests and all builds/startup checks; after the final catalog correction, all 3,459
web tests, web type checking, scoped lint and fresh web production builds pass. Fifty-five
distinct selected production-browser cases pass across desktop Chromium and phone
Chromium/WebKit, with fresh API fixtures. These results are scoped in the implementation
record; the full hosted matrix and local Firefox qualification remain open.

The [Option B implementation record](option-b-ux-implementation.md) preserves the bounded
scope and pending qualification. Advanced native inspectors, Sections/spatial navigation,
AI/Pack tools and Companion chrome still need language review. Launch-facing content,
customer observation, manual accessibility/device work and the release gates remain open.

### Option B customer workflow completion November 10, 2026

The merged `codex/option-b-ux` source refines Home and Library, first-session guidance and mobile
navigation, private Quick poll creation, focused Round editing, publication-version choice,
participant entry/completion, primary live commands, report interpretation/recovery and signup.
The [Option B implementation record](option-b-ux-implementation.md) maps the concerns,
records verification and preserves the launch-facing content explicitly deferred to release
preparation. English remains the default and existing locale choices remain available.

The `codex/option-b-completion` follow-up adds goal-based entry on first-session Home and
Create, one Round creation surface with keyboard starting-method tabs, exact published
version/date details and translations for the primary creation/delivery/results journey.
It also fixes the PIN card's narrow-screen intrinsic width and updates existing browser
journeys for the new native disclosures. Specialist language review and customer/manual
release qualification remain explicit in the implementation record.
Primary activity-slide guidance, public display states and ranking receipts also follow
the selected locale. Default opinion-poll reports now retain absent correctness instead
of showing zero accuracy; empty assessments remain distinct from real assessed zero.

The completion repository check passes 7,217 tests, all four production builds and
compiled-server startup; 513 standard opt-in skips remain. Eighty-six distinct selected
browser cases are verified, including 59 production beta cases across desktop Chromium
and phone Chromium/WebKit. The final accessible-name follow-up also passes 92 focused
tests, web type checking, scoped lint, a fresh production build and dialog/menu browser
checks. The implementation record preserves the remaining Firefox profile limitation. Customer
observation, manual accessibility, physical devices, the full hosted matrix/deployment
and existing release gates remain open; this source work does not claim release acceptance.

### Presentation editing and interaction clarity November 9, 2026

The `codex/presentation-interaction-polish` source moves geometry controls into a selected-object
toolbar outside authored frames. Existing selection, group, pointer, keyboard and history paths
remain the authority. Interactions have a dedicated picker, trigger/result/audience guidance and a
current-slide preview using the existing viewer-local review renderer. Missing destinations and
unsaved URL entries remain explicit; preview preserves tools and focus across compact layouts.
No live command, session, publication or response is created by trying a draft action.

See the [editing/interaction record](evidence/presentation-interaction-polish.md) for verification,
boundaries and remaining design/qualification work. No contract, service, dependency or AI cost
is introduced by this slice.
The final repository check passes **6,986 tests**, all four builds and compiled-server startup;
513 standard opt-in skips remain. All **40 selected production-browser cases** pass across four
profiles with a fresh API fixture per profile. Automated focus/Axe, 320px layout and CSS-zoom
coverage retain their local scope; manual/device/observed-creator and hosted gates remain open.

### Presentation design-quality gaps November 9, 2026

The source on `codex/presentation-design-quality` integrates reviewed local layout alternatives
into the Layout inspector and corrects native typography/spacing that changed fit when editor
rails constrained the slide. The ordinary phone reading view remains readable. Fit guidance
waits for fonts and does not infer wide-slide fit from a stacked reader. Visible filmstrip images
use scoped creator-authorized readers; hidden rows/panels release them and access/image failures
show placeholders. No AI credits, paid service, dependency or content migration is added.

The [design-quality record](evidence/presentation-design-quality.md) records verification and the
remaining boundary. These changes close selected design gaps; broad-creator observation, manual
accessibility/device work, deeper mixed-object layouts and the wider E00–E14 scope remain open.
The final repository check passes **6,964 tests**, all four builds and compiled-server startup;
513 standard opt-in skips remain. **34 distinct selected production-browser cases are verified**
across four profiles, with one export case isolated to avoid a shared-fixture rate limit.
Editing-handle placement and interaction discoverability remain the next design refinements.
The review follow-up fixes activity images covering answer rows and verifies eight production
browser cases across the four profiles, including all four choices and wrapping labels.

### Presentation creator UX foundation November 8, 2026

The source on `codex/presentation-ux-foundation` puts blank creation and visual browsing first.
All 21 original templates have real slide thumbnails, use-case/search filters, clear/no-results
states and content/activity counts. Source proposals remain distinct from visual import and
optional outline assistance. The editor uses a thumbnail filmstrip, central stage, contextual
inspector and command bar with visible save/publication state and explicit delivery actions.
Existing creation intents, gates, allowances, document/scene formats, retry recovery and immutable
publication retain their meanings; no provider, service or paid design dependency is added.

The full repository check passes 6,910 tests and all builds, including a compiled-server
startup/configuration smoke that catches the practice/sharing contracts import cycle fixed in
this branch. Initial browser qualification passed 68 selected workflows across desktop Chromium/Firefox
and phone Chromium/WebKit, including actual exports, automated accessibility, focus, 320px layout
and 200% zoom. Standard opt-in integration skips remain. Manual accessibility, physical-device,
observed broad-creator, hosted/capacity/cost and release qualification remain open. The
[current E00–E14 gap map and phased UX track](presentation-implementation-plan-2026-11.md#ux-upgrade-track-and-current-gaps)
preserve the broad-creator and lowest sustainable subscription priorities; implemented slices
below do not imply competitor parity. Source remains undeployed.

The November 9 review follow-up passes 14 additional Recovery Pack browser cases across all four
profiles. It migrates the remaining import/reference journeys to the new disclosures and fixes
the inert ancestor that prevented recovery of lost update/undo acknowledgements. Ordinary edits
remain paused, competing operations still block the recovery panel, and exact retry identities
remain unchanged. Transport-driven apply/undo regressions are included in the repository count.

The PR review follow-up also retains a newly inserted video node's selection while the parent
scene updates. Deferred-render/rejection tests and 36 selected composition, information,
accessibility and AI-assistance browser cases pass. Remaining journey selectors now follow the
new launcher and inspector, and pending discussion recovery uses its reachable banner. These are
selected local qualifications, not a claim that the full hosted CI matrix is green.

### Presentation self-paced choice practice November 8, 2026

The source on `codex/presentation-self-paced-practice` adds **Assign practice** for an immutable
publication containing ordinary single-choice and true/false checks. Recipients explicitly start,
acknowledge content pages, submit each answer once and finish after every page/check. Personal
correctness and authored feedback appear only after that attempt's answer is accepted. A private
resume link restores accepted progress; shared links and preview do not discover another attempt.

Separate practice records/receipts in additive migration106 preserve existing reading/live/report
meanings. Current authority, source lifecycle, deadlines, exact retries and small-group suppression
apply. There is no timer, points, verified identity, mastery claim, new provider or service.
See the [practice record](evidence/presentation-self-paced-practice.md) for boundaries and
qualification. The full repository check passes 6,889 tests and four builds; the updated restricted
PostgreSQL CI suite passes 499 tests, and all 16 selected production-browser workflows pass across
four desktop/mobile profiles. Broader question formats, opinion responses, delayed feedback policy and identified/
individual creator reporting remain later E08 work. Source remains undeployed.

### Presentation reading insights November 8, 2026

The source on `codex/presentation-reading-reports` adds explicit **Reading insights** to each
reading assignment. Current owners/editors can load and refresh frozen-version anonymous attempt,
explicit completion and page-acknowledgement counts, then export the exact displayed snapshot as
a formula-safe CSV. Preview visits are excluded. Small total and complementary groups are
suppressed; attempts are not unique people and reading completion is not assessment or mastery.

Counts-only repository reads preserve assignment RLS, current authority, source lifecycle and
the expiry-plus-seven-day boundary. Revoked/expired assignments remain reportable during that
window. The client fences late results and clears reports/exports on identity or source changes.
No new migration, provider, service or dependency is added. This increment also repairs the stale
migration105 ledger assertion and includes the E08 restricted PostgreSQL cases in CI. See the
[reading-insights record](evidence/presentation-reading-insights.md) for scope and qualification.
The full repository check passes with 6,853 tests and four builds; the actual restricted
PostgreSQL CI command passes 482 tests, and all eight selected production-browser workflows pass
across four desktop/mobile profiles.
Answer collection, assessment feedback and identified/individual attempt reporting remain later
E08 work. Source remains undeployed.

### Presentation self-paced reading assignments November 8, 2026

The source on `codex/presentation-e08-self-paced` adds **Assign reading** to a published
Presentation. A creator chooses a deadline, copies a private assignment link and can revoke it.
The frozen publication is independent of later draft/publication changes. Preview does not start
an attempt; the reader explicitly starts, acknowledges each page and finishes reading.

Anonymous attempts have separate private credentials, revision-fenced progress and compact exact
retry receipts. A personal resume link requires an explicit resume action; a shared assignment
link never loads another reader's progress. Recipient credentials and uncertain operations stay
in memory, and Clear reader removes private progress from that view. Creator pending-link
recovery is bound to the current user/workspace. Reading completion is self-reported and does not
claim identity, assessment or mastery; questions remain readable previews.

Migration105 adds separate assignment, attempt and receipt records with forced scoped RLS,
immutable capability/receipt guards, bounded admission and existing account/source erasure and
retention integration. The implementation reuses safe publication/media projection and rendering,
adds no provider call or service, and preserves existing document/scene and live/report meanings.
See the [reading-assignment record](evidence/presentation-e08-reading-assignments.md) for scope and
qualification. The full repository check passed with 6,824 tests and four application/admin builds;
targeted restricted PostgreSQL and all eight selected production-browser workflows across four
profiles also pass. Response collection, assessment feedback, identified learner assignments and
attempt reporting remain later E08 work. Source remains undeployed; existing release gates remain
open.

### Component build pipeline November 7, 2026

The source on `codex/component-build-pipeline` separates host builds into customer web, server,
operator control and admin CLI tasks. Source dependency hashes replace unused shared-package
declaration prerequisites. Optional library artifacts remain available. Docker image builds
avoid duplicate host compilation, accept a development component selector and preserve hosted
exact-SHA release controls. Compiler and dependency caches are retained within their proper
component boundaries.

Guarded Next builds have isolated outputs, strict production type profiles, bounded worker
counts, progress heartbeats, deadlines and owned-process cancellation. Workspace type checks
retain tests. Browser CI builds once per role/profile and verifies source/environment/complete
standalone output before reuse with fresh API fixtures. The media and authoring cases that
previously used incompatible/shared fixtures now have explicit phases. Both Playwright configs
send SIGTERM with a ten-second graceful shutdown window, allowing the helper to await detached
Next cleanup and release its output lease.

`VITEST_MAX_WORKERS=1 pnpm check` passed in 395.98 seconds, including 6,362 package and 420 support
tests, strict checks and all four runtime/admin builds. Normal opt-in skips remain. This full run
preceded the final import-only Node/ESLint cleanup, after which 131 focused tests, workspace/build
lint, formatting and the Docker closure guard passed. Selected production browser qualification
passed 22 cases with two compilations and seven fresh API phases; manifests were unchanged,
schema-2 provenance passed, and no owned fixture ports or leases remained after exit.
Both roles also passed rebuild, standalone HTTP and SIGTERM cleanup checks after the Node import
cleanup. A subsequent review fix adds terminal SIGHUP cleanup with exit status 129; all 22 compiler
guard tests pass, including configuration restoration, lease release and owned-descendant cleanup.

The configured all-pass CI web compilation count falls from 21 to 9. One local cold observation
fell from 32.69 to 20.51 seconds and 2.46 to 1.90 GiB peak process-tree RSS; warm timings varied.
The Docker daemon was unavailable, so actual image builds remain unqualified despite passing
closure and fake-tool orchestration checks. See the
[diagnosis and measurement record](evidence/component-build-pipeline.md) and
[component build runbook](runbooks/component-builds.md). Application schemas and deployed
topology remain unchanged. The existing mobile word-cloud viewport and inert Pack-update Retry
failures and release gates stay open; this work does not claim hosted CI is green.

### Presentation offline interactive HTML November 7, 2026

The source on `codex/presentation-offline-export` adds **Offline interactive HTML** to the
published-version export dialog. One file embeds public readable content, images and visual
snapshots. Native local disclosure panels and page/section/previous-next links work without
JavaScript or an internet connection. Public broadcast bodies become local disclosures;
activities remain readable previews without answer submission, scoring, progress or completion tracking.

The increment reuses the existing recipient-safe projection, source/media authorization,
renderer worker and resource limits. No provider call, service, dependency, migration,
document/scene version or entitlement is introduced. Existing PDF/PNG/readable HTML retain
their meanings. The full repository check, focused contracts/server/web checks, compiled-worker
smoke and eight production-browser workflows across four profiles pass; see the
[offline export record](evidence/presentation-offline-export.md). Actual downloaded-file controls
work with networking and JavaScript disabled. Source remains undeployed.
Self-paced attempts, editable PPTX and live visual-stage interaction remain separate work.

### Reviewed AI discussion suggestions November 7, 2026

The source on `codex/presentation-question-suggestions` adds optional **Suggest discussion
questions** from a visible native slide's exact title/body text. Explicit generation uses one
existing AI job to propose two English discussion/reflection questions; creators review both,
choose one and confirm before inserting an independent unscored open-text opinion question.
Free local starters and manual authoring remain available. No generation publishes or edits
the deck automatically.

Migration104 adds a private expiring queue, sharing the monthly admission ledger and combined
two-active-job limit with outline and text assistance. Exact saved-source/revision checks,
durable insertion receipts, account-bound recovery and fresh-only Undo protect source and
unrelated work. Source attribution remains private in recipient, review and export projections.
No new provider, service, dependency, entitlement or document/scene version is introduced.

Focused contracts, controller/modal, editor and privacy checks, 56 selected real PostgreSQL
cases and 66 production-browser workflows across four profiles pass. The full repository check
also passes: 958 contracts, 584 database, 1,419 server, 2,946 web and 354 support tests, plus
strict checks and production builds. See the
[discussion-suggestion record](evidence/presentation-question-suggestions.md). This increment is
merged in [PR #210](https://github.com/riojung/pollingpops/pull/210) and remains undeployed;
scored AI assessment generation and broader E12 scopes remain separate work.

### Reviewed local question starters November 6, 2026

The source on `codex/presentation-question-starters` adds **Question starters** for a visible
native slide's authored title/body text. Creators review a discussion prompt, subjective clarity
rating or eligible priority poll before inserting one independent editable opinion question.
Priority options copy all 2–6 complete authored points; unsuitable longer lists are never
silently shortened. English template scaffolding and source-only interpretation are explicit.

Insertion uses one ordinary Undo/autosave step, preserves the source and its private metadata,
inherits its section and retains existing spatial frames. Exact text/language/order and current
actor/target barriers fence stale review. Copied source attribution remains private in participant,
review and export projections. No AI call, job, allowance use, dependency, service, schema,
migration, persisted version or entitlement is introduced.

Focused checks and 18 production-browser workflows across four desktop/mobile profiles pass.
The full repository check passes, including 938 contracts, 578 database, 1,393 server, 2,878 web
and 354 repository-support tests, strict checks and production builds. See the
[starter record](evidence/presentation-question-starters.md). This increment is merged in
[PR #209](https://github.com/riojung/pollingpops/pull/209) and remains undeployed.
Reviewed AI discussion questions follow in the November 7 increment above. Scored AI assessment
generation, classic-slide starters and broader conversational generation remain separate work.

### Presentation E12 reviewed translation November 6, 2026

The source on `codex/presentation-e12-translation` adds **Translate text** for one selected plain
native title/body object. Creators explicitly choose one of 12 canonical target languages,
request a proposal, inspect complete original/translated wording and confirm **Apply reviewed
translation**. Generation never edits or publishes the deck. The existing provider, monthly
allowance and combined active-job limit are reused.

Scene7 stores an optional language on each text object; document16 permits these annotations and
private translation provenance. A manual **Text language** control permits correction/clearing.
Source/target language identity joins the existing exact request, review, Apply and recovery
fences. Translation changes only the selected wording/annotation and latest-edit record, with
required version floors; old rewrite/shorten payloads and hashes retain their bytes. Migration103
adds guarded language columns and matching readers without altering migrations001–102.

The full repository check, 48 selected real PostgreSQL cases and 32 production-browser workflows
across four desktop/mobile profiles pass. See the
[translation record](evidence/presentation-e12-translation.md). This increment is merged in
[PR #208](https://github.com/riojung/pollingpops/pull/208) and remains undeployed.
Rich-text/whole-deck translation, RTL, question suggestions and other E12 scopes remain planned.
The reviewed layout proposal in [PR #207](https://github.com/riojung/pollingpops/pull/207)
was integrated through [PR #218](https://github.com/riojung/pollingpops/pull/218).
PR #207's merge reconciles the original proposal history with that current implementation.

### Presentation E12 selected-text assistance November 6, 2026

The source on `codex/presentation-e12-text-assistance` adds optional **Rewrite text** and
**Shorten text** for one selected plain native text object. Creators explicitly request a
proposal, compare the complete original and proposed wording, then confirm **Apply reviewed
text**. Generation leaves the deck unchanged. Only the selected text, role and operation enter
the approved provider; notes, citations and other objects are excluded.

Migration102 adds a private, expiring text-assistance queue sharing the existing authoring
allowance and the combined two-active-job limit with outline assistance. Document15 records the
latest accepted text edit separately from original citations/source disclosure; scene6 and live
response/report semantics retain their meanings. Exact recovery, unchanged-target/revision
fences and current-tab Undo/Redo protect application. The initial full repository check and 43
selected PostgreSQL cases passed. The review corrections also pass all 2,808 web tests and 24
production-browser journeys across four profiles, including editing after generation refusal
and safe removal of unreadable recovery records;
see the
[selected-text record](evidence/presentation-e12-text-assistance.md). Translation, suggested
layouts/questions, rich-text rewriting, conversational editing and generated media remain later
E12 work. Source is ready for review and remains undeployed.

### Presentation E12 outline-first creation November 6, 2026

The source on `codex/presentation-e12-outline-create` adds **From outline** to Presentation
creation. An explicit action saves a titled native draft, then opens the existing reviewed
outline workflow. Opening the editor or panel never admits an AI job; cancellation/failure leaves
the draft editable. Exact actor/workspace-bound creation recovery avoids duplicate drafts after
lost acknowledgements. Migration101 adds compact append-only, forced-RLS creation receipts;
draft creation uses no AI allowance and introduces no provider or content version.

The full repository check, focused checks, 33 selected PostgreSQL cases and eight production
browser workflows across four profiles pass. See the
[creation record](evidence/presentation-e12-outline-create.md). This is a bounded E12 extension;
translation and other later scopes remain planned. This slice is merged in
[PR #205](https://github.com/riojung/pollingpops/pull/205) and remains undeployed.

### Presentation E12 outline assistance November 5, 2026

The source on `codex/presentation-e12-outline` adds optional **Outline to slides** in the saved
Presentation editor. Creators request 3–8 text slides from an explicit outline, review generated
wording and complete exact source excerpts, then insert selected editable native slides. Every
proposal labels generated claims as unverified; generation leaves the deck unchanged until
explicit insertion. Existing manual creation and publication retain their controls.

Migration100 separates private assistance jobs from legacy source jobs and adds a compact shared
monthly authoring ledger. Existing allowance/entitlement values remain unchanged. Exact create/
apply recovery, actor/source/expiry fences, bounded provider work and private-data erasure protect
the workflow. The full repository check, focused checks, twenty-seven selected PostgreSQL cases
and four production browser profiles pass. See the
[E12 record](evidence/presentation-e12-outline-assistance.md). This is the first E12 software slice;
rewrite/shorten, translation, suggested layouts and conversational editing remain later work.
The selected outline slice is merged in [PR #204](https://github.com/riojung/pollingpops/pull/204)
and remains undeployed.

### Presentation E11 private review feedback November 5, 2026

The source on `codex/presentation-e11-review` adds opt-in comments for existing private review
links. Signed-in free reviewers can discuss published pages without joining the creator's
workspace or allocating a paid creator seat. Current owners/editors resolve/reopen threads and
approve that link's review of its pinned version. Later feedback makes approval stale; drafts,
other links and later publications retain their own state.

Migration099 adds bounded sidecar storage, forced RLS, version/source guards, exact operation
receipts and account erasure/export handling. Existing E08 responses, document14, scene6, live
assessments and Report V1–V7 retain their meanings. The full repository check, four
production-browser profiles and sixteen selected real PostgreSQL cases pass; see the
[E11 record](evidence/presentation-e11-review-feedback.md)
for verification. No new provider, service or dependency is added. Concurrent authoring remains
separate. This slice is merged in [PR #203](https://github.com/riojung/pollingpops/pull/203)
and remains undeployed.

### Presentation E10 bounded spatial story map November 5, 2026

The source on `codex/presentation-e10-spatial` adds an optional spatial story map. Authors arrange
existing slides/activities as bounded frames, use the existing numbered sequence as the path,
and preview the visible publication. The live host, stage, participant and Companion maps follow
the confirmed current page while its readable content and response controls stay mounted.
Audience maps contain numbered geometry only. Hidden planning frames, future content, notes,
answers and private navigation details are excluded.

Document14 and migration098 add the opt-in layout without changing scene6, existing draft/save
receipts, navigation/assessment semantics or Report V1–V7. Local camera controls require no new
service, provider or live command. The full repository check, eight selected real PostgreSQL
cases and four production-browser profiles pass; see the
[E10 record](evidence/presentation-e10-spatial.md) for verification and limits.
This is the bounded story-map slice; content-plane camera rendering,
nested frames and facilitator-broadcast overview controls remain later E10 work. The selected
slice is merged in [PR #202](https://github.com/riojung/pollingpops/pull/202) and remains undeployed.

### Presentation E09 live-session insights November 5, 2026

The source on `codex/presentation-e09-reporting` adds a creator report panel for finished,
retained Presentation sessions: frozen-version block/section delivery, response coverage,
opinion distributions, paired recovery and current public Q&A counts. CSV and a self-contained
readable HTML summary use the same aggregate projection. Response denominators use the original
reveal roster, with missing legacy history distinguished from zero. Private participant data,
submitted text, presenter notes and answer keys are excluded; positive activity samples below five stay
hidden. Existing Report V1–V7 and public AggregateSummary V1 retain their meanings.

This is the selected live-session software scope; private review links remain untracked and
self-paced assignments/attempts remain planned. Counts-only reads reuse the existing database,
with bounded inputs/output, read limits and operational metrics. No migration, paid provider,
new service or model call is added. See the [E09 record](evidence/presentation-e09-session-insights.md)
for verification: the full repository pipeline, five selected PostgreSQL cases and four production
browser profiles pass. Deployment/qualification remain separate. The selected software scope is
merged in [PR #201](https://github.com/riojung/pollingpops/pull/201) and remains undeployed.

### Presentation E13 static export November 5, 2026

The source on `codex/presentation-e13-static-export` implements the broad-creator static
portability slice: whole-deck PDF, one-page PNG and self-contained accessible HTML. It pins an
immutable published version and uses the recipient-safe projection, current actor/source/media
authorization and clean private images. The creator dialog lists published pages independently
of draft edits, supports cancellation, and explains flattened controls, authored overflow and
irrevocable downloaded copies. The bounded renderer reuses existing canvas/PDF/font facilities;
there is no new service, dependency, entitlement, stored-content version or migration.

The full repository pipeline, four production-browser workflows and compiled-worker output smoke
pass; see the [E13 record](evidence/presentation-e13-static-export.md). Browser checks also verified
accessible landmarks, focus return and dynamic Builder drawer placement after commands wrap at
320px. The selected static software scope is complete, merged in
[PR #200](https://github.com/riojung/pollingpops/pull/200), and remains undeployed. Editable PPTX,
offline interactive packages and self-paced assignments remain outside this slice.

### Presentation E06 completion and E08 private sharing November 5, 2026

The source on `codex/presentation-interactions-sharing` includes reviewed E07 navigation and
adds the selected remaining E06 interactions plus E08 private review links. Document13/scene6 and
migration096 add image hotspots, accessible detail dialogs, stable internal controls, durable
host-broadcast reveals and explicit response-eligible branches. ReportV7 preserves old readers.
Migration097 adds version-pinned, expiring/revocable links with safe recipient projections,
per-page access checks and bounded private media proxying. No learner attempts, paid provider or
new hosted service is introduced. The full repository pipeline, 70 selected PostgreSQL cases and
eight production-browser workflows pass;
see the [E06](evidence/presentation-e06-completion.md) and
[E08](evidence/presentation-e08-private-sharing.md) records. Changes are merged in
[PR #199](https://github.com/riojung/pollingpops/pull/199) and remain undeployed.

### Presentation E07 sections and navigation November 4, 2026

The source increment on `codex/presentation-e07-navigation` adds named sections, a private live map,
stable block-ID jump/return and durable visited phases through document12/migration095. Numbered
order remains the default path. Closed activities retain their original windows, responses and
scores; linked rechecks remain indivisible. ReportV6 identifies presented/skipped blocks without
fabricating completion. The full repository pipeline, 64 selected PostgreSQL cases and four
production browser profiles pass; see the
[evidence record](evidence/presentation-e07-navigation.md). The source is included in the interactions/sharing branch and remains undeployed.

### Presentation E06 basic interactions November 4, 2026

The planned first slice is implemented locally on `codex/presentation-e06-basic-interactions`:
viewer-local reveal/hide panels, safe external links, native authoring/history tools and a shared
accessible outline across delivery surfaces. Scene5/document11 and migration094 preserve existing
activity, response, scoring and immutable-publication meanings. No AI provider or per-click job
is added. The full repository check, restricted PostgreSQL, focused tests and four production
browser profiles pass; see the [evidence record](evidence/presentation-e06-basic-interactions.md).
This source increment merged in [PR #198](https://github.com/riojung/pollingpops/pull/198) and remains
undeployed. The richer interactions are tracked in the E06 completion increment above; live
navigation is tracked in E07.

### Presentation E05 visual import November 4, 2026

Software is complete and merged in [PR #197](https://github.com/riojung/pollingpops/pull/197),
following E04's completion in PR #196. PDF/image-set conversion, private previews, ordered selection,
author-reviewed visual/reading slide pairs, safe retry identities and owned-media cleanup are
implemented. Migration 093 and a Node 26 converter runtime are required; AI credits and provider
configuration are not required. The full repository check, 93 migrations with restricted
PostgreSQL cases, four production browser profiles and the compiled renderer smoke pass.
See the [evidence record](evidence/presentation-e05-visual-import.md) and
[rollout requirements](runbooks/upgrade.md#presentation-visual-import-compatibility). This source
increment is merged and remains undeployed; E13 export and
manual/hosted/cost acceptance are separate.

### Presentation E04 moderated text November 4, 2026

Software complete and merged in [PR #196](https://github.com/riojung/pollingpops/pull/196),
following the first family in PR #195.
The second family adds open text and word clouds, host-only pending/approved/removed moderation,
body erasure, minimum-five approved public results and V5 report/CSV evidence. Moderation
advances event sequence without changing the response revision/window. Document v10,
response storage v3 and migration 092 require coordinated readers/writers; defaults and
historical meanings stay unchanged. See the [verification record](evidence/presentation-e04-moderated-text.md)
for the repository check, sixteen real PostgreSQL cases and 48 unique browser cases across
documented slices, plus remaining manual/device, hosted-rollout, cost and parity gates. This
increment is merged; hosted rollout remains pending. See the
[rollout instructions](runbooks/upgrade.md#presentation-moderated-text-compatibility).

### Presentation E04 opinion polls and rankings November 4, 2026

The first E04 family adds multiple-selection opinion polls and full/top-N rankings across
authoring, independent published Round copies, live responses, audience stage/Companion results,
and report/CSV evidence. Accepted responses remain unscored. Poll percentages count respondents;
ranking weights decrease from the total choice count and are separate from participant scores.
Results are anonymous aggregates for the current revealed question only.

These formats explicitly use document v9, response storage v2 and Report V4. Migration 091 and
a coordinated API/job/web reader-writer cutover are required; default document versions, legacy
content/hashes and existing report meanings remain unchanged. V4 retrieval requires
`includeOpinionResults=true`. See the [rollout instructions](runbooks/upgrade.md#presentation-opinion-formats-compatibility)
and [first-family verification record](evidence/presentation-e04-opinion-formats.md).

Repository checks, restricted PostgreSQL 17 and the final four-profile opinion workflows passed;
see the verification record for exact runs and limits. The moderated text and word-cloud
family is tracked in the newer entry above. This first increment did not close the epic or establish
physical-device, manual accessibility, hosted rollout, capacity, operating-cost or competitor
parity acceptance.

### Presentation E03 desktop delivery November 4, 2026

The presenter workspace now separates private speaker notes and next-slide preview from a
read-only audience stage. Notes and preview come from the session's frozen published version;
hidden planning slides and later draft/publication edits do not enter an existing session.
The local elapsed timer has explicit Start/Pause/Reset and refresh recovery. Right Arrow,
Page Down and Space advance through existing command receipts and revision fences while native
controls, editable content, modal dialogs and pending commands retain their keyboard behavior.

The audience stage has persistent join code, address and QR access, full-screen controls and an
explicit new-tab fallback when a popup is blocked. Its separate pass expires within one hour and
can be rotated or revoked without replacing host control. Stage reads omit creator cookies and
exclude private notes, future slides, participant records, moderation and unrevealed answers.
Migration 090 adds the stage credential role; deploy all matching readers before the first mint.

Repository checks, real PostgreSQL 17 and the production browser matrix plus focused viewport
rerun passed; see the [E03 delivery record](evidence/presentation-e03-delivery.md).
Actual screen sharing, managed-browser policy, manual assistive technology, physical devices,
operating cost/capacity and hosted rollout qualification remain open. A richer phone remote is
separate optional work; existing Companion scope and host control-pass rotation remain intact.

### Presentation E02 composition and information components November 4, 2026

The remaining E02 software scope is implemented locally: transient snap guides, persistent flat
groups, proportional group resizing, bounded rotation with attached connector anchors, editable
tables and deterministic bar/line/pie charts. Group arrangement preserves internal geometry,
semantic reading order and existing media authority. New information objects have visible data
tables, authored descriptions and staged CSV/TSV editing with discrete Apply/Undo steps.

Twelve original eight-slide native scenario decks cover broad creation without required activities;
the nine existing facilitated templates remain available. The gallery provides shared-renderer
thumbnails and keyboard-accessible full-deck previews. Explicit external HTTPS video and
captions/transcript links use existing rich text without provider embeds or automatic requests.

New persisted composition and data fields opt into scene v4/document v8. Older documents and
hashes, classic API default v2, blank native creation v7 and mutation envelope v2 retain their
representations. Full-document validation rejects oversized edits before history or autosave and
retains staged data/link inputs. No SQL migration, paid service, font download or entitlement is
added. See the [E02 acceptance record](evidence/presentation-e02-completion.md) and
[reader rollout](runbooks/upgrade.md#native-presentation-composition-compatibility).

Verification is recorded separately from observed creator usability, manual assistive technology,
physical devices, native browser zoom, operating-cost/capacity measurements and hosted deployment
qualification. Those evidence gates remain open; this is not a broad competitor-parity claim.

### Presentation design foundation E02 slice November 4, 2026

Native slides can opt into four color themes and system font/spacing tokens. Authors can apply a
design to all existing native slides, including hidden ones, without converting ordinary slides
or changing activities. Five layout presets reposition compatible existing objects; alignment,
distribution and visual layer controls preserve content, IDs, connectors and semantic reading order.
Image contain/cover and focal positions use existing private media, with complete images in the
narrow reading column. Fit feedback identifies text that needs more space.

The blank launcher now explicitly creates a styled native title/body slide; existing API creation
without that option retains its classic representation. Design and slide actions appear above
the canvas, with a prominent New slide/conversion path. Per-slide design/image limit failures
show local recovery guidance and preserve content without creating a save or history entry.

New design/image options use scene v3 and document v7. Existing scenes retain their JSON and
rendering until an author opts in; readers must precede writers. There is no new SQL migration,
font download, SDK or subscription entitlement. See the
[verification record](evidence/presentation-design-foundation.md) and
[upgrade boundary](runbooks/upgrade.md#native-presentation-design-compatibility).

At this earlier checkpoint, snap guides, grouping, rotation, tables/charts and complete scenario
templates were subsequent work. They are covered by the completion increment above. Creator
observations, manual accessibility, physical devices, capacity, operating-cost measurements and
deployed qualification remain open.

### Presentation E01 completion November 4, 2026

E01 is implemented locally, including visual slide hiding, linked-question filmstrip safeguards,
and durable ordinary-save retry receipts. Hidden slides remain editable and retained in draft
history/export; preview and immutable publication contain visible blocks only. Activities remain
explicitly visible. All-hidden decks require a visible slide or activity before publication.

An uncertain save retains its exact envelope across Retry and refresh, settles before subsequent
writes, and keeps the original revision fence. Divergent local recovery can be previewed,
downloaded or duplicated without silently replacing the current server draft. Recheck copies and
source removal preserve valid standalone activities; moves preserve source-before-recheck order.

Document v6 requires compatible web/server/readers and retains the existing scene and mutation
formats. No paid SDK, hosted API, new entitlement or SQL migration is introduced. See the
[E01 acceptance record](evidence/presentation-e01-completion.md) and
[rollout boundary](runbooks/upgrade.md#presentation-slide-visibility-and-save-recovery-compatibility).
Creator task observations, manual accessibility, physical devices and production qualification
remain open. E02 design quality and reusable components are the next implementation package.

### Presentation rich-text E01 slice November 3, 2026

Native text can explicitly opt into structured paragraphs, selected-range bold/italic, bullet and
numbered lists, and safe HTTP(S) links. Plain-text editing and paste preserve unchanged formatting;
rendering uses semantic React elements. Titles, object labels and reports use a validated exact
plain-text fallback. Existing plain-text slides retain their representations.

Formatted text uses Presentation v5 and scene v2; v4/scene v1 readers remain supported. Draft,
history, publication, session and Pack-insertion paths retain the selected version and immutable
baselines. This adds no dependency, migration or subscription entitlement. Compatible readers
must precede writers; older live clients require a reload before consuming formatted scenes.
See the [verification record](evidence/presentation-rich-text.md) and
[upgrade boundary](runbooks/upgrade.md#native-presentation-rich-text-compatibility).

Slide hiding is covered by the completion increment above. Persistent grouping, design tools and
release qualification remain open.
This implementation checkpoint does not establish deployment or broad competitor parity.

### Presentation direct editing E01 slice November 3, 2026

Native slides support pointer movement and bottom-right resizing on desktop, temporary
multiselection through Shift-click or checkboxes, shared group movement and safe selection
deletion. A pointer gesture previews locally and commits once on release through existing
autosave and Undo/Redo. Escape or pointer cancellation discards the preview. Connectors follow
their endpoints without changing IDs or semantic reading order.

Phones retain the reading column and keyboard, numeric and selection movement controls. This
increment changes no persisted contract, database schema, media authority or subscription cost.
The [verification record](evidence/presentation-direct-editing.md) describes its checks and limits.
Rich text and slide hiding are covered by the increments above. Persistent grouping, themes and
charts remain open, along with creator observations and deployment qualification.

### Native Presentation E01 slice November 3, 2026

The first native production-code slice adds independently positioned plain text, multiple private
images, labeled shapes and connectors to ordinary Presentation decks. Native slides use embedded
version 4 with a bounded public scene; existing v1/v2/v3 documents keep their representations.
Creation, explicit legacy-slide conversion, node/edge duplication, reading order and numeric/keyboard
geometry use the existing autosave, undo/redo, recovery and conflict path.

Publication freezes the scene and media references. Matching JS/SQL collectors retain scene images
across drafts, history and immutable versions; current-slide media routes enforce existing tenant,
credential, scan and lifecycle rules. Editor/preview/live rendering share native geometry and a
readable narrow-screen column. Notes and source metadata remain outside audience projections;
native titles appear in participation reports.

See [ADR 003](decisions/003-presentation-scene.md), the
[verification record](evidence/presentation-native-scenes.md) and the
[version-4 upgrade requirements](runbooks/upgrade.md#native-presentation-scene-compatibility).
This is a local implementation checkpoint. Pointer editing and temporary multiselection are
covered by the subsequent increments above. Persistent grouping,
themes, charts, creator timings, assistive-technology acceptance and deployment qualification
remain open; it does not complete E01 or establish broad competitor parity.

### Content-only Presentation E01 slice November 3, 2026

Complete, nonempty slide-only decks can now publish without adding an assessment. The existing
session lifecycle runs their slides, preserves credentials and revision-fenced command retries,
finishes normally and reconciles a durable report. Participant standings and the host competition
dashboard are omitted; reports show participation counts, slide titles and the facilitation
timeline. Empty/invalid slides, image publication checks and mixed-deck question/recheck rules
remain enforced.

This slice uses existing content layouts and existing feature/workspace rollouts. It does not
enable native scene publication, multi-image/shapes editing or the E00 prototype in production.
The [upgrade boundary](runbooks/upgrade.md#content-only-presentation-compatibility) requires
compatible readers before new publication and a compatible rollback image afterward. The
[implementation plan](presentation-implementation-plan-2026-11.md) keeps the remaining E01 work
explicit; this checkpoint does not close deployment or customer-validation gates.
The [local verification record](evidence/presentation-content-only.md) covers the real API/browser
journey and isolated PostgreSQL publication, media-reference and session-conformance checks.

### Presentation scene E00 local implementation November 3, 2026

The broad presentation-creation direction now has an isolated development lab at
`/dev/presentation-scene`, backed by strict independently versioned scene contracts. It edits
text, images, shapes and connectors from original 10/5/5-slide pitch/demo/training fixtures,
with pointer/keyboard movement, a numeric inspector, semantic reading order and explicit
browser-local save/reload. Production/test runtimes reject the route. It adds no production
scene writer or schema bump, billing change, live-session behavior or public feature entry point.

[ADR 003](decisions/003-presentation-scene.md) selects a Presentation-owned bounded scene with
pure Canvas primitive reuse. The [prototype record](evidence/presentation-scene-prototype.md)
records local checks, four-browser verification and the production-route denial. Human creator
timings and assistive-technology results remain unmeasured. This is the E00 implementation
checkpoint, not production readiness or feature parity.

The E01 slices above remove the assessment requirement and add the first native scene workflow
with coordinated JS/SQL asset retention. Existing v1/v2/v3 readers, Pack baselines and mutation
hashes remain authoritative through that integration.

### Target cleanup review follow-up November 2, 2026

The prepared-target driver now requires an acknowledged versioned cleanup write, including when
its initial read shows unchanged original text. That fences a timed-out server command that can
outlive browser shutdown. A definite 409 permits one further authorized read/write only when the
exact own pending proposal won the race; lost acknowledgements, unknown versions and competing
edits remain unresolved. Existing receipt reserves, rate limits and deadlines are unchanged.

The [follow-up evidence](evidence/canvas-target-cleanup-fix-2026-11-02.json) records 18 deterministic
cases using real repository version checks and a passing local two-actor driver rehearsal with
verified original-text restoration. The November 1 driver evidence below is historical for this
cleanup path. Sustained latency/transport and external acceptance gates remain open.

### Canvas readiness and local rehearsal checkpoint November 1, 2026

Merged baseline `3c536ca3ece7d6552b5857b405f3152da84836dc` has successful hosted CI, Security
and production-path smoke runs, recorded in the
[engineering checkpoint](evidence/engineering-ci-checkpoint-2026-11-01.json). The October 21
engineering-failure paragraph below is historical. The current unmerged increment still needs
fresh checks on its reviewed candidate; all fifteen release-ledger gates remain pending.

The remaining work targets evidence and operational readiness: continuous current-cap browser
soak tooling, a prepared-target normal-API runner, actual Canvas image/storage/scanner boundaries,
active ClamAV signature freshness checks and private health telemetry, and Canvas-specific device
and accessibility protocols. Account sign-in fixtures avoid a discarded page navigation, with
behavioral regressions preserving session validation and fallback. PostgreSQL bootstrap failures
now report fixed phase durations while retaining the original deadline and assertions.

The snapshot projection optimization was rejected after eight inconsistent timing trials; its
unapplied patch and all outcomes are archived. The capacity evidence also corrects the inherited
burst observer topology: its designated actor observes itself for one writer, and most samples
share the writer’s logical node. The new continuous mode uses another actor on the opposite
logical node. Neither local mode establishes independent-host or all-to-all delivery.

Local continuous validation completes 3,600 writes over fifteen minutes with all correctness
checks passing, but acknowledgement p95 is 3,502.4 ms against the unchanged 2,000 ms gate.
Cross-logical-node paint-opportunity p95 is 1,902.57 ms and still misses the separate 500 ms
roadmap target. The two-actor prepared-target functionality rehearsal passes and restores its
original synthetic text. These measured outcomes are retained in the capacity evidence; the
performance gate remains open.

The real Canvas/Idea Board media pipeline passes three cases across two suites, including a
Node 22.23.4 confirmation, against disposable MinIO and a fresh active ClamAV engine. It verifies
representative private image bytes, saved-version retention, export, sharing/guest fences and
cleanup with in-memory tenancy. The [media evidence](evidence/canvas-media-pipeline-2026-11-01.json)
keeps that boundary separate from deployed and at-capacity browser acceptance.

The CI fixture rehearsal reproduces the intermittent WebKit Results failure, then avoids its
discarded dashboard by installing history mocks before sign-in and landing directly on Results.
Fresh and cached paths share a validated local return destination; other callers keep the dashboard
default. The original empty-error assertion, cancellation filter and accessibility audits remain.
Three repetitions each of Results and Sessions pass in Linux WebKit with no retries or resource
guard stops. The [CI fixture evidence](evidence/ci-fixture-rehearsal-2026-11-01.json) retains the
initial failure, sanitized trace correlation and successful confirmation separately. Cancellation
is inferred from timing; no generic console-error suppression is introduced.

Final Node 22 repository verification passes formatting, lint, types, tests and production builds,
including 333 passing smoke-support cases and one existing skip. Alert rules/routing, the
unchanged-deadline PostgreSQL bootstrap case and readiness-ledger validation pass. The
[local validation record](evidence/local-readiness-validation-2026-11-01.json) distinguishes those
checks from the sustained performance failure and the remaining external gates. All owned local
services/tunnels and media data are removed; the existing user stack is preserved.

The user selected local rehearsals while staging access is arranged. Actual target deployment,
physical devices, human accessibility review, operational exercises and independent acceptance
remain pending. No limits are raised, no remote environment is provisioned, and local results do
not turn those gates into accepted evidence. See the
[capacity evidence](canvas-capacity-evidence.md) and
[target rehearsal runbook](runbooks/canvas-target-capacity.md).

### Competition dashboard October 27 2026

The product-owner-selected IDEA-016 extends the existing Round leaderboard into a shared host,
projector and participant dashboard with explicit first/second/third places, expandable standings,
personal rank/movement/points gaps and retained final results. Newly created competitive Rounds
carry an additive durable released-score ledger; public standings update at main-question reveal,
not answer acceptance. Early end does not release the active question. Private results omit the
competition payload, and opinion-only sessions cannot declare winners. Answer receipts now confirm
acceptance without a score; optional contract compatibility is retained.

Presentation hosts receive a staff-only dashboard on their existing authorization boundary, and
participants see their own rank/score at finish. Public Presentation podiums require a separate
visibility decision. Existing active Round states without the ledger retain their prior UI.
See the [implementation plan](idea-016-competition-dashboard-plan.md) for behavior and verification.
Local implementation does not change the release ledger or establish a deployed rollout.

The same-day [Kahoot visual refinement](idea-016-kahoot-scoreboard-refinement.md) extends that
foundation with original graphical race/podium treatments, table and motion controls, replayable
celebration, biggest-climb recognition and optional released gain/streak metadata. Incorrect or
missed scored questions reset streaks; recovery/opinion interactions are neutral. Recognition adds
no bonus points or scoring changes, and reduced-motion choices take priority over decorative effects.

### Rich idea boards October 21 2026

The follow-up on `codex/rich-idea-boards` extends each moderated idea with up to three scanned
images, an editable sketch, and three website/social-post link cards. A link can use one of the
idea's uploaded images as its thumbnail. The sketch supports pen strokes, shapes, arrows and
text with pointer and keyboard editing, undo and redo. Cards use the same approved/own/pending
projections as text, and voting still freezes their content.

Migration 076 adds board/guest upload provenance and bounded reservations. Board images cannot
be read or completed through the generic creator media APIs or referenced from other authored
content. Authenticated binary reads recheck current visibility, membership and expiry after
storage access. The storage finalizer publishes the exact bytes scanned rather than copying a
quarantine object that a still-valid upload ticket could replace. Client reads are lazy, share
duplicate requests, bound concurrency and honor retry delays; removal revokes local blob URLs.

Existing version 1 plain-text documents and receipt hashes retain their shape. Rich payloads need
matching server/web readers; no stored-row rewrite is required. Images require configured
storage and malware scanning, while text, sketches and links remain usable without that pipeline.
This branch does not enable features in the running customer environment. See the
[implementation plan](idea-006-brainstorming-boards-plan.md) and
[upgrade notes](runbooks/upgrade.md#rich-idea-attachments-and-sketches).

Local verification covers the full repository check, 197 active PostgreSQL tests, six production
browser journeys across desktop Chromium, mobile Chromium and mobile WebKit, and a real
disposable MinIO/ClamAV image pipeline. Browser journeys include strict automated accessibility
checks at 320px and light/dark layout evidence. The pipeline verifies scanned byte delivery,
moderation visibility and removal; it uses an in-memory repository, with database persistence
validated separately. These are local engineering results, not hosted release acceptance.

### Current engineering revalidation October 21 2026

The current `main` candidate `427f3e6` has failing hosted CI, Security and Production-path smoke
runs. The release ledger therefore reopens `source-ci` and `local-production-smoke`: all fifteen
gates are pending, including the thirteen unchanged external or human-evidence gates. Earlier
September engineering passes remain historical evidence and do not accept this candidate.
Repairs and local checks need fresh successful main-push runs for the exact reviewed candidate
before those two gates can be accepted again. See the
[recent-changes catchup evidence](evidence/recent-changes-catchup.md).

### Beta release engineering preparation October 17 2026

The preparation branch starts from `main` candidate
`1d8eeb760bf7322867005cdf37778dcb9cd4eb48`, which includes IDEA-006 and the Grafana upgrade repair.
GitHub Actions was re-enabled after operator authorization. The seven required PR check contexts
remain unchanged. Main-branch enforcement still awaits a second human collaborator with write
access who accepts the independent-review responsibility; the release-tag controls also require
their documented independent review.

Fresh local `CI=true VITEST_MAX_WORKERS=1 pnpm check` passes, including strict
types, tests and production builds. A fresh `pnpm audit --audit-level low --json` reports no
advisories across 642 dependencies. Local `gitleaks`, `syft` and `trivy` executables are unavailable;
the hosted Security workflow supplies secret scanning, SBOM generation and CodeQL.

A manual [production-path smoke run](https://github.com/riojung/pollingpops/actions/runs/39078085458)
against that exact `main` commit exposed a stale smoke call to the now-blocked public
`/v1/admin/features` path. The follow-up exercises authenticated operational controls inside the
disposable server container and asserts that public GET/PATCH access remains blocked. Its full
production-path follow-up passed that boundary and reached the restore drill, which exposed a
second harness race: a background heartbeat can change a row between the source inventory and
`pg_dump`. The drill now imports one exported snapshot for both operations while retaining full
durable-table and row comparisons.

Fresh PR CI also exposed a parallel PostgreSQL fixture race and a summary test that assumed
response-body parsing would finish within eight microtasks. Both PostgreSQL suites now initialize
their restricted test login under a shared transaction lock; fresh-cluster standalone and parallel
runs pass, including 196 tests in the combined run with one existing skip. Summary tests await
actual request/render completion and exercise delayed response bodies. Three password integration
cases retain real scrypt and all assertions with bounded per-case budgets for shared CI CPUs.

The first complete feature-off browser run exposed stale CSV upgrade copy in two journeys and
a dark-mode sign-in link contrast failure on mobile WebKit. The journeys now check retained-room
coverage copy, the pricing destination, absent download controls, and authenticated CSV/JSON API
denials. The sign-in header link uses the theme foreground directly; light/dark browser checks
assert its rendered color and retain the complete axe scan.

The expanded beta matrix also exposed intrinsic sizing defects in the shared workspace header
and narrow Presentation reports. The search column can now shrink around header actions, and
report content wraps within its grid with timeline times on a separate row on small screens.
Browser regressions exercise alternate system-font metrics at 1280px and real reports at 320px.
Named Sessions history collections use semantic sections. Stale password-availability copy,
Survey textarea locators, join-protocol expectations, and Firefox control-character insertion
fixtures are corrected while preserving the entitlement, accessibility and submission checks.
The summary accessibility journey uses the real saved Dark preference with a light system
preference, retaining exact theme and axe assertions despite Firefox media-emulation drift.

The beta CI step explicitly opts into the existing session-summary and idea-board writer
journeys. Their default-off test switches previously skipped eight profile cases. These use
isolated in-memory fixtures; the shared-workspace suite retains its single worker.
The serial hosted run passed 240 of 302 beta cases without failures before exhausting its
45-minute outer budget; the remaining beta cases and administration suites were incomplete.
CI now gives each beta browser profile its own runner and seeded workspace, retaining one worker
within each profile. Feature-off and administration journeys execute once in a separate job.
The required `browser-smoke` aggregate fails unless both groups succeed, including every matrix
profile. Individual case deadlines, retries and assertions remain unchanged.

Unit CI bounds package tasks and Vitest workers independently instead of multiplying the
default package and worker pools. The worker setting is explicitly included in Turbo's strict
test environment. The separate restricted PostgreSQL job keeps its normal parallel execution.

The image scan isolated high-severity advisories to unused package managers inherited from the
Node base image. Server, web and control runtime stages omit those tools while retaining Node
entry points and build-stage package installation. The image canary now builds and scans the
control image too, and executes non-root checks for runtime assets, licenses, migration/jobs
entry points and the bundled administrator CLI. Its existing scan-reporting policy is unchanged.

The initial hosted Security run passed dependency review, the dependency audit, third-party
notices, the PR-commit Gitleaks scan, source SBOM generation and CodeQL at `2e48656`. See
[the readiness PR](https://github.com/riojung/pollingpops/pull/135) for exact follow-up commits and
hosted outcomes. At that point release preflight required all three checks on the main push.
The [current release qualification policy](runbooks/repository-governance.md#release-controls)
uses dedicated full CI and Production-path smoke runs for the exact release candidate.
The readiness PR's reviewed merge supplied the normal PR-to-main path.

Staging will use AWS EC2; the instance is not ready, and its region, application/media domains,
verified SSH host key and provider configuration remain inputs. The checked-in staging config
still contains example hosts and is correctly rejected by the deployment preflight. The
[beta preparation handoff](runbooks/beta-release-preparation.md) sequences configuration,
protected staging, signed images, deployment, operational exercises and independent acceptance.

At this preparation checkpoint, two historical engineering gates were recorded complete,
while twelve beta-preflight gates and the signed-release gate remained pending. The October 21
revalidation above supersedes those engineering statuses. Local checks,
restored Actions and prepared runbooks do not supply human-review, hosted-operation or customer
study acceptance.

### IDEA 006 Brainstorming and prioritization boards October 16 2026

Implemented locally on `codex/idea-006-brainstorming-boards` after auditing IDEA-004 and IDEA-005
as complete for their selected, merged scope. See the
[board implementation plan](idea-006-brainstorming-boards-plan.md) for boundaries and rollout.

- Independent boards collect ideas before, during or after a meeting, without a live Round or
  Presentation parent. The workspace **Idea boards** entry and classic dashboard link lead to
  creation and management; guests use direct accountless participant links.
- A fixed `draft → collecting → voting → closed` lifecycle supports moderated submissions,
  terminal text removal, collection visibility, manual groups, and one final bounded ballot per
  guest credential. Ideas, groups and moderation freeze when voting begins; totals appear at closure.
- Anonymous boards collect no nickname; alias boards use explicit board-only names. Host, guest
  and account projections omit internal guest IDs, access hashes and other guests' ballots.
  Pending text is moderator-only except for the submitter's own view.
- Server-generated board IDs are independent of workspace retry keys. Deleted or purged links
  cannot be repointed by reusing their UUID as a creation key, even from another workspace.
- Migration 074 adds a bounded versioned aggregate with forced tenant RLS, immutable policy and
  deadlines, serialized writes, deletion and retention. Reads and writes evaluate fresh clocks
  after database/admission waits to enforce closure and expiry. Account exports recheck expiry
  before projection, including when later export queries wait, before the purge worker runs.
- Admin **Features → Brainstorming boards** controls availability and Free/Pro/Team assignments.
  Inherited defaults require `FEATURE_IDEA_BOARDS` and the core-parity allowlist. New boards are
  disabled by default; retained reads, explicit closure and deletion survive creation pauses.
- All ten locales include the board workflow. Native labelled controls, readable theme colors,
  grouped checkboxes, responsive layouts and recoverable idempotent writes support browser use.

Verification complete for the selected local increment: the full repository check passes with
`CI=true TURBO_ENV_MODE=loose VITEST_MAX_WORKERS=1 pnpm check`, including formatting, dependency
closure, lint, strict types, package/support tests and production builds. The worker limit avoids
an observed local Vitest fork-worker temporary-file failure without changing test assertions.
Suites include 382 contract, 259 DB unit, 784 server, 1,003 web and 248 support tests.

The isolated restricted PostgreSQL suite passes 195 tests with one existing skip, including tenant
RLS, concurrent final ballots, restart, deadline/lock races, deletion and expiry. Deterministic
regressions cover all seven read paths, creation retries, delayed account exports and the guest API.
Its temporary
database container was removed after verification. All three real production-browser journeys pass
on desktop Chromium, mobile Chromium and mobile WebKit, covering anonymous/alias admission,
collection, approval/removal, grouping, final ballots, refresh, closure, deletion, classic navigation
and cookie/referrer omission. Narrow automated axe checks and light/dark 320px/desktop screenshots
pass; form controls and wrapped long text were visually inspected. No production enablement,
Firefox, manual assistive-tech, native-speaker or physical-device acceptance is claimed.

### Shared Idea Board canvas pilot October 29 2026

Implemented orders 0–4 of the [canvas plan](idea-board-canvas-implementation-plan.md): board-only
same-organization sharing, separate-workspace collaboration, typed canvas editing and connectors,
actor-scoped undo/redo, explicit conflict recovery, transient opt-in presence, and live metadata
streams with authorized snapshot recovery. Guided guests retain private intake, moderation and
final ballots alongside a facilitator-published canvas. Starting voting freezes both canvas
and legacy workshop edits. Migration 079 supplies normalized bounded storage and lifecycle guards.

Creation, sharing and live delivery have independent default-off operator policies. Matching
Compose and service-launcher configuration, admin feature controls and backward-compatible
deployment receipts support their rollout. Canvas HTTP action/conflict/latency and stream/outbox
metrics use bounded labels without content or principal identifiers.

The 500-object/20-editor restricted PostgreSQL smoke passes correctness, retries, RLS and
durability; durable acknowledgement p95 measured 821ms on the local test instance. This does
not measure post-commit peer delivery, rendering, physical touch hardware or production capacity.
These October 29 timings precede Orders 5–6 and do not establish their capacity. Orders 5–7 were
outside that initial increment; Orders 5–6 are described below. AI, full offline editing and
character-level coauthoring remain outside the selected scope.
See the [architecture decision](decisions/002-idea-board-canvas.md),
[user guide](user-guide.md#idea-boards-and-shared-canvases) and
[upgrade instructions](runbooks/upgrade.md#shared-idea-board-canvases).

### Canvas productivity Order 5 October 30 2026

Implemented frames and geometric groups, multiselect and bounded atomic layout, inherited locks,
freehand drawing, private scanned images and HTTP(S) link cards. The outline and numeric controls
provide alternatives to dragging; all new controls cover ten locales. Workshop moderation,
publication, protected guest ideas and the voting freeze continue to govern these tools.

Migration 080 adds Canvas V2 metadata and board-image provenance. Strict V1 requests retain their
original retry fingerprints; matching readers upcast retained scenes and undo history. Private
JPEG/PNG/WebP uploads require scanning and alternative text, with 10 MiB per file, 100 lifetime
reservations and 200 MiB reserved per board. Current objects and retained inverse history keep
media referenced; deletion, expiry and pruning use the existing cleanup pipeline.

Seven original English-content starters have localized previews and editable setup. Guided
creation checkpoints separate source/canvas keys and the acknowledged workshop ID in bounded,
user/workspace-scoped tab storage. Retries resume the unfinished step, stale account/workspace
context is rejected before creation, and an existing workshop can be kept without its canvas.
Successful product logout clears saved setup, including the administrator-revocation warning path.

Validation passes full `CI=true TURBO_ENV_MODE=loose VITEST_MAX_WORKERS=1 pnpm check`, 64 canvas
memory/restricted-PostgreSQL cases, 116 legacy PostgreSQL cases and 16 canvas HTTP cases. Ten
canvas browser journeys and two legacy workshop journeys pass, including Chromium/WebKit mobile,
320px layouts, reduced motion and light/dark accessibility checks. Image descriptions and link
actions remain available in Object outline. Browser image tests use mocked object storage and
scanning; this increment does not
establish a production media-pipeline result, physical-touch acceptance or production load,
commit-to-peer latency or rendering performance. Orders 6 and 7 follow below; higher canvas
limits remain gated on separate evidence.

### Canvas facilitation Order 6 October 30 2026

Implemented locally on `codex/idea-board-facilitation` from merged `main` baseline `db6dade` after
Order 5/PR #166. This increment adds object-anchored team discussions, a server-clock timer,
optional presenter following, permission-safe region exports and bounded manual saved versions.
Controls cover ten locales. The full repository check and desktop/mobile browser acceptance pass
locally; deployment and production performance acceptance remain separate.

An independent facilitation V1 protocol leaves strict Canvas V1/V2 requests and accepted receipt
hashes unchanged. Migration 081 adds forced-RLS comment/message, timer and checkpoint tables plus
source/author cleanup and historical media references. Viewers read team comments without posting;
eligible editors edit/delete their own messages, and owners/facilitators resolve and moderate.
The guest facilitation projection contains the timer only, with no threads or saved history. Failed comment drafts
stay in memory for explicit retry/review. Timer controls are revision-fenced, use server time,
support 5 seconds–2 hours and never change workshop phases.

Presentation is an opt-in, live-update-gated, 15-second Memory/Redis lease with atomic compare-and-set
fencing. Pan, zoom, Escape, access loss or expiry ends following. Team members may receive a
viewport; guests receive only an explicitly published frame, without private team coordinates or
presenter identity. Cache tests use two real Valkey clients for contention and stale-lease cases.

Exports produce a closed authorized SVG or local PNG for the whole board, current view or selected
frame area, excluding pending content, credentials and system identity metadata. Limits remain
25 image placements, 10 MiB per image, 20 MiB per export, 15-second server-render/local-conversion
budgets and 4,096 pixels per output side. Manual checkpoints allow ten versions, 2 MiB per scene
and 4 MiB in aggregate. Preview and historical media reads use current access and moderation.
Layout restore changes existing-object geometry only, with current version fences, locks,
protected cards, coherent frame/group movement and at most 50 updates; it never restores text,
visibility, media identity or deleted objects.

The rollout requires coordinated maintenance: drain/stop every old API writer and cleanup jobs
process, apply 081, and start only matching facilitation-aware server/jobs/web images before
admitting checkpoints. There is no independent checkpoint-admission switch. Keeping 081 installed
does not make an 080 writer safe: it can remove references held only by checkpoints. Do not roll
back to 080 server/jobs writers after checkpoints exist; use a compatible image set or forward
repair. A creation-policy pause does not fence existing writes or cleanup workers.

Validation passes `CI=true TURBO_ENV_MODE=loose VITEST_MAX_WORKERS=1 pnpm check`, including
1,487 web tests, 925 server tests, strict types, lint and production builds. All 17 configured
canvas browser cases pass, covering comments and viewer permissions, timer and optional guest
following, real SVG/PNG downloads, safe layout restore, and Chromium/WebKit at 320px in light
and dark themes. Three follow-up export/mobile cases also pass after correcting the Download
button's touch target. Visual review confirms the desktop and mobile export controls. The drawer
regression retains unsent comments, version names and exact retry identity while hidden,
preserves navigation warnings, and verifies that retrying a lost response creates no duplicate.

Separate integration evidence includes 324 restricted-PostgreSQL passes (80 canvas cases, with
one existing skip in the run), 21 facilitation/presenter HTTP cases and ten cache conformance
cases including real Valkey. Response-delivery regressions reject stale history and discussion
snapshots after canonical ideas are removed; saved-version media tests cover current permissions,
credential boundaries and independent cache lifetimes. An independent review's confirmed
source-removal race and drawer-toggle draft loss were fixed and independently rechecked.
The 500-object, 20-editor pilot and workshop allowance of 300 ordinary objects are unchanged.
No production media-pipeline, physical-touch, load, post-commit peer-latency or rendering-performance
measurement is established for Order 6. Order 7 and AI remain outside this increment.

See the [user guide](user-guide.md#idea-boards-and-shared-canvases),
[upgrade procedure](runbooks/upgrade.md#canvas-facilitation-exports-and-saved-versions) and
[architecture decision](decisions/002-idea-board-canvas.md#facilitation-and-historical-views).

### Canvas diagrams, activity references and capacity Order 7 October 30 2026

Implemented on `codex/idea-board-diagrams-and-links` from merged `main` baseline `6a8e828` after
Order 6/PR #167. This increment adds diamond/parallelogram nodes, visible connector labels,
cardinal ports, straight/elbow routes, solid/dashed strokes, arrows and palette colors, node
rotation/layer controls and the original **Flow to action** starter. Shared geometry covers live
rendering, bounds and authorized SVG/PNG export. Inspector/outline workflows and ten-locale controls
accompany pointer interactions.

Current Canvas scenes advance to V3, preserving frozen strict V1/V2 inputs and canonical retry
hashes. Deterministic upcasters cover old scenes and undo history. Saved-version views independently
advance to V2 with V3 objects; facilitation commands stay V1. Captured template-intent versions keep
old uncertain retries unchanged. Additive migrations 082/083 require coordinated matching V3
server/jobs/web images and all existing checkpoint-aware media cleanup guarantees from 081.

Round and Presentation builders can link exact manual saved versions as private authoring aids.
The independent V1 reference protocol stores IDs, not copied scenes or images. Source owners with
target edit access create/remove links within one workspace; all metadata, preview and image reads
intersect current source/target authority and moderation. Read deadlines are checked after the
outer transaction resolves, including delayed COMMIT responses. Target-scoped image transport,
source watches, target polling and preview TTLs clear stale content without granting source access.
There are 20 links and 2,000 operation receipts per target, with deletion headroom, exact retries,
unique live IDs and target-scoped tombstones. Source/version/target deletion cascades; creator
deletion clears attribution while organization-owned content remains. Published/participant/live,
activity/image export and duplication payloads do not include these references. Authorized account
exports include bounded reference metadata for owned workspaces.

The mixed-scene repository harness and separate production-browser/two-node harness record actual
profiles, hashes, distributions and correctness. Map-indexed persistence comparisons avoid repeated
linear scans. A 350→200 ms notification batching experiment worsened the observed run and was reverted;
stronger coalescing/final-event tests remain. Local 500-object/20-editor production-browser runs
passed correctness but failed declared acknowledgement smoke gates and the 500 ms peer target.
The supported setting measured HTTP acknowledgement p95 2,086.80 ms and repository-resolution-to-
visible-peer-paint-opportunity p95 895.61 ms; this is not exact SQL COMMIT or physical-pixel timing.
See [capacity evidence](canvas-capacity-evidence.md) for full distributions and limitations.

Higher limits remain gated. The 500-object/2 MiB bound, workshop reserve and all license/grant,
receipt/history/media allowances are unchanged; 20 editors is a workload target, not an admission
cap. Physical-device, realistic media, staging topology and sustained saturation evidence remain
pending. No AI functionality or new external assets/dependencies are introduced.

Validation passes `CI=true TURBO_ENV_MODE=loose VITEST_MAX_WORKERS=1 pnpm check`, including
1,555 web tests, 935 server tests, strict types, lint and production builds. The restricted-PostgreSQL
core/migration/platform run passes 326 tests with one existing skip. Link-specific contract/API/DB
verification passes 85 tests with six skips, including 24 new completion-boundary cases that execute
real PostgreSQL COMMITs before advancing the injected clock.

The original 24 desktop/mobile canvas browser cases pass across the broad run and focused reruns.
The first run's old V2 expectation was updated to the current scene-version constant. A WebKit
theme-switch contrast failure combined old light foregrounds with new dark backgrounds; the focused
case now requires inherited colors to match the active theme before running unchanged full Axe
checks. No production palette was changed. Visual inspection covers desktop and narrow mobile
diagram controls, picker/previews, light/dark themes and saved-layout SVG/PNG exports. Browser media
fixtures still substitute storage/scanning, and neither these results nor the load reports establish
physical-device, production-media or deployed staging acceptance.

A follow-up review fixed preview resets when the realtime stream is unavailable. Transport failures
retain a fresh authorized scene while the target proxy refreshes it; denied events, source changes,
revocation, failed preview reads and the five-second freshness deadline still clear content. Only a
successful authorized response renews that deadline. All 31 focused snapshot-link unit tests pass,
including fallback/expiry races and stale-response fencing. Three desktop snapshot journeys pass,
including the added persistent-503 case that preserves actual scene/outline DOM identity and pan
position across reconnects and successful reauthorization, then clears the scene on target denial.
The reviewer independently rechecked the fix without finding a privacy regression.

### CI stability and canvas profiling follow-up October 31 2026

Work starts from merged PR #168 / `6cb8e2e` on `codex/ci-and-canvas-performance`. The previous
`main` already failed the Node 22 stream-shutdown, dependency-audit, browser and web-image checks.
The fixes preserve the existing assertions, rate limits and required aggregate browser context.

- Node 22 could retain an unused replacement TCP connection after an aborted fetch. Shutdown now
  closes sockets that have not sent data, lets admitted HTTP requests drain, and ends long-lived
  NDJSON sockets after their final bytes. The original two-second shutdown assertion remains;
  all 13 focused stream/lifecycle cases pass on Node 22 and Node 26, with an independent recheck.
- The web image cannot resolve a server-only source import from a web unit test. The real
  producer/consumer SVG interoperability case now lives in repository support tests, alongside
  coverage for styled diagrams. Web unit/type coverage remains enabled. The isolated production
  web image builds and serves `/signin` with HTTP 200.
- Dependency overrides update `ip-address` to 10.7.4, `fast-uri` to 3.1.9/4.2.3, and `minimatch`
  to 11.0.3 for its four current parent versions. Upstream advisories cover
  [IP parsing](https://github.com/beaugunderson/ip-address/security/advisories/GHSA-rxp7-6hxx-x8q5),
  URI [scheme](https://github.com/fastify/fast-uri/security/advisories/GHSA-w74x-v6f9-j3xg),
  [host](https://github.com/fastify/fast-uri/security/advisories/GHSA-wjr9-j795-jxcr),
  [relative-path](https://github.com/fastify/fast-uri/security/advisories/GHSA-xhq7-xmqj-769h) and
  [suffix-reference](https://github.com/fastify/fast-uri/security/advisories/GHSA-333x-w4r6-6crp)
  handling, and [glob matching](https://github.com/isaacs/minimatch/security/advisories/GHSA-g3hv-75wg-m249).
  The affected consumers use retained matcher APIs; compatibility checks include real tracing
  and IPv6 rate limiting plus 43,420 old/new matcher comparisons. Frozen install, audit at the
  unchanged low threshold, and byte-identical notices regeneration pass. Audit reports zero
  vulnerabilities across 638 dependencies. Generated notices include the new Blue Oak licensed
  `@isaacs/nonrecursive-glob-match` dependency.
- Core browsers run as four fresh-API jobs instead of sharing one IP budget across all projects.
  The matrix keeps all 148 cases; business/control/local-admin journeys remain on its Chromium
  job, and `browser-smoke` still requires every core and beta result. PostgreSQL fixture workers
  are bounded to one after a fresh `main` run exceeded the baseline migration test's existing
  five-second deadline. The unchanged suites pass 244 Node 22 cases with one existing skip locally;
  the hosted resource-sensitive failure was not reproduced locally.
- Browser fixes scope duplicate participant labels to the roster, select the visible rehearsal
  card through its real interaction, derive Recovery answers from authored starter metadata and
  explicitly select timed mode for its lock/distribution journey. The visible brand name uses
  the active theme token, including inverted treatment, so dark-mode contrast remains meaningful.
  Administrator fixtures assert the personal-workspace boundary and create a real organization
  for the credit-grant journey instead of assuming personal accounts appear in the organization menu.

All 495 distinct browser cases are validated on Node 22: 148 core, 328 beta and 19 administration.
Chromium/WebKit run natively on macOS. Firefox's macOS binary could not launch even with a clean
pinned download; its matching Playwright 1.64.1 Linux/Ubuntu 26 ARM64 remote server validates the
Firefox journeys. The Firefox beta broad run had 100 clean passes, one flaky navigation case and
one remote-download test failure. Both repaired cases then passed three repetitions with retries
disabled, and Chromium confirmed both repairs. Local admin's full eight-case rerun passes after
two fixture repairs; the other completed projects pass without retries. These are automated
browser results, not physical-device evidence.

The full Node 22 `CI=true TURBO_ENV_MODE=loose VITEST_MAX_WORKERS=1 pnpm check` passes, including
1,554 web, 937 server, 419 database and 295 repository-support tests plus production builds. Existing
environment-gated skips remain. Hosted confirmation requires the updated branch's workflows;
the standalone web-image verification does not claim a full production-media Compose smoke.

Capacity measurements retain the current 500-object/20-editor workload and all product limits.
An opt-in harness-only profiler records numeric operation/query correlation, fixed SQL
categories, row counts, pool waits and sampled pressure. It retains no SQL, parameters, identities,
bodies or error text, excludes setup/warm-up, and discloses truncation/censored work. Its 11 helper
and configuration cases pass on Node 22 and Node 26.

The measured baseline identified repeated license reads, full history hydration on ordinary
scene reads, and pool/board-lock contention. The implementation reuses license facts only within
the existing locked transaction, adds a distinct read-only scene/history-head projection, parses
current objects once, and skips provably empty DELETEs against complete locked originals. It
preserves authorization, real removals/cascades, receipts, contract versions and all limits.
All 369 selected database cases pass with one existing skip; all 25 Canvas desktop/mobile
journeys pass. A pre-existing PostgreSQL retry-test ordering assumption reproduces on the
baseline and now compares every object field by identity.

Three alternating profiled pairs provide 600 measured commands per variant. Candidate
acknowledgement p95 is 1.64–1.71 seconds versus 2.45–2.59 seconds on the CI-only baseline.
With profiling disabled, p95 is 1.78 versus 2.43 seconds; peer paint-opportunity p95 is
1.12 versus 1.78 seconds. Every run passes correctness; every candidate passes the unchanged
smoke gates. The 500 ms peer roadmap target and staging/device/media/soak qualification remain
open, so no capacity increase is authorized. See the [per-run capacity evidence](canvas-capacity-evidence.md#october-31-2026-node-22-comparison)
for distributions, hashes, limitations and required next measurements.

### Canvas delivery and remaining CI follow-up October 31 2026

This increment starts from merged PR #169 / `7282d5c` on `codex/canvas-delivery-and-ci`.
It retains authentication budgets, browser assertions and deadlines, contract versions, and
all product limits.

The verified-signup fixture uses a separate anonymous context while retaining the authenticated
control session. Competition fixtures match the presenter popup to the host device viewport and
close the completed host tab before exercising the two audience surfaces. The beta participant
journey removes an unused synthetic admission while retaining its three distinct real browser
participants and their saved, unsaved and confidence-first assertions. Production-media settings
now select Appearance and Privacy and data through the actual tabs. Template filter labels use
the normal foreground token; the theme test also waits for genuinely inherited copy to reach its
existing palette before running the unchanged accessibility audit.

The full guarded local production-media Compose path passes image builds, migration, API smoke
and scanned-media browser flow. Full Linux WebKit core passes all 37 cases with two workers and
zero retries. The beta broad run passes 60 of 62; its intermediate label-token mismatch is repaired
and all three affected mobile palette/template cases pass with zero retries. Recovery Pack's
local library-link stall remains a validation limitation. Both the broad beta run and a controlled
23-active-Round trial record an owned-container OOM kill. The controlled trial matches 11 drafts
and 12 published Rounds with one visible, focused page; synthetic content differs. Native launcher
exit zero does not rule out a killed child. These local observations do not establish the cause of
the hosted CI failure. Diagnostic resources were removed; the user's existing services were
preserved. Updated hosted workflows remain required.

Harness-only fixed-origin profiling distinguishes presenter, scene, command and stream work.
Numeric request groups describe partial measured windows and do not imply HTTP lifetimes.
The reconnect oracle requires both renewed transport and observed content, independently of their
arrival order, within its existing budget; it measures the later completion rather than accepting
polling alone. A pre-fix incomplete reconnect run remains excluded from accepted paired evidence.
The creator presenter read now owns the requester's two fresh Canvas authorizations, captures the
original principal, and completes feature/session guards before the final authorization and
expiry/sequence fences. Active presenter ownership/frame, guest and mutation paths retain their
existing checks. All 18 focused presenter API cases and server semantic typechecking pass. Three
profiled confirmations and a profiling-off control pass correctness and smoke gates. Latency ranges
overlap the baseline; the measured benefit is fewer duplicate authorization calls, not an established
tail-latency win. The 500 ms peer target remains open and no capacity increase is authorized.

A covered-notification client experiment passed 60 focused client/hook/preview cases and semantic
typechecking, but peer p95 worsened in all three profiled comparisons and the profiling-off control.
It is excluded from the production change. Its [archived patch](experiments/canvas-covered-notification-refresh.patch)
supports reproducing that rejected experiment; the existing 350 ms client batching and
manual/five-second reads remain. See the [capacity evidence](canvas-capacity-evidence.md) for
the measurements and still-open deployment, physical-device, realistic-media and soak gates.

The combined retained source passes the full Node 22
`CI=true TURBO_ENV_MODE=loose VITEST_MAX_WORKERS=1 pnpm check`, including production builds.
All 25 dedicated Canvas desktop/mobile browser cases and both changed core fixtures on desktop
Chromium pass with zero retries. Existing environment-gated test skips remain.

### Export deadline and browser CI diagnostics October 31 2026

Merged [PR #170](https://github.com/riojung/pollingpops/pull/170), `c041b40`, passes all four
hosted core-browser projects and three beta-browser projects. Its package check times out on the
200-checkpoint PDF export; the security job flags three occurrences of two public source
fingerprints; mobile WebKit stops on a runner shutdown signal without a reported assertion or
retained trace. These are separate observations, and the earlier local OOM does not establish
the cause of that hosted shutdown.

PDF wrapping and drawing now share PDFKit's existing word-layout cache through its public
measurement API and the same registered localized fonts. PNG measurement is unchanged. One
local cold, CPU-profiled comparison under the existing 128/32 MiB worker heap limits reduces
rendering from 4.70 seconds to 1.16 seconds. Both outputs have 157 pages and 910,942 bytes with
identical extracted text and geometry, including the final checkpoint. Raw PDF bytes differ.
All 15 export tests pass, including ten locales, CJK/emoji, tagging, output caps and queue/timeout
behavior. The production ten-second deadline, outer test budget and complete fixture remain.
This single comparison is not a hosted tail-latency guarantee.

Secret scanning retains the default detectors. The generic-key exception requires the exact
historical evidence file, checksum field and either of two independently recomputed source
fingerprints. Native Gitleaks 8.24.3 accepts the original PR range and detects all four negative
controls: another value, another field, another file and a synthetic provider token.

Beta CI retains its complete matrix, feature flags, retries, workers and deadlines. Active-case
line progress supplements GitHub annotations and the existing HTML reports. A wrapper records
numeric memory, pressure, cgroup and process-resource observations every ten seconds, capped at
181 samples and 2 MiB, without process names, command lines or environments. It preserves child
exit codes/cancellation and cleans its sampler timer and signal handlers. All 12 focused helper
and workflow guard tests pass. Updated hosted evidence is still required to diagnose WebKit.

Eight new production-browser collaboration runs preserve every correctness invariant. The
independent stream-check experiment passes 25 focused cases, but profiling-off acknowledgement
p95 worsens from 1,591.5 to 1,824.3 ms while peer p95 improves only from 1,321.01 to 1,229.43 ms.
Profiled results are mixed, and two candidate runs miss the unchanged acknowledgement smoke
threshold. Its production and test changes are reverted; the reproducible patch and all outcomes
are retained in the [capacity evidence](canvas-capacity-evidence.md#october-31-2026-independent-stream-check-experiment-rejected)
and [numeric summary](canvas-stream-comparison-2026-10-31.json). The 500 ms peer target, deployed
and physical-device evidence remain open. All product limits and client batching remain unchanged.

The retained source passes the full Node 22
`CI=true TURBO_ENV_MODE=loose VITEST_MAX_WORKERS=1 pnpm check`, including 950 server tests,
1,554 web tests, 304 smoke-support tests and production builds. Existing environment-gated skips
remain. The eleven-file changed-tree snapshot has no native secret-scan findings. The scanner
also discovers the root configuration automatically for the original PR range. No updated hosted
run is claimed.

### Standalone administrator authentication October 15 2026

Implemented locally on `codex/standalone-admin-console`. Administrators open the separate console
directly and authenticate with a provisioned username, password and TOTP code. Customer accounts
and verified admin email are unnecessary; there is no automatic account or default password. Customer sign-in and
sign-out manage only customer sessions; customer navigation retains organization/billing controls
and no longer discovers administrator sessions or renders business management menus.

Migration 073 adds private password credentials and durable login throttling. Password verifiers
use salted scrypt; authenticator secrets are authenticated-encrypted with a control-only key.
Explicit offline setup prompts for a hidden password and confirmation and displays manual
authenticator enrollment material. Reset replaces credentials and revokes existing sessions while
preserving disabled state. Local start/restart creates or reuses the ignored private key file;
configured environment or `.env` keys take precedence. Restore requires both the database and key.

Local Compose selects password authentication at the loopback console on port 3002. Hosted
configuration retains OIDC as an alternative with its existing assurance checks and defaults to
OIDC; password mode requires HTTPS outside explicit loopback development. Capability checks,
same-origin mutation/CSRF checks, recent authentication and attributable command audits remain.

Validation: `CI=true pnpm check` passes, including customer/operator separation regressions,
password/TOTP verification, replay races, throttling, credential resets and per-issuer protection
for the last active founder. Nine browser journeys pass across direct password and managed OIDC
sign-in, including mobile layout and automated accessibility checks. An isolated PostgreSQL 17
run passed 199 migration/conformance tests with one intentional skip. The standalone provisioning
CLI build, hidden password input and sanitized failure handling were verified.

### Admin feature management October 15 2026

Implemented locally on `codex/admin-feature-management`. The separate operator console now has a
sidebar dashboard with Overview, Features/Plans and Staff alongside the existing management areas.
Thirty implemented product capabilities support explicit availability and Free/Pro/Team
assignments. Each unconfigured feature retains its deployment and workspace rollout defaults;
managed settings take precedence and are read fresh by the product without a restart.

Migration 072 persists revisioned policy. Authorized changes require review, a reason and recent
operator authentication, with policy, audit and idempotent receipt committed atomically. Conflicts
require reloading the current policy. Customer navigation accepts the new administrative areas,
while ordinary customers still have no operator access. The plan matrix supports keyboard scrolling
and narrow screens; local-auth banners and operational metrics reflect the available data.

Runtime enforcement covers feature projections and creation gates, including summaries, Surveys,
Presentation delivery, richer Round responses, exports, branding, follow-ups, co-hosting and
password protection. Dependencies, effective community/funded plans, exact creation retries,
retained report access and commercial room grants remain enforced. Technical provider/service
configuration remains separate. Password availability copy now reflects configured access.
Event-credit launch controls use the funded plan's feature flags and revert to workspace access
when deselected. Post-publication telemetry failures preserve successful publication and audits.

Validation: `CI=true pnpm check` passes, including 984 web, 768 server, 121 control-plane and 35
console tests, lint, strict types and production builds. An isolated PostgreSQL 17 run passed
192 tests with one intentional skip and verified migration 072 with a restricted runtime role.
Five local-admin and four managed-OIDC browser journeys pass, including live policy/plan effects,
customer/operator access separation, revocation, desktop/mobile layouts and automated axe checks.
Eight additional desktop/mobile browser checks cover funded feature access, restrictive funded
plans, launch payloads and participant limits.

### Round and Survey answer editing October 15 2026

Implemented locally on `codex/answer-editor-layout`. All Round choice formats use flexible
multiline answer fields and separate 44px trash controls. Polls and ranking questions reclaim the
space used by correctness controls in scored questions. Removing controls at the two-answer minimum
also returns space to the text field. Both Round editors and Presentation question editing share
the repair; report rows keep their existing layout.

Survey prompts and options use multiline fields, option removal has a distinct 44px target, and
question movement/removal controls wrap separately from editing. Long poll/rating response labels
wrap in previews and participant views without shrinking the native selection controls. Media
editing uses the full available width without a preview and stacks in narrow containers.

Validation: `CI=true pnpm check` passes, including 982 web tests, lint, strict types and production
builds. Browser journeys pass on desktop Chromium, mobile Chromium and mobile WebKit, including
320px Round editors and Survey participant views. They exercise editing at the text field's far
edge, removal limits, autosave/reload, publication and preview. Separate live multiple-selection
and ranking journeys also pass on all three browsers.

### Password-protected rooms October 15 2026

Implemented on `codex/password-protected-sessions`. Paid workspaces can optionally require an
8–128 character password for a launched Round, live Presentation or Survey run. Free creation
remains open; the server enforces effective paid entitlements, including explicitly funded Event
Credit launches. Selected protection cannot silently disappear when the funding selection changes.

The three creation screens default to open access. Unified Join and direct Survey links collect
the exact password before new admission, while scoped participant credentials still resume.
Copy is present in all ten locales. Passwords stay out of links, QR codes, browser storage,
analytics, audience/host snapshots, reports and account exports. Private scrypt verifiers are
written atomically with each room through additive migration 071; old rooms remain open.

Existing protected rooms keep their requirement after a downgrade. Exact accepted creation
retries recover the original run, and deleted receipts cannot authorize replacement paid rooms.
Caller limits and a shared room budget protect password verification before participant writes.
Duplicate nicknames remain valid and are disambiguated without sharing a nickname-based throttle. Regression
coverage includes free/paid enforcement, wrong and missing passwords, exact spaces/case,
reconnects, direct Survey links, commercial coverage, stale requests and idempotency races.

Validation: `CI=true pnpm check` passes, including 951 web tests, 757 server tests, lint, strict
types and production builds. An isolated PostgreSQL 17 run passes 337 database tests with one
optional case skipped. Nine browser journeys pass across desktop Chromium, mobile Chromium and
mobile WebKit, covering all three paid launch/join flows, direct Survey access, resume, Free
restrictions and existing Sessions behavior. The join form passes automated axe and 320px dark
layout checks. A 250-guest protected Round burst regression performs one password verification
per exact password in the batch; later batches recheck rather than retain a secret cache.

### Direct Survey results navigation October 14 2026

Implemented on `codex/survey-results-navigation`. **Results → Surveys** lists completed retained
runs with title/code search, source and collection-deadline filters, and the Results grid/list
preference. Active and expired runs stay out of the results list. Metadata pagination is complete,
with no per-run aggregate requests while browsing.

**View Results** opens `/results/surveys/{runId}` directly from Results or Sessions. The focused report
shows finalized aggregate feedback, preserves closure and five-response suppression, and offers
refresh and enabled summary exports. Owners/editors can explicitly return to run management;
sharing, closure and deletion controls remain on the management screen. Existing Survey room/run
links remain usable. Results stay available to viewers and when new Survey creation is paused.

New copy is present in all ten locales. Workspace/source fences hide stale data and abort outdated
requests. Scoped table wrapping supports long authored choices on small screens. Focused Results
and report tests cover pagination, filtering, suppression, errors and stale requests.

Validation: `CI=true pnpm check` passes, including 927 web tests, lint, strict types and production
builds. Nine production-browser journeys pass across desktop Chromium, mobile Chromium and mobile
WebKit for Results, Sessions and direct Survey reports. They cover real finalized submissions,
small-sample suppression, summary-dialog availability, distinct regions for repeated prompts,
320px dark layouts and automated axe checks. Manual assistive-technology and native-speaker review
are not claimed.

### IDEA 005 Shareable session summaries October 14 2026

Implemented locally on `codex/idea-005-session-summaries` for completed Rounds, finished
Presentations with ready reports, and closed Surveys. See the
[implementation plan](idea-005-session-summaries-plan.md) for behavior and rollout details.

- Ready reports offer a localized aggregate preview, creator-authored next steps, PDF, PNG and
  native XLSX downloads. PDF/XLSX contain the complete summary; PNG is a labelled overview or
  selected checkpoint with an HTML text alternative.
- Owners/editors with report-export access can create expiring, revocable accountless links and
  choose guest download permission. Secrets are shown once, stored as hashes, and sent to the API
  in authorization headers without creator cookies. Accepted retries return safe metadata.
- Immutable aggregate snapshots exclude participant identities, submitted text, word-cloud terms,
  transcripts and private feedback. Five-respondent suppression, scored denominators, unscored
  opinions and separate paired recovery evidence apply across HTML and every export format.
- Additive migration 070 supplies forced tenant RLS, source-bound immutable snapshots, lifecycle
  cascades and capability metadata. Public access rechecks source retention and publisher role;
  downloads also recheck permission and revocation after rendering.
- Bounded, cancellable worker rendering packages licensed CJK/emoji fonts, tagged selectable PDF,
  fixed-size PNG and literal-text, formula-free XLSX. All ten locales include the new workflow.
- New snapshots/links require the off-by-default `FEATURE_SESSION_SUMMARIES` flag and workspace
  allowlist. Accepted reads, authorized downloads and revocation survive a writer pause.

Verification: `CI=true pnpm check` passes formatting, dependency-context checks, lint, strict types,
package/support tests and production builds, including 901 web, 730 server, 367 contract and
197 DB unit tests. The separate restricted PostgreSQL integration suite and focused summary
regressions cover migrations, tenant isolation, immutable storage, deletion/role races, stable
Survey close timestamps and active-link listing after many revocations. An independent code/privacy
review's active-link listing finding is fixed and rechecked.

All three production-browser journeys pass on desktop Chromium, mobile Chromium and mobile WebKit.
Each exercises a real Round, Presentation and closed Survey through publication, guest downloads
and revocation, with keyboard focus/Escape, 320px dark layouts, automated axe checks and omission
of creator credentials from capability requests.

The Linux arm64/Node 22 container renders all three native formats under its memory limit. Rendered
PDF/PNG/XLSX inspection, exact CJK/emoji extraction, numeric spreadsheet cells and a 157-page fixture
at the maximum checkpoint count pass. Native Excel, manual assistive-tech, native-speaker copy,
physical-device, Firefox and external production acceptance remain separate checks. This change
does not enable production sharing; Google Sheets delivery remains deferred.

PR #125 review follow-up: the availability probe requires the current source kind and ID. During
a writer pause, only that source's retained snapshot enables **Share summary**; another snapshot
in the workspace cannot enable an unrelated report. Navigation immediately hides the previous
source's trigger and ignores late aborted responses. Regressions cover all three source types,
paused gates, tenancy, expiry, deletion, strict query validation and source changes. The full
repository check passes, including 907 web and 737 server tests.

### IDEA 004 Live Round response formats October 13 2026

Implemented locally on `codex/idea-004-response-formats`. The first increment covers Live Rounds;
Presentation and Survey expansion remains deferred. See the
[implementation plan](idea-004-response-formats-plan.md) for behavior and compatibility details.

- Multiple-selection opinion polls provide authored selection limits, checkbox submission,
  refresh recovery and respondent-based percentages.
- Ranking supports full-list or top-N ordering, labelled keyboard/touch controls and aggregate
  weighted scores with deterministic ties.
- Open text and word clouds accept bounded plain text through a private host/cohost moderation
  queue. Public results require reveal and five approved respondents. Pending/removed text stays
  out of normal snapshots, realtime events, reports and account exports.
- Body-free approval metadata and moderator receipts survive round advancement; revision fencing
  resolves moderation/finish races. Removed text is terminal and reports freeze after finish.
- Migrations 067–069 introduce explicit artifact/answer/state versions. Native JSON/CSV, Report
  V5–V7, compatibility negotiation, immutable publication and rollback readers are covered.
- New writers require `FEATURE_ROUND_CLIENT_PROTOCOL` and the core-parity workspace allowlist.
  Disabling the gate preserves existing compatible rooms, accepted retries and reports.

Verification: `CI=true pnpm check` passes formatting, dependency-context checks, lint, strict types,
package/support tests and production builds, including 857 web, 693 server, 364 contract, 46 engine
and 191 DB unit tests. The separate restricted PostgreSQL 17 integration suite passes 155 tests
with one existing skip, including migration replay, moderation races, workspace isolation and
account-export privacy. All 12 production-browser journeys pass on desktop Chromium, mobile
Chromium and mobile WebKit, with automated axe checks, body-free saved refresh, private queue
pagination, approval/removal, disconnect/401 cache clearing, earlier-question moderation, Unicode
cloud grouping and Report V7. All ten supported locale catalogs include the new workflow copy.
Physical-device, manual assistive-tech, native-speaker copy review, Firefox and external production
acceptance remain separate gates. Other unselected backlog ideas remain deferred.

Review follow-up: Event-credit participant limits survive setup and recipe changes, and classic
reports show the new opinion distributions without requiring UX beta. Ten report page regressions
and three additional production-browser capacity checks pass across desktop Chromium, mobile
Chromium and mobile WebKit. Text limits and approved-only reporting remain enforced.

PR #113 review follow-up (October 14): authoritative Recovery Pack insert/update and Question
Health apply mutations derive the schema version from the complete Round draft. Mixed-format
history, published content, retries and undo remain intact, and fresh writes retain the rollout
gate. All 59 focused API tests and the full repository check pass, including 16 new regression
cases. Database versions and browser journeys are unchanged by this server correction.

### Survey draft autosave October 11 2026

Implemented on `codex/survey-draft-autosave` from merged PR #104 (`14d397e`).
This completes creator draft autosave, not the remaining core-parity milestones or public GA.

- Edits debounce for 700 ms, with waiting/saving/saved status and an immediate Save draft action.
  One active write coalesces newer keystrokes and uses acknowledged revisions without replacing them.
- Transient failures automatically retry the identical body/key up to three times. Exhaustion
  pauses saving until explicit Retry save; newer edits wait behind the original acknowledgement.
- Revision conflicts preserve local work and stop writes. Local JSON recovery downloads and
  confirmed reload are available; unsaved edits are not automatically persisted in browser storage.
- An editor-scoped navigation guard checks the live autosave state for workspace/sidebar/mobile
  links, the brand, Create menu, account/help/activity links, global search and sign-out. Cancel
  preserves local edits during debounce, failures and conflicts; saved editors navigate normally.
  Reload/close retains the browser warning, and downloads/new-tab links are not blocked.
- Publish, duplicate and archive drain pending saves. Sharing requires the latest revision to be
  published, and autosave never publishes or changes existing frozen runs.
- Legacy reads do not trigger upgrade writes. Viewers/archived content remain read-only, editor
  disposal fences delayed responses/retries, and API/schema versions and migrations are unchanged.
- Help and existing quick start, user guide, API and architecture explain saving and recovery.

Verification: `CI=true pnpm check` passes formatting, dependency-context checks, lint, strict types,
package/support tests and production builds. All 667 web unit tests pass, including 16
autosave-controller cases. All 21
production-build Survey browser journeys pass on desktop Chromium, mobile Chromium and mobile
WebKit, including nine autosave/publish-barrier, lost-acknowledgement and two-editor-conflict
journeys, JSON recovery downloads and automated axe checks. Local core services were rebuilt using
the existing Colima context and Compose project; database and coordination readiness pass, and
existing volumes are preserved. No database/API change or new PostgreSQL test run was required
for this client-only increment. Physical-device, manual assistive-tech, Firefox and external
production acceptance remain separate gates.

PR #105 navigation-review follow-up (October 12): `CI=true pnpm check` passes, including 668 web
unit tests. All 33 Survey production-build journeys pass on desktop Chromium, mobile Chromium,
and mobile WebKit, including nine navigation-guard journeys covering debounce, save errors,
conflicts, canceled exits and settled navigation. Firefox failed to launch locally with
`Could not find profile folder`, before application assertions; it is not claimed as passing.

PR #105 base integration (October 12): conflicts with `main` at `a61fcea` are resolved without
discarding the unified Survey Library, Feedback or protocol foundation. Editor search retains
both unsettled-navigation protection and the selected Surveys tab/query. `CI=true pnpm check`
passes with 672 web unit tests; 36 Survey/Library/Feedback browser journeys and three separately
enabled protocol-writer journeys pass across desktop Chromium, mobile Chromium and mobile WebKit.
Six navigation journeys additionally verify successful editor search after save/conflict recovery.
Applied migrations are unchanged; the local Firefox launch limitation remains.

Next: capability-negotiated live multi-selection opinion polls; open text, word clouds and ranking;
remaining scoped Presentation interaction and feedback-room/passcode work; feedback reports,
export jobs and aggregate sharing. Existing external production gates remain open.

### Unified Survey Library and product feedback October 11 2026

PR #106 review follow-up: feedback admission now charges each workspace-scoped intent once through
an atomic shared-cache operation, including concurrent first-time retries. Operator triage is
newest-first with creation-time/ID keyset cursors; issued versioned cursors survive anchor deletion
and legacy UUID cursors remain readable. Regression coverage includes a ten-request HTTP race,
two independent Redis clients, tied timestamps, more than fifty rows and deleted anchors. Existing
migrations are unchanged.

Follow-up verification: the full local check and production builds pass, all 83 PostgreSQL tests
pass, both two-client Redis/distributed-writer tests pass, and all three focused production-build
Survey Library/Feedback browser journeys pass on desktop Chromium, mobile Chromium and mobile WebKit.

- Fixed the reviewed mixed-client answer batch defect: an incompatible client is rejected alone,
  while compatible answers in the same batch remain durable and retries have no duplicate score effect.
- Surveys now share the Library tabs, search, Status/Folder/Favorites/Ownership filters, counts,
  grid/list preferences and selection controls. Folder assignment is workspace-validated and
  revision-fenced; favorites are member-private. Old `/surveys` links open the unified tab;
  delivery history remains at `/surveys/runs`. Creation remains rollout-gated.
- The workspace header provides Feedback with a labelled, keyboard-accessible modal, bounded
  text, optional contact consent, recoverable errors and durable idempotent receipts. An
  administrator-only paginated API provides triage; no external message or issue is posted.
- Additive migration 064 introduces Survey Library metadata and forced-RLS feedback storage.
  Feedback account export, account/workspace deletion and 90-day retention are implemented.
- Public beta is not enabled by these changes. Existing independent stability, privacy, security,
  accessibility, support and launch gates remain required.

Verification: `CI=true pnpm check` passes formatting, dependency-context checks, lint, strict types,
package/support tests and production builds. All 82 PostgreSQL tests pass on a fresh isolated cluster,
including upgrade/replay/checksum checks, author-scoped feedback RLS, collaborator soft-account
deletion and Survey Library/favorites conformance. Eight production-build browser journeys pass on
desktop Chromium, mobile Chromium and mobile WebKit: shared Survey filters/favorites/list layout,
header search, legacy redirect/run-history navigation, 320px/390px layouts, light/dark feedback,
keyboard focus/Escape, contact defaults, lost-receipt retries and existing Round recovery/answer
flows. Automated axe checks pass. Physical-device, manual screen-reader/zoom, Firefox, target-region
load and independent beta-release gates remain open. No deployment or public-beta promotion is made.

### Round client protocol foundation October 11 2026

Implemented on `codex/live-poll-protocol-foundation` from merged baseline `14d397e`.
This reader-first M2 increment prepares safe live-format evolution; it does not enable live
multiple-selection opinion polls or complete core parity. At that baseline, Survey draft autosave
was separate work in PR 105 and was not part of the protocol increment.

- Strict, bounded client profiles and server-owned session requirements cover HTTP and realtime
  admission, resume, snapshots, commands, answer retries and game fanout. Existing requests may
  omit profiles; current browsers declare legacy version 2 with no extra capabilities.
- Schema-7 state is written only with the new off-by-default `FEATURE_ROUND_CLIENT_PROTOCOL` flag
  and the core-parity workspace allowlist. Schema-5/6 sessions retain their versions. Existing
  schema-7 sessions remain readable after the writer flag is disabled; future versions fail closed.
- Incompatible clients receive `CLIENT_UPDATE_REQUIRED` with refresh/rejoin instructions. Accepted
  responses and host progress are retained. Credentials and role filtering remain unchanged.
- Live poll responses remain single-choice; the reserved `poll.multiselect` capability is not
  advertised by the browser. Artifact, answer, report, scoring and audience schemas stay unchanged.

Verification: the local `CI=true pnpm check` covers formatting, lint, strict types, package/support
tests and production builds. All 80 PostgreSQL tests pass against a fresh isolated database using
the restricted runtime, including schema-7 progress/answer restoration and tenant isolation.
A 100-participant memory-service burst retains exactly 100 answers and one score effect each after
restart and exact retries; this is correctness coverage, not network capacity or SLO evidence.
Eight production-build browser journeys pass on desktop Chromium, mobile Chromium and mobile WebKit,
covering create/join profiles, presenter view, explicit submission, refresh, hidden explanations,
Recovery Pack interventions/rechecks, all existing response types, reports and automated axe checks.
CI opts into the protocol writer for the beta browser suite while keeping the feature-off suite.
Local Firefox cannot launch
its test browser; Firefox, physical-device, target-region load and external release gates remain open.

Next: deliver a complete gated live multiple-selection poll journey, including authoring, preview,
host/player/presenter controls, durable canonical responses, respondent-based aggregates, imports
and compatible reporting. Then add open text, word clouds and ranking. Presentation and practice
paths must explicitly support or reject each new format, not inherit it accidentally.

### Survey enablement and multiple-selection opinions — October 10, 2026

Implemented on `codex/core-parity-multiselect-surveys` from merged baseline `6a7b98c`.
This is a Survey-only M2 increment, not completion of M1–M4 or public GA.

- Survey creation is verified in the signed-in local Workplace workspace after opt-in flags and
  its workspace allowlist are applied. Deployment defaults remain off; local `.env` is not committed.
- New Surveys use schema version 2. Polls accept one to six unique choices, bounded by an authored
  maximum and available options. Legacy version-1 polls still allow exactly one choice. Ratings and
  opinion-only restrictions are unchanged; responses never enter accuracy/recovery denominators.
- Editor, preview and player use the same selection limit. Removing options clamps it. Selected
  choices remain deselectable when the limit is reached; saved sets survive refresh and finalize once.
- Aggregate report v2 counts respondents selecting each option; sums may exceed response count.
  Closure/deadline and the five-respondent minimum per question still protect anonymous distributions.
- Migration 063 expands v1/v2 document checks without changing old snapshots/accepted data. Reader
  upgrades reject future versions, stored versions match content, and retry hashing normalizes sets.
  Rollback must keep v2-compatible readers, not remove accepted content or responses.
- In-product Help, quick start, user guide, API and architecture explain selection limits and rollout.

Next at that checkpoint: Survey draft autosave; capability-negotiated live multi-selection opinion polls; open text,
word clouds and ranking with safe public-text moderation; remaining scoped Presentation interaction
and feedback-room/passcode work; durable feedback report/export jobs and aggregate sharing. Existing
external load, physical-device, privacy/security/accessibility and production release gates remain open.

Verification: `CI=true pnpm check` passes formatting, dependency-context checks, lint, strict types,
package/support tests and production builds. All 78 PostgreSQL integration tests pass on a fresh,
disposable PostgreSQL 17 cluster, including accepted-v1-data preservation, repeat/checksum migration
checks, forced RLS and memory/PostgreSQL v1/v2 conformance. All 12 production-build Survey browser
journeys pass on desktop Chromium, mobile Chromium and mobile WebKit, including option-removal
clamping, preview, saved checkbox-set restoration, server-side limit enforcement, finalization,
closure-only respondent counts and automated axe checks. The local core service was rebuilt and
restarted in the existing Colima context; migration 063 and readiness checks passed, and the
updated creation page is verified in the signed-in Workplace workspace. Physical-device, manual screen-reader, Firefox, target-region mixed
load and external release gates are not claimed by this increment.

### Activity chooser, 24 templates, and self-paced Survey beta — October 10, 2026

Implemented on `codex/round-types-and-template-library` from the merged Presentation Q&A baseline.
This is a bounded Survey vertical slice, not completion of core-parity M2–M4 or GA.

- Create Round first offers Live quiz (scored), Live poll (unscored), Survey (self-paced), and
  Custom Round (mixed). Older starting-method URLs/hash links remain compatible.
- 24 original templates across six categories, with search, category/type filters, previews and
  fresh-ID copies. Opinion templates can create genuine Surveys; mixed-format templates are included.
- Version-1 Survey drafts: poll/rating questions, required/optional items, explicit revision-fenced
  saves, reordering, preview, duplication, archive and immutable publication. Shared runs freeze the
  published version, category/preset metadata, organizer-blind policy, window and retention deadline.
  New runs retain results for their plan period after scheduled closure (Free 30 days, Pro 365,
  Community operator-configured), so a maximum 30-day collection window still has a reporting period.
  Sharing screens display expiry; early closure and deployment upgrades never extend frozen deadlines.
- Code/link/downloadable QR use the existing universal registry. Independent participants save/resume
  and finalize once per hashed room credential, without aliases, accounts, scores or learning identity.
  This is not verified one-person participation. Organizers see finalized question-level aggregates,
  with distributions hidden until closure/deadline and below five responses per question; no linked
  answer rows or credential exports. Optional questions retain the same small-sample protection.
- Migration 061 adds forced-RLS storage, composite cascades, durable retry receipts and immutable
  snapshots. Owner-only run deletion and retention remove attempts and room-creation receipts;
  editors may close runs, and archived Surveys remain duplicable. Free publication quota is shared
  transactionally across Rounds and Surveys, including concurrent publication and Round unarchive.
- Migration 062 forward-repairs earlier room-creation receipt links and removes orphaned receipts
  without rewriting applied migrations or changing accepted acknowledgement bodies.
- Creation/publication/sharing require the audience-scopes, feedback-room and survey flags plus the
  core-parity workspace allowlist. Writer pauses preserve accepted read/resume/submission paths.

Verification: `CI=true pnpm check` passes formatting, dependency-context checks, lint, strict types,
package/support tests and production builds. Nine production-build browser journeys pass across desktop Chromium, mobile Chromium
and mobile WebKit, including template filtering/previews, QR download, required-response validation,
saved refresh/resume, finalization receipts, closure-only aggregates, owner-only deletion controls,
archived Survey duplication and automated axe checks.
Three existing desktop Round journeys pass for blank creation, viewer restrictions and private
rehearsal. All 77 PostgreSQL integration tests pass against an isolated local database, including
the Survey conformance journey and forward receipt repair with a restricted runtime role. Physical-device, Firefox, independent
accessibility/privacy/security and target-region mixed-load evidence remain open.

Remaining: autosave (current saves are explicit), new opinion formats, standalone Q&A/live feedback
rooms, passcodes/individual credential revocation, background feedback export/report jobs, aggregate
sharing, Survey theme presentation/branding, full Survey localization, mixed-load evidence and
independent privacy/security/accessibility acceptance. The chooser/template controls cover ten locales;
Survey editor/player copy is explicitly English. Existing external release gates remain mandatory.

### Core parity M1 — Presentation Q&A interfaces, October 10, 2026

Implemented on `codex/core-parity-presentation-qna-ui` from merged PR #100 (`ad4214a`).
This completes the gated Q&A UI slice, not M1 or a public-production release.

- Host-only activation and Q&A settings/moderation, participant question submission/voting, and
  read-only Companion Q&A use native room passes; no credential URLs or creator-cookie elevation.
- Read-only availability discovery respects the independent scope flag/allowlist and preserves
  previously activated Q&A during a creation pause.
- Separate realtime audience subscriptions/cursors, current-state gap/reconnect recovery, fallback
  polling, stale-response fences, safe pagination, and exact-command retries after uncertain delivery.
- Alias-visibility disclosure, accessible collapsible panels, and closed-session read-only controls.
  Legacy Round routes/replies stay compatible; Presentation replies remain explicitly disabled.
- Quick-start, user-guide, Help, API, and architecture updates explain configuration and limitations.

Verification: `CI=true pnpm check` passes formatting, dependency-context checks, lint, strict types,
package/support tests and production builds. The audience API suite has 29 passing tests; seven
new client/subscription tests cover cookie omission, exact retries, schema rejection, duplicate/gap
notices, stale-connection acknowledgements, timeout fallback and revoked access. Seven production-build
Presentation/Companion browser journeys pass across desktop Chromium, mobile Chromium and mobile
WebKit, including Q&A privacy, retries, moderation, voting, refresh, closed-room controls, keyboard
activation, axe and viewport overflow checks. Three existing Chromium Round journeys also pass,
including legacy Q&A publication and facilitator replies. Firefox failed before executing its
journey: the local Playwright browser exits with `Could not find profile folder`; Firefox evidence
remains open. No migrations changed, and PostgreSQL integration, physical devices, independent
accessibility review, target-host mixed load or cross-process Redis disruption were not rerun.

Review fixes: audience read budgets now use separate room/credential-hash discovery/state buckets,
with both local and shared-cache enforcement. A real-route regression exercises thirty participants
and 360 reads behind a 300/minute production IP limit; another shares a read budget across two API
instances. Q&A/discovery refreshes serialize and coalesce trailing intents, retaining successful
slow responses. Temporary failures retry with capped exponential backoff; scoped read failures
hide stale content, and credential changes cancel timers/fence old work. The coalescer is shared
with existing Round interactions without changing their behavior. Browser regressions exercise
lost removal synchronization, automatic discovery retry and overlapping slow reads.
Six new refresh/retry unit tests cover slow-read progress, latest-intent coalescing, credential
isolation, retry classification, bounded backoff and timer cancellation; all 34 focused client,
subscription, refresh and existing AudiencePanel tests pass.

PR #101 follow-up retains an independent pre-authentication 10,000/minute IP ceiling across every
audience-read route. Local and shared-cache guards reject rotating tokens/scope IDs before
credential-bucket allocation or repository authentication, while the thirty-participant shared-IP
polling regression still passes. Both new security regressions failed before the fix and pass
afterward; all 29 audience API tests pass. No web code, migration or published capacity changed.
The full repository check and four production-build Q&A browser journeys pass after this fix;
Companion/legacy Round browser evidence above is from the preceding UI verification.

Next: scoped replies/chat/Pulse and shared moderation/lifecycle work, then dedicated feedback-room
anonymity/passcodes. New opinion formats, Surveys, advanced exports/sharing, cross-process mixed-load
evidence and all thirteen external release gates remain pending. No participant caps or GA claims change.

### Core parity M1 — scoped Presentation Q&A backend, October 10, 2026

Implemented on `codex/core-parity-scoped-qna` from merged PR #99 (`bfc92f0`). This is a
backend increment, not a new user-facing release or completion of M1.

- Shared Round/Presentation Q&A defaults, visibility, initial-status and alias policies; legacy
  Round tables/routes/replies remain compatible.
- Ordered migration 060: forced RLS, composite cascades, scoped questions/settings/votes/bans,
  retry receipts, durable per-actor/action limits and moderator audit.
- Sanitized list/command APIs, host revision fences, unique votes and author bans; Companion
  remains read-only. Presentation replies are explicitly disabled pending their next increment.
- Atomic state/receipt/sequence/outbox writes; accepted retries preserve the original receipt
  after finish/ban, not after credential expiry/revocation. Game sequences remain unchanged.
- Metadata-only Q&A notices and current role-filtered sync; terminal removal with blank bodies
  in ordinary views/account exports; parent retention and deletion cascades.

Next: reuse the Q&A panel on Presentation host/participant/Companion surfaces with scoped
transport, then scoped replies/chat/Pulse and feedback-room anonymity/passcodes. Surveys,
opinion formats, exports/sharing and external launch gates remain later milestones. No
participant-cap, billing, organizer-blind anonymity or GA availability claims change.

Verification: full `CI=true pnpm check` passed; all twenty-two audience-scope API/realtime tests
passed, including body-free notices for pending questions and read-only Companion sync. All
75 PostgreSQL integration tests passed on an isolated PostgreSQL 18.3 cluster, including fresh/
repeat migrations, memory/PostgreSQL Q&A conformance, forced RLS, receipt immutability, account
export and deletion. Malformed cursor IDs use shared UUID validation and return an actionable
`CONFLICT` before database casts. Timestamp bounds and explicit UTC query serialization keep
cursor dates within PostgreSQL's supported range, including boundary dates; regression checks
cover memory, PostgreSQL and HTTP. No
Presentation UI/browser journey, target-region mixed-load run, external
Redis/process-loss exercise or launch gate is claimed by this backend increment.

### Core parity M0/M1 — audience foundation, October 9, 2026

Implementation starts on `codex/core-parity-audience-foundation` from reviewed Companion baseline
`9d6d2d8` (including `90ada94` and its source/schema-fencing follow-up). This is the first
**partial M0/M1 increment**, not completion of the Core-Parity release or its external gates.

Implemented:

- Additive version-1 audience-scope contracts, identity disclosures, role permissions, and strict
  schema/page-size boundaries. Feedback-room identity policies are reserved but have no writer.
- One Round credential adapter now serves both Q&A and Pulse/chat. Existing tables, routes,
  identifiers, envelopes, game state, and presenter/cohost behavior remain intact. Presentation
  native credentials are adapted separately; Companion cannot gain moderation or hosting power.
- Ordered migration `059_audience_scope_foundation.sql` adds forced-RLS Presentation scope and
  outbox storage with composite workspace/source keys, immutable identity/retention, and cascades.
  Activation and the first sequenced event commit together. The game revision/sequence is unchanged.
- Host-only, allowlisted Presentation scope activation, authenticated scope reads and synchronization,
  separate websocket subscription/sync, distributed activation throttling, and a lease-fenced outbox
  relay using the existing Socket.IO adapter. Duplicate delivery keeps the same `eventId` and sequence.
  Existing activation, reads, and synchronization survive a creation-rollout pause.
- Memory/PostgreSQL conformance, direct RLS/source-isolation tests, credential revocation, retry,
  removed-scope cleanup, metadata privacy, and real websocket delivery tests.

Presentation scope activation is **infrastructure-only**: its response explicitly reports Q&A,
chat, and Pulse unavailable and no interaction-writing permissions. It does not expose an unfinished
workflow in the UI. Round scope sync delegates to the existing role-filtered Q&A/chat/Pulse services.
The local room-code registry is unchanged; there is no second joining directory.

`FEATURE_AUDIENCE_SCOPES`, `FEATURE_FEEDBACK_ROOMS`, `FEATURE_SURVEYS`, and
`FEATURE_FEEDBACK_EXPORTS` default off. New activation also requires
`CORE_PARITY_WORKSPACE_ALLOWLIST`. The last three flags reserve independent future writer gates;
turning them on does not create the still-unimplemented features. Apply migration 059 before
deploying these API/worker readers; keep compatible readers and migrations during feature rollback.

Next, in delivery order:

1. Finish M1: scoped Q&A/chat/Pulse repositories and shared moderation/lifecycle rules, Presentation
   interaction UI, anonymous feedback-room credential/privacy/passcode foundations, and scoped
   cross-process/Redis-disruption evidence.
2. M2: open text, word cloud, ranking, multiple-selection opinion polls, capability-registry updates,
   schema upgrades/negotiation, public-text moderation, and complete author/player/report journeys.
3. M3: immutable Surveys, revision-fenced builder, rooms and universal QR/code joining, draft/resume/
   atomic finalization, retention, and transactional shared Round/Survey publication quotas.
4. M4: spotlight/queue, privacy-safe feedback reports, private export jobs, aggregate-only sharing,
   load/security/accessibility/partner acceptance, and operating guides.

The thirteen external release gates remain open. No participant cap, pricing, anonymity claim,
report schema, or public-release status changes in this increment.

Verification: `CI=true pnpm check` passes formatting, dependency-context checks, lint, strict types,
package/support tests, and production builds. All 74 PostgreSQL integration tests pass separately
against a fresh disposable local PostgreSQL 18.3 cluster, including migration/repeat/checksum,
shared scope conformance, forced RLS, immutable retention/privacy, account export, and deletion.
Thirteen new server tests cover API roles/rollback, activation throttling, legacy sync projections,
kicked/expired access, real Socket.IO subscription, duplicate relay delivery, and revocation,
hash-only distributed socket metadata, and serialized remote-subscriber credential revalidation.
Review fixes also add memory race tests proving that concurrent finishing/deletion cannot recreate
an audience scope or outbox event. Both reported regressions failed before their fixes; all thirteen
audience server tests and three memory audience tests now pass, as does `CI=true pnpm check`.
The review-fix follow-up did not rerun PostgreSQL integration or real multi-process Redis tests;
the 74-test PostgreSQL result above is the earlier foundation verification.
The October 10 PR follow-up keeps closed, uninitialized Round scope GET/sync requests read-only
across all four roles, including Q&A settings, and derives active-room cursors from the initialized
settings record. First GET and sync responses agree with the bootstrap event and interaction cursor;
retries allocate no additional event. These behaviors have direct regression coverage.
No web source changed; this backend-only increment did not rerun Playwright or claim manual
accessibility/device, Redis multi-process, target-host capacity, legal, or partner acceptance.

### Presentation Companion standalone published questions — October 9, 2026

Companion can now insert one explicitly selected immutable question from a published Round at a
safe closed boundary, without requiring a Recovery Pack. The bounded workspace/pass-scoped
catalog supports literal title/prompt search and returns only IDs, published title/version/hash,
prompt, and type. It excludes media, Pack-derived questions, rechecks, and both sides of linked
recovery sequences. The accessible two-step source/question picker supports keyboard dismissal,
focus return, loading/error recovery, bounded search, and exact acknowledgement retry.

The server freezes the selected retained version, assigns destination IDs, and stores block and
session-only provenance atomically with content, timer, revision, sequence, event, and receipt.
New publication never substitutes another version. Accepted copies/retries survive source deletion
and feature rollback; new insertion revalidates the present non-archived source inside the state/
receipt transaction and holds the PostgreSQL source lock until commit. Memory/PostgreSQL
reads and snapshot restore retain the markers and reject unsupported stored source schemas.
Catalog reads validate all eligible current schemas before JSON interpretation, filtering, or
pagination; PostgreSQL uses one read-only repeatable snapshot for validation and metadata.
Sources/drafts remain unchanged. Supported question types retain existing timed/flex, scoring,
confidence, and report behavior, with no invented paired-recovery evidence or new report schema.

New creation uses current professional Presentation, Companion/realtime, and workspace gates,
independently of Pack flags/latches. The optional capability is independently opt-in via
`includePublishedQuestions=true`, preserving default and Quick-Check-only strict REST readers.
Upgrade compatible API/report-worker readers before enabling insertion and retain them during
feature rollback. No new tables, migrations, dependencies, CI jobs, or participant-cap changes.

Verification: local `CI=true pnpm check` passes formatting, Docker dependency-context checks,
lint, type checks, package/support tests, and production builds, including 312 contract, 615 web,
131 memory/database, 498 server, and 206 support tests. All 72 PostgreSQL integration tests pass
against a fresh disposable PostgreSQL 17 database; the test container was removed afterward
without changing existing services or data volumes. Nine selected production-browser checks pass
across desktop Chromium, Android Chromium, and mobile WebKit: three new published-question journeys
and six Quick Check/Pack regressions. They cover explicit-version freezing after republish, source
deletion, lost acknowledgement/exact retry, timed/flex grading, unchanged source drafts, report
reconciliation, cookie omission, keyboard/focus, axe, and mobile overflow. Independent read-only
review found no remaining actionable issues after fixing unsupported-schema catalog parity and
the browser assertions for report readiness and timed scoring. Review follow-up tests prove
archive/delete lock races reject without partial writes, exact accepted receipts survive concurrent
source deletion and repository restart, and search/eligibility/limit cannot hide future schemas.
The nine browser checks were not rerun for this backend-only review follow-up. Firefox retains the documented
local launch limitation and its existing CI project; manual/external acceptance remains separate.

Next: session-owned media retention for media-backed Companion insertion, then Recovery Trail
and Concept Health. Partner-evidence decisions, manual assistive-technology/device reviews, and
staging/production exercises remain deferred, not passed. Published Presentation source selection
is outside this Round-source increment; no mutable authoring surface or full deck editor is added.

### Presentation Companion session-only Quick Checks — October 8, 2026

The next provisional Companion increment adds one immutable unscored opinion poll per live
session, with a 1–500-character prompt and 2–6 distinct 1–180-character choices. It reuses the
existing scoped Companion pass, authoritative live engine, atomic content/timer/revision/event/
receipt transition, and exact acknowledgement recovery. The closed-boundary fence never splits
an open question, intervention, or pending linked recheck, including practice-purpose sources
and intervening blocks. Timed rooms use a 10–300-second deadline; flex rooms have no deadline or
countdown and the facilitator closes responses.

The accessible form supports bounded add/remove, duplicate-choice validation, keyboard dismissal,
focus return, and draft preservation across closing/errors. Accepted-state broadcasts cannot
close the form before acknowledgement, and ambiguous retries freeze the original prompt, ordered
choices, timing, revision, and command ID. PostgreSQL reads and snapshot restoration retain the
session-only marker; legacy snapshot upcasters remain compatible. Published content and drafts
are not edited. Reports identify the poll as **Session-only Quick Check · unscored**, with null
correctness/accuracy and zero score, never as learning or recovery evidence.
The new evidence uses Presentation Report V3, leaving strict V1/V2 unchanged. Companion/report
REST metadata is opt-in via `includeQuickChecks=true`; default responses preserve legacy strict
readers without rewriting ready reports. Roll out compatible API/report-worker readers before
enabling new use; after V3 is written, retain compatible readers during feature rollback rather
than deploying a V1/V2-only binary. See [API compatibility and upgrade order](api.md#presentation-companion-foundation).

New creation uses current professional Presentation, Companion/realtime, and workspace gates,
independently of Pack/live-card flags and the Pack session-creation latch. Rollback blocks new
creation while preserving existing polls, response submissions, reads, and accepted retries.
No new tables, migrations, dependencies, CI jobs, or public participant-cap changes are introduced.

Verification: local `CI=true pnpm check` passes formatting, lint, type checks, package/support
tests, and production builds, including 308 contract, 583 web, 126 memory/database, 484 server,
and 206 support tests. All 66 PostgreSQL integration tests pass against an isolated disposable
PostgreSQL 17 database, removed afterward without changing existing services or data volumes.
Nine selected production-browser checks pass across desktop Chromium, Android Chromium, and
mobile WebKit: three new Quick Check journeys and six Companion/Pack regressions. They cover
timed/flex behavior, lost acknowledgement/exact retry, preserved drafts, unchanged published
sources, unscored report reconciliation, cookie omission, keyboard/focus, axe, and mobile overflow.
Independent focused review verified the strict legacy REST/report compatibility fixes and
session-marker persistence; no actionable issues remain in that recheck. Firefox retains the
foundation checkpoint's local launch limitation and its existing CI project.

At this checkpoint standalone published-question insertion was next; the subsequent Round-source
increment is recorded above. Media-backed Companion insertion and the staged Recovery Trail
and Concept Health increments remain separate. This completes the session-only Quick Check slice, not all original
Companion scope; partner-evidence decisions, manual assistive-technology/device reviews, and staging/production
exercises remain explicitly deferred, not passed.

### Presentation Companion Recovery Packs — October 8, 2026

The next provisional Companion slice adds a bounded, bearer-scoped published Pack catalog and
live insertion of an explicitly selected immutable text-only version. One revision-fenced command
inserts the frozen diagnostic/recheck pair and immediately opens the diagnostic. Session content,
question timing, revision, event sequence, timeline, and command receipt commit atomically in
memory and PostgreSQL. Published Presentation/Pack versions and drafts remain unchanged. Every
copy keeps its complete original Pack baseline and provenance; it survives source deletion.

Insertion is limited to safe closed boundaries. Any earlier/current source question with a linked
recheck still ahead blocks insertion, including practice-purpose sources and intervening content
or standalone questions. Post-reveal card choices expose titles/references only. An explicit
explanation/worked-example action plays only the selected frozen card, then opens its linked
recheck. The picker and card controls share exact-command acknowledgement recovery with advance;
ambiguous insertion retries retain their original intent. Accepted retries and frozen playback
remain available after source deletion or flag/allowlist rollback.

New insertion requires the existing Companion/realtime, professional Presentation, Pack/live-card,
workspace allowlist, and session-creation gates. This slice supports text-only Packs: media on a
diagnostic, recheck, or optional delayed probe is rejected until session-owned media retention is
implemented. The delayed probe is retained but not played live. Existing credential/session tables,
forced RLS, retention, export/delete, and audit boundaries are reused; there are no new migrations,
dependencies, CI jobs, participant-cap changes, or production-acceptance claims.

Verification: all 303 contract tests, 532 web tests, 126 memory/database tests, and 66 PostgreSQL
integration tests pass. The PostgreSQL suite ran against an isolated disposable PostgreSQL 17
database, which was removed afterward without changing existing services or data volumes. All 65
focused server tests, server type checks/lint, and the diff check pass. Twelve selected browser
checks pass across desktop Chromium, Android Chromium, and mobile WebKit with a production Next
build: the three new Pack workflows plus nine existing Companion/host regressions. They cover
immutable source-version selection, source deletion, lost acknowledgement/exact retry, selected-only
card playback, recheck/report reconciliation, cookie omission, keyboard/focus, axe, and mobile
overflow. Independent focused review verified the diagnostic/practice pending-recheck fixes and
corrected disabled-button assertions. Firefox retains the foundation checkpoint's local launch
limitation and its existing CI project; manual assistive-technology/device, partner, and external
security/release evidence remain separate gates. Local `CI=true pnpm check` also passes formatting,
Docker dependency-context checks, lint, type checks, all package/support tests, and production builds.

At this checkpoint, session-only unscored Quick Checks were next; the subsequent increment is
recorded above. Media-backed Companion insertion requires its own retention increment;
Recovery Trails and Concept Health remain later capabilities. Partner-evidence
decisions and staging/production exercises remain explicitly deferred, not passed.

### Presentation Companion foundation — October 8, 2026

The first provisional Companion slice adds a compact live Presentation sidecar, owner/editor
launch and revocation, dedicated hashed one-hour passes, aggregate joined/connected/disconnected/
answered counts, and one phase-aware advance action. It reuses the authoritative Presentation
engine, durable receipts, Socket.IO sequence/revision fences, lost-acknowledgement recovery,
and temporary REST polling; no parallel runner or host pass is shared. Pass capture removes the
launch fragment before requests, uses tab-scoped storage, and clears the popup's inherited host
storage. Companion API requests omit creator cookies.

Join QR/code and post-reveal aggregate-result overlays support keyboard dismissal and focus
return. Results omit learner identities, correctness/keys, explanations, citations, notes,
and raw numeric/rating responses. “Return to deck” returns to the sidecar only. The dedicated
`FEATURE_PRESENTATION_COMPANION` flag defaults off; new passes also require realtime and
professional Presentation eligibility plus the evidence workspace allowlist. Flag rollback
preserves existing valid passes, reads, commands, and revocation. Existing credential tables,
forced RLS, export/delete, and retention cascades are reused; no new migration is required.

This is incremental source implementation, not an accepted partner-value or production gate.
Verification: local `CI=true pnpm check` passes formatting, Docker dependency-context checks,
lint, type checks, package/support tests, and production builds. Nine selected production-browser
checks pass on desktop Chromium, Android Chromium, and mobile WebKit: Companion pass-only launch,
fragment cleanup/reload, lost acknowledgement retry, pre-reveal result fencing, QR/keyboard/focus,
axe/mobile overflow, revocation, and existing host lost-acknowledgement/rotated-pass recovery.
Firefox remains unverified locally because its browser process cannot find its temporary profile;
the existing Firefox CI project is retained. Default local PostgreSQL integration tests remain
skipped; no new tables or migrations were introduced. Independent read-only code review found
no remaining actionable issues after repairing popup storage inheritance and cookie omission.
New Companion labels use explicit English fallbacks until reviewed translations are available;
manual assistive-technology/device and external security/rollout evidence remain separate gates.

At this foundation checkpoint, immutable prepared Pack insertion/playback was next; the subsequent
text-only Pack and session-only Quick Check increments are recorded above.
Recovery Trails and Concept Health remain later increments; learner formats and institutional
integrations keep their existing scope and privacy constraints.

### Polling Pops identity — October 7, 2026

The public UI, translated catalogs, sign-in/invitation email copy, documentation, metadata,
and downloadable filenames use Polling Pops. Original lollipop SVG/PNG assets, browser and
home-screen icons, and a social card are bundled. The shared light/dark tokens and live
Presentation surfaces use the new berry, cream, mint, yellow, and plum identity. Candy Pop
is available in every edition and is selected for new blank Rounds and Presentations.
Existing presets, frozen themes, authentication/resume keys, native formats, migrations,
API paths, and operator configuration remain compatible. Existing help recordings are
clearly labeled as recordings from before the rebrand. See [Brand and interface](brand.md).

Verification: formatting, lint, strict type checks, all package unit tests, 179 operations/support
tests, and the production Next.js build passed. Thirteen workspace/Recovery Loop browser checks
passed on desktop/mobile Chromium. The new identity, public light/dark surfaces, and Candy Pop
host/guest accessibility checks passed on desktop Chromium, mobile Chromium, and mobile WebKit
(12 checks). Local Firefox could not launch its temporary profile, so Firefox remains unverified.
The final local Compose web refresh is blocked by Docker storage exhaustion; the existing
running services and data volumes were preserved. Refreshing the earlier help recordings is
also deferred; their original captions and transcripts remain audio-matched.

At the 2026-09-25 transition checkpoint, Phase 0 repository implementation was merged through
`3aee4d9`. CI, Security, and Production-path smoke pass on `main` after
[PR #40](https://github.com/riojung/pollingpops/pull/40) repaired the MinIO image path, upgrade and
rollback ownership, and browser media smoke. [PR #42](https://github.com/riojung/pollingpops/pull/42)
completed Presentation rolling-upgrade sequence compatibility, and
[PR #43](https://github.com/riojung/pollingpops/pull/43) added the research Prototype Lab and the next
behavior-preserving Presentation refactor slice. At that checkpoint the release ledger recorded
the source-CI and local-production-smoke gates complete, with thirteen gates still pending.
Those engineering passes are historical; the October 21 revalidation above reopens both gates.

The completion-hardening slice now also closes the last repository-side target-load setup gap. A
staging-only, non-HTTP one-shot command can provision one reviewed synthetic Free workspace for the
250-participant matrix while proving the connected PostgreSQL principal is the restricted runtime
role; the plan change and audit marker commit atomically, and unrelated paid or Team workspaces fail
closed. Every external GitHub Action reference is pinned to an immutable commit, with a regression
test that also requires digest-pinned container actions. Five redaction-safe records now cover the
staging deployment, privacy/legal decision, live billing rehearsal, protected-branch canary, and
signed release. These controls make the remaining exercises executable and reviewable; they do not
claim that a staging host, independent review, user study, or signed release exists.

The follow-on evidence-closure hardening keeps those gates pending while tightening how they can be
run and accepted. Staging readiness is now API-triggered through a default-branch-only repository
dispatch with a strictly validated bounded payload, and executes protected and self-hosted jobs
only after an unprotected job proves the checkout is the current `main` tip. Backup/restore verification
discovers and fingerprints every durable public table instead of a fixed historical subset. The
production deployer accepts the signed-release ledger only as a reviewed `origin/main`
evidence-only descendant of the exact tagged build, bound to the annotated tag object, manifest
hash, image digests, GitHub's valid signature result for that exact tag object, and exact
release-workflow certificate identity. HIGH/CRITICAL image scans no
longer omit findings merely because no upstream fix exists. None of these controls substitutes for
running and independently reviewing the corresponding external exercises.

The beta-preflight monitoring gate also explicitly includes support readiness. Automated alert
routing cannot complete it without an active named support rota, incident and escalation ownership,
public status, security, privacy, and support contacts, and an end-to-end support incident drill for
the same exact build candidate accepted by the operations owner and an independent reviewer. The
gate remains pending until that external rehearsal occurs.

The Phase 0 closure tooling now makes the remaining evidence handoffs more deterministic without
turning them into repository-complete gates. A confirmation-gated synthetic alert rehearsal injects
and resolves build-bound `page`, `warning`, and `ticket` alerts and writes a redaction-safe request
receipt; receiver observation and the support incident exercise still require human evidence. The
target-region tool hashes and binds the exact four-profile matrix, soak, runner provenance,
saturation reference, and durable archive. Separate validators recompute the off-host
backup/restore bindings and the reviewed research aggregate. Finally, the readiness checker rejects
duplicate or unstable evidence references and, when a human-assurance gate is eventually marked
complete, requires build-bound owner and independent-reviewer acceptance. All thirteen externally
dependent gates remain pending.

The runner-compatibility hardening slice makes the staging preflights select Node 22 explicitly,
requires a reviewed Node 24-compatible Actions Runner attestation before the target-region load job
can select a self-hosted runner, and records that minimum and label in its provenance. A separate
Ubuntu 26 canary retains the production Compose path and image tooling ahead of GitHub's
hosted-runner migration. Primary Ubuntu 26 CI covers native builds, service containers, and all
supported browser engines without running a duplicate canary suite. Canary latency
is not target-region capacity evidence, and these controls do not complete a pending readiness gate.

The final technical closure pass adds the hosted single-VM observability overlay, authenticated
private metrics collection, build-bound alert rehearsal, strict target-load and replacement-host
restore evidence validators, and an immutable signed-release acceptance/deployment lifecycle. It
also fences Round and Presentation creation and live mutations during account deletion, and makes
media finalization durable with token-scoped claims, winner tagging before database acknowledgement,
deletion tombstones, repeated cleanup, and bucket lifecycle expiry for interrupted uploads or
finalizers. The accepted release remains a draft through its first verified deployment. It can be
redeployed unchanged after publication, including onto a clean replacement host, only with an
independently reviewed, digest-pinned receipt from that exact successful pre-publication production
deployment. Release-tag creation authority and no-bypass tag immutability are separate rulesets so
the release actor cannot rewrite or delete an existing tag. These controls close repository
implementation gaps; they do not convert any unperformed external drill, independent review,
provider check, device run, or participant study into completed evidence.

Staging preflight now also rejects reserved, example, placeholder, loopback, or unspecified public
and SSH targets, and requires a valid non-revoked SSH key pin for the exact configured host and
port before a protected workflow requests approval. Readiness, target-region load, and Stripe
rehearsal jobs receive their public origins from that reviewed configuration instead of independent
environment variables. Hosted tracing no longer falls back to a container-local collector: enabled
deployments require an explicit non-loopback HTTP(S) endpoint, and spans carry the reviewed
deployment environment and immutable build ID. The checked-in staging target and key pin remain
placeholders, and no collector backend, retention, residency, or alert owner has been selected, so
these controls intentionally do not mark the external staging or monitoring gates complete.

Live mutation orchestration and deterministic response policy now sit behind the existing service
façade, while memory and PostgreSQL session repositories are separated behind the unchanged
repository factory. Public `/v1` and Socket.IO contracts, error identities, transaction boundaries,
and lifecycle-extension behavior remain unchanged. Characterization tests cover durable receipt
recovery, response-fence stability, and shared memory/PostgreSQL conformance.

Phase 1 is not selected because the required design-partner observations have not been collected.
Phase 2 and the post-24-week capabilities are being implemented provisionally, without recording
any partner-evidence gate as passed. This is an evidence boundary, not permission to substitute
local automation for facilitator research, independent review, or production-environment drills.

At the product owner's direction, the partner-evidence branch/bet decision is deferred for later
revisit; feature implementation may proceed provisionally without recording any evidence gate as
passed. PR #61 merged the first Question Health MVP: a shared deterministic `@openround/insights`
evaluator, versioned advisory contract, authenticated draft-only API, and read-only Round Builder
panel behind `FEATURE_QUESTION_HEALTH` plus the evidence workspace allowlist. The evaluator is capped
at 1,000 findings and marks truncated output. The flag remains off by default.

PR #62 merged persistent, content-addressed facilitator dismissals with
three bounded reasons and a reopen action. Dismissals are scoped to the workspace/Round, fenced by
the current draft revision, hidden when the matching finding's rule version or content hash changes,
included in account export and source-deletion cleanup, and logged using the
`question_health.dismissal.create` / `question_health.dismissal.delete` audit vocabulary without
storing question text in audit metadata. Turning off the rollout blocks new dismissals while keeping
currently matching saved decisions readable and reopenable. This remains advisory: no draft is
rewritten or published automatically.

PR #63 merged a facilitator-approved draft revision flow for supported findings:
strict rule/field-specific edits, a server-validated before/after preview, one idempotent saved
revision, and undo while that revision is still current. Published versions are not changed. The
builder preserves unsaved local work during conflicts, and application provenance is scoped to the
source Round and included in account export and deletion. Unsupported findings remain advisory.
Published-content analysis now evaluates an exact immutable Round version through a separate
creator-authenticated, allowlisted, read-only API and builder panel. It includes stored version
provenance, does not inherit draft dismissals or mutation controls, and stays pinned when the draft
changes or a newer version is published. PR #64 merged a read-only aggregate endpoint and builder view for retained reports of that
exact published version, bounded to the 250 most recent retained reports with an explicit omitted-history
indicator. It separates Learning/Verified, timed/flex, and accuracy/speed-scoring cohorts, suppresses question
observations until a session has at least 20 responses, and flags an unused distractor or large
accuracy range only under the versioned rules and sample gates. It adds no learner-level persistence,
exposes only aggregate projections, calls no AI provider, and does not edit/publish content. This is an
implementation slice, not the 20-question/70%-usefulness study or a production rollout; partner
usefulness/retained-revision thresholds remain unmeasured, and local tests do not close Phase 1/2
or release-readiness gates.

As of the merged `main` snapshot through PR #69 on 2026-10-04, all repository-side functionality
committed for Phase 0 is implemented. The open Phase 0 items are evidence and release-readiness gates, not an
unfinished feature backlog. PR #64 merged exact-version aggregate Question Health post-use
observations; its partner usefulness and retained-revision thresholds remain unmeasured. PR #65
merged Session Decision Replay: a strict aggregate-only event journal, Report V4 with V1–V3 read
compatibility, and a read-only decision timeline for new eligible Round sessions. Capture is frozen
at creation behind `FEATURE_DECISION_REPLAY` and the evidence workspace allowlist. Existing reports
are not backfilled or reconstructed. Delayed Recovery Trail and Concept Health remain future
capabilities; the Recovery Pack foundation below is the next incremental implementation.
Partner-evidence decisions remain explicitly deferred; these
merged features do not close external research or release gates.

## Recovery Pack foundation — 2026-10-05

This incremental slice adds first-class Pack drafts, revision-fenced/idempotent saves, bounded
history and restore, immutable hash-deduplicated publication, workspace isolation, native JSON
import/export, account export/delete, and media-reference lifecycle handling. It is provisional
feature development, not a passed demand, quality, accessibility, or release gate.

The creator Library links to `/recovery-packs`. Authors start with an existing published Round's
diagnostic/linked-recheck pair, review its prompts and concepts, and add 1–5 facilitator intervention
cards. Publication checks question correctness, topology, concepts, IDs, and distinct normalized
prompts. The distinct-prompt check is not a semantic guarantee: authors must still review whether
the recheck tests transfer and whether the citations support the content.

An immutable version can be inserted into a Round draft as a fresh, linked question pair. Every
copy has Pack/version/item/role/hash provenance; the destination also retains the complete original
Pack snapshot, including cards, citations, and any delayed probe. The Round builder shows the cards
as facilitator references. Copies survive Pack deletion and never update automatically. Insertion
uses the existing Round mutation receipts and revision fence, so a retry does not add a second pair.
Insertion also enforces a 3.5 MB serialized draft ceiling, leaving headroom within the 4 MB editor
request limit. Pack authoring/import accepts up to 1 MB, including multi-byte text and citations.

Enable authoring, publishing, imports, and insertion only with `FEATURE_RECOVERY_PACKS=true` and
the workspace in `EVIDENCE_FEATURES_WORKSPACE_ALLOWLIST`. Existing Packs, history, exports, and
inserted copies remain readable after disabling the feature. Owners/editors may remove a Pack even
when disabled. Migration `049_recovery_packs.sql` supplies forced RLS, immutable versions, scoped
foreign keys, and media-reference triggers. History retains at most 20 revisions and 30 days;
mutation receipts retain their original result for 30 days.

Native Pack JSON round-trips the content, but does not embed media bytes. Media IDs remain private
to their workspace; importing a Pack with inaccessible media fails rather than transferring access.
Imports create drafts and require human review/publication.
Pack-backed Round JSON declares format version 3, retains the immutable source baseline, and remaps
only destination IDs on import. Older importers can reject the version rather than silently dropping
Pack references. Cross-workspace imports with private baseline media return an explicit validation
failure instead of altering the baseline under an unchanged hash.

Still pending after the foundation slice: live intervention-card playback (implemented in the
increment below); insertion into
Presentation, practice, and Companion; source-authoring proposals and content-hash-bound citation
approval; QTI/CSV Pack exports with loss reports; and real preparation-time/quality validation.
The Round update and live-card workflows are described in the next checkpoints.

Verification includes memory/PostgreSQL conformance, tenant isolation, media and account-deletion
races, receipt recovery, native roundtrips, type/lint checks, and production builds. Browser workflows
pass desktop Chromium, Android Chrome, and iPhone WebKit with automated accessibility checks,
lost-save-acknowledgement retry, and feature-disabled reads/export/delete. Local Firefox could not
launch because its temporary profile folder was unavailable; its workflow remains unverified here.

## Recovery Pack Round update review — 2026-10-05

The next incremental slice adds authenticated three-way review between the accepted source
baseline, local diagnostic/recheck copies, and the latest immutable published Pack. The initial
insertion metadata and `originalContent` remain unchanged; an optional hash-validated
`updateBaseline` records the accepted source version for the next comparison. Cards, citations,
concept metadata, and the delayed probe are reviewed alongside checkpoint changes.

Unchanged local copies default to accepting changed source questions. Local-only changes default
to keeping the local copy; conflicts and deleted copies require explicit keep/replace choices.
Deletion is never silently undone. Replacements keep destination question IDs, rebuild the linked
pair's source relationships, and record the selected source provenance. Kept copies retain their
actual earlier provenance. This is whole-checkpoint review, not automatic field-level merging.
Restoring a deleted recheck cannot silently change an unlinked diagnostic marked keep-local:
the review requires an explicit linked diagnostic replacement before enabling that restoration.
The server independently rejects incomplete, misordered, or shared restored pairs without saving
a revision; context-only acceptance still preserves deliberately unfinished local drafts.

`POST /v1/recovery-packs/update-review` reads an authoritative saved Round revision;
`POST /v1/recovery-packs/update` accepts the reviewed version, expected revision, mutation ID, and
bounded role choices. Applying creates one idempotent draft revision and never edits a published
Round or Pack. The browser drains pending autosaves, fences review/application adoption, and
retains mutation IDs for lost-acknowledgement retries. A concurrently published Pack version is
not silently substituted for the reviewed one. Source identity uses immutable version IDs rather
than increasing version numbers: restoring and republishing existing Pack content can legitimately
make an earlier version current again, which the review displays explicitly.

Undo uses the existing Round history restore with the applied revision as its expected revision,
so later edits cannot be overwritten. Migration `051_recovery_pack_update_undo.sql` protects the
pre-update source snapshot while its application is current, including a previously inactive
Round whose snapshot is older than 30 days. This is not permanent application history: replay and
older restores remain subject to the existing bounded Round history/receipt retention.

Migration `050_recovery_pack_update_media.sql` retains media from both original and accepted
baselines across draft, history, and published snapshots, including probe-only media. Native Round
JSON uses version 4 after an update baseline exists; imports still accept versions 1–3, preserve
both snapshots, and remap only destination IDs. Inaccessible baseline media fails import instead
of changing evidence under an unchanged hash. No new learner data or live-path behavior is added.

Apply stays behind `FEATURE_RECOVERY_PACKS` and the workspace allowlist. Existing reference reads,
comparisons, exports, and revision-fenced undo remain available after disable. These source-level
checks do not close partner-evidence, independent accessibility/privacy/security, or release gates.

Verification passed the bounded-worker package suite (including 215 contract, 334 server, 87 memory
database, and 361 web tests), 44 isolated PostgreSQL tests, support checks, lint, typecheck, formatting,
and production builds. The environment-gated server multi-writer test remains skipped in that
package run. Eight new update-review browser scenarios passed across desktop Chromium, Android
Chromium, and iPhone WebKit, with zero automated accessibility findings in the core journey; existing
Question Health and Pack foundation browser regressions also passed. Manual assistive-technology
and independent review evidence remain separate requirements.
The session-ordering unit tests disable only background process-metric collectors, whose sampling
intervals otherwise survive fake-clock transitions and block subsequent retries while catching up;
service-metric assertions and production collectors are unchanged.

## Recovery Pack live Round cards — 2026-10-05

This increment makes the frozen intervention cards usable in live Rounds. After revealing a
Pack-backed main diagnostic, the host explicitly previews one card and starts an explanation or
worked-example intervention through the existing version-fenced, idempotent host command path.
Generic interventions, finish, and linked-recheck controls remain available. Participants and
presenters receive only the selected active card's plain text and citations, not the other cards,
future questions, delayed probe, or full Pack snapshot. Pre-reveal Pack playback is intentionally
unsupported because authored card text can disclose the answer.

Playback uses the exact insertion's accepted update baseline, or its original immutable snapshot
when no update has been accepted. It never fetches the latest source Pack, and source deletion does
not change an existing room. New sessions freeze eligibility from both `FEATURE_RECOVERY_PACKS`
and the separate default-off `FEATURE_RECOVERY_PACK_LIVE_CARDS`, plus the evidence workspace
allowlist. Ordinary rooms and v1–v5 legacy rooms stay v5-readable through commands and restart;
only new eligible live-card rooms write v6. Disabling either flag prevents eligibility in new
rooms while active enabled rooms remain usable. Keep the live-card switch off during the canary
and drain every old v5 server/worker before enabling it. Once enabled rooms or reference-bearing
decision evidence exist, rollback requires a v6-capable, live-card-aware server/worker; flag disable
alone cannot make an older binary compatible.

Migration `052_recovery_pack_live_cards.sql` persists aggregate insertion/Pack/version/hash/card
references on the existing forced-RLS intervention table. Reports and CSV retain this attribution
even without Decision Replay; captured start/finish timeline events include the same reference
when replay is enabled. No card body, raw learner response, or new learner identity is added to
decision evidence. Session retention, deletion, and account export cover the copied references.

The existing browser sign-in fixtures now wait for hydration, confirmed consent, and the completed
dashboard redirect before navigating to the next workflow. This addresses the WebKit navigation
race seen in CI without loosening feature assertions or raising timeouts.

Verification passes 219 contract, 30 engine, 340 server, 87 memory database, and 364 web tests,
167 support checks, and 45 isolated PostgreSQL tests. Compatibility regressions cover authoring-only
v5 creation, commands, cached reads, cold restart, legacy upcasts, actual snapshot versions, separate
flag/allowlist requirements, enabled v6 persistence after flag disable, and older deployment receipts.
The PostgreSQL path includes durable card
and decision-event references, source deletion, cold repository restart, tenant denial, account
export, and retention cascade. The browser journey passes desktop Chromium, Android Chromium,
and iPhone WebKit, including mobile participant contexts, host-only previews, socket-frame leakage
checks, escaped card content, citations, participant/presenter reconnect, linked recovery evidence,
and zero automated accessibility findings across all three live roles. The previously failing
WebKit foundation sign-in workflow passes three consecutive repeats. Firefox remains unverified
locally because its profile cannot launch; the environment-gated server multi-writer test remains
skipped in the standard package run. Automated scans do not replace manual assistive-technology
or independent review evidence. Lint, typecheck, formatting, Docker-context checks, and production
builds also pass.

Next Pack slices remain Presentation live cards, practice/Companion insertion, source-authoring proposals with
content-hash-bound citation approval, and QTI/CSV Pack portability with explicit loss reports.
Delayed Recovery Trail and Concept Health remain later incremental capabilities. Partner-evidence
and staging decisions remain deferred; this implementation does not mark their gates as passed.

## Recovery Pack Presentation draft insertion — 2026-10-06

The next incremental implementation inserts an immutable published Pack's diagnostic and linked
recheck into a Presentation draft, with fresh block/question/choice IDs and a complete frozen
Pack/version baseline. The baseline retains cards, citations, concepts, and the optional delayed
probe; the builder displays cards and citations as read-only facilitator references, not live
card playback. Local edits and deletion do not rewrite the
source or baseline; source deletion and feature disable do not hide existing references.

`POST /v1/presentations/:id/recovery-packs/insert` requires editor/owner access, both feature gates
and workspace allowlists, an expected revision, and a stable mutation ID. The builder drains
autosaves before insertion, prevents concurrent local edits during the operation, and retains the
exact request for lost-acknowledgement retry. Server receipts resolve retries before rollout,
stale-state, and source checks, including after a flag/allowlist pause; new insertions remain blocked.
Retries never duplicate the pair or overwrite later edits. A serialized UTF-8 bound leaves room
for subsequent saves.

Presentation documents containing complete Pack baselines declare schema v3; ordinary and legacy
documents, including existing question-level Pack provenance, remain v2. The draft request envelope
remains v2. Explicit readers preserve provenance across draft,
history, publish, browser recovery, and Round-question imports. Migration 053 retains baseline-only
media across draft/history/published snapshots, including after copied questions change or are
deleted. Existing RLS, account export/deletion, and retention mechanisms cover these snapshots.
Live projections continue to omit frozen references, cards, future probes, and pre-reveal answers.

Verification passed 243 contract, 102 memory/database, 351 server, 372 web, and 178 support tests,
plus all 49 isolated PostgreSQL tests. The new Presentation insertion journey passed desktop
Chromium, Android Chromium, and iPhone WebKit without retries, including acknowledgement loss,
autosave/publish, source deletion, disabled-feature references, automated accessibility, and live
privacy checks. All seven browser scenarios, including existing Round Pack journeys and the
workspace-retry/import-dialog race regression, passed in one combined production run without
retries. `pnpm check` passed formatting, Docker-context checks, lint, typecheck, package/support tests,
and production builds. Firefox remains unverified locally, and the environment-gated server multi-writer test
remains skipped in the standard package run. Manual assistive-technology and independent reviews
remain separate requirements.

Remaining Pack work: Presentation live cards, practice and Companion
insertion, source-authoring/citation approval, and QTI/CSV loss reports. Partner-evidence and staging
remain deferred; this source implementation makes no launch, capacity, or evidence-gate claim.

## Recovery Pack Presentation update review and undo — 2026-10-06

Presentation drafts now reuse the Round three-way Pack comparison: the frozen original or last
accepted baseline, the exact reviewed immutable Pack version, and local diagnostic/recheck copies.
Unchanged copies can take source changes; conflicting edits and deleted copies require explicit
choices. Existing question/block IDs, unrelated slides, block metadata, and kept local edits remain
intact. Restored checkpoints are placed next to their sibling, or appended as a pair when both are
missing. Accepting context advances a separate frozen baseline without changing original evidence,
published Presentation versions, or active sessions.

`POST /v1/presentations/:id/recovery-packs/update-review` returns an authoritative saved-draft
comparison. `POST /v1/presentations/:id/recovery-packs/update` requires editor/owner access, both
rollout gates/allowlists, the exact reviewed version ID, expected revision, mutation ID, and role
choices. A stale request resolves an existing receipt before checking source availability or paused
flags; it cannot overwrite subsequent edits. New applies are blocked when disabled. The builder
drains autosaves, fences local edits and stale callbacks, and retains the exact request after
acknowledgement loss. Frozen references display the accepted version's cards/citations.

Undo uses existing revision-fenced history restore and is offered only while the accepted update
remains the unchanged current draft. Migration 054 adds nullable undo-source metadata to existing
Presentation mutation receipts. Memory and PostgreSQL retain that source snapshot even when it
exceeds normal age/count limits, then release the exception after another meaningful edit. Existing
tenant RLS, media references, export/deletion, and parent cascades remain in force. Comparisons,
receipt recovery, and fenced history restore remain available after either rollout is paused.

Verification: `pnpm check` passed formatting, Docker-context checks, lint, typecheck, all 1,361
package/support tests, and production builds. All 51 isolated PostgreSQL tests passed. The combined
production Pack browser suite passed 10/10 scenarios without retries across desktop Chromium,
Android Chromium, and iPhone WebKit, including all prior journeys plus dirty-save fencing,
deleted-copy conflicts, a pinned reviewed version, lost apply/undo acknowledgements, immutable
published-version identity, accepted references, later-edit undo invalidation, and disabled-feature
reads. Automated accessibility scans found no violations in the tested update journeys. An initial
browser-only assertion was corrected to match the documented Presentation read response; the
server test independently verifies that the frozen published content is unchanged.

Firefox remains unverified locally, and the environment-gated multi-writer test remains skipped in
the standard package run. Manual assistive-technology and independent reviews remain separate.
Live Presentation card playback is not part of this slice. No new CI jobs, participant caps, release
promises, or partner-evidence claims are introduced.

## Recovery Pack live Presentation cards — 2026-10-06

New eligible Presentation sessions freeze card playback from `FEATURE_RECOVERY_PACKS`,
`FEATURE_RECOVERY_PACK_LIVE_CARDS`, and the evidence workspace allowlist. Existing rooms default to
ineligible. After revealing a uniquely Pack-backed main diagnostic, the host previews the frozen
original or accepted baseline and explicitly starts an explanation or worked example. No current
source Pack is fetched. Participants and companion projections receive only the selected active
card's plain text and citations; future cards, probes, notes, and hidden diagnostics remain private.
Generic intervention/advance controls remain available, and advancing clears the active card.
A deliberately unlinked diagnostic can still use a card and then continue or finish normally.

Socket commands and the new scoped-host `POST /v1/presentation-sessions/:id/command` fallback share
the same revision fence and durable intent fingerprint. Exact acknowledgement-loss retries resolve
before phase/card validation, including after a later advance or finish; reuse for a different
card, intervention type, action, or revision conflicts. Host previews are not participant broadcasts,
and a failed acknowledgement remains explicitly retryable rather than being reported as saved.
Accepted host mutations notify connected roles even when submitted through REST. Temporary retry
admission denials preserve the original unresolved intent. If acquiring a control pass fails, legacy
creator-authenticated advance remains available without unsafe automatic retries; card actions stay
disabled until the host restores the pass. Scoped sync/command rejection clears only that rejected
stored pass and exposes explicit reacquisition, without automatically rotating other hosts' passes.
An unresolved command survives controller replacement and pass reacquisition with only its credential
rebound; its ID, revision, action, and card selection remain fixed. Shared startup acquisition also
survives development-mode effect restarts without duplicate pass creation or stale-result overwrites.

Migration `055_recovery_pack_presentation_live_cards.sql` expands the existing forced-RLS session,
timeline, and command-receipt tables. Eligibility is immutable; selected aggregate references and
receipts follow existing account export/deletion, session deletion, and retention cascades. New
card-bearing evidence writes Presentation Report V2 with the exact Pack/version/hash/card reference
and explanation/example type, not card bodies or learner answers in timeline metadata. Legacy and
generic-only reports remain V1, and both versions are readable without rebuilding old evidence.
The audit action is `presentation.session.recovery_pack_card.start` with aggregate attribution only.

Disabling either Pack flag blocks eligibility in new rooms but does not interrupt enabled rooms or
hide retained reports. Keep the live-card flag off while older Presentation servers/readers/workers
can receive traffic; once eligible rooms or V2 reports exist, use a live-card/V2-capable rollback
target. See the [upgrade runbook](runbooks/upgrade.md). No rollout, capacity, partner-evidence,
independent-review, or production-readiness gate is marked complete by this source increment.

Authoring references, the insertion picker, update review, and the Pack library now describe live
playback as conditional on workspace enablement and eligible new sessions, rather than unavailable.
Practice and Companion insertion remain pending.

Verification: `pnpm check` passes (format, Docker-context coverage, lint, typecheck, 1,425 unit/support
tests, and every package build). All 54 PostgreSQL 17 integration tests pass separately against an
isolated disposable database. The combined production-browser Pack suite passes 31 scenarios on
desktop Chromium, mobile Chromium, and mobile WebKit, including ten new Presentation card runs
with selected-only frames, reconnect, lost acknowledgements, REST broadcasts, recheck/finish,
report attribution, revoked-pass recovery, and automated accessibility checks. All ten Presentation
scenarios also pass in development mode; join setup waits for client preflight before entering an
alias to avoid a pre-hydration fill race. Regression coverage also reproduces and
fixes the mixed-writer legacy-receipt race and rejects UUID references that the shared contract
cannot read. The consent-helper check now discovers all browser specs without a fixed suite-size
cap. The multibyte draft-limit regression seeds a near-limit frozen snapshot once, then verifies the
last accepted and first rejected insertions through the API, unchanged state after rejection, and a
subsequent normal save; it retains the default test timeout and explicitly distinguishes UTF-8 bytes
from character counts. The environment-gated multi-writer test and local Firefox/manual assistive-device checks were
not run in this increment; these results do not replace external rollout or independent reviews.

Remaining Pack priorities are practice and Companion insertion, source-authoring proposals with
content-hash-bound citation approval, and QTI/CSV exports with explicit loss reports. Delayed
Recovery Trail and Concept Health remain subsequent incremental capabilities.

## Recovery Pack delayed-probe practice — 2026-10-07

An owner/editor can now assign the current published Pack's optional delayed probe as standalone
accountless practice. The Pack library links to an exact published-version assignment form, with
whole-assignment flex/timed mode, bounded opening/closing times, and optional labelled personal
links. A missing delayed probe is explicitly unavailable; the diagnostic and immediate recheck are
never substituted. This increment does not yet run the full diagnostic/card/recheck Pack sequence
in practice or implement a multi-stage Recovery Trail.

The existing practice runner handles start, private answer acknowledgement, reveal, resume,
completion, aggregate progress, closure, revocation, and accommodations. Copies receive independent
question/choice IDs and immutable Pack/version/content-hash/source-item attribution. Creator
management and history resolve frozen Pack context rather than requiring a surviving Pack or a
dummy Round. Participants receive only the authorized question and phase data, not source metadata,
cards, hidden keys, or unrevealed explanations. Generic attempts remain unpaired; labelled personal
links are accountless one-attempt passes, not persistent learner identities or paired source evidence.

`POST /v1/recovery-packs/:id/practice-assignments` requires both Pack and practice creation gates,
their workspace eligibility, editor/owner role, and the follow-ups entitlement. Personal passes use
`maxPracticePersonalLinks`, including the existing Round assignment flow. The browser holds a
256-bit access seed and exact pending request only in memory. An acknowledgement-loss retry uses
the same mutation/version/settings/seed, recovering the same assignment and original unrevoked
links before flag, source, or plan drift checks. Different intent under the same mutation conflicts;
concurrent identical requests produce one assignment and one creation audit/event. Rejected invalid
settings release the pending request for explicit correction. No link is displayed before server
acknowledgement, and leaving the creation page loses the private seed. Raw credentials are not
persisted or logged; management responses remain hash-only. Later-created or revoked personal passes
are never reconstructed by the original receipt.

Receipt recovery also covers a request whose initial lookup misses while an identical request
commits and the source is then republished or deleted. Creation failures recheck the actor/intent-bound
receipt before rejecting source or schedule drift. The assignment, access passes, media references,
creation audit, and bounded product event commit atomically; failure to store either evidence record
rolls back creation so an exact retry can safely try again. Replays never duplicate durable evidence,
and best-effort metrics observe only actual insertion without another persistence write.

Migration `056_recovery_pack_practice.sql` extends existing forced-RLS follow-up storage with
immutable source/receipt metadata and a nullable Round version only for Pack assignments. Source
publication and workspace-deletion fences apply transactionally at creation. Assignment-owned media
references survive Pack deletion and release with assignment deletion/retention. Frozen content,
source context, passes, and attempts follow existing tenant, account export/delete, and expiry
boundaries. Pausing either gate blocks new assignments/passes without hiding retained assignments
or interrupting participant completion. Older binaries do not understand Pack-only assignments;
see the [upgrade runbook](runbooks/upgrade.md#recovery-pack-practice-compatibility).

Verification: `pnpm check` passes formatting, Docker-context coverage, lint, typecheck, all 1,465
unit/support tests, and every package build. All 60 PostgreSQL 17 integration tests pass separately
in isolated disposable databases, including migration reruns, runtime-role tenant denial, concurrent
receipts, workspace-deletion ordering, export/purge, and media retention. Regression tests reproduce
commit/publication and commit/deletion races, inject both evidence-write failures, verify full
rollback (including media references), and cover restart replay plus unrelated concurrent evidence.
The combined production-browser Pack suite passes all 37 scenarios on desktop Chromium, mobile
Chromium, and mobile WebKit, including six new lost-creation-acknowledgement, exact-retry, personal-link/CSV,
source-deletion, answer/reload/resume, missing-probe, and automated accessibility scenarios.
Four existing Round-practice and assignment/management accessibility regressions also pass across
those profiles. Local Firefox cannot launch its temporary profile in this environment; manual
assistive-device and external rollout/readiness gates are not claimed complete.

Remaining Pack work includes full-sequence practice, Companion insertion, source-authoring proposals
with exact-content citation approval, and explicit QTI/CSV loss reports. Delayed Recovery Trail and
Concept Health remain later increments; partner-evidence decisions stay deferred and public
participant caps are unchanged.

## Recovery Pack full-sequence practice — 2026-10-07

This increment adds an explicit `full_sequence` assignment mode alongside the existing
`delayed_probe` default. Authors review and assign one immutable published diagnostic, 1–5 ordered
intervention cards, and its linked recheck through the existing accountless practice surface. A
Pack without an optional probe can still supply this sequence; no delayed probe is silently
substituted or appended. Creation keeps the existing Pack/practice flags, workspace eligibility,
roles, entitlement, schedule, private links, and atomic evidence/receipt semantics.

The assignment freezes independently copied checkpoint/choice IDs, question provenance, Pack
version/content hash, and card/citation context. Source publication/deletion cannot alter delivered
practice. The existing runner now moves from diagnostic reveal through each card to the recheck,
then completion. Participant projections contain only the current question or card; card stages
have no deadline, hidden answer data, future cards, or source metadata. A timed recheck starts its
clock only when opened. Reload/resume returns the durable current stage instead of starting over.

Full-sequence responses require checkpoint identity and expected attempt version. Continue uses a
stable UUID and expected version; accepted command receipts commit with the transition. Exact
retries return the current authoritative snapshot without another answer or advance, even after
later progression. Changed intent conflicts. New browser clients use these fences for every
practice mode and retain an unresolved request in memory until acknowledgement or explicit
reconciliation. Legacy unfenced clients remain supported for older assignment modes, and the
original delayed-probe creation hash remains compatible with already accepted private receipts.

Migration `057_recovery_pack_sequence_practice.sql` expands existing forced-RLS follow-up storage
with frozen sequence context, card index/stage, bounded advance receipts, and submitted-answer
versions. Source guards validate the published version, copied question semantics, and frozen
cards; immutable content, assignment media, export/delete, and parent retention remain in force.
Pausing creation leaves existing participant completion and management available. Once sequences
exist, older readers are not a safe rollback target; see the
[upgrade runbook](runbooks/upgrade.md#full-sequence-recovery-pack-practice-compatibility).

Verification passes the complete `CI=true pnpm check` pipeline, including 290 contracts, 122
DB-local, 396 server, 438 web, and 178 smoke-support tests plus the shared engine packages.
A fresh PostgreSQL 17 database passes all 62 isolation/migration tests, including replay-safe
migration bootstrap, exact source/hash guards, concurrent receipts, restart, and retention.
The production-browser Pack/practice suite passes all 44 scenarios without automatic retries on
desktop Chromium, mobile Chromium, and mobile WebKit. Coverage includes legacy Round/probe
practice, lost answer/card acknowledgements, stale rejection followed by failed sync and explicit
recovery, frozen source deletion, current-card privacy, recheck timer opening, card reload/resume,
keyboard activation/focus, plaintext content, mobile overflow, and automated accessibility.
Independent read-only code review found no remaining actionable issues. Local Firefox and manual
assistive-device, independent specialist, and external rollout/readiness gates are not claimed.

This is immediate, accountless practice, not a multi-stage Recovery Trail or paired evidence from a
previous live session. Management retains aggregate checkpoint/attempt counts without a causal or
durable-learning claim. Companion insertion, source-authoring with exact-content citation approval,
and explicit QTI/CSV loss reports remain the next Pack items. Partner-evidence, manual independent
reviews, staging, and production-readiness decisions remain deferred; participant caps are unchanged.

## Recovery Pack QTI/CSV portability — 2026-10-07

Published Pack exports now offer a strict, deterministic preview/report and CSV or QTI checkpoint
downloads alongside the unchanged native JSON content path. The projection contains the original
frozen diagnostic, linked recheck, and optional delayed probe, never an unsaved draft or a latest-
version substitution. The source title, Pack/version identifiers, version number, and canonical
content hash bind each report to its immutable content. QTI archives embed that exact report as
`openround-export-report.json`; either format also has a separately downloadable report.

The loss report distinguishes omitted Pack identity/roles/container context, intervention cards,
citations and private media; Polling Pops-specific QTI extension metadata; and format transformations.
It does not incorrectly label linked-recheck relationships or authored numeric tolerance as absent:
CSV retains links, QTI preserves links in its extension, and QTI encodes tolerance bounds and unit
text. External QTI engines may ignore extensions or round float grading values. Formula-like CSV
cells are protected, while authored leading-apostrophe ambiguity is explicitly reported. Converted
files are checkpoint interchange, not a complete Recovery Pack learning sequence. Native JSON
remains the complete content format, with media references rather than embedded image bytes.
Shared import compatibility also restores CSV formula protection for whitespace/tab prefixes and
QTI predefined/numeric XML text entities without enabling arbitrary entity expansion. Exported
numeric prompts no longer absorb the unit paragraph when reimported; authored choice whitespace and
CR/CRLF text are preserved. Ordered text extraction keeps interleaved CDATA, ordinary text, and
inline markup in document order without decoding CDATA or trimming individual segment boundaries.
Existing XML/archive security limits remain in force.

Export/report endpoints use the existing workspace-authorized creator read boundary, including
viewers and Community deployments. They remain readable after authoring flags/allowlists are
disabled; they do not reuse a Pro CSV-report entitlement. Private/no-store responses and bounded
static findings avoid participant data, media identifiers/URLs, and validation payload leakage.
Unsupported content blocks the whole download with a report rather than silently exporting a
partial file. The browser validates format and all known frozen-source metadata before download,
fences stale previews, preserves explicit retry, and never saves an error response as an artifact.
This increment adds no database migration, new retention clock, learner data, or public access route.

Verification: `CI=true pnpm check` passes formatting, lint, type checks, local tests, smoke support,
and production builds. The local suites include 295 contract, 425 server, 454 web, and 122 database
tests; 62 PostgreSQL tests remain skipped in this run. Production-browser coverage passes across
desktop Chromium, Android Chromium, and mobile WebKit: 44 existing Pack/practice/accessibility
scenarios and, after repairing the new test fixtures, three new portability scenarios in separate
focused runs. The new scenarios cover frozen-source preview/download matching, actual CSV/QTI/JSON
downloads, failure/retry, stale-preview fencing, read-only access, keyboard/focus behavior, axe, and
mobile overflow. Registered-media omission and privacy are covered by server tests. An independent
read-only code review found no remaining actionable issues. These checks do not substitute for
manual assistive-technology review or external-LMS interoperability validation.

Companion insertion and source-authoring with exact-content citation approval remain the next Pack
items. Recovery Trail and Concept Health remain later increments. Partner-evidence decisions,
staging, independent manual reviews, and production/readiness gates remain deferred; public caps
are unchanged.

## Recovery Pack source-assisted authoring — 2026-10-07

The next increment adds source-assisted Pack authoring to the creator library. It reuses the
existing text/PDF/DOCX/PPTX authoring pipeline and a validated ready job, converts one diagnostic /
meaningfully different linked recheck plus a cited source-derived intervention, and creates an
editable unpublished Pack. Conversion makes no additional AI/provider call. Legacy ready outputs
without slide proposals use their cited explanation; longer source slides disclose the Pack card's
2,000-character conversion limit. The source and complete proposal hashes are canonical across
browser, server, and PostgreSQL JSONB. Ordinary Round/Presentation source workflows remain intact.

Source-derived Packs require separate explicit review of saved content and every citation before
publication. Approval binds the complete content hash, saved revision, source digest, and full
source-output hash. Draft edits/restore invalidate it; publication verifies it inside the Pack lock
before immutable-version deduplication. Creator UI shows the full diagnostic, keys, rationales,
cards, recheck, optional probe, and per-item/global citations; no checkbox starts selected. Unsaved
changes disable approval/publication. Human approval is not automated verification of source truth
or pedagogical quality. Manual/legacy Packs retain their existing publication behavior.

Migration 058 stores creator-only source provenance, a bounded original citation catalog, and
idempotent approval receipts under forced workspace RLS and tenant-aware cascades. The original
catalog, not client-supplied excerpts, validates each checkpoint/card citation. Source-job expiry
does not erase retained Pack review evidence; raw source text/file bytes are not copied again.
Account export/delete and Pack retention/cascades include the new records. Review metadata never
enters published content, participant projections, or portable JSON; an import carries content,
not source approval. Existing Pack schemas, public participant caps, and Learning mode are unchanged.
Approval retry receipts are bounded by the existing 30-day mutation-receipt retention; the current
approval binding and original citation catalog remain until the parent Pack is deleted/purged.

Creation and approval use single-flight, stable mutation intents. Exact accepted creation retries
resolve before source expiry/rollout checks, recover the same Pack, and reject same-key changed
intent. Approval retries cannot reapprove a later edit. Saved draft adoption, source selection,
role change, reload, and workspace navigation clear obsolete review actions. Existing drafts,
versions, and review remain readable when creation is paused or the member is a viewer. New writes
stay behind the existing Pack flag and evidence allowlist; newly queued sources still use normal
provider configuration, upload scanning, and quotas. Source-review-aware publishers are required
for rollback once these Packs exist; see the [upgrade runbook](runbooks/upgrade.md).

Verification: the full local `CI=true pnpm check` passes formatting, lint, strict type checks,
unit/support suites, and production builds. Package suites include 297 contract, 445 server,
491 web, and 124 database tests. The default local run skips 64 PostgreSQL tests; a separate fresh,
isolated-schema run passed source conformance, forced-RLS/job-purge/export/delete, and manual Pack
conformance (three tests), then removed only that fixture schema. Twenty source API tests and
30 focused web tests cover validation and retry boundaries. Independent read-only review found
and verified repair of an uncited Add card path, with no remaining actionable issue.

The source workflow passes production-browser checks on desktop Chromium, Android Chromium,
and mobile WebKit (three scenarios) with the actual API/worker and a test-owned loopback provider.
It covers source submission, deterministic conversion, explicit save/review/approval, separate
publish, lost creation/approval acknowledgements, dirty invalidation, added cards, viewer/paused
reads, keyboard/focus, automated axe checks, and mobile overflow. That pass exposed and repaired
missing route-local translation loading and duplicate inner landmarks. The existing CI beta job
opts into this fixture; no new job or duplicate suite was added. To run it locally:

```bash
BETA_E2E_AUTHORING=true PLAYWRIGHT_PRODUCTION=true pnpm test:e2e:beta \
  tests/beta-e2e/recovery-pack-source-authoring.spec.ts
```

All 43 existing Pack browser scenarios also pass across those three projects, covering authoring,
Round/Presentation insertion/update/undo, live cards and control recovery, accountless practice,
and portability. The legacy source/import-to-Round review journey also passes on desktop Chromium
(47 browser scenarios in total across the focused runs). The full repository check was rerun after
the translation/accessibility fixes and passes. Local automation does not substitute for independent manual assistive-technology
or physical-device review. Firefox was not rerun locally; the existing CI browser project includes
it, but this checkpoint does not claim local Firefox verification.

Companion Pack insertion remains the next Pack workflow increment. Recovery Trail and Concept
Health remain later capabilities. Partner-evidence decisions, staging, independent manual reviews,
and production/readiness gates remain deferred.

Follow-up review hardening — 2026-10-08: a temporary Pack Save/Reload busy state no longer discards
an already accepted source-job response. It still blocks new submissions, but in-flight responses
are fenced by current edit permission, source generation, and component lifetime instead. Accepted
jobs remain visible and resume polling without another quota-consuming submission.
The full repository check and five production-browser source scenarios pass, including real
Save/Reload races that prove one accepted job/provider call/quota increment and continued polling.

## Access/resilience provisional slice

An Access/resilience implementation slice is complete in the repository provisionally, without
claiming that Phase 1's branch-selection gate passed. Gated whole-room flex mode is available for
new Rounds and Presentations in allowlisted workspaces when `FEATURE_LIVE_FLEX_MODE` is enabled. It has no
response countdown or deadline, lets the facilitator close questions, and gives no speed bonus.
The time mode is frozen at creation and disabling the gate preserves existing rooms. The
design-partner timing/connectivity and accessibility evidence required to select and roll out this
branch remains pending; private 1.5×/2× passes remain deferred.

## Recent merged feature checkpoint — 2026-10-04

| Change                                 | Implemented on `main`                                                                                                                                                                                     | Compatibility and remaining boundary                                                                                                                                                                                                                                                                                              |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Presentation text contract (PR #66–67) | One title plus up to seven text boxes, stable element IDs, nine snap regions, ordering, inspector and keyboard editing, shared editor/preview/facilitator/participant rendering                           | Content v2 is used for new drafts and mutations. Deterministic read upcasting preserves v1 title/body, media, notes, citations, and layout style across drafts, history, published versions, and browser recovery; no database migration is needed for the content upcast.                                                        |
| Bounded slide geometry (PR #68)        | Drag movement, corner resizing, fractional percentage inspector controls, grid/safe-margin/alignment guides, six starter arrangements, and image-space reservation                                        | Optional v2 frames stay inside a 16:9 canvas. Narrow screens use reading order. Images remain preset-managed; rotation, shapes, detailed font styling, and a full freeform design canvas remain deferred. The existing Presentation beta gate is unchanged.                                                                       |
| Permanent deletion (PR #69)            | Owner-only per-item/bulk deletion for archived Rounds and Presentations, confirmation, cleanup of authoring/history/metadata references, and owner session-history deletion for finished or expired rooms | Retained sessions and practice/follow-up dependencies block source deletion. Presentation deletion disconnects room clients and fences background report writes. Migration 048 preserves assignment dependencies and cleans polymorphic Library links; media objects follow orphan retention rather than immediate blob deletion. |

PR #69's eight CI checks passed on `0eb4e7d6174457d42c7394de32ea07a30ed4e81f`, including
PostgreSQL migration/deletion coverage and browser smoke. The slide acceptance suite covers saving,
publishing, preview, and live delivery. These source checks establish repository behavior; they do
not establish a deployed migration, manual assistive-technology acceptance, target-host capacity,
or independent security/privacy review. See the [upgrade runbook](runbooks/upgrade.md) before rollout.

## Phase 0 research Prototype Lab

The repository now includes an allowlisted, browser-memory-only research lab for the three Phase 0
concept tests: Companion, deterministic Question Health, and a delayed concept-matched probe. It
reuses the existing Recovery Rehearsal deployment flag plus workspace allowlist, is unavailable for
archived Rounds, reads an authenticated draft or immutable published snapshot, and performs no
prototype mutation or persistence request.

The Companion model constructs a participant-safe projection from an explicit field list and keeps
its join/result overlays synthetic. Question Health produces versioned advisory findings with
content-sensitive stable IDs and independently records usefulness and intended outcome. The
delayed-probe screen requires a meaningfully different prompt plus an overlapping normalized
concept key, while still requiring independent human equivalence review. Its download reconstructs
a versioned aggregate-only record containing bounded enums, counts, rule/version identifiers, and
duration buckets; it excludes source content, identifiers, aliases, URLs, credentials, and free
text. A dedicated evaluation template defines the corresponding consent, coding, review, and
redaction protocol.

Automated projection, determinism, invalidation, concept-separator, partial-denominator,
redaction, route-access, keyboard, participation, and responsive-build checks verify the software
boundary. These checks do not make a real question flag useful, demonstrate a context-switch
problem, validate a delayed probe, select a roadmap branch, or close any release-readiness gate.

## Professional workspace and interactive Presentation beta

Home, Library, Sessions and Results are the default workspace navigation on Free, Pro and Team.
They require neither the UX beta nor a pilot allowlist; `FEATURE_WORKSPACE_SHELL` is retained only
for configuration compatibility. Explicit Admin availability and plan assignments remain
authoritative, and disabling workspace navigation preserves the classic fallback.

Professional capabilities retain their inherited, selected-workspace rollout. `FEATURE_BUILDER_V2`,
`FEATURE_PRESENTATIONS`, `FEATURE_GROUPS` and `FEATURE_DISCOVER` default off and require their
applicable UX beta/allowlist checks when no explicit Admin rule exists. New live Presentation
creation also uses `FEATURE_PRESENTATION_REALTIME` and `EVIDENCE_FEATURES_WORKSPACE_ALLOWLIST`.
Explicit Admin rules override inherited flags and allowlists while preserving prerequisites and
plan checks. Disabling creation preserves existing sessions and reports.

| Area                      | Repository status                                                                                                                                                                                                                                                                                                                                                                | Deferred or still requiring external evidence                                                                                                                                           |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace                 | Responsive Home, unified Library, Sessions, Assignments, Results, Discover, Groups, Workspace settings, universal search, activity inbox, and an anchored Round/Presentation Create menu                                                                                                                                                                                         | Observed workplace and higher-education navigation studies and production search-index evidence                                                                                         |
| Round Builder v2          | Shared command-bar/map/canvas/inspector/readiness composition, direct structured editing, Recovery pair visualization, bounded Undo/Redo with coalesced typing, revision-fenced autosave, IndexedDB recovery, conflict choices, and aggregate publish blockers                                                                                                                   | Manual assistive-technology and physical tablet/phone verification before default-on                                                                                                    |
| Presentations             | Structured content and interactive blocks, bounded text positioning and resizing, layout guides, nine-region shortcuts, text-box editing, six starter layouts, source/slide proposals, independent Round-question copies with remapped IDs, immutable versions, live delivery, reconnect, scoring, Recovery phases, timeline, reports, and content-only “not assessed” treatment | Self-paced Presentation assignment, full freeform design canvas, rotation, shapes, detailed font styling, PPTX export, and synchronized source questions remain explicitly out of scope |
| Collaboration and catalog | Facilitator Groups support membership, artifact curation, discussion, scheduling, and Round assignment; Discover is first-party/workspace-approved only                                                                                                                                                                                                                          | Public creator marketplace, commerce, learner social profiles, and real-time coauthoring remain deferred                                                                                |
| Safety and operations     | Draft/content schema upcasters, strict publish validation, exact idempotency replay, media references and seven-day orphan cleanup, RLS/export/deletion/retention coverage, participant-safe projections, atomic Presentation joins/responses/transitions, and independent rollback flags                                                                                        | Single-VM rollback and clean replacement-host restore rehearsal, independent privacy/security/accessibility review, and target-host capacity evidence                                   |

The implementation preserves `/v1/quizzes`, accountless learners, existing live Round sessions,
assignments, and immutable Round versions. Legacy Round mutation routes now require a revision
fence instead of accepting silent last-write-wins content replacement.

## 2026 P0 UX beta implementation

The current branch contains baseline workspace navigation plus gated authoring, setup, live host, participant,
report, history, Recovery Rehearsal, and standalone practice-assignment experience plus its
additive contracts and storage. The beta controls default off; repository presence is not a
launch claim. Inherited beta access uses `FEATURE_UX_BETA` and explicit `UX_BETA_WORKSPACE_ALLOWLIST`
membership per workspace; an empty allowlist fails closed for those capabilities, while baseline
Home/Library/Sessions/Results remain available under the resolved Admin policy. Session snapshots carry that
result to unauthenticated participant surfaces. Recovery Rehearsal and standalone assignment
creation additionally have independent `FEATURE_RECOVERY_REHEARSAL` and
`FEATURE_PRACTICE_ASSIGNMENTS` kill switches.

| Area                    | Repository status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Still required before beta exit                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Workspace and creation  | Creator-only Rounds, Sessions, Results, Templates, and Workspace destinations preserve `/dashboard`; `/create` supports starter, source, import, and blank starts; six immutable first-party starters instantiate ordinary drafts with fresh Round/question/choice IDs and valid linked rechecks; the gallery keeps all starters available while placing current-segment and all-segment recommendations first, separates load/action errors, and offers an accessible load retry                                                                                                                                                                                                 | Timed unassisted creation trials, starter-content review, and source/import journey evidence                          |
| Authoring and setup     | Stable-ID editor navigation, response-type insertion, progressive diagnostic disclosures, paired rechecks, participant preview, serialized autosave/publish fencing, one-step structural undo, and entitlement-capped Recovery, Friendly competition, and Open discussion recipes are implemented; the gated owner/editor question picker searches private workspace Rounds and appends fresh-ID independent copies, including valid linked rechecks with remapped links, as one undoable structural change                                                                                                                                                                       | Facilitator usability observation, representative source-corpus review, and browser/device accessibility verification |
| Live facilitation       | A transport-neutral command controller and shared phase model gate legal actions across live Socket.IO and in-memory rehearsal adapters; the center stage, evidence-explaining Recovery Compass, phase-aware command bar, room-readiness strip, and separate Participants/Pulse/Q&A/Chat drawer share the resulting view; command acknowledgement timeouts reconcile against authoritative state before retry                                                                                                                                                                                                                                                                     | Observed facilitator action-finding trials, single-VM reconnect/restart evidence, and manual assistive-tech review    |
| Participant response    | All six response types use explicit Submit, required confidence receives focus, authoritative acknowledgement/snapshot state restores a durable receipt, and answering remains independent from the closed interaction tray; join preflight suppresses unnecessary nickname entry without mutating the room; a keyboard-accessible fixed avatar picker persists through reconnect, while omitted legacy/API values receive a deterministic allowlisted fallback                                                                                                                                                                                                                   | First-response usability trials, physical-device/network coverage, and target-VM acknowledgement-latency evidence     |
| History and library     | Tenant-scoped cursor pages for Sessions, Results, and Practice Follow-ups support status/Round/date filters and summary-only DTOs; Round cards expose tenant-scoped last-hosted dates plus an accessible persisted list/grid preference                                                                                                                                                                                                                                                                                                                                                                                                                                           | Production-copy index/latency evidence, responsive/accessibility verification, and result-discovery trials            |
| Standalone practice     | An owner/editor can assign the immutable current published Round version, with conditional rechecks excluded; the reveal-once generic link creates unpaired anonymous attempts, while reveal-once labelled accountless links are one-attempt, hash-only, individually revocable, and entitlement-capped; aggregate progress, timing accommodations, direct expiry purge, purpose-aware participant copy, and desktop/mobile browser coverage are implemented, and disabling creation preserves existing management and completion                                                                                                                                                 | Representative facilitator/learner usability evidence and single-VM expiry/revocation monitoring                      |
| Recovery Story          | The report first viewport explains recovered and unresolved evidence, intervention history, confidence contradictions, sample strength, and next action; accessible text-backed distributions are persisted only at the five-response staff threshold, while exports, retention, and deletion stay in Manage data                                                                                                                                                                                                                                                                                                                                                                 | Observed report-comprehension trials, independent privacy/accessibility review, and report-latency evidence           |
| Recovery Rehearsal      | The read-only in-memory route shares the transport-neutral host command controller, phase model, and components and deterministically supports low participation, split room, and confident misconception scenarios, authored recheck/revote recovery, synthetic labelling, and bounded start/completion telemetry without creating durable session/report/participant/follow-up records                                                                                                                                                                                                                                                                                          | Pilot completion/comprehension evidence and independent verification of the no-persistence boundary                   |
| Secure recovery         | Four-hour-or-session-expiry creator control passes; one active pass per creator/session; atomic replacement, audit, revocation, rate limit, tenant/session scope, and no-store response                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Multi-browser/browser-close rehearsal, penetration review, and production revocation monitoring                       |
| Entitlements            | `cohosting` is false on Hosted Free and true on Pro, Team, and Community; only shareable cohost creation is gated, while presenter and creator-resume credentials remain core                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Billing-plan acceptance tests against production configuration and packaging validation                               |
| Evidence privacy        | Additive post-lock staff distributions have a five-response minimum; participant payloads suppress them; multi-select percentages use respondents and numeric distributions contain correct/incorrect totals only; staff/presenter/report participant detail can carry the fixed session avatar, while private-result participant snapshots suppress other participants' avatars                                                                                                                                                                                                                                                                                                  | Independent privacy/accessibility review and observed small-sample comprehension                                      |
| Telemetry               | Bounded creation→publish→room→join→answer/save→lock/insight→intervention/recheck→report/share and rehearsal events; no actor/object/content fields; fail-closed beta ingestion; 30-day raw retention with observable purge counts; bounded Prometheus labels and Grafana funnel panels                                                                                                                                                                                                                                                                                                                                                                                            | Approved notice/legal basis, hosted metrics retention configuration, and allowlisted pilot monitoring                 |
| Compatibility and build | Migrations 014–017 are additive; persisted `quiz`/checkpoint contracts, routes, storage keys, authentication, realtime event names, and versioned records remain compatible; optional `JoinRequest.avatarId`, purpose-aware practice/report DTOs, and participant avatar fields preserve older consumers, while existing state v4 snapshots are deterministically upcast to v5 with missing trust mode defaulted to `learning`; ready Report V2, V3, and V4 can create recovery follow-ups; a CI/local Docker-context guard checks that image builds include every transitive workspace manifest and source tree before install/build, and the corrected web image builds locally | Green clean-host PR/main CI plus production backup/migration/forward-repair rehearsal                                 |

Within the older P0 UX beta slice summarized in this section, no planned repository capability
remains unimplemented. The staged Phase 0 exit is still open: the remaining beta-exit cells above
require observed usability, manual assistive-technology, independent review, hosted performance,
or operational evidence; passing local automation does not close them.

The existing cross-Round question-reuse beta slice is deliberately bounded. Question reuse copies the
selected draft content at that moment; it does not create a synchronized or separately maintained
question bank, and it never mutates the source Round. The copied questions, choices, citations,
media references, and valid linked recheck relationship are then editable independently in the
destination.
The library and detail reads that supply private draft content now return `Cache-Control: private,
no-store` plus legacy `Pragma: no-cache`. The workspace loading indicator is static when the device
requests reduced motion. These changes do not close the beta-exit evidence or release gates above.

The beta Playwright configuration schedules non-mobile scenarios in desktop Chromium and Firefox,
and `@mobile` scenarios at 390×844 in mobile Chromium and WebKit. Axe automation scans the
authenticated dashboard, Home, Library, Sessions, Assignments, Results, Discover, Groups, Activity,
Workspace settings, Create, Templates, Presentation Builder dialogs, Assign Practice, one-time
receipt, and Practice management surfaces on desktop. The mobile matrix additionally scans Assign
Practice, receipt, management, and the accountless participant question state; it checks horizontal
overflow and 44-pixel create, response, and submit targets. This automated coverage is not manual
VoiceOver/NVDA evidence, and clean-host CI remains authoritative for Firefox.

The capacity and production-smoke workflows now run evidence collection and artifact upload on
both successful and failed jobs, retaining available load JSON, server metrics, and applicable
Playwright/test results for 30 days. Failure logs remain failure-only. This makes successful-run
evidence retrievable but does not itself satisfy the hosted capacity or production-readiness
gates.

The September baseline recorded source CI and local production-path smoke complete from CI, Security,
dependency review, and Production-path smoke evidence incorporated by main commit `7532397`.
Those historical passes do not accept the current candidate: October 21 engineering revalidation
reopens both gates, leaving all fifteen gates pending.
Single-VM staging, privacy/legal approval, design-partner observation, manual VoiceOver/NVDA and
physical-device coverage, target-host load/soak, encrypted off-host backup and clean replacement-VM
restore, real-provider source-corpus evaluation, and provider-originated Stripe rehearsal remain
pending. Local automation does not satisfy those thirteen gates.

## Themed Experiences and Audience Interaction

The repository contains the complete single-process product slice and durable schema for Round
Experiences, Audience Pulse, room chat, interaction reporting, privacy lifecycle, and moderation.
Repository presence is not evidence that partner, mixed-load, process-loss, accessibility, or
production-promotion gates have passed.

| Phase                           | Repository status                                                                                                                                                                                                                                                                                                                 | Still required for exit                                                                                  |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 0 — validate interaction design | Six presets, role previews, Pulse controls, dashboard, chat, and moderation workflow are available for testing                                                                                                                                                                                                                    | Three higher-education and three workplace facilitator sessions; five-of-six uncoached success evidence  |
| 1 — safe contracts/storage      | Category/preset contracts, JSON v2/v1 compatibility, game state v4/v3 upgrader, report v3 backward rendering, migrations 011–013 with forced RLS and an atomic finish cutoff, monotonic audience sequence, distributed limits, transactional outbox, and audited rollout switches are implemented                                 | Production-copy migration/rollback rehearsal                                                             |
| 2 — Round Experiences           | Focus, Campus, Studio, Blueprint, Signal, and Spark registry; author/setup previews; frozen session tokens; workspace-brand layering; role surfaces; local contrast/motion/mute; opt-in original Web Audio cues                                                                                                                   | Manual VoiceOver/NVDA, projector/phone, 200% zoom, and visual-regression evidence for every preset       |
| 3 — Audience Pulse              | Four contextual signals, host-only participant projection, five-person public threshold, rolling activity, participant filters, independent audience sync, and at-most-4-Hz public summary notifications                                                                                                                          | Target-VM 250-participant mixed load, Valkey disruption, server restart, and answer-latency evidence     |
| 4 — Live Conversation           | Disabled-by-default chat, plain text, one-level replies, reactions, immutable private aliases, slow/hard limits, presenter feed, pin/remove/report, 5/15/60-minute mute, ban, Q&A integration, sequenced Q&A compatibility events, durable at-least-once fan-out, and passing two-process committed-message/process-loss coverage | Observed moderation rehearsal and hosted mixed-load evidence                                             |
| 5 — Evidence/hardening          | Aggregate report v3, authorized transcript/CSV, formula escaping, account export, session/account cascading deletion, bounded metrics, privacy/data-map updates, and moderation/incident runbooks                                                                                                                                 | Full mixed-load, security, accessibility, retention, backup/restore, and report-under-60-second evidence |
| 6 — partner beta                | Workspace roles, scoped staff credentials, and a validated workspace-UUID rollout allowlist support selected partners                                                                                                                                                                                                             | Six live partners, repeat-use evidence, support observation, and no severe incident                      |
| 7 — production promotion        | Presets, Pulse, and chat have independent startup ceilings and audited runtime kill switches                                                                                                                                                                                                                                      | Controlled production promotion and 30 uninterrupted stable days                                         |

## Differentiated product roadmap

No version tag in this table should be inferred merely from code presence. A phase is releasable
only after its stated product, operational, accessibility, privacy, security, demand, and legal
gates pass.

| Phase                     | Repository status                                                                                                                                                                                                                                                                                                                                                                                                                     | Still required for the phase exit                                                                                                                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 — demand validation     | Interview/evidence templates and measurable demand gates are documented                                                                                                                                                                                                                                                                                                                                                               | Six higher-education and six L&D interviews, six accepted pilots, observed prototype completion, and willingness-to-pay evidence                                                                                                        |
| 1 — safe evolution        | Ordered transactional migration ledger, advisory lock, checksums, P0 bootstrap/upgrade, repeated-run/failure tests, state/report schema versions, compact live history, and report-job skeleton                                                                                                                                                                                                                                       | Clean-host CI and production backup/forward-repair rehearsal                                                                                                                                                                            |
| 2 — Signal (`v0.10`)      | Six checkpoint types, canonical versioned responses, legacy `choiceId`, confidence, purposes, concepts, exact-set multi-select, decimal numeric scoring, and editor/player/report compatibility                                                                                                                                                                                                                                       | Design-partner usability and real-device accessibility evidence                                                                                                                                                                         |
| 3 — Recover (`v0.11`)     | Main/linked-recheck/revote rounds, intervention transitions, deterministic explained insight cards, misconception signals, reconnect, process restoration, and private payload projections                                                                                                                                                                                                                                            | Observed facilitator use and target-VM restart/reconnect evidence                                                                                                                                                                       |
| 4 — Evidence (`v0.12`)    | Database-backed report worker, reports V1–V4, confidence matrix, misconceptions, intervention timeline, linked recovery, separate revote evidence, unresolved concepts, JSON/CSV, Q&A summary, private feedback, and gated aggregate Session Decision Replay                                                                                                                                                                          | Six-partner paid beta, report-under-60-second production evidence, and reconciliation monitoring                                                                                                                                        |
| 5 — Collaborate (`v0.13`) | Owner/editor/viewer roles, invitations, workspace switching, revocable cohost/presenter credentials, audited actors, persistent moderated Q&A, replies, votes, realtime updates, limits, and retention                                                                                                                                                                                                                                | Moderation rehearsal, abuse testing, and multi-facilitator partner evidence                                                                                                                                                             |
| 6 — Portable (`v0.14`)    | Folders/tags, bulk/CSV/native JSON/QTI import/export with validation, formula escaping, archive/XML hardening, presenter popout, QR assets, deep links, and allowlisted secure embed                                                                                                                                                                                                                                                  | External QTI corpus interoperability and paying-partner companion-mode validation                                                                                                                                                       |
| 7 — Single-VM GA (`v1.0`) | Product code, remote single-VM Compose profile, and operations runbooks exist; no deployed environment is claimed                                                                                                                                                                                                                                                                                                                     | Successful paid beta plus uninterrupted 30-day reliability, target-host capacity, clean replacement-VM restore, support, accessibility, privacy, billing, legal, and demand gates                                                       |
| 8 — Create (`v1.1`)       | Provider-neutral async assistant, disabled-by-default/BYO configuration, isolated bounded PDF/DOCX/PPTX extraction, grounded citations, rationales/misconceptions, retries, monthly limits, draft-only review, source cleanup, and idempotent apply                                                                                                                                                                                   | Approved hosted provider/model, privacy/DPA/residency review, real corpus quality/cost evaluation, and human-review usability evidence                                                                                                  |
| 9 — Follow Up (`v1.2`)    | Immutable unresolved-concept follow-ups, generic/personal hashed links, one-attempt semantics, resume, timed/flex modes, revocation/close, 1.5×/2× passes, private feedback, and cascading retention/deletion                                                                                                                                                                                                                         | Browser/accessibility matrix, partner use, and production expiry/revocation monitoring                                                                                                                                                  |
| 10 — Institution (`v2.0`) | Operator-only contract/capability policy, permanent workspace-region visibility, generic creator OIDC with explicit issuer/subject linking, LTI 1.3 instructor launch and Deep Linking with one-time state/nonce and public JWKS, LMS registration controls, external-identity retention/deletion, versioned owner audit export, and configurable scheduled audit retention are implemented; K–12 and learner launches remain blocked | Managed hosted SAML/SCIM broker, identified learner model, NRPS/AGS and idempotent grade delivery, real LMS interoperability/certification, institutional pilots, vendor selection, contracts, and independent identity/security review |
| 11 — expansion hardening  | Existing P0 security, accessibility, observability, load, restore, deployment, and runbook foundations apply                                                                                                                                                                                                                                                                                                                          | Independent reviews, institutional pilots, multi-host failover design, regional posture, counsel, and final operator evidence                                                                                                           |

## Original P0 delivery record

| Phase                               | Delivered in this repository                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Remaining implementation or evidence before the exit gate can be claimed                                                                                                                                                    |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 — risk and definition             | Clean-room rules, original product system, protocol invariants, deterministic scoring tests, and a configurable Socket.IO load harness                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Eight interviews, six recruited design partners, and documented findings                                                                                                                                                    |
| 1 — foundation                      | TypeScript workspace, Compose, CI, magic-link authentication, PostgreSQL migrations plus a one-shot owner-only image command, forced RLS, non-owner runtime role, structured logs, dependency-aware liveness/readiness, a non-secret deployment configuration preflight, fail-fast production transport/email/metrics safeguards, Prometheus metrics including browser event-receipt latency/timeouts, optional OTLP tracing, request correlation, audited database-backed runtime kill switches bounded by startup ceilings, and a provisioned local Prometheus/Grafana profile with 14 versioned, semantically tested alert rules | Production identity/provider configuration, deployed staging, production collectors, alert ownership, paging, and rehearsal evidence                                                                                        |
| 2 — authoring                       | Searchable library, create/edit/rename, autosave, validation, reorder, duplicate, archive/restore, immutable versions, two question types, participant-style whole-quiz preview, and media thumbnail preview; signed quarantine uploads, required alt text, size and magic-byte checks, ClamAV scanning, clean promotion, private delivery, cleanup, and authoring UI                                                                                                                                                                                                                                                               | Timed new-user usability observation and production object-store/scanner monitoring evidence                                                                                                                                |
| 3 — lobby                           | Explicit per-session setup for audience, scoring, result visibility, late joining, and nickname policy; owner-fenced Redis code reservation with a PostgreSQL active-code backstop, copyable prefilled direct links, host/presenter QR, LAN/public join-address selection, same-origin multi-device routing, guest credentials, friendly aliases, capacity, roster, lock/unlock, kick, presenter view, and segment defaults                                                                                                                                                                                                         | Thirty-device physical QR/LAN and hosted-domain test and moderated design-partner observation                                                                                                                               |
| 4 — engine                          | Pure guarded transitions, server receipt time, atomic join/answer micro-batches, durability and idempotency, scoring, reveal, standings, optimized role filtering, snapshots, reconnect, batched bounded Redis sequence replay, the Socket.IO Redis Streams adapter, owner-fenced distributed mutation leases, PostgreSQL compare-and-swap fencing, and passing two-writer tests                                                                                                                                                                                                                                                    | Target-VM 250-client restart/process-loss evidence; multi-host routing and failover remain future gates                                                                                                                     |
| 5 — reports and commercial controls | Summary/question/participant reports, plan-stamped 30/365-day retention, independently expiring live access, Pro-gated UTF-8 CSV, centralized participant/published-quiz/theme entitlements surfaced in the UI, one contrast-validated workspace brand theme copied immutably into new sessions, Stripe Checkout/portal/signature verification, atomic idempotent and order-safe webhook reconciliation, full account export, blob/cache/account/session deletion, support lookup, consent records, and audited actions                                                                                                             | Live Stripe replay, approved policies, and support rehearsal                                                                                                                                                                |
| 6 — hardening and community release | Apache-2.0 distribution, generated notices, SBOM/signing/container-scan workflows, CodeQL and pull-request dependency review, non-root images, enforced nonce-based script CSP and HSTS, core/ClamAV/two-writer Compose profiles, unit/property/API/PostgreSQL/browser/Compose-browser automation, expanded axe coverage for authenticated and live states, two-container process-loss and OTLP smokes, dependency audit, isolated local database/object restore, local 250-player restart and 1,000-player aggregate gates, and operations runbooks                                                                                | Independent security/accessibility review, clean replacement-VM restore, soak, target-host capacity evidence, and signed `v0.9.0` release                                                                                   |
| 7 — Single-VM beta                  | Remote single-VM Compose profile, SSH deployment controls, SLO/RPO/RTO checklist, incident, backup, upgrade, support, observability, staging-readiness, governance, and production-readiness runbooks; tested Alertmanager route and collector templates; a manual remote probe/load/Stripe-replay workflow; a machine-validated release ledger; and redaction-safe evidence templates                                                                                                                                                                                                                                              | Provisioned TLS staging, strict host-key evidence, off-host restore drill, legal approval, six partner onboardings, payment, support rota, owned paging, alert rehearsal, physical-device checks, and ten observed sessions |
| 8 — Single-VM GA                    | Release/rollback automation, operational metric instrumentation, and Free/Pro product surfaces                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Stable 30-day beta measurements without an HA/SLA claim, support and reliability targets, pricing validation, and signed `v1.0.0` release                                                                                   |
| 9 — Regional expansion              | Regional-isolation design remains documented as a future boundary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Separate multi-host regional stack, code directory, notices/contracts, counsel approval, residency tests, failover evidence, and named pilots                                                                               |

## Historical verified baseline — 2026-09-19

On 2026-09-19, the merged P0 beta baseline passed the clean-host CI, PostgreSQL/multi-writer,
Security, CodeQL, SBOM, feature-off browser, UX-beta Chromium/Firefox/WebKit, and production-path
smoke workflows recorded by the then-current release ledger. The first merged-head browser attempt encountered
an intermittent Next development-output 404; the complete rerun passed, and the follow-up isolates
each sequential Playwright suite’s Next output directory to remove that shared-cache failure mode.
Repository and local-network correctness are not substitutes for the external phase evidence above.

The corresponding package baseline passed 21 contract tests, 18 game-engine tests, 11 Recovery
Rehearsal tests, 128 web tests, 131 server tests, 14 database memory/migration tests, four insight
tests, three experience tests, and three smoke-support tests. The environment-gated multi-writer and
PostgreSQL suites passed independently in clean-host CI through migrations 014–016, including
forced RLS, tenant isolation, exact keyset cursors, last-hosted aggregation, durable history counts,
and session-scoped credential revocation. Local macOS Firefox remains unable to start because its
installed Playwright profile is invalid; the passing Linux clean-host Firefox job is authoritative.

On 2026-09-19, the standalone-practice slice passed the complete `pnpm check` gate: formatting,
Docker workspace-context verification, lint, strict type checks, 349 package tests, three smoke
support tests, and all eight production builds. The default run intentionally skipped the one
multi-writer server test and seven PostgreSQL tests. The full database package separately passed
all 22 tests against a fresh PostgreSQL 17 database through migration 017, including the new
purpose/source constraints, tenant isolation, atomic personal-link cap, progress aggregate, and
standalone retention cascade. A guarded in-memory test seed now provisions only the deterministic
beta workspace as Pro, is rejected outside test mode or with `DATABASE_URL`, and leaves later
workspaces Free. The resulting twelve-test desktop Chromium beta suite passed the immutable-source
assignment, generic and labelled receipt, sharing telemetry, participant completion, aggregate
progress, revocation, closure, and existing recovery journeys. Focused practice accessibility
checks also passed at 390×844 in Chromium and WebKit, including the participant question state.
That journey exposed and led to correction of a React Strict Mode duplicate-start race; a pending
access-scoped attempt token now makes replayed starts converge on one durable attempt.

- `pnpm check`: formatting, a transitive workspace-dependency Docker-context guard, lint, strict
  type checks, package tests, and production builds for all eight workspace packages. The current
  package run has 349 passing tests; seven PostgreSQL tests and one multi-writer test are
  intentionally environment-gated in the default command.
- PostgreSQL integration: one production-like test covering forced RLS, unscoped and
  cross-workspace denial, media isolation/deletion, enriched account export, atomic billing event
  ordering, consent, immutable versions, audited operational-feature persistence, PostgreSQL
  session-version fencing with transactional rollback, and migrations.
- The release server image's owner-only `node dist/migrate.js` command completed against the local
  PostgreSQL profile independently of the long-lived non-owner application process.
- Shared-store multi-writer integration: two independent repositories, caches, and session
  services enforced shared code reservation and completed concurrent joins and answers with exact
  scores; owner-fenced lease expiry, duplicate host/answer retries, a stale command race,
  first-writer shutdown, contiguous replay, and report reconciliation all passed against
  PostgreSQL and Valkey.
- Two-container Compose smoke: twelve clients split across independent API/realtime processes,
  received and acknowledged cross-process events with Prometheus receipt samples, preserved
  idempotency, produced one applied and one fenced stale command, then completed and reconciled the
  game through the secondary after the primary stopped.
- Playwright covers feature-off and allowlisted beta journeys in desktop Chromium and Firefox plus
  mobile Chromium and WebKit. The merged clean-host matrix passed; manual assistive-technology and
  physical-device coverage remain separate release gates.
- `pnpm smoke:compose`: authentication and consent through account deletion across Caddy,
  PostgreSQL, Valkey, MinIO, Mailpit, ClamAV, server, and web. The run verifies audited runtime
  pause/resume, upload CORS, quarantine, clean scanning and promotion, invalid-signature rejection,
  session-scoped media, durable answer idempotency, report reconciliation, complete export, blob
  deletion, and cache invalidation.
- Compose Chromium: one real-browser LAN journey through workspace theming, direct upload, scan,
  preview/publish, session setup, QR/direct-link verification, guest join, private image delivery,
  durable answer/reveal, browser receipt acknowledgements, and object deletion.
- The remote-readiness probe passed against the local production Compose route, validating active
  PostgreSQL and Valkey readiness, expected public feature flags, disabled public metrics, and the
  nonce-based browser security policy. This validates the probe, not a remote single-VM deployment.
- Compose 100-client scripted restart game: 100 accepted durable answers, zero duplicate score
  effects, no open-question answer-key leak, complete reconnect replay, idempotent host/answer
  retries after API/realtime restart, and exact report reconciliation. The latest local run measured
  join p95 79 ms, answer acknowledgement p95/p99 26/26 ms, question broadcast p95 18 ms, service
  restart recovery 887 ms, reconnect snapshot 8 ms, and report availability 15 ms. These figures
  pass the configured P0 thresholds on this machine only; they are not a hosted-environment SLO
  claim.
- Compose 250-client scripted restart game: all 250 answers were durable and reconciled after
  restart, with complete replay and no duplicate score or answer-key leak. The passing local run
  measured join p95 155 ms, answer acknowledgement p95/p99 61/61 ms, question broadcast p95
  64 ms, restart recovery 835 ms, reconnect 16 ms, and report availability 20 ms.
- Compose Presentation profiles: the final local 50-client run reconciled 100/100 answers with
  acknowledgement p95/p99 107/107 ms and client-receipt p95 33 ms. The 250-client run cleared and
  restarted Valkey, restarted the server, recovered all 250 participants, reconciled 500/500
  answers with no duplicate score effect or pre-reveal correctness/standing leak, and measured join
  p95 156 ms, acknowledgement p95/p99 243/250 ms, client-receipt p95 66 ms, restart recovery
  1.04 s, coordination recovery 1.12 s, and report availability 642 ms. These are disposable local
  correctness/performance checks, not target-region capacity evidence.
- Compose 1,000-client aggregate game: ten 100-client lobbies were admitted with a 750 ms
  inter-session stagger, all sockets waited at one start barrier, and all ten games then ran
  concurrently. All 1,000 answers and ten reports reconciled with complete replay and no duplicate
  effect or answer-key leak. Worst-session measurements were join p95 72 ms, answer p95/p99
  236/240 ms, broadcast p95 219 ms, reconnect 127 ms, and report availability 255 ms. The generator
  ran inside the Compose network to exclude the host VM's port forwarding from server measurements.
- `pnpm smoke:tracing`: the production server build exported OTLP protobuf to a temporary
  collector and shut down cleanly.
- `pnpm smoke:observability`: Prometheus scraped the private server endpoint, loaded all 14 alert
  rules, and successfully parsed every query from the provisioned Polling Pops Operations dashboard;
  Grafana provisioned its read-only datasource and dashboard without manual setup.
- `promtool test rules`: synthetic failure series caused every alert to fire with its intended
  severity, summary, runbook annotation, and hold period.
- `pnpm smoke:restore`: a nonempty logical backup restored into an isolated PostgreSQL database
  with matching full-row fingerprints across all 19 durable tables; a synthetic private-storage
  object also survived delete/restore with an exact byte match. This is a local mechanics check,
  not an encrypted off-host backup or clean replacement-VM disaster-recovery exercise.
- `pnpm audit --audit-level low`: no known vulnerabilities in the current lockfile.
- Fresh production images: healthy as non-root users; `/metrics` is available inside the server
  container but not through the public Caddy route. Apache-2.0 and generated third-party notices
  are included in each image.

## Known technical differences and incomplete items

- Creator authentication uses email verification followed by a separately requested six-digit
  sign-in PIN, with PostgreSQL persistence, expiry, attempt limits, resend replacement, and shared
  rate limits. Verification alone never creates a session. It retains server-owned sessions
  rather than the Auth.js adapter named in the initial plan. ADR 001 accepts the current
  behavior for P0 and defines federated identity, account linking, institutional SSO, or a separate
  identity service as migration triggers; a library-only rewrite is not an open P0 gate.
- The editor now saves and opens a participant-style whole-quiz preview before publication.
  Hosting opens an explicit setup form seeded from the creator segment; the facilitator can change
  audience, scoring, result visibility, late-join, and nickname policy before any room code exists.
- Hosted Free/Pro participant, publishing, CSV, retention, and brand-theme rules now come from one
  server policy and are reflected by the dashboard, editor, report, and account UI. Pro and
  community workspaces can save one name/two-colour theme; both colours require 4.5:1 white-text
  contrast, and each new session freezes the then-active theme. Stored report deadlines
  intentionally do not shrink after a later plan downgrade.
- Reconnect synchronization returns a role-filtered authoritative snapshot and a bounded,
  contiguous Redis sequence journal. Journal entries currently carry event identity/version data;
  clients use the snapshot as the state recovery mechanism rather than rebuilding historical UI
  state event by event.
- Session mutation queues and hot metadata remain process-local, while every mutation refreshes
  shared state under an owner-fenced Redis lease and every durable write uses PostgreSQL
  compare-and-swap. Two direct-WebSocket writers and process loss now pass locally. The active
  single-VM profile deliberately runs one server container; multi-writer promotion is a future
  multi-host change requiring real load-balancer, shared-service, rolling-kill, and failover evidence.
- Prometheus metrics, browser event-receipt round-trip/timeout telemetry, OTLP export, persisted
  runtime kill switches, correlation headers, a local provisioned dashboard, 14 versioned alert
  rules, severity-route tests, and a validated collector template are wired. Production
  metrics/log/trace backends, secret receiver configuration, a named paging rota, and human alert
  rehearsals are not included as deployment evidence.
- The single-VM files are deployment profiles and runbooks, not proof of a live staging or
  production VM. Fly files are legacy/reference only. The Stripe path likewise requires a
  provider-originated test-mode exercise.
- No local run establishes target-host soak, clean replacement-VM disaster recovery, or
  real-network latency gates. The supplied local capacity and restore results are instrumentation
  evidence, not public-production evidence.
- QR and direct-link joining now support a configured public URL or a facilitator-selected LAN
  origin, and all participant devices may share one room code while receiving independent resume
  credentials. Browser-generated question, command, and answer identifiers use a LAN-HTTP-safe Web
  Crypto path rather than secure-context-only APIs. Physical phone/tablet coverage across
  representative Wi-Fi, managed networks, firewalls, camera scanners, and the final public HTTPS
  domain remains a Phase 3 evidence gate.

## Remaining implementation sequence

1. Complete beta usability and demand evidence: 12 interviews, three higher-education plus three
   workplace partners, at least ten observed sessions, the defined unassisted task-time targets,
   repeat-use measurement, and willingness-to-pay evidence. Then select Access if timing or
   connectivity excludes participants in at least three partner workflows, affects at least 10% of
   observed attempts, or produces a serious accessibility finding. Otherwise select Companion if
   at least four repeat facilitators use an external deck and at least two observed sessions suffer
   a material context-switch interruption. If neither gate passes, use Phase 1 for the largest
   measured activation or correctness failure. Revise the ICP or packaging if the broader gates fail.
2. Add a second human reviewer, activate the prepared `main` ruleset, and pass a normal reviewed
   canary PR without using the pull-request-only break-glass bypass.
3. Provision single-VM staging with pinned SSH host keys and public TLS; configure private
   telemetry/paging and encrypted off-host database/object backups; complete a clean replacement-VM
   restore, target-host soak/capacity, physical-device QR, Stripe, independent
   security/accessibility, privacy, and legal reviews.
4. Evaluate source-grounded authoring against an approved real provider and representative private
   corpus. Record citation accuracy, answer quality, human correction rate, latency, cost, data
   handling, and failure behavior before enabling it in hosted production.
5. Complete the remaining contract-gated institution work. The repository now includes generic
   creator OIDC, instructor LTI launch/Deep Linking, operator policy/registration controls,
   region visibility, and audit export. Still required are managed hosted SAML/SCIM, an approved
   identified-learner model, NRPS/AGS with idempotent grade delivery, LMS certification/interop,
   and institutional pilot verification. K–12 remains disabled pending implementation and counsel.
6. Revisit multi-host regional expansion and any code-to-region directory only after the
   single-VM launch, residency, capacity, reliability, contract, and counsel gates pass.

## Release boundary

Community/self-hosted operation has no application license fee and no billing gate. Infrastructure,
email, domain, monitoring, backup, and support costs remain with the operator. The active hosted
profile is one remote VM and therefore has no high availability or SLA. Public production is not
ready merely because the containers run: TLS, strict SSH host-key pinning, encrypted off-host
backups, a clean replacement-VM restore drill, target-host capacity, and every unchecked human,
legal, security, accessibility, and operational gate above must be evidenced first.

## WebKit Library memory repair — November 1, 2026

The [PR171 WebKit beta job](https://github.com/riojung/pollingpops/actions/runs/41278299784/job/124764865882)
stopped during Recovery Pack authoring after one tracked process grew from approximately 500 MiB
to 14.4 GiB RSS in 40 seconds. Host available memory fell to 423 MiB before runner shutdown.
The captured cgroup OOM counters remained zero; the last resource sample precedes shutdown by
about eight seconds, so this evidence does not claim a hosted kernel OOM.

An independent, synthetic 23-card Library reproduction isolated the repeated artwork-badge
`backdrop-filter` as the trigger. Original grid, percentage-height removal alone, and list controls
hit the deliberate 1 GiB per-process guard and could not complete the navigation click. Removing
only badge blur, removing both factors, and a 10-card blurred control completed at approximately
501–525 MiB peak individual RSS. All six accepted controls used fresh headless mobile WebKit
contexts in a disposable 2 GiB container, which was removed without a captured container OOM.
The first diagnostic harness attempt had a coordinator error and is excluded. These controls
are separate from the correlated [upstream WebKit report](https://bugs.webkit.org/show_bug.cgi?id=327701);
no upstream reproduction HTML or assets were copied.

The production change removes only the badge blur while retaining its existing translucent fill,
layout, and behavior. A new 23-card browser regression checks light/dark rendering, direct Recovery
Packs navigation, filters, and grid/list layouts. The focused production WebKit run passed both
that regression and the unchanged Recovery Pack authoring journey: **2/2**. CI browser matrices,
feature flags, retry policies, workers, assertions, rate budgets, and deadlines remain unchanged.

The participant-interaction journey also exposed a white-on-white Audience drawer title; a scoped
rule now uses the existing experience text token. Before readiness preconditions, its full Axe
audit reported the two page-best-practice findings `landmark-one-main` and `page-has-heading-one`
while the modal was open. The test now returns the host to the foreground and verifies document
visibility/focus, modal Close focus, full viewport containment, and the title's themed text color
before the same unrestricted audit. The entire five-page journey then passed **1/1 in 1.3 minutes**,
with peak container memory 4,097.1 MiB, peak individual RSS 1,305.9 MiB, minimum VM available memory
1,131.2 MiB, and no owner guard triggered. The focus-related explanation remains an inference;
the earlier failed audit did not directly sample document focus/visibility. Background inert
behavior, heading levels, landmarks, audit scope, and enabled rules were retained.

The complete local WebKit run finished **62/63 in 13.5 minutes**. Its sole failure was the Audience
drawer Close control focus assertion; the captured inactive result does not distinguish element
autofocus from document focus. Peak container memory was 2,656.5 MiB, peak individual RSS
1,331.0 MiB, minimum VM available memory 2,766.4 MiB, and no guard triggered. This is the complete run before the final initial-focus helper; it remains a recorded failure,
not final-source full-suite acceptance. A prior 63-case attempt in a 3 GiB browser container was
interrupted by the owned 2.5 GiB guard after 14 passes, with 49 cascading failures. A second attempt
in a 4 GiB container reached 18 passes and 45 cascading failures after its 3.5 GiB guard. Neither
captured a kernel OOM or constitutes full-suite acceptance. The completed run used a fresh 5 GiB browser container, a 4.5 GiB total-memory guard, 2 GiB
individual-RSS guard, 768 MiB minimum VM-available floor, one worker, zero retries, and the
existing CI `on-first-retry` video policy.
The initial-focus effect now waits for a connected, visible, non-inert drawer in a foreground
document, verifies accepted focus, and cancels all work once focus enters any drawer control or
the drawer closes. This also removes the unconditional 200 ms focus call that could interrupt
user navigation. Six behavioral unit tests passed. With the final helper, the production-bundle
Library and five-page participant journeys passed **8/8 across all four browser projects**;
three additional mobile WebKit repeats passed **3/3**, with exact focus and unrestricted full
Axe assertions retained. Each project recorded a focused document and active Close control.
The complete 63-case suite after this helper change has not been rerun. Subsequent hosted
confirmation, physical-device checks, and production capacity remain separate gates. The [sanitized evidence record](webkit-library-evidence-2026-11-01.json) contains exact source
hashes, the hosted numeric timeline, all six control outcomes, exclusions, and current validation
status; it contains no raw logs, credentials, process identifiers, or local user paths.

## Canvas query comparison and CI regression guards — November 1, 2026

A transaction-context batching prototype is **rejected and unapplied**. It reduced three independent
transaction-local scope-setting queries to one parameterized statement. Profiling verified two
fewer direct statements per authorize, four per scene read, and six per command (49/50 became
43/44 for owner/other-editor commands). All role, license, expiry, source, workspace and forced-RLS
checks, transaction cleanup, lock ordering, cadences, deadlines and limits were retained.

Seven complete current-workload trials used 500 mixed objects, 20 licensed editor browser contexts,
two API nodes, 200 measured writes per run, 100 guest objects and nominal 100 ms browser latency.
The first baseline pilot remains disclosed; after a lint-only unit-mock cleanup, all six confirming
trials used the same freshly built production browser bundle. Heavy tests, builds and trials ran
serially, with the existing VM allocation and user containers unchanged. These are local,
headless fixture observations, separate from staging and physical-device qualification.

| Trial, in execution order | Profiling | HTTP acknowledgement p95 ms | Repository resolution to peer paint opportunity p95 ms | Smoke gates           |
| ------------------------- | --------- | --------------------------: | -----------------------------------------------------: | --------------------- |
| Baseline pilot            | On        |                      1803.1 |                                                1303.44 | Pass                  |
| Baseline confirming       | On        |                      2039.0 |                                                1538.00 | Fail: acknowledgement |
| Batching candidate        | On        |                      1911.5 |                                                1354.63 | Pass                  |
| Baseline forward pair     | Off       |                      1780.5 |                                                1276.61 | Pass                  |
| Candidate forward pair    | Off       |                      1871.7 |                                                1199.99 | Pass                  |
| Candidate reverse pair    | Off       |                      1629.8 |                                                1174.74 | Pass                  |
| Baseline reverse pair     | Off       |                      1561.6 |                                                1317.71 | Pass                  |

The profiling-disabled pairs show acknowledgement p95 increases of **5.12% and 4.37%**, despite peer
p95 improvements of 6.00% and 10.85%. No general latency improvement is established, so the
prototype stays in [an unapplied patch](experiments/canvas-context-batch.patch). The 2,039 ms baseline
failed both acknowledgement gates, which use the same samples while a stalled reader is present;
it was retained without changing the 2,000 ms threshold. Every run completed its correctness
assertions for peer observations, object versions, exact retry, stale edits, outsider access,
revocation and guest privacy. All raw timing outcomes are represented in the
[sanitized comparison](canvas-context-batch-comparison-2026-11-01.json), including source/build
hashes, complete distributions, direct statement counts, censored profiling work and failed gates.

The retained PostgreSQL regression uses one nonprivileged physical connection with forced RLS,
switches A–B–A across two organizations, and verifies isolation and scope release after commit and
rollback. Fixed object IDs also reproduced an existing array-order assumption on the unbatched
code: redo appends restored objects while SQL reads order by ID. The test now sorts copies of only
the object arrays before exact whole-board equality, preserving every field, count, duplicate,
permission and actor-owned uppercase history head. Product ordering behavior is unchanged.
The final unbatched PostgreSQL-enabled conformance passed **169 tests with seven expected skips**.
The final Node 22.23.4 `pnpm check` passed after restoring that production source: formatting,
Docker context, lint, types, 950 server tests, 1,560 web tests, 419 database/memory tests,
304 support tests and production/admin builds. Existing gated skips were retained. The
changed tracked/untracked tree also passed Gitleaks 8.24.3 with the existing rules and no findings.

The original production database source is restored; the archived query patch is not applied.
The 500 ms peer target remains unmet. Target staging/TLS, reference devices, realistic media and
scanner/S3 traffic, and long saturation/all-to-all observations remain pending before capacity can
be qualified. No object/document limits, actor counts, timing gates or recovery guarantees changed.
