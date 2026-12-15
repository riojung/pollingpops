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

## French checkpoint qualification

The French probes use local Qwen3 8B on Ollama 0.40.22 at a loaded context length
of 4096. The source fixtures cover a per-table quantity, a two-condition return
rule, conflicting drafts with one shared step, and equivalent instructions in
French and Spanish. Run each case once per round of assisted review with a fresh
output directory.

```sh
output_dir=$(mktemp -d /tmp/polling-pops-french-recheck.XXXXXX)
pnpm ai:evaluate --case round-card-setup-recheck-fr --output "$output_dir/cards" --include-review
pnpm ai:evaluate --case round-conditional-return-recheck-fr --output "$output_dir/return" --include-review
pnpm ai:evaluate --case round-conflicting-source-fr --output "$output_dir/conflict" --include-review
pnpm ai:evaluate --case round-multilingual-source-fr --output "$output_dir/bilingual" --include-review
```

Use the keys and feedback in each `review.json` to assess whether the cases apply
one rule and the recheck changes a fact the learner must use. For the conflicting
drafts, the tally slip stays clipped to the lid and the shelf stays unresolved.
In the bilingual case, `bac C-9` and `bandeja C-9` denote the same destination.
Check that both questions link the original passages used to justify every
choice. Review French wording separately from the accuracy of the key.

Directly reusing the English guidance produced a six-card calculation and a
conditional return recheck with supported keys. It answered the conflicting-draft
case in English and used a translated duplicate as a wrong choice in the
bilingual case. A French preamble improved language consistency but still
produced recall, and a long French misconception label exposed a trailing
separator after truncation. The normalizer now strips that separator before
validation. The bilingual sort also produced a correct triangular-to-unreadable
recheck that failed solely because Ollama used a straight apostrophe in the French
excerpt. Replaying that response after the validation fix preserved the original
French and Spanish passages on both checkpoints, with both keys unchanged.
These trials distinguish a structurally valid draft from a source-grounded
application.

The final trial asked for the same rule in both prompts and repeated the
per-question evidence check after the source. All four responses passed
validation on the first request. Assisted review found two cases that met the
answer and transfer criteria.

| Case               | Assisted review                                                                                                                                                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Card setup         | The main answer was two cards per table. The recheck correctly calculated that ten cards cover five tables. Both linked the setup paragraph.                                                                                                                             |
| Conditional return | The scenarios distinguished a matching count from a mismatched count and both linked all three paragraphs. The mismatched-count key omitted the required discrepancy slip and its feedback treated the slip alone as incorrect without stating the missing bench action. |
| Bilingual sorting  | The triangular seal routed to C-9 and an unreadable seal to the verification table. Both questions linked the French and Spanish source paragraphs and the options had no translated duplicate.                                                                          |
| Conflicting drafts | Both questions linked the three original paragraphs. The recheck assumed the east shelf had been approved and missed the shared tally-slip step.                                                                                                                         |

Repeating the card case through the opt-in command returned to recall of the
return step. The answer and excerpt were still grounded. Transfer needs to
hold across repeat runs as well as across fixtures.

The trial is selectable through the four synthetic cases above. The standard
twelve-language matrix and app requests use the existing guidance. Before
enabling the French guidance, verify that the key includes every required action
and that both questions use a shared rule when sources disagree. Repeat the checks
on held-out cases with an independent fluent reviewer. The other languages and
hosted routes need their own qualification.
