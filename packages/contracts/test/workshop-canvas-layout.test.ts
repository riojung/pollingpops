import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  CanvasBoardCreateSchema,
  CanvasBoardCreateV4Schema,
  CanvasObjectSchema,
  WorkshopCanvasLayoutResponseSchema,
  canvasConnectorGeometry,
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
        from: { objectId: null, x: 0, y: 0 },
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

  it("preserves nested frames and styled bound connectors in layer order", () => {
    const outer = canvasObject({ type: "frame", x: -300, y: -100, width: 480, height: 360 });
    const inner = canvasObject({
      type: "frame",
      x: -270,
      y: -80,
      width: 420,
      height: 290,
      zIndex: 1,
      parentId: outer.id,
    });
    const start = canvasObject({
      type: "rect",
      shapeVariant: "triangle",
      x: -240,
      y: -50,
      zIndex: -2,
      parentId: inner.id,
    });
    const finish = canvasObject({ type: "diamond", x: -20, y: 20, zIndex: 2, parentId: inner.id });
    const styling = {
      routing: "elbow",
      lineColor: "purple",
      lineStyle: "dashed",
      strokeWidth: 5,
      opacity: 0.5,
      startMarker: "arrow",
      endMarker: "none",
    };
    const connector = canvasObject({
      ...styling,
      type: "connector",
      parentId: inner.id,
      visibility: "published",
      locked: true,
      x: 50_000,
      y: -50_000,
      zIndex: -4,
      text: "Original connector label",
      from: { objectId: start.id, anchor: "right", x: -80_000, y: 90_000 },
      to: { objectId: finish.id, anchor: "top", x: 95_000, y: -70_000 },
    });
    const input = [connector, finish, outer, start, inner];
    const original = structuredClone(input);
    expect(projectWorkshopCanvasLayout(input)).toEqual([
      { type: "frame", x: 0, y: 0, width: 480, height: 360, color: "yellow" },
    ]);
    const objects = projectWorkshopCanvasLayout(input, "structured");
    expect(objects).toEqual([
      {
        ...styling,
        type: "connector",
        parentIndex: 3,
        from: { objectIndex: 1, anchor: "right" },
        to: { objectIndex: 4, anchor: "top" },
      },
      {
        type: "rect",
        shapeVariant: "triangle",
        x: 60,
        y: 50,
        width: 140,
        height: 120,
        color: "yellow",
        parentIndex: 3,
      },
      { type: "frame", x: 0, y: 0, width: 480, height: 360, color: "yellow" },
      { type: "frame", x: 30, y: 20, width: 420, height: 290, color: "yellow", parentIndex: 2 },
      { type: "diamond", x: 280, y: 120, width: 140, height: 120, color: "yellow", parentIndex: 3 },
    ]);
    expect(projectWorkshopCanvasLayout([...input].reverse(), "structured")).toEqual(objects);
    expect(input).toEqual(original);

    const copy = instantiateWorkshopCanvasLayout(objects!, randomUUID);
    expect(copy.map(({ zIndex }) => zIndex)).toEqual([0, 1, 2, 3, 4]);
    expect(copy.map(({ parentId }) => parentId)).toEqual([
      copy[3]!.id,
      copy[3]!.id,
      null,
      copy[2]!.id,
      copy[3]!.id,
    ]);
    expect(
      copy.every(({ text, visibility, locked }) => text === "" && visibility === "team" && !locked),
    ).toBe(true);
    expect(new Set(copy.map(({ id }) => id)).size).toBe(input.length);
    expect(copy.some(({ id }) => input.some((object) => object.id === id))).toBe(false);
    const newConnector = copy[0]!;
    expect(newConnector).toMatchObject({
      ...styling,
      type: "connector",
      x: 165,
      y: 110,
      width: 185,
      height: 10,
      from: { objectId: copy[1]!.id, anchor: "right", x: 165, y: 110 },
      to: { objectId: copy[4]!.id, anchor: "top", x: 350, y: 120 },
    });
    expect(newConnector).not.toHaveProperty("parentIndex");
    expect(
      newConnector.type === "connector" && canvasConnectorGeometry(newConnector, copy).path,
    ).toBe("M165 110 L257.5 110 L257.5 120 L350 120");
  });

  it.each([
    {
      axis: "horizontal",
      farShape: { x: 9_899.6, y: 0, width: 100.4, height: 40 },
      fromAnchor: "left",
      toAnchor: "right",
      dimensions: { width: 10_000, height: 1 },
    },
    {
      axis: "vertical",
      farShape: { x: 0, y: 9_899.6, width: 40, height: 100.4 },
      fromAnchor: "top",
      toAnchor: "bottom",
      dimensions: { width: 1, height: 10_000 },
    },
  ])("instantiates a connector at the $axis layout limit", (fixture) => {
    const start = canvasObject({ type: "rect", x: 0, y: 0, width: 40, height: 40 });
    const finish = canvasObject({ type: "rect", ...fixture.farShape });
    const connector = canvasObject({
      type: "connector",
      from: { objectId: start.id, anchor: fixture.fromAnchor, x: 0, y: 0 },
      to: { objectId: finish.id, anchor: fixture.toAnchor, x: 0, y: 0 },
    });
    const objects = projectWorkshopCanvasLayout([start, finish, connector], "structured");
    expect(objects).toHaveLength(3);
    const copy = instantiateWorkshopCanvasLayout(objects!, randomUUID);
    expect(copy.find(({ type }) => type === "connector")).toMatchObject({
      ...fixture.dimensions,
      from: { anchor: fixture.fromAnchor },
      to: { anchor: fixture.toAnchor },
    });
  });

  it("omits descendants of excluded branches and connectors with ineligible parents or endpoints", () => {
    const idea = {
      id: randomUUID(),
      status: "approved",
      body: "Participant idea",
      alias: "Private nickname",
      groupId: null,
      createdAt: "2026-12-21T08:00:00.000Z",
      voteCount: 2,
    };
    const start = canvasObject({ x: 0, y: 0, zIndex: -2 });
    const finish = canvasObject({ type: "frame", x: 200, y: 40, zIndex: -1 });
    const connect = (fromId: string | null, toId: string | null, parentId: string | null = null) =>
      canvasObject({
        type: "connector",
        from: { objectId: fromId, anchor: "right", x: 0, y: 0 },
        to: { objectId: toId, anchor: "left", x: 0, y: 0 },
        parentId,
      });
    const retained = connect(start.id, finish.id);
    const pen = canvasObject({
      type: "pen",
      points: [
        [0, 0],
        [1, 2],
      ],
    });
    const input = [
      start,
      finish,
      retained,
      pen,
      connect(null, finish.id),
      connect(start.id, null),
      connect(start.id, start.id),
      connect(start.id, pen.id),
      connect(start.id, retained.id),
      connect(start.id, randomUUID()),
      ...[
        canvasObject({ type: "frame", idea }),
        canvasObject({ type: "frame", rotation: 10 }),
        canvasObject({ type: "frame", geometricGroupId: randomUUID() }),
        canvasObject({ type: "frame", parentId: randomUUID() }),
        canvasObject({ type: "frame", parentId: start.id }),
      ].flatMap((excluded) => {
        const nested = canvasObject({ type: "frame", parentId: excluded.id });
        const child = canvasObject({ parentId: nested.id });
        return [
          excluded,
          nested,
          child,
          connect(start.id, child.id),
          connect(start.id, finish.id, nested.id),
        ];
      }),
    ];
    const objects = projectWorkshopCanvasLayout(input, "structured");
    expect(objects).toEqual(projectWorkshopCanvasLayout([start, finish, retained], "structured"));
    expect(objects).toHaveLength(3);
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
    const connector = canvasObject({
      type: "connector",
      from: { objectId: first.id, x: 0, y: 0 },
      to: { objectId: first.id, x: 0, y: 0 },
    });
    expect(projectWorkshopCanvasLayout([connector], "structured")).toBeNull();
    const second = canvasObject({ x: 0, y: 0 });
    const shapes = [first, second, ...Array.from({ length: 22 }, () => canvasObject())];
    const bound = canvasObject({ ...connector, to: { objectId: second.id, x: 0, y: 0 } });
    expect(projectWorkshopCanvasLayout([...shapes.slice(0, -1), bound], "structured")).toHaveLength(
      24,
    );
    expect(projectWorkshopCanvasLayout([...shapes, bound], "structured")).toBeNull();
  });

  it("only accepts bounded acyclic layouts with two distinct bound endpoints", () => {
    const frame = { type: "frame", x: 0, y: 0, width: 400, height: 300, color: "mint" };
    const shape = { ...frame, type: "sticky", width: 120, height: 100, parentIndex: 0 };
    const connector = {
      type: "connector",
      parentIndex: 0,
      from: { objectIndex: 0, anchor: "right" },
      to: { objectIndex: 1, anchor: "left" },
      routing: "straight",
      lineColor: "neutral",
      lineStyle: "solid",
      strokeWidth: 2,
      opacity: 1,
      startMarker: "none",
      endMarker: "arrow",
    };
    const legacyRef = { canvasId: randomUUID(), canvasSeq: 0 };
    const ref = { ...legacyRef, format: "structured" };
    const parse = (objects: unknown[]) =>
      WorkshopCanvasLayoutResponseSchema.safeParse({ layout: { ref, objects } });
    expect(parse([frame, shape, connector]).success).toBe(true);
    expect(
      WorkshopCanvasLayoutResponseSchema.safeParse({
        layout: { ref: legacyRef, objects: [frame, shape, connector] },
      }).success,
    ).toBe(false);
    for (const invalid of [
      [{ ...frame, parentIndex: 0 }],
      [
        { ...frame, parentIndex: 1 },
        { ...frame, parentIndex: 0 },
      ],
      [frame, { ...shape, parentIndex: 2 }, connector],
      [frame, { ...shape, parentIndex: 5 }],
      [frame, { ...shape, parentIndex: -1 }],
      [frame, { ...shape, parentIndex: null }],
      [frame, { ...shape, parentIndex: 1.5 }],
      [frame, { ...shape, x: 9_900 }],
      [frame, shape, { ...connector, parentIndex: 1 }],
      [frame, shape, { ...connector, from: { objectIndex: 2, anchor: "right" } }],
      [frame, shape, { ...connector, from: { objectIndex: 3, anchor: "right" } }],
      [frame, shape, { ...connector, from: { objectIndex: 1, anchor: "right" } }],
      [frame, shape, { ...connector, to: null }],
      [frame, shape, { ...connector, to: { ...connector.to, anchor: "diagonal" } }],
      [frame, shape, { ...connector, to: { ...connector.to, x: 0, y: 0 } }],
      [frame, shape, { ...connector, to: { ...connector.to, objectId: randomUUID() } }],
      [frame, shape, { ...connector, text: "Original connector label" }],
      [frame, shape, { ...connector, x: 0, y: 0, width: 1, height: 1 }],
      [frame, shape, { ...connector, lineColor: "url(https://example.test)" }],
      [frame, shape, { ...connector, strokeWidth: 25 }],
      [frame, shape, { ...connector, opacity: 0 }],
    ]) {
      expect(parse(invalid).success).toBe(false);
    }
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
    const structured = { ...pinned, workshopLayout: { ...workshopLayout, format: "structured" } };
    expect(CanvasBoardCreateV4Schema.parse(structured)).toEqual(structured);
    expect(CanvasBoardCreateSchema.parse(structured)).toEqual(structured);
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
      { ...pinned, workshopLayout: { ...workshopLayout, format: "flat" } },
    ]) {
      expect(CanvasBoardCreateSchema.safeParse(invalid).success).toBe(false);
    }
  });
});
