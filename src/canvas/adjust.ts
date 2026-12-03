import { type Adjustments, isNeutral } from '../doc/model';

/** Slider definitions, in the order the panel shows them. */
export const ADJUSTMENTS: { key: keyof Adjustments; label: string; min: number; max: number }[] = [
  { key: 'exposure', label: 'Exposure', min: -100, max: 100 },
  { key: 'brightness', label: 'Brightness', min: -100, max: 100 },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100 },
  { key: 'highlights', label: 'Highlights', min: -100, max: 100 },
  { key: 'shadows', label: 'Shadows', min: -100, max: 100 },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100 },
  { key: 'vibrance', label: 'Vibrance', min: -100, max: 100 },
  { key: 'warmth', label: 'Warmth', min: -100, max: 100 },
  { key: 'tint', label: 'Tint', min: -100, max: 100 },
  { key: 'sharpness', label: 'Sharpness', min: 0, max: 100 },
];

const toLinear = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  toLinear[i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}
const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** Per-channel tone curve (exposure, brightness, contrast) as a 256-entry table of 0…1 values. */
function toneLut(a: Adjustments): Float32Array {
  const lut = new Float32Array(256);
  const gain = 2 ** (a.exposure / 50); // ±2 stops
  const c = a.contrast * 2.55;
  const cf = (259 * (c + 255)) / (255 * (259 - c));
  const b = a.brightness / 100;
  for (let i = 0; i < 256; i++) {
    let v = toSrgb(Math.min(1, toLinear[i] * gain));
    // Brightness lifts or lowers midtones more than the ends (a gamma curve), so whites don't clip.
    if (b) v = b > 0 ? 1 - (1 - v) ** (1 + b * 1.2) : v ** (1 - b * 1.2);
    v = (v - 0.5) * cf + 0.5;
    lut[i] = v;
  }
  return lut;
}

/** Applies the adjustments to RGBA data in place (alpha untouched). */
export function adjustPixels(d: Uint8ClampedArray, w: number, h: number, a: Adjustments) {
  const lut = toneLut(a);
  const hi = a.highlights / 100, sh = a.shadows / 100;
  const sat = 1 + a.saturation / 100;
  const vib = a.vibrance / 100;
  const warm = a.warmth / 100 * 0.12, tint = a.tint / 100 * 0.1;
  const tonal = hi || sh, colour = a.saturation || vib || warm || tint;
  for (let i = 0; i < d.length; i += 4) {
    let r = lut[d[i]], g = lut[d[i + 1]], bl = lut[d[i + 2]];
    if (tonal) {
      const l = 0.299 * r + 0.587 * g + 0.114 * bl;
      // Shadows act on dark tones, highlights on bright ones (smooth weights).
      const ws = (1 - l) * (1 - l), wh = l * l;
      const delta = sh * 0.35 * ws + hi * 0.35 * wh;
      r += delta; g += delta; bl += delta;
    }
    if (colour) {
      r += warm; bl -= warm; g -= tint;
      const l = 0.299 * r + 0.587 * g + 0.114 * bl;
      let k = sat;
      if (vib) {
        const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
        const cur = mx - mn; // rough saturation: vibrance boosts dull colours most
        k *= 1 + vib * (1 - Math.min(1, cur * 1.5));
      }
      r = l + (r - l) * k; g = l + (g - l) * k; bl = l + (bl - l) * k;
    }
    d[i] = r * 255; d[i + 1] = g * 255; d[i + 2] = bl * 255;
  }
  if (a.sharpness > 0) sharpen(d, w, h, a.sharpness / 100);
}

/** Unsharp mask with a 3×3 box blur; `amount` 0…1. */
function sharpen(d: Uint8ClampedArray, w: number, h: number, amount: number) {
  const src = new Uint8ClampedArray(d);
  const k = amount * 1.5;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const i = o + c;
        const blur = (src[i - 4] + src[i + 4] + src[i - w * 4] + src[i + w * 4]
          + src[i - w * 4 - 4] + src[i - w * 4 + 4] + src[i + w * 4 - 4] + src[i + w * 4 + 4] + src[i]) / 9;
        d[i] = src[i] + (src[i] - blur) * k;
      }
    }
  }
}

type Source = CanvasImageSource & { width: number; height: number };
const cache = new WeakMap<object, { adj: Adjustments; canvas: HTMLCanvasElement }>();

/**
 * The source with the adjustments applied (or the source itself when there are none).
 * The last result per source is cached, so redraws and repeated exports are free.
 */
export function adjusted<T extends Source>(src: T, a: Adjustments | null | undefined): T | HTMLCanvasElement {
  if (isNeutral(a)) return src;
  const hit = cache.get(src);
  if (hit && hit.adj === a) return hit.canvas;
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  adjustPixels(img.data, c.width, c.height, a!);
  ctx.putImageData(img, 0, 0);
  cache.set(src, { adj: a!, canvas: c });
  return c;
}
