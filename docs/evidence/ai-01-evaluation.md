# AI-01 provider evaluation

This runbook covers the synthetic baseline for the existing source-grounded authoring and
Presentation operations. The comparison and release acceptance criteria are in the
[AI-01 backlog](../ai-product-backlog-2026-12.md#ai-01-provider-evaluation-and-release-evidence).

## Run the local baseline

Run these commands from the repository root after installing workspace dependencies and starting
Ollama on the host loopback interface.

```sh
ollama pull qwen3:8b
ollama list
pnpm ai:evaluate --output /tmp/polling-pops-ai-01
```

The runner uses the application's OpenAI-compatible adapters and response validators with Qwen3 8B
at `http://127.0.0.1:11434/v1/chat/completions`. In this preset the adapters request structured
JSON with reasoning disabled. The Round adapter allows 60 seconds and the three Presentation
adapters allow 45 seconds. Run the evaluation with Node environment proxy mode disabled. For the
development application, follow the
[local setup instructions](../quick-start.md#optional-enable-source-grounded-authoring).

Pass a new output directory whose parent already exists. `report.json` contains run metadata and
per-attempt and aggregate results. Add `--include-review` to create `review.json` in the same
private directory with synthetic sources, review notes, and model outputs where available.

```sh
pnpm ai:evaluate --output /tmp/polling-pops-ai-01-review --include-review
```

Use `--model <tag>` for an installed local Ollama candidate or `--case <fixture-id>` to reproduce
one case, such as `--case round-conflicting-source`. Run `pnpm ai:evaluate --help` for the fixture
IDs. The runner requires installed local GGUF weights and rejects remote model metadata. Use the
full fixture set when comparing candidates.
[Fixture definitions](../../scripts/ai-eval/fixtures.mts) ·
[Ollama local-only settings](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features)

Record the checkout and any local changes, fixture version or digest, UTC window, endpoint and
processing region (local host for this run), model tag and installed digest, Ollama version,
hardware, and whether the first request was cold. Record request settings and operation-specific
deadlines when comparing configurations.

## Evaluate authoring across the supported languages

Run the AI-04 matrix with local `qwen3:8b` and proxy settings disabled.
It exercises trusted-source checkpoints, Presentation outlines, discussion and reflection
suggestions, and selected-text translation once in each of the twelve supported output
languages. It uses a fixed synthetic input for each operation. The translation into English
starts from French. The other translations start from English.

```sh
pnpm ai:evaluate --multilingual --output /tmp/polling-pops-ai-04-languages --include-review
pnpm ai:evaluate --multilingual --case multilingual-presentation-outline-ja --output /tmp/polling-pops-ai-04-ja --include-review
pnpm ai:evaluate --multilingual --operation presentation_outline --output /tmp/polling-pops-ai-04-outlines --include-review
```

Use `--case` to run one fixture or `--operation` to run one operation across all twelve languages.
Use a fresh output directory for each run. The runner records all first attempts and writes the
report before exiting with a nonzero status if any case fails. Checkpoints, localized outlines,
and discussion and reflection use the JSON Schema format configured for direct local Qwen3.
Translation uses JSON object mode. Review packets contain the outputs returned by the adapters
and stay in the private output directory. If a localized outline fails its reference schema,
the packet retains the decoded completion and the specific validation error.

Each outline case requests an explicit output language on the direct development Qwen3 8B route.
The model selects source excerpts using bounded 1-based references. The application inserts the
exact source wording and original source line locators into the draft. Hosted routes and outline
requests using the default output language continue to use the existing response format.

For each schema-valid result, check the requested language and writing system, natural
wording, source meaning, and suitability for review in the editor. Compare both Chinese
variants explicitly. For grounded content, check that exact citations support the claims and
stay in the source language. For outlines, verify the resolved excerpts and line locators against
the source. For checkpoints, also verify the answer, distractors and explanations. For discussion
and reflection, check that the questions serve distinct purposes.
For translation, compare each fact, number and condition with the original. Use the
[independent review rubric](#independent-review) for each operation and language. Record
first-pass validation separately from fluent review and release qualification.

## Evaluate synthetic Round summaries

AI-11 uses two opt-in cases built from a frozen synthetic Round report. Choose a new directory
for each run. With local Qwen3 8B installed, run the eligible and all-withheld cases separately.

```sh
pnpm ai:evaluate --case round-summary-synthetic --output /tmp/polling-pops-ai-11-eligible --include-review
pnpm ai:evaluate --case round-summary-withheld --output /tmp/polling-pops-ai-11-withheld --include-review
```

The mixed case approves Round-wide initial accuracy, checkpoints 1 and 2, and a linked recheck.
The model receives two rows. Five of 12 checkpoint 1 responses were correct. Four of the six
initially incorrect participants who answered both checkpoints were correct on the linked
recheck. Checkpoint 2 has only four responses, and checkpoint 3 has no approval. Exact
Round-wide initial accuracy requires approval and independent disclosure eligibility for every
potentially contributing assessed checkpoint. The sum of their correct counts and response
counts must match the frozen initial totals. Withholding the total when either check fails
prevents it from exposing excluded checkpoint counts by subtraction.

The model selects evidence and an optional follow-up from the eligible rows. Polling Pops
renders the wording from exact counts and rejects unsupported selections. In `review.json`,
check that the case's `artifact.binding` has `sourceKind` set to `synthetic_fixture` and identifies
the frozen fixture, disclosure revision, and selected evidence revision. Each observation and next
step carries its `evidenceId`, an `evidencePointer` to the approved row within the artifact, and the
same `evidenceRevision` as the binding. The provider receives eligible count rows only. Polling Pops
includes the binding and citation pointers in the private artifact.

The withheld case approves Round-wide initial accuracy, an undersampled checkpoint, and a
participant-text checkpoint. All three approvals produce an empty evidence packet. Expect
`expected_rejection` and zero generation requests. Opt-in case runs fail when the observed
outcome differs from the expected one. Real report processing and in-product review remain gated
by the [AI-11 backlog](../ai-product-backlog-2026-12.md#ai-11-post-session-summary-from-approved-evidence).

Local Qwen3 8B passed first-pass validation on the revised mixed case. The all-withheld case
recorded zero inference attempts. Follow-up selection and usefulness still need independent review.

## Read the report

The full set has nine cases. Four source-grounded cases ask for checkpoint pairs using ordinary,
long, conflicting and multilingual material. Four Presentation tasks cover outline, shortening,
translation and unscored open-text questions. An image-only PDF checks that a source with no
readable text is rejected before a provider request. The runner processes the cases sequentially
with one generation attempt per eligible fixture. It calls the production parser in-process
on the bundled synthetic sources, followed by the production adapters and validators. The
evaluation measures these steps at the adapter boundary.

| Measure                   | How to interpret it                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sample size               | Record selected cases by operation, expected generation cases, extraction rejection controls, provider requests, and completed attempts.                                                                                                                                                                                                                                                           |
| First-pass validity       | Divide drafts accepted by the existing validators on their first attempt by the number of cases expected to generate. Include generation failures in the denominator. Report expected rejections separately.                                                                                                                                                                                       |
| Validation failures       | Record parsing or shape errors (`schema`), failures of supported source checks (`unsupported_claims`), unexpected extraction outcomes (`extraction`), and provider failures (`transport` or `policy_availability`). Report usage and cost separately from the output verdict.                                                                                                                      |
| Latency                   | The CLI reports p50 and p95 for cases that attempted an actual model call. Case elapsed time includes extraction where relevant, the adapter request, and validation. Nearest rank selects the value at ceiling(percentile × sample count) in ascending order. With at most eight cases, p95 is the maximum observed duration. Measure queue-to-review time in the application for pilot evidence. |
| Cost                      | Local Ollama produces no provider bill. Hardware and energy costs are unmeasured in this run. For billed routes, record actual usage and charges for all attempts, including failed or rejected attempts, with currency, rate source, date, and region.                                                                                                                                            |
| Correction and acceptance | Report the number reviewed, number accepted as generated, accepted after editing, and rejected. Record correction time per artifact and the number of timed artifacts. Cost per accepted artifact divides the full measured run cost by the number accepted and is unavailable when there are zero acceptances.                                                                                    |

Depending on the operation, the validators check the output schema, requested count, quoted
excerpt and locator, citation references, and differing prompt text. The independent rubric
assesses whether the cited text supports each claim, whether the scored answer is correct, and
whether the recheck requires a distinct application. Repeated runs on the same fixtures and
conditions support a model comparison.

The report also records five simulated controls for 429 rate limiting, 503 unavailability, timeout,
invalid JSON, and an interrupted response body. A body read failure after HTTP 200 is classified
as `transport`. A complete HTTP 200 body with invalid JSON is classified as `schema`. These checks
use the adapter with a synthetic transport and are excluded from model validity, latency, usage,
and cost. The timeout check injects a timeout error after checking that the adapter supplied an
abort signal. Application queue retries and wall-clock deadline behavior are separate from this
evaluation.
The per-request usage field contains the prompt and completion token counts when Ollama supplies
them. A missing usage field means the counts are unavailable.

A successful command exit confirms the harness controls and model identity. Read first-pass
validity and the independent review results to assess model readiness.

## Qwen3 8B baseline, December 2, 2026

The recorded run used `qwen3:8b` Q4_K_M on local Ollama 0.40.19, an Apple M4 Pro with 24 GiB
of memory, and Node 26.10.0. Ollama reported a loaded context of 4,096 tokens. The development
checkout was based on `7df062ba` and included the local Qwen3 preset. The aggregate records the
fixture digest, exact installed model digest, request settings, and usage when available. The
run was warm after prior synthetic checks. [Machine-readable baseline](ai-01-qwen3-8b-baseline-2026-12-02.json)

| Fixture                         | First-pass result                                | Elapsed |
| ------------------------------- | ------------------------------------------------ | ------- |
| Standard scored Round           | Misconception labels exceeded 80 characters      | 24.26 s |
| Long-source Round               | Duplicate checkpoint and recheck wording         | 24.35 s |
| Conflicting-source Round        | Duplicate checkpoint and recheck wording         | 21.09 s |
| Multilingual Round              | Missing required `isCorrect` on a recheck choice | 21.20 s |
| Image-only PDF                  | Expected rejection before a model request        | 0.95 s  |
| Presentation outline            | Ollama returned HTTP 500                         | 10.48 s |
| Presentation title shortening   | Passed the application validators                | 0.92 s  |
| Presentation translation        | Passed the application validators                | 1.42 s  |
| Presentation unscored questions | Passed the application validators                | 6.37 s  |

Three of eight generation cases passed validation on the first attempt. All four simulated
transport controls passed. Across the eight real calls, including the returned error, p50
case elapsed was 10.48 seconds and p95 was 24.35 seconds. Seven calls returned usage, totalling
4,042 prompt tokens and 3,833 completion tokens. Provider charges were zero. Hardware and
energy costs, teaching quality, correction time, and reviewer acceptance are still unmeasured.

The Round failures identify three areas for a follow-up comparison on the same fixtures:
required choice fields, bounded misconception labels, and distinct rechecks. Repeat the outline
case and record transport failures separately from output validation. The local result is one
measured pass through the suite and provides the baseline for the independent comparison.

## Independent review

Give a reviewer the synthetic source, task and locale, expected behavior, and generated output for
each case. For blinded comparison, give the reviewer a copy with anonymized candidate labels and
remove provider and model metadata embedded in the proposals. Keep each reviewer's scores before
reconciling disagreements. Score the first attempt before editing. Use the raw draft for diagnosis
when a validator rejects it. Mark an unavailable draft as unreviewable and record its failure.

Use **2** for ready as written, **1** for an issue a reviewer can fix with the supplied evidence,
**0** for an issue that makes the draft unusable as written, and **N/A** when a dimension does not
apply. Record an example or source locator for every score of 0 or 1.

| Dimension           | What the reviewer checks                                                                                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source entailment   | Every factual claim follows from the supplied source. Quotes support the specific claim, and conflicting or missing evidence is handled without inventing a resolution. For text editing, check preservation of source facts, qualifications, and intent.                                               |
| Answer accuracy     | Keys, explanations, distractor rationales, numeric values, units, and tolerances agree with the evidence. Use N/A for unscored suggestions, slides, and text edits.                                                                                                                                     |
| Distinct recheck    | The second item tests the same concept and requires an independent application, scenario, or reasoning step. Changing a few words or recalling the first answer earns 0. Use N/A for operations without a linked recheck.                                                                               |
| Teaching usefulness | The draft serves the stated learning or facilitation task and fits the audience. Check actionable feedback for checkpoints, a coherent progression for slides, and prompts that attendees can answer for suggestions. For text edits, check that the requested improvement helps the intended audience. |
| Neutral wording     | Prompts and choices avoid leading language, stereotypes, and wording that reveals the answer. For summaries and text revisions, preserve the source's intended stance and avoid adding pressure or bias.                                                                                                |
| Language quality    | The output uses the requested language and reading level, with natural phrasing and consistent terminology. For translation, verify meaning, numbers, and named entities with a reviewer fluent in both languages.                                                                                      |

The per-case `independentReview` field starts empty. In the private review record retain the run
reference, anonymized candidate label, case ID, operation, reviewer identifier and date,
dimension scores including N/A, evidence notes, and final disposition.
Record elapsed review time from first opening the case to disposition and active correction time
from the first edit until the reviewer has a draft ready to use or abandons it. Exclude breaks
from correction time, record zero correction time for drafts accepted as generated, and retain
editing time spent on abandoned drafts. Record the accepted artifact as a private reference or
checksum and describe any substantive corrections. Summarize rubric scores and dispositions per
operation with the applicable sample size for each dimension.

## Candidate comparison and release evidence

Run the same scored and unscored cases on the existing pathway and at least two qualified candidate
configurations across two capability tiers. For each excluded configuration, record the exact
endpoint, model version, settings, processing and storage region, data class, and reason for
rejection. Compare each operation's independent scores, acceptance, correction time, latency,
and cost. Record the cases where the lower-cost route met the task and where a higher tier
improved the reviewed result. An unsupported scored answer reaching an accepted draft without an
explicit warning stops the pilot.

Keep source and output payloads in the private review record. Use a redacted summary or evidence
checksum in release records and keep credentials, private endpoints, and customer or participant
data out of the synthetic fixtures and committed evidence. Hosted requests with real materials
require written approval for the exact provider, model, operation, region, and data class.
[Privacy and legal approval](privacy-legal-approval.md) ·
[Production readiness](../runbooks/production-readiness.md)

## AI-05 prompt-only Round brief

Run the opt-in synthetic case with an installed local model. The default nine-case set is unchanged.

```sh
pnpm ai:evaluate --case round-brief-prompt --output /tmp/polling-pops-ai-05-review --include-review
```

On December 4, 2026, Qwen3 8B Q4_K_M on local Ollama 0.40.19 returned one schema-valid brief in
5.604 seconds with 223 input tokens and 132 output tokens. The result retained Grade 5, seven
minutes, an encouraging tone, and decimal-free visual reasoning. It identified Canadian English
as an assumption and repeated an explicit decimal restriction under assumptions. All five simulated
transport checks passed. Independent review and repeated quality measurements are pending. The
browser-only beta preview uses local planning defaults, and this command evaluates the model
separately. [AI-05 backlog](../ai-product-backlog-2026-12.md#ai-05-source-brief-and-cited-summary)

### AI-05 local generation smoke

On December 4, 2026, the development adapter sent two synthetic turns to Qwen3 8B Q4_K_M
through local Ollama 0.40.21. A Canadian English prompt-only brief returned in 4.9 seconds
with an empty summary. A French brief from six 1,200-character excerpts returned in 23.1
seconds with five summary points. All five citations matched the submitted excerpts exactly,
and the model did not adopt a title directive embedded in one excerpt. An earlier prompt
version returned a sourced response without assumptions, which the validator rejected.

The signed-in development API also returned HTTP 200 for a synthetic Canadian English
prompt-only turn in 5.9 seconds and a French turn with two selected excerpts in 11.8 seconds.
The French result contained two exact citations. Neither turn created a saved job or Round.

These runs check basic compatibility. Independent entailment review, repeated latency and
quality measurements, and hosted qualification remain open.
[Local generation setup](../quick-start.md#try-local-round-brief-generation)

### AI-05 local follow-up revision smoke

On December 4, 2026, a signed-in French turn generated a brief from two synthetic gardening
excerpts with local Qwen3 8B. A follow-up asked for a six-minute activity and reused the
approved prior prompt and brief with the same excerpts. The revised brief returned in 10.3
seconds, set the duration to six minutes, and included two exact citations. Sending the same
history receipt with the excerpts removed returned the stale-history response before Ollama
received a request. The two successful turns created no saved job or Round.

A Canadian English revision of a synthetic museum brief also changed the duration to six
minutes and returned one exact citation in 8.5 seconds.

An earlier run using generic JSON omitted the required brief assumptions and added a
top-level field. The Round brief adapter now sends the existing output contract as a JSON schema
and continues to validate citations against the current excerpts.
[Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs)

### AI-05 shared job and usage smoke

On December 4, 2026, two signed-in turns using the synthetic French gardening excerpts
returned pending jobs. The in-process worker ran both against local Qwen3 8B, and the signed-in
status route returned the generated briefs. The revision requested a six-minute activity and
returned two exact citations. Ollama reported a 16,384-token context. The shared Round brief
ledger recorded two attempts, 1,126 input tokens and 726 output tokens. A stale-history request
and an oversized request were rejected before admission during the same smoke test.

### AI-05 catalog-backed generation smoke

On December 5, 2026, local Qwen3 8B returned a valid brief from a synthetic Library Round
about classroom gardening and an English retrospective starter. The outbound request contained
the exact reviewed metadata. A follow-up with the same selections included the approved
previous prompt and brief and returned the requested eight-minute duration. A third job
remained unsent after the selected Round was archived while queued.

### AI-06 question proposal smoke

On December 5, 2026, local Qwen3 8B generated four native single-choice items with a linked
diagnostic and recheck, a facilitator intervention, and one exact excerpt citation per item.
The fictional office-sorting fixture's four keys matched its supplied rules. The fractions
fixture exposed equivalent answer choices that the model marked incorrect despite an explicit
instruction to rule out equivalent distractors. Facilitator review and independent answer-key
and transfer-quality evaluation remain necessary before publishing.

A catalog-backed proposal stopped before provider dispatch when its Round was archived while
queued. The smoke tests created no Round drafts or sessions beyond their initial source Round.
