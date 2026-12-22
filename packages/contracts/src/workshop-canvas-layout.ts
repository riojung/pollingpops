import { z } from "zod";
import type { CanvasObject } from "./canvas-boards";
import {
  CanvasColorSchema,
  CanvasConnectorLineColorSchema,
  CanvasConnectorLineStyleSchema,
  CanvasConnectorMarkerSchema,
  CanvasConnectorRoutingSchema,
  CanvasEndpointSchema,
  CanvasObjectCreateSchema,
  CanvasShapeVariantSchema,
  canvasContentCommonV4,
  canvasContentIdV4Schema,
  type CanvasObjectCreate,
} from "./canvas-content-v4";
import { canvasDiagramPort } from "./canvas-diagram-geometry";

const maxLayoutObjects = 24;
const maxLayoutExtent = 10_000;
const layoutPosition = z.number().finite().min(0).max(maxLayoutExtent);
const layoutIndex = z
  .number()
  .int()
  .min(0)
  .max(maxLayoutObjects - 1);
const shapeType = z.enum(["frame", "sticky", "ellipse", "diamond", "parallelogram"]);
const parentIndex = layoutIndex.optional();
const geometry = {
  x: layoutPosition,
  y: layoutPosition,
  width: canvasContentCommonV4.width,
  height: canvasContentCommonV4.height,
  color: CanvasColorSchema,
  parentIndex,
};
const endpoint = z.strictObject({
  objectIndex: layoutIndex,
  anchor: CanvasEndpointSchema.shape.anchor.unwrap(),
});
const layoutObject = z.discriminatedUnion("type", [
  z.strictObject({ ...geometry, type: shapeType }),
  z.strictObject({ ...geometry, type: z.literal("rect"), shapeVariant: CanvasShapeVariantSchema }),
  z.strictObject({
    type: z.literal("connector"),
    parentIndex,
    from: endpoint,
    to: endpoint,
    routing: CanvasConnectorRoutingSchema,
    lineStyle: CanvasConnectorLineStyleSchema,
    lineColor: CanvasConnectorLineColorSchema,
    startMarker: CanvasConnectorMarkerSchema,
    endMarker: CanvasConnectorMarkerSchema,
    strokeWidth: canvasContentCommonV4.strokeWidth.unwrap(),
    opacity: canvasContentCommonV4.opacity.unwrap(),
  }),
]);
export type WorkshopCanvasLayoutObject = z.infer<typeof layoutObject>;

function hasValidLayoutRelationships(objects: WorkshopCanvasLayoutObject[]) {
  return objects.every((object, index) => {
    if (object.type === "connector") {
      const { from, to } = object;
      if (from.objectIndex === to.objectIndex) return false;
      for (const { objectIndex } of [from, to]) {
        const shape = objects[objectIndex];
        if (!shape || shape.type === "connector") return false;
      }
    }

    const seen = new Set([index]);
    let parent = object.parentIndex;
    while (parent !== undefined) {
      const frame = objects[parent];
      if (frame?.type !== "frame" || seen.has(parent)) return false;
      seen.add(parent);
      parent = frame.parentIndex;
    }
    return true;
  });
}

const layoutObjects = z
  .array(layoutObject)
  .min(1)
  .max(maxLayoutObjects)
  .refine((objects) => {
    const shapes = objects.filter((object) => object.type !== "connector");
    return (
      shapes.some(({ x }) => x === 0) &&
      shapes.some(({ y }) => y === 0) &&
      shapes.every(
        ({ x, y, width, height }) => x + width <= maxLayoutExtent && y + height <= maxLayoutExtent,
      )
    );
  }, "Use an origin-relative layout up to 10,000 units wide and tall")
  .refine(hasValidLayoutRelationships, "Use valid frame parents and distinct shape endpoints");

export const WorkshopCanvasLayoutFormatSchema = z.literal("structured");
export type WorkshopCanvasLayoutFormat = z.infer<typeof WorkshopCanvasLayoutFormatSchema>;
export const WorkshopCanvasLayoutRefSchema = z.strictObject({
  canvasId: canvasContentIdV4Schema,
  canvasSeq: z.number().int().nonnegative(),
  format: WorkshopCanvasLayoutFormatSchema.optional(),
});
export type WorkshopCanvasLayoutRef = z.infer<typeof WorkshopCanvasLayoutRefSchema>;

export const WorkshopCanvasLayoutResponseSchema = z.strictObject({
  layout: z
    .strictObject({ ref: WorkshopCanvasLayoutRefSchema, objects: layoutObjects })
    .refine(
      ({ ref, objects }) =>
        ref.format === "structured" ||
        objects.every((object) => object.type !== "connector" && object.parentIndex === undefined),
      "Specify the structured format for layouts with frame relationships or connectors",
    ),
});
export type WorkshopCanvasLayoutResponse = z.infer<typeof WorkshopCanvasLayoutResponseSchema>;

export const WorkshopCanvasLayoutCatalogResponseSchema = z.strictObject({
  canvases: z
    .array(
      z.strictObject({ id: canvasContentIdV4Schema, title: z.string().trim().min(1).max(160) }),
    )
    .max(50),
  nextCursor: canvasContentIdV4Schema.nullable(),
});
export type WorkshopCanvasLayoutCatalogResponse = z.infer<
  typeof WorkshopCanvasLayoutCatalogResponseSchema
>;

type LayoutShape = Extract<CanvasObject, { type: z.infer<typeof shapeType> | "rect" }>;

