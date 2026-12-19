/**
 * Filename generation rules for exported images.
 *
 * Mirrors the Toolify behaviour:
 *  - the default export name is derived from the source file name (see
 *    `safeFilename`): extension stripped, anything that is not a safe
 *    filesystem character replaced with a dash, leading/trailing dashes
 *    trimmed, "image" as fallback, and the `-600x450` suffix appended;
 *  - at export time the user-editable name is used verbatim (trimmed, with a
 *    trailing `.png` prevented) and `.png` is appended once.
 */

export const OUTPUT_FILENAME_SUFFIX = "-600x450";

export function safeFilename(name: string): string {
  const base = name
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9_-]+/gi, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "image"}${OUTPUT_FILENAME_SUFFIX}`;
}

/**
 * Full file name for a given user-supplied base name.
 *
 * Strips any trailing `.png` (the field already prevents it, but this guards
 * pasted values), falls back to the default export name when empty, and appends
 * `.png` exactly once.
 */
export function exportFileName(name: string): string {
  const base = name.trim().replace(/\.png$/i, "") || "image-600x450";
  return `${base}.png`;
}
