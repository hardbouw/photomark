/**
 * Transparency tools, ported from Toolify's Image Preparer (lib/image-tools/background-mask.ts and editor-mask.ts):
 * background colour detection, border flood-fill background removal with tolerance and feather, background
 * spill decontamination, magic-wand selection, and a soft eraser (plus a restore mode).
 *
 * The mask is an alpha channel (0–255) at preview resolution, kept separately from the image so the
 * original is never modified. Output alpha = min(image alpha, mask), upscaled to full resolution on export.
 */
import type { AlphaMask, Doc } from '../doc/model';

export type RGB = { r: number; g: number; b: number };

export const DEFAULT_REMOVE_TOLERANCE = 28;
export const DEFAULT_FEATHER = 2;
export const MAX_TOLERANCE = 160;
export const MAX_FEATHER = 24;
const FEATHER_ZERO_LEVEL = 96; // the blurred ramp is remapped so 96/255 → 0: chokes the matte, removing halo

export const hexToRgb = (hex: string): RGB => {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
};
export const rgbToHex = ({ r, g, b }: RGB) =>
  '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

/** Perceptually weighted RGB distance (0 … ~255). */
export function colorDistance(r: number, g: number, b: number, c: RGB): number {
  const dr = r - c.r, dg = g - c.g, db = b - c.b;
  return Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11);
}

// ── source pixels ─────────────────────────────────────────────────

export type Pixels = { rgba: Uint8ClampedArray; w: number; h: number };
let pixCache: { doc: Doc; px: Pixels } | null = null;

/** RGBA of the preview bitmap (the resolution masks live at). */
export function previewPixels(doc: Doc): Pixels {
  if (pixCache?.doc === doc) return pixCache.px;
  const w = doc.preview.width, h = doc.preview.height;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(doc.preview, 0, 0);
  const px = { rgba: ctx.getImageData(0, 0, w, h).data, w, h };
  pixCache = { doc, px };
  return px;
}

// ── background detection and removal ──────────────────────────────

const median = (v: number[]) => {
  if (!v.length) return 255;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Median colour of a band (~3.5% deep) around the image edges. */
export function estimateBackgroundColor({ rgba, w, h }: Pixels): RGB {
  const depth = Math.max(1, Math.round(Math.min(w, h) * 0.035));
  const step = Math.max(1, Math.floor(Math.max(w, h) / 180));
  const R: number[] = [], G: number[] = [], B: number[] = [];
  const add = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    if (rgba[i + 3] < 24) return;
    R.push(rgba[i]);
    G.push(rgba[i + 1]);
    B.push(rgba[i + 2]);
  };
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < depth; x += step) {
      add(x, y);
      add(w - 1 - x, y);
    }
  }
  for (let x = 0; x < w; x += step) {
    for (let y = 0; y < depth; y += step) {
      add(x, y);
      add(x, h - 1 - y);
    }
  }
  return { r: median(R), g: median(G), b: median(B) };
}

function boxBlurAxis(src: Float32Array, dst: Float32Array, w: number, h: number, r: number, horizontal: boolean) {
  const len = horizontal ? w : h, lines = horizontal ? h : w;
  const stride = horizontal ? 1 : w, lineStride = horizontal ? w : 1;
  const div = 2 * r + 1;
  for (let l = 0; l < lines; l++) {
    const base = l * lineStride;
    const first = src[base], last = src[base + (len - 1) * stride];
    let sum = first * (r + 1);
    for (let i = 0; i < r; i++) sum += src[base + Math.min(i, len - 1) * stride];
    for (let i = 0; i < len; i++) {
      const addI = i + r, subI = i - r - 1;
      sum += addI < len ? src[base + addI * stride] : last;
      sum -= subI >= 0 ? src[base + subI * stride] : first;
      dst[base + i * stride] = sum / div;
    }
  }
}

/** Two rounds of separable box blur (≈ triangular kernel), then a choke so the soft edge sits inside the subject. */
function featherMask(mask: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(mask.length);
  for (let pass = 0; pass < 2; pass++) {
    boxBlurAxis(mask, tmp, w, h, r, true);
    boxBlurAxis(tmp, mask, w, h, r, false);
  }
  const gain = 255 / (255 - FEATHER_ZERO_LEVEL);
  for (let i = 0; i < mask.length; i++) mask[i] = (mask[i] - FEATHER_ZERO_LEVEL) * gain;
}

/**
 * Background mask by flood fill from every border pixel: connected pixels within `tolerance`
 * of the background colour become transparent; pale areas enclosed by the subject are kept.
 */
