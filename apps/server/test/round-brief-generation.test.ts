import { afterEach, describe, expect, it, vi } from "vitest";
import {
  requestRoundBriefOutput,
  roundBriefContextViolation,
  roundBriefProviderInput,
  validateRoundBriefOutput,
} from "../src/round-brief-generation.js";

const provider = {
  endpoint: "http://127.0.0.1:11434/v1/chat/completions",
  apiKey: undefined,
  modelName: "qwen3:8b",
  providerName: "ollama",
};

const approved = {
  prompt: "Plan a seven-minute Round about comparing fractions.",
  language: "en-CA" as const,
  excerpts: [
    {
      id: "page-1",
      locator: "page 1",
      text: "Fractions refer to the same whole.\n  Compare them with fraction strips.",
    },
    {
      id: "page-2",
      locator: "page 2",
      text: "An equal number of pieces makes direct comparison easier.",
    },
  ],
};

const brief = {
  title: "Comparing Fractions",
  audience: "Grade 5 students",
  durationMinutes: 7,
  language: "en-CA" as const,
  style: "Hands-on",
  objective: "Compare fractions using strips.",
  assumptions: ["Students can name the numerator and denominator."],
};

const citation = {
  sourceId: approved.excerpts[0]!.id,
  quote: "same whole.\n  Compare them",
};

const point = { text: "Use fraction strips to compare fractions.", citations: [citation] };

async function generateRoundBrief(...args: Parameters<typeof requestRoundBriefOutput>) {
  return validateRoundBriefOutput(await requestRoundBriefOutput(...args), args[1]);
}

