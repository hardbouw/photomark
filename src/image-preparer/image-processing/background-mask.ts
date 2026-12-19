export type RgbColor = { r: number; g: number; b: number };

export type ForegroundBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export function rgbToHex(color: RgbColor): string {
  return `#${[color.r, color.g, color.b]
    .map((value) => clampByte(value).toString(16).padStart(2, "0"))
    .join("")}`;
}

export function hexToRgb(value: string): RgbColor {
  const normalized = value.trim().replace(/^#/, "");
  const expanded = normalized.length === 3
    ? normalized.split("").map((part) => part + part).join("")
    : normalized;
  if (!/^[0-9a-f]{6}$/i.test(expanded)) {
    return { r: 255, g: 255, b: 255 };
  }
  return {
    r: Number.parseInt(expanded.slice(0, 2), 16),
    g: Number.parseInt(expanded.slice(2, 4), 16),
    b: Number.parseInt(expanded.slice(4, 6), 16),
  };
}

export function colorDistance(r: number, g: number, b: number, background: RgbColor): number {
  const dr = r - background.r;
  const dg = g - background.g;
  const db = b - background.b;
  // Weighted Euclidean distance better matches perceived RGB differences.
  return Math.sqrt((dr * dr * 0.30) + (dg * dg * 0.59) + (db * db * 0.11));
}

function median(values: number[]): number {
  if (values.length === 0) return 255;
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)] ?? 255;
}

export function estimateBackgroundColor(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): RgbColor {
  const red: number[] = [];
  const green: number[] = [];
  const blue: number[] = [];
  const edgeDepth = Math.max(1, Math.round(Math.min(width, height) * 0.035));
  const step = Math.max(1, Math.floor(Math.max(width, height) / 180));

  const add = (x: number, y: number) => {
    const index = (y * width + x) * 4;
    if ((rgba[index + 3] ?? 0) < 24) return;
    red.push(rgba[index] ?? 255);
    green.push(rgba[index + 1] ?? 255);
    blue.push(rgba[index + 2] ?? 255);
  };

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < edgeDepth; x += step) {
      add(x, y);
      add(Math.max(0, width - 1 - x), y);
    }
  }
  for (let x = 0; x < width; x += step) {
    for (let y = 0; y < edgeDepth; y += step) {
      add(x, y);
      add(x, Math.max(0, height - 1 - y));
    }
  }

  return {
    r: median(red),
    g: median(green),
    b: median(blue),
  };
}

/** Largest feather radius, in source pixels, the mask builder will honour. */
export const MAX_FEATHER_RADIUS = 24;

function clampIndex(value: number, limit: number): number {
  return value < 0 ? 0 : value >= limit ? limit - 1 : value;
}

/**
 * One separable box-blur pass with a running sum, clamping at the borders.
 *
 * `stride` is 1 for a horizontal pass and `width` for a vertical pass, so the
 * same routine serves both directions.
 */
function boxBlurPass(
  source: Uint8ClampedArray,
  target: Uint8ClampedArray,
  lineCount: number,
  lineLength: number,
  lineStride: number,
  pixelStride: number,
  radius: number,
): void {
  const window = radius * 2 + 1;
  for (let line = 0; line < lineCount; line += 1) {
    const base = line * lineStride;
    let sum = 0;
    for (let offset = -radius; offset <= radius; offset += 1) {
      sum += source[base + clampIndex(offset, lineLength) * pixelStride] ?? 0;
    }
    for (let position = 0; position < lineLength; position += 1) {
      target[base + position * pixelStride] = sum / window;
      const leaving = source[base + clampIndex(position - radius, lineLength) * pixelStride] ?? 0;
      const entering = source[base + clampIndex(position + radius + 1, lineLength) * pixelStride] ?? 0;
      sum += entering - leaving;
    }
  }
}

/**
 * Where the softened ramp reaches zero, as a level of the blurred mask.
 *
 * A blur centred on the boundary would put half the ramp *outside* the subject,
 * over pixels whose colour is the backdrop's. Those pixels then composite as a
 * backdrop-coloured halo — a grey fringe on a dark-shot subject, invisible
 * against the original backdrop and obvious on anything else. Spill
 * decontamination cannot rescue them either: they are pure backdrop, so there
 * is no blended foreground left to solve for. Pushing the zero point above the
 * 50% contour keeps the ramp on pixels that carry the subject's own colour, at
 * the cost of contracting the matte by roughly half the radius.
 */
const FEATHER_ZERO_LEVEL = 96;

/**
 * Soften a hard mask edge over `radius` source pixels.
 *
 * Two separable box passes approximate a triangular kernel, which ramps alpha
 * smoothly across the boundary instead of leaving the single-pixel step a flood
 * fill produces. Interior pixels are surrounded by equal values, so solid
 * foreground stays fully opaque and solid background stays fully clear — only
 * the band around the edge changes.
 */
