/**
 * Loads a user-selected image file into the editor's source pixel buffers.
 *
 * Decodes with `createImageBitmap` honouring EXIF orientation, downsamples very
 * large sources to a working maximum edge, auto-detects the background colour
 * and the B&W / Color mode, and builds the initial background mask. Everything
 * happens entirely on the local machine.
 */

import {
  buildBackgroundMask,
  estimateBackgroundColor,
  hexToRgb,
  rgbToHex,
} from "./background-mask";
import { detectImageColorMode } from "./bw-conversion";
import type { Pixels, ImagePreparationMode } from "../types";

export const MAX_SOURCE_EDGE = 2400;
export const ACCEPTED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export const DEFAULT_MASK_TOLERANCE = 28;
/** Feather is a radius in source pixels; a couple of pixels is enough to
 *  anti-alias the flood fill's hard boundary without eroding fine detail. */
export const DEFAULT_MASK_FEATHER = 2;

export type LoadedImage = {
  pixels: Pixels;
  background: string;
  imageMode: ImagePreparationMode;
  /** Dimensions of the original file before working-size downsampling. */
  sourceWidth: number;
  sourceHeight: number;
};

export function isAcceptedImageFile(file: File): boolean {
  return ACCEPTED_TYPES.has(file.type);
}

/** Decode any Blob into its raw RGBA bitmap (PNG/JPEG/WebP). */
export async function blobToRgba(blob: Blob): Promise<{
  data: Uint8ClampedArray;
  width: number;
  height: number;
}> {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas is unavailable in this browser.");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { data: new Uint8ClampedArray(image.data), width: canvas.width, height: canvas.height };
  } finally {
    bitmap.close();
  }
}

export async function loadImageFile(file: File): Promise<LoadedImage> {
  if (!isAcceptedImageFile(file)) {
    throw new Error("Unsupported file. Use PNG, JPEG, or WebP.");
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error("Image exceeds the 25 MB upload limit.");
  }

  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const originalWidth = bitmap.width;
    const originalHeight = bitmap.height;
    const ratio = Math.min(1, MAX_SOURCE_EDGE / Math.max(originalWidth, originalHeight));
    const width = Math.max(1, Math.round(originalWidth * ratio));
    const height = Math.max(1, Math.round(originalHeight * ratio));

    const source = document.createElement("canvas");
    source.width = width;
    source.height = height;
    const ctx = source.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas is unavailable in this browser.");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, width, height);

    const imageData = ctx.getImageData(0, 0, width, height);
    const rgba = new Uint8ClampedArray(imageData.data);
    const detected = rgbToHex(estimateBackgroundColor(imageData.data, width, height));
    const detectedMode = detectImageColorMode(imageData.data);
    const alpha = buildBackgroundMask(
      rgba,
      width,
      height,
      hexToRgb(detected),
      DEFAULT_MASK_TOLERANCE,
      DEFAULT_MASK_FEATHER,
    );

    const pixels: Pixels = {
      rgba,
      alpha,
      selection: new Uint8Array(width * height),
      selectionActive: false,
      width,
      height,
    };

    return {
      pixels,
      background: detected,
      imageMode: detectedMode,
      sourceWidth: originalWidth,
      sourceHeight: originalHeight,
    };
  } finally {
    bitmap.close();
  }
}
