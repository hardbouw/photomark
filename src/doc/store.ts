import { create } from 'zustand';
import {
  type Annotation, type AnnotationType, type Doc, type Rect, type Snapshot, type Style, type Transforms,
  emptyTransforms, outputSize,
} from './model';
import { History } from './history';
import { type ToolId, loadToolStyles, saveToolStyles } from '../tools/tools';

export const history = new History();

export type DialogKind = 'export' | 'resize' | null;

type State = {
  doc: Doc | null;
  transforms: Transforms;
  annotations: Annotation[];
  selection: string[];
  tool: ToolId;
  toolStyles: Record<AnnotationType, Style>;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  zoom: number;
  pan: { x: number; y: number };
  viewport: { w: number; h: number };
  cropDraft: Rect | null; // non-null while the crop tool is active
  cropRatio: string;
  editingTextId: string | null;
  stepSeq: number;
  savePath: string | null;
  dialog: DialogKind;
  toast: string | null;
};

type Actions = {
  setDoc: (doc: Doc) => void;
  closeDoc: () => void;
  /** coalesce: repeated commits with the same key within a short time form one undo step (sliders). */
  commit: (fn: (s: Snapshot) => Snapshot, coalesce?: string) => void;
  addAnnotation: (a: Annotation) => void;
  updateAnnotations: (ids: string[], fn: (a: Annotation) => Annotation, coalesce?: string) => void;
  removeAnnotations: (ids: string[]) => void;
  undo: () => void;
  redo: () => void;
  setTool: (t: ToolId) => void;
  setStyle: (patch: Partial<Style>) => void;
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
  markSaved: (path?: string | null) => void;
  setDialog: (d: DialogKind) => void;
  showToast: (msg: string) => void;
};

export type Store = State & Actions;

const snap = (s: State): Snapshot => ({ transforms: s.transforms, annotations: s.annotations });

/** Transforms used for on-screen display (no crop while the crop tool is active). */
export const displayTransforms = (s: State): Transforms =>
  s.cropDraft ? { ...s.transforms, crop: null } : s.transforms;

let toastTimer: number | undefined;
let lastCoalesce: { key: string; at: number } | null = null;
/** State at the last load/export/copy. Undo restores the same objects, so identity tells if anything changed. */
let clean: Snapshot | null = null;
const isDirty = (x: Snapshot) => !clean || x.transforms !== clean.transforms || x.annotations !== clean.annotations;

export const useStore = create<Store>((set, get) => ({
  doc: null,
  transforms: emptyTransforms(),
  annotations: [],
  selection: [],
  tool: 'select',
  toolStyles: loadToolStyles(),
  dirty: false,
  canUndo: false,
  canRedo: false,
  zoom: 1,
  pan: { x: 0, y: 0 },
  viewport: { w: 800, h: 600 },
  cropDraft: null,
  cropRatio: 'free',
  editingTextId: null,
  stepSeq: 1,
  savePath: null,
  dialog: null,
  toast: null,

  setDoc: (doc) => {
    history.clear();
    set({
      doc, transforms: emptyTransforms(), annotations: [], selection: [], dirty: false,
      canUndo: false, canRedo: false, cropDraft: null, editingTextId: null, stepSeq: 1,
      savePath: null, tool: get().tool === 'crop' ? 'select' : get().tool,
    });
    clean = snap(get());
    get().fit();
  },

  closeDoc: () => {
    history.clear();
    set({ doc: null, annotations: [], transforms: emptyTransforms(), selection: [], dirty: false,
      canUndo: false, canRedo: false, cropDraft: null, editingTextId: null, savePath: null });
  },

  commit: (fn, coalesce) => {
    const s = get();
    const before = snap(s);
    const after = fn(before);
    if (after.transforms === before.transforms && after.annotations === before.annotations) return;
    const now = performance.now();
    const merge = coalesce && lastCoalesce?.key === coalesce && now - lastCoalesce.at < 1000 && history.canUndo;
    if (!merge) history.record(before);
    lastCoalesce = coalesce ? { key: coalesce, at: now } : null;
    const ids = new Set(after.annotations.map((a) => a.id));
    set({ ...after, dirty: isDirty(after), canUndo: history.canUndo, canRedo: history.canRedo,
      selection: s.selection.filter((id) => ids.has(id)) });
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
    set({ ...prev, dirty: isDirty(prev), canUndo: history.canUndo, canRedo: history.canRedo, selection: [], cropDraft: null });
    if (prev.transforms !== s.transforms) get().fit();
  },

  redo: () => {
    const s = get();
    const next = history.redo(snap(s));
    if (!next) return;
    set({ ...next, dirty: isDirty(next), canUndo: history.canUndo, canRedo: history.canRedo, selection: [], cropDraft: null });
    if (next.transforms !== s.transforms) get().fit();
  },

  setTool: (tool) => {
    const s = get();
    if (s.tool === tool) return;
    if (tool === 'crop') {
      if (!s.doc) return;
      const crop = s.transforms.crop ?? { x: 0, y: 0, w: s.doc.naturalWidth, h: s.doc.naturalHeight };
      set({ tool, cropDraft: { ...crop }, selection: [], editingTextId: null });
      get().fit();
      return;
    }
    const wasCrop = !!s.cropDraft;
    set({ tool, cropDraft: null, selection: tool === 'select' ? s.selection : [] });
    if (wasCrop) get().fit();
  },

  setStyle: (patch) => {
    const s = get();
    const selected = s.annotations.filter((a) => s.selection.includes(a.id));
    if (selected.length) {
      const ids = selected.map((a) => a.id);
      get().updateAnnotations(ids, (a) => ({ ...a, style: { ...a.style, ...patch } }),
        `style:${Object.keys(patch).join(',')}:${ids.join(',')}`);
      // Remember as the last-used style for those tools as well.
      const styles = { ...s.toolStyles };
      for (const a of selected) styles[a.type] = { ...styles[a.type], ...patch };
      saveToolStyles(styles);
      set({ toolStyles: styles });
      return;
    }
    if (s.tool === 'select' || s.tool === 'crop') return;
    const styles = { ...s.toolStyles, [s.tool]: { ...s.toolStyles[s.tool], ...patch } };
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
    const pad = 32;
    const z = Math.min((s.viewport.w - pad * 2) / w, (s.viewport.h - pad * 2) / h, 1);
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
    clean = snap(s);
    return { dirty: false, savePath: path === undefined ? s.savePath : path };
  }),
  setDialog: (dialog) => set({ dialog }),
  showToast: (msg) => {
    window.clearTimeout(toastTimer);
    set({ toast: msg });
    toastTimer = window.setTimeout(() => set({ toast: null }), 2600);
  },
}));
