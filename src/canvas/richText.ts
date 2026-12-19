import type { Annotation, Style, TextFmt, TextRun } from '../doc/model';
import { contrastColor } from '../tools/tools';
import { annotationTransform } from './geometry';

/** Style fields that can differ from letter to letter. */
export const FMT_KEYS = ['bold', 'italic', 'underline', 'strike', 'stroke', 'fontFamily', 'fontSize'] as const;
export type FmtKey = (typeof FMT_KEYS)[number];
export const isFmtKey = (k: string): k is FmtKey => (FMT_KEYS as readonly string[]).includes(k);

export const LINE_HEIGHT = 1.25;
export const TEXT_PAD = 0.35; // × fontSize, background box padding
export const CALLOUT_PAD = 0.6;

// ── runs ──────────────────────────────────────────────────────────

/** Drops overrides that equal the base style. A callout's base stroke is its outline, so letter colours always stay. */
function tidy(f: TextFmt | undefined, base: Style, callout: boolean): TextFmt | undefined {
  if (!f) return undefined;
  const out: Record<string, unknown> = {};
  for (const k of FMT_KEYS) {
    if (f[k] !== undefined && (f[k] !== base[k] || (callout && k === 'stroke'))) out[k] = f[k];
  }
  return Object.keys(out).length ? (out as TextFmt) : undefined;
}

const sameFmt = (a?: TextFmt, b?: TextFmt) => FMT_KEYS.every((k) => a?.[k] === b?.[k]);

/** Puts runs on an annotation: merges equal neighbours, and keeps plain text free of `runs`. */
export function withRuns(a: Annotation, runs: TextRun[]): Annotation {
  const out: TextRun[] = [];
  for (const r of runs) {
    if (!r.t) continue;
    const f = tidy(r.f, a.style, a.type === 'callout');
    const last = out[out.length - 1];
    if (last && sameFmt(last.f, f)) last.t += r.t;
    else out.push(f ? { t: r.t, f } : { t: r.t });
  }
  const { runs: _old, ...props } = a.props;
  props.text = out.map((r) => r.t).join('');
  return { ...a, props: out.some((r) => r.f) ? { ...props, runs: out } : props };
}

export const runsOf = (a: Annotation): TextRun[] => a.props.runs ?? (a.props.text ? [{ t: a.props.text }] : []);

export function sliceRuns(runs: TextRun[], from: number, to: number): TextRun[] {
  const out: TextRun[] = [];
  let at = 0;
  for (const r of runs) {
    const s = Math.max(from, at) - at, e = Math.min(to, at + r.t.length) - at;
    if (e > s) out.push({ ...r, t: r.t.slice(s, e) });
    at += r.t.length;
  }
  return out;
}

export function replaceRange(runs: TextRun[], from: number, to: number, insert: TextRun[]): TextRun[] {
  return [...sliceRuns(runs, 0, from), ...insert, ...sliceRuns(runs, to, Infinity)];
}

export function formatRange(runs: TextRun[], from: number, to: number, patch: TextFmt): TextRun[] {
  return replaceRange(runs, from, to, sliceRuns(runs, from, to).map((r) => ({ t: r.t, f: { ...r.f, ...patch } })));
}

/** Formatting that text typed at `pos` picks up: that of the letter before it (or after, at the start). */
export function fmtAt(runs: TextRun[], pos: number): TextFmt | undefined {
  return (sliceRuns(runs, Math.max(0, pos - 1), Math.max(1, pos))[0] ?? runs[0])?.f;
}

/** Formatting shown in the options bar for a range: the first letter's, with toggles on only if on throughout. */
export function rangeStyle(a: Annotation, from: number, to: number, pending?: TextFmt | null): Style {
  const runs = runsOf(a);
  const part = to > from ? sliceRuns(runs, from, to) : [{ t: '', f: { ...fmtAt(runs, from), ...pending } }];
  const style = { ...a.style, ...part[0]?.f };
  for (const k of ['bold', 'italic', 'underline', 'strike'] as const) style[k] = part.every((r) => r.f?.[k] ?? a.style[k]);
  return style;
}

