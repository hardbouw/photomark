/**
 * PNG export pipeline for the Image Preparer — local, serverless port.
 *
 * The browser composes the image on a supersampled canvas and this module
 * resolves it back to the target output size with a Lanczos-3 kernel, then
 * encodes candidate PNGs and picks the best one that fits the mode's byte
 * budget. The output dimensions and byte caps are configurable per resolution
 * preset.
 *
 * It reproduces the behaviour of the original server-side Sharp pipeline:
 * supersample resolution, a lossless full-colour candidate, a ladder of
 * palette-quantised candidates, edge-weighted visual-error scoring, and a
 * selection pass that respects the soft target and the hard cap. PNG encoding
 * is provided by a vendored copy of UPNG.js.
 */

import UPNG from "./upng";
import { lanczosResample } from "./lanczos";

export { UPNG };

export type ImageCompressionMode = "bw" | "color";
export type ImageQualityLevel = 1 | 2 | 3 | 4 | 5;
export type PngCompressionMethod = "lossless" | `palette-${number}`;

/** Base byte budgets — scaled proportionally for larger resolutions. */
export const BW_IMAGE_BASE_MAX = 200 * 1024;
export const COLOR_IMAGE_BASE_MAX = 500 * 1024;
const BASE_PIXELS = 600 * 450;

export function bwImageMaxBytes(outputWidth: number, outputHeight: number): number {
  return Math.round(BW_IMAGE_BASE_MAX * ((outputWidth * outputHeight) / BASE_PIXELS));
}

export function colorImageMaxBytes(outputWidth: number, outputHeight: number): number {
  return Math.round(COLOR_IMAGE_BASE_MAX * ((outputWidth * outputHeight) / BASE_PIXELS));
}

/**
 * Highest colour count offered at each level; `null` means full 24-bit colour
 * (an unquantised lossless PNG).
 *
 *   1: 1x render, 16-colour palette
 *   2: 1x render, 256-colour palette
 *   3: 2x render, 256-colour palette
 *   4: 2x render, full colour
 *   5: 3x render, full colour
 */
const MAX_PALETTE_COLOURS: Record<ImageQualityLevel, number | null> = {
  1: 16,
  2: 256,
  3: 256,
  4: null,
  5: null,
};

const BW_SOFT_TARGETS: Record<ImageQualityLevel, number> = {
  1: 0.35,
  2: 0.55,
  3: 0.75,
  4: 0.92,
  5: 1.0,
};
const COLOR_SOFT_TARGETS: Record<ImageQualityLevel, number> = {
  1: 0.35,
  2: 0.55,
  3: 0.75,
  4: 0.92,
  5: 1.0,
};

/**
 * Palette sizes offered per export. libvips derived a PNG palette *bit depth*
 * from the requested count and PNG only allows 1, 2, 4 and 8 bits, so 256, 16,
 * 4 and 2 colours are the real distinct steps.
 */
const PALETTE_SIZES = [256, 16, 4, 2] as const;

export type CompressedPngResult = {
  buffer: Uint8Array<ArrayBuffer>;
  originalBytes: number;
  compressedBytes: number;
  method: PngCompressionMethod;
  mode: ImageCompressionMode;
  quality: ImageQualityLevel;
  renderScale: number;
  maxBytes: number;
  targetBytes: number;
  withinLimit: boolean;
  targetMet: boolean;
  lossless: boolean;
  paletteColours?: number;
  visualError: number;
  outputWidth: number;
  outputHeight: number;
};

type Candidate = {
  buffer: Uint8Array<ArrayBuffer>;
  method: PngCompressionMethod;
  lossless: boolean;
  paletteColours?: number;
};

type ScoredCandidate = Candidate & { visualError: number };

export type CompressTransparentPngOptions = {
  mode?: ImageCompressionMode;
  quality?: ImageQualityLevel;
  outputWidth: number;
  outputHeight: number;
};

function softTarget(
  mode: ImageCompressionMode,
  quality: ImageQualityLevel,
  hardCap: number,
): number {
  const fraction =
    mode === "color" ? COLOR_SOFT_TARGETS[quality] : BW_SOFT_TARGETS[quality];
  return Math.round(hardCap * fraction);
}

function clampQuality(value: number | undefined): ImageQualityLevel {
  const rounded = Math.round(value ?? 5);
  return Math.max(1, Math.min(5, rounded)) as ImageQualityLevel;
}

/**
 * Accepts the exact output size or an exact 2x/3x supersample of it, and reports
 * which one was uploaded. Anything else is a caller bug and is rejected.
 */
