import Konva from 'konva';
import type { Annotation, Doc, Transforms } from '../doc/model';
import { cropOrFull, outputSize } from '../doc/model';

/** Shared handles so export and text editing can reach the live Konva tree. */
export const refs: { stage: Konva.Stage | null; content: Konva.Group | null } = { stage: null, content: null };

/** Layer (output-space) placement of the content: outer group = rotate/flip about the output centre. */
export function contentPlacement(doc: Doc, t: Transforms) {
  const c = cropOrFull(doc, t);
  const out = outputSize(doc, t);
  return {
    outer: { x: out.w / 2, y: out.h / 2, rotation: t.rotation, scaleX: t.flipH ? -1 : 1, scaleY: t.flipV ? -1 : 1 },
    inner: { x: -(c.x + c.w / 2), y: -(c.y + c.h / 2) },
    clip: c,
    out,
  };
}

/** Transform from original-image px to output (layer) px. */
export function docToLayer(doc: Doc, t: Transforms): Konva.Transform {
  const p = contentPlacement(doc, t);
  const m = new Konva.Transform();
  m.translate(p.outer.x, p.outer.y);
  m.rotate((p.outer.rotation * Math.PI) / 180);
  m.scale(p.outer.scaleX, p.outer.scaleY);
  m.translate(p.inner.x, p.inner.y);
  return m;
}

/** Transform from original-image px to container (screen) px. */
export function docToScreen(doc: Doc, t: Transforms, zoom: number, pan: { x: number; y: number }) {
  const m = new Konva.Transform();
  m.translate(pan.x, pan.y);
  m.scale(zoom, zoom);
  m.multiply(docToLayer(doc, t));
  return m;
}

/** Node frame of an annotation, in its parent's (doc) space. */
export function annotationTransform(a: Annotation): Konva.Transform {
  const m = new Konva.Transform();
  m.translate(a.x, a.y);
  m.rotate((a.rotation * Math.PI) / 180);
  m.scale(a.scaleX, a.scaleY);
  return m;
}

/**
 * Node attributes that cancel the view's rotation/flip, so a new annotation
 * is upright and screen-aligned when it is created.
 */
export function uprightFrame(t: Transforms) {
  const fx = t.flipH ? -1 : 1;
  const fy = t.flipV ? -1 : 1;
  return { rotation: (-t.rotation * fx * fy + 360) % 360, scaleX: fx as 1 | -1, scaleY: fy as 1 | -1 };
}

const measurer = new Konva.Text({});
export function measureTextHeight(text: string, fontSize: number, fontFamily: string, width: number, padding: number) {
  measurer.setAttrs({ text: text || ' ', fontSize, fontFamily, width, padding, lineHeight: 1.25, wrap: 'word' });
  return measurer.height();
}
