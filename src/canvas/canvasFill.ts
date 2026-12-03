import type { Rect } from '../doc/model';

type Source = CanvasImageSource & { width: number; height: number };

const cache = new WeakMap<object, { key: string; canvas: HTMLCanvasElement }>();

/**
 * "Smart fill" for canvas area added around the image: the image's outer rows and columns are
 * stretched outward, then the result is blurred (by down- and up-scaling) so the new area reads
 * as a soft continuation of the photo's edges. `frame` is the canvas in original px; `src` is the
 * image at `scale` source px per original px. Returns a canvas covering `frame` at that scale.
 */
/** The parts of `frame` outside the image (0, 0, w, h): up to four strips. */
export function outsideStrips(frame: Rect, w: number, h: number): Rect[] {
  const x0 = frame.x, y0 = frame.y, x1 = frame.x + frame.w, y1 = frame.y + frame.h;
  const out: Rect[] = [];
  if (y0 < 0) out.push({ x: x0, y: y0, w: frame.w, h: Math.min(0, y1) - y0 });
  if (y1 > h) out.push({ x: x0, y: Math.max(h, y0), w: frame.w, h: y1 - Math.max(h, y0) });
  const my0 = Math.max(0, y0), my1 = Math.min(h, y1);
  if (my1 > my0) {
    if (x0 < 0) out.push({ x: x0, y: my0, w: Math.min(0, x1) - x0, h: my1 - my0 });
    if (x1 > w) out.push({ x: Math.max(w, x0), y: my0, w: x1 - Math.max(w, x0), h: my1 - my0 });
  }
  return out.filter((r) => r.w > 0 && r.h > 0);
}

export function smartFill(src: Source, scale: number, frame: Rect): HTMLCanvasElement {
  const key = `${scale}:${frame.x}:${frame.y}:${frame.w}:${frame.h}`;
  const hit = cache.get(src);
  if (hit?.key === key) return hit.canvas;

  const W = Math.max(1, Math.round(frame.w * scale)), H = Math.max(1, Math.round(frame.h * scale));
  const ix = Math.round(-frame.x * scale), iy = Math.round(-frame.y * scale); // image origin in the canvas
  const iw = src.width, ih = src.height;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  const band = Math.max(1, Math.round(Math.min(iw, ih) * 0.01)); // sample a thin band, not one pixel row

  const L = Math.max(0, ix), T = Math.max(0, iy);
  const R = Math.max(0, W - (ix + iw)), B = Math.max(0, H - (iy + ih));
  // Clamp the image's visible span to the canvas, so edges are taken from what is actually shown.
  const vx0 = Math.max(0, -ix), vy0 = Math.max(0, -iy);
  const vx1 = Math.min(iw, W - ix), vy1 = Math.min(ih, H - iy);
  const vw = vx1 - vx0, vh = vy1 - vy0;
  if (vw > 0 && vh > 0) {
    const dx = ix + vx0, dy = iy + vy0;
    if (L) ctx.drawImage(src, vx0, vy0, band, vh, 0, dy, L, vh);
    if (R) ctx.drawImage(src, vx1 - band, vy0, band, vh, W - R, dy, R, vh);
    if (T) ctx.drawImage(src, vx0, vy0, vw, band, dx, 0, vw, T);
    if (B) ctx.drawImage(src, vx0, vy1 - band, vw, band, dx, H - B, vw, B);
    // Corners take the corner band of the image.
    if (L && T) ctx.drawImage(src, vx0, vy0, band, band, 0, 0, L, T);
    if (R && T) ctx.drawImage(src, vx1 - band, vy0, band, band, W - R, 0, R, T);
    if (L && B) ctx.drawImage(src, vx0, vy1 - band, band, band, 0, H - B, L, B);
    if (R && B) ctx.drawImage(src, vx1 - band, vy1 - band, band, band, W - R, H - B, R, B);
    ctx.drawImage(src, vx0, vy0, vw, vh, dx, dy, vw, vh);
  }

  // Blur: shrink a lot, then scale back up with smoothing (works in every WebView, unlike ctx.filter).
  const f = Math.max(8, Math.round(Math.max(W, H) / 48));
  const sw = Math.max(1, Math.round(W / f)), sh = Math.max(1, Math.round(H / f));
  const small = document.createElement('canvas');
  small.width = sw;
  small.height = sh;
  const sctx = small.getContext('2d')!;
  sctx.imageSmoothingEnabled = true;
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(c, 0, 0, sw, sh);
  ctx.clearRect(0, 0, W, H);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small, 0, 0, W, H);
  // Only the added area: the image itself (and any transparency cut into it) is drawn on top.
  ctx.clearRect(ix, iy, iw, ih);
  cache.set(src, { key, canvas: c });
  return c;
}