function isLayoutShape(object: CanvasObject): object is LayoutShape {
  return object.type === "rect" || shapeType.options.some((type) => type === object.type);
}

function isAuthoredGeometry({ idea, geometricGroupId, rotation }: CanvasObject) {
  return idea === undefined && geometricGroupId === null && rotation === 0;
}

/** Copy authored geometry from retained branches with relationships local to the layout. */
export function projectWorkshopCanvasLayout(
  objects: readonly CanvasObject[],
  format?: WorkshopCanvasLayoutFormat,
): WorkshopCanvasLayoutObject[] | null {
  if (new Set(objects.map(({ id }) => id)).size !== objects.length) return null;
  const structured = format === "structured";
  const shapesByParent = new Map<string | null, LayoutShape[]>();
  for (const object of objects) {
    if (!isLayoutShape(object) || !isAuthoredGeometry(object)) continue;
    if (!structured && object.parentId !== null) continue;
    const siblings = shapesByParent.get(object.parentId);
    if (siblings) siblings.push(object);
    else shapesByParent.set(object.parentId, [object]);
  }

  const shapes = shapesByParent.get(null) ?? [];
  if (!shapes.length || shapes.length > maxLayoutObjects) return null;
  // Traverse from roots so a rejected frame also excludes every descendant.
  for (const shape of shapes) {
    if (shape.type === "frame") shapes.push(...(shapesByParent.get(shape.id) ?? []));
    if (shapes.length > maxLayoutObjects) return null;
  }

  const retained: (LayoutShape | Extract<CanvasObject, { type: "connector" }>)[] = [...shapes];
  if (structured) {
    const shapeIds = new Set(shapes.map(({ id }) => id));
    const frameIds = new Set(shapes.filter(({ type }) => type === "frame").map(({ id }) => id));
    for (const object of objects) {
      if (
        object.type === "connector" &&
        isAuthoredGeometry(object) &&
        (object.parentId === null || frameIds.has(object.parentId)) &&
        object.from.objectId !== null &&
        object.to.objectId !== null &&
        object.from.objectId !== object.to.objectId &&
        shapeIds.has(object.from.objectId) &&
        shapeIds.has(object.to.objectId)
      ) {
        retained.push(object);
        if (retained.length > maxLayoutObjects) return null;
      }
    }
  }

  retained.sort(
    (a, b) =>
      a.zIndex - b.zIndex ||
      Number(b.type === "frame") - Number(a.type === "frame") ||
      a.id.localeCompare(b.id),
  );
  const indexById = new Map(retained.map(({ id }, index) => [id, index]));
  const left = Math.min(...shapes.map(({ x }) => x));
  const top = Math.min(...shapes.map(({ y }) => y));
  const projected = retained.map((object) => {
    const parent = object.parentId === null ? {} : { parentIndex: indexById.get(object.parentId)! };
    if (object.type === "connector") {
      return {
        ...parent,
        type: object.type,
        from: { objectIndex: indexById.get(object.from.objectId!)!, anchor: object.from.anchor },
        to: { objectIndex: indexById.get(object.to.objectId!)!, anchor: object.to.anchor },
        routing: object.routing,
        lineStyle: object.lineStyle,
        lineColor: object.lineColor,
        startMarker: object.startMarker,
        endMarker: object.endMarker,
        strokeWidth: object.strokeWidth,
        opacity: object.opacity,
      };
    }
    return {
      ...parent,
      type: object.type,
      x: object.x - left,
      y: object.y - top,
      width: object.width,
      height: object.height,
      color: object.color,
      ...(object.type === "rect" && { shapeVariant: object.shapeVariant }),
    };
  });
  const result = layoutObjects.safeParse(projected);
  return result.success ? result.data : null;
}

/** Preview and creation use the same geometry. Copies always start editable and private. */
export function instantiateWorkshopCanvasLayout(
  objects: readonly WorkshopCanvasLayoutObject[],
  allocateId: () => string,
): CanvasObjectCreate[] {
  const layout = layoutObjects.parse(objects);
  const ids = layout.map(() => canvasContentIdV4Schema.parse(allocateId()));
  if (new Set(ids).size !== ids.length) throw new Error("Layout object IDs must be unique");
  const nodes = layout.flatMap((object, index) =>
    object.type === "connector" ? [] : [{ ...object, id: ids[index]! }],
  );
  const anchoredEndpoint = ({ objectIndex, anchor }: z.infer<typeof endpoint>) => {
    const binding = { objectId: ids[objectIndex]!, anchor };
    return { ...binding, ...canvasDiagramPort({ ...binding, x: 0, y: 0 }, nodes) };
  };

  return layout.map(({ parentIndex, ...object }, zIndex) => {
    const common = {
      id: ids[zIndex]!,
      zIndex,
      parentId: parentIndex === undefined ? null : ids[parentIndex]!,
      visibility: "team",
    };
    if (object.type !== "connector")
      return CanvasObjectCreateSchema.parse({ ...object, ...common });

    const from = anchoredEndpoint(object.from);
    const to = anchoredEndpoint(object.to);
    return CanvasObjectCreateSchema.parse({
      ...object,
      ...common,
      from,
      to,
      x: Math.min(from.x, to.x),
      y: Math.min(from.y, to.y),
      // Anchor arithmetic can round slightly past the validated shape extent.
      width: Math.min(maxLayoutExtent, Math.max(1, Math.abs(from.x - to.x))),
      height: Math.min(maxLayoutExtent, Math.max(1, Math.abs(from.y - to.y))),
    });
  });
}