/** Applies a style to a whole annotation, replacing any per-letter formatting of the same kind. */
export function styleWhole(a: Annotation, patch: Partial<Style>): Annotation {
  const next = { ...a, style: { ...a.style, ...patch } };
  if (!a.props.runs) return next;
  const runs = a.props.runs.map((r) => {
    const f = { ...r.f };
    for (const k of FMT_KEYS) if (k in patch && !(a.type === 'callout' && k === 'stroke')) delete f[k];
    return { t: r.t, f };
  });
  return withRuns(next, runs);
}

/** Formatting shared by every letter moves into the annotation's own style. */
export function foldUniform(a: Annotation): Annotation {
  const runs = a.props.runs;
  if (!runs) return a;
  const patch: Record<string, unknown> = {};
  for (const k of FMT_KEYS) {
    if (a.type === 'callout' && k === 'stroke') continue;
    const v: unknown = runs[0].f?.[k];
    if (v !== undefined && runs.every((r) => r.f?.[k] === v)) patch[k] = v;
  }
  return Object.keys(patch).length ? styleWhole(a, patch as Partial<Style>) : a;
}

export type CaseMode = 'proper' | 'sentence';

/**
 * Proper Case or Sentence case for a range, with the capitalised first letters bold and the rest normal weight.
 * Words in capitals (PDF, USA) are kept unless the whole range is in capitals.
 */
