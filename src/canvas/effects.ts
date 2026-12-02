/**
 * Pixel effects for blur / pixelate regions. The result is a new canvas built only from
 * processed pixels, so drawing it over the region leaves nothing of the original detail.
 */
export type EffectKind = 'blur' | 'pixelate';

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/**
 * @param src     source image
 * @param sx..sh  region in source pixels
 * @param strength blur radius / block size, in source pixels
 */
export function effectCanvas(
  src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number,
  kind: EffectKind, strength: number,
): HTMLCanvasElement {
  const out = canvas(sw, sh);
  const ctx = out.getContext('2d')!;
  if (kind === 'pixelate') {
    const bs = Math.max(1, strength);
    const small = canvas(Math.ceil(sw / bs), Math.ceil(sh / bs));
    const sctx = small.getContext('2d')!;
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    // Downscale averages each block (stepped for large blocks so every pixel contributes).
    sctx.drawImage(stepDown(src, sx, sy, sw, sh, small.width, small.height), 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, small.width * bs, small.height * bs);
    return out;
  }
  // Blur: work at reduced resolution (factor chosen so the box radius stays small), then upscale.
  const radius = Math.max(1, strength);
  const f = Math.max(1, radius / 4);
  const w = Math.max(1, Math.round(sw / f)), h = Math.max(1, Math.round(sh / f));
  const small = stepDown(src, sx, sy, sw, sh, w, h);
  const sctx = small.getContext('2d')!;
  const data = sctx.getImageData(0, 0, w, h);
  const r = Math.max(1, Math.round(radius / f));
  for (let i = 0; i < 3; i++) boxBlur(data, r);
  sctx.putImageData(data, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small, 0, 0, out.width, out.height);
  return out;
}

/** Downscale a region in halving steps so all source pixels are averaged in. */
function stepDown(src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, tw: number, th: number) {
  let cw = Math.max(1, Math.round(sw)), ch = Math.max(1, Math.round(sh));
  let cur = canvas(cw, ch);
  cur.getContext('2d')!.drawImage(src, sx, sy, sw, sh, 0, 0, cw, ch);
  while (cw / 2 >= tw && ch / 2 >= th) {
    const next = canvas(Math.round(cw / 2), Math.round(ch / 2));
    const n = next.getContext('2d')!;
    n.imageSmoothingEnabled = true;
    n.imageSmoothingQuality = 'high';
    n.drawImage(cur, 0, 0, next.width, next.height);
    cur = next;
    cw = next.width;
    ch = next.height;
  }
  const last = canvas(tw, th);
  const l = last.getContext('2d')!;
  l.imageSmoothingEnabled = true;
  l.imageSmoothingQuality = 'high';
  l.drawImage(cur, 0, 0, last.width, last.height);
  return last;
}

/** Separable box blur with edge clamping; three passes approximate a Gaussian. */
function boxBlur(img: ImageData, r: number) {
  const { width: w, height: h, data } = img;
  const tmp = new Float32Array(data.length);
  const span = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    for (let c = 0; c < 4; c++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += data[(y * w + Math.min(w - 1, Math.max(0, k))) * 4 + c];
      for (let x = 0; x < w; x++) {
        tmp[(y * w + x) * 4 + c] = acc / span;
        const add = Math.min(w - 1, x + r + 1), sub = Math.max(0, x - r);
        acc += data[(y * w + add) * 4 + c] - data[(y * w + sub) * 4 + c];
      }
    }
  }
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 4; c++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += tmp[(Math.min(h - 1, Math.max(0, k)) * w + x) * 4 + c];
      for (let y = 0; y < h; y++) {
        data[(y * w + x) * 4 + c] = acc / span;
        const add = Math.min(h - 1, y + r + 1), sub = Math.max(0, y - r);
        acc += tmp[(add * w + x) * 4 + c] - tmp[(sub * w + x) * 4 + c];
      }
    }
  }
}
