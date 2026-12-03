import { type Doc, type Rect, type Transforms, cropOrFull, isExpanded } from './model';
import { useStore } from './store';

/** Amounts to add (negative trims) on each side of the canvas as seen on screen, in px. */
export type Sides = { left: number; right: number; top: number; bottom: number };

/**
 * Turns screen-space side amounts into the new canvas rect in original-image px. The canvas is the
 * crop rect; letting it reach outside the image is what adds canvas. Rotation and flips decide
 * which side of the original a screen side corresponds to.
 */
export function canvasRectFor(doc: Doc, t: Transforms, sides: Sides): Rect {
  const c = cropOrFull(doc, t);
  const rad = (-t.rotation * Math.PI) / 180;
  const fx = t.flipH ? -1 : 1, fy = t.flipV ? -1 : 1;
  const add = { left: 0, right: 0, top: 0, bottom: 0 };
  const map = (ox: number, oy: number, amount: number) => {
    // Original-space direction of a screen direction: undo the rotation, then the flip.
    const x = Math.round((ox * Math.cos(rad) - oy * Math.sin(rad)) * fx);
    const y = Math.round((ox * Math.sin(rad) + oy * Math.cos(rad)) * fy);
    if (x < 0) add.left += amount;
    else if (x > 0) add.right += amount;
    else if (y < 0) add.top += amount;
    else add.bottom += amount;
  };
  map(-1, 0, sides.left);
  map(1, 0, sides.right);
  map(0, -1, sides.top);
  map(0, 1, sides.bottom);
  return { x: c.x - add.left, y: c.y - add.top, w: c.w + add.left + add.right, h: c.h + add.top + add.bottom };
}

/** Applies a new canvas size (one undo step). `fill`: colour, 'smart', or null for transparent. */
export function applyCanvasSize(sides: Sides, fill: string | null) {
  const s = useStore.getState();
  if (!s.doc) return;
  const r = canvasRectFor(s.doc, s.transforms, sides);
  if (r.w < 1 || r.h < 1) {
    s.showToast('The canvas would be smaller than 1 px.');
    return;
  }
  const full = r.x === 0 && r.y === 0 && r.w === s.doc.naturalWidth && r.h === s.doc.naturalHeight;
  s.commit((sn) => ({ ...sn, transforms: { ...sn.transforms, crop: full ? null : r, resize: null, canvasFill: fill } }));
  s.fit();
}

/** Removes canvas added outside the image (keeps any crop inside it). */
export function trimToImage() {
  const s = useStore.getState();
  if (!s.doc || !isExpanded(s.doc, s.transforms)) return;
  const c = s.transforms.crop!;
  const x = Math.max(0, c.x), y = Math.max(0, c.y);
  const r = { x, y, w: Math.min(s.doc.naturalWidth, c.x + c.w) - x, h: Math.min(s.doc.naturalHeight, c.y + c.h) - y };
  const full = r.x === 0 && r.y === 0 && r.w === s.doc.naturalWidth && r.h === s.doc.naturalHeight;
  s.commit((sn) => ({ ...sn, transforms: { ...sn.transforms, crop: full ? null : r, resize: null } }));
  s.fit();
}
