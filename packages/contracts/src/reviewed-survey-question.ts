import { z } from "zod";
import { sourceBriefTextIsSafe } from "./source-brief-citations";

export const reviewedBriefSurveyRatingRange = { min: 1, max: 5 } as const;

const reviewedSurveyLabel = z.string().trim().min(1).max(80).refine(sourceBriefTextIsSafe);
const reviewedSurveyPrompt = z.string().trim().min(1).max(500).refine(sourceBriefTextIsSafe);
export const distinctSurveyLabels = (labels: readonly string[]) =>
  new Set(labels.map((label) => label.normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase()))
    .size === labels.length;

export const ReviewedBriefSurveyQuestionSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("poll"),
    prompt: reviewedSurveyPrompt,
    choices: z.array(reviewedSurveyLabel).min(2).max(4).refine(distinctSurveyLabels),
  }),
  z
    .strictObject({
      type: z.literal("rating"),
      prompt: reviewedSurveyPrompt,
      minLabel: reviewedSurveyLabel,
      maxLabel: reviewedSurveyLabel,
    })
    .refine(({ minLabel, maxLabel }) => distinctSurveyLabels([minLabel, maxLabel]), {
      path: ["maxLabel"],
      message: "Use different labels for the two ends of the scale",
    }),
]);
