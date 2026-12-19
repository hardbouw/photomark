import type { EditorTransform } from "../image-processing/editor-transform";
import { paintDrawObjects, type DrawObject } from "../image-processing/draw-objects";
import type { OutputBackgroundMode } from "../types";

/**
 * Compose the final output canvas.
 *
 * The working canvas holds the edited pixels in source-image space (masked,
 * B&W-enhanced, spill-decontaminated). It is transformed onto an empty canvas of
 * `outputWidth * renderScale × outputHeight * renderScale` with the current
 * transform, above either a transparent or solid-colour background, so a
 * high-quality downscale to the target resolution can happen afterwards.
 */
export function composeOutputCanvas(args: {
  working: HTMLCanvasElement;
  sourceWidth: number;
  sourceHeight: number;
  transform: EditorTransform;
  renderScale: number;
  outputWidth: number;
  outputHeight: number;
  outputBackgroundMode: OutputBackgroundMode;
  outputBackgroundColor: string;
  /** Editable Line/Ellipse objects, composited in the same pass as the
   *  bitmap so exports match the live preview exactly. Editor-only overlays
   *  (rulers, guides, selection handles) are never passed here. */
  drawObjects?: readonly DrawObject[];
}): HTMLCanvasElement | null {
  const {
    working,
    sourceWidth,
    sourceHeight,
    transform,
    renderScale,
    outputWidth,
    outputHeight,
    outputBackgroundMode,
    outputBackgroundColor,
    drawObjects,
  } = args;
  const output = document.createElement("canvas");
  output.width = outputWidth * renderScale;
  output.height = outputHeight * renderScale;
  const ctx = output.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, output.width, output.height);
  if (outputBackgroundMode === "color") {
    ctx.fillStyle = outputBackgroundColor;
    ctx.fillRect(0, 0, output.width, output.height);
  }
  ctx.save();
  ctx.scale(renderScale, renderScale);
  ctx.translate(transform.x, transform.y);
  ctx.rotate((transform.rotation * Math.PI) / 180);
  ctx.scale(
    transform.scale * (transform.flipHorizontal ? -1 : 1),
    transform.scale * (transform.flipVertical ? -1 : 1),
  );
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(working, -sourceWidth / 2, -sourceHeight / 2);
  if (drawObjects && drawObjects.length > 0) {
    ctx.translate(-sourceWidth / 2, -sourceHeight / 2);
    paintDrawObjects(ctx, drawObjects);
  }
  ctx.restore();
  return output;
}

/**
 * Extract the raw RGBA bitmap of a canvas for local processing.
 */
export function canvasToRgba(canvas: HTMLCanvasElement): {
  data: Uint8ClampedArray;
  width: number;
  height: number;
} {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas is unavailable.");
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { data: new Uint8ClampedArray(image.data), width: canvas.width, height: canvas.height };
}