function resolveRenderScale(
  width: number,
  height: number,
  outputWidth: number,
  outputHeight: number,
): number {
  for (let scale = 1; scale <= 3; scale += 1) {
    if (width === outputWidth * scale && height === outputHeight * scale) {
      return scale;
    }
  }
  throw new Error(
    `Output PNG must be exactly ${outputWidth} x ${outputHeight} pixels, or an exact 2x or 3x supersample of it.`,
  );
}

/**
 * Resolve a supersampled render down to the exact output size with a Lanczos-3
 * kernel.
 */
function resolveMaster(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  renderScale: number,
  outputWidth: number,
  outputHeight: number,
): Uint8ClampedArray {
  if (renderScale === 1) return new Uint8ClampedArray(rgba);
  return lanczosResample(rgba, width, height, outputWidth, outputHeight);
}

function encodeLossless(
  rgba: Uint8ClampedArray,
  outputWidth: number,
  outputHeight: number,
): Uint8Array<ArrayBuffer> {
  const buffer = UPNG.encode([rgba], outputWidth, outputHeight, 0, undefined, true);
  return new Uint8Array(buffer);
}

function encodePalette(
  rgba: Uint8ClampedArray,
  colours: number,
  outputWidth: number,
  outputHeight: number,
): Uint8Array<ArrayBuffer> {
  const buffer = UPNG.encode([rgba], outputWidth, outputHeight, colours);
  return new Uint8Array(buffer);
}

function decodePngToRgba(buffer: Uint8Array<ArrayBuffer>): Uint8ClampedArray {
  const decoded = UPNG.decode(buffer);
  const frames = UPNG.toRGBA8(decoded);
  const frame = frames[0];
  if (!frame) throw new Error("Could not decode PNG candidate.");
  return new Uint8ClampedArray(frame);
}

function computeEdgeMap(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): Float32Array {
  const edge = new Float32Array(width * height);

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      const a = rgba[idx * 4 + 3] ?? 0;
      if (a < 16) {
        edge[idx] = 0;
        continue;
      }

      const luma = (px: number): number => {
        const off = px * 4;
        return (
          0.2126 * (rgba[off] ?? 0) +
          0.7152 * (rgba[off + 1] ?? 0) +
          0.0722 * (rgba[off + 2] ?? 0)
        );
      };

      const tl = luma((y - 1) * width + x - 1);
      const tc = luma((y - 1) * width + x);
      const tr = luma((y - 1) * width + x + 1);
      const ml = luma(y * width + x - 1);
      const mr = luma(y * width + x + 1);
      const bl = luma((y + 1) * width + x - 1);
      const bc = luma((y + 1) * width + x);
      const br = luma((y + 1) * width + x + 1);

      const gx = -tl - 2 * ml - bl + tr + 2 * mr + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const mag = Math.sqrt(gx * gx + gy * gy);
      edge[idx] = 1 + Math.min(2, mag / 64);
    }
  }

  for (let y = 0; y < height; y++) {
    edge[y * width] = 1;
    edge[y * width + width - 1] = 1;
  }
  for (let x = 0; x < width; x++) {
    edge[x] = 1;
    edge[(height - 1) * width + x] = 1;
  }

  return edge;
}

function scoreCandidate(
  candidateBuffer: Uint8Array<ArrayBuffer>,
  master: Uint8ClampedArray,
  outputWidth: number,
  outputHeight: number,
): number {
  const candidate = decodePngToRgba(candidateBuffer);
  const width = outputWidth;
  const height = outputHeight;

  const edge = computeEdgeMap(master, width, height);

  let totalError = 0;
  let pixelCount = 0;
  const ALPHA_PENALTY = 500;

  for (let i = 0; i < master.length; i += 4) {
    const pixelIdx = i / 4;
    const ma = master[i + 3] ?? 0;
    const ca = candidate[i + 3] ?? 0;

    if (ma < 4 && ca < 4) continue;

    const edgeW = edge[pixelIdx] ?? 1;
    const alphaWeight = ma >= 4 && ma <= 240 ? 2 : 1;
    const weight = edgeW * alphaWeight;

    const alphaErr = Math.abs(ma - ca);
    if (alphaErr > 0) {
      totalError += alphaErr * ALPHA_PENALTY * weight;
    }

    if (ma > 0 || ca > 0) {
      const mr = master[i] ?? 0;
      const mg = master[i + 1] ?? 0;
      const mb = master[i + 2] ?? 0;
      const cr = candidate[i] ?? 0;
      const cg = candidate[i + 1] ?? 0;
      const cb = candidate[i + 2] ?? 0;

      const rgbErr = Math.sqrt(
        (mr - cr) ** 2 + (mg - cg) ** 2 + (mb - cb) ** 2,
      );
      const alphaAvg = (ma + ca) / 510;
      totalError += rgbErr * weight * (0.2 + 0.8 * alphaAvg);
    }

    pixelCount++;
  }

  return pixelCount > 0 ? totalError / (pixelCount * ALPHA_PENALTY) : 0;
}

