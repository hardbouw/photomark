/** Form filling: tick, cross, dot, today's date, typed text and a saved signature, placed with one tap. */
export type FormKind = 'check' | 'cross' | 'dot' | 'date' | 'text' | 'signature';

export const FORM_KINDS: { id: FormKind; label: string; glyph: string }[] = [
  { id: 'check', label: 'Tick', glyph: '✓' },
  { id: 'cross', label: 'Cross', glyph: '✗' },
  { id: 'dot', label: 'Dot', glyph: '●' },
  { id: 'date', label: 'Date', glyph: '📅' },
  { id: 'text', label: 'Text', glyph: 'Aa' },
  { id: 'signature', label: 'Signature', glyph: '✍' },
];

/** The text a stamp kind places (null for typed text and the signature). */
export function formText(kind: FormKind): string | null {
  if (kind === 'check') return '✓';
  if (kind === 'cross') return '✗';
  if (kind === 'dot') return '●';
  if (kind === 'date') return new Date().toLocaleDateString();
  return null;
}

/** A signature: strokes as flat [x, y, …] lists in a box of `w` × `h` (any units). */
export type Signature = { w: number; h: number; strokes: number[][] };

const KEY = 'photomark.signature.v1';

export function loadSignature(): Signature | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return s && Array.isArray(s.strokes) && s.strokes.length ? s : null;
  } catch {
    return null;
  }
}

export function saveSignature(s: Signature | null) {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Draws strokes smoothly (midpoint quadratic curves) onto a context already scaled to the signature box. */
export function traceStrokes(ctx: CanvasRenderingContext2D, strokes: number[][]) {
  for (const p of strokes) {
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    if (p.length <= 2) ctx.lineTo(p[0] + 0.01, p[1]);
    for (let i = 2; i < p.length - 2; i += 2) {
      ctx.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
    }
    if (p.length > 2) ctx.lineTo(p[p.length - 2], p[p.length - 1]);
    ctx.stroke();
  }
}

/** The signature rendered `height` px tall in `colour`, on a transparent canvas. */
export function signatureCanvas(sig: Signature, height: number, colour: string): HTMLCanvasElement {
  const k = height / sig.h;
  const lw = Math.max(1, height * 0.045);
  const pad = Math.ceil(lw);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sig.w * k) + pad * 2);
  c.height = Math.max(1, Math.round(height) + pad * 2);
  const ctx = c.getContext('2d')!;
  ctx.translate(pad, pad);
  ctx.scale(k, k);
  ctx.strokeStyle = colour;
  ctx.lineWidth = lw / k;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  traceStrokes(ctx, sig.strokes);
  return c;
}
