import { afterEach, describe, expect, it, vi } from "vitest";
import {
  requestRoundBriefOutput,
  roundBriefContextViolation,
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
