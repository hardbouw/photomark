import type { AnnotationType, BrushKind, ShapeKind, Style } from '../doc/model';
import type { FormKind } from './form';
import { K } from '../ui/keys';

/** Tools that create bitmaps or act on pixels rather than drawing one annotation of their own type. */
export type PixelToolId = 'rect-select' | 'free-select' | 'bucket' | 'picker' | 'wand' | 'mask-eraser';
export type ToolId = 'select' | 'crop' | 'magnifier' | 'pencil' | 'form' | PixelToolId | Exclude<AnnotationType, 'patch' | 'area'>;
/** Keys of the remembered per-tool styles. */
export type StyleKey = AnnotationType | 'bucket' | 'pencil';

export const isSelectTool = (t: ToolId) => t === 'rect-select' || t === 'free-select';

/** The style a tool draws with, if it has one. */
export function styleKeyFor(t: ToolId): StyleKey | null {
  if (t === 'select' || t === 'crop' || t === 'rect-select' || t === 'free-select' || t === 'picker' || t === 'magnifier'
    || t === 'wand' || t === 'mask-eraser') return null;
  if (t === 'form') return 'text'; // stamps are text: colour, font and size follow the Text style
  return t;
}

export type ToolDef = { id: ToolId; key: string; label: string; icon: string; hint: string };

export const TOOLS: ToolDef[] = [
  { id: 'rect-select', key: 's', label: 'Rectangular selection', icon: '⬚', hint: K('Drag to select pixels · drag inside to move · ⌥-drag copies · ⌫ deletes · ⌘C/⌘X/⌘V · Esc deselects') },
  { id: 'free-select', key: 'f', label: 'Free-form selection', icon: '◌', hint: K('Draw around pixels to select · drag inside to move · ⌥-drag copies · ⌫ deletes · Esc deselects') },
  { id: 'select', key: 'v', label: 'Move objects', icon: '⬚', hint: 'Click an object to select · Shift adds · drag empty space to marquee · arrows nudge' },
  { id: 'crop', key: 'c', label: 'Crop', icon: '⌗', hint: 'Drag the handles · Enter applies · Esc cancels' },
  { id: 'arrow', key: 'a', label: 'Arrow', icon: '↗', hint: 'Drag to draw · Shift snaps to 45°' },
  { id: 'line', key: 'l', label: 'Line', icon: '╱', hint: 'Drag to draw · Shift snaps to 45°' },
  { id: 'rect', key: 'r', label: 'Rectangle', icon: '▭', hint: 'Drag to draw · Shift = square' },
  { id: 'ellipse', key: 'e', label: 'Ellipse', icon: '◯', hint: 'Drag to draw · Shift = circle' },
  { id: 'text', key: 't', label: 'Text', icon: 'T', hint: 'Click to type · drag for a text box · point at text for its handles · highlight letters to style them · Esc finishes' },
  { id: 'pen', key: 'p', label: 'Pen', icon: '✎', hint: 'Draw freehand' },
  { id: 'highlighter', key: 'h', label: 'Highlighter', icon: '▐', hint: 'Draw · Shift for a straight line' },
  { id: 'step', key: 'n', label: 'Step number', icon: '①', hint: 'Click to place the next number' },
  { id: 'callout', key: 'k', label: 'Callout', icon: '💬', hint: 'Press at the point of interest, drag to place the box' },
  { id: 'blur', key: 'b', label: 'Blur', icon: '◌', hint: 'Drag over the area to blur' },
  { id: 'pixelate', key: 'x', label: 'Pixelate', icon: '▦', hint: 'Drag over the area to pixelate' },
  { id: 'redact', key: 'd', label: 'Redact', icon: '■', hint: 'Drag over the area to cover' },
  { id: 'bucket', key: 'g', label: 'Fill with colour', icon: '🪣', hint: 'Click an area to fill it · Tolerance sets how similar the colours must be' },
  { id: 'eraser', key: 'q', label: 'Eraser', icon: '⌫', hint: 'Paint with the background colour (Colour 2)' },
  { id: 'picker', key: 'i', label: 'Colour picker', icon: '⊙', hint: 'Click to pick the drawing colour · right-click picks the background colour (Colour 2)' },
  { id: 'pencil', key: 'y', label: 'Pencil', icon: '✏', hint: 'Draw thin, hard-edged freehand lines' },
  { id: 'magnifier', key: 'z', label: 'Magnifier', icon: '🔍', hint: K('Click to zoom in · right-click or ⌥-click to zoom out') },
  { id: 'wand', key: 'w', label: 'Magic wand', icon: '✦', hint: K('Click to select similar connected colour · ⌥-click removes from the selection · ⌫ makes it transparent · Esc clears') },
  { id: 'mask-eraser', key: 'm', label: 'Transparency eraser', icon: '◍', hint: K('Drag to erase to transparency · ⌥-drag (or Restore) brings pixels back · [ ] change size') },
  { id: 'shape', key: 'u', label: 'Shape', icon: '△', hint: 'Drag to draw the shape · Shift keeps proportions' },
  { id: 'form', key: 'o', label: 'Fill in form', icon: '☑', hint: 'Tap a box or line to place a tick, cross, dot, date, text or your signature' },
];

