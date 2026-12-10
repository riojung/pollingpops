import { roundBriefLimits, supportedLocales, type RoundBrief } from "@openround/contracts";
import { describe, expect, it } from "vitest";
import { ideaBoardSuggestions, selectedIdeaBoardSetup } from "./reviewed-brief-idea-board";

const brief: Omit<RoundBrief, "language"> = {
  title: "Community garden",
  objective: "Ask residents to suggest ways to make the shared garden easier to use.",
  audience: "Residents",
  durationMinutes: 30,
  style: "Facilitated workshop",
  assumptions: ["Private planning assumption"],
};

describe("Idea Board review", () => {
  it("copies only explicitly approved suggestions into their separate destinations", () => {
    const suggestions = ideaBoardSuggestions({ ...brief, language: "en-CA" });
    expect(selectedIdeaBoardSetup(suggestions, new Set())).toEqual({
      description: "",
      notes: { agenda: "", suggestedGroups: [], starterIdeas: [] },
    });
    const selected = new Set(["prompt", "group-2", "starter-1"]);
    expect(selectedIdeaBoardSetup(suggestions, selected)).toEqual({
      description: brief.objective,
      notes: {
        agenda: "",
        suggestedGroups: [suggestions.find(({ id }) => id === "group-2")!.text],
        starterIdeas: [suggestions.find(({ id }) => id === "starter-1")!.text],
      },
    });
    expect(JSON.stringify(suggestions)).not.toContain(brief.assumptions[0]);
  });

  it.each(supportedLocales)(
    "bounds the suggested setup for a maximum length title in %s",
    (language) => {
      const title = "$&".padEnd(roundBriefLimits.title, "字");
      const suggestions = ideaBoardSuggestions({ ...brief, language, title });
      const { notes } = selectedIdeaBoardSetup(
        suggestions,
        new Set(suggestions.map(({ id }) => id)),
      );
      expect(notes.agenda).toContain(title);
      expect(notes.agenda.length).toBeLessThanOrEqual(400);
      expect(notes.starterIdeas).toHaveLength(2);
      for (const idea of notes.starterIdeas) expect(idea.length).toBeLessThanOrEqual(300);
      for (const group of notes.suggestedGroups) expect(group.length).toBeLessThanOrEqual(80);
    },
  );
});
