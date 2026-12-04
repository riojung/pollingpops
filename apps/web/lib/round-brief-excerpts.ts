import {
  roundBriefExcerptLimits,
  type AuthoringSourceType,
  type RoundBriefExcerptSection,
} from "@openround/contracts";
import { roundBriefTextExcerpt } from "./round-brief";

export interface RoundBriefExcerptSelection {
  sourceType: AuthoringSourceType;
  sourceName: string;
  sections: RoundBriefExcerptSection[];
  truncated: boolean;
}

export function previewPastedRoundBriefSource(
  text: string,
  sourceName: string,
): RoundBriefExcerptSelection | null {
  if (text.length > roundBriefExcerptLimits.pastedCharacters) return null;
  const paragraphs = text
    .split(/\r?\n(?:[ \t]*\r?\n)+/u)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  if (!paragraphs.length) return null;
  const sections = paragraphs.slice(0, roundBriefExcerptLimits.sections).map((paragraph, index) => {
    const excerpt = roundBriefTextExcerpt(paragraph, roundBriefExcerptLimits.sectionCharacters);
    return {
      id: `paragraph-${index + 1}`,
      locator: `paragraph ${index + 1}`,
      text: excerpt,
      truncated: excerpt.length < paragraph.length,
    };
  });
  return {
    sourceType: "pasted_text",
    sourceName,
    sections,
    truncated: sections.length < paragraphs.length || sections.some((section) => section.truncated),
  };
}
