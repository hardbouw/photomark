/**
 * Paint-style pixel operations: selections (lift, move, delete, copy/paste, crop, rotate/flip),
 * bucket fill and colour picking.
 *
 * The original image is never modified. Pixel edits become annotations instead:
 * - 'patch': a bitmap (lifted or pasted selection, bucket fill) at original-px scale;
 * - 'area': a solid polygon in the background colour (what deleting or moving a selection leaves).
 * Pixels are always read from a full-resolution render of everything below (image + annotations),
 * so a selection behaves like Paint's: it picks up whatever is visible there.
 */
import Konva from 'konva';
import { maskedOriginal } from './transparency';
import {
  type Annotation, type Doc, type Rect, type SelShape, cropOrFull, newId, outputSize,
} from '../doc/model';
import { type PixelSel, useStore } from '../doc/store';
import { annotationTransform, docToLayer, refs, uprightFrame } from './geometry';
import { type EffectKind, effectCanvas } from './effects';
import { adjusted } from './adjust';
import { smartFill } from './canvasFill';
import { isTauri, nativeReadClipboardImage, nativeWriteClipboardPng } from '../io/native';

type Pt = { x: number; y: number };
const st = () => useStore.getState();

export function makeCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

/** Swaps the preview-only parts of a cloned content tree for full-resolution output. */
export function prepareForOutput(root: Konva.Container, doc: Doc) {
  root.find('.screen-only').forEach((n) => n.destroy());
  const { mask, adjust } = st();
  const base = adjusted(mask ? maskedOriginal(doc, mask) : doc.original, adjust);
  const source = adjusted(doc.original, adjust);
  root.find('.base-image').forEach((n) => (n as Konva.Image).image(base));
  root.find('.canvas-fill').forEach((n) => {
    const img = n as Konva.Image;
    img.image(smartFill(source, 1, img.getAttr('docFrame') as Rect));
  });
  root.find('.region-img').forEach((n) => {
    const img = n as Konva.Image;
    const c = img.getAttr('docCrop') as { x: number; y: number; width: number; height: number };
    const strength = img.getAttr('docStrength') as number;
    img.image(effectCanvas(source, c.x, c.y, c.width, c.height, img.getAttr('regionType') as EffectKind, strength));
  });
}

/** Renders image + annotations for a rectangle of original px, at full resolution (1 canvas px = 1 original px). */
export function renderDocRegion(r: Rect): HTMLCanvasElement {
  const doc = st().doc!;
  const inner = refs.content?.getChildren()[0] as Konva.Group | undefined;
  if (!inner) throw new Error('Canvas is not ready');
  const w = Math.max(1, Math.round(r.w)), h = Math.max(1, Math.round(r.h));
  const saved = Konva.pixelRatio;
  Konva.pixelRatio = 1;
  const stage = new Konva.Stage({ container: document.createElement('div'), width: w, height: h });
  try {
    const layer = new Konva.Layer({ listening: false });
    stage.add(layer);
    const clone = inner.clone({ x: -r.x, y: -r.y }) as Konva.Group;
    layer.add(clone);
    prepareForOutput(clone, doc);
    return layer.toCanvas({ x: 0, y: 0, width: w, height: h, pixelRatio: 1 });
  } finally {
    stage.destroy();
    Konva.pixelRatio = saved;
  }
}

// ── selection geometry ─────────────────────────────────────────────

/** Visible part of the original (the crop), in original px. */
export function canvasRect(): Rect {
  const s = st();
  return cropOrFull(s.doc!, s.transforms);
}

function intersect(a: Rect, b: Rect): Rect | null {
  const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
  return x1 - x0 >= 1 && y1 - y0 >= 1 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** Snaps outward to whole pixels. */
function pixelRect(r: Rect): Rect {
  const x = Math.floor(r.x), y = Math.floor(r.y);
  return { x, y, w: Math.ceil(r.x + r.w) - x, h: Math.ceil(r.y + r.h) - y };
}

/** Builds a selection from a dragged rectangle or a free-form path (original px), clamped to the canvas. */
export function makeSel(points: number[], freeform: boolean): SelShape | null {
  const clip = canvasRect();
  const cx = (v: number) => Math.min(clip.x + clip.w, Math.max(clip.x, v));
  const cy = (v: number) => Math.min(clip.y + clip.h, Math.max(clip.y, v));
  if (!freeform) {
    const [x0, y0, x1, y1] = points;
    const r = pixelRect({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) });
    const c = intersect(r, clip);
    return c ? { rect: c, path: null, invert: false } : null;
  }
  if (points.length < 6) return null;
  const path = points.map((v, i) => (i % 2 === 0 ? cx(v) : cy(v)));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < path.length; i += 2) {
    x0 = Math.min(x0, path[i]); x1 = Math.max(x1, path[i]);
    y0 = Math.min(y0, path[i + 1]); y1 = Math.max(y1, path[i + 1]);
  }
  const rect = intersect(pixelRect({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }), clip);
  return rect ? { rect, path, invert: false } : null;
}

