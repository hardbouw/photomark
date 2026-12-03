import type Konva from 'konva';
import type { BrushKind, ShapeKind } from '../doc/model';

type Ctx = Konva.Context | CanvasRenderingContext2D;
type P = [number, number];

/** Regular polygon / star points, scaled to fill the unit box. */
function radial(n: number, inner: number | null): P[] {
  const pts: P[] = [];
  const count = inner === null ? n : n * 2;
  for (let i = 0; i < count; i++) {
    const r = inner !== null && i % 2 === 1 ? inner : 1;
    const t = -Math.PI / 2 + (i * Math.PI * 2) / count;
    pts.push([Math.cos(t) * r, Math.sin(t) * r]);
  }
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), sx = Math.max(...xs) - x0, sy = Math.max(...ys) - y0;
  return pts.map(([x, y]) => [(x - x0) / sx, (y - y0) / sy]);
}

const ARROW_RIGHT: P[] = [[0, 0.28], [0.58, 0.28], [0.58, 0], [1, 0.5], [0.58, 1], [0.58, 0.72], [0, 0.72]];

const POLYS: Partial<Record<ShapeKind, P[]>> = {
  triangle: [[0.5, 0], [1, 1], [0, 1]],
  'right-triangle': [[0, 0], [1, 1], [0, 1]],
  diamond: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]],
  pentagon: radial(5, null),
  hexagon: [[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]],
  'arrow-right': ARROW_RIGHT,
  'arrow-left': ARROW_RIGHT.map(([x, y]) => [1 - x, y]),
  'arrow-down': ARROW_RIGHT.map(([x, y]) => [y, x]),
  'arrow-up': ARROW_RIGHT.map(([x, y]) => [y, 1 - x]),
  star4: radial(4, 0.38),
  star5: radial(5, 0.4),
  star6: radial(6, 0.55),
  lightning: [[0.38, 0], [0.62, 0.27], [0.53, 0.31], [0.8, 0.57], [0.71, 0.61], [1, 1], [0.44, 0.69],
    [0.54, 0.65], [0.2, 0.43], [0.31, 0.38], [0, 0.13]],
};

/** Traces the outline of a shape filling a w×h box. */
export function traceShape(ctx: Ctx, kind: ShapeKind, w: number, h: number) {
  ctx.beginPath();
  const poly = POLYS[kind];
  if (poly) {
    poly.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h)));
    ctx.closePath();
    return;
  }
  if (kind === 'heart') {
    ctx.moveTo(0.5 * w, 0.27 * h);
    ctx.bezierCurveTo(0.5 * w, 0, 0, 0, 0, 0.3 * h);
    ctx.bezierCurveTo(0, 0.6 * h, 0.35 * w, 0.78 * h, 0.5 * w, h);
    ctx.bezierCurveTo(0.65 * w, 0.78 * h, w, 0.6 * h, w, 0.3 * h);
    ctx.bezierCurveTo(w, 0, 0.5 * w, 0, 0.5 * w, 0.27 * h);
    ctx.closePath();
    return;
  }
  // cloud: bumps around an ellipse
  const n = 9;
  const pt = (i: number): P => {
    const t = (i / n) * Math.PI * 2;
    return [0.5 + Math.cos(t) * 0.36, 0.5 + Math.sin(t) * 0.3];
  };
  const [sx, sy] = pt(0);
  ctx.moveTo(sx * w, sy * h);
  for (let i = 0; i < n; i++) {
    const [ax, ay] = pt(i), [bx, by] = pt(i + 1);
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    const cx = 0.5 + (mx - 0.5) * 1.75, cy = 0.5 + (my - 0.5) * 1.75;
    ctx.quadraticCurveTo(cx * w, cy * h, bx * w, by * h);
  }
  ctx.closePath();
}

/** Small deterministic PRNG so textured brushes look the same on every redraw and on export. */
export function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Draws a textured brush stroke (points in local px). */
export function paintBrush(ctx: CanvasRenderingContext2D, kind: BrushKind, pts: number[], color: string, sw: number, seed: string) {
  const n = pts.length / 2;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  if (kind === 'calligraphy' || kind === 'calligraphy2') {
    const a = kind === 'calligraphy' ? -Math.PI / 4 : Math.PI / 4;
    const nx = (Math.cos(a) * sw) / 2, ny = (Math.sin(a) * sw) / 2;
    ctx.beginPath();
    if (n === 1) ctx.rect(pts[0] - 0.5, pts[1] - 0.5, 1, 1);
    for (let i = 1; i < n; i++) {
      const x0 = pts[i * 2 - 2], y0 = pts[i * 2 - 1], x1 = pts[i * 2], y1 = pts[i * 2 + 1];
      ctx.moveTo(x0 + nx, y0 + ny);
      ctx.lineTo(x1 + nx, y1 + ny);
      ctx.lineTo(x1 - nx, y1 - ny);
      ctx.lineTo(x0 - nx, y0 - ny);
      ctx.closePath();
    }
    ctx.fill('nonzero');
    // thin hairline keeps the stroke continuous where the nib runs parallel to the path
    ctx.lineWidth = Math.max(1, sw * 0.08);
    ctx.beginPath();
    for (let i = 0; i < n; i++) (i ? ctx.lineTo(pts[i * 2], pts[i * 2 + 1]) : ctx.moveTo(pts[0], pts[1]));
    ctx.stroke();
    return;
  }
  const rand = rng(seed);
  if (kind === 'airbrush') {
    const r = sw * 1.6;
    const dot = Math.max(1, sw * 0.08);
    const step = Math.max(1, r * 0.35);
    const spray = (x: number, y: number) => {
      for (let k = 0; k < 14; k++) {
        const t = rand() * Math.PI * 2, d = Math.sqrt(rand()) * r;
        ctx.fillRect(x + Math.cos(t) * d, y + Math.sin(t) * d, dot, dot);
      }
    };
    spray(pts[0], pts[1]);
    for (let i = 1; i < n; i++) {
      const x0 = pts[i * 2 - 2], y0 = pts[i * 2 - 1], x1 = pts[i * 2], y1 = pts[i * 2 + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      for (let d = step; d <= len; d += step) spray(x0 + ((x1 - x0) * d) / len, y0 + ((y1 - y0) * d) / len);
    }
    return;
  }
  // crayon: several jittered, broken passes
  const base = ctx.globalAlpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let pass = 0; pass < 5; pass++) {
    ctx.globalAlpha = base * (pass === 0 ? 0.55 : 0.35);
    ctx.lineWidth = pass === 0 ? sw * 0.8 : sw * 0.35;
    const j = pass === 0 ? 0 : sw * 0.35;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = pts[i * 2] + (rand() - 0.5) * j, y = pts[i * 2 + 1] + (rand() - 0.5) * j;
      if (i === 0 || rand() < 0.08) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = base;
}
