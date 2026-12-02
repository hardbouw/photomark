export type Rotation = 0 | 90 | 180 | 270;

export type Rect = { x: number; y: number; w: number; h: number };

export type Transforms = {
  crop: Rect | null; // in original px
  rotation: Rotation;
  flipH: boolean;
  flipV: boolean;
  resize: { w: number; h: number } | null; // output px, applied on export
};

export type AnnotationType =
  | 'arrow' | 'line' | 'rect' | 'ellipse' | 'text' | 'pen' | 'highlighter'
  | 'step' | 'callout' | 'blur' | 'pixelate' | 'redact';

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
};

/** Geometry is local to the annotation's (x, y, rotation, scale) frame, in original px. */
export type AnnotationProps = {
  points?: number[]; // arrow, line, pen, highlighter
  w?: number; // rect, ellipse, callout, regions
  h?: number;
  text?: string; // text, callout
  seq?: number; // step: creation order, used for numbering
  tx?: number; // callout tail tip
  ty?: number;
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
};

export type Snapshot = { transforms: Transforms; annotations: Annotation[] };

export const emptyTransforms = (): Transforms => ({
  crop: null,
  rotation: 0,
  flipH: false,
  flipV: false,
  resize: null,
});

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
