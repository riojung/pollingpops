import { describe, expect, it } from "vitest";
import {
  LibraryFilterDateSchema,
  LibraryItemsQuerySchema,
  LibraryItemSummarySchema,
  LibraryPublishedSlideSchema,
} from "../src/library-discovery";

describe("Library discovery contracts", () => {
  it("normalizes bounded HTTP filters and parses false literally", () => {
    expect(LibraryItemsQuerySchema.parse({})).toEqual({
      q: "",
      kind: "all",
      status: "active",
      sort: "recent",
      folder: "all",
      limit: 30,
    });
    expect(
      LibraryItemsQuerySchema.parse({ q: "  100%_  ", favorites: "false", limit: "100" }),
    ).toMatchObject({ q: "100%_", favorites: false, limit: 100 });
    expect(LibraryItemsQuerySchema.parse({ favorites: "true" }).favorites).toBe(true);
    for (const invalid of [
      { limit: 0 },
      { limit: 101 },
      { q: "a".repeat(161) },
      { favorites: "0" },
      { folder: "elsewhere" },
      { cursor: "a=" },
      { cursor: "a".repeat(4097) },
      { workspaceId: "other" },
    ]) {
      expect(LibraryItemsQuerySchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("opts into bounded slide matches and pins each match to its published Presentation", () => {
    const id = "10000000-0000-4000-8000-000000000001";
    const versionId = "10000000-0000-4000-8000-000000000002";
    const slideId = "10000000-0000-4000-8000-000000000003";
    expect(LibraryItemsQuerySchema.parse({ includeSlideMatches: "true" }).includeSlideMatches).toBe(
      true,
    );
    expect(
      LibraryItemsQuerySchema.parse({ includeSlideMatches: "false" }).includeSlideMatches,
    ).toBe(false);

    const item = {
      id,
      artifactType: "presentation",
      title: "Orientation",
      description: "",
      status: "published",
      updatedAt: "2026-11-17T12:00:00.000Z",
      folderId: null,
      favorite: false,
      currentVersionId: versionId,
      itemCount: 2,
      slideMatch: { versionId, slideId, excerpt: "Use the handoff checklist." },
    };
    expect(LibraryItemSummarySchema.parse(item)).toEqual(item);
    for (const invalid of [
      { ...item, artifactType: "round" },
      { ...item, status: "archived" },
      { ...item, currentVersionId: slideId },
      { ...item, slideMatch: { ...item.slideMatch, excerpt: "x".repeat(241) } },
      { ...item, slideMatch: { ...item.slideMatch, speakerNotes: "Private" } },
    ]) {
      expect(LibraryItemSummarySchema.safeParse(invalid).success).toBe(false);
    }
    const slide = {
      presentationId: id,
      versionId,
      slideId,
      presentationTitle: "Orientation",
      texts: [{ role: "body", text: "Use the handoff checklist." }],
    };
    expect(LibraryPublishedSlideSchema.parse(slide)).toEqual(slide);
    const localized = { ...slide, texts: [{ role: "body", text: "中文", lang: "zh-Hant" }] };
    expect(LibraryPublishedSlideSchema.parse(localized)).toEqual(localized);
    expect(
      LibraryPublishedSlideSchema.safeParse({
        ...localized,
        texts: [{ ...localized.texts[0], lang: "und" }],
      }).success,
    ).toBe(false);
    expect(
      LibraryPublishedSlideSchema.safeParse({
        ...slide,
        texts: [{ ...slide.texts[0], role: "speakerNotes" }],
      }).success,
    ).toBe(false);
  });

  it("validates calendar dates and canonicalizes inclusive timestamp bounds", () => {
    expect(LibraryFilterDateSchema.parse("2024-02-29")).toBe("2024-02-29");
    for (const date of ["2026-02-29", "2026-11-1", "0000-01-01"])
      expect(LibraryFilterDateSchema.safeParse(date).success).toBe(false);
    expect(
      LibraryItemsQuerySchema.parse({
        from: "2024-02-29T00:00:00Z",
        to: "2024-02-29T00:00:00.0Z",
      }),
    ).toMatchObject({
      from: "2024-02-29T00:00:00.000Z",
      to: "2024-02-29T00:00:00.000Z",
    });
    expect(LibraryItemsQuerySchema.safeParse({ from: "2024-02-29T00:00:00.0001Z" }).success).toBe(
      false,
    );
  });

  it("rejects content and private draft fields in metadata summaries", () => {
    const item = {
      id: "10000000-0000-4000-8000-000000000001",
      artifactType: "round",
      title: "Title",
      description: "Description",
      status: "draft",
      updatedAt: "2026-11-17T12:00:00.000Z",
      folderId: null,
      favorite: false,
      currentVersionId: null,
      itemCount: 1,
    };
    expect(LibraryItemSummarySchema.safeParse(item).success).toBe(true);
    expect(LibraryItemSummarySchema.safeParse({ ...item, draft: {} }).success).toBe(false);
    expect(LibraryItemSummarySchema.safeParse({ ...item, previewBlock: {} }).success).toBe(false);
  });
});
