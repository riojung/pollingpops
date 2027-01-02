# Facilitator workflow backlog

This is a follow-up to the [December product delivery plan](product-market-delivery-plan-2026-12.md).
Evernote's 2026 review describes cited answers over saved material, edits reviewed in context,
recaps that include the facilitator's own notes, and improvements to finding and resuming work.
These are examples from an adjacent product. Demand and impact in Polling Pops remain hypotheses
until observed with facilitators. [Evernote's 2026 year in review](https://evernote.com/blog/2026-year-wrap)

The Polling Pops opportunity is to make an interactive session useful after delivery. A facilitator
should be able to find an earlier explanation, see where it came from, record what changed in the
room, and prepare a reviewed next activity.

## Delivery order

| Item                                                                                                | Priority and size           | Status                                     | Responsible role               |
| --------------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------ | ------------------------------ |
| [PM-06](#pm-06-trustworthy-library-recency) Trustworthy Library recency                             | P1 · S                      | Merged in PR #488                          | Library                        |
| [PM-07](#pm-07-find-material-inside-presentations) Find material inside Presentations               | P1 · S benchmark, M build   | PR #488 merged. Study pending.             | Library and design             |
| [PM-08](#pm-08-private-session-debrief) Private session debrief                                     | P1 · S prototype, M build   | Round slice merged in PR #489              | Reporting and privacy          |
| [PM-09](#pm-09-cited-answers-from-selected-library-items) Cited answers from selected Library items | P2 · M                      | Pending facilitator keyword validation     | AI and Library                 |
| [PM-10](#pm-10-review-ai-edits-in-context) Review AI edits in context                               | P2 · M                      | After observing the existing text workflow | Presentation and AI            |
| [PM-11](#pm-11-reusable-facilitation-cues) Reusable facilitation cues                               | P2 · S/M                    | Recheck cue merged in PR #490              | Presentation and accessibility |
| [PM-12](#pm-12-resume-survey-work-after-an-interruption) Resume Survey work after an interruption   | P2 · S study, M fix         | Reproduce on a physical device             | Surveys and accessibility      |
| [PM-13](#pm-13-import-one-approved-external-source) Import one approved external source             | P3 · S feasibility, M pilot | One partner and one validated source job   | Integrations and security      |

These items use the product plan's priorities and relative sizes. Product work proceeds
alongside the existing research, privacy and release gates.

## Issue-ready items

### PM-06 Trustworthy Library recency

**Job.** Find the work you most recently edited after reorganizing folders or updating Round tags.

**First slice.** Preserve an item's existing update time when filing, moving or unfiling it, or
changing Round tags. Keep the existing sort, date filter and server-authoritative revisions.
The current Library already provides date filters, favorites, folder management and independent
shared-content sorting. [Library discovery](library-discovery.md#queries-and-pagination)

**Acceptance.** Cover Rounds, Presentations and Surveys in memory and restricted PostgreSQL.
Moving an older item into a folder, updating a Round's tags, or deleting its folder leaves it
at its previous position and date. The new folder or tags still take effect. A subsequent draft
edit advances the item normally. Verify older and newer items with distinct dates so the test
catches both date drift and order changes.

**Current progress.** Library organization changes now preserve the timestamp on both supported
repositories. This applies to future organization changes. Historical timestamps are retained.

### PM-07 Find material inside Presentations

**Job.** Find the slide that covered a topic even when the deck title does not contain the term.

**First slice.** Search published Presentation slide titles and audience-visible body text in
**My workspace**. A matching deck shows one excerpt and an authorized link to the exact slide
and published revision. Results retain the existing Library filters and pagination.
[Library discovery](library-discovery.md#search-inside-published-presentations)

**Acceptance.** A matching deck on a later page remains findable. A keyboard user can open the
read-only slide text, which follows the authored reading order. Hidden slides, presenter notes,
interaction keys and response data never contribute results, counts or excerpts. Recheck
current workspace access and the linked revision at open time. Handle deleted or replaced
sources with a clear unavailable state.

**Current progress.** The keyword slice finds text inside current published slides, including
matches beyond the first page of results. Automated coverage checks the reader and visibility
rules, including a later slide in a deck whose metadata lacks the search phrase. The reader
opens the exact published text and becomes unavailable when the deck is republished.

**Pending.** Run the paired facilitator tasks and record top-five task success, time to the
correct slide, zero-result cases and workarounds. Use the automated query timings alongside
the observations when deciding whether the current keyword workflow is sufficient or semantic
ranking would help. [Facilitator benchmark and worksheet](runbooks/pm07-facilitator-search-benchmark.md)

### PM-08 Private session debrief

**Job.** Combine a facilitator's observations with what the session evidence actually shows and
leave one concrete next action.

**First slice.** Use one finished Round with an eligible report. In a private debrief, let a
facilitator enter their own observation, attach one approved report finding and record a next
action. Label observations and measured evidence separately. Start with a synthetic walkthrough
and no provider call. Keep the generated warm-up under PM-03/AI-12 and reuse AI-11's bound evidence
and existing report permissions. [Approved-evidence summaries](ai-product-backlog-2026-12.md#ai-11-post-session-summary-from-approved-evidence) · [Next-session warm-up](product-market-delivery-plan-2026-12.md#pm-03-next-session-warm-up-draft)

**Acceptance.** Authorized staff can reopen the finding and explain its numerator and denominator.
A withheld result yields no inferred count or evidence claim. The original report stays frozen.
Private observations are excluded from links, exports and AI inputs. Report deletion or
revocation removes access to the associated debrief and citation. Observe completion time,
correct evidence interpretation, and next-action use in a later session. Test Presentation,
Survey and Board variants against their own evidence rules after the Round pilot.

**Current progress.** A finished Round with Session Summaries enabled offers **Private debrief**
to authorized owners and editors. The facilitator reviews one eligible checkpoint or recovery
finding, including its exact counts and report pointer, then saves an observation and next
action. Each facilitator can reopen and revise their own notes while the frozen report and
disclosure revision remain current. Saving pins the finding and checks the notes revision.
The synthetic checks exercise creation, reopening, stale edits, disclosure and retention.
[Facilitator guide](user-guide.md#record-a-private-round-debrief) · [Data handling](privacy-data-map.md#private-round-debriefs)

**Pending.** Observe one facilitator using an eligible retained Round, including how they
interpret the counts and whether they use the next action in a later session. Evaluate the
other formats after that pilot.

### PM-09 Cited answers from selected Library items

**Job.** Ask a focused question about material already saved in the workspace and verify the answer.

**First slice.** Let the creator select up to two eligible PM-07 results and review the excerpts
for one turn. Return a read-only answer with inline references to their exact published versions.
Use the existing source approval, provider routing and usage accounting. Distinguish the
library assistant from public product Help and from Create with AI. [AI source review](ai-product-backlog-2026-12.md#ai-05-source-brief-and-cited-summary) · [Contextual Help](ai-product-backlog-2026-12.md#ai-10-contextual-editing-and-product-help)

**Acceptance.** Recheck access and source revisions before provider dispatch and before showing
an answer. Unsupported questions or conflicting evidence produce a clear qualified response and
allow direct source inspection. The response cannot modify an artifact. Test revoked sources,
malformed citations, repeat submissions and budget exhaustion. Measure whether facilitators can
verify each answer against the cited text and whether the answer saves time over opening the
slides directly.

### PM-10 Review AI edits in context

**Job.** See which words would change on a slide and approve the edits you actually want.

**First slice.** Extend the existing Presentation text review to two plain-text objects on one
native slide. Show a readable before/after comparison in the context of the slide with per-object
approval. Use the existing save, fit checks, revision validation and undo. The first slice can
propose rewriting or shortening the selected text. [Existing text review](user-guide.md#rewrite-or-shorten-selected-native-text)

**Acceptance.** The editor previews approved text in the existing frames and warns about overflow.
Keyboard users can review and approve each change without relying on color. Stale or removed
objects require a fresh review. Apply is atomic for the accepted selection, an exact retry
recovers its result without overwriting later edits, and a fresh Apply can be undone. Measure
review time and unwanted edits accepted compared with the current one-object workflow.

### PM-11 Reusable facilitation cues

**Job.** Add a familiar instruction to a Presentation, then find it quickly during rehearsal.

**First slice.** Prototype one reusable text-only **Recheck cue** in the private presenter notes
workflow. The facilitator can insert it into a single saved draft, customize the text and jump
directly to that slide from the rehearsal outline. Use existing native notes and navigation.
Explore additional decision or discussion cues after evaluating the first one. [Private presenter notes](evidence/presentation-activity-notes.md#private-notes) · [Private template reuse](ai-product-backlog-2026-12.md#ai-19-save-and-remix-ai-assisted-templates)

**Acceptance.** The cue is editable and copyable with ordinary draft permissions. The rehearsal
link resolves the correct slide after reordering and gives a clear fallback when the slide is
deleted or hidden. An audience view, ordinary share and participant export exclude the cue.
In a timed facilitation task, measure whether hosts find it without leaving rehearsal.

**Current progress.** Add one editable Recheck cue through a content slide’s private speaker
notes, with its own Undo step. Presenter preview lists visible cue slides in their current order
and opens the exact cue in the notes pane. Hidden and deleted slides drop out of the outline.
The cue text uses the existing private notes projection boundaries.
[Facilitator guide](user-guide.md#rehearse-with-a-recheck-cue)

**Pending.** Observe a timed facilitator task in presenter rehearsal before expanding to more
cue types. Record how quickly the host finds the cue and whether they need to leave preview.

### PM-12 Resume Survey work after an interruption

**Job.** Return to the correct Survey question after a refresh, brief network interruption or
device sleep.

**First slice.** Observe one flow on a physical mobile device. Start with returning to the
last active question after reloading a saved Survey draft. Reuse the existing draft and conflict
workflow. If recovery fails before a save, capture that failure independently before
considering any persistence of unsaved text. [Survey editing and recovery](workspace-experience-backlog-2026-11.md#wx-06-surveys-pages-and-conditional-paths)

**Acceptance.** Resume an authorized saved draft at its current question, or return to the
question list if the question disappeared. Switching account or workspace clears resume state.
A conflict cannot replay older text over a newer revision. Test touch and keyboard navigation,
re-entry after a load failure and expired access. Record whether the facilitator can resume
without locating the question manually.

### PM-13 Import one approved external source

**Job.** Start an interactive session from one meeting brief saved in a tool the facilitator
already uses.

**First slice.** Evaluate one partner-selected file provider in a synthetic environment. Import
one explicit file selection into the existing source intake, review its excerpts and optionally
propose a new draft. Compare the task with current paste and upload. Existing upload supports
approved excerpts from PDF, DOCX and PPTX in the authoring workflow. [Document intake](ai-product-backlog-2026-12.md#ai-05-source-brief-and-cited-summary) · [Integration criteria](workspace-experience-backlog-2026-11.md#wx-12-integrations-one-provider-at-a-time)

**Acceptance.** Use the smallest provider scope available for the selected file. Show file
provenance and the reviewed revision. Failed authorization, access loss and a changed file version
stop approval and provide a manual fallback. A retry does not duplicate the draft. Measure task
time against paste/upload, setup failures and support burden. Treat broader account search,
scheduled automation, external write-back and an MCP connector as separate decisions, each
with an observed use case and its own permission review.

## Qualification and feedback

The PM-07 baseline ran the existing in-memory Library repository in one synthetic creator
workspace. Three published decks were queried with `kind=presentation` and `status=published`.
The **Quarterly facilitation** description contains **new team leads**. Its two visible slides
contain **handoff checklist** and **quorum threshold**. Its first slide's private notes contain
**rehearsal cue**, and a third draft slide containing **prelaunch calibration** is hidden.

| Search                                                                 | Current result count               |
| ---------------------------------------------------------------------- | ---------------------------------- |
| Empty query                                                            | 3 published decks                  |
| `quarterly`, `new team leads`                                          | 1 each, **Quarterly facilitation** |
| `handoff checklist`, `quorum threshold`                                | 0 each                             |
| `minimum attendance` (synonym), `ceramic kiln` (unrelated)             | 0 each                             |
| `rehearsal cue` (private note), `prelaunch calibration` (hidden slide) | 0 each                             |

The keyword regression covers literal matches across result pages, and a second account
verifies workspace isolation. The Chromium regression finds a phrase on a later slide and
opens the published revision, while the private-note query has no match.

### Paired benchmark preflight

The [facilitator protocol](runbooks/pm07-facilitator-search-benchmark.md) uses balanced task
orders and synthetic published decks. The worksheet captures first-query top-five success,
time to verify the right slide, zero-result queries and workarounds. Facilitator observations
and the PM-09 decision are pending.

The scripted Chromium run used ten decks and nine probes per condition. Both conditions
found the metadata control. For each of the two crowded queries, the correct deck was sixth
under **Recently updated**. The current keyword search opened both literal matches against
their exact published revisions. The paraphrase, private note, hidden slide and unrelated
wording each returned zero results in both conditions. The search behavior also held when the
Library was opened in a new tab.

| Scripted browser result            | Metadata only | Keyword |
| ---------------------------------- | ------------- | ------- |
| Target deck in the first five      | 1 / 6         | 3 / 6   |
| Exact slide opens for literal text | 0 / 2         | 2 / 2   |
| Zero-result probes                 | 6 / 9         | 4 / 9   |

On this local development run, the median request-to-response times were 15.2 ms for metadata
and 6.6 ms for keyword. Median times from Enter to settled results were 184 ms and 132 ms,
respectively. The two exact-slide openings took 340 ms and 280 ms from Enter to verified reader
content. The fixture opened the reader and editor before measurement. Each condition ran once
per probe in a fixed order. These measurements describe a single local preflight.

On a six-deck repository fixture sorted by title, five metadata matches filled the first page
under both conditions. Keyword search added the correct deck at rank six and opened the exact
published slide from page two. Metadata search returned only the five distractors. This probes
title ordering on one crowded query.

The same test timed 40 warmed first-page queries per condition on each local repository,
alternating which condition ran first. Durations include the repository query and response
construction. Facilitator task time and hosted performance require their own observations.

| Local repository | Metadata p50 / p95 | Keyword p50 / p95 |
| ---------------- | ------------------ | ----------------- |
| Memory           | 0.13 ms / 0.19 ms  | 0.14 ms / 0.21 ms |
| PostgreSQL 18    | 1.31 ms / 1.49 ms  | 1.59 ms / 2.07 ms |

With the standard database test environment configured, repeat the probe with this command.

```sh
PM07_SEARCH_BENCHMARK=true pnpm --filter @openround/db test test/library-discovery.test.ts \
  -t 'PM-07 benchmark' --hookTimeout=45000 --disableConsoleIntercept
```

Use the existing in-product **Feedback** action and facilitator observations to evaluate these
items. Record denominators, unsuccessful attempts, device and accessibility context, and a
redacted reference to the evidence. Use the existing release ledger for any hosted decision.
Meetings capture, broad offline authoring and general note-taking stay outside this sequence
until facilitators show a recurring problem that the narrower workflows cannot solve.
[In-product feedback](user-guide.md#send-product-feedback) · [Release readiness ledger](release-readiness.json)