export function buildBackgroundMask({ rgba, w, h }: Pixels, bg: RGB, tolerance: number, feather: number): Uint8ClampedArray {
  const n = w * h;
  const binary = new Float32Array(n).fill(255);
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let read = 0, write = 0;
  const tryQueue = (p: number) => {
    if (visited[p]) return;
    visited[p] = 1;
    const i = p * 4;
    if (rgba[i + 3] === 0 || colorDistance(rgba[i], rgba[i + 1], rgba[i + 2], bg) <= tolerance) {
      binary[p] = 0;
      queue[write++] = p;
    }
  };
  for (let x = 0; x < w; x++) {
    tryQueue(x);
    tryQueue((h - 1) * w + x);
  }
  for (let y = 1; y < h - 1; y++) {
    tryQueue(y * w);
    tryQueue(y * w + w - 1);
  }
  while (read < write) {
    const p = queue[read++];
    const x = p % w;
    if (x > 0) tryQueue(p - 1);
    if (x + 1 < w) tryQueue(p + 1);
    if (p >= w) tryQueue(p - w);
    if (p + w < n) tryQueue(p + w);
  }
  const r = Math.max(0, Math.min(MAX_FEATHER, Math.round(feather)));
  if (r > 0) featherMask(binary, w, h, r);
  const out = new Uint8ClampedArray(n);
  for (let p = 0; p < n; p++) out[p] = Math.min(rgba[p * 4 + 3], binary[p]);
  return out;
}

/** Fully opaque mask with the detected background colour: the start for erasing without auto-removal. */
export function blankMask(doc: Doc, base?: Partial<AlphaMask>): AlphaMask {
  const px = previewPixels(doc);
  return {
    w: px.w, h: px.h, data: new Uint8ClampedArray(px.w * px.h).fill(255),
    bg: base?.bg ?? rgbToHex(estimateBackgroundColor(px)),
    tolerance: base?.tolerance ?? DEFAULT_REMOVE_TOLERANCE, feather: base?.feather ?? DEFAULT_FEATHER,
  };
}

// ── compositing ───────────────────────────────────────────────────

/** The backdrop colour to clean from soft edges; none for AI cut-outs (their background isn't one colour). */
export function spillColour(mask: AlphaMask): RGB | null {
  return mask.ai ? null : hexToRgb(mask.bg);
}

/** For semi-transparent edge pixels, solve observed = a·F + (1−a)·B for F so the old backdrop doesn't tint the edge. */
export function decontaminate(rgba: Uint8ClampedArray, bg: RGB | null, from = 0, to = rgba.length) {
  if (!bg) return;
  const START = 0.04, FULL = 0.35;
  for (let i = from; i < to; i += 4) {
    const a = rgba[i + 3] / 255;
    if (a >= 0.99 || a <= START) continue;
    const k = Math.min(1, (a - START) / (FULL - START));
    const r0 = rgba[i], g0 = rgba[i + 1], b0 = rgba[i + 2];
    rgba[i] = r0 + k * ((r0 - (1 - a) * bg.r) / a - r0);
    rgba[i + 1] = g0 + k * ((g0 - (1 - a) * bg.g) / a - g0);
    rgba[i + 2] = b0 + k * ((b0 - (1 - a) * bg.b) / a - b0);
  }
}

/** Writes min(source alpha, mask) and decontaminated colour into `out` for a rectangle of preview px. */
export function compositeRegion(src: Pixels, mask: Uint8ClampedArray, bg: RGB | null, out: CanvasRenderingContext2D,
  x0 = 0, y0 = 0, x1 = src.w, y1 = src.h) {
  x0 = Math.max(0, Math.floor(x0));
  y0 = Math.max(0, Math.floor(y0));
  x1 = Math.min(src.w, Math.ceil(x1));
  y1 = Math.min(src.h, Math.ceil(y1));
  const rw = x1 - x0, rh = y1 - y0;
  if (rw <= 0 || rh <= 0) return;
  const img = new ImageData(rw, rh);
  const d = img.data;
  for (let y = 0; y < rh; y++) {
    const so = ((y0 + y) * src.w + x0) * 4, mo = (y0 + y) * src.w + x0, o = y * rw * 4;
    d.set(src.rgba.subarray(so, so + rw * 4), o);
    for (let x = 0; x < rw; x++) d[o + x * 4 + 3] = Math.min(d[o + x * 4 + 3], mask[mo + x]);
  }
  decontaminate(d, bg);
  out.putImageData(img, x0, y0);
}

let previewCache: { mask: AlphaMask; canvas: HTMLCanvasElement } | null = null;

/** The preview bitmap with the mask applied (cached for the current mask). */
export function maskedPreview(doc: Doc, mask: AlphaMask): HTMLCanvasElement {
  if (previewCache?.mask === mask) return previewCache.canvas;
  const px = previewPixels(doc);
  const c = document.createElement('canvas');
  c.width = px.w;
  c.height = px.h;
  compositeRegion(px, mask.data, spillColour(mask), c.getContext('2d')!);
  previewCache = { mask, canvas: c };
  return c;
}
/** Lets a live eraser canvas stand in as the cached result for the mask it produced. */
export function primeMaskedPreview(mask: AlphaMask, canvas: HTMLCanvasElement) {
  previewCache = { mask, canvas };
}

