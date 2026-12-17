import { z } from "zod";
import { RoundBriefExcerptSectionSchema } from "./round-brief-document";

export const sourceBriefTextIsSafe = (value: string) =>
  !value.includes("\u0000") && !/[\uD800-\uDFFF]/u.test(value);

export const SourceBriefModelCitationSchema = z.strictObject({
  sourceId: RoundBriefExcerptSectionSchema.shape.id,
  quote: z
    .string()
    .min(1)
    .max(240)
    .refine((quote) => quote === quote.trim() && sourceBriefTextIsSafe(quote)),
});

export const SourceBriefCitationSchema = SourceBriefModelCitationSchema.extend({
  locator: RoundBriefExcerptSectionSchema.shape.locator.refine(
    (locator) => locator === locator.trim() && sourceBriefTextIsSafe(locator),
  ),
});

export const SourceBriefExcerptIdSchema = SourceBriefCitationSchema.shape.sourceId.refine(
  (id) => !id.startsWith("catalog:") && sourceBriefTextIsSafe(id),
);

export function sourceBriefCitationsMatchBasis(
  items: readonly { citations: readonly unknown[] }[],
  basis: "reviewed-brief" | undefined,
) {
  return items.every(({ citations }) =>
    basis === "reviewed-brief" ? citations.length === 0 : citations.length > 0,
  );
}
