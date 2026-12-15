# AI-04 checkpoint recheck grounding

In the PR #443 baseline, all twelve checkpoint pairs passed the production validator.
Every recheck asked for recall of the card return procedure after the main question
asked about setup. The Spanish recheck marked a shelf as correct even though the
source specified a supply tray. Structural acceptance and exact excerpts did not
catch the wrong answer.

For explicitly English output on the qualified local JSON Schema route, the prompt
now asks for a hypothetical case that applies the same source rule as the main
question. It asks the model to solve each question and reconcile the key, explanation,
and choice rationales with the cited rule. The job generates a draft for author review.

## Reproduce the evaluation

Run with local Qwen3 8B and use a fresh output directory for each command. The
matrix compares the same source fixtures as the baseline. The English card and
conditional probes exercise the revised prompt. The conditional case contains a
two-part return rule and a superseded shelf instruction.
[Model setup and review rubric](ai-01-evaluation.md#evaluate-authoring-across-the-supported-languages)

```sh
pnpm ai:evaluate --multilingual --operation round --output /tmp/polling-pops-ai-04-rechecks --include-review
pnpm ai:evaluate --multilingual --case multilingual-round-en --output /tmp/polling-pops-ai-04-en-card --include-review
pnpm ai:evaluate --case round-conditional-return-recheck --output /tmp/polling-pops-ai-04-conditional --include-review
```

Review whether both questions test the same source rule and the recheck needs a
new decision, calculation, or correction. Check the key and rationale against the
source and the case facts. A hypothetical learner mistake can appear as an
incorrect answer. Choosing a shelf as the correct return location contradicts
the card source. Record transfer and answer accuracy separately from schema
acceptance.

## Local results

The comparison used Qwen3 8B on Ollama 0.40.22 and the same multilingual fixture
digest as the PR #443 merge at `ee0c89b0`. In the baseline, 11 of 12 rechecks
keyed the supported quantity or action, and zero required a fresh application
of the main question's rule. An initial prompt revision raised the number of
grounded, fresh applications to four but reduced supported keys to seven. The
second multilingual trial kept the rule's conditions and required keys to match
the question type. It produced seven grounded applications and eight supported
keys. The Spanish recheck still assumed the wrong return location, Italian and
Polish changed the card color, and Simplified Chinese keyed a total for a
per-table question. Dutch and Traditional Chinese answered in English.

The revised guidance is scoped to explicit English output. Mocked request
comparisons against PR #443 confirmed byte-identical requests for all other
locales, automatic language selection, and JSON-object mode.

The English card recheck used three tables and correctly keyed six cards. The
conditional probe keyed the counting bench and gap slip for a broken seal and
marked the superseded shelf incorrect. One run tested a matching count alongside
the broken seal. The CLI repeat changed only the recorded count across two
broken-seal cases, so it still needs a more distinct application. In a separate
probe with conflicting drafts, the revised prompt kept the shelf unresolved but
repeated the same recognition task. One English card repeat also asked for
per-table recall. Broader transfer, key accuracy, and fluent review remain open.

## Conditional recheck follow-up

Review identified two additional checks for the conditional fixture. The recheck has
to change a condition the learner must use, and each question has to link the
passages that support its key, explanation, and choice feedback. The English
schema now places `citationIndexes` after the answer and feedback so the model can
include the evidence it used for each item.

The new run used a broken seal and a mismatched count in the main question, which
keyed the counting bench and gap slip. The recheck used an intact seal and a
matching count and keyed the blue tray. Both questions linked paragraphs 1, 2, and
3 in the validated draft, including the west-shelf excerpt used in wrong-choice
feedback. The conditional fixture passed on the first request in this run.
