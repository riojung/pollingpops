import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { z } from "zod";
import { AuthoringContentHashSchema, AuthoringRequestIdSchema } from "./authoring-ai";
import { CreateReviewedBriefIdeaBoardSchema, IdeaBoardFacilitatorNotesSchema } from "./idea-boards";
import {
  SourceBriefCitationSchema,
  SourceBriefModelCitationSchema,
  sourceBriefTextIsSafe,
} from "./source-brief-citations";

const kindLimits = { prompt: 1, agenda: 1, group: 3, starter: 3 };
const suggestionLimit = Object.values(kindLimits).reduce((total, count) => total + count, 0);
const textSchemas = {
  prompt: CreateReviewedBriefIdeaBoardSchema.shape.description.min(1),
  agenda: IdeaBoardFacilitatorNotesSchema.shape.agenda.min(1),
  group: IdeaBoardFacilitatorNotesSchema.shape.suggestedGroups.element,
  starter: IdeaBoardFacilitatorNotesSchema.shape.starterIdeas.element,
};

function citedSuggestions<Citation extends typeof SourceBriefModelCitationSchema>(
  citation: Citation,
) {
  const citations = z.array(citation).min(1).max(2);
  const suggestion = <Kind extends keyof typeof kindLimits>(kind: Kind) =>
    z.strictObject({
      kind: z.literal(kind),
      text: textSchemas[kind].refine(sourceBriefTextIsSafe),
      citations,
    });

  return z
    .array(
      z.discriminatedUnion("kind", [
        suggestion("prompt"),
        suggestion("agenda"),
        suggestion("group"),
        suggestion("starter"),
      ]),
    )
    .min(1)
    .max(suggestionLimit)
    .refine((suggestions) => {
      const counts = { prompt: 0, agenda: 0, group: 0, starter: 0 };
      return suggestions.every(({ kind }) => ++counts[kind] <= kindLimits[kind]);
    }, "Use at most one prompt, one agenda, three groups, and three starter ideas");
}

export const SourceIdeaBoardBriefModelOutputSchema = z.strictObject({
  suggestions: citedSuggestions(SourceBriefModelCitationSchema),
});

const metadataText = z.string().trim().min(1).max(120).refine(sourceBriefTextIsSafe);

export const SourceIdeaBoardBriefProposalSchema = z.strictObject({
  sourceDigest: AuthoringContentHashSchema,
  provider: metadataText,
  model: metadataText,
  suggestions: citedSuggestions(SourceBriefCitationSchema),
});
export type SourceIdeaBoardBriefProposal = z.infer<typeof SourceIdeaBoardBriefProposalSchema>;

export function ideaBoardBriefProposalRevision(proposal: SourceIdeaBoardBriefProposal) {
  const canonical = SourceIdeaBoardBriefProposalSchema.parse(proposal);
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(canonical))));
}

export const CreateSourceIdeaBoardBriefDraftSchema = CreateReviewedBriefIdeaBoardSchema.pick({
  idempotencyKey: true,
  setupContext: true,
}).extend({
  jobId: AuthoringRequestIdSchema,
  proposalRevision: AuthoringContentHashSchema,
  selection: z
    .array(
      z
        .number()
        .int()
        .min(0)
        .max(suggestionLimit - 1),
    )
    .min(1)
    .max(suggestionLimit)
    .refine(
      (indices) =>
        indices.every((index, position) => position === 0 || index > indices[position - 1]!),
      "Select each suggestion at most once in proposal order",
    ),
});
export type CreateSourceIdeaBoardBriefDraft = z.infer<typeof CreateSourceIdeaBoardBriefDraftSchema>;
