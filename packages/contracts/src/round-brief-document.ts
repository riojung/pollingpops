import { z } from "zod";
import { AuthoringRequestIdSchema } from "./authoring-ai";

export const authoringDocumentMimeTypes = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
} as const;

export const roundBriefExcerptLimits = {
  documentBytes: 6_000_000,
  pastedCharacters: 100_000,
  sections: 100,
  sectionCharacters: 1_200,
  selectedSections: 6,
} as const;

export const AuthoringDocumentSourceSchema = z.object({
  sourceType: z.enum(["pdf", "docx", "pptx"]),
  sourceName: z.string().trim().min(1).max(200),
  mimeType: z.enum(Object.values(authoringDocumentMimeTypes)),
  encoding: z.literal("base64"),
  data: z
    .string()
    .min(4)
    .max(Math.ceil(roundBriefExcerptLimits.documentBytes / 3) * 4),
});

export function requireAuthoringDocumentMime(
  input: Pick<z.infer<typeof AuthoringDocumentSourceSchema>, "sourceType" | "mimeType">,
  context: z.RefinementCtx,
) {
  if (input.mimeType !== authoringDocumentMimeTypes[input.sourceType]) {
    context.addIssue({
      code: "custom",
      path: ["mimeType"],
      message: `The MIME type does not match the ${input.sourceType.toUpperCase()} source type`,
    });
  }
}

/** One explicitly inspected document. The turn prompt and other sources are separate. */
export const RoundBriefDocumentRequestSchema = AuthoringDocumentSourceSchema.extend({
  actorId: AuthoringRequestIdSchema,
  workspaceId: AuthoringRequestIdSchema,
})
  .strict()
  .superRefine(requireAuthoringDocumentMime);

export const RoundBriefExcerptSectionSchema = z.strictObject({
  id: z.string().min(1).max(64),
  locator: z.string().min(1).max(80),
  text: z
    .string()
    .min(1)
    .max(roundBriefExcerptLimits.sectionCharacters)
    .refine((text) => Boolean(text.trim())),
  truncated: z.boolean(),
});
export type RoundBriefExcerptSection = z.infer<typeof RoundBriefExcerptSectionSchema>;

export const RoundBriefDocumentSchema = z.strictObject({
  sourceType: AuthoringDocumentSourceSchema.shape.sourceType,
  sourceName: AuthoringDocumentSourceSchema.shape.sourceName,
  sections: z
    .array(RoundBriefExcerptSectionSchema)
    .min(1)
    .max(roundBriefExcerptLimits.sections)
    .refine((sections) => new Set(sections.map(({ id }) => id)).size === sections.length, {
      message: "Duplicate excerpt identifier",
    }),
  truncated: z.boolean(),
});
