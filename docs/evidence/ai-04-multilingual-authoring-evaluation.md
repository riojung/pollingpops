# AI-04 multilingual authoring evaluation

The December 13, 2026 run uses Qwen3 8B on local Ollama and the authoring contracts
from `origin/main` at `b0650811` after PR #436. Each language has one first-pass
attempt for trusted-source checkpoints, Presentation outlines, discussion and reflection
questions, and Presentation text translation.

## Method

The runner uses synthetic inputs, sequential calls, and the production adapters and
validators. Checkpoints use a short rule for distributing and returning rehearsal cards.
Outlines use three steps for a tile-count activity. Discussion and reflection use a slide
about two handoff approaches whose trial has yet to collect results. Translation preserves
a card identifier, time limit, and pre-send check. English translation uses a French source.

To reproduce the baseline, check out evaluator commit `80c7ee30d69a0aec93590974e368420b489e9241`
from PR #437 and run the `--multilingual` command from that checkout.
[Fixture definitions](https://github.com/riojung/pollingpops/blob/80c7ee30d69a0aec93590974e368420b489e9241/scripts/ai-eval/fixtures.mts) ·
[Reproduction steps](https://github.com/riojung/pollingpops/blob/80c7ee30d69a0aec93590974e368420b489e9241/docs/evidence/ai-01-evaluation.md#evaluate-authoring-across-the-supported-languages)

The Apple M4 Pro host had 24 GiB of memory. Ollama reported locally installed
`qwen3:8b` GGUF weights at Q4_K_M quantization. The model was unloaded at preflight.
The adapters use the loopback OpenAI-compatible endpoint with reasoning disabled.
Localized outlines use JSON Schema. Checkpoints, discussion and reflection, and translation
use JSON object mode. The deadlines are 60 seconds for checkpoints and 45 seconds for
each Presentation operation.

The report records the fixture digest, installed model digest, runtime, response formats,
first-attempt durations, and provider-reported token counts. Production checks cover
structure and citation matching where applicable. The outline and question checks also
enforce basic writing-system requirements. Wording, translation fidelity, scored answer
accuracy, and distinct recheck reasoning require separate review.

## First-pass results

The validators accepted **35 of 48** outputs. All 48 requests returned HTTP 200 with a normal
stop and each case ran once. The run took 8 minutes 15 seconds. Local attempt duration was
8.0 seconds at p50 and 25.9 seconds at p95.
[Machine-readable report](ai-04-qwen3-8b-multilingual-2026-12-13.json)

| Output language                 | Checkpoints | Outline   | Discussion and reflection | Translation |
| ------------------------------- | ----------- | --------- | ------------------------- | ----------- |
| English (`en`)                  | Schema      | Pass      | Pass                      | Pass        |
| French (`fr`)                   | Schema      | Pass      | Pass                      | Pass        |
| Spanish (`es`)                  | Pass        | Citation  | Pass                      | Pass        |
| German (`de`)                   | Schema      | Pass      | Pass                      | Pass        |
| Italian (`it`)                  | Pass        | Pass      | Schema                    | Pass        |
| Portuguese (`pt`)               | Schema      | Pass      | Pass                      | Pass        |
| Dutch (`nl`)                    | Schema      | Pass      | Pass                      | Pass        |
| Polish (`pl`)                   | Pass        | Pass      | Schema                    | Pass        |
| Japanese (`ja`)                 | Schema      | Citation  | Pass                      | Pass        |
| Korean (`ko`)                   | Schema      | Pass      | Schema                    | Pass        |
| Simplified Chinese (`zh-Hans`)  | Pass        | Pass      | Schema                    | Pass        |
| Traditional Chinese (`zh-Hant`) | Pass        | Pass      | Pass                      | Pass        |
| **Accepted**                    | **5/12**    | **10/12** | **8/12**                  | **12/12**   |

Pass means the production validator accepted the draft. Schema includes required field,
field type, and repeated-prompt rejections. Citation identifies a rejected source excerpt.

## Output quality observations

These observations come from an assisted diagnostic review of the synthetic outputs.
Independent fluent review and facilitator acceptance are pending.

- **Checkpoints.** English, French, and German omitted a required correctness flag. Portuguese,
  Dutch, and Korean used numbers where the answer and tolerance fields require strings.
  Japanese repeated the same prompt for both checkpoints. The accepted Italian draft changed
  orange cards to yellow. The accepted Polish recheck reused the same numeric options and
  tested another step with the same answer.
- **Outlines.** Spanish and Japanese translated their source excerpts and failed exact
  citation matching. All citations in the ten accepted outlines matched the source lines.
  The accepted Portuguese outline used a board for a tray, and the Italian outline used a plate.
  The accepted Simplified and Traditional Chinese outlines used their requested variants.
- **Discussion and reflection.** Italian, Polish, Korean, and Simplified Chinese returned a
  malformed citation key in the reflection suggestion. The accepted Portuguese reflection
  introduced quality of care, which the source did not discuss. The English and Traditional
  Chinese reflections largely repeated the comparison instead of inviting a personal reflection.
- **Translation.** All twelve accepted drafts retained `NL-27` and the 15-minute deadline.
  Japanese reversed the instruction about checking the tile count before sending the card.
  Italian instructed readers to obtain the card, changing the required action of delivering it.
  Spanish, German, Portuguese, and Dutch retained English tile terminology.

## Remaining qualification

Measure whether structured responses improve checkpoint and discussion citation fields. Retest
source fidelity, distinct rechecks, and exact original-language excerpts with more varied
inputs. Include conditions and negation in translation acceptance checks and use fluent
reviewers for each locale. Repeat the comparison on an approved hosted deployment before
expanding authoring availability.
