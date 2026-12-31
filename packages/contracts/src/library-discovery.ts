import { z } from "zod";
import { LibraryDateRangeQuerySchema } from "./library-date-range";
import { LibraryArtifactKindSchema } from "./library-sharing";
import { PresentationTextLanguageSchema } from "./presentation-languages";
import { PRESENTATION_SCENE_MAX_NODES } from "./presentation-scene";
export { LibraryFilterDateSchema } from "./library-date-range";

/** HTTP booleans deliberately avoid z.coerce.boolean(), which treats "false" as true. */
const QueryBooleanSchema = z
  .union([z.boolean(), z.enum(["true", "false"])])
  .transform((value) => value === true || value === "true");

export const LibraryItemsQuerySchema = LibraryDateRangeQuerySchema.safeExtend({
  q: z
    .string()
    .trim()
    .max(160)
    .refine((value) => !value.includes("\u0000"), "Search cannot contain a null character")
    .default(""),
  kind: z.enum(["all", "round", "presentation", "survey"]).default("all"),
  status: z.enum(["active", "draft", "published", "archived", "all"]).default("active"),
  sort: z.enum(["recent", "title_asc", "title_desc"]).default("recent"),
  favorites: QueryBooleanSchema.optional(),
  includeSlideMatches: QueryBooleanSchema.optional(),
  folder: z
    .union([
      z.enum(["all", "unfiled"]),
      z
        .string()
        .uuid()
        .transform((id) => id.toLowerCase()),
    ])
    .default("all"),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z
    .string()
    .min(1)
    .max(4096)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});
export type LibraryItemsQuery = z.infer<typeof LibraryItemsQuerySchema>;

export const LIBRARY_SLIDE_MATCH_EXCERPT_MAX = 240;

export const LibrarySlideMatchSchema = z.strictObject({
  versionId: z.string().uuid(),
  slideId: z.string().uuid(),
  excerpt: z.string().min(1).max(LIBRARY_SLIDE_MATCH_EXCERPT_MAX),
});
export type LibrarySlideMatch = z.infer<typeof LibrarySlideMatchSchema>;

export const LibraryPublishedSlideSchema = z.strictObject({
  presentationId: z.string().uuid(),
  versionId: z.string().uuid(),
  slideId: z.string().uuid(),
  presentationTitle: z.string().min(1).max(160),
  texts: z
    .array(
      z.strictObject({
        role: z.enum(["title", "body"]),
        text: z.string().min(1).max(4_000),
        lang: PresentationTextLanguageSchema.optional(),
      }),
    )
    .min(1)
    .max(PRESENTATION_SCENE_MAX_NODES),
});
export type LibraryPublishedSlide = z.infer<typeof LibraryPublishedSlideSchema>;

export const LibraryItemSummarySchema = z
  .object({
    id: z.string().uuid(),
    artifactType: LibraryArtifactKindSchema,
    title: z.string(),
    description: z.string(),
    status: z.enum(["draft", "published", "archived"]),
    updatedAt: z.string().datetime(),
    folderId: z.string().uuid().nullable(),
    favorite: z.boolean(),
    currentVersionId: z.string().uuid().nullable(),
    itemCount: z.number().int().nonnegative(),
    slideMatch: LibrarySlideMatchSchema.optional(),
  })
  .strict()
  .refine(
    ({ artifactType, status, currentVersionId, slideMatch }) =>
      !slideMatch ||
      (artifactType === "presentation" &&
        status === "published" &&
        slideMatch.versionId === currentVersionId),
    {
      path: ["slideMatch"],
      message: "Slide matches must reference the current published Presentation",
    },
  );
export type LibraryItemSummary = z.infer<typeof LibraryItemSummarySchema>;

export const LibraryItemsResponseSchema = z
  .object({
    items: z.array(LibraryItemSummarySchema).max(100),
    nextCursor: z.string().max(4096).nullable(),
    facets: z
      .object({
        kinds: z
          .object({
            round: z.number().int().nonnegative(),
            presentation: z.number().int().nonnegative(),
            survey: z.number().int().nonnegative(),
          })
          .strict(),
        statuses: z
          .object({
            draft: z.number().int().nonnegative(),
            published: z.number().int().nonnegative(),
            archived: z.number().int().nonnegative(),
          })
          .strict(),
        total: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();
export type LibraryItemsResponse = z.infer<typeof LibraryItemsResponseSchema>;
