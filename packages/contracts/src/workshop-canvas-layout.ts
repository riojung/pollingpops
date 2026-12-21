import { z } from "zod";
import type { CanvasObject } from "./canvas-boards";
import {
  CanvasColorSchema,
  CanvasObjectCreateSchema,
  CanvasShapeVariantSchema,
  canvasContentCommonV4,
  canvasContentIdV4Schema,
  type CanvasObjectCreate,
} from "./canvas-content-v4";

const maxLayoutObjects = 24;
const maxLayoutExtent = 10_000;
const layoutPosition = z.number().finite().min(0).max(maxLayoutExtent);
const shapeType = z.enum(["frame", "sticky", "ellipse", "diamond", "parallelogram"]);
const geometry = {
  x: layoutPosition,
  y: layoutPosition,
  width: canvasContentCommonV4.width,
  height: canvasContentCommonV4.height,
  color: CanvasColorSchema,
};
const layoutObject = z.discriminatedUnion("type", [
  z.strictObject({ ...geometry, type: shapeType }),
  z.strictObject({ ...geometry, type: z.literal("rect"), shapeVariant: CanvasShapeVariantSchema }),
]);
export type WorkshopCanvasLayoutObject = z.infer<typeof layoutObject>;

const layoutObjects = z
  .array(layoutObject)
  .min(1)
  .max(maxLayoutObjects)
  .refine(
    (objects) =>
      objects.some(({ x }) => x === 0) &&
      objects.some(({ y }) => y === 0) &&
      objects.every(
        ({ x, y, width, height }) => x + width <= maxLayoutExtent && y + height <= maxLayoutExtent,
      ),
    "Use an origin-relative layout up to 10,000 units wide and tall",
  );

export const WorkshopCanvasLayoutRefSchema = z.strictObject({
  canvasId: canvasContentIdV4Schema,
  canvasSeq: z.number().int().nonnegative(),
});
export type WorkshopCanvasLayoutRef = z.infer<typeof WorkshopCanvasLayoutRefSchema>;

export const WorkshopCanvasLayoutResponseSchema = z.strictObject({
  layout: z.strictObject({ ref: WorkshopCanvasLayoutRefSchema, objects: layoutObjects }),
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

/** Keep only top-level authored shapes. Participant data and source object identity stay behind. */
export function projectWorkshopCanvasLayout(
  objects: readonly CanvasObject[],
): WorkshopCanvasLayoutObject[] | null {
  const eligible = objects
    .filter(
      ({ idea, parentId, geometricGroupId, rotation, type }) =>
        idea === undefined &&
        parentId === null &&
        geometricGroupId === null &&
        rotation === 0 &&
        (type === "rect" || shapeType.options.some((candidate) => candidate === type)),
    )
    .sort(
      (a, b) =>
        a.zIndex - b.zIndex ||
        Number(b.type === "frame") - Number(a.type === "frame") ||
        a.id.localeCompare(b.id),
    );
  if (!eligible.length || eligible.length > maxLayoutObjects) return null;
  const left = Math.min(...eligible.map(({ x }) => x));
  const top = Math.min(...eligible.map(({ y }) => y));
  const projected = eligible.map((object) => ({
    type: object.type,
    x: object.x - left,
    y: object.y - top,
    width: object.width,
    height: object.height,
    color: object.color,
    ...(object.type === "rect" && { shapeVariant: object.shapeVariant }),
  }));
  const result = layoutObjects.safeParse(projected);
  return result.success ? result.data : null;
}

/** Preview and creation use the same geometry. Copies always start editable and private. */
export function instantiateWorkshopCanvasLayout(
  objects: readonly WorkshopCanvasLayoutObject[],
  allocateId: () => string,
): CanvasObjectCreate[] {
  const ids = new Set<string>();
  return layoutObjects.parse(objects).map((object, zIndex) => {
    const id = allocateId();
    if (ids.has(id)) throw new Error("Layout object IDs must be unique");
    ids.add(id);
    return CanvasObjectCreateSchema.parse({ ...object, id, zIndex, visibility: "team" });
  });
}
