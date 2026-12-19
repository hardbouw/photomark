import type { Point } from "./editor-mask";

/**
 * Editor-level drawn shapes that stay editable after creation, instead of
 * being flattened into the source bitmap immediately.
 *
 * Only Line and Ellipse (which also covers circles — drag a square bounding
 * box) become objects. Brush and Rectangle keep the original paint-directly-
 * into-the-bitmap behaviour, since freehand strokes have no natural "move as
 * a unit" semantics and were not asked for.
 *
 * Coordinates are in source-bitmap pixels, the same space the mask/eraser
 * tools use, so objects stay correctly positioned as the image is panned,
 * scaled, or rotated — the same transform that places the bitmap places them.
 */
export type DrawObjectKind = "line" | "ellipse";

export type DrawObject = {
  id: string;
  kind: DrawObjectKind;
  color: string;
  strokeWidth: number;
  /** Line endpoints, or the ellipse's bounding-box corners. */
  p1: Point;
  p2: Point;
};

let nextId = 0;

/** A collision-free-enough id for one editing session (not persisted). */
export function createDrawObjectId(): string {
  nextId += 1;
  return `draw-${Date.now()}-${nextId}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createDrawObject(
  kind: DrawObjectKind,
  p1: Point,
  p2: Point,
  color: string,
  strokeWidth: number,
): DrawObject {
  return { id: createDrawObjectId(), kind, color, strokeWidth, p1, p2 };
}

/**
 * Paint every object onto `ctx`, which must already be positioned in
 * source-bitmap-pixel space (the same space `p1`/`p2` are stored in).
 *
 * Used by both the live preview (inside the image's rotate/scale transform)
 * and the export composer (`composeOutputCanvas`), so drawn objects always
 * render identically in the editor and in the exported PNG.
 */
export function paintDrawObjects(ctx: CanvasRenderingContext2D, objects: readonly DrawObject[]): void {
  for (const object of objects) {
    ctx.save();
    ctx.strokeStyle = object.color;
    ctx.lineWidth = Math.max(1, object.strokeWidth);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    if (object.kind === "line") {
      ctx.moveTo(object.p1.x, object.p1.y);
      ctx.lineTo(object.p2.x, object.p2.y);
    } else {
      const centreX = (object.p1.x + object.p2.x) / 2;
      const centreY = (object.p1.y + object.p2.y) / 2;
      const radiusX = Math.max(0.01, Math.abs(object.p2.x - object.p1.x) / 2);
      const radiusY = Math.max(0.01, Math.abs(object.p2.y - object.p1.y) / 2);
      ctx.ellipse(centreX, centreY, radiusX, radiusY, 0, 0, Math.PI * 2);
    }
    ctx.stroke();
    ctx.restore();
  }
}

/** Shortest distance from `point` to the segment `a`-`b`. */
function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(point.x - projX, point.y - projY);
}

/** Approximate distance from `point` to an ellipse's outline (its stroke). */
function distanceToEllipseEdge(point: Point, object: DrawObject): number {
  const centreX = (object.p1.x + object.p2.x) / 2;
  const centreY = (object.p1.y + object.p2.y) / 2;
  const radiusX = Math.max(0.01, Math.abs(object.p2.x - object.p1.x) / 2);
  const radiusY = Math.max(0.01, Math.abs(object.p2.y - object.p1.y) / 2);
  const normalisedRadius = Math.hypot((point.x - centreX) / radiusX, (point.y - centreY) / radiusY);
  // Scale the normalised (distance-from-1) gap back into pixels using the
  // smaller axis, a reasonable approximation for a stroke hit test.
  return Math.abs(normalisedRadius - 1) * Math.min(radiusX, radiusY);
}

/** Distance from `point` to the nearest part of an object's visible stroke. */
export function distanceToDrawObject(point: Point, object: DrawObject): number {
  return object.kind === "line"
    ? distanceToSegment(point, object.p1, object.p2)
    : distanceToEllipseEdge(point, object);
}

/**
 * Find the topmost object within `tolerance` pixels of `point`, or null.
 * Objects are searched last-drawn-first so an on-top object wins overlaps.
 */
export function hitTestDrawObjects(
  objects: readonly DrawObject[],
  point: Point,
  tolerance: number,
): DrawObject | null {
  for (let index = objects.length - 1; index >= 0; index -= 1) {
    const object = objects[index]!;
    const margin = Math.max(tolerance, object.strokeWidth / 2 + tolerance);
    if (distanceToDrawObject(point, object) <= margin) return object;
  }
  return null;
}

/** Translate an object by (dx, dy) source pixels. */
export function moveDrawObject(object: DrawObject, dx: number, dy: number): DrawObject {
  return {
    ...object,
    p1: { x: object.p1.x + dx, y: object.p1.y + dy },
    p2: { x: object.p2.x + dx, y: object.p2.y + dy },
  };
}

/** Axis-aligned bounding box of an object, in source pixels. */
export function drawObjectBounds(object: DrawObject): { minX: number; minY: number; maxX: number; maxY: number } {
  return {
    minX: Math.min(object.p1.x, object.p2.x),
    minY: Math.min(object.p1.y, object.p2.y),
    maxX: Math.max(object.p1.x, object.p2.x),
    maxY: Math.max(object.p1.y, object.p2.y),
  };
}
