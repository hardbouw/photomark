/**
 * Separable Lanczos-3 resampler for straight-alpha RGBA bitmaps.
 *
 * The browser editor renders export canvases above the final 600 x 450 output
 * size and this module resolves them back down with a windowed-sinc kernel —
 * the same idea (and kernel) the original server-side Sharp pipeline used with
 * `kernel: "lanczos3"`. It is materially sharper than a single-step browser
 * canvas downscale.
 *
 * RGB is premultiplied by alpha before resampling and unpremultiplied
 * afterwards, mirroring Sharp's automatic alpha premultiplication so
 * semitransparent mask edges do not pick up dark halos.
 */

function lanczos(x: number, a = 3): number {
  if (x === 0) return 1;
  if (x <= -a || x >= a) return 0;
  const px = Math.PI * x;
  return (a * Math.sin(px) * Math.sin(px / a)) / (px * px);
}

export function lanczosResample(
  src: Uint8ClampedArray | Uint8Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): Uint8ClampedArray {
  if (srcWidth === dstWidth && srcHeight === dstHeight) {
    return new Uint8ClampedArray(src);
  }
  if (srcWidth <= 0 || srcHeight <= 0 || dstWidth <= 0 || dstHeight <= 0) {
    throw new Error("Invalid resize dimensions.");
  }

  const radius = 3;
  const scaleX = srcWidth / dstWidth;
  const scaleY = srcHeight / dstHeight;

  // Premultiply source so feather edges resample without colour halos.
  const premul = new Float32Array(srcWidth * srcHeight * 4);
  for (let i = 0; i < src.length; i += 4) {
    const a = (src[i + 3] ?? 255) / 255;
    const o = (i / 4) * 4;
    premul[o] = (src[i] ?? 0) * a;
    premul[o + 1] = (src[i + 1] ?? 0) * a;
    premul[o + 2] = (src[i + 2] ?? 0) * a;
    premul[o + 3] = src[i + 3] ?? 255;
  }

  const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)));

  // ── Horizontal pass ────────────────────────────────────────────────────────
  // temp[y][x*4 .. x*4+3] = horizontal resample of source row y at dst column x.
  const supportX = radius * scaleX;
  const temp = new Float32Array(srcHeight * dstWidth * 4);
  const tempRow = new Float32Array(dstWidth * 4);
  for (let y = 0; y < srcHeight; y += 1) {
    const srcRow = y * srcWidth * 4;
    for (let x = 0; x < dstWidth; x += 1) {
      const centre = (x + 0.5) * scaleX - 0.5;
      const start = Math.max(0, Math.floor(centre - supportX + 1));
      const end = Math.min(srcWidth - 1, Math.ceil(centre + supportX - 1));

      let r = 0, g = 0, b = 0, a = 0, weightSum = 0;
      for (let j = start; j <= end; j += 1) {
        const weight = lanczos((centre - j) / scaleX);
        if (weight === 0) continue;
        const si = srcRow + j * 4;
        r += premul[si] * weight;
        g += premul[si + 1] * weight;
        b += premul[si + 2] * weight;
        a += premul[si + 3] * weight;
        weightSum += weight;
      }
      const o = x * 4;
      if (weightSum > 0) {
        tempRow[o] = r / weightSum;
        tempRow[o + 1] = g / weightSum;
        tempRow[o + 2] = b / weightSum;
        tempRow[o + 3] = a / weightSum;
      }
    }
    temp.set(tempRow, y * dstWidth * 4);
  }

  // ── Vertical pass ──────────────────────────────────────────────────────────
  const supportY = radius * scaleY;
  const out = new Uint8ClampedArray(dstWidth * dstHeight * 4);
  for (let y = 0; y < dstHeight; y += 1) {
    const centre = (y + 0.5) * scaleY - 0.5;
    const start = Math.max(0, Math.floor(centre - supportY + 1));
    const end = Math.min(srcHeight - 1, Math.ceil(centre + supportY - 1));

    for (let x = 0; x < dstWidth; x += 1) {
      let r = 0, g = 0, b = 0, a = 0, weightSum = 0;
      for (let j = start; j <= end; j += 1) {
        const weight = lanczos((centre - j) / scaleY);
        if (weight === 0) continue;
        const si = (j * dstWidth + x) * 4;
        r += temp[si] * weight;
        g += temp[si + 1] * weight;
        b += temp[si + 2] * weight;
        a += temp[si + 3] * weight;
        weightSum += weight;
      }
      const o = (y * dstWidth + x) * 4;
      if (weightSum > 0) {
        const alpha = a / weightSum;
        // Unpremultiply; keep RGB sensible for fully transparent pixels.
        if (alpha > 0) {
          const inv = 255 / alpha;
          out[o] = clamp((r / weightSum) * inv);
          out[o + 1] = clamp((g / weightSum) * inv);
          out[o + 2] = clamp((b / weightSum) * inv);
        }
        out[o + 3] = clamp(alpha);
      }
    }
  }

  return out;
}