export function boldCase(a: Annotation, from: number, to: number, mode: CaseMode): Annotation {
  const runs = runsOf(a);
  const text = a.props.text ?? '';
  const part = text.slice(from, to);
  const shouting = part === part.toUpperCase();
  const chars = part.split('');
  // Only same-length conversions, so letters keep their own formatting (ß → SS would shift it).
  const put = (i: number, s: string, conv: string) => {
    if (conv.length === s.length) for (let k = 0; k < s.length; k++) chars[i + k] = conv[k];
  };
  const firsts: [number, number][] = [];
  let sentenceStart = true;
  let last = 0;
  for (const m of part.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*/gu)) {
    const word = m[0], i = m.index;
    if (/[.!?…]["'”’)\]]*\s+$|\n\s*$/u.test(part.slice(last, i))) sentenceStart = true;
    last = i + word.length;
    const first = String.fromCodePoint(word.codePointAt(0)!);
    const acronym = !shouting && word.length > 1 && word === word.toUpperCase() && /\p{L}/u.test(word);
    const pronoun = /^I(['’]\p{L}+)?$/iu.test(word);
    if (!acronym) put(i, word, word.toLowerCase());
    if (mode === 'proper' || sentenceStart || pronoun) put(i, first, first.toUpperCase());
    if (mode === 'proper' || sentenceStart) firsts.push([i, i + first.length]);
    sentenceStart = false;
  }
  let at = 0;
  let mid: TextRun[] = sliceRuns(runs, from, to).map((r) => {
    const t = chars.slice(at, at + r.t.length).join('');
    at += r.t.length;
    return { t, f: { ...r.f, bold: false } };
  });
  for (const [s, e] of firsts) mid = formatRange(mid, s, e, { bold: true });
  return withRuns(a, replaceRange(runs, from, to, mid));
}

// ── layout (matches the browser's own line layout, so the editor and the canvas agree) ────────

export type Seg = { t: string; x: number; w: number; font: string; size: number; color: string; underline: boolean; strike: boolean };
export type Line = { y: number; baseline: number; segs: Seg[] };
export type TextLayout = { w: number; h: number; pad: number; lines: Line[] };

let measureCtx: CanvasRenderingContext2D | null = null;
const ctx2d = () => (measureCtx ??= document.createElement('canvas').getContext('2d')!);

const fontOf = (s: Style, size: number) => `${s.italic ? 'italic' : 'normal'} ${s.bold ? 'bold' : 'normal'} ${size}px ${s.fontFamily}`;

/** Space above and below the baseline that a font takes in a line. */
function extents(font: string, size: number) {
  const c = ctx2d();
  c.font = font;
  const m = c.measureText('M');
  const asc = m.fontBoundingBoxAscent, desc = m.fontBoundingBoxDescent;
  const half = (size * LINE_HEIGHT - asc - desc) / 2;
  return { above: asc + half, below: desc + half };
}

export const textPad = (a: Annotation, unit: number) =>
  a.style.fontSize * unit * (a.type === 'callout' ? CALLOUT_PAD : a.style.textBg ? TEXT_PAD : 0);

export const textColor = (a: Annotation) => (a.type === 'callout' ? contrastColor(a.style.fill ?? '#ffffff') : a.style.stroke);

const CJK = '\\u3000-\\u9fff\\uac00-\\ud7af';
/** Pieces a line can break after: words with their spaces, parts up to a hyphen, single CJK characters. */
const TOKENS = new RegExp(`[${CJK}]\\s*|[^\\s${CJK}-]*-+|[^\\s${CJK}-]+\\s*|\\s+`, 'gu');

const cache = new WeakMap<Annotation, { unit: number; layout: TextLayout }>();

export function layoutText(a: Annotation, unit: number): TextLayout {
  const hit = cache.get(a);
  if (hit?.unit === unit) return hit.layout;

  const c = ctx2d();
  const pad = textPad(a, unit);
  const outer = a.type === 'callout' ? a.props.w ?? 200 : a.props.w;
  const wrap = outer === undefined ? Infinity : Math.max(1, outer - pad * 2);
  const color = textColor(a);
  const text = a.props.text ?? '';
  const styled = runsOf(a).map((r) => {
    const s = { ...a.style, ...r.f };
    const size = s.fontSize * unit;
    return { t: r.t, s, size, font: fontOf(s, size), color: r.f?.stroke ?? color };
  });

  /** Formatted pieces of text[from, to) with their widths. */
  const segments = (from: number, to: number): Seg[] => {
    const out: Seg[] = [];
    let at = 0, x = 0;
    for (const r of styled) {
      const t = r.t.slice(Math.max(0, from - at), Math.max(0, to - at));
      at += r.t.length;
      if (!t) continue;
      c.font = r.font;
      const w = c.measureText(t).width;
      out.push({ t, x, w, font: r.font, size: r.size, color: r.color, underline: r.s.underline, strike: r.s.strike });
      x += w;
    }
    return out;
  };
  const widthOf = (segs: Seg[]) => segs.reduce((n, s) => n + s.w, 0);
  const width = (from: number, to: number) => widthOf(segments(from, to));
  const trimmedEnd = (from: number, to: number) => from + text.slice(from, to).trimEnd().length;
  const fits = (from: number, to: number) => width(from, trimmedEnd(from, to)) <= wrap + 0.01;

  const ranges: [number, number][] = [];
  let pos = 0;
  for (const para of text.split('\n')) {
    let start = pos, end = pos;
    if (wrap !== Infinity) {
      for (const m of para.matchAll(TOKENS)) {
        const tokenEnd = pos + m.index + m[0].length;
        if (!fits(start, tokenEnd)) {
          if (end > start) ranges.push([start, end]);
          start = end;
          // A word wider than the box breaks between letters.
          while (!fits(start, tokenEnd)) {
            let cut = start;
            for (const ch of text.slice(start, tokenEnd)) {
              if (cut > start && !fits(start, cut + ch.length)) break;
              cut += ch.length;
            }
            if (cut >= tokenEnd) break;
            ranges.push([start, cut]);
            start = cut;
          }
        }
        end = tokenEnd;
      }
    }
    ranges.push([start, pos + para.length]);
    pos += para.length + 1;
  }

  const baseSize = a.style.fontSize * unit;
  const strut = extents(fontOf(a.style, baseSize), baseSize);
  const measured = ranges.map(([from, to]) => {
    const segs = segments(from, to);
    return { segs, w: wrap === Infinity ? widthOf(segs) : width(from, trimmedEnd(from, to)) };
  });
  const inner = wrap === Infinity ? Math.max(0, ...measured.map((l) => l.w)) : wrap;
  const k = a.style.align === 'center' ? 0.5 : a.style.align === 'right' ? 1 : 0;
  let y = pad;
  const lines = measured.map(({ segs, w }) => {
    let { above, below } = strut;
    for (const s of segs) {
      const e = extents(s.font, s.size);
      above = Math.max(above, e.above);
      below = Math.max(below, e.below);
    }
    const dx = pad + Math.max(0, inner - w) * k;
    const line = { y, baseline: y + above, segs: segs.map((s) => ({ ...s, x: s.x + dx })) };
    y += above + below;
    return line;
  });
  const layout = { w: outer ?? inner + pad * 2, h: Math.max(a.type === 'text' ? a.props.h ?? 0 : 0, y + pad), pad, lines };
  cache.set(a, { unit, layout });
  return layout;
}

export function drawText(ctx: CanvasRenderingContext2D, layout: TextLayout) {
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  for (const line of layout.lines) {
    for (const s of line.segs) {
      ctx.font = s.font;
      ctx.fillStyle = s.color;
      ctx.fillText(s.t, s.x, line.baseline);
      const thick = s.size / 15;
      if (s.underline) ctx.fillRect(s.x, line.baseline + s.size * 0.1, s.w, thick);
      if (s.strike) ctx.fillRect(s.x, line.baseline - s.size * 0.3, s.w, thick);
    }
  }
}

// ── resizing ──────────────────────────────────────────────────────

/** Text with a width of its own wraps inside that box; text without one is as wide as its longest line. */
export const isTextBox = (a: Annotation) => a.type === 'text' && a.props.w !== undefined;

/** Scales letters and box together. */
export function scaleText(a: Annotation, k: number): Annotation {
  if (!Number.isFinite(k)) return a;
  k = Math.max(k, 4 / a.style.fontSize);
  const p = { ...a.props };
  if (p.w !== undefined) p.w *= k;
  if (p.h !== undefined) p.h *= k;
  if (p.runs) p.runs = p.runs.map((r) => (r.f?.fontSize ? { t: r.t, f: { ...r.f, fontSize: r.f.fontSize * k } } : r));
  return { ...a, props: p, style: { ...a.style, fontSize: a.style.fontSize * k } };
}

/**
 * Gives text a box of w × h (its wrapped text re-flows, letters keep their size). `anchor` is the dragged handle
 * ("top-left", "middle-right"…) and `at` the dragged box's origin; the opposite side stays put when the
 * size is limited by the text.
 */
export function resizeTextBox(a: Annotation, unit: number, anchor: string, w: number, h: number, at: { x: number; y: number }): Annotation {
  const size = layoutText(a, unit);
  const horizontal = /left|right/.test(anchor), vertical = /top|bottom/.test(anchor);
  const nw = horizontal ? Math.max(a.style.fontSize * unit + size.pad * 2, w) : a.props.w ?? size.w;
  let next: Annotation = { ...a, x: at.x, y: at.y, props: { ...a.props, w: nw, h: vertical ? Math.max(0, h) : a.props.h } };
  const nh = layoutText(next, unit).h;
  if (vertical) next = { ...next, props: { ...next.props, h: nh } };
  const origin = annotationTransform(next).point({
    x: anchor.includes('left') ? w - nw : 0,
    y: anchor.includes('top') ? h - nh : 0,
  });
  return { ...next, x: origin.x, y: origin.y };
}