export const SHAPES: { id: ShapeKind; label: string }[] = [
  { id: 'triangle', label: 'Triangle' },
  { id: 'right-triangle', label: 'Right triangle' },
  { id: 'diamond', label: 'Diamond' },
  { id: 'pentagon', label: 'Pentagon' },
  { id: 'hexagon', label: 'Hexagon' },
  { id: 'arrow-right', label: 'Right arrow' },
  { id: 'arrow-left', label: 'Left arrow' },
  { id: 'arrow-up', label: 'Up arrow' },
  { id: 'arrow-down', label: 'Down arrow' },
  { id: 'star4', label: 'Four-point star' },
  { id: 'star5', label: 'Five-point star' },
  { id: 'star6', label: 'Six-point star' },
  { id: 'heart', label: 'Heart' },
  { id: 'lightning', label: 'Lightning' },
  { id: 'cloud', label: 'Cloud' },
];

export const BRUSHES: { id: BrushKind; label: string }[] = [
  { id: 'brush', label: 'Brush' },
  { id: 'calligraphy', label: 'Calligraphy brush 1' },
  { id: 'calligraphy2', label: 'Calligraphy brush 2' },
  { id: 'airbrush', label: 'Airbrush' },
  { id: 'crayon', label: 'Crayon' },
];

/** Paint's Size menu, in nominal units. */
export const SIZES = [1, 2, 3, 5, 8, 12, 16, 24, 32];

export const FONTS: { label: string; css: string }[] = [
  { label: 'System', css: '-apple-system, "SF Pro Text", "Helvetica Neue", Helvetica, Arial, sans-serif' },
  { label: 'Helvetica', css: 'Helvetica, Arial, sans-serif' },
  { label: 'Arial', css: 'Arial, Helvetica, sans-serif' },
  { label: 'Verdana', css: 'Verdana, sans-serif' },
  { label: 'Avenir', css: 'Avenir, "Avenir Next", sans-serif' },
  { label: 'Futura', css: 'Futura, sans-serif' },
  { label: 'Georgia', css: 'Georgia, serif' },
  { label: 'Times New Roman', css: '"Times New Roman", Times, serif' },
  { label: 'Courier New', css: '"Courier New", Courier, monospace' },
  { label: 'Menlo', css: 'Menlo, Monaco, monospace' },
  { label: 'Comic Sans MS', css: '"Comic Sans MS", "Comic Sans", cursive' },
  { label: 'Impact', css: 'Impact, sans-serif' },
  { label: 'Marker Felt', css: '"Marker Felt", fantasy' },
];
export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72, 96, 120];

export const toolDef = (id: ToolId) => TOOLS.find((t) => t.id === id)!;

/** Name of an annotation type in the panel. */
export function typeLabel(t: AnnotationType): string {
  if (t === 'patch') return 'Pixels';
  if (t === 'area') return 'Filled area';
  return toolDef(t).label;
}

/** Paint's two rows of colours. */
export const PALETTE = [
  '#000000', '#7f7f7f', '#880015', '#ed1c24', '#ff7f27', '#fff200', '#22b14c', '#00a2e8', '#3f48cc', '#a349a4',
  '#ffffff', '#c3c3c3', '#b97a57', '#ffaec9', '#ffc90e', '#efe4b0', '#b5e61d', '#99d9ea', '#7092be', '#c8bfe7',
];

