# PM-07 facilitator search benchmark

Compare metadata-only search with the current published-slide keyword search in **Library → My
workspace → Presentations**. Measure whether facilitators can reach and verify the right slide,
how long it takes, and what they do when their wording produces no useful hit.
[PM-07 backlog](../facilitator-workflow-backlog-2026-12.md#pm-07-find-material-inside-presentations)

## Set up a paired observation

Install the [workspace dependencies](../../README.md#development) and run
`pnpm exec playwright install chromium`. From the repository root, use the beta browser fixture
to start a local in-memory workspace with the same ten synthetic decks in each condition. Start
one command at a time in the assigned order. Each command has its own Playwright output folder.

```sh
PM07_OBSERVE=metadata pnpm test:e2e:beta --project=chromium-beta --headed \
  --output=test-results-beta/pm07-metadata tests/beta-e2e/pm07-facilitator-search.spec.ts
PM07_OBSERVE=keyword pnpm test:e2e:beta --project=chromium-beta --headed \
  --output=test-results-beta/pm07-keyword tests/beta-e2e/pm07-facilitator-search.spec.ts
```

Before Playwright pauses at the seeded Library, the fixture opens the published-slide reader and
the deck editor's Preview on a deck outside the task prompts. Route compilation happens before
timing begins. The metadata override omits `includeSlideMatches` from Library item requests
across tabs and preserves search input, filters, sort and pagination. Both conditions use the
same browser request handler. Select **Resume** in Playwright Inspector after each block to close
that condition. Keep the Inspector out of the facilitator's view.
[Library discovery](../library-discovery.md#search-inside-published-presentations)

Use the same build, device, locale and access role in both blocks. Return to the starting Library
URL before each task to restore the empty query, **Published** status, fixture folder and default
sort. Give the facilitator control of the browser during the tasks. They can change filters or
navigate as they normally would. Collect device, input and assistive-technology context and prior
Library experience. Keep the decks frozen and give no target-specific practice or feedback until
both blocks finish.

Assign successive facilitators the next row, cycling through the order below. Each facilitator
sees different targets in the two conditions. Each condition covers literal wording and a paraphrase.

| Row | First block       | Second block      |
| --- | ----------------- | ----------------- |
| 1   | Metadata · H1, Q1 | Keyword · Q2, H2  |
| 2   | Keyword · Q1, H1  | Metadata · H2, Q2 |
| 3   | Metadata · Q2, H2 | Keyword · H1, Q1  |
| 4   | Keyword · H2, Q2  | Metadata · Q1, H1 |

## Task cards

Give the facilitator only the assigned prompt. Introduce each block with the same instruction.
“Use the Library as you normally would. You can change your search or browse. Open the slide that
gives the answer and tell me what it says.”

| Task | Prompt                                                                                                                          | Observer's answer key for the frozen publication                                    |
| ---- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| H1   | In the session for new team leads, find the slide about the handoff checklist. When should it be reviewed?                      | **Quarterly facilitation** · **Shift handover**, slide 2 · before the shift changes |
| H2   | In the session for new shift coordinators, find the slide about the changeover checklist. When should it be reviewed?           | **Shift coordination** · **Team changeover**, slide 2 · after the daily briefing    |
| Q1   | In the workshop for planning committee members, find the slide about minimum attendance. What headcount does it give?           | **Workshop decisions** · **Quorum threshold**, slide 2 · six voting members         |
| Q2   | In the workshop for advisory council members, find the slide on the smallest group that can start. What headcount does it give? | **Committee procedures** · **Required quorum**, slide 2 · eight voting members      |

Five newer decks share the metadata clues `planning committee members` and `advisory council
members`. In the default **Recently updated** order, a search for either clue alone places its
target deck sixth in both conditions.

Start the timer when the complete prompt is available. Stop when the facilitator has the correct
slide open and confirms the answer from the visible text. Verify the deck, slide and answer
against the key. The matching-slide reader pins the publication. If the facilitator uses the
regular deck editor or Preview, check that the selected visible slide matches the unchanged
published fixture and record the route. An excerpt or a deck opened without the target slide
is an incomplete attempt.

Allow up to three minutes per task in both blocks. If the facilitator stops early or reaches the
time limit, record the elapsed time and last action. Repeat the prompt or apply the same recorded
accommodation in both blocks as needed. Record any search or navigation hint as assistance.

Record the target deck's position in the displayed result order on the first submitted search.
Count first-query top-five success when the facilitator follows one of those first five results
and verifies the exact slide unassisted within the task window. Also record eventual success,
the rank on the query that led to the slide, and the route used. Use `absent`, `no search` or
`unavailable` where applicable. Distinguish a zero-result response, results with the target absent,
and an application error. Record later queries and workarounds, including rephrasing, metadata
clues, clearing filters, browsing and opening other decks. Keep product failures in the denominator.

## Scripted checks and latency

Run the scripted fixture before the first observation, with `PM07_OBSERVE` unset, to check the
expected outcomes and collect browser timings from the same local setup. The fixture warms the
reader and editor before measuring the nine queries in each condition.

```sh
pnpm test:e2e:beta --project=chromium-beta \
  --output=test-results-beta/pm07-scripted tests/beta-e2e/pm07-facilitator-search.spec.ts
```

| Synthetic search                                         | Expected in metadata                              | Expected in keyword                                      |
| -------------------------------------------------------- | ------------------------------------------------- | -------------------------------------------------------- |
| `new team leads`                                         | **Quarterly facilitation** from deck metadata     | Same deck                                                |
| `handoff checklist`                                      | Zero results                                      | **Quarterly facilitation**, exact slide 2 from body text |
| `quorum threshold`                                       | Zero results                                      | **Workshop decisions**, exact slide 2 from the title     |
| `planning committee members`                             | Six results, **Workshop decisions** ranks sixth   | Same ranks                                               |
| `advisory council members`                               | Six results, **Committee procedures** ranks sixth | Same ranks                                               |
| `minimum attendance`                                     | Zero results                                      | Zero results for this paraphrase                         |
| `rehearsal cue`, `prelaunch calibration`, `ceramic kiln` | Zero results for each                             | Zero results for each                                    |

The last row checks private notes, a hidden draft slide, and an absent term. Confirm zero hits,
no matching excerpts or links, and no contribution to counts. Keep these checks away from the
timed task cards. Find `pm07-synthetic-browser.json` under `test-results-beta/pm07-scripted`.
Report scripted localhost HTTP response, submit-to-settled-result, and submit-to-reader times by
condition and query where measured. Label these local browser timings with their sample count.
During the facilitator observation, note the first search's submit-to-visible-result time if you
can capture both timestamps without intervening. Mark unseen timings as `unobserved`. Facilitator
task time includes reading, query choice, retries, navigation and verification.

## Observation worksheet

Keep the facilitator's identity, consent and raw notes in the approved private research system.
Use pseudonymous IDs, query categories and redacted evidence references here. Keep raw queries,
customer material, account identifiers and session credentials out of the worksheet.
[Session observation guidance](../evidence/session-observation.md)

- Observation ID, UTC date, observer, facilitator reference and prior Library exposure:
- Build commit, browser, device/network, locale, input and assistive technology:
- Assignment row, accommodations or deviations, and redacted evidence reference:

Copy these fields for each started attempt.

- Condition, task ID and order:
- First query category, result count, target rank and observed response time:
- Counts of settled queries, zero-result queries and request errors:
- Rephrasing, workaround or assistance and any observed time cost:
- Result rank used, route, slide verified and elapsed time:
- First-query top-five success, outcome, and observer judgment with supporting reference:

Mark each outcome as an unassisted completion, assisted completion, failure, exclusion or
pending. Give the reason for an exclusion such as a misconfigured fixture or an unrelated
interruption. Note whether the difficulty came from wording, rank, filters, finding or opening
the slide, or another observed cause. Use query categories such as literal slide text,
paraphrase, metadata clue and other.

| Report per condition                                     | Metadata | Keyword |
| -------------------------------------------------------- | -------- | ------- |
| Facilitators and complete pairs                          |          |         |
| Started, eligible and excluded attempts                  |          |         |
| First-query top-five successes / eligible attempts       |          |         |
| Exact verification outcomes by disposition               |          |         |
| Median verification time and timed completions           |          |         |
| Attempts with a zero-result response / eligible attempts |          |         |
| Zero-result queries / settled queries                    |          |         |

Summarize paired observations by facilitator and task type. Include incomplete attempts and
describe which no-result cases recovered and what the workaround cost. Compare verification time
for pairs with unassisted completion under both conditions and report that sample count and the
other outcomes. Link redacted supporting and contrary evidence.

Record the PM-07 judgment using the backlog's task success, time, no-result and latency measures.
Look for recurring paraphrase failures on known published material when judging whether semantic
ranking would help. Also record any problems with literal matching, result order or slide opening.
Leave the judgment pending when the facilitator evidence is missing or inconclusive. PM-09
follows keyword validation in the delivery order.
[PM-09 backlog](../facilitator-workflow-backlog-2026-12.md#pm-09-cited-answers-from-selected-library-items)
