# R2-04 delayed-probe pilot preflight

Use one published Recovery Pack to rehearse an immediate Recovery Loop and a later standalone
transfer question. The facilitator delivers the live intervention and distributes the later
practice manually. Record what the facilitator learns from each source and which later teaching
action they choose. [R2-04 scope and acceptance](../competitor-backlog-2026-10-27.md#r2-04-bounded-multi-stage-recovery-trail)

## Before enrolling a cohort

1. Confirm the R2-00 dependency and qualify the exact candidate for the intended pilot. Record
   the build, effective workspace features and entitlements, the research owner, and the independent
   reviewer. Use an owner or editor with **Recovery Packs**, practice assignment creation, and
   the follow-up entitlement. Use the [release ledger](../release-readiness.json) for approval.
2. Freeze one published Pack version and one concept. An independent reviewer checks the
   diagnostic, linked recheck, and delayed probe against the same objective. The probe must apply
   the concept to a new task that differs meaningfully from both earlier prompts. Record the
   version and review reference after checking scoring, content rights, and accessibility.
3. Freeze the observation window, eligible session and invitation populations, exclusions,
   withdrawal procedure, evidence access, retention, and small-sample policy before viewing
   outcomes. Confirm an approved way to honor the pilot's deletion requirements. Use the
   [Phase 0 handling rules](phase0-evidence-campaign.md#roles-and-preconditions) for private evidence.

Use an isolated workspace and synthetic participants while any prerequisite is pending.

## Rehearse the workflow

1. Insert the published Pack pair into a Round draft and publish the Round. Record the frozen
   Round and Pack versions privately. Run the diagnostic and reveal the answer. Start and finish
   the explanation in the host controls before opening the distinct linked recheck. Use the Pack's
   explanation as facilitator reference. If live cards are enabled for this candidate, the
   facilitator can use the eligible card in the room. In the saved report, verify the intervention
   and linked-recheck evidence. Use Decision replay when the room captured it.
2. From the same current published Pack version, choose **Assign delayed-probe practice**. Check
   that the preview contains the distinct probe. Choose a single later opening and closing window
   with the displayed timezone and record the delay from the live recheck. A time-flex assignment
   is the default for this preflight. Record any difference between the intended and actual window.
   If the Pack has changed or has no published probe, pause and review a new candidate version.
3. Use one distribution mode per assignment. For an invitation-based run, hand out only the
   generated one-attempt passes through the approved facilitator channel, using opaque labels.
   Keep the generic link private. A separate anonymous run can use the generic link for workflow
   observations. Its totals are attempts, including repeat and forwarded access. Keep bearer links,
   contact details, and any invitation records out of Git.
4. In a guest browser, verify that entry opens at the scheduled time. Confirm one probe, the
   response receipt, resume, and completion. In **Manage practice → Results**, verify aggregate
   attempts and completions. On a synthetic run, revoke an unused personal pass under
   **Private access**. While the assignment is still open, confirm that a fresh guest browser
   cannot enter with the revoked pass. Confirm the separate generic link still opens the probe.
   Then use **Overview → Close practice** and try that previously valid generic link in another
   fresh guest browser. Confirm that entry is rejected and the authorized aggregate remains
   readable. Include the control attempt in the synthetic counts.
5. Ask the facilitator to explain what the live report and delayed assignment each measured, then
   choose a later teaching action and explain the evidence used. Capture elapsed time, assistance,
   interpretation errors, and whether the action was later taken. Preserve failed and incomplete
   attempts as observations. Use the [session observation rubric](../evidence/session-observation.md#r2-00-workflow-task-records)
   for support and device details.

## Interpret and disclose results

| Measure                          | Counting rule                                                                                                                                                                                                                                                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Concierge issue rate             | Sessions that actually distributed the eligible delayed check divided by eligible pilot sessions. Count each session once. An offer or a saved assignment alone does not count as issued.                                                                                                                                      |
| Live response and recovery       | Record eligible attendees and responses at each live checkpoint. Use the report's linked-recheck numerator and denominator for paired immediate recovery. Retain nonresponse separately. A revote has its own evidence type.                                                                                                   |
| Delayed practice activity        | Record attempts and completed attempts from the assignment. A completed attempt can differ from an accepted response, including when a timed question expires. Label these counts as unpaired activity.                                                                                                                        |
| Invited-person completion        | Use verified distinct, eligible invitees who completed divided by distinct, eligible invitees who actually received an invitation. Requires a preapproved, practice-only measurement method. Aggregate attempts, generated passes, and generic link circulation cannot supply that denominator or establish unique completion. |
| Delayed transfer and nonresponse | Measure accepted answers and the reviewed transfer outcome only with approved evidence for that probe. Keep the live cohort and later practice cohort separate. Where the necessary evidence is unavailable or suppressed, leave the measure unevaluable.                                                                      |
| Later action and repeat use      | Record distinct eligible facilitators who choose a next action with its rationale, those who carry it out, and those who repeat the workflow. Keep the approved facilitator denominator and any pending observations.                                                                                                          |

The practice view exposes activity counts and keeps individual completion and delayed correctness
out of the creator results. One-attempt links limit access per pass. They do not verify who used a
pass or join that attempt to the live room. Use activity and live evidence to test interpretation.
Leave invited-person completion and transfer unevaluable until an independently approved
measurement method supplies them. Record later teaching actions as observations, without attributing
causal or durable learning effects.

Keep results within the approved private audience. Apply the same suppression to the evidence
view and any approved extract. Check whether another count, percentage, narrow subgroup, repeated
release, or combined view reveals a withheld cell. If disclosure is unresolved, withhold the
affected evidence and mark the related measure unevaluable. A private source report or a links CSV
is unsuitable as a shared pilot evidence extract.

Revoking a pass and closing practice stop access. The retained assignment follows its own retention
policy, including after source Pack deletion. The practice manager has no assignment deletion
action. The research owner must verify an approved deletion workflow within the pilot's required
timeframe before enrollment. [Practice retention and data boundaries](../privacy-data-map.md)

## Local technical checks

Use the loopback beta fixtures to rehearse the same-version handoff and the separate access
controls. The fixtures use synthetic content and attempts. Qualify the approved Pack and exact
deployment candidate before enrolling a cohort.

On December 1, 2026, a desktop Chromium run verified that the live report's intervention and the
delayed assignment referenced the same Pack ID, version ID, version number, and content hash.
The live report recorded one recovery out of one paired response and flagged the small sample.
The synthetic assignment used a short server-enforced opening window. An early request was
rejected with zero attempts. A fresh guest completed only the delayed probe after opening. The
creator saw one attempt and one completion, and the saved live report still showed the original
intervention and paired recovery. [Same-version browser rehearsal](../../tests/beta-e2e/recovery-pack-live-cards.spec.ts)

Separate fixtures cover the live linked recheck, accountless completion and resume, and the
missing-probe fallback on desktop Chromium, mobile Chromium, and mobile WebKit. They exercise
revocation and closure with fresh guest denial on desktop. The server suite covers creation
permissions, version and schedule checks, and retention fences.

```sh
pnpm --filter @openround/server exec vitest run test/recovery-pack-practice.test.ts test/recovery-pack-live-cards.test.ts
pnpm test:e2e:beta recovery-pack-practice.spec.ts recovery-pack-live-cards.spec.ts \
  --project=chromium-beta --project=chromium-beta-mobile --project=webkit-beta-mobile \
  --grep 'Pack delayed-probe practice|missing delayed probe|missing published probe|same-version delayed practice|Recovery Pack live card and linked recheck'
```

## Private observation record

Copy this record into the approved research system. Keep only independently reviewed aggregate
references in Git.

| Field                                                                                                                                              | Approved private record |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Frozen protocol, represented build, permitted workspace, and eligible populations                                                                  |                         |
| Research owner, independent reviewer, and content, measurement, and deletion decisions                                                             |                         |
| Pseudonymous workflow reference and approved Round, Pack, and probe version references                                                             |                         |
| Live diagnostic and recheck response and eligible counts, intervention, paired recovery count and denominator, and withheld or incomplete evidence |                         |
| Eligible, offered, and issued session counts, with incomplete and excluded cases                                                                   |                         |
| Planned interval, actual opening and cutoff, distribution mode, and verified received invitation count                                             |                         |
| Delayed attempts, completions, verified accepted responses and outcomes, attrition, and unevaluable measures with reasons                          |                         |
| Facilitator interpretation, elapsed time, assistance, chosen and completed action, and later reuse with supporting and contrary evidence           |                         |
| Access withdrawal and deletion outcome, suppression and extract parity, and approved evidence reference                                            |                         |
| Research owner and independent reviewer disposition                                                                                                | Pending                 |

The existing development gate requires at least 30% of eligible pilot sessions to issue the
check, at least 50% of invited participants to complete it, and evidence of facilitators changing
a later action. The later exit criteria retain the 40% completion target or a credible researched
workflow change, and at least half of pilot facilitators choosing a next action. Keep the decisions
pending when required evidence is unevaluable or pending review. [Existing gate definitions](../market-research-and-development-plan-2026-09.md#later-horizon-a--connect-immediate-recovery-to-later-evidence)
