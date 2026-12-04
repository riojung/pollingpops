import { roundBriefExcerptLimits } from "@openround/contracts";
import { describe, expect, it } from "vitest";
import { previewPastedRoundBriefSource } from "./round-brief-excerpts";

describe("pasted Round brief excerpts", () => {
  it("keeps nonblank paragraphs, including internal CRLF and spacing", () => {
    expect(
      previewPastedRoundBriefSource(" First  line\r\nSecond line\r\n \r\n  Last ", "Text"),
    ).toEqual({
      sourceType: "pasted_text",
      sourceName: "Text",
      sections: [
        {
          id: "paragraph-1",
          locator: "paragraph 1",
          text: "First  line\r\nSecond line",
          truncated: false,
        },
        { id: "paragraph-2", locator: "paragraph 2", text: "Last", truncated: false },
      ],
      truncated: false,
    });
  });

  it("reports clipped excerpts and omitted paragraphs without splitting an emoji", () => {
    const { sections, sectionCharacters } = roundBriefExcerptLimits;
    const long = "a" + "🎈".repeat(sectionCharacters);
    const text = [long, ...Array<string>(sections).fill("Another paragraph")].join("\n\n");
    const source = previewPastedRoundBriefSource(text, "Text")!;
    expect(source.truncated).toBe(true);
    expect(source.sections).toHaveLength(sections);
    expect(source.sections[0]).toMatchObject({
      truncated: true,
      text: "a" + "🎈".repeat((sectionCharacters - 2) / 2),
    });
  });

  it("rejects blank and oversized pasted text", () => {
    expect(previewPastedRoundBriefSource(" \n\t ", "Text")).toBeNull();
    expect(
      previewPastedRoundBriefSource(
        "a".repeat(roundBriefExcerptLimits.pastedCharacters + 1),
        "Text",
      ),
    ).toBeNull();
  });
});
