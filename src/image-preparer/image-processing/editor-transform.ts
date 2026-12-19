/**
 * Pure transform maths shared by the Image Preparer editor.
 *
 * Kept out of the client component so the clamping and fit rules can be tested
 * without a DOM, and so the preview, export, and pointer mapping all resolve the
 * same transform.
 */

export const MIN_SCALE = 0.05;
export const MAX_SCALE = 4;

/** Safe margin left around a fitted image so edges never touch the bitmap border. */
export const FIT_MARGIN = 0.94;

export type EditorTransform = {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  flipHorizontal: boolean;
  flipVertical: boolean;
};

export type ForegroundBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export function createDefaultTransform(outputWidth: number, outputHeight: number): EditorTransform {
  return {
    x: outputWidth / 2,
    y: outputHeight / 2,
    scale: 1,
    rotation: 0,
    flipHorizontal: false,
    flipVertical: false,
  };
}

export function clampScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));
}

/** Normalise a rotation into the -180..180 range the slider uses. */
export function normalizeRotation(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  let value = degrees % 360;
  if (value > 180) value -= 360;
  if (value <= -180) value += 360;
  return value;
}

/**
 * Fit the foreground bounds inside the output bitmap.
 *
 * The scale is always clamped to the same limits the zoom controls use, the
 * aspect ratio is preserved, a safe margin is left around the image, and the
 * current rotation and flips are accounted for so the fitted result stays inside
 * the bitmap after a rotation.
 */
export function computeFitTransform(args: {
  bounds: ForegroundBounds;
  sourceWidth: number;
  sourceHeight: number;
  transform: EditorTransform;
  mode: "width" | "height" | "both";
  outputWidth: number;
  outputHeight: number;
}): EditorTransform {
  const { bounds, sourceWidth, sourceHeight, transform, mode, outputWidth, outputHeight } = args;
  const radians = (transform.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);

  const width = Math.max(1, bounds.width);
  const height = Math.max(1, bounds.height);

  // Axis-aligned bounding box of the rotated foreground, per unit of scale.
  const rotatedWidth = Math.abs(width * cos) + Math.abs(height * sin);
  const rotatedHeight = Math.abs(width * sin) + Math.abs(height * cos);

  const scaleWidth = (outputWidth * FIT_MARGIN) / Math.max(1, rotatedWidth);
  const scaleHeight = (outputHeight * FIT_MARGIN) / Math.max(1, rotatedHeight);
  const requested =
    mode === "width"
      ? scaleWidth
      : mode === "height"
        ? scaleHeight
        : Math.min(scaleWidth, scaleHeight);

  const scale = clampScale(requested);

  // Offset from the source centre to the foreground centre, in canvas units.
  const offsetX =
    (bounds.x + width / 2 - sourceWidth / 2) *
    scale *
    (transform.flipHorizontal ? -1 : 1);
  const offsetY =
    (bounds.y + height / 2 - sourceHeight / 2) *
    scale *
    (transform.flipVertical ? -1 : 1);

  return {
    ...transform,
    scale,
    x: outputWidth / 2 - (offsetX * cos - offsetY * sin),
    y: outputHeight / 2 - (offsetX * sin + offsetY * cos),
  };
}

/**
 * Move the image so the centre of its *visible* foreground lands on the centre
 * of the output bitmap.
 *
 * The bitmap may carry transparent (or background-masked) padding around the
 * real object, so centring the bitmap centre would leave the object off-centre.
 * This keeps the current scale, rotation and flips and only repositions the
 * transform so the visible content centre — computed from `bounds` — sits at
 * the output centre.
 */
export function computeCenterTransform(args: {
  bounds: ForegroundBounds;
  sourceWidth: number;
  sourceHeight: number;
  transform: EditorTransform;
  outputWidth: number;
  outputHeight: number;
}): EditorTransform {
  const { bounds, sourceWidth, sourceHeight, transform, outputWidth, outputHeight } = args;
  const radians = (transform.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);

  const width = Math.max(1, bounds.width);
  const height = Math.max(1, bounds.height);

  // Offset from the source centre to the visible-content centre, in source
  // pixels, with the same flip convention the renderer uses.
  const offsetX =
    (bounds.x + width / 2 - sourceWidth / 2) *
    (transform.flipHorizontal ? -1 : 1);
  const offsetY =
    (bounds.y + height / 2 - sourceHeight / 2) *
    (transform.flipVertical ? -1 : 1);

  return {
    ...transform,
    x: outputWidth / 2 - (offsetX * cos - offsetY * sin) * transform.scale,
    y: outputHeight / 2 - (offsetX * sin + offsetY * cos) * transform.scale,
  };
}

/**
 * Map a point on the displayed canvas back into source-image pixels.
 *
 * `canvasX`/`canvasY` are in logical output units, so the caller converts
 * from CSS pixels first and high-DPI backing-store scaling never leaks in here.
 */
export function canvasPointToSource(args: {
  canvasX: number;
  canvasY: number;
  sourceWidth: number;
  sourceHeight: number;
  transform: EditorTransform;
}): { x: number; y: number } | null {
  const { canvasX, canvasY, sourceWidth, sourceHeight, transform } = args;
  if (!transform.scale) return null;
  const dx = canvasX - transform.x;
  const dy = canvasY - transform.y;
  const radians = (-transform.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const rotatedX = dx * cos - dy * sin;
  const rotatedY = dx * sin + dy * cos;
  const x =
    (rotatedX / transform.scale) * (transform.flipHorizontal ? -1 : 1) +
    sourceWidth / 2;
  const y =
    (rotatedY / transform.scale) * (transform.flipVertical ? -1 : 1) +
    sourceHeight / 2;
  if (x < 0 || y < 0 || x >= sourceWidth || y >= sourceHeight) return null;
  return { x, y };
}
