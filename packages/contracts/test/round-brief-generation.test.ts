import { describe, expect, it } from "vitest";
import {
  ApplyRoundQuestionProposalSchema,
  RoundBriefGenerationRequestSchema,
  RoundBriefGenerationResponseSchema,
  RoundBriefGenerationSchema,
  RoundBriefInputsSchema,
  CreateRoundBriefJobSchema,
  RoundBriefJobSchema,
  RoundQuestionProposalSchema,
  RoundQuestionRevisionSchema,
  reviseRoundQuestionProposal,
  roundBriefCatalogRefs,
  roundBriefExcerptLimits,
  roundBriefGenerationMatchesInput,
  selectRoundQuestionProposalDraft,
} from "../src/index";

const excerpt = { id: "page-2", locator: "Page 2", text: "  The valve opens at dawn.\n" };
const request = { prompt: "Draft a safety Round", language: "en-CA", excerpts: [excerpt] };
const brief = {
  title: "Safety",
  audience: "New operators",
  durationMinutes: 15,
  language: "en-CA",
  style: "Discussion",
  objective: "Review startup timing",
  assumptions: ["Participants have read the handout."],
};
const receipt = `1796400000000.${"a".repeat(64)}`;
const jobId = "b7563102-dbe4-4262-88c2-83d29c984472";
const questionIds = [
  "58d3344a-557e-4115-a668-70131688f718",
  "e3e1f455-640a-45af-8634-47cf92be8262",
  "59287006-2c86-4cd4-9fd9-1b06b6a3505d",
  "a4b6543c-e2d1-4d56-a175-05fc220fa2c5",
];
const proposal = {
  draft: {
    title: brief.title,
    questions: [
      "When does the valve open?",
      "What is the first startup step?",
      "Before dawn, should you expect the valve to be open?",
      "Your shift starts at sunrise. What is the valve doing as you arrive?",
    ].map((prompt, index) => ({
      id: questionIds[index]!,
      type: "single_select",
      prompt,
      purpose: index === 2 ? "diagnostic" : "practice",
      delivery: index === 3 ? "recheck" : "main",
      confidence: "off",
      conceptKeys: index >= 2 ? ["valve.startup"] : [],
      linkedRecheckQuestionId: index === 2 ? questionIds[3]! : null,
      timeLimitSeconds: 20,
      basePoints: 1_000,
      explanation: "Use dawn as the cutoff for valve operation.",
      mediaId: null,
      mediaAlt: null,
      choices: [
        { id: "8dcce819-e00e-4eef-988b-4bc1a803560c", label: "At dawn", isCorrect: true },
        {
          id: "7327619a-c52d-4f3a-a3c8-f1e68da2eb4b",
          label: "Before dawn",
          isCorrect: false,
          feedback: "The valve stays closed until dawn.",
        },
      ],
    })),
  },
  intervention: { title: "Check the timing", body: "Use dawn as the startup marker." },
  citations: questionIds.map((questionId) => ({
    questionId,
    sourceId: excerpt.id,
    quote: excerpt.text,
  })),
};

