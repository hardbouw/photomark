/**
 * Output resolution presets for the Image Preparer.
 *
 * Built-in presets are 4:3 (the current default aspect ratio). User-defined
 * custom presets can have any dimensions. The active preset is stored in the
 * editor state; custom presets are persisted through the settings store.
 */

export type ResolutionPreset = {
  id: string;
  name: string;
  width: number;
  height: number;
  builtIn: boolean;
};

export const DEFAULT_RESOLUTION_ID = "600x450";

export const BUILT_IN_PRESETS: readonly ResolutionPreset[] = [
  { id: "600x450", name: "600 x 450", width: 600, height: 450, builtIn: true },
  { id: "800x600", name: "800 x 600", width: 800, height: 600, builtIn: true },
  { id: "1024x768", name: "1024 x 768", width: 1024, height: 768, builtIn: true },
  { id: "1200x900", name: "1200 x 900", width: 1200, height: 900, builtIn: true },
];

export const CUSTOM_ID = "custom";

export const RESOLUTION_MIN = 4;
export const RESOLUTION_MAX = 4000;

export function defaultResolution(): ResolutionPreset {
  return BUILT_IN_PRESETS[0];
}

export function findPreset(
  id: string,
  customPresets: readonly ResolutionPreset[],
): ResolutionPreset | undefined {
  return BUILT_IN_PRESETS.find((p) => p.id === id) ?? customPresets.find((p) => p.id === id);
}

export function findPresetOrDefault(
  id: string,
  customPresets: readonly ResolutionPreset[],
): ResolutionPreset {
  return findPreset(id, customPresets) ?? defaultResolution();
}

export function validatedCustomDimensions(
  width: number,
  height: number,
): { width: number; height: number } | null {
  if (
    !Number.isInteger(width) || !Number.isInteger(height) ||
    width < RESOLUTION_MIN || height < RESOLUTION_MIN ||
    width > RESOLUTION_MAX || height > RESOLUTION_MAX
  ) {
    return null;
  }
  return { width, height };
}

export function scaleByteCap(
  baseCap: number,
  width: number,
  height: number,
): number {
  const baseArea = BUILT_IN_PRESETS[0].width * BUILT_IN_PRESETS[0].height;
  const area = width * height;
  return Math.round(baseCap * (area / baseArea));
}