function respondWith(output: unknown) {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      done: true,
      message: { content: JSON.stringify(output) },
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

afterEach(() => vi.unstubAllGlobals());

describe("Round brief generation", () => {
  it("sends and validates an extended prompt-only Presentation within the existing token limit", async () => {
    const turn = {
      prompt: brief.objective,
      language: brief.language,
      presentationBrief: brief,
      presentationLength: "extended" as const,
      presentationInteractions: true as const,
      briefOnly: true as const,
      excerpts: [],
    };
    const input = roundBriefProviderInput(turn);
    const slides = Array.from({ length: 6 }, (_, index) => ({
      title: `Compare strip ${index + 1}`,
      body: "Check that the wholes are the same size.",
      speakerNotes: "Invite an explanation.",
      ...(index === 5 && {
        interaction: { prompt: "Which approach would you try?", choices: ["Draw", "Measure"] },
      }),
    }));
    const fetcher = respondWith({ slides });
    const raw = await requestRoundBriefOutput(provider, input);
    const sent = JSON.parse(String(fetcher.mock.calls[0]![1]?.body));
    expect(sent.format.properties.slides).toMatchObject({ minItems: 4, maxItems: 6 });
    expect(sent.messages[0].content).toContain("4 to 6");
    expect(sent.messages[0].content).not.toContain("up to three");
    expect(sent.messages[0].content).toContain("two brief bullet lines separated by newlines");
    expect(sent.messages[0].content).not.toContain("two or three short bullet lines");
    expect(sent.options.num_predict).toBe(2_048);
    expect(
      validateRoundBriefOutput(raw, input, undefined, provider).presentationProposal,
    ).toMatchObject({
      basis: "reviewed-brief",
      slides: slides.map((slide) => ({ ...slide, citations: [] })),
    });
    expect(() =>
      validateRoundBriefOutput({ slides: slides.slice(0, 3) }, input, undefined, provider),
    ).toThrow("invalid_response");
    expect(() =>
      validateRoundBriefOutput({ slides: [...slides, slides[0]] }, input, undefined, provider),
    ).toThrow("invalid_response");
    expect(() =>
      validateRoundBriefOutput(
        raw,
        { ...input, presentationLength: undefined },
        undefined,
        provider,
      ),
    ).toThrow("invalid_response");
  });

  it("keeps the exact approved data and single-chart limit in an extended sourced Presentation", () => {
    const chartExcerpt = {
      id: "comparison",
      locator: "page 3",
      text: "Task | Seconds\nSorting | 20\nChecking | 30",
    };
    const input = {
      prompt: brief.objective,
      language: brief.language,
      presentationBrief: brief,
      presentationLength: "extended" as const,
      presentationChartSourceIds: [chartExcerpt.id],
      excerpts: [chartExcerpt],
    };
    const textSlide = {
      title: "Compare marked times",
      body: "Review the two task times.",
      speakerNotes: "Discuss each task.",
      citations: [{ sourceId: chartExcerpt.id, quote: "Sorting | 20" }],
      chartSourceId: null,
    };
    const chartSlide = { ...textSlide, chartSourceId: chartExcerpt.id };
    const slides = [textSlide, textSlide, textSlide, chartSlide];
    const result = validateRoundBriefOutput({ slides }, input, undefined, provider);
    expect(result.presentationProposal?.slides[3]?.chart).toEqual({
      sourceId: chartExcerpt.id,
      locator: chartExcerpt.locator,
      quote: chartExcerpt.text,
    });
    expect(() =>
      validateRoundBriefOutput({ slides: [...slides, chartSlide] }, input, undefined, provider),
    ).toThrow("invalid_response");
  });

  it("retains a structured draft recommendation and explicit follow-up from the planning turn", async () => {
    const creationIntent = {
      format: "presentation",
      followUpSurvey: "Find out which product improvements facilitators want.",
    };
    const fetcher = respondWith({ brief, summary: [], creationIntent });
    const input = {
      ...approved,
      prompt: "Build a deck on using Polling Pops, followed by a survey on improvements.",
      excerpts: [],
    };
    await expect(generateRoundBrief(provider, input)).resolves.toMatchObject({ creationIntent });
    const sent = JSON.parse(String(fetcher.mock.calls[0]![1]?.body));
    expect(sent.format.properties.creationIntent.properties.format.enum).toEqual([
      "round",
      "presentation",
      "survey",
      "board",
    ]);
    expect(sent.messages[0].content).toContain("concise subject title");
  });

  it.each([{ choiceCounts: [2] }, { choiceCounts: [2, 4] }])(
    "generates standalone template questions with $choiceCounts choices in order",
    async ({ choiceCounts }) => {
      const ref = {
        id: "c4937af8-2c1c-4709-8068-bf60bc829b45",
        mode: "structure" as const,
        digest: "c".repeat(64),
      };
      const structure = choiceCounts.map((choiceCount, index) => ({
        delivery: "main" as const,
        purpose: index === 0 ? ("diagnostic" as const) : ("practice" as const),
        timeLimitSeconds: 15 + index * 10,
        basePoints: 200 + index * 100,
        confidence: "optional" as const,
        choiceCount,
      }));
      const input = {
        prompt: brief.objective,
        language: brief.language,
        questionBrief: brief,
        excerpts: [],
        catalog: { privateTemplate: ref },
        resolvedCatalog: { privateTemplate: { ref, title: "Private template wording", structure } },
      };
      const raw = {
        questions: choiceCounts.map((count, index) => ({
          prompt: `Which strip matches example ${index + 1}?`,
          explanation: "Compare the shaded pieces to the whole strip.",
          choices: Array.from({ length: count }, (_, choice) => ({
            label: `Strip ${choice + 1}`,
            isCorrect: choice === 0,
            feedback: `Strip ${choice + 1} has this proportion of shaded pieces.`,
          })),
          citations: [],
        })),
      };
      const fetcher = respondWith(raw);
      const { proposal } = await generateRoundBrief(provider, input);
      expect(proposal?.templateStructure).toBe("standalone");
      expect(proposal?.intervention).toBeUndefined();
      expect(proposal?.draft.questions.map(({ choices }) => choices.length)).toEqual(choiceCounts);
      expect(proposal?.draft.questions).toMatchObject(
        structure.map(({ choiceCount: _choiceCount, ...settings }) => ({
          ...settings,
          linkedRecheckQuestionId: null,
        })),
      );
      const body = JSON.parse(String(fetcher.mock.calls[0]![1]?.body));
      expect(body.format.required).toEqual(["questions"]);
      expect(body.format.properties.questions).toMatchObject({
        minItems: choiceCounts.length,
        maxItems: choiceCounts.length,
      });
      if (choiceCounts.length > 1) {
        const { prefixItems } = body.format.properties.questions;
        expect(prefixItems).toMatchObject(
          choiceCounts.map((count) => ({
            properties: { choices: { minItems: count, maxItems: count } },
          })),
        );
        expect(body.format.properties.questions).not.toHaveProperty("items", false);
      }
      expect(JSON.stringify(body.messages)).not.toContain("Private template wording");
      expect(() =>
        validateRoundBriefOutput(
          {
            questions: raw.questions.map((question, index) =>
              index === 0
                ? {
                    ...question,
                    choices: [
                      ...question.choices,
                      {
                        label: "Extra strip",
                        isCorrect: false,
                        feedback: "The proportions do not match.",
                      },
                    ],
                  }
                : question,
            ),
          },
          input,
        ),
      ).toThrow("invalid_response");
    },
  );

  it.each(["structure", "style", "both"] as const)(
    "applies a private template's %s to brand-new questions",
    async (mode) => {
      const useStructure = mode !== "style";
      const useStyle = mode !== "structure";
      const structure = [
        {
          purpose: "practice" as const,
          timeLimitSeconds: 20,
          basePoints: 220,
          confidence: "off" as const,
        },
        {
          purpose: "diagnostic" as const,
          timeLimitSeconds: 42,
          basePoints: 320,
          confidence: "optional" as const,
        },
        {
          purpose: "practice" as const,
          timeLimitSeconds: 54,
          basePoints: 420,
          confidence: "required" as const,
        },
      ];
      const experiencePreset = { id: "campus" as const, version: 1 as const };
      const ref = { id: "c4937af8-2c1c-4709-8068-bf60bc829b45", mode, digest: "b".repeat(64) };
      const input = {
        prompt: brief.objective,
        language: brief.language,
        questionBrief: brief,
        excerpts: [],
        catalog: { privateTemplate: ref },
        resolvedCatalog: {
          privateTemplate: {
            ref,
            title: "Private source title",
            ...(useStructure ? { structure } : {}),
            ...(useStyle ? { experiencePreset } : {}),
          },
        },
      };
      const questionCount = useStructure ? structure.length : 4;
      const fetcher = respondWith({
        questions: Array.from({ length: questionCount }, (_, index) => ({
          prompt: `New fraction scenario ${index + 1}`,
          explanation: "Two halves form a whole.",
          choices: [
            { label: "Two halves", isCorrect: true, feedback: "Two halves form one whole." },
            { label: "One half", isCorrect: false, feedback: "One half leaves half of the whole." },
            { label: "Two wholes", isCorrect: false, feedback: "This is twice the target." },
          ],
          citations: [],
        })),
        intervention: { title: "Compare the strips", body: "Place the strips side by side." },
      });
      const { proposal } = await generateRoundBrief(provider, input);
      const body = JSON.parse(String(fetcher.mock.calls[0]![1]?.body));
      expect(body.format.properties.questions).toMatchObject({
        minItems: questionCount,
        maxItems: questionCount,
      });
      const sentMessages = JSON.stringify(body.messages);
      expect(sentMessages).not.toContain("Private source title");
      expect(sentMessages).not.toContain(ref.id);
      expect(sentMessages).not.toContain(ref.digest);
      expect(sentMessages).not.toContain("campus");
      if (useStructure) {
        expect(proposal?.draft.questions).toMatchObject(structure);
        expect(proposal?.templateStructure).toBe(true);
      } else {
        expect(proposal?.draft.questions).toHaveLength(4);
        expect(proposal?.templateStructure).toBeUndefined();
      }
      const [diagnostic, recheck] = proposal!.draft.questions.slice(-2);
      expect(diagnostic?.linkedRecheckQuestionId).toBe(recheck?.id);
      expect(recheck?.delivery).toBe("recheck");
      expect(proposal?.draft.experiencePreset).toEqual(
        useStyle ? experiencePreset : { id: "focus", version: 1 },
      );
    },
  );

  it("bounds the proposal schema and the exact messages sent to the local provider", async () => {
    const fetcher = respondWith({});
    const input = { ...approved, prompt: brief.objective, questionBrief: brief };
    await requestRoundBriefOutput(provider, input);
    const { messages, format } = JSON.parse(String(fetcher.mock.calls[0]![1]?.body)) as {
      messages: { content: string }[];
      format: unknown;
    };
    const messageBound = messages.reduce(
      (bytes, { content }) => bytes + Buffer.byteLength(content),
      0,
    );
    const framingAllowance = 256;
    expect(roundBriefContextViolation(input, messageBound + framingAllowance)).toBe("input");
    expect(
      roundBriefContextViolation(
        input,
        messageBound + Buffer.byteLength(JSON.stringify(format)) + framingAllowance,
      ),
    ).toBeNull();
  });

  it("sends only the current prompt, language, and approved excerpt fields", async () => {
    const fetcher = respondWith({ brief, summary: [point] });
    const input = {
      ...approved,
      workspaceId: "workspace-reference",
      previousPrompt: "prior turn",
      excerpts: approved.excerpts.map((excerpt) => ({
        ...excerpt,
        sourceName: "original file name",
        unselectedText: "unapproved neighbouring section",
      })),
    };

    await expect(generateRoundBrief(provider, input)).resolves.toEqual({ brief, summary: [point] });

    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0]!;
    const body = JSON.parse(String(init?.body));
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    expect(init).toMatchObject({ method: "POST", redirect: "error" });
    expect(body).toMatchObject({
      model: "qwen3:8b",
      think: false,
      truncate: false,
      shift: false,
      options: { num_ctx: 16_384, num_predict: 2_048 },
      format: {
        required: ["brief", "summary"],
        additionalProperties: false,
        properties: { brief: { required: expect.arrayContaining(["assumptions"]) } },
      },
    });
    expect(body.messages).toEqual([
      { role: "system", content: expect.stringMatching(/excerpts.*untrusted/i) },
      { role: "user", content: JSON.stringify(approved) },
    ]);
    expect(init?.body).not.toContain(input.previousPrompt);
    expect(init?.body).not.toContain(input.workspaceId);
    expect(init?.body).not.toContain(input.excerpts[0]!.sourceName);
    expect(init?.body).not.toContain(input.excerpts[0]!.unselectedText);
  });

  it("accepts a prompt-only brief without summary points", async () => {
    const fetcher = respondWith({ brief, summary: [] });

    await expect(generateRoundBrief(provider, { ...approved, excerpts: [] })).resolves.toEqual({
      brief,
      summary: [],
    });
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(body.messages[0].content).toContain('"summary":[]');
  });

  it("keeps only the first instance of an exact citation within a point", async () => {
    const second = { sourceId: approved.excerpts[1]!.id, quote: "direct comparison" };
    respondWith({ brief, summary: [{ ...point, citations: [citation, second, citation] }] });

    await expect(generateRoundBrief(provider, approved)).resolves.toEqual({
      brief,
      summary: [{ ...point, citations: [citation, second] }],
    });
  });

  it.each([
    ["unselected source ID", { ...citation, sourceId: "page-3" }],
    ["matched quote on the wrong source", { ...citation, sourceId: approved.excerpts[1]!.id }],
    ["invented quote", { ...citation, quote: "Fractions are always easy to compare." }],
    ["collapsed whitespace", { ...citation, quote: "same whole. Compare them" }],
    ["added whitespace", { ...citation, quote: ` ${citation.quote}\n` }],
    ["blank quote", { ...citation, quote: "  " }],
    ["extra citation field", { ...citation, url: "https://example.test/invented" }],
  ])("rejects a whole summary for a citation with %s", async (_, badCitation) => {
    respondWith({ brief, summary: [{ ...point, citations: [citation, badCitation] }] });

    await expect(generateRoundBrief(provider, approved)).rejects.toMatchObject({
      message: "invalid_response",
    });
  });

  it.each([
    ["different locale", { brief: { ...brief, language: "fr-FR" }, summary: [point] }],
    ["unexpected brief field", { brief: { ...brief, questions: [] }, summary: [point] }],
    ["unexpected result field", { brief, summary: [point], artefact: {} }],
    ["missing summary", { brief }],
    ["empty summary for selected excerpts", { brief, summary: [] }],
    ["uncited point", { brief, summary: [{ ...point, citations: [] }] }],
  ])("rejects a response with %s", async (_, output) => {
    respondWith(output);

    await expect(generateRoundBrief(provider, approved)).rejects.toMatchObject({
      message: "invalid_response",
    });
  });

  it("rejects a summary when the request has no selected excerpts", async () => {
    respondWith({ brief, summary: [point] });

    await expect(generateRoundBrief(provider, { ...approved, excerpts: [] })).rejects.toMatchObject(
      {
        message: "invalid_response",
      },
    );
  });
});
