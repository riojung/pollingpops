import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { z } from "zod";
import { AuthoringContentHashSchema } from "./authoring-ai";
import {
  SourceBriefCitationSchema,
  SourceBriefModelCitationSchema,
  sourceBriefTextIsSafe,
} from "./source-brief-citations";
import {
  distinctSurveyLabels,
  ReviewedBriefSurveyQuestionSchema,
} from "./reviewed-survey-question";

const SurveyModelItemSchema = z.strictObject({
  question: ReviewedBriefSurveyQuestionSchema,
  required: z.boolean(),
  citations: z.array(SourceBriefModelCitationSchema).min(1).max(2),
});
const SurveyCitedItemSchema = SurveyModelItemSchema.extend({
  citations: z.array(SourceBriefCitationSchema).min(1).max(2),
});
const distinctPrompts = (items: readonly { question: { prompt: string } }[]) =>
  distinctSurveyLabels(items.map(({ question }) => question.prompt));
const metadataText = z.string().trim().min(1).max(120).refine(sourceBriefTextIsSafe);

export const SourceSurveyBriefModelOutputSchema = z.strictObject({
  questions: z.array(SurveyModelItemSchema).min(1).max(3).refine(distinctPrompts),
});

export const SourceSurveyBriefProposalSchema = z.strictObject({
  sourceDigest: AuthoringContentHashSchema,
  provider: metadataText,
  model: metadataText,
  questions: z.array(SurveyCitedItemSchema).min(1).max(3).refine(distinctPrompts),
});
export type SourceSurveyBriefProposal = z.infer<typeof SourceSurveyBriefProposalSchema>;

export function surveyBriefProposalRevision(proposal: SourceSurveyBriefProposal) {
  const canonical = SourceSurveyBriefProposalSchema.parse(proposal);
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(canonical))));
}
