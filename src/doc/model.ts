export type Rotation = 0 | 90 | 180 | 270;

export type Rect = { x: number; y: number; w: number; h: number };

export type Transforms = {
  crop: Rect | null; // in original px
  rotation: Rotation;
  flipH: boolean;
  flipV: boolean;
  resize: { w: number; h: number } | null; // output px, applied on export
  /**
   * What fills canvas area outside the image when the crop rect extends past it (Canvas size):
   * a CSS colour, 'smart' (the image's edges stretched and blurred outward), or null (transparent).
   */
  canvasFill: string | null;
};

/** Photo adjustments, each −100…100 (0 = unchanged) except sharpness 0…100. */
export type Adjustments = {
  exposure: number;
  brightness: number;
  contrast: number;
  highlights: number;
  shadows: number;
  saturation: number;
  vibrance: number;
  warmth: number;
  tint: number;
  sharpness: number;
};

export const NEUTRAL_ADJUST: Adjustments = {
  exposure: 0, brightness: 0, contrast: 0, highlights: 0, shadows: 0,
  saturation: 0, vibrance: 0, warmth: 0, tint: 0, sharpness: 0,
};

export const isNeutral = (a: Adjustments | null | undefined) =>
  !a || (Object.keys(NEUTRAL_ADJUST) as (keyof Adjustments)[]).every((k) => !a[k]);

export type AnnotationType =
  | 'arrow' | 'line' | 'rect' | 'ellipse' | 'text' | 'pen' | 'highlighter'
  | 'step' | 'callout' | 'blur' | 'pixelate' | 'redact'
  | 'patch' // bitmap: a lifted/pasted selection or a bucket fill
  | 'area' // solid polygon left behind by deleting or moving a selection
  | 'eraser' // freehand stroke in the background colour
  | 'shape'; // Paint's shapes gallery: props.shape picks the outline

export type ShapeKind =
  | 'triangle' | 'right-triangle' | 'diamond' | 'pentagon' | 'hexagon'
  | 'arrow-right' | 'arrow-left' | 'arrow-up' | 'arrow-down'
  | 'star4' | 'star5' | 'star6' | 'heart' | 'lightning' | 'cloud';

export type BrushKind = 'brush' | 'calligraphy' | 'calligraphy2' | 'airbrush' | 'crayon' | 'pencil';

export const REGION_TYPES: AnnotationType[] = ['blur', 'pixelate', 'redact'];
export const isRegion = (t: AnnotationType) => REGION_TYPES.includes(t);

export type Style = {
  stroke: string;
  fill: string | null;
  strokeWidth: number; // nominal (panel) units; × doc.unit = original px
  opacity: number;
  fontSize: number; // nominal
  fontFamily: string;
  textBg: boolean;
  cornerRadius: number; // nominal
  blurStrength: number; // nominal
  pixelSize: number; // nominal
  tolerance: number; // bucket fill, 0–100
  bold: boolean; // text
  italic: boolean;
  underline: boolean;
  strike: boolean;
  align: 'left' | 'center' | 'right';
};

/** Formatting of some letters that differs from the annotation's own style. */
export type TextFmt = Partial<Pick<Style, 'bold' | 'italic' | 'underline' | 'strike' | 'stroke' | 'fontFamily' | 'fontSize'>>;
export type TextRun = { t: string; f?: TextFmt };

/** Geometry is local to the annotation's (x, y, rotation, scale) frame, in original px. */
export type AnnotationProps = {
  points?: number[]; // arrow, line, pen, highlighter
  w?: number; // rect, ellipse, callout, regions; text: wraps at this width (absent = as wide as the text)
  h?: number;
  text?: string; // text, callout
  runs?: TextRun[]; // text, callout: per-letter formatting (absent = all in the base style); joins to `text`
  seq?: number; // step: creation order, used for numbering
  tx?: number; // callout tail tip
  ty?: number;
  img?: HTMLCanvasElement; // patch: pixels at original-px scale (immutable, shared between snapshots)
  invert?: boolean; // area: fill the w×h box except the polygon in points
  shape?: ShapeKind; // shape
  brush?: BrushKind; // pen: stroke style (absent = round brush)
};

/** A pixel selection outline in original px (not yet lifted off the canvas). */
export type SelShape = {
  rect: Rect; // bounding box of path (or the rectangle itself)
  path: number[] | null; // free-form polygon, absolute original px
  invert: boolean; // selects the canvas minus the shape
};

export type Annotation = {
  id: string;
  type: AnnotationType;
  x: number; // original image px
  y: number;
  rotation: number;
  scaleX: 1 | -1;
  scaleY: 1 | -1;
  props: AnnotationProps;
  style: Style;
};

export type Doc = {
  original: ImageBitmap; // never modified (EXIF orientation already applied)
  naturalWidth: number;
  naturalHeight: number;
  preview: ImageBitmap; // longest edge ≤ 2560 px, for display
  previewScale: number; // preview px per original px
  unit: number; // original px per nominal style unit
  name: string; // base file name without extension
  path: string | null;
  source: Blob | null; // the image file as it was opened (null when it came from the clipboard)
};

/**
 * Transparency mask (Image Preparer-style background removal), at preview resolution.
 * Immutable: every edit makes a new object, so undo snapshots can share it.
 */
export type AlphaMask = {
  w: number;
  h: number;
  data: Uint8ClampedArray; // 0 = transparent … 255 = opaque
  bg: string; // colour being removed (also used to clean colour spill from soft edges)
  tolerance: number; // 1–160
  feather: number; // 0–24 preview px
  ai?: boolean; // made by the AI cut-out (no single backdrop colour to clean from edges)
};

export type Snapshot = {
  transforms: Transforms;
  annotations: Annotation[];
  mask: AlphaMask | null;
  matte: string | null; // solid colour under transparent areas on export (null = keep transparent)
  adjust: Adjustments | null; // photo adjustments of the base image (null = none)
};

export const emptyTransforms = (): Transforms => ({
  crop: null,
  rotation: 0,
  flipH: false,
  flipV: false,
  resize: null,
  canvasFill: '#ffffff',
});

/** True when the canvas (crop rect) reaches outside the image, i.e. Canvas size added area. */
export function isExpanded(doc: Doc, t: Transforms): boolean {
  const c = t.crop;
  return !!c && (c.x < 0 || c.y < 0 || c.x + c.w > doc.naturalWidth || c.y + c.h > doc.naturalHeight);
}

/** Size of the image after crop + rotation (before resize). */
export function outputSize(doc: Doc, t: Transforms): { w: number; h: number } {
  const c = t.crop ?? { x: 0, y: 0, w: doc.naturalWidth, h: doc.naturalHeight };
  return t.rotation % 180 === 0 ? { w: c.w, h: c.h } : { w: c.h, h: c.w };
}

export function cropOrFull(doc: Doc, t: Transforms): Rect {
  return t.crop ?? { x: 0, y: 0, w: doc.naturalWidth, h: doc.naturalHeight };
}

let idCounter = 0;
export const newId = () => `a${Date.now().toString(36)}${(idCounter++).toString(36)}`;