/** Area the selection's pixels come from. */
export const selBounds = (sel: SelShape): Rect => (sel.invert ? pixelRect(canvasRect()) : sel.rect);

function rectPath(r: Rect) {
  return [r.x, r.y, r.x + r.w, r.y, r.x + r.w, r.y + r.h, r.x, r.y + r.h];
}

/** Traces the selection (offset by -ox,-oy); fill it with the 'evenodd' rule. */
function traceSel(ctx: CanvasRenderingContext2D, sel: SelShape, ox: number, oy: number) {
  ctx.beginPath();
  if (sel.invert) {
    const c = canvasRect();
    ctx.rect(c.x - ox, c.y - oy, c.w, c.h);
  }
  const p = sel.path ?? rectPath(sel.rect);
  ctx.moveTo(p[0] - ox, p[1] - oy);
  for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i] - ox, p[i + 1] - oy);
  ctx.closePath();
}

export function pointInSel(sel: SelShape, p: Pt): boolean {
  const c = canvasRect();
  const inCanvas = p.x >= c.x && p.y >= c.y && p.x <= c.x + c.w && p.y <= c.y + c.h;
  let inside: boolean;
  if (!sel.path) {
    const r = sel.rect;
    inside = p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h;
  } else {
    inside = false;
    const q = sel.path;
    for (let i = 0, j = q.length - 2; i < q.length; j = i, i += 2) {
      const xi = q[i], yi = q[i + 1], xj = q[j], yj = q[j + 1];
      if ((yi > p.y) !== (yj > p.y) && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inCanvas && inside !== sel.invert;
}

/** The selected pixels (transparent outside a free-form or inverted shape). */
export function captureSel(sel: SelShape): { canvas: HTMLCanvasElement; rect: Rect } {
  const rect = selBounds(sel);
  const canvas = renderDocRegion(rect);
  if (sel.path || sel.invert) {
    const ctx = canvas.getContext('2d')!;
    ctx.globalCompositeOperation = 'destination-in';
    traceSel(ctx, sel, rect.x, rect.y);
    ctx.fillStyle = '#000';
    ctx.fill('evenodd');
  }
  return { canvas, rect };
}

// ── annotations made from pixels ───────────────────────────────────

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Copy with the given colour made transparent (Paint's "Transparent selection").
 * Paint matches the colour exactly, but scans, JPEGs and screenshots have off-white,
 * noisy backgrounds, so anything within `tolerance` per channel counts as background,
 * and pixels just outside it fade out so line edges don't keep a pale halo.
 */
export function keyOut(src: HTMLCanvasElement, hex: string, tolerance = 40): HTMLCanvasElement {
  const out = makeCanvas(src.width, src.height);
  const ctx = out.getContext('2d')!;
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, out.width, out.height);
  const d = img.data;
  const [r, g, b] = hexToRgb(hex);
  const feather = 24;
  for (let i = 0; i < d.length; i += 4) {
    const diff = Math.max(Math.abs(d[i] - r), Math.abs(d[i + 1] - g), Math.abs(d[i + 2] - b));
    if (diff <= tolerance) d[i + 3] = 0;
    else if (diff < tolerance + feather) d[i + 3] = Math.round(d[i + 3] * (diff - tolerance) / feather);
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

/** The colour most of the edge pixels have (of all pixels, when the edges are transparent). */
function backgroundOf(d: Uint8ClampedArray, w: number, h: number): [number, number, number] | null {
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  const add = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    if (d[i + 3] < 128) return;
    const key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
    const e = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++; e.r += d[i]; e.g += d[i + 1]; e.b += d[i + 2];
    bins.set(key, e);
  };
  for (let x = 0; x < w; x++) { add(x, 0); add(x, h - 1); }
  for (let y = 1; y < h - 1; y++) { add(0, y); add(w - 1, y); }
  if (!bins.size) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) add(x, y);
  const top = [...bins.values()].sort((p, q) => q.n - p.n)[0];
  return top ? [top.r / top.n, top.g / top.n, top.b / top.n] : null;
}

/**
 * Copy with its background changed to another colour. The background is the main colour along the edges, within
 * `tolerance` like keyOut. Blended pixels next to it (smooth letter edges) are re-blended onto the new
 * colour, so no halo of the old one is left. Transparent pixels are filled too, unless `shaped`.
 */
export function recolourBackground(src: HTMLCanvasElement, hex: string, shaped = false, tolerance = 40): HTMLCanvasElement {
  const w = src.width, h = src.height;
  const out = makeCanvas(w, h);
  const ctx = out.getContext('2d')!;
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const to = hexToRgb(hex);
  const bg = backgroundOf(d, w, h);
  if (bg) {
    const diff = new Uint8Array(w * h);
    for (let p = 0, i = 0; p < diff.length; p++, i += 4) {
      diff[p] = d[i + 3] === 0 ? 0 : Math.max(Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2]));
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x, i = p * 4;
        let keep = 0; // share of the pixel that is subject rather than background
        if (diff[p] > tolerance) {
          let max = diff[p], edge = false;
          for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v++) {
            for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u++) {
              const n = diff[v * w + u];
              if (n > max) max = n;
              if (n <= tolerance && Math.abs(u - x) < 2 && Math.abs(v - y) < 2) edge = true;
            }
          }
          if (!edge) continue;
          keep = diff[p] / max;
        }
        // Shifting (not replacing) keeps the light noise and shading of scans.
        for (let c = 0; c < 3; c++) d[i + c] += (to[c] - bg[c]) * (1 - keep);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  if (!shaped) {
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, w, h);
  }
  return out;
}