export function featherMask(
  mask: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(1, Math.min(MAX_FEATHER_RADIUS, Math.round(radius)));
  const temp = new Uint8ClampedArray(mask.length);
  for (let pass = 0; pass < 2; pass += 1) {
    boxBlurPass(mask, temp, height, width, width, 1, r);
    boxBlurPass(temp, mask, width, height, 1, width, r);
  }

  const gain = 255 / (255 - FEATHER_ZERO_LEVEL);
  for (let index = 0; index < mask.length; index += 1) {
    mask[index] = ((mask[index] ?? 0) - FEATHER_ZERO_LEVEL) * gain;
  }
}

/**
 * Remove background colour spill from partially transparent cutout edges.
 *
 * An edge pixel is a blend of the object and the backdrop it was shot against:
 * `observed = a*F + (1 - a)*B`. Lowering alpha without recovering `F` leaves the
 * backdrop's colour baked into the edge, so a subject cut out of a white
 * background keeps a white rim. It is invisible against white and obvious as a
 * pale halo the moment the cutout is placed on anything darker. Solving for `F`
 * removes the rim and leaves a clean edge on any background.
 *
 * Dividing by `a` amplifies noise as alpha approaches zero, so the correction is
 * ramped in over the faintest pixels and every channel is clamped.
 */
export function decontaminateBackgroundSpill(
  rgba: Uint8ClampedArray,
  background: RgbColor,
): void {
  // Below RAMP_START a pixel is too faint to invert reliably; by RAMP_FULL the
  // recovered colour is trustworthy enough to apply outright.
  const RAMP_START = 0.04;
  const RAMP_FULL = 0.35;

  for (let index = 0; index < rgba.length; index += 4) {
    const alpha = (rgba[index + 3] ?? 255) / 255;
    if (alpha >= 0.99 || alpha <= RAMP_START) continue;

    const strength = Math.min(1, (alpha - RAMP_START) / (RAMP_FULL - RAMP_START));
    for (let channel = 0; channel < 3; channel += 1) {
      const observed = rgba[index + channel] ?? 0;
      const backdrop =
        channel === 0 ? background.r : channel === 1 ? background.g : background.b;
      const recovered = (observed - (1 - alpha) * backdrop) / alpha;
      rgba[index + channel] = clampByte(observed + strength * (recovered - observed));
    }
  }
}

/**
 * Build an alpha mask by flood-filling only background-like pixels connected to
 * the outside edge. This avoids deleting pale product details enclosed inside
 * the foreground object.
 *
 * `tolerance` alone decides what counts as background, producing a hard mask.
 * `feather` then softens that boundary over a radius measured in *source
 * pixels*. Keeping the two separate matters: a colour-distance ramp cannot
 * soften a high-contrast edge at all — there are no intermediate colours for it
 * to act on — and widening such a ramp only drags saturated foreground colours
 * into it, turning the whole subject translucent instead of smoothing its edge.
 */
export function buildBackgroundMask(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  background: RgbColor,
  tolerance: number,
  feather: number,
): Uint8ClampedArray {
  const pixelCount = width * height;
  const mask = new Uint8ClampedArray(pixelCount);
  mask.fill(255);
  if (pixelCount === 0) return mask;

  const visited = new Uint8Array(pixelCount);
  const queue = new Int32Array(pixelCount);
  let read = 0;
  let write = 0;
  const maxDistance = Math.max(0, tolerance);

  const tryQueue = (pixelIndex: number) => {
    if (pixelIndex < 0 || pixelIndex >= pixelCount || visited[pixelIndex]) return;
    visited[pixelIndex] = 1;
    const rgbaIndex = pixelIndex * 4;
    if ((rgba[rgbaIndex + 3] ?? 255) === 0) {
      mask[pixelIndex] = 0;
      queue[write++] = pixelIndex;
      return;
    }
    const distance = colorDistance(
      rgba[rgbaIndex] ?? 0,
      rgba[rgbaIndex + 1] ?? 0,
      rgba[rgbaIndex + 2] ?? 0,
      background,
    );
    if (distance <= maxDistance) {
      mask[pixelIndex] = 0;
      queue[write++] = pixelIndex;
    }
  };

  for (let x = 0; x < width; x += 1) {
    tryQueue(x);
    tryQueue((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    tryQueue(y * width);
    tryQueue(y * width + width - 1);
  }

  while (read < write) {
    const pixelIndex = queue[read++] ?? 0;
    const x = pixelIndex % width;
    const y = Math.floor(pixelIndex / width);
    if (x > 0) tryQueue(pixelIndex - 1);
    if (x + 1 < width) tryQueue(pixelIndex + 1);
    if (y > 0) tryQueue(pixelIndex - width);
    if (y + 1 < height) tryQueue(pixelIndex + width);
  }

  if (feather > 0) featherMask(mask, width, height, feather);

  // Transparency already present in the source always wins over the mask.
  for (let pixelIndex = 0; pixelIndex < pixelCount; pixelIndex += 1) {
    const existingAlpha = rgba[pixelIndex * 4 + 3] ?? 255;
    if (existingAlpha < 255) {
      mask[pixelIndex] = Math.min(mask[pixelIndex] ?? 255, existingAlpha);
    }
  }

  return mask;
}

export function findForegroundBounds(
  mask: Uint8ClampedArray,
  width: number,
  height: number,
  threshold = 24,
): ForegroundBounds | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if ((mask[y * width + x] ?? 0) <= threshold) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}
