import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { z } from "zod";
import { AuthoringContentHashSchema } from "./authoring-ai";
import {
  SourceBriefCitationSchema,
  SourceBriefModelCitationSchema,
  sourceBriefCitationsMatchBasis,
  sourceBriefTextIsSafe,
} from "./source-brief-citations";
import {
  distinctSurveyLabels,
  ReviewedBriefSurveyQuestionSchema,
} from "./reviewed-survey-question";

const PromptSurveyModelItemSchema = z.strictObject({
  question: ReviewedBriefSurveyQuestionSchema,
  required: z.boolean(),
});
const SurveyModelItemSchema = PromptSurveyModelItemSchema.extend({
  citations: z.array(SourceBriefModelCitationSchema).min(1).max(2),
});
const SurveyProposalItemSchema = PromptSurveyModelItemSchema.extend({
  citations: z.array(SourceBriefCitationSchema).max(2),
});
const distinctPrompts = (items: readonly { question: { prompt: string } }[]) =>
  distinctSurveyLabels(items.map(({ question }) => question.prompt));
const metadataText = z.string().trim().min(1).max(120).refine(sourceBriefTextIsSafe);

export const maxSourceSurveyBriefQuestions = 3;

export const SourceSurveyBriefModelOutputSchema = z.strictObject({
  questions: z
    .array(SurveyModelItemSchema)
    .min(1)
    .max(maxSourceSurveyBriefQuestions)
    .refine(distinctPrompts),
});

export const PromptSurveyBriefModelOutputSchema = z.strictObject({
  questions: z
    .array(PromptSurveyModelItemSchema)
    .min(1)
    .max(maxSourceSurveyBriefQuestions)
    .refine(distinctPrompts),
});

export const SourceSurveyBriefProposalSchema = z
  .strictObject({
    sourceDigest: AuthoringContentHashSchema,
    provider: metadataText,
    model: metadataText,
    questions: z
      .array(SurveyProposalItemSchema)
      .min(1)
      .max(maxSourceSurveyBriefQuestions)
      .refine(distinctPrompts),
    basis: z.literal("reviewed-brief").optional(),
  })
  .refine(({ questions, basis }) => sourceBriefCitationsMatchBasis(questions, basis));
export type SourceSurveyBriefProposal = z.infer<typeof SourceSurveyBriefProposalSchema>;

export function surveyBriefProposalRevision(proposal: SourceSurveyBriefProposal) {
  const canonical = SourceSurveyBriefProposalSchema.parse(proposal);
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(canonical))));
}