const floatImage = (source: HTMLCanvasElement, bg?: string | null, shaped?: boolean) => {
  const s = st();
  if (s.transparentSel) return keyOut(source, s.bgColor);
  return bg ? recolourBackground(source, bg, shaped) : source;
};

/** Changes the background colour of the selected pixels (null: back to what it was). One undo step. */
export function setSelectionBackground(bg: string | null) {
  const s = st();
  const shape = s.pixelSel?.kind === 'outline' ? s.pixelSel.sel : null;
  if (!bg && shape) return;
  if (!liftSelection()) return;
  const ps = st().pixelSel;
  if (ps?.kind !== 'float') return;
  const img = floatImage(ps.source, bg, ps.shaped);
  s.commit((sn) => ({
    ...sn, annotations: sn.annotations.map((a) => (a.id === ps.id ? { ...a, props: { ...a.props, img } } : a)),
  }), `float:${ps.id}`, true);
  s.setPixelSel({ ...ps, bg });
}

type Frame = { rotation: number; scaleX: 1 | -1; scaleY: 1 | -1 };
const DOC_FRAME: Frame = { rotation: 0, scaleX: 1, scaleY: 1 };

function makePatch(img: HTMLCanvasElement, x: number, y: number, frame: Frame, w = img.width, h = img.height): Annotation {
  return { id: newId(), type: 'patch', x, y, ...frame, props: { w, h, img }, style: { ...st().toolStyles.patch } };
}

/** A solid fill of the selection shape in the background colour. */
function areaFromSel(sel: SelShape, color: string): Annotation {
  const r = selBounds(sel);
  const poly = sel.path ?? rectPath(sel.rect);
  return {
    id: newId(), type: 'area', x: r.x, y: r.y, ...DOC_FRAME,
    props: { w: r.w, h: r.h, invert: sel.invert, points: poly.map((v, i) => (i % 2 === 0 ? v - r.x : v - r.y)) },
    style: { ...st().toolStyles.area, stroke: color },
  };
}

export const floatAnnotation = (ps: PixelSel | null = st().pixelSel) =>
  ps?.kind === 'float' ? st().annotations.find((a) => a.id === ps.id) ?? null : null;

/**
 * Turns the outlined pixels into a floating patch. Unless copying, the hole is filled with
 * the background colour. Returns the patch; later moves can merge into the same undo step.
 */
