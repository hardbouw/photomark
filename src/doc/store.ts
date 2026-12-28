import { create } from 'zustand';
import {
  type Adjustments, type AlphaMask, type Annotation, type Doc, type Rect, type SelShape, type AnnotationType, type Snapshot, type Style, type Transforms,
  emptyTransforms, outputSize,
} from './model';
import { History } from './history';
import { styleWhole } from '../canvas/richText';
import { textSession } from '../canvas/textSession';
import {
  DEFAULT_PAINT_PREFS, type PaintPrefs, type StyleKey, type ToolId, loadPaintPrefs, loadToolStyles, savePaintPrefs, saveToolStyles, styleKeyFor,
} from '../tools/tools';

export const history = new History();

export type DialogKind = 'export' | 'resize' | 'colors' | 'new' | 'adjust' | 'canvas' | 'signature' | null;

/**
 * Paint-style pixel selection. An outline marks pixels; lifting it (move, nudge, rotate…) turns
 * the pixels into a floating 'patch' annotation and leaves a background-coloured 'area' behind.
 */
export type PixelSel =
  | { kind: 'outline'; sel: SelShape }
  | {
    kind: 'float'; id: string; source: HTMLCanvasElement;
    shaped?: boolean; // lifted from a free-form or inverted outline: transparent pixels lie outside it
    bg?: string | null; // colour its background was changed to
  };

type State = PaintPrefs & {
  doc: Doc | null;
  transforms: Transforms;
  annotations: Annotation[];
  mask: AlphaMask | null;
  matte: string | null;
  adjust: Adjustments | null;
  /** Margin (screen px) around the image when fitting it to the view. */
  fitPadding: number;
  fitFill: boolean; // fit may enlarge small images to fill the view (phone layout)
  wandSel: Uint8Array | null; // magic-wand selection at mask resolution (1 = selected)
  selection: string[];
  tool: ToolId;
  toolStyles: Record<StyleKey, Style>;
  pixelSel: PixelSel | null;
  activeSlot: 1 | 2; // which of Colour 1 / Colour 2 the palette sets
  prevTool: ToolId; // tool to return to after the colour picker
  pointer: { x: number; y: number } | null; // output px under the mouse
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  zoom: number;
  pan: { x: number; y: number };
  viewport: { w: number; h: number };
  cropDraft: Rect | null; // non-null while the crop tool is active
  cropRatio: string;
  editingTextId: string | null;
  /** Formatting at the caret or of the highlighted letters while text is being edited. */
  textFmt: { type: AnnotationType; style: Style } | null;
  stepSeq: number;
  savePath: string | null; // last exported image
  isProject: boolean; // opened from or saved as a project: Save then writes the project
  projectPath: string | null; // its file (null in a browser, which can only download it)
  dialog: DialogKind;
  toast: string | null;
};

type Actions = {
  setDoc: (doc: Doc, project?: { snap: Snapshot; stepSeq: number; path: string | null }) => void;
  closeDoc: () => void;
  /** coalesce: repeated commits with the same key within a short time form one undo step (sliders). */
  commit: (fn: (s: Snapshot) => Snapshot, coalesce?: string, mergeAlways?: boolean) => void;
  addAnnotation: (a: Annotation) => void;
  updateAnnotations: (ids: string[], fn: (a: Annotation) => Annotation, coalesce?: string) => void;
  removeAnnotations: (ids: string[]) => void;
  undo: () => void;
  redo: () => void;
  setTool: (t: ToolId) => void;
  setStyle: (patch: Partial<Style>) => void;
  /** Makes a style the starting point for new objects of this type. */
  rememberStyle: (type: StyleKey, patch: Partial<Style>) => void;
  setSelection: (ids: string[]) => void;
  setViewport: (w: number, h: number) => void;
  setView: (zoom: number, pan: { x: number; y: number }) => void;
  zoomAt: (zoom: number, anchor?: { x: number; y: number }) => void;
  fit: () => void;
  setCropDraft: (r: Rect | null) => void;
  setCropRatio: (r: string) => void;
  applyCrop: () => void;
  cancelCrop: () => void;
  setEditingText: (id: string | null) => void;
  nextStepSeq: () => number;
  /** After an export or copy. A project keeps its unsaved changes: only saving the project itself clears them. */
  markSaved: (path?: string | null) => void;
  /** `saved` is the state that was written; edits made while writing stay unsaved. */
  markProjectSaved: (saved: Snapshot, path: string | null) => void;
  setDialog: (d: DialogKind) => void;
  showToast: (msg: string) => void;
  setPixelSel: (p: PixelSel | null) => void;
  setPaintPrefs: (p: Partial<PaintPrefs>) => void;
  setActiveSlot: (n: 1 | 2) => void;
  setPointer: (p: { x: number; y: number } | null) => void;
  setWandSel: (sel: Uint8Array | null) => void;
};