let originalCache: { doc: Doc; mask: AlphaMask; canvas: HTMLCanvasElement } | null = null;

/** Full-resolution original with the (upscaled, smoothed) mask applied — what export and pixel tools see. */
export function maskedOriginal(doc: Doc, mask: AlphaMask): HTMLCanvasElement {
  if (originalCache?.doc === doc && originalCache.mask === mask) return originalCache.canvas;
  const W = doc.naturalWidth, H = doc.naturalHeight;
  const m = document.createElement('canvas');
  m.width = mask.w;
  m.height = mask.h;
  const mctx = m.getContext('2d')!;
  const mi = new ImageData(mask.w, mask.h);
  for (let p = 0; p < mask.data.length; p++) mi.data[p * 4 + 3] = mask.data[p];
  mctx.putImageData(mi, 0, 0);

  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(doc.original, 0, 0);
  // Keep the image only where the mask is (destination-in multiplies alpha by the scaled mask).
  ctx.globalCompositeOperation = 'destination-in';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(m, 0, 0, W, H);
  ctx.globalCompositeOperation = 'source-over';
  const img = ctx.getImageData(0, 0, W, H);
  decontaminate(img.data, spillColour(mask));
  ctx.putImageData(img, 0, 0);
  originalCache = { doc, mask, canvas: c };
  return c;
}

// ── magic wand ────────────────────────────────────────────────────

/** Contiguous (4-connected) region of pixels within `tolerance` of the clicked pixel's colour. */
export function floodSelect({ rgba, w, h }: Pixels, sx: number, sy: number, tolerance: number): Uint8Array {
  const n = w * h;
  const out = new Uint8Array(n);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return out;
  const s = (sy * w + sx) * 4;
  const target = { r: rgba[s], g: rgba[s + 1], b: rgba[s + 2] };
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let read = 0, write = 0;
  queue[write++] = sy * w + sx;
  visited[sy * w + sx] = 1;
  while (read < write) {
    const p = queue[read++];
    const i = p * 4;
    if (rgba[i + 3] === 0 || colorDistance(rgba[i], rgba[i + 1], rgba[i + 2], target) > tolerance) continue;
    out[p] = 1;
    const x = p % w;
    const push = (q: number) => {
      if (!visited[q]) {
        visited[q] = 1;
        queue[write++] = q;
      }
    };
    if (x > 0) push(p - 1);
    if (x + 1 < w) push(p + 1);
    if (p >= w) push(p - w);
    if (p + w < n) push(p + w);
  }
  return out;
}

export function combineSelection(base: Uint8Array | null, next: Uint8Array, mode: 'add' | 'subtract'): Uint8Array {
  if (!base) return mode === 'add' ? next : new Uint8Array(next.length);
  const out = new Uint8Array(base);
  for (let i = 0; i < out.length; i++) {
    if (next[i]) out[i] = mode === 'add' ? 1 : 0;
  }
  return out;
}

/** Red overlay showing a wand selection (preview resolution). */
export function selectionOverlay(sel: Uint8Array, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const img = new ImageData(w, h);
  for (let p = 0; p < sel.length; p++) {
    if (!sel[p]) continue;
    const i = p * 4;
    img.data[i] = 239;
    img.data[i + 1] = 68;
    img.data[i + 2] = 68;
    img.data[i + 3] = 110;
  }
  c.getContext('2d')!.putImageData(img, 0, 0);
  return c;
}

// ── eraser / restore ──────────────────────────────────────────────

/**
 * One dab of the transparency eraser at (cx, cy) in mask px. Full strength inside radius·hardness,
 * fading linearly to 0 at the radius. Erase multiplies alpha down; restore raises it towards opaque.
 * Returns the touched rectangle.
 */
export function stamp(alpha: Uint8ClampedArray, w: number, h: number, cx: number, cy: number, radius: number,
  hardness: number, shape: 'circle' | 'square', restore: boolean, sourceAlpha?: Uint8ClampedArray) {
  const x0 = Math.max(0, Math.floor(cx - radius)), x1 = Math.min(w - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius)), y1 = Math.min(h - 1, Math.ceil(cy + radius));
  const hard = radius * Math.max(0, Math.min(1, hardness));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      const d = shape === 'square' ? Math.max(Math.abs(dx), Math.abs(dy)) : Math.hypot(dx, dy);
      if (d > radius) continue;
      const k = d <= hard || radius === hard ? 1 : 1 - (d - hard) / Math.max(1e-6, radius - hard);
      const p = y * w + x;
      if (restore) {
        const cap = sourceAlpha ? sourceAlpha[p * 4 + 3] : 255;
        alpha[p] = Math.min(cap, Math.max(alpha[p], Math.round(alpha[p] + (255 - alpha[p]) * k)));
      } else {
        alpha[p] = Math.round(alpha[p] * (1 - k));
      }
    }
  }
  return { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}