export function liftSelection(copy = false): Annotation | null {
  const s = st();
  const ps = s.pixelSel;
  if (ps?.kind === 'float') return floatAnnotation(ps);
  if (ps?.kind !== 'outline') return null;
  const { canvas, rect } = captureSel(ps.sel);
  const patch = makePatch(floatImage(canvas), rect.x, rect.y, DOC_FRAME);
  const added = copy ? [patch] : [areaFromSel(ps.sel, s.bgColor), patch];
  s.commit((sn) => ({ ...sn, annotations: [...sn.annotations, ...added] }), `float:${patch.id}`);
  s.setPixelSel({ kind: 'float', id: patch.id, source: canvas, shaped: !!ps.sel.path || ps.sel.invert });
  return patch;
}

/** ⌥-drag on a floating selection: leaves a copy behind (under it) and keeps moving the original. */
export function stampFloat() {
  const s = st();
  const a = floatAnnotation();
  if (!a) return;
  const copy = { ...a, id: newId(), props: { ...a.props } };
  s.commit((sn) => {
    const i = sn.annotations.findIndex((x) => x.id === a.id);
    const arr = [...sn.annotations];
    arr.splice(i, 0, copy);
    return { ...sn, annotations: arr };
  });
}

export function deleteSelection() {
  const s = st();
  const ps = s.pixelSel;
  if (!ps) return;
  if (ps.kind === 'float') s.removeAnnotations([ps.id]);
  else s.addAnnotation(areaFromSel(ps.sel, s.bgColor));
  s.setPixelSel(null);
}

/** Deselect: a floating selection simply stays where it is. */
export function dropSelection() {
  st().setPixelSel(null);
}

export function selectAllPixels() {
  const s = st();
  if (!s.doc) return;
  if (s.tool !== 'rect-select' && s.tool !== 'free-select') s.setTool('rect-select');
  s.setPixelSel({ kind: 'outline', sel: { rect: pixelRect(canvasRect()), path: null, invert: false } });
}

export function invertSelection() {
  const s = st();
  const ps = s.pixelSel;
  if (!ps) return selectAllPixels();
  if (ps.kind === 'outline') {
    s.setPixelSel({ kind: 'outline', sel: { ...ps.sel, invert: !ps.sel.invert } });
    return;
  }
  const b = floatBounds();
  if (!b) return;
  s.setPixelSel({ kind: 'outline', sel: { rect: b, path: null, invert: true } });
}

