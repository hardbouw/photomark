import { colorDistance, type RgbColor } from "./background-mask";

export type Point = { x: number; y: number };

export function floodSelect(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  startX: number,
  startY: number,
  tolerance: number,
  contiguous = true,
): Uint8Array {
  const count = width * height;
  const selected = new Uint8Array(count);
  if (startX < 0 || startY < 0 || startX >= width || startY >= height || count === 0) return selected;
  const start = startY * width + startX;
  const offset = start * 4;
  const target: RgbColor = { r: rgba[offset] ?? 0, g: rgba[offset + 1] ?? 0, b: rgba[offset + 2] ?? 0 };
  const matches = (index: number) => {
    const i = index * 4;
    return (rgba[i + 3] ?? 0) > 0 && colorDistance(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0, target) <= tolerance;
  };
  if (!contiguous) {
    for (let index = 0; index < count; index += 1) if (matches(index)) selected[index] = 1;
    return selected;
  }
  const visited = new Uint8Array(count);
  const queue = new Int32Array(count);
  let read = 0;
  let write = 0;
  queue[write++] = start;
  visited[start] = 1;
  while (read < write) {
    const index = queue[read++] ?? 0;
    if (!matches(index)) continue;
    selected[index] = 1;
    const x = index % width;
    const y = Math.floor(index / width);
    const add = (next: number) => {
      if (next < 0 || next >= count || visited[next]) return;
      visited[next] = 1;
      queue[write++] = next;
    };
    if (x > 0) add(index - 1);
    if (x + 1 < width) add(index + 1);
    if (y > 0) add(index - width);
    if (y + 1 < height) add(index + width);
  }
  return selected;
}

export function combineSelection(current: Uint8Array, next: Uint8Array, mode: "replace" | "add" | "subtract"): Uint8Array {
  const output = new Uint8Array(current.length);
  for (let i = 0; i < current.length; i += 1) {
    output[i] = mode === "replace" ? next[i] : mode === "add" ? (current[i] || next[i] ? 1 : 0) : (current[i] && !next[i] ? 1 : 0);
  }
  return output;
}

export function deleteSelection(alpha: Uint8ClampedArray, selection: Uint8Array): void {
  for (let i = 0; i < selection.length; i += 1) if (selection[i]) alpha[i] = 0;
}

export type EraserShape = "circle" | "square";

/** How the source bitmap currently sits relative to the canvas. */
export type CanvasOrientation = {
  rotation: number;
  flipHorizontal: boolean;
  flipVertical: boolean;
};

const IDENTITY_ORIENTATION: CanvasOrientation = {
  rotation: 0,
  flipHorizontal: false,
  flipVertical: false,
};

/**
 * Erase a circular or square footprint centred on `point` (in source-bitmap
 * pixels).
 *
 * `radius` is half the pointer's on-canvas size, in source pixels, so the
 * erased area matches the pointer preview exactly for both shapes.
 *
 * The footprint itself must stay level with the canvas, not with the source
 * bitmap's local axes — otherwise a square/rectangular footprint would rotate
 * along with the image. `orientation` is the image's current transform
 * (rotation + flips); every source-space offset from `point` is mapped into
 * canvas-aligned axes before the shape's distance metric is applied, so the
 * erased area is always level with what the user sees, regardless of image
 * rotation. A circular footprint is unaffected by this (a Euclidean disc is
 * rotation-invariant) but is routed through the same maths for one code path.
 */
export function eraseShape(
  alpha: Uint8ClampedArray,
  width: number,
  height: number,
  point: Point,
  radius: number,
  hardness: number,
  shape: EraserShape = "circle",
  orientation: CanvasOrientation = IDENTITY_ORIENTATION,
): void {
  const radians = (orientation.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const flipH = orientation.flipHorizontal ? -1 : 1;
  const flipV = orientation.flipVertical ? -1 : 1;

  // Bounding box in source pixels that safely contains the canvas-aligned
  // footprint once it's mapped back through the inverse rotation — same
  // axis-aligned-bbox-of-a-rotated-box formula used by computeFitTransform.
  const reach = radius * (Math.abs(cos) + Math.abs(sin));
  const minX = Math.max(0, Math.floor(point.x - reach));
  const maxX = Math.min(width - 1, Math.ceil(point.x + reach));
  const minY = Math.max(0, Math.floor(point.y - reach));
  const maxY = Math.min(height - 1, Math.ceil(point.y + reach));
  const hardRadius = radius * Math.max(0, Math.min(1, hardness));
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = (x - point.x) * flipH;
      const dy = (y - point.y) * flipV;
      // Rotate the source-space offset into canvas-aligned axes so the
      // footprint's orientation follows the canvas, not the bitmap.
      const canvasDx = dx * cos - dy * sin;
      const canvasDy = dx * sin + dy * cos;
      // Chebyshev distance draws the square footprint; Euclidean draws the circle.
      const distance =
        shape === "square"
          ? Math.max(Math.abs(canvasDx), Math.abs(canvasDy))
          : Math.hypot(canvasDx, canvasDy);
      if (distance > radius) continue;
      const strength = distance <= hardRadius || radius === hardRadius ? 1 : 1 - ((distance - hardRadius) / Math.max(1, radius - hardRadius));
      const index = y * width + x;
      alpha[index] = Math.max(0, Math.round((alpha[index] ?? 255) * (1 - strength)));
    }
  }
}

export function interpolatePoints(from: Point, to: Point, spacing: number): Point[] {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = Math.max(1, Math.ceil(distance / Math.max(1, spacing)));
  return Array.from({ length: steps }, (_, i) => ({
    x: from.x + ((to.x - from.x) * (i + 1)) / steps,
    y: from.y + ((to.y - from.y) * (i + 1)) / steps,
  }));
}
