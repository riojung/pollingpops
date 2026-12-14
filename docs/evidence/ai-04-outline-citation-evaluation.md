# AI-04 exact citations in localized Presentation outlines

In the [PR #438 evaluation](ai-04-structured-authoring-evaluation.md), the Spanish and
Japanese outline drafts failed exact citation validation after the model translated the
source excerpts. Ten of the twelve outline drafts passed production validation.

The direct local Qwen3 8B path for an explicit output language now asks the model to select
numbered outline excerpts. Polling Pops resolves each selected reference to its original
line and verbatim wording. Long lines are split into bounded excerpts at word boundaries
where possible so a slide can cite complete values and text from later in the line. The proposal
validator checks the slide count, the requested writing system, and every excerpt against the
original outline.

Run the outline subset of the existing multilingual evaluation to compare the same twelve
fixtures and model. Each case makes one generation attempt and writes the outcome and
request metadata to the report. This subset measures outline behavior.
[Reproduction steps](ai-01-evaluation.md#evaluate-authoring-across-the-supported-languages)

## First-pass results

The December 13, 2026 run used the same Ollama version, Qwen3 8B model digest, and outline
fixtures as the PR #438 baseline. The model was unloaded at preflight. All twelve requests
returned HTTP 200 and passed production validation, up from ten in the baseline. Each
language produced three slides. All 36 citations matched their original English lines
verbatim, including all three in each of the Spanish and Japanese drafts.
[Machine-readable report](ai-04-qwen3-8b-outline-citations-2026-12-13.json)

## Remaining qualification

The Spanish and Japanese drafts followed the preparation, practice, and review sequence.
The Japanese draft retained the English term “tally card.” Broader fixtures and independent
fluent reviewers are needed to check natural phrasing and whether the chosen excerpt
supports each slide's claims. Hosted-provider qualification remains open.