/** Axis-aligned bounds (original px) of the floating selection. */
function floatBounds(): Rect | null {
  const a = floatAnnotation();
  if (!a) return null;
  const m = annotationTransform(a);
  const w = a.props.w ?? 0, h = a.props.h ?? 0;
  const pts = [m.point({ x: 0, y: 0 }), m.point({ x: w, y: 0 }), m.point({ x: 0, y: h }), m.point({ x: w, y: h })];
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return pixelRect({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
}

export function cropToSelection() {
  const s = st();
  const ps = s.pixelSel;
  if (!ps || !s.doc) return;
  if (ps.kind === 'outline' && ps.sel.invert) {
    s.showToast('An inverted selection can’t be cropped to.');
    return;
  }
  const b = ps.kind === 'outline' ? ps.sel.rect : floatBounds();
  const r = b && intersect(b, canvasRect());
  if (!r) return;
  const full = r.x === 0 && r.y === 0 && r.w === s.doc.naturalWidth && r.h === s.doc.naturalHeight;
  s.setPixelSel(null);
  s.commit((sn) => ({ ...sn, transforms: { ...sn.transforms, crop: full ? null : r, resize: null } }));
  s.fit();
}

/**
 * Rotates/flips the selection on screen. `screen` is a linear map in output space
 * (e.g. a 90° rotation); it is conjugated into the patch's own frame about its centre.
 */
export function transformSelection(op: 'rotate-left' | 'rotate-right' | 'flip-h' | 'flip-v') {
  const s = st();
  const a = liftSelection();
  if (!a) return;
  const t = s.transforms;
  const view = new Konva.Transform().rotate((t.rotation * Math.PI) / 180).scale(t.flipH ? -1 : 1, t.flipV ? -1 : 1);
  const L = new Konva.Transform();
  if (op === 'rotate-left') L.rotate(-Math.PI / 2);
  else if (op === 'rotate-right') L.rotate(Math.PI / 2);
  else if (op === 'flip-h') L.scale(-1, 1);
  else L.scale(1, -1);
  const own = new Konva.Transform().rotate((a.rotation * Math.PI) / 180).scale(a.scaleX, a.scaleY);
  const lin = view.copy().invert().multiply(L).multiply(view).multiply(own);
  const [m0, m1, m2, m3] = lin.getMatrix();
  const det = m0 * m3 - m1 * m2;
  const rotation = ((Math.round((Math.atan2(m1, m0) * 180) / Math.PI * 1e4) / 1e4) % 360 + 360) % 360;
  const scaleY: 1 | -1 = det < 0 ? -1 : 1;
  const w = a.props.w ?? 0, h = a.props.h ?? 0;
  const centre = annotationTransform(a).point({ x: w / 2, y: h / 2 });
  const nl = new Konva.Transform().rotate((rotation * Math.PI) / 180).scale(1, scaleY).point({ x: w / 2, y: h / 2 });
  s.updateAnnotations([a.id], (x) => ({ ...x, rotation, scaleX: 1, scaleY, x: centre.x - nl.x, y: centre.y - nl.y }));
}

/** Moves the selection by an offset in original px (lifting it first). */
export function moveSelectionBy(dx: number, dy: number) {
  const a = liftSelection();
  if (!a) return;
  st().updateAnnotations([a.id], (x) => ({ ...x, x: x.x + dx, y: x.y + dy }), `move:${a.id}`);
}

/** Re-applies transparency to the floating selection after the setting or the background colour changes. */
export function refreshFloatTransparency() {
  const s = st();
  const ps = s.pixelSel;
  if (ps?.kind !== 'float') return;
  const img = floatImage(ps.source, ps.bg, ps.shaped);
  s.updateAnnotations([ps.id], (a) => ({ ...a, props: { ...a.props, img } }), `transparency:${ps.id}`);
}

// ── clipboard ──────────────────────────────────────────────────────

let internalClip: HTMLCanvasElement | null = null;

function selectionCanvas(): HTMLCanvasElement | null {
  const ps = st().pixelSel;
  if (!ps) return null;
  if (ps.kind === 'outline') return captureSel(ps.sel).canvas;
  const a = floatAnnotation(ps);
  if (!a?.props.img) return null;
  const c = makeCanvas(a.props.w ?? a.props.img.width, a.props.h ?? a.props.img.height);
  c.getContext('2d')!.drawImage(a.props.img, 0, 0, c.width, c.height);
  return c;
}

export async function copySelection(): Promise<boolean> {
  const c = selectionCanvas();
  if (!c) return false;
  internalClip = c;
  const blob = new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Encoding failed'))), 'image/png'));
  try {
    if (isTauri()) await nativeWriteClipboardPng(new Uint8Array(await (await blob).arrayBuffer()));
    else await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    st().showToast('Selection copied');
  } catch {
    st().showToast('Selection copied (inside PhotoMark only)');
  }
  return true;
}

export async function cutSelection() {
  if (await copySelection()) deleteSelection();
}

/** Pastes an image as a floating selection at the top-left of the visible canvas (like Paint). */
export function pasteAsSelection(src: CanvasImageSource & { width: number; height: number }) {
  const s = st();
  if (!s.doc) return;
  const out = outputSize(s.doc, s.transforms);
  const scale = Math.min(1, out.w / src.width, out.h / src.height);
  const source = makeCanvas(src.width * scale, src.height * scale);
  const ctx = source.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, source.width, source.height);
  const q = {
    x: Math.min(Math.max(0, -s.pan.x / s.zoom), Math.max(0, out.w - source.width)),
    y: Math.min(Math.max(0, -s.pan.y / s.zoom), Math.max(0, out.h - source.height)),
  };
  const d = docToLayer(s.doc, s.transforms).invert().point(q);
  if (s.tool !== 'rect-select' && s.tool !== 'free-select') s.setTool('rect-select');
  s.setPixelSel(null);
  const patch = makePatch(floatImage(source), d.x, d.y, uprightFrame(s.transforms));
  s.addAnnotation(patch);
  s.setPixelSel({ kind: 'float', id: patch.id, source });
}

/** Paste into the open image: system clipboard first, then the last selection copied here. */
export async function pasteIntoImage(blob?: Blob | null) {
  try {
    if (blob) {
      pasteAsSelection(await createImageBitmap(blob));
      return;
    }
    const native = await nativeReadClipboardImage();
    if (native) {
      const c = makeCanvas(native.width, native.height);
      c.getContext('2d')!.putImageData(native, 0, 0);
      pasteAsSelection(c);
      return;
    }
    if (!isTauri() && navigator.clipboard?.read) {
      try {
        for (const item of await navigator.clipboard.read()) {
          const type = item.types.find((t) => t.startsWith('image/'));
          if (type) {
            pasteAsSelection(await createImageBitmap(await item.getType(type)));
            return;
          }
        }
      } catch {
        /* permission denied: fall back below */
      }
    }
  } catch (e) {
    st().showToast(`Paste failed: ${String(e)}`);
    return;
  }
  if (internalClip) pasteAsSelection(internalClip);
  else st().showToast('There is no image on the clipboard.');
}

// ── bucket fill and colour picker ──────────────────────────────────

/** Flood-fills the contiguous area around `at` (original px) and adds it as a bitmap. */
export function bucketFill(at: Pt, color: string, tolerance: number) {
  const s = st();
  const clip = pixelRect(canvasRect());
  const px = Math.floor(at.x - clip.x), py = Math.floor(at.y - clip.y);
  if (px < 0 || py < 0 || px >= clip.w || py >= clip.h) return;
  const src = renderDocRegion(clip);
  const W = src.width, H = src.height;
  const data = src.getContext('2d')!.getImageData(0, 0, W, H).data;
  // Transparent pixels show the white backdrop: flatten onto white, then compare what is seen.
  const flat = new Uint8ClampedArray(W * H * 3);
  for (let p = 0, i = 0; p < W * H; p++, i += 4) {
    const al = data[i + 3] / 255, bg = 255 * (1 - al);
    flat[p * 3] = data[i] * al + bg;
    flat[p * 3 + 1] = data[i + 1] * al + bg;
    flat[p * 3 + 2] = data[i + 2] * al + bg;
  }
  const s0 = (py * W + px) * 3;
  const sr = flat[s0], sg = flat[s0 + 1], sb = flat[s0 + 2];
  const tol = (tolerance / 100) * 255;
  const mask = new Uint8Array(W * H);
  const match = (p: number) => !mask[p] && Math.abs(flat[p * 3] - sr) <= tol
    && Math.abs(flat[p * 3 + 1] - sg) <= tol && Math.abs(flat[p * 3 + 2] - sb) <= tol;
  let x0 = px, x1 = px, y0 = py, y1 = py;
  const stack = [px, py];
  while (stack.length) {
    const y = stack.pop()!, x = stack.pop()!;
    if (!match(y * W + x)) continue;
    let l = x;
    while (l > 0 && match(y * W + l - 1)) l--;
    let r = x;
    while (r < W - 1 && match(y * W + r + 1)) r++;
    let upOpen = false, downOpen = false;
    for (let i = l; i <= r; i++) {
      mask[y * W + i] = 1;
      if (y > 0) {
        const m = match((y - 1) * W + i);
        if (m && !upOpen) stack.push(i, y - 1);
        upOpen = m;
      }
      if (y < H - 1) {
        const m = match((y + 1) * W + i);
        if (m && !downOpen) stack.push(i, y + 1);
        downOpen = m;
      }
    }
    x0 = Math.min(x0, l); x1 = Math.max(x1, r); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const out = makeCanvas(w, h);
  const octx = out.getContext('2d')!;
  const img = octx.createImageData(w, h);
  const [r, g, b] = hexToRgb(color);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[(y + y0) * W + x + x0]) continue;
      const o = (y * w + x) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  s.addAnnotation(makePatch(out, clip.x + x0, clip.y + y0, DOC_FRAME));
}

/** Colour seen at a point (original px), as #rrggbb. */
export function sampleColor(at: Pt): string | null {
  const c = canvasRect();
  if (at.x < c.x || at.y < c.y || at.x >= c.x + c.w || at.y >= c.y + c.h) return null;
  const d = renderDocRegion({ x: Math.floor(at.x), y: Math.floor(at.y), w: 1, h: 1 }).getContext('2d')!.getImageData(0, 0, 1, 1).data;
  const a = d[3] / 255;
  const hex = (v: number) => Math.round(v * a + 255 * (1 - a)).toString(16).padStart(2, '0');
  return `#${hex(d[0])}${hex(d[1])}${hex(d[2])}`;
}