function selectCandidate(
  candidates: ScoredCandidate[],
  targetBytes: number,
  hardCap: number,
): { selected: ScoredCandidate; targetMet: boolean } {
  const withinTarget = candidates.filter((c) => c.buffer.length <= targetBytes);

  if (withinTarget.length > 0) {
    const best = withinTarget.reduce((a, b) =>
      a.visualError < b.visualError ? a : b,
    );
    return { selected: best, targetMet: true };
  }

  const withinCap = candidates.filter((c) => c.buffer.length <= hardCap);
  if (withinCap.length > 0) {
    const best = withinCap.reduce((a, b) =>
      a.visualError < b.visualError ? a : b,
    );
    return { selected: best, targetMet: false };
  }

  const smallest = candidates.reduce((a, b) =>
    a.buffer.length < b.buffer.length ? a : b,
  );
  return { selected: smallest, targetMet: false };
}

/**
 * Compress an RGBA bitmap (or an exact 2x/3x supersample) into the final PNG,
 * honouring the B&W and Color byte limits which scale proportionally with the
 * output resolution.
 */
export function compressTransparentPng(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options: CompressTransparentPngOptions,
): CompressedPngResult {
  const mode = options.mode ?? "bw";
  const quality = clampQuality(options.quality);
  const outputWidth = options.outputWidth;
  const outputHeight = options.outputHeight;

  const renderScale = resolveRenderScale(width, height, outputWidth, outputHeight);
  const master = resolveMaster(rgba, width, height, renderScale, outputWidth, outputHeight);

  const hardCap =
    mode === "color"
      ? colorImageMaxBytes(outputWidth, outputHeight)
      : bwImageMaxBytes(outputWidth, outputHeight);
  const target = softTarget(mode, quality, hardCap);
  const maxColours = MAX_PALETTE_COLOURS[quality];
  const allowFullColour = maxColours === null;

  const lossless = encodeLossless(master, outputWidth, outputHeight);

  // Levels 4 and 5 keep every colour whenever the budget allows it.
  if (allowFullColour && lossless.length <= target) {
    return {
      buffer: lossless,
      originalBytes: rgba.length,
      compressedBytes: lossless.length,
      method: "lossless",
      mode,
      quality,
      renderScale,
      maxBytes: hardCap,
      targetBytes: target,
      withinLimit: true,
      targetMet: true,
      lossless: true,
      visualError: 0,
      outputWidth,
      outputHeight,
    };
  }

  const paletteSizes = PALETTE_SIZES.filter(
    (size) => allowFullColour || size <= maxColours,
  );

  const paletteCandidates = paletteSizes.map((size) => {
    const buffer = encodePalette(master, size, outputWidth, outputHeight);
    return {
      buffer,
      method: `palette-${size}` as PngCompressionMethod,
      lossless: false,
      paletteColours: size,
    };
  });

  const scoredPalettes: ScoredCandidate[] = paletteCandidates.map((c) => ({
    ...c,
    visualError: scoreCandidate(c.buffer, master, outputWidth, outputHeight),
  }));

  const allCandidates: ScoredCandidate[] = allowFullColour
    ? [{ buffer: lossless, method: "lossless", lossless: true, visualError: 0 }, ...scoredPalettes]
    : scoredPalettes;

  const { selected, targetMet } = selectCandidate(
    allCandidates,
    target,
    hardCap,
  );

  return {
    buffer: selected.buffer,
    originalBytes: rgba.length,
    compressedBytes: selected.buffer.length,
    method: selected.method,
    mode,
    quality,
    renderScale,
    maxBytes: hardCap,
    targetBytes: target,
    withinLimit: selected.buffer.length <= hardCap,
    targetMet,
    lossless: selected.lossless,
    paletteColours: selected.paletteColours,
    visualError: selected.visualError,
    outputWidth,
    outputHeight,
  };
}
