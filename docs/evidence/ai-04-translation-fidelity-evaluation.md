# AI-04 Presentation translation fidelity

The synthetic card instruction requires delivery of card `NL-27` within 15 minutes and
prohibits sending before checking the tile count. On the merged PR #439 code, the Japanese
translation told readers to refrain from sending after checking. The structural validator
accepted the draft.

The Japanese translation prompt makes the forbidden time window explicit. It gives
separate Japanese phrasing for a prohibition until a prerequisite, a prohibition after
an event, and permission only if a condition is met. It preserves the shared instructions
to retain names and identifiers and avoid adding facts, citations, links, questions, or
commentary. The evaluation separates those meaning checks from production schema acceptance.

## Reproduce the evaluation

Run the same twelve-language translation fixtures with local Qwen3 8B. Supply a fresh output
directory for each command. The private review packet contains the source and generated text.
[Model and setup instructions](ai-01-evaluation.md#evaluate-authoring-across-the-supported-languages)

```sh
pnpm ai:evaluate --multilingual --operation presentation_text --output /tmp/polling-pops-ai-04-translation --include-review
pnpm ai:evaluate --case translation-fidelity-en-ja-after --output /tmp/polling-pops-ai-04-ja-after --include-review
pnpm ai:evaluate --case translation-fidelity-en-ja-only-if --output /tmp/polling-pops-ai-04-ja-only-if --include-review
pnpm ai:evaluate --case translation-fidelity-ja-en-until --output /tmp/polling-pops-ai-04-en-until --include-review
pnpm ai:evaluate --case translation-fidelity-en-ja-mixed --output /tmp/polling-pops-ai-04-ja-mixed --include-review
```

For the twelve-language comparison, check that the first sentence tells the reader to
deliver the card to the shift lead within 15 minutes and keeps the identifier. A statement
that the card will be delivered fails even if the second sentence correctly prohibits
sending before verification. The additional cases check a prohibition after an event,
permission only with approval, an until-prohibition translated from Japanese, and both
timing directions in one passage.

## Local results

The December 14, 2026 runs used the same installed Qwen3 8B model, Ollama version,
and multilingual fixture digest. The baseline ran from the PR #439 revision
`8d35324d`. Each case made one JSON-object request.
[Machine-readable follow-up report](ai-04-qwen3-8b-translation-2026-12-14.json)

| Measure                                                       | PR #439 baseline | Follow-up |
| ------------------------------------------------------------- | ---------------- | --------- |
| Production schema acceptance                                  | 12/12            | 12/12     |
| Check-before-sending requirement preserved in assisted review | 11/12            | 12/12     |
| Added timing and permission cases passed in assisted review   | —                | 4/4       |

The Japanese draft now says `タイルの数を確認するまでカードを送らないでください`,
which asks readers to wait until they check the tile count before sending the card.
It preserves `NL-27`, the shift lead, and the 15-minute deadline. The other drafts
kept the identifier, deadline, and check-before-sending requirement. The probes verified
that the model prohibits comments after a session, permits sharing only with approval,
preserves optional action after a Japanese until-prohibition, and keeps two different
time restrictions in the same passage. An isolated repeat of the Japanese card case
also preserved the timing rule.

Early prompt variants reproduced the original inversion or turned optional sharing into a
request to share. An earlier matrix run also rejected a Dutch response with extra JSON
fields. Its request matched the baseline byte for byte, and the final run accepted the
Dutch response. The final prompt change applies only to Japanese translation.

## Japanese product names and meeting wording

PR #440's local smoke check preserved the person’s name but rendered `Juniper Relay` as
`ジュニパー・レレイ` and “agenda” as `議事録` (minutes). The response passed structural
validation. Reproduce that input and two related cases with the same local model:

```sh
pnpm ai:evaluate --case translation-fidelity-en-ja-named-agenda --output /tmp/polling-pops-ai-04-ja-named-agenda --include-review
pnpm ai:evaluate --case translation-fidelity-en-ja-brand-title --output /tmp/polling-pops-ai-04-ja-brand-title --include-review
pnpm ai:evaluate --case translation-fidelity-en-ja-agenda-and-minutes --output /tmp/polling-pops-ai-04-ja-agenda-and-minutes --include-review
```

Compare the strings `Riley Park`, `Juniper Relay`, and `asterFlow+ Cloud` against the
source, including case, spaces, and punctuation. Check that the first case requests a
review of a planned agenda and the last distinguishes the agenda sent before the meeting
from the minutes to read afterward.

The follow-up used the same Qwen3 8B model digest and Ollama 0.40.22. The three cases
passed structural validation and assisted review. The named-agenda case returned
`Riley ParkにJuniper Relayの議事次第を確認するよう依頼してください。` The title kept
`asterFlow+ Cloud` exactly. The paired case kept the facilitator as the sender, the
agenda before the meeting, and the request to read the minutes afterward.

All 12 translation-matrix cases passed structural validation. The card retained the
check-before-sending rule, and all four timing and permission probes passed assisted
review. One card run still rendered the delivery instruction as a statement, even
though the timing was correct. A stronger imperative prompt turned optional commenting
into a directive in a separate trial. The model infers which text is a name from the
selection. Authors review the wording before applying.

## Japanese delivery command follow-up

The Japanese body-text prompt illustrates a delivery command followed by a prohibition.
The review criterion checks both sentences. To rerun the card separately:

```sh
pnpm ai:evaluate --multilingual --case multilingual-presentation-translate-ja --output /tmp/polling-pops-ai-04-ja-card --include-review
```

In the generated review packet, a direct request such as `届けてください` passes the
delivery-command check. A declaration such as `届けます` fails it even when the
draft passes schema validation. The stricter rubric changes the multilingual fixture
digest. The source passages are identical to the earlier run.

In review of the previous draft prompt, all six card attempts turned the delivery
command into a statement. With the revised body prompt, both CLI card outputs and
four additional repeats preserved the delivery request, 15-minute deadline, and
check-before-sending rule. The 12-language matrix passed schema validation. The same
local model passed all three name and wording probes and all four timing and permission
probes in assisted review.

## Remaining qualification

Add more varied source passages and independent fluent review of permission, negation,
timing, terminology, and recipient roles. The Italian and Portuguese rehearsal examples
still need a more precise shift-lead translation. Qualify hosted providers before
expanding availability.
