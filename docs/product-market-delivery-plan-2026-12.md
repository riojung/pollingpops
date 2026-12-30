# Polling Pops implementation plan and product backlog

December 1, 2026. Follows the [product and market audit](product-market-audit-2026-12.md)
at `827f5be4`. This plan turns the audit into reviewable increments. The release ledger and
the existing R2, WX and IDEA records keep authority for their respective gates and status.

## What to build toward

Make one workflow easy to demonstrate and repeat. A facilitator starts from a published checkpoint
or an existing presentation, sees where answers and confidence diverge, takes an action they can
explain, and runs a distinct approved recheck. The report makes clear who was eligible for the
comparison, what remains unresolved, and what the facilitator might do next.

**Compatible capabilities** are good existing-deck delivery, reliable guest participation, clear
reports and export, safe survey and team facilitation, and visible availability on the right plan.
The fastest path to better parity starts with the Rounds, Presentations, Surveys, Boards, templates,
and summaries already in source.

**Differentiation to test** is the chain from a decision in the room to evidence and an action the
facilitator can reuse. Favor the pre-reviewed distinct recheck, transparent paired counts and the
hand-off to the next session. A public recovery moment is a second, narrower hypothesis for teams
that want a celebration of collective progress. Competitors already offer several individual
parts, so validate these combined workflows. [Competitive comparison](product-market-audit-2026-12.md#competitor-research)

## Delivery sequence

| Phase                             | Work                                                                                                                                                                                                                                                         | Exit decision                                                                                                                                                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0. Verify and measure             | Finish **R2-00** preflight verification, run the facilitator study, and track release work in the readiness ledger. Start **PM-01** to correct capability claims and **PM-02** to qualify one existing first-use path.                                       | Research owner and independent reviewer record the cohort, evidence and gate decisions. Separate findings about missing functionality from discovery, access or reliability problems. Open ledger items retain their recorded state. |
| 1. Remove one measured blocker    | If the existing Phase 0 decision selects **Access**, sequence **R2-01**. If it selects **Companion**, sequence **R2-02**. If evidence is inconclusive, refine the observed journey and continue the campaign.                                                | Rerun the frozen task on the same device/workflow conditions and record both improvement and regressions. Keep the alternate branch unscheduled until the selection rule allows reconsideration.                                     |
| 2. Test one differentiated action | Prefer the **R2-04** concierge pilot and evaluate **PM-03** as its first software candidate if the study supports carrying open concepts to the next live session. Consider **PM-04** instead if observed demand centers on a safe audience recovery moment. | A facilitator completes the workflow unassisted, understands eligible/withheld evidence, and uses it again. Readable, versioned evidence outlives the display. Build the smaller selected increment before extending the model.      |
| 3. Expand one validated adjacency | Choose comparison, Survey branches, Teams/workshop handoff or one managed deck candidate from the conditional queue. Test packaging with **PM-05** using concrete use and operational costs.                                                                 | Product/privacy approval and exact-workflow evidence justify the next slice. Hosted offers and institutional rollout follow their independent gates.                                                                                 |

Run Phase 0 tasks in parallel when they use separate artifacts. **PM-01** is the first implementation
PR. The existing matching task and measurement rules for **R2-00** stay frozen for observed sessions.
Use Phase 1 to fund one blocker and Phase 2 to test one differentiated bet. Each approved software
increment has one rollout decision, owner role, tested fallback and reviewable PR.
[Phase 0 protocol](runbooks/phase0-evidence-campaign.md) · [Phase selection rules](competitor-backlog-2026-10-27.md#decisions-and-evidence-rules)

## Prioritized backlog

P0 is a research or release dependency. P1 is the highest product work, subject to its stated gate.
P2 is a conditional follow-on. S/M/L indicate relative breadth. **Ready** means a defined next
increment. **Evidence** means collect or qualify before implementation. **Gated** means that an
existing review or product decision must precede writes or release. Existing IDs remain the source
for work already in another backlog. PM IDs are new, narrowly scoped items from this audit.

| ID                                                                                             | Priority and size                 | State                              | Customer outcome and next increment                                                                                                                                                | Responsible role                                |
| ---------------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| [R2-00](competitor-backlog-2026-10-27.md#r2-00-establish-demand-and-select-the-next-increment) | P0 · S per study run              | Preflight verification pending.    | Verify the remaining Wooclap checks, review the matched kits, and run the facilitator comparison. Apply the existing Phase 0 rules after independent review.                       | Research owner + independent reviewer           |
| [Release ledger](release-readiness.json)                                                       | P0 · by gate                      | Gated                              | Qualify an exact candidate for a real pilot, including staged configuration, production-path smoke, accessibility, capacity and support. Use the ledger's task and owner per gate. | Operations + engineering + specialist reviewers |
| [PM-01](#pm-01-accurate-product-and-help-claims)                                               | P1 · S                            | Merged in PR #363                  | Read accurate format, reveal, export and capability availability guidance before choosing how to run a session.                                                                    | Product content + design engineering            |
| [PM-02](#pm-02-first-recovery-loop-path)                                                       | P1 · S then M                     | Merged. Validation pending.        | Complete one understandable journey from starter or rehearsal to a live recheck and report.                                                                                        | Product design + live delivery                  |
| [R2-01](competitor-backlog-2026-10-27.md#r2-01-participation-recovery-guidance)                | P1 · M                            | Gated by Access decision           | Understand whether a response was saved after a disconnection. Improve a single measured entry, timing or reconnect blocker with the established receipts.                         | Realtime + accessibility                        |
| [R2-02](competitor-backlog-2026-10-27.md#r2-02-finish-the-existing-deck-recovery-workflow)     | P1 · M                            | Gated by Companion decision        | Keep an existing deck on screen while running one complete eligible intervention and recheck. Improve the browser workflow before testing a native add-in.                         | Presentation + product design                   |
| [R2-04](competitor-backlog-2026-10-27.md#r2-04-bounded-multi-stage-recovery-trail)             | P1 experiment · S pilot, L engine | Local check passed. Pilot pending. | Qualify the approved probe, outcome measurement, and deletion workflow for the participant pilot. [Pilot preflight](runbooks/r2-04-delayed-probe-pilot.md)                         | Learning evidence + product research            |
| [PM-03](#pm-03-next-session-warm-up-draft)                                                     | P2 · M                            | Evidence                           | Carry an unresolved concept and the rationale into an editable warm-up Round for the next live session.                                                                            | Authoring + reporting                           |
| [PM-04](#pm-04-share-an-aggregate-recovery-moment)                                             | P2 · S design, M runtime          | Evidence, then disclosure review   | Share what improved after a recheck on the audience stage when appropriate, with no roster or answer data.                                                                         | Live experience + privacy                       |
| [PM-05](#pm-05-test-the-offer-and-onboarding-message)                                          | P2 · S                            | Evidence                           | Understand how to start, what the plan covers, and what the organization would buy before an actual charge.                                                                        | Product + commercial operations                 |
| [WX-06](workspace-experience-backlog-2026-11.md#wx-06-surveys-pages-and-conditional-paths)     | P2 · L in checkpoints             | Gated                              | Qualify the complete conditional Survey report/export with the agreed whole-report withholding rule. Resume the bounded writer only after the remaining disclosure decisions.      | Surveys + privacy                               |
| [WX-10 / R2-10](workspace-experience-backlog-2026-11.md#wx-10-report-comparison)               | P2 · M                            | Gated                              | Compare two finished runs of the same published Round only where version, measure and disclosure rules support interpretation.                                                     | Reporting + learning evidence                   |
| [R2-08](competitor-backlog-2026-10-27.md#r2-08-board-priorities-into-documented-decisions)     | P2 · M                            | Evidence                           | Turn an eligible closed Board vote into a documented decision and a named facilitator-owned next action. Start with one vote and a private draft.                                  | Boards + reporting                              |
| [WX-12](workspace-experience-backlog-2026-11.md#wx-12-integrations-one-provider-at-a-time)     | P3 · S feasibility, M/L delivery  | Gated                              | Qualify one read-only checkpoint inside managed PowerPoint desktop if partner and Companion criteria pass.                                                                         | Integrations + security + partner admin         |

### Facilitator workflow follow-up

PM-06–PM-13 cover Library recency, within-deck discovery, private debriefs and related
workflow improvements. The [facilitator workflow backlog](facilitator-workflow-backlog-2026-12.md)
records priorities, first slices, acceptance and how each item builds on existing work.

### AI product track

Prioritize the **document or brief to editable draft** workflow. The AI-01 local baseline and
AI-02 workspace controls, compatible provider registry, synthetic qualification, operator
approval, versioned credential rotation, and standby routing are implemented. Compare candidate
providers, complete independent evaluation, and qualify the exact creator-source route before
widening use. AI-03 now includes execution-attempt budgets, bounded transport, and an independent
outbound pause. Provider usage reconciliation and shared authoring contracts are the next
foundation work. The cited Round and linked recheck path comes before
broader creation in Presentations, Surveys, and Idea Boards. Use separate approval for AI on
retained report data or participant submissions. [Strategy and provider setup](ai-product-strategy-2026-12.md) ·
[AI-01–AI-17 implementation backlog](ai-product-backlog-2026-12.md)

### PM-01 Accurate product and Help claims

Merged December 1, 2026, in [PR #363](https://github.com/riojung/pollingpops/pull/363). The public
product pages and signed-in Help now distinguish the current Round and Presentation workflows.
Pricing copy explains base entitlements, effective availability, and published offers. The README
describes the Recovery Loop directly.

**Job.** A facilitator can tell whether a workflow is generally available, conditional on their
workspace, or in evaluation. The hosted product pages, signed-in Help and README describe the same
current behavior at the right level for each audience.

**First PR.** Correct four audited gaps using the existing content and locale mechanism. Cover
Round automatic versus on-demand standings, default live versus moderated Round clouds,
Presentation multi-select/ranking, and optional offline interactive HTML. Replace the README's
unverified claim about where competitors stop with a direct explanation of the Recovery Loop.
Keep existing role, feature and entitlement checks as authoritative sources for availability.
[Audited copy gaps](product-market-audit-2026-12.md#gaps-to-address)

**Acceptance.** Targeted copy checks cover each mode. Signed-in Help keeps restricted paths and
localized text tied to effective availability. The public price page separates displayed defaults,
enabled features and provisional offers. Verify narrow-screen/keyboard destinations and route links.
Track additional claims as individual content fixes instead of introducing a new capability registry.

### PM-02 First Recovery Loop path

**Job.** A new facilitator can find a complete example, run it safely, and explain the result.
The Round editor handoff merged in [PR #364](https://github.com/riojung/pollingpops/pull/364).

**Technical walkthrough, December 1, 2026.** From Home, open Templates, preview **Exit ticket**,
and use it to create an independent Round draft. The copy opens in the editor. Before this change,
reaching Recovery Rehearsal required going back to the Round dashboard or using a direct URL.
Both editors now offer **Recovery rehearsal** once the Round is saved and the workspace can
rehearse it, using the existing rehearsal route and its access check.
With rehearsal disabled, Preview and the existing publication and live setup flow remain available
under their own checks.

The **Confident misconception** scenario demonstrates the explanation, distinct linked recheck,
and synthetic debrief. It shows three of four initially incorrect synthetic learners recovered,
with one remaining incorrect and a suggested next action. The editorial record documents the Exit
ticket's completed automated review and pending human acceptance. [Editorial record](evidence/workshops-editorial-review-2026-11.md)

Browser checks reached the debrief by keyboard in Chromium and by touch in mobile Chromium and
WebKit. The classic editor's Preview fallback and the separate Kit A live recheck through the
saved report passed. The Chromium classic Round smoke also passed through authoring, hosting,
participant response, reveal, and the saved report, including cohost and export restrictions.
In a private classic Round, turning confidence off keeps an existing choice draft editable and
submittable. The browser test verifies the answer is saved with no confidence value only after
the participant presses Submit. It passed in desktop Chromium and Firefox and in mobile Chromium
and WebKit. [Core live smoke](../tests/e2e/live-round.spec.ts) · [Legacy confidence test](../tests/e2e/round-confidence.spec.ts)

**Pending facilitator validation.** Observe new facilitators using Home, Templates, rehearsal and
a separately hosted practice room with an editorially approved example. Record elapsed time,
retries, assistance, the first missed transition, and whether they can explain the denominator
and next action. Use the existing [first-use observation rubric](evidence/session-observation.md#first-use-explanation--intervention--different-linked-recheck)
to decide whether template discovery or another handoff needs the next change.

**Acceptance.** A keyboard or mobile user can reach the eligible starter/rehearsal, tell simulated
steps from an actual live room, and reach an evidence view showing next actions and a denominator.
Prove the fallback when rehearsal, advanced authoring, or gated live tools are unavailable. Preserve
independent draft copies, frozen publication, and workspace feature gates. The rehearsal creates no
live participant response or report.

### PM-03 Next-session warm-up draft

**Job.** After a qualifying Round, a facilitator can return next time with a focused warm-up and
understand why each checkpoint was chosen. Existing accountless follow-up serves learners directly.
This proposal creates an editable, facilitator-owned live asset.

**Dependencies.** An accepted R2-04 concierge result or equivalent observed need, existing Round
report source rights and one permitted destination in the current workspace. Select the first slice
only if the facilitator's time assembling the next session is a measured problem.

**First PR if selected.** From one ready report, select one eligible unresolved concept and choose
an already reviewed source checkpoint the host can reuse. Preview the prompt, aggregate reason,
and permission. Create one independent unpublished Round draft. Reuse the existing copy and
idempotency paths. Keep private data out of the reusable draft and make the source reference
visible only to authorized staff with current access. Leave delivery and publication to the facilitator.

**Acceptance.** Empty/withheld/deleted sources and read-only roles offer a clear recovery path.
Retries return one draft. Recheck current rights and eligibility at commit, including if permissions
change after preview. A copy preserves allowed instructional content with fresh IDs and excludes
live rosters, answers and private notes. An authorized facilitator can trace the source while
they have access. Measure report-to-editable-draft task time, second-session use, and accuracy of
the facilitator's evidence interpretation.

### PM-04 Share an aggregate recovery moment

**Job.** A host can recognize group progress on a shared Round projector when the class expects it.
It complements the host-only Recovery Loop card and the existing stage celebration controls.

**First checkpoint.** Test a design with educators and workplace facilitators. Verify that they
understand the matched numerator, denominator, and the difference between a linked recheck and a
revote. Independently assess small subgroups and whether other views can reveal a withheld count.
Select runtime only after observed need, approval of the display policy, and a successful comprehension test.

**First runtime PR if selected.** One manually revealed count-based card after an eligible linked
Round recheck, using the frozen aggregate and existing scoped stage credential. Default hidden.
Use explicit host action, short motion with a reduced-motion alternative, and clear hide/end behavior.
The card can state the eligible paired group and its outcome only under the approved disclosure rule.
It never receives identity, individual answers, confidence histories, or a roster.

**Acceptance.** Confirm field omission in every ineligible phase, endpoint and credential. Test
small, zero, incomplete and withdrawn evidence, transitions, reconnect and revoked access, plus
reduced motion and screen-reader order. The audience text explains within-session evidence only.
The host keeps a manual verbal fallback. A later phase would qualify other surfaces independently.

### PM-05 Test the offer and onboarding message

**Job.** Creators and buyers can see how a real training session, an occasional event, or an
organization rollout would work and what they would pay for.

**First checkpoint.** Compare three offer narratives using synthetic examples of current workflows.
Small-team trial emphasizes one complete session. Professional reuse emphasizes facilitation,
follow-up and retained evidence. Organization emphasizes creator ownership and access management.
Evaluate event credits separately for occasional hosts. Record willingness to pilot or pay at a stated
offer, the eligible denominator, barriers, and an operational cost model before proposing limits or prices.

**Acceptance.** Compare competitor offer units like participants per room versus responses per
month, creators per subscription, event duration, retention and export. Distinguish stated intent
from observed paid demand. Keep readiness separate from purchase mechanics. Route any change to
amount, capacity, retention or entitlements through the existing provider and deployment acceptance.
[Commercial baseline](product-market-audit-2026-12.md#offerings-and-packaging)

## Existing items to keep coordinated

| Work already tracked                            | Current decision                                                                                                                                                                                                     |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WX-04 and WX-11                                 | Complete editorial and native-language acceptance for the shipped template collections and named workspace scope. PM-01 handles the specific audit gaps.                                                             |
| WX-07 recurring check-ins                       | Keep the privacy design and partner acceptance ahead of scheduling, delivery and series analytics. Live Pulse stays its own in-room feature.                                                                         |
| WX-08 / R2-03 allocation and interaction parity | Advance one observed format on one surface only after the workflow needs it. Include authoring, participation, aggregation, disclosure, access and export.                                                           |
| WX-09 / R2-09 moderation and temporal Q&A       | Keep a narrow moderation pass separate from pre/post-event anonymous Q&A. Require explicit role, expiration, provenance and retention behavior for each.                                                             |
| WX-10 / R2-10 / IDEA-015                        | Use one comparison track. Start with equivalent runs and suppression tests. Defer broad organization rollups or a new BI suite.                                                                                      |
| WX-12 / R2-02                                   | Use browser Stage and Companion as the benchmark. Only run the managed PowerPoint feasibility test after provider and partner prerequisites. Google Sheets delivery remains its separate R2-11 aggregate export job. |
| WX-13 / R2-04                                   | Distinguish ordered learning activities from a delayed learning-evidence experiment. Keep the hidden sequence lab and current practice lanes scoped until identity and progress rules are accepted.                  |
| WX-14 / IDEA-003                                | An organization-curated collection and a public marketplace have different authority, rights, and governance. Validate the private curator job first.                                                                |
| Live experience roadmap                         | Track actual room qualification, expanded device audio opt-in and any named Presentation podium consent in the existing roadmap. Prefer measured ease of delivery over more celebration variants.                    |

[Workspace backlog](workspace-experience-backlog-2026-11.md#delivery-order) · [R2 backlog](competitor-backlog-2026-10-27.md#prioritized-items) · [Managed PowerPoint feasibility](integration-provider-evaluation.md) · [Live roadmap](live-experience-roadmap.md#follow-up-increments)

## How to decide whether the work helped

- **Research method.** Start with the existing frozen campaign, matched kits, first-use tasks and
  independent review. Record eligible and excluded participants, technical failures and workarounds.
  Observe repeated real work and actual alternatives. Use only redacted aggregate references in Git.
- **Primary measure.** Use the existing proportion of eligible checkpoints with a complete recorded
  recovery workflow. Track time from diagnostic lock to recheck ready, correct interpretation of
  matched/withheld counts, and whether the facilitator used the workflow again. Keep denominators
  explicit and apply the existing selection thresholds before evaluating a feature benefit.
- **Product quality.** Record response receipts and retries, task completion with keyboard/assistive
  technology and mobile, entry failures due to timing or network, and projector/device performance.
  Check roles, immutability, deletion/expiration, tenant isolation, export parity and mixed-version
  operation when an increment touches these boundaries. Use the release ledger for hosted qualification.
- **Economics.** Record the facilitation time saved, actual creator/participant units, job/storage
  costs, support burden, and observed repeat use before changing pricing or capacity. Keep pilot
  measurement independent of signup, payment and launch-readiness claims.

Keep wider suite bets conditional. This includes a public marketplace, generic game catalog, broad
meeting-provider coverage, editable office-suite fidelity, automatic AI publication, permanent
learner profiles, and gradebook or K–12 promises. Reassess any of them if a measured buyer job and
the existing identity, privacy, capacity and commercial gates support a narrow increment.