export const FONT = '-apple-system, "SF Pro Text", "Helvetica Neue", Helvetica, Arial, sans-serif';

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
  tolerance: 15,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  align: 'left',
};

export const DEFAULT_STYLES: Record<StyleKey, Style> = {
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
  patch: { ...base },
  area: { ...base, stroke: '#ffffff' },
  eraser: { ...base, stroke: '#ffffff', strokeWidth: 16 },
  bucket: { ...base },
  shape: { ...base },
  pencil: { ...base, stroke: '#000000', strokeWidth: 1 },
};

/** Which style controls a tool uses. */
export const STYLE_FIELDS: Record<StyleKey, (keyof Style)[]> = {
  arrow: ['stroke', 'strokeWidth', 'opacity'],
  line: ['stroke', 'strokeWidth', 'opacity'],
  rect: ['stroke', 'strokeWidth', 'fill', 'cornerRadius', 'opacity'],
  ellipse: ['stroke', 'strokeWidth', 'fill', 'opacity'],
  text: ['stroke', 'fontFamily', 'fontSize', 'textBg', 'fill', 'opacity'],
  pen: ['stroke', 'strokeWidth', 'opacity'],
  highlighter: ['stroke', 'strokeWidth', 'opacity'],
  step: ['stroke', 'fontSize', 'opacity'],
  callout: ['stroke', 'strokeWidth', 'fill', 'fontSize', 'cornerRadius', 'opacity'],
  blur: ['blurStrength'],
  pixelate: ['pixelSize'],
  redact: ['stroke'],
  patch: ['opacity'],
  area: ['stroke'],
  eraser: ['stroke', 'strokeWidth'],
  bucket: ['stroke', 'tolerance'],
  shape: ['stroke', 'strokeWidth', 'fill', 'opacity'],
  pencil: ['stroke', 'strokeWidth'],
};

const KEY = 'photomark.toolStyles.v1';

export function loadToolStyles(): Record<StyleKey, Style> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    const out = { ...DEFAULT_STYLES };
    for (const k of Object.keys(out) as StyleKey[]) {
      if (saved[k]) out[k] = { ...DEFAULT_STYLES[k], ...saved[k] };
    }
    return out;
  } catch {
    return { ...DEFAULT_STYLES };
  }
}

export function saveToolStyles(styles: Record<StyleKey, Style>) {
  try {
    localStorage.setItem(KEY, JSON.stringify(styles));
  } catch {
    /* storage unavailable */
  }
}

const PAINT_KEY = 'photomark.paint.v1';
export type PaintPrefs = {
  bgColor: string; // Colour 2
  transparentSel: boolean;
  customColors: string[]; // Paint's third palette row, filled from Edit colours
  shapeKind: ShapeKind;
  brush: BrushKind;
  showGrid: boolean;
  showRulers: boolean;
  showStatus: boolean;
  // transparency tools (Image Preparer)
  removeTolerance: number;
  removeFeather: number;
  wandTolerance: number;
  eraserSize: number; // diameter, original px
  eraserHardness: number; // 0–1
  eraserShape: 'circle' | 'square';
  eraserRestore: boolean;
  formKind: FormKind;
};
export const DEFAULT_PAINT_PREFS: PaintPrefs = {
  bgColor: '#ffffff', transparentSel: false, customColors: [], shapeKind: 'triangle', brush: 'brush',
  showGrid: false, showRulers: false, showStatus: true,
  removeTolerance: 28, removeFeather: 2, wandTolerance: 28, eraserSize: 40, eraserHardness: 0.8,
  eraserShape: 'circle', eraserRestore: false, formKind: 'check',
};
export function loadPaintPrefs(): PaintPrefs {
  try {
    return { ...DEFAULT_PAINT_PREFS, ...JSON.parse(localStorage.getItem(PAINT_KEY) ?? '{}') };
  } catch {
    return { ...DEFAULT_PAINT_PREFS };
  }
}
export function savePaintPrefs(p: PaintPrefs) {
  try {
    localStorage.setItem(PAINT_KEY, JSON.stringify(p));
  } catch {
    /* storage unavailable */
  }
}

/** Black or white, whichever reads better on the given colour. */
export function contrastColor(hex: string | null | undefined): string {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return '#000000';
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#000000' : '#ffffff';
}
