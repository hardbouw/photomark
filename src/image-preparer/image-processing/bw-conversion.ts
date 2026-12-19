const HISTOGRAM_BINS = 256;

/**
 * Channel spread below this is treated as compression noise rather than colour.
 * JPEG chroma subsampling routinely pushes a neutral grey a few levels apart on
 * R/G/B, so a plain `r !== g` test would classify every scanned line drawing as
 * a colour photo.
 */
const COLOUR_CHANNEL_SPREAD = 24;

/** Share of visible pixels that must carry real colour before "color" wins. */
const COLOUR_PIXEL_RATIO = 0.02;

/**
 * Decide whether an image is meaningfully coloured or effectively greyscale.
 *
 * Used to preselect the B & W / Colour mode when an image is uploaded or pasted.
 * The user can always override the result afterwards.
 */
export function detectImageColorMode(
  data: Uint8ClampedArray,
): "bw" | "color" {
  let visible = 0;
  let coloured = 0;

  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < 16) continue;
    visible += 1;
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    if (spread >= COLOUR_CHANNEL_SPREAD) coloured += 1;
  }

  if (visible === 0) return "bw";
  return coloured / visible >= COLOUR_PIXEL_RATIO ? "color" : "bw";
}

export function enhanceBlackAndWhite(data: Uint8ClampedArray): void {
  const histogram = new Uint32Array(HISTOGRAM_BINS);

  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < 16) continue;
    const grey = Math.round(
      0.2126 * (data[i] ?? 0) +
        0.7152 * (data[i + 1] ?? 0) +
        0.0722 * (data[i + 2] ?? 0),
    );
    histogram[grey] = (histogram[grey] ?? 0) + 1;
  }

  let pixelCount = 0;
  for (let i = 0; i < HISTOGRAM_BINS; i++) {
    pixelCount += histogram[i] ?? 0;
  }

  const lowThreshold = Math.floor(pixelCount * 0.015);
  const highThreshold = Math.floor(pixelCount * 0.985);

  let low = 0;
  let cum = 0;
  for (let i = 0; i < HISTOGRAM_BINS; i++) {
    cum += histogram[i] ?? 0;
    if (cum >= lowThreshold) {
      low = i;
      break;
    }
  }

  let high = 255;
  cum = 0;
  for (let i = HISTOGRAM_BINS - 1; i >= 0; i--) {
    cum += histogram[i] ?? 0;
    if (cum >= (pixelCount - highThreshold)) {
      high = i;
      break;
    }
  }

  const range = Math.max(24, high - low);

  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < 16) continue;
    const grey =
      0.2126 * (data[i] ?? 0) +
      0.7152 * (data[i + 1] ?? 0) +
      0.0722 * (data[i + 2] ?? 0);
    const normalized = ((grey - low) / range) * 255;
    const value = Math.max(0, Math.min(255, Math.round(normalized)));
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
  }
}
