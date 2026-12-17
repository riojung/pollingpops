import { describe, expect, it } from "vitest";
import { CanvasObjectSchema } from "@openround/contracts";
import {
  connectorPoint,
  fitViewport,
  revealCanvasBounds,
  MIN_PREVIEW_ZOOM,
  worldPoint,
  zoomAt,
} from "./canvas-geometry";
import { fitInitialWorkshopViewport } from "./canvas-hierarchy";
import { canvasBoard, canvasObject } from "./canvas-test-fixtures";

describe("canvas navigation geometry", () => {
  it("reveals an offscreen fractional insertion without changing its world coordinates or unnecessary zoom", () => {
    const bounds = { x: -433, y: 57.5, width: 320, height: 220 };
    const original = { ...bounds };
    const view = revealCanvasBounds({ x: 80, y: 80, zoom: 1 }, bounds, 610, 650);
    expect(view.zoom).toBe(1);
    expect(bounds.x * view.zoom + view.x).toBeGreaterThanOrEqual(32);
    expect((bounds.x + bounds.width) * view.zoom + view.x).toBeLessThanOrEqual(578);
    expect(bounds).toEqual(original);
  });
  it("reduces zoom only when an inserted object cannot fit the available canvas", () => {
    const view = revealCanvasBounds(
      { x: 80, y: 80, zoom: 2 },
      { x: 500.25, y: 700.75, width: 640, height: 400 },
      500,
      600,
    );
    expect(view.zoom).toBeLessThan(2);
    expect(500.25 * view.zoom + view.x).toBeCloseTo(32);
    expect((500.25 + 640) * view.zoom + view.x).toBeCloseTo(468);
  });
  it("keeps the same world position under a zoom focal point", () => {
    const viewport = { x: 50, y: -20, zoom: 0.5 };
    const pointer = { x: 350, y: 220 };
    const before = worldPoint(pointer, viewport);
    expect(worldPoint(pointer, zoomAt(viewport, pointer, 2))).toEqual(before);
  });
  it("supports preview zoom below 15% while keeping the focal point and default editor limits", () => {
    const viewport = { x: 200, y: -30, zoom: 0.04 };
    const pointer = { x: 350, y: 220 };
    const next = zoomAt(viewport, pointer, 0.03, MIN_PREVIEW_ZOOM);
    expect(next.zoom).toBe(0.03);
    expect(worldPoint(pointer, next)).toEqual(worldPoint(pointer, viewport));
    expect(zoomAt(viewport, pointer, 0, MIN_PREVIEW_ZOOM).zoom).toBe(MIN_PREVIEW_ZOOM);
    expect(zoomAt(viewport, pointer, 0.03).zoom).toBe(0.15);
    expect(zoomAt(viewport, pointer, 4, MIN_PREVIEW_ZOOM).zoom).toBe(3);
  });
  it("fits negative and positive coordinates into a bounded viewport", () => {
    const items = [
      { x: -300, y: -200, width: 200, height: 200 },
      { x: 500, y: 300, width: 200, height: 100 },
    ];
    const view = fitViewport(items, 1000, 700);
    for (const item of items) {
      expect(item.x * view.zoom + view.x).toBeGreaterThanOrEqual(40);
      expect((item.x + item.width) * view.zoom + view.x).toBeLessThanOrEqual(960);
    }
  });
  it("keeps connector anchors attached as a target moves, with a safe unanchored fallback", () => {
    const anchor = { objectId: "note", x: 10, y: 20 };
    expect(
      connectorPoint(anchor, [{ id: "note", x: 100, y: 200, width: 200, height: 100 }]),
    ).toEqual({ x: 200, y: 250 });
    expect(connectorPoint(anchor, [])).toEqual({ x: 10, y: 20 });
  });
});

describe("initial workshop navigation", () => {
  const idea = CanvasObjectSchema.parse({
    ...canvasObject,
    type: "idea_ref",
    ideaId: canvasObject.id,
    text: "",
  });
  const connector = CanvasObjectSchema.parse({
    ...canvasObject,
    id: "00000000-0000-4000-8000-000000000096",
    type: "connector",
    from: { objectId: null, x: 20, y: 30 },
    to: { objectId: null, x: 220, y: 190 },
  });
  const heading = CanvasObjectSchema.parse({
    ...canvasObject,
    id: "00000000-0000-4000-8000-000000000097",
    type: "text",
    x: 1160,
    width: 1600,
    height: 80,
  });

  it("fits workshop content when only an approved idea and a connector start onscreen", () => {
    const board = { boardType: "workshop" as const, objects: [idea, connector, heading] };
    expect(fitInitialWorkshopViewport(board, 0, 600)).toBeNull();
    const view = fitInitialWorkshopViewport(board, 320, 600)!;
    expect(heading.x * view.zoom + view.x).toBeGreaterThan(0);
    expect((heading.x + heading.width) * view.zoom + view.x).toBeLessThan(320);
  });

  it("keeps the starting view when any workshop content is partly visible", () => {
    const visible = { ...canvasObject, x: 230 };
    const board = { boardType: "workshop" as const, objects: [heading, visible] };
    expect(fitInitialWorkshopViewport(board, 320, 600)).toBeNull();
  });

  it("keeps the starting view for team canvases and workshops with no authored shapes", () => {
    expect(fitInitialWorkshopViewport({ ...canvasBoard, objects: [heading] }, 320, 600)).toBeNull();
    expect(
      fitInitialWorkshopViewport({ boardType: "workshop", objects: [idea, connector] }, 320, 600),
    ).toBeNull();
  });
});
