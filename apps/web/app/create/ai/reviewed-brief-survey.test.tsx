import { roundBriefLimits, supportedLocales, type RoundBrief } from "@openround/contracts";
import { CreateReviewedBriefSurveySchema } from "@openround/contracts/surveys";
import { describe, expect, it } from "vitest";
import { reviewedBriefSurveyItems, reviewedSurveyPageLayout } from "./reviewed-brief-survey";

describe("Survey suggestions from a reviewed brief", () => {
  it.each(supportedLocales)(
    "fits the Survey contract with a maximum-length topic in %s",
    (language) => {
      const title = "A$&".padEnd(roundBriefLimits.title, "B");
      const brief: RoundBrief = {
        title,
        objective: "Invite residents to share their views.",
        language,
        audience: "Existing residents",
        style: "Individual reflection",
        assumptions: ["Check plans with the facilities team"],
        durationMinutes: 45,
      };
      const items = reviewedBriefSurveyItems(brief);
      expect(items.map(({ question, required }) => [question.type, required])).toEqual([
        ["poll", false],
        ["rating", true],
      ]);
      for (const { question } of items) expect(question.prompt).toContain(title);
      expect(JSON.stringify(items)).not.toContain(brief.assumptions[0]);
      expect(
        CreateReviewedBriefSurveySchema.safeParse({
          title,
          description: brief.objective,
          language,
          items,
          reviewed: true,
          creationRequestId: "b55df40a-3b62-401e-9de8-768530048640",
          creationContext: {
            actorId: "2448a49d-2287-4e81-9413-cda294724211",
            workspaceId: "bac95b4e-416d-47ae-bfbe-b9318b7263cb",
          },
        }).success,
      ).toBe(true);
    },
  );
});

describe("grouping the approved Survey questions into pages", () => {
  it("numbers only included questions and records page breaks in their final order", () => {
    expect(
      reviewedSurveyPageLayout([
        { included: true, startsPage: false },
        { included: false, startsPage: true },
        { included: true, startsPage: true },
      ]),
    ).toEqual({ pageBreaks: [1], questionPages: [1, null, 2] });
    expect(
      reviewedSurveyPageLayout([
        { included: false, startsPage: false },
        { included: true, startsPage: true },
        { included: true, startsPage: false },
      ]),
    ).toEqual({ pageBreaks: [], questionPages: [null, 1, 1] });
    expect(
      reviewedSurveyPageLayout([
        { included: true, startsPage: false },
        { included: true, startsPage: true },
        { included: true, startsPage: true },
      ]),
    ).toEqual({ pageBreaks: [1, 2], questionPages: [1, 2, 3] });
  });
});
