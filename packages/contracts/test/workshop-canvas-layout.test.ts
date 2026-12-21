import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CanvasBoardCreateSchema,
  CanvasBoardCreateV4Schema,
  CanvasObjectSchema,
  WorkshopCanvasLayoutResponseSchema,
  instantiateWorkshopCanvasLayout,
  projectWorkshopCanvasLayout,
} from "../src/index.js";

function canvasObject(overrides: Record<string, unknown> = {}) {
  return CanvasObjectSchema.parse({
    id: randomUUID(),
    type: "sticky",
    x: -80,
    y: 40,
    width: 140,
    height: 120,
    version: 1,
    text: "Original workshop wording",
    ...overrides,
  });
}

describe("workshop canvas layout reuse", () => {
  it("projects only bounded geometry and style, in canvas layer order", () => {
    const frame = canvasObject({ type: "frame", x: -300, y: 100, color: "blue" });
    const shape = canvasObject({
      type: "rect",
      shapeVariant: "triangle",
      color: "red",
      visibility: "published",
      locked: true,
    });
    const back = canvasObject({ type: "ellipse", x: 20, y: 120, zIndex: -2, color: "mint" });
    const input = [
      shape,
      frame,
      back,
      canvasObject({ type: "sticky", parentId: frame.id }),
      canvasObject({ type: "rect", geometricGroupId: randomUUID() }),
      canvasObject({ rotation: 15 }),
      canvasObject({ type: "text" }),
      canvasObject({ type: "image", mediaId: randomUUID(), altText: "Private photo" }),
      canvasObject({ type: "link", url: "https://example.test/private" }),
      canvasObject({ type: "idea_ref", ideaId: randomUUID(), text: "" }),
      canvasObject({
        idea: {
          id: randomUUID(),
          status: "approved",
          body: "Participant idea",
          alias: "Private nickname",
          groupId: null,
          createdAt: "2026-12-21T08:00:00.000Z",
          voteCount: 2,
        },
      }),
      canvasObject({
        type: "connector",
        from: { objectId: frame.id, x: 0, y: 0 },
        to: { objectId: shape.id, x: 100, y: 100 },
      }),
      canvasObject({
        type: "pen",
        points: [
          [0, 0],
          [1, 2],
        ],
      }),
    ];
    const original = structuredClone(input);
    const objects = projectWorkshopCanvasLayout(input);
    expect(objects).toEqual([
      { type: "ellipse", x: 320, y: 80, width: 140, height: 120, color: "mint" },
      { type: "frame", x: 0, y: 60, width: 140, height: 120, color: "blue" },
      {
        type: "rect",
        x: 220,
        y: 0,
        width: 140,
        height: 120,
        color: "red",
        shapeVariant: "triangle",
      },
    ]);
    const layout = { ref: { canvasId: randomUUID(), canvasSeq: 7 }, objects };
    expect(WorkshopCanvasLayoutResponseSchema.parse({ layout })).toEqual({ layout });
    expect(input).toEqual(original);

    const instantiated = instantiateWorkshopCanvasLayout(objects!, randomUUID);
    expect(instantiated).toMatchObject(
      objects!.map((object, zIndex) => ({
        ...object,
        zIndex,
        text: "",
        visibility: "team",
        parentId: null,
        geometricGroupId: null,
        locked: false,
      })),
    );
    const newIds = new Set(instantiated.map(({ id }) => id));
    expect(newIds.size).toBe(3);
    expect(input.some(({ id }) => newIds.has(id))).toBe(false);
  });

  it("rejects empty or oversized layouts without silently trimming eligible objects", () => {
    expect(projectWorkshopCanvasLayout([canvasObject({ type: "text" })])).toBeNull();
    const first = canvasObject({ x: -80, y: 0 });
    const far = canvasObject({ x: 9_900, y: 0 });
    expect(projectWorkshopCanvasLayout([first, far])).toBeNull();
    expect(
      projectWorkshopCanvasLayout(Array.from({ length: 25 }, () => canvasObject())),
    ).toBeNull();
    expect(
      projectWorkshopCanvasLayout(Array.from({ length: 24 }, () => canvasObject())),
    ).toHaveLength(24);
  });

  it("keeps the preview response structure strict", () => {
    const object = { type: "sticky", x: 0, y: 0, width: 140, height: 120, color: "mint" };
    const ref = { canvasId: randomUUID(), canvasSeq: 0 };
    expect(
      WorkshopCanvasLayoutResponseSchema.safeParse({ layout: { ref, objects: [object] } }).success,
    ).toBe(true);
    for (const unsafe of [
      { ...object, text: "private writing" },
      { ...object, id: randomUUID() },
      { ...object, mediaId: randomUUID() },
      { ...object, visibility: "published" },
      { ...object, type: "text" },
      { ...object, color: "url(https://example.test)" },
      { ...object, shapeVariant: "triangle" },
      { ...object, x: 1 },
    ]) {
      expect(
        WorkshopCanvasLayoutResponseSchema.safeParse({ layout: { ref, objects: [unsafe] } })
          .success,
      ).toBe(false);
    }
  });

  it("pins authored layouts only for V4 workshop creation and preserves old request shapes", () => {
    const creation = {
      schemaVersion: 4 as const,
      workspaceId: randomUUID(),
      title: "Next workshop",
      boardType: "workshop" as const,
      sourceBoardId: randomUUID(),
      operationId: randomUUID(),
    };
    const workshopLayout = { canvasId: randomUUID(), canvasSeq: 2 };
    const pinned = { ...creation, workshopLayout };
    expect(CanvasBoardCreateV4Schema.parse(pinned)).toEqual(pinned);
    expect(CanvasBoardCreateSchema.parse(pinned)).toEqual(pinned);
    expect(CanvasBoardCreateSchema.parse(creation)).toEqual(creation);
    const legacy = { ...creation, schemaVersion: 3, templateId: "flow-to-action" };
    expect(CanvasBoardCreateSchema.parse(legacy)).toEqual(legacy);
    for (const invalid of [
      { ...pinned, templateId: "flow-to-action" },
      { ...pinned, schemaVersion: 3 },
      { ...pinned, boardType: "team", sourceBoardId: undefined },
      { ...pinned, sourceBoardId: undefined },
      { ...pinned, workshopLayout: { ...workshopLayout, canvasSeq: -1 } },
      { ...pinned, workshopLayout: { ...workshopLayout, canvasId: "another-board" } },
      { ...pinned, workshopLayout: { ...workshopLayout, objects: [] } },
    ]) {
      expect(CanvasBoardCreateSchema.safeParse(invalid).success).toBe(false);
    }
  });
});
