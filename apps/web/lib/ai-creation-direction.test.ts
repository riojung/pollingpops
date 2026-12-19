import { describe, expect, it } from "vitest";
import {
  browserBriefSubject,
  creationDirection,
  followUpSurveyBrief,
} from "./ai-creation-direction";

const surveyResultsPrompt = "Survey results from our pilot are in. Build a deck with the findings.";

describe("Create with AI direction", () => {
  it("recommends a deck and retains separately reviewed survey intent", () => {
    expect(
      creationDirection(
        "Create a presentation of what is Polling Pops and how to use it. And adding survery at the end of presentation for what feature should be improved or added.",
      ),
    ).toEqual({
      format: "presentation",
      followUpSurvey: "what feature should be improved or added.",
    });
  });

  it("uses just the subject as the browser preview title for an explicit request", () => {
    expect(
      browserBriefSubject("Build a deck about using Polling Pops. Then add a feedback survey."),
    ).toBe("Using Polling Pops");
    expect(browserBriefSubject("Discuss the service roadmap")).toBeUndefined();
  });

  it.each([
    ["Build an Idea Board for the workshop", "board"],
    ["Create a survey about customer satisfaction", "survey"],
    ["Generate a quiz on fractions", "round"],
    ["Create a presentation about designing surveys", "presentation"],
    [surveyResultsPrompt, undefined],
    ["Use these notes to start a discussion about our roadmap", undefined],
  ])("picks only the requested primary format for %s", (prompt, format) => {
    expect(creationDirection(prompt)?.format).toBe(format);
    expect(creationDirection(prompt)?.followUpSurvey).toBeUndefined();
  });

  it("uses a provider recommendation for implicit and non-English instructions", () => {
    expect(creationDirection("顧客からサービスの感想を集めたい", { format: "survey" })).toEqual({
      format: "survey",
    });
  });

  it.each([surveyResultsPrompt, "Survey recent feedback and build a deck with the findings."])(
    "uses the provider's presentation recommendation for %s",
    (prompt) => {
      expect(creationDirection(prompt, { format: "presentation" })).toEqual({
        format: "presentation",
      });
    },
  );

  it("preserves an omitted provider follow-up even when the prompt matches the fallback pattern", () => {
    const prompt = "Create a presentation about the pilot and add a survey about improvements.";
    expect(creationDirection(prompt, { format: "presentation" })).toEqual({
      format: "presentation",
    });
  });

  it("uses the provider's follow-up objective when provided", () => {
    const recommendation = {
      format: "presentation" as const,
      followUpSurvey: "Find out what participants would change about the pilot.",
    };
    expect(
      creationDirection(
        "Create a presentation about the pilot and add a survey about improvements.",
        recommendation,
      ),
    ).toEqual(recommendation);
  });

  it("honors an explicit opt-out from a separate survey in the fallback", () => {
    expect(
      creationDirection(
        "Build a deck about the pilot. End with a survey on improvements in the deck and do not create a separate survey.",
      ),
    ).toEqual({ format: "presentation" });
  });

  it("prepares a private follow-up brief with the original audience, locale and explicit goal", () => {
    const deck = {
      title: "Welcome to Polling Pops",
      audience: "New facilitators",
      durationMinutes: 25,
      language: "en-CA" as const,
      style: "Workshop",
      objective: "Introduce participants to the facilitator workflow.",
      assumptions: ["Participants are new to the tools."],
    };
    expect(followUpSurveyBrief(deck, "What features should we add?", "Feedback")).toEqual({
      ...deck,
      title: "Welcome to Polling Pops · Feedback",
      durationMinutes: 5,
      objective: "What features should we add?",
    });
  });
});
