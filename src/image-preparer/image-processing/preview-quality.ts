export type PreviewImageMode = "bw" | "color";
export type PreviewQualityLevel = 1 | 2 | 3 | 4 | 5;

/**
 * Supersample factor the editor renders each export quality level at.
 *
 * A single-step canvas downscale is the real quality ceiling of this tool: no
 * PNG encoder setting can recover detail the canvas already threw away.
 * Supersampling is therefore the only lever that improves the output *pixels*;
 * the palette ladder only controls how those pixels are encoded.
 */
export const RENDER_SCALE_BY_QUALITY: Record<PreviewQualityLevel, number> = {
  1: 1,
  2: 1,
  3: 2,
  4: 2,
  5: 3,
};

export const MAX_RENDER_SCALE = 3;

/**
 * How large the export canvas should be rendered, as a multiple of the output
 * size.
 *
 * Rendering above the output size and resolving back down with a proper kernel
 * is what actually improves the exported pixels.
 *
 * This deliberately does *not* cap the factor by how far the source is being
 * reduced. An earlier version did, on the reasoning that magnifying a source and
 * resampling it back down only softens detail. That holds for detail, but the
 * cutout's alpha channel is a hard-edged mask, and magnifying a hard edge
 * without extra samples is exactly what produces stair-stepped edges. Every
 * sample the resolve pass gets along that edge is one it can use to build a
 * smooth alpha ramp, so a magnified subject is the case that needs
 * supersampling most, not least.
 */
export function resolveExportRenderScale(
  quality: PreviewQualityLevel,
  rotationDegrees: number,
): number {
  const requested = RENDER_SCALE_BY_QUALITY[quality] ?? 1;
  // Off-axis rotation aliases badly even at the lowest levels, so it earns a
  // second sample regardless of the requested level.
  const offAxis = Math.abs(rotationDegrees % 90) > 0.01;
  return Math.max(1, Math.min(MAX_RENDER_SCALE, Math.max(requested, offAxis ? 2 : 1)));
}