export type Store = State & Actions;

const snap = (s: State): Snapshot => ({ transforms: s.transforms, annotations: s.annotations, mask: s.mask, matte: s.matte, adjust: s.adjust });

/** Transforms used for on-screen display (no crop while the crop tool is active). */
export const displayTransforms = (s: State): Transforms =>
  s.cropDraft ? { ...s.transforms, crop: null } : s.transforms;

let toastTimer: number | undefined;
let lastCoalesce: { key: string; at: number } | null = null;
/** State at the last load/export/copy. Undo restores the same objects, so identity tells if anything changed. */
let clean: Snapshot | null = null;
const isDirty = (x: Snapshot) => !clean || x.transforms !== clean.transforms || x.annotations !== clean.annotations
  || x.mask !== clean.mask || x.matte !== clean.matte || x.adjust !== clean.adjust;

export const useStore = create<Store>((set, get) => ({
  doc: null,
  transforms: emptyTransforms(),
  annotations: [],
  mask: null,
  matte: null,
  adjust: null,
  fitPadding: 32,
  fitFill: false,
  wandSel: null,
  selection: [],
  tool: 'select',
  toolStyles: loadToolStyles(),
  pixelSel: null,
  ...loadPaintPrefs(),
  activeSlot: 1,
  prevTool: 'select',
  pointer: null,
  dirty: false,
  canUndo: false,
  canRedo: false,
  zoom: 1,
  pan: { x: 0, y: 0 },
  viewport: { w: 800, h: 600 },
  cropDraft: null,
  cropRatio: 'free',
  editingTextId: null,
  textFmt: null,
  stepSeq: 1,
  savePath: null,
  isProject: false,
  projectPath: null,
  dialog: null,
  toast: null,

  setDoc: (doc, project) => {
    history.clear();
    set({
      doc, transforms: emptyTransforms(), annotations: [], mask: null, matte: null, adjust: null, wandSel: null, selection: [], dirty: false,
      canUndo: false, canRedo: false, cropDraft: null, editingTextId: null, stepSeq: 1, pixelSel: null,
      savePath: null, isProject: !!project, projectPath: project?.path ?? null,
      tool: project || get().tool === 'crop' ? 'select' : get().tool,
      ...(project && { ...project.snap, stepSeq: project.stepSeq }),
    });
    clean = snap(get());
    get().fit();
  },

  closeDoc: () => {
    history.clear();
    set({ doc: null, annotations: [], mask: null, matte: null, adjust: null, wandSel: null, transforms: emptyTransforms(), selection: [], dirty: false,
      canUndo: false, canRedo: false, cropDraft: null, editingTextId: null, savePath: null, isProject: false, projectPath: null, pixelSel: null });
  },

  commit: (fn, coalesce, mergeAlways) => {
    const s = get();
    const before = snap(s);
    const after = fn(before);
    if (after.transforms === before.transforms && after.annotations === before.annotations
      && after.mask === before.mask && after.matte === before.matte && after.adjust === before.adjust) return;
    const now = performance.now();
    const merge = coalesce && lastCoalesce?.key === coalesce && (mergeAlways || now - lastCoalesce.at < 1000) && history.canUndo;
    if (!merge) history.record(before);
    lastCoalesce = coalesce ? { key: coalesce, at: now } : null;
    const ids = new Set(after.annotations.map((a) => a.id));
    const ps = s.pixelSel;
    set({ ...after, dirty: isDirty(after), canUndo: history.canUndo, canRedo: history.canRedo,
      selection: s.selection.filter((id) => ids.has(id)),
      pixelSel: ps?.kind === 'float' && !ids.has(ps.id) ? null : ps });
  },

  addAnnotation: (a) => get().commit((s) => ({ ...s, annotations: [...s.annotations, a] })),

  updateAnnotations: (ids, fn, coalesce) => {
    const set_ = new Set(ids);
    let changed = false;
    get().commit((s) => {
      const annotations = s.annotations.map((a) => {
        if (!set_.has(a.id)) return a;
        const n = fn(a);
        if (n !== a) changed = true;
        return n;
      });
      return changed ? { ...s, annotations } : s;
    }, coalesce);
  },

  removeAnnotations: (ids) => {
    if (!ids.length) return;
    const set_ = new Set(ids);
    get().commit((s) => ({ ...s, annotations: s.annotations.filter((a) => !set_.has(a.id)) }));
    set({ selection: get().selection.filter((id) => !set_.has(id)) });
  },

  undo: () => {
    const s = get();
    const prev = history.undo(snap(s));
    if (!prev) return;
    set({ ...prev, dirty: isDirty(prev), canUndo: history.canUndo, canRedo: history.canRedo, selection: [], cropDraft: null, pixelSel: null });
    if (prev.transforms !== s.transforms) get().fit();
  },

  redo: () => {
    const s = get();
    const next = history.redo(snap(s));
    if (!next) return;
    set({ ...next, dirty: isDirty(next), canUndo: history.canUndo, canRedo: history.canRedo, selection: [], cropDraft: null, pixelSel: null });
    if (next.transforms !== s.transforms) get().fit();
  },

  setTool: (tool) => {
    const s = get();
    if (s.tool === tool) return;
    const prevTool = tool === 'picker' ? s.tool : s.prevTool;
    if (tool === 'crop') {
      if (!s.doc) return;
      const crop = s.transforms.crop ?? { x: 0, y: 0, w: s.doc.naturalWidth, h: s.doc.naturalHeight };
      set({ tool, prevTool, cropDraft: { ...crop }, selection: [], editingTextId: null, pixelSel: null });
      get().fit();
      return;
    }
    const wasCrop = !!s.cropDraft;
    set({ tool, prevTool, cropDraft: null, selection: tool === 'select' ? s.selection : [], pixelSel: null });
    if (wasCrop) get().fit();
  },

  rememberStyle: (type, patch) => {
    const toolStyles = { ...get().toolStyles, [type]: { ...get().toolStyles[type], ...patch } };
    saveToolStyles(toolStyles);
    set({ toolStyles });
  },

  setStyle: (patch) => {
    if (textSession.current) return textSession.current.apply(patch);
    const s = get();
    const selected = s.annotations.filter((a) => s.selection.includes(a.id));
    if (selected.length) {
      const ids = selected.map((a) => a.id);
      get().updateAnnotations(ids, (a) => styleWhole(a, patch),
        `style:${Object.keys(patch).join(',')}:${ids.join(',')}`);
      // Remember as the last-used style for those tools as well.
      const styles = { ...s.toolStyles };
      for (const a of selected) styles[a.type] = { ...styles[a.type], ...patch };
      saveToolStyles(styles);
      set({ toolStyles: styles });
      return;
    }
    const key = styleKeyFor(s.tool);
    if (!key) return;
    const styles = { ...s.toolStyles, [key]: { ...s.toolStyles[key], ...patch } };
    saveToolStyles(styles);
    set({ toolStyles: styles });
  },

  setSelection: (ids) => set({ selection: ids }),

  setViewport: (w, h) => {
    const first = get().viewport.w === 800 && get().viewport.h === 600;
    set({ viewport: { w, h } });
    if (first) get().fit();
  },

  setView: (zoom, pan) => set({ zoom, pan }),

  zoomAt: (zoom, anchor) => {
    const s = get();
    const z = Math.min(32, Math.max(0.02, zoom));
    const a = anchor ?? { x: s.viewport.w / 2, y: s.viewport.h / 2 };
    const wx = (a.x - s.pan.x) / s.zoom;
    const wy = (a.y - s.pan.y) / s.zoom;
    set({ zoom: z, pan: { x: a.x - wx * z, y: a.y - wy * z } });
  },

  fit: () => {
    const s = get();
    if (!s.doc) return;
    const { w, h } = outputSize(s.doc, displayTransforms(s));
    const pad = s.fitPadding;
    const z = Math.min((s.viewport.w - pad * 2) / w, (s.viewport.h - pad * 2) / h, s.fitFill ? Infinity : 1);
    const zoom = Math.max(0.02, z);
    set({ zoom, pan: { x: (s.viewport.w - w * zoom) / 2, y: (s.viewport.h - h * zoom) / 2 } });
  },

  setCropDraft: (r) => set({ cropDraft: r }),
  setCropRatio: (r) => set({ cropRatio: r }),

  applyCrop: () => {
    const s = get();
    if (!s.cropDraft || !s.doc) return;
    const d = s.cropDraft;
    const x = Math.max(0, Math.round(d.x));
    const y = Math.max(0, Math.round(d.y));
    const r = {
      x, y,
      w: Math.min(s.doc.naturalWidth - x, Math.round(d.w)),
      h: Math.min(s.doc.naturalHeight - y, Math.round(d.h)),
    };
    const full = r.x === 0 && r.y === 0 && r.w === s.doc.naturalWidth && r.h === s.doc.naturalHeight;
    const crop = full ? null : r;
    const old = s.transforms.crop;
    const same = (crop === null && old === null) ||
      (crop && old && crop.x === old.x && crop.y === old.y && crop.w === old.w && crop.h === old.h);
    set({ cropDraft: null, tool: 'select' });
    if (!same) get().commit((sn) => ({ ...sn, transforms: { ...sn.transforms, crop, resize: null } }));
    get().fit();
  },

  cancelCrop: () => {
    set({ cropDraft: null, tool: 'select' });
    get().fit();
  },

  setEditingText: (id) => set({ editingTextId: id }),

  nextStepSeq: () => {
    const n = get().stepSeq;
    set({ stepSeq: n + 1 });
    return n;
  },

  markSaved: (path) => set((s) => {
    const savePath = path === undefined ? s.savePath : path;
    if (s.isProject) return { savePath };
    clean = snap(s);
    return { dirty: false, savePath };
  }),
  markProjectSaved: (saved, path) => set((s) => {
    clean = saved;
    return { isProject: true, projectPath: path, dirty: isDirty(snap(s)) };
  }),
  setDialog: (dialog) => set({ dialog }),
  setPixelSel: (pixelSel) => set({ pixelSel }),
  setPaintPrefs: (p) => {
    set(p);
    const s = get();
    const out = {} as Record<string, unknown>;
    for (const k of Object.keys(DEFAULT_PAINT_PREFS)) out[k] = s[k as keyof PaintPrefs];
    savePaintPrefs(out as PaintPrefs);
  },
  setActiveSlot: (activeSlot) => set({ activeSlot }),
  setPointer: (pointer) => set({ pointer }),
  setWandSel: (wandSel) => set({ wandSel }),
  showToast: (msg) => {
    window.clearTimeout(toastTimer);
    set({ toast: msg });
    toastTimer = window.setTimeout(() => set({ toast: null }), 2600);
  },
}));
