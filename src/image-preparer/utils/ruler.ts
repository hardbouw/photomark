/**
 * Ruler and guideline coordinate maths for the editor workspace.
 *
 * Rulers and guidelines live in *output pixel* coordinates (0..outputWidth
 * along x, 0..outputHeight along y), never CSS pixels. Converting to a
 * displayed position happens on demand with the current canvas display width,
 * so a zoomed-in or resized canvas still reports the same output-pixel value.
 */

const MAJOR_STEPS = [1, 2, 5, 10, 25, 50, 100, 200, 250, 500, 1000];

/**
 * Pick a readable major tick interval for a ruler spanning `pixelCount` output
 * pixels. Aims for ~10-14 labelled ticks across the ruler, then snaps to a
 * round number so labels stay easy to read.
 */
export function pickRulerStep(pixelCount: number): number {
  const count = Math.max(1, pixelCount);
  const target = 12;
  for (const step of MAJOR_STEPS) {
    if (count / step <= target) return step;
  }
  return MAJOR_STEPS[MAJOR_STEPS.length - 1] ?? 1000;
}

/**
 * Minor tick interval, chosen so each major gap splits into a whole number of
 * small ticks without ever reaching every single pixel.
 */
export function pickMinorStep(majorStep: number): number {
  const major = Math.max(1, majorStep);
  if (major % 5 === 0) return major / 5;
  if (major % 2 === 0) return major / 2;
  return 1;
}

/**
 * Convert an output-pixel position into a CSS-pixel position for the current
 * canvas display width. Returns 0 for a degenerate canvas.
 */
export function outputToCss(position: number, pixelCount: number, cssWidth: number): number {
  if (pixelCount <= 0 || cssWidth <= 0) return 0;
  return (position / pixelCount) * cssWidth;
}

/**
 * Convert a CSS-pixel offset (relative to the canvas's left/top edge) into an
 * output-pixel coordinate. Returns 0 for a degenerate canvas.
 */
export function cssToOutput(cssPosition: number, cssWidth: number, pixelCount: number): number {
  if (pixelCount <= 0 || cssWidth <= 0) return 0;
  return (cssPosition / cssWidth) * pixelCount;
}

/** Clamp a guideline position into the current output bounds. */
export function clampGuide(position: number, pixelCount: number): number {
  if (!Number.isFinite(position)) return 0;
  return Math.max(0, Math.min(pixelCount, position));
}

/** How close two guide positions have to be to count as "the same slot". */
const GUIDE_SLOT_TOLERANCE = 1;

/**
 * Pick a sensible position for a new guideline added via a button rather than
 * a drag: 200px, then the next free 50px increment (250, 300, 350, ...) if
 * 200 is already taken, clamped to stay inside the canvas.
 *
 * `existingPositions` are the current guides of the same orientation, in
 * output-pixel coordinates.
 */
export function nextGuidePosition(existingPositions: readonly number[], pixelCount: number): number {
  const limit = Math.max(0, pixelCount);
  const isOccupied = (candidate: number) =>
    existingPositions.some((p) => Math.abs(p - candidate) <= GUIDE_SLOT_TOLERANCE);

  const start = Math.min(200, limit);
  for (let candidate = start; candidate <= limit; candidate += 50) {
    if (!isOccupied(candidate)) return candidate;
  }
  // Every 50px slot from 200 to the edge is taken (or the canvas is smaller
  // than 200px) — fall back to the centre, which is very unlikely to also be
  // occupied, and clamp defensively either way.
  const fallback = limit / 2;
  if (!isOccupied(fallback)) return clampGuide(fallback, limit);
  // Last resort: first free integer position, so the button always does something.
  for (let candidate = 0; candidate <= limit; candidate += 1) {
    if (!isOccupied(candidate)) return candidate;
  }
  return clampGuide(start, limit);
}
