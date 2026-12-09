import { roundBriefLimits, supportedLocales, type RoundBrief } from "@openround/contracts";
import { CreateReviewedBriefSurveySchema } from "@openround/contracts/surveys";
import { describe, expect, it } from "vitest";
import { reviewedBriefSurveyItems } from "./reviewed-brief-survey";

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
