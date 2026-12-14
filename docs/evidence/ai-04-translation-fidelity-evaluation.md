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

## Italian and Portuguese shift leads

On the merged PR #441 code, both card translations passed schema validation. The Italian
draft used `caposquadra`, which identifies a team lead. The Portuguese draft used
`líder da turnada`. The revised prompts use `responsabile del turno` and
`responsável pelo turno` for the person responsible for the work shift.

```sh
pnpm ai:evaluate --multilingual --case multilingual-presentation-translate-it --output /tmp/polling-pops-ai-04-it-card --include-review
pnpm ai:evaluate --multilingual --case multilingual-presentation-translate-pt --output /tmp/polling-pops-ai-04-pt-card --include-review
pnpm ai:evaluate --case translation-fidelity-en-it-shift-and-team-leads --output /tmp/polling-pops-ai-04-it-leads --include-review
pnpm ai:evaluate --case translation-fidelity-en-pt-shift-and-team-leads --output /tmp/polling-pops-ai-04-pt-leads --include-review
```

In the card case, check who receives the card, the command to deliver it within 15
minutes, and the prohibition on sending before checking the count. In the paired case,
check that the shift lead receives the incident log and the team lead receives the
equipment checklist. The updated rubric changes the multilingual fixture digest.
The card source passages stay the same.

With the same local Qwen3 8B model on Ollama 0.40.22, both card drafts used the intended
term and preserved the delivery command, identifier, deadline, and timing rule. Both
paired drafts assigned the log and checklist to the intended roles. The Italian
paired draft used `caposquadra` for the team lead, where it fit the source.

All twelve cases passed the production schema in the final matrix. One trial prompt
produced the right Portuguese recipient with extra JSON fields, and the strict
validator rejected that draft. The accepted Portuguese card still uses the English
word `tiles` for the counted pieces. The Japanese agenda-and-minutes case returned
mixed-language wording once and preserved both sentences on an isolated repeat. Its
request matched PR #441 byte for byte. Fluent review remains open.

## Product names and Portuguese output fields

Review found that the Italian role guidance could rename the `Shift Lead` app and
turn a team lead into a shift lead. A Portuguese draft copied `role`, `operation`,
and `targetLanguage` from its request, causing strict validation to reject it.

The Italian prompt now preserves app names verbatim and distinguishes the two job
roles. The Portuguese prompt requires only the `text` field. The qualified direct
local Ollama route also requests a strict schema derived from the existing validator.
Hosted and registry-managed configurations continue to use JSON-object mode with
the same validation.

```sh
pnpm ai:evaluate --case translation-fidelity-en-it-shift-lead-app --output /tmp/polling-pops-ai-04-it-shift-lead-app --include-review
pnpm ai:evaluate --case translation-fidelity-it-pt-shift-and-team-leads --output /tmp/polling-pops-ai-04-it-pt-leads --include-review
```

Local Qwen3 8B preserved the app name and the team lead as the log recipient in
all four Italian runs, including the review's seed. All four Portuguese schema
runs returned only `text` and kept the log and checklist assigned to their source
recipients. A Portuguese JSON-object run with the same seed also passed with the
new prompt. The earlier card, paired-role, name, wording, timing, and permission
probes still passed their relevant checks.

The full matrix accepted 11 of 12 outputs on the first pass. Spanish echoed
request fields despite a byte-identical request to PR #441. The isolated
Spanish rerun passed.

## Spanish output fields

The merged PR #442 prompt still allowed Qwen3 8B to echo `role`, `operation`, and
`targetLanguage` when translating the card to Spanish. The strict validator rejected
those responses. Spanish translations now share the Portuguese instruction to return
only `text`. The qualified local Ollama route requests the same one-field schema for
both languages. Providers configured for JSON-object mode receive the instruction and
use the existing strict validator.

```sh
pnpm ai:evaluate --multilingual --case multilingual-presentation-translate-es --output /tmp/polling-pops-ai-04-es-card --include-review
```

Check that the response contains only `text` and that the translation retains the
command, shift lead, `NL-27`, 15-minute deadline, and check-before-sending rule.

On Qwen3 8B with Ollama 0.40.22, one of six baseline runs echoed the request fields.
The matrix and five additional Spanish runs using JSON Schema all returned only
`text`. Two local JSON-object runs also returned only `text`. All eight accepted
drafts preserved the card instruction and timing rule. The Spanish wording kept
the English word `tiles`.

The twelve-language matrix passed first-pass schema validation, and all eleven
focused translation probes passed assisted review.

## Remaining qualification

Add more varied source passages and independent fluent review of permission, negation,
timing, terminology, and recipient roles. Qualify hosted providers before expanding
availability.
