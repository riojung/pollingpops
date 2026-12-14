# AI-04 structured checkpoint and discussion output

This evaluation compares direct local Qwen3 8B generation with the
[twelve-language baseline](ai-04-multilingual-authoring-evaluation.md) from PR #437. It
uses the same 48 synthetic cases and first-pass production validation. Checkpoint and
discussion prompts use the new schemas. The outline and translation cases use the same
request formats as the baseline.

## Request formats

- Trusted-source checkpoints use a response schema derived from the existing generated-output
  contract. It requires the correctness flag on every choice and a string for a numeric answer.
  The structured prompt asks for decimal strings and a distinct application of the source in
  the recheck. The existing validation still checks choices, evidence, and the linked prompts.
- Discussion and reflection use the existing proposal input shape with required citation
  locators and excerpts. The response schema constrains locators to the selected slide
  sections when the locator list fits the request budget. Larger requests use a string
  locator field within the same structured response format. The proposal validator
  checks the order, distinct wording, and exact source locators and excerpts.

The direct development Qwen3 8B preset sends JSON Schema. Registry, hosted, and fallback
routes use JSON object mode under the provider qualification workflow.

To reproduce the PR #438 evaluation, check out `ef465b9df9de7f1bb66d7c674fd18924be098ee3`
and run the `--multilingual` command from that checkout.
[Reproduction steps](https://github.com/riojung/pollingpops/blob/ef465b9df9de7f1bb66d7c674fd18924be098ee3/docs/evidence/ai-01-evaluation.md#evaluate-authoring-across-the-supported-languages)

## First-pass comparison

The December 13, 2026 run used Ollama 0.40.22 and the same installed Q4_K_M Qwen3 8B
model digest as the baseline. The model was warm after two separate smoke checks. All 48
matrix cases completed one HTTP 200 request each. The fixture digest and ordered case IDs
matched the baseline. The full run took 5 minutes 57 seconds, with p50 attempt time of
7.2 seconds and p95 of 17.1 seconds.
[Machine-readable report](ai-04-qwen3-8b-structured-2026-12-13.json)

| Operation                     | PR #437 baseline | Follow-up |
| ----------------------------- | ---------------- | --------- |
| Trusted-source checkpoints    | 5/12             | 12/12     |
| Discussion and reflection     | 8/12             | 12/12     |
| Presentation outlines         | 10/12            | 10/12     |
| Presentation text translation | 12/12            | 12/12     |
| **Total**                     | **35/48**        | **46/48** |

All seven previously rejected checkpoint cases and four previously rejected discussion
cases passed. Spanish and Japanese outlines still failed exact source excerpt validation,
so the full matrix exited with the documented nonzero status and wrote the report.

## Assisted output review

- **Checkpoints.** All 24 citations copied the original passage exactly. Every numeric
  answer and tolerance used string fields. Each recheck moved from setup to return, and most
  asked for direct recall of the return rule. The Italian draft changed orange cards to yellow,
  and the Spanish recheck keyed a shelf in place of the supply tray.
- **Discussion and reflection.** All 42 citations matched their original body paragraphs.
  Several reflection prompts restated the discussion question. The Portuguese reflection
  introduced quality of care, which the synthetic handoff slide never mentioned.

## Remaining qualification

Repeat the evaluation on more varied sources and have fluent reviewers assess the drafts for
source fidelity, teaching usefulness, and facilitation fit. Explicitly check transfer in
linked rechecks, personal reflection in the question pair, and negation and timing in
translation. The Japanese translation still reversed the before-sending condition in the
synthetic control. Resolve the outline citation failures and qualify the hosted deployment
before expanding availability.
