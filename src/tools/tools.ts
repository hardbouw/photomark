import type { AnnotationType, Style } from '../doc/model';

export type ToolId = 'select' | 'crop' | AnnotationType;

export type ToolDef = { id: ToolId; key: string; label: string; icon: string; hint: string };

export const TOOLS: ToolDef[] = [
  { id: 'select', key: 'v', label: 'Select', icon: '⬚', hint: 'Click to select · Shift adds · drag empty space to marquee · arrows nudge' },
  { id: 'crop', key: 'c', label: 'Crop', icon: '⌗', hint: 'Drag the handles · Enter applies · Esc cancels' },
  { id: 'arrow', key: 'a', label: 'Arrow', icon: '↗', hint: 'Drag to draw · Shift snaps to 45°' },
  { id: 'line', key: 'l', label: 'Line', icon: '╱', hint: 'Drag to draw · Shift snaps to 45°' },
  { id: 'rect', key: 'r', label: 'Rectangle', icon: '▭', hint: 'Drag to draw · Shift = square' },
  { id: 'ellipse', key: 'e', label: 'Ellipse', icon: '◯', hint: 'Drag to draw · Shift = circle' },
  { id: 'text', key: 't', label: 'Text', icon: 'T', hint: 'Click to place text · double-click text to edit · ⌘↩ or Esc to finish' },
  { id: 'pen', key: 'p', label: 'Pen', icon: '✎', hint: 'Draw freehand' },
  { id: 'highlighter', key: 'h', label: 'Highlighter', icon: '▐', hint: 'Draw · Shift for a straight line' },
  { id: 'step', key: 'n', label: 'Step number', icon: '①', hint: 'Click to place the next number' },
  { id: 'callout', key: 'k', label: 'Callout', icon: '💬', hint: 'Press at the point of interest, drag to place the box' },
  { id: 'blur', key: 'b', label: 'Blur', icon: '◌', hint: 'Drag over the area to blur' },
  { id: 'pixelate', key: 'x', label: 'Pixelate', icon: '▦', hint: 'Drag over the area to pixelate' },
  { id: 'redact', key: 'd', label: 'Redact', icon: '■', hint: 'Drag over the area to cover' },
];

export const toolDef = (id: ToolId) => TOOLS.find((t) => t.id === id)!;

export const PALETTE = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#007aff', '#af52de', '#000000', '#ffffff'];

const FONT = '-apple-system, "SF Pro Text", "Helvetica Neue", Helvetica, Arial, sans-serif';

const base: Style = {
  stroke: '#ff3b30',
  fill: null,
  strokeWidth: 4,
  opacity: 1,
  fontSize: 24,
  fontFamily: FONT,
  textBg: false,
  cornerRadius: 0,
  blurStrength: 20,
  pixelSize: 20,
};

export const DEFAULT_STYLES: Record<AnnotationType, Style> = {
  arrow: { ...base },
  line: { ...base },
  rect: { ...base },
  ellipse: { ...base },
  text: { ...base, fill: '#ffffff' },
  pen: { ...base },
  highlighter: { ...base, stroke: '#ffcc00', strokeWidth: 18, opacity: 0.5 },
  step: { ...base, fontSize: 20 },
  callout: { ...base, strokeWidth: 3, fill: '#ffffff', fontSize: 18, cornerRadius: 8 },
  blur: { ...base },
  pixelate: { ...base },
  redact: { ...base, stroke: '#000000' },
};

/** Which style controls a tool uses. */
export const STYLE_FIELDS: Record<AnnotationType, (keyof Style)[]> = {
  arrow: ['stroke', 'strokeWidth', 'opacity'],
  line: ['stroke', 'strokeWidth', 'opacity'],
  rect: ['stroke', 'strokeWidth', 'fill', 'cornerRadius', 'opacity'],
  ellipse: ['stroke', 'strokeWidth', 'fill', 'opacity'],
  text: ['stroke', 'fontSize', 'textBg', 'fill', 'opacity'],
  pen: ['stroke', 'strokeWidth', 'opacity'],
  highlighter: ['stroke', 'strokeWidth', 'opacity'],
  step: ['stroke', 'fontSize', 'opacity'],
  callout: ['stroke', 'strokeWidth', 'fill', 'fontSize', 'cornerRadius', 'opacity'],
  blur: ['blurStrength'],
  pixelate: ['pixelSize'],
  redact: ['stroke'],
};

const KEY = 'photomark.toolStyles.v1';

export function loadToolStyles(): Record<AnnotationType, Style> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const out = { ...DEFAULT_STYLES };
    for (const k of Object.keys(out) as AnnotationType[]) {
      if (saved[k]) out[k] = { ...DEFAULT_STYLES[k], ...saved[k], fontFamily: FONT };
    }
    return out;
  } catch {
    return { ...DEFAULT_STYLES };
  }
}

export function saveToolStyles(styles: Record<AnnotationType, Style>) {
  localStorage.setItem(KEY, JSON.stringify(styles));
}

/** Black or white, whichever reads better on the given colour. */
export function contrastColor(hex: string | null | undefined): string {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return '#000000';
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#000000' : '#ffffff';
}