describe("Round brief generation contracts", () => {
  it("preserves approved excerpt bytes and permits turns without excerpts", () => {
    expect(RoundBriefGenerationRequestSchema.parse(request)).toEqual(request);
    expect(RoundBriefGenerationRequestSchema.parse({ ...request, excerpts: [] }).excerpts).toEqual(
      [],
    );
  });

  it("rejects extra context, empty text and ambiguous excerpt IDs", () => {
    for (const candidate of [
      { ...request, history: ["Earlier prompt"] },
      { ...request, excerpts: [{ ...excerpt, sourceName: "private.pdf" }] },
      { ...request, excerpts: [{ ...excerpt, text: " " }] },
      {
        ...request,
        excerpts: [{ ...excerpt, text: "x".repeat(1 + roundBriefExcerptLimits.sectionCharacters) }],
      },
      { ...request, excerpts: [excerpt, { ...excerpt, locator: "Page 3" }] },
      {
        ...request,
        excerpts: Array.from({ length: 1 + roundBriefExcerptLimits.selectedSections }, (_, id) => ({
          ...excerpt,
          id: String(id),
        })),
      },
    ]) {
      expect(RoundBriefGenerationRequestSchema.safeParse(candidate).success).toBe(false);
    }
  });

  it("submits only reviewed Library Round and starter references", () => {
    const round = { id: jobId, revision: 2, digest: "a".repeat(64) };
    const starter = {
      id: "feedback-skills",
      locale: "fr-FR",
      contentVersion: "launch-collection-v3",
      digest: "b".repeat(64),
    };
    const inputs = RoundBriefInputsSchema.parse({
      round: { ref: round, title: "Round title", description: "Source notes" },
      starter: { ref: starter, title: "Starter title", description: "Planning notes" },
    });
    const catalog = { round, starter };
    expect(roundBriefCatalogRefs()).toBeUndefined();
    expect(roundBriefCatalogRefs(inputs)).toEqual(catalog);
    expect(roundBriefCatalogRefs({ starter: inputs.starter })).toStrictEqual({ starter });
    expect(roundBriefCatalogRefs({ round: inputs.round })).toStrictEqual({ round });
    expect(RoundBriefGenerationRequestSchema.parse({ ...request, catalog })).toEqual({
      ...request,
      catalog,
    });
    expect(CreateRoundBriefJobSchema.parse({ ...request, catalog, requestId: jobId })).toEqual({
      ...request,
      catalog,
      requestId: jobId,
    });
    for (const invalid of [
      {},
      inputs,
      { round: { ...round, title: inputs.round?.title } },
      { round: { ...round, digest: "short" } },
      { starter: { ...starter, locale: "unknown" } },
      { starter: { ...starter, audience: "Private planning notes" } },
      { ...catalog, workspaceId: jobId },
    ]) {
      expect(
        RoundBriefGenerationRequestSchema.safeParse({ ...request, catalog: invalid }).success,
      ).toBe(false);
    }
  });

  it("admits one bounded previous turn and rejects unreviewed history fields", () => {
    const history = { prompt: request.prompt, brief, receipt };
    const revision = { ...request, prompt: "Make it shorter", history };
    expect(RoundBriefGenerationRequestSchema.parse(revision)).toEqual(revision);
    for (const invalid of [
      { ...history, summary: [] },
      { ...history, prompt: "z".repeat(2_001) },
      { ...history, receipt: "unbound" },
      { prompt: history.prompt, brief },
      [history, history],
    ]) {
      expect(
        RoundBriefGenerationRequestSchema.safeParse({ ...revision, history: invalid }).success,
      ).toBe(false);
    }
  });

  it("keeps transport-only history receipts separate from model output", () => {
    const modelOutput = { brief, summary: [] };
    const response = { ...modelOutput, historyReceipt: receipt };
    expect(RoundBriefGenerationSchema.safeParse(response).success).toBe(false);
    expect(RoundBriefGenerationResponseSchema.parse(response)).toEqual(response);
    expect(RoundBriefGenerationResponseSchema.parse(modelOutput)).toEqual(modelOutput);
  });

  it("accepts a keyed job admission and keeps private inputs out of status responses", () => {
    const admission = {
      ...request,
      requestId: jobId,
      history: { prompt: "Prior prompt", brief, receipt },
    };
    expect(CreateRoundBriefJobSchema.parse(admission)).toEqual(admission);
    expect(CreateRoundBriefJobSchema.safeParse(request).success).toBe(false);
    expect(RoundBriefGenerationRequestSchema.safeParse(admission).success).toBe(false);
    const pending = { id: jobId, status: "pending", expiresAt: "2026-12-04T20:00:00.000Z" };
    const result = { brief, summary: [], historyReceipt: receipt };
    expect(RoundBriefJobSchema.parse(pending)).toEqual(pending);
    expect(RoundBriefJobSchema.safeParse({ ...pending, prompt: request.prompt }).success).toBe(
      false,
    );
    expect(RoundBriefJobSchema.safeParse({ ...pending, result }).success).toBe(false);
    expect(RoundBriefJobSchema.safeParse({ ...pending, status: "ready" }).success).toBe(false);
    expect(RoundBriefJobSchema.parse({ ...pending, status: "ready", result }).result).toEqual(
      result,
    );
    expect(
      RoundBriefJobSchema.safeParse({
        ...pending,
        status: "failed",
        errorCode: "ROUND_BRIEF_HISTORY_STALE",
      }).success,
    ).toBe(true);
    expect(
      RoundBriefJobSchema.parse({
        ...pending,
        status: "failed",
        errorCode: "ROUND_BRIEF_CATALOG_STALE",
      }).errorCode,
    ).toBe("ROUND_BRIEF_CATALOG_STALE");
    expect(RoundBriefJobSchema.safeParse({ ...pending, status: "canceled", result }).success).toBe(
      false,
    );
  });

  it("requires a nonempty exact quote for every cited summary point", () => {
    const point = {
      text: "The excerpt gives a startup time.",
      citations: [{ sourceId: excerpt.id, quote: excerpt.text }],
    };
    expect(RoundBriefGenerationSchema.parse({ brief, summary: [point] }).summary).toEqual([point]);
    expect(
      RoundBriefGenerationSchema.safeParse({ brief, summary: [{ ...point, citations: [] }] })
        .success,
    ).toBe(false);
    expect(
      RoundBriefGenerationSchema.safeParse({
        brief,
        summary: [{ ...point, citations: [{ sourceId: excerpt.id, quote: "\n " }] }],
      }).success,
    ).toBe(false);
  });

  it("admits an approved brief and returns the proposed questions through ready jobs", () => {
    const approved = { ...request, questionBrief: brief };
    expect(RoundBriefGenerationRequestSchema.parse(approved)).toEqual(approved);
    expect(CreateRoundBriefJobSchema.parse({ ...approved, requestId: jobId })).toEqual({
      ...approved,
      requestId: jobId,
    });
    const result = RoundBriefGenerationResponseSchema.parse({ brief, summary: [], proposal });
    expect(result.proposal?.draft.questions).toEqual(proposal.draft.questions);
    expect(result.proposal?.citations).toEqual(proposal.citations);
    expect(
      RoundBriefJobSchema.parse({
        id: jobId,
        status: "ready",
        expiresAt: "2026-12-04T20:00:00.000Z",
        result,
      }).result,
    ).toEqual(result);
  });

  it("admits and accepts a rewrite only for the approved brief and one target question", () => {
    const questionRewrite = {
      parentJobId: jobId,
      proposalRevision: "a".repeat(64),
      questionId: questionIds[2]!,
    };
    const questionRevision = {
      questionId: questionRewrite.questionId,
      prompt: "At what time does the valve first open?",
      explanation: "Dawn marks the start of valve operation.",
      choices: [
        { label: "Dawn", isCorrect: true, feedback: "This is the cutoff." },
        { label: "Midday", isCorrect: false, feedback: "The valve is already open at midday." },
        { label: "Midnight", isCorrect: false, feedback: "It remains closed overnight." },
      ],
    };
    const payload = {
      ...request,
      requestId: jobId,
      questionBrief: brief,
      questionRewrite: { ...questionRewrite, currentRevision: questionRevision },
    };
    const admission = CreateRoundBriefJobSchema.parse(payload);
    expect(admission).toEqual(payload);
    expect(
      CreateRoundBriefJobSchema.safeParse({
        ...admission,
        questionRewrite: { ...questionRewrite, otherQuestionIds: questionIds },
      }).success,
    ).toBe(false);
    const result = RoundBriefGenerationSchema.parse({
      brief,
      summary: [],
      questionRewrite: questionRevision,
    });
    expect(
      RoundBriefJobSchema.parse({
        id: jobId,
        status: "ready",
        expiresAt: "2026-12-04T20:00:00.000Z",
        result,
      }).result,
    ).toEqual(result);
    expect(roundBriefGenerationMatchesInput(result, admission)).toBe(true);
    expect(
      roundBriefGenerationMatchesInput(result, { ...admission, questionRewrite: undefined }),
    ).toBe(false);
    for (const invalid of [
      { ...result, questionRewrite: { ...questionRevision, questionId: questionIds[0]! } },
      { ...result, brief: { ...result.brief, objective: "Altered objective" } },
      { ...result, questionRewrite: undefined },
      { ...result, proposal: RoundQuestionProposalSchema.parse(proposal) },
      {
        ...result,
        summary: [
          {
            text: "The valve opens at dawn.",
            citations: [{ sourceId: excerpt.id, quote: "at dawn" }],
          },
        ],
      },
    ]) {
      expect(roundBriefGenerationMatchesInput(invalid, admission)).toBe(false);
    }
  });

  it("requires four scored practice and recovery checkpoints with usable keys and feedback", () => {
    const invalidChanges: Array<(candidate: typeof proposal) => void> = [
      ({ draft }) => {
        draft.questions.pop();
      },
      ({ draft }) => {
        draft.questions[0]!.purpose = "diagnostic";
      },
      ({ draft }) => {
        draft.questions[2]!.purpose = "practice";
      },
      ({ draft }) => {
        draft.questions[3]!.purpose = "opinion";
      },
      ({ draft }) => {
        draft.questions[0]!.basePoints = 0;
      },
      ({ draft }) => {
        draft.questions[2]!.linkedRecheckQuestionId = null;
      },
      ({ draft }) => {
        draft.questions[3]!.delivery = "main";
      },
      ({ draft }) => {
        draft.questions[3]!.conceptKeys = ["different.concept"];
      },
      ({ draft }) => {
        draft.questions[0]!.type = "true_false";
      },
      ({ draft }) => {
        draft.questions[0]!.choices[1]!.isCorrect = true;
      },
      ({ draft }) => {
        draft.questions[0]!.choices[1]!.label = " aT    DaWn ";
      },
      ({ draft }) => {
        draft.questions[0]!.choices[1]!.feedback = " ";
      },
      ({ draft }) => {
        draft.questions[1]!.explanation = "";
      },
      ({ draft }) => {
        Object.assign(draft.questions[1]!, { confidence: undefined });
      },
      ({ draft }) => {
        draft.questions[3]!.prompt = "BEFORE DAWN, should you expect the valve to    be open ？";
      },
      ({ draft }) => {
        draft.questions[0]!.prompt = draft.questions[1]!.prompt;
      },
      ({ draft }) => {
        Object.assign(draft.questions[0]!, { mediaId: jobId, mediaAlt: "Image" });
      },
      ({ draft }) => {
        Object.assign(draft.questions[0]!, {
          sourceCitations: [
            {
              sourceName: "Unapproved",
              sourceDigest: "a".repeat(64),
              locator: "One",
              excerpt: "Text",
            },
          ],
        });
      },
      ({ intervention }) => {
        intervention.title = " ";
      },
      ({ intervention }) => {
        intervention.body = "x".repeat(1_000);
      },
      ({ citations }) => {
        citations[0]!.questionId = jobId;
      },
      ({ citations }) => {
        citations.push(citations[0]!);
      },
      ({ citations }) => {
        citations[0]!.quote = "x".repeat(181);
      },
    ];
    const result = { brief, summary: [], proposal };
    expect(RoundBriefGenerationSchema.safeParse(result).success).toBe(true);
    for (const change of invalidChanges) {
      const candidate = structuredClone(proposal);
      change(candidate);
      expect(RoundBriefGenerationSchema.safeParse({ ...result, proposal: candidate }).success).toBe(
        false,
      );
    }
  });

  it("preserves mathematical notation when comparing prompts and choices", () => {
    const candidate = structuredClone(proposal);
    const { questions } = candidate.draft;
    questions[2]!.prompt = "Calculate 1/2.";
    questions[3]!.prompt = "Calculate 12.";
    questions[0]!.choices[0]!.label = "-2";
    questions[0]!.choices[1]!.label = "2";
    expect(
      RoundBriefGenerationSchema.safeParse({ brief, summary: [], proposal: candidate }).success,
    ).toBe(true);
  });

  it.each([
    ["3²", "32"],
    ["3!", "3"],
    ["3 !", "3"],
    ["3.", "3"],
  ])("keeps %s distinct from %s in proposals", (first, second) => {
    const candidate = structuredClone(proposal);
    const { questions } = candidate.draft;
    questions[2]!.prompt = `Evaluate ${first}`;
    questions[3]!.prompt = `Evaluate ${second}`;
    questions[0]!.choices[0]!.label = first;
    questions[0]!.choices[1]!.label = second;

    const result = RoundBriefGenerationSchema.parse({ brief, summary: [], proposal: candidate });

    expect(result.proposal?.draft.questions).toEqual(questions);
  });

  it("rejects canonically equivalent prompts and choices with cosmetic differences", () => {
    const candidate = structuredClone(proposal);
    const { questions } = candidate.draft;
    questions[2]!.prompt = "Is the café open?";
    questions[3]!.prompt = " IS THE CAFE\u0301    OPEN ？ ";
    questions[0]!.choices[0]!.label = "Le café";
    questions[0]!.choices[1]!.label = "  LE   CAFE\u0301 ";

    const result = RoundBriefGenerationSchema.safeParse({
      brief,
      summary: [],
      proposal: candidate,
    });

    expect(result.error?.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ["proposal", "draft", "questions", 3, "prompt"] }),
        expect.objectContaining({
          path: ["proposal", "draft", "questions", 0, "choices", 1, "label"],
        }),
      ]),
    );
  });

  it("accepts a proposal only for the approved brief and its current exact excerpts", () => {
    const approved = RoundBriefGenerationRequestSchema.parse({ ...request, questionBrief: brief });
    const ordinary = RoundBriefGenerationRequestSchema.parse(request);
    const result = RoundBriefGenerationSchema.parse({ brief, summary: [], proposal });
    expect(roundBriefGenerationMatchesInput(result, approved)).toBe(true);
    const { title, ...restOfBrief } = approved.questionBrief!;
    expect(
      roundBriefGenerationMatchesInput(result, {
        ...approved,
        questionBrief: { ...restOfBrief, title },
      }),
    ).toBe(true);
    expect(roundBriefGenerationMatchesInput(result, ordinary)).toBe(false);
    expect(roundBriefGenerationMatchesInput({ ...result, proposal: undefined }, approved)).toBe(
      false,
    );
    expect(
      roundBriefGenerationMatchesInput(
        { ...result, brief: { ...result.brief, audience: "Inspectors" } },
        approved,
      ),
    ).toBe(false);
    expect(roundBriefGenerationMatchesInput(result, { ...approved, language: "fr-FR" })).toBe(
      false,
    );
    expect(
      roundBriefGenerationMatchesInput(result, {
        ...approved,
        excerpts: [{ ...excerpt, text: excerpt.text.trim() }],
      }),
    ).toBe(false);
    expect(
      roundBriefGenerationMatchesInput(result, {
        ...approved,
        excerpts: [{ ...excerpt, id: "unapproved" }],
      }),
    ).toBe(false);
    expect(roundBriefGenerationMatchesInput(result, { ...approved, excerpts: [] })).toBe(false);

    const verbatimQuotes = {
      ...result.proposal!,
      citations: result.proposal!.citations.map((citation) => ({
        ...citation,
        quote: "  The valve opens",
      })),
    };
    expect(
      roundBriefGenerationMatchesInput({ ...result, proposal: verbatimQuotes }, approved),
    ).toBe(true);
    expect(
      roundBriefGenerationMatchesInput(
        { ...result, proposal: verbatimQuotes },
        {
          ...approved,
          excerpts: [{ ...excerpt, text: excerpt.text.trim() }],
        },
      ),
    ).toBe(false);

    const partial = {
      ...result,
      proposal: { ...result.proposal!, citations: result.proposal!.citations.slice(1) },
    };
    expect(roundBriefGenerationMatchesInput(partial, approved)).toBe(false);
    const uncited = { ...result, proposal: { ...result.proposal!, citations: [] } };
    expect(roundBriefGenerationMatchesInput(uncited, approved)).toBe(false);
    expect(roundBriefGenerationMatchesInput(uncited, { ...approved, excerpts: [] })).toBe(true);

    const summary = [
      { text: "The valve opens at dawn.", citations: [{ sourceId: excerpt.id, quote: "at dawn" }] },
    ];
    expect(roundBriefGenerationMatchesInput({ ...result, summary }, approved)).toBe(false);
    expect(roundBriefGenerationMatchesInput({ brief: result.brief, summary }, ordinary)).toBe(true);
  });
});

