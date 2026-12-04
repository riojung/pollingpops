import { RoundBriefSchema, roundBriefLimits } from "@openround/contracts";
import { describe, expect, it } from "vitest";
import { previewRoundBrief } from "./round-brief";

const defaults = {
  audience: "General audience",
  language: "fr-FR",
  style: "Interactive",
  assumptions: ["Confirm the plan and check any facts before writing questions."],
} as const;

describe("prompt-only Round brief preview", () => {
  it("uses the prompt and shows editable defaults without inventing facts", () => {
    const prompt = "Identify phishing messages\nPractice with two fictional examples.";
    expect(previewRoundBrief(` ${prompt} `, defaults)).toEqual({
      title: "Identify phishing messages",
      audience: defaults.audience,
      durationMinutes: 15,
      language: defaults.language,
      style: defaults.style,
      objective: prompt,
      assumptions: defaults.assumptions,
    });
  });

  it("honours the input and output bounds, including Unicode text", () => {
    expect(previewRoundBrief(" \n ", defaults)).toBeNull();
    expect(previewRoundBrief("a".repeat(roundBriefLimits.prompt + 1), defaults)).toBeNull();

    const preview = previewRoundBrief("a" + "🎈".repeat(220), defaults)!;
    expect(RoundBriefSchema.safeParse(preview).success).toBe(true);
    expect(preview.title).toBe("a" + "🎈".repeat(79));
    expect(preview.objective).toBe("a" + "🎈".repeat(199));
  });
});
