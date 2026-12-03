/** Store-level transparency actions (each change is one undo step). */
import type { AlphaMask } from '../doc/model';
import { useStore } from '../doc/store';
import {
  blankMask, buildBackgroundMask, combineSelection, estimateBackgroundColor, floodSelect, hexToRgb, previewPixels, rgbToHex,
} from './transparency';

const st = () => useStore.getState();

function commitMask(mask: AlphaMask | null, coalesce?: string) {
  st().commit((sn) => ({ ...sn, mask }), coalesce);
}

/** Paint's "Remove background", done the Image Preparer way: flood fill from the border, feathered. */
export function removeBackground(opts: { bg?: string; tolerance?: number; feather?: number; redetect?: boolean } = {}) {
  const s = st();
  if (!s.doc) return;
  const px = previewPixels(s.doc);
  const bg = opts.bg ?? (opts.redetect || !s.mask ? rgbToHex(estimateBackgroundColor(px)) : s.mask.bg);
  const tolerance = opts.tolerance ?? s.mask?.tolerance ?? s.removeTolerance;
  const feather = opts.feather ?? s.mask?.feather ?? s.removeFeather;
  const data = buildBackgroundMask(px, hexToRgb(bg), tolerance, feather);
  commitMask({ w: px.w, h: px.h, data, bg, tolerance, feather });
  s.setWandSel(null);
  if (!opts.tolerance && !opts.feather && !opts.bg) s.showToast(`Background ${bg} removed — Tolerance and Feather fine-tune it`);
}

let pending: number | null = null;
let pendingPatch: { bg?: string; tolerance?: number; feather?: number } = {};
/** Slider changes rebuild the mask (like Image Preparer, this replaces eraser/wand edits); batched per frame. */
export function updateRemoval(patch: { bg?: string; tolerance?: number; feather?: number }) {
  const s = st();
  if (patch.tolerance !== undefined) s.setPaintPrefs({ removeTolerance: patch.tolerance });
  if (patch.feather !== undefined) s.setPaintPrefs({ removeFeather: patch.feather });
  pendingPatch = { ...pendingPatch, ...patch };
  if (pending !== null) return;
  pending = requestAnimationFrame(() => {
    pending = null;
    const p = pendingPatch;
    pendingPatch = {};
    const cur = st();
    if (!cur.doc) return;
    const px = previewPixels(cur.doc);
    const bg = p.bg ?? cur.mask?.bg ?? rgbToHex(estimateBackgroundColor(px));
    const tolerance = p.tolerance ?? cur.mask?.tolerance ?? cur.removeTolerance;
    const feather = p.feather ?? cur.mask?.feather ?? cur.removeFeather;
    const data = buildBackgroundMask(px, hexToRgb(bg), tolerance, feather);
    commitMask({ w: px.w, h: px.h, data, bg, tolerance, feather }, `mask:${Object.keys(p).sort().join(',')}`);
    cur.setWandSel(null);
  });
}

export function clearTransparency() {
  const s = st();
  s.setWandSel(null);
  if (s.mask) commitMask(null);
}

export function setMatte(matte: string | null) {
  const s = st();
  if (s.matte !== matte) s.commit((sn) => ({ ...sn, matte }));
}

/** Magic wand click at a point in original px. */
export function wandClick(at: { x: number; y: number }, subtract: boolean) {
  const s = st();
  if (!s.doc) return;
  const px = previewPixels(s.doc);
  const x = Math.floor(at.x * s.doc.previewScale), y = Math.floor(at.y * s.doc.previewScale);
  if (x < 0 || y < 0 || x >= px.w || y >= px.h) return;
  const region = floodSelect(px, x, y, s.wandTolerance);
  s.setWandSel(combineSelection(s.wandSel, region, subtract ? 'subtract' : 'add'));
}

/** Makes the wand selection transparent (a hard cut, as in Image Preparer). */
export function wandDelete() {
  const s = st();
  if (!s.doc || !s.wandSel) return;
  const base = s.mask ?? blankMask(s.doc, { tolerance: s.removeTolerance, feather: s.removeFeather });
  const data = new Uint8ClampedArray(base.data);
  const sel = s.wandSel;
  for (let i = 0; i < sel.length; i++) if (sel[i]) data[i] = 0;
  commitMask({ ...base, data });
  s.setWandSel(null);
}