describe("Round question revisions", () => {
  const apply = { requestId: jobId, proposalRevision: "a".repeat(64), questionIds };
  const original = RoundQuestionProposalSchema.parse(proposal);
  const diagnostic = original.draft.questions[2]!;
  const recheck = original.draft.questions[3]!;
  const source = {
    ...original,
    draft: {
      ...original.draft,
      questions: original.draft.questions.map((question) => ({
        ...question,
        choices: [
          ...question.choices,
          { id: jobId, label: "After dawn", isCorrect: false, feedback: "Too late." },
        ],
      })),
    },
  };
  const revision = {
    questionId: diagnostic.id,
    prompt: "  When should the valve start opening? 🔍  ",
    explanation: "  It starts opening at sunrise.  ",
    choices: [
      { label: "Midnight", isCorrect: false, feedback: "Midnight is too early." },
      { label: "  Sunrise  ", isCorrect: true, feedback: "  The manual specifies sunrise.  " },
      { label: "Midday", isCorrect: false, feedback: "Midday is too late." },
    ],
  };

  it("accepts only selected question image references with usable alt text", () => {
    const image = { questionId: diagnostic.id, mediaId: jobId, mediaAlt: "  A valve diagram  " };
    expect(ApplyRoundQuestionProposalSchema.parse({ ...apply, questionImages: [image] })).toEqual({
      ...apply,
      questionImages: [{ ...image, mediaAlt: "A valve diagram" }],
    });
    for (const questionImages of [
      [image, image],
      [{ ...image, questionId: jobId }],
      [{ ...image, mediaId: "https://example.com/image.png" }],
      [{ ...image, downloadUrl: "https://example.com/image.png" }],
      ...["   ", "x".repeat(301), "image\u0000"].map((mediaAlt) => [{ ...image, mediaAlt }]),
    ]) {
      expect(ApplyRoundQuestionProposalSchema.safeParse({ ...apply, questionImages }).success).toBe(
        false,
      );
    }
    const draft = selectRoundQuestionProposalDraft(original, questionIds, "spark", [image]);
    expect(draft?.questions[2]).toEqual({
      ...diagnostic,
      mediaId: jobId,
      mediaAlt: "A valve diagram",
    });
    expect(draft?.experiencePreset).toEqual({ id: "spark", version: 1 });
    expect(RoundQuestionProposalSchema.safeParse({ ...original, draft }).success).toBe(false);
    expect(original.draft.questions[2]!.mediaId).toBeNull();
  });

  it("accepts legacy Apply payloads and bounds edits to selected questions", () => {
    expect(ApplyRoundQuestionProposalSchema.parse(apply)).toEqual(apply);
    expect(ApplyRoundQuestionProposalSchema.parse({ ...apply, questionRevisions: [] })).toEqual({
      ...apply,
      questionRevisions: [],
    });
    expect(
      ApplyRoundQuestionProposalSchema.safeParse({ ...apply, questionRevisions: [revision] })
        .success,
    ).toBe(true);
    for (const questionRevisions of [
      [revision, revision],
      [{ ...revision, questionId: jobId }],
      [...questionIds.map((questionId) => ({ ...revision, questionId })), revision],
    ]) {
      expect(
        ApplyRoundQuestionProposalSchema.safeParse({ ...apply, questionRevisions }).success,
      ).toBe(false);
    }
  });

  it("admits only complete, bounded editable fields", () => {
    for (const candidate of [
      { ...revision, confidence: "optional" },
      { ...revision, prompt: "p".repeat(221) },
      { ...revision, explanation: "e".repeat(221) },
      { ...revision, choices: revision.choices.slice(0, 1) },
      { ...revision, choices: [...revision.choices, ...revision.choices.slice(0, 2)] },
      ...[
        { id: jobId },
        { label: "l".repeat(101) },
        { feedback: "f".repeat(151) },
        { feedback: "   " },
      ].map((change) => ({
        ...revision,
        choices: revision.choices.map((choice) =>
          choice.isCorrect ? { ...choice, ...change } : choice,
        ),
      })),
    ]) {
      expect(RoundQuestionRevisionSchema.safeParse(candidate).success).toBe(false);
    }
  });

  it("uses two or four choices only when the current question has that count", () => {
    const twoChoices = {
      ...revision,
      choices: [
        { label: "Sunrise", isCorrect: true, feedback: "The manual specifies sunrise." },
        { label: "Midday", isCorrect: false, feedback: "Midday is too late." },
      ],
    };
    const fourChoices = {
      ...revision,
      choices: [...revision.choices, { label: "Dusk", isCorrect: false, feedback: "Too late." }],
    };
    expect(RoundQuestionRevisionSchema.safeParse(twoChoices).success).toBe(true);
    expect(RoundQuestionRevisionSchema.safeParse(fourChoices).success).toBe(true);
    expect(reviseRoundQuestionProposal(original, [twoChoices])).not.toBeNull();
    expect(reviseRoundQuestionProposal(source, [fourChoices])).toBeNull();
  });

  it("revises one question in place while retaining original IDs, linkage and source evidence", () => {
    const snapshot = structuredClone(source);
    const result = reviseRoundQuestionProposal(source, [revision]);
    const previouslyProposed = source.draft.questions[2]!;
    expect(result).toEqual({
      ...snapshot,
      draft: {
        ...snapshot.draft,
        questions: snapshot.draft.questions.map((question) =>
          question.id === diagnostic.id
            ? {
                ...previouslyProposed,
                prompt: revision.prompt.trim(),
                explanation: revision.explanation.trim(),
                choices: previouslyProposed.choices.map((choice, index) => ({
                  ...choice,
                  ...revision.choices[index]!,
                  label: revision.choices[index]!.label.trim(),
                  feedback: revision.choices[index]!.feedback.trim(),
                })),
              }
            : question,
        ),
      },
    });
    expect(source).toEqual(snapshot);
    expect(reviseRoundQuestionProposal(original, [])).toEqual(original);
    expect(reviseRoundQuestionProposal(original, [revision])).toBeNull();
  });

  it("retains exact private review evidence outside the saved Round content", () => {
    const { intervention } = source;
    if (!intervention) throw new Error("Expected a linked proposal with an intervention");

    const proposal = {
      ...source,
      citations: [{ ...source.citations[0]!, quote: "Private excerpt \uD800" }],
      intervention: { ...intervention, body: "Private note \u0000" },
    };
    expect(reviseRoundQuestionProposal(proposal, [revision])).toMatchObject({
      citations: proposal.citations,
      intervention: proposal.intervention,
    });
  });

  it("rejects invalid revisions against the full proposal", () => {
    const duplicateLabels = revision.choices.map((choice, index) => ({
      ...choice,
      label: index === 1 ? "MIDNIGHT" : choice.label,
    }));
    const missingKey = revision.choices.map((choice) => ({ ...choice, isCorrect: false }));
    for (const revisions of [
      [{ ...revision, prompt: `${recheck.prompt.toUpperCase().slice(0, -1)} ？` }],
      [{ ...revision, choices: duplicateLabels }],
      [{ ...revision, choices: missingKey }],
      [{ ...revision, questionId: jobId }],
      [revision, revision],
      ...["\u0000", "\uD800", "\uDFFF"].map((unsafe) => [
        { ...revision, explanation: `Unsafe ${unsafe} text` },
      ]),
    ]) {
      expect(reviseRoundQuestionProposal(source, revisions)).toBeNull();
    }
  });
});
