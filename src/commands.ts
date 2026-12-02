import { ask } from '@tauri-apps/plugin-dialog';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { type Annotation, type Rotation, newId, outputSize } from './doc/model';
import { useStore } from './doc/store';
import { openDialog, pasteFromClipboard } from './io/import';
import { copyResult, quickSave } from './io/export';
import { isTauri } from './io/native';
import { TOOLS } from './tools/tools';

export type CommandId =
  | 'open' | 'paste-image' | 'save' | 'save-as' | 'copy-result' | 'close-image' | 'quit'
  | 'undo' | 'redo' | 'duplicate' | 'delete' | 'bring-forward' | 'send-backward' | 'select-all'
  | 'crop' | 'resize' | 'rotate-left' | 'rotate-right' | 'flip-h' | 'flip-v'
  | 'zoom-fit' | 'zoom-100' | 'zoom-in' | 'zoom-out';

const st = () => useStore.getState();

const isTyping = () => {
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
};

export async function confirmDiscard(action: string): Promise<boolean> {
  if (!st().dirty) return true;
  const msg = `You have changes that have not been exported. ${action} anyway?`;
  if (isTauri()) return ask(msg, { title: 'PhotoMark', kind: 'warning', okLabel: action, cancelLabel: 'Cancel' });
  return window.confirm(msg);
}

function rotate(delta: 90 | -90) {
  const s = st();
  if (!s.doc) return;
  s.commit((sn) => {
    const t = sn.transforms;
    const rotation = (((t.rotation + delta) % 360) + 360) % 360 as Rotation;
    const resize = t.resize ? { w: t.resize.h, h: t.resize.w } : null;
    return { ...sn, transforms: { ...t, rotation, resize } };
  });
  s.fit();
}

/** Flip in screen space: S(-1,1)·R(θ) = R(-θ)·S(-1,1), so θ → -θ and the flag toggles. */
function flip(axis: 'h' | 'v') {
  const s = st();
  if (!s.doc) return;
  s.commit((sn) => {
    const t = sn.transforms;
    const rotation = ((360 - t.rotation) % 360) as Rotation;
    return { ...sn, transforms: { ...t, rotation, flipH: axis === 'h' ? !t.flipH : t.flipH, flipV: axis === 'v' ? !t.flipV : t.flipV } };
  });
}

function reorder(dir: 1 | -1) {
  const s = st();
  const sel = new Set(s.selection);
  if (!sel.size) return;
  s.commit((sn) => {
    const arr = [...sn.annotations];
    const idx = arr.map((a, i) => (sel.has(a.id) ? i : -1)).filter((i) => i >= 0);
    const order = dir === 1 ? idx.reverse() : idx;
    let moved = false;
    for (const i of order) {
      const j = i + dir;
      if (j < 0 || j >= arr.length || sel.has(arr[j].id)) continue;
      [arr[i], arr[j]] = [arr[j], arr[i]];
      moved = true;
    }
    return moved ? { ...sn, annotations: arr } : sn;
  });
}

function duplicate() {
  const s = st();
  if (!s.doc || !s.selection.length) return;
  const d = 16 * s.doc.unit;
  const copies: Annotation[] = s.annotations
    .filter((a) => s.selection.includes(a.id))
    .map((a) => ({
      ...structuredClone(a),
      id: newId(),
      x: a.x + d,
      y: a.y + d,
      props: a.type === 'step' ? { ...a.props, seq: s.nextStepSeq() } : structuredClone(a.props),
    }));
  s.commit((sn) => ({ ...sn, annotations: [...sn.annotations, ...copies] }));
  s.setSelection(copies.map((c) => c.id));
}

export function nudge(dx: number, dy: number) {
  const s = st();
  if (!s.doc || !s.selection.length) return;
  // Step is in output px. Content = R(θ)·S(f), so the doc-space step is S(f)·R(-θ)·step.
  const t = s.transforms;
  const rad = (-t.rotation * Math.PI) / 180;
  const fx = t.flipH ? -1 : 1, fy = t.flipV ? -1 : 1;
  const sx = Math.cos(rad) * dx - Math.sin(rad) * dy;
  const sy = Math.sin(rad) * dx + Math.cos(rad) * dy;
  s.updateAnnotations(s.selection, (a) => ({ ...a, x: a.x + sx * fx, y: a.y + sy * fy }));
}

export async function run(cmd: CommandId) {
  const s = st();
  switch (cmd) {
    case 'open':
      return openDialog();
    case 'paste-image':
      return pasteFromClipboard();
    case 'save':
      return s.doc && quickSave();
    case 'save-as':
      return s.doc && s.setDialog('export');
    case 'copy-result':
      return s.doc && copyResult();
    case 'close-image':
      if (s.doc && (await confirmDiscard('Close'))) s.closeDoc();
      return;
    case 'quit':
      if (await confirmDiscard('Quit')) {
        useStore.setState({ dirty: false });
        if (isTauri()) await getCurrentWindow().destroy();
      }
      return;
    case 'undo':
      if (isTyping()) return document.execCommand('undo');
      return s.undo();
    case 'redo':
      if (isTyping()) return document.execCommand('redo');
      return s.redo();
    case 'select-all':
      if (isTyping()) return document.execCommand('selectAll');
      useStore.setState({ tool: 'select', cropDraft: null });
      return s.setSelection(s.annotations.map((a) => a.id));
    case 'duplicate':
      return duplicate();
    case 'delete':
      if (isTyping()) return;
      return s.removeAnnotations(s.selection);
    case 'bring-forward':
      return reorder(1);
    case 'send-backward':
      return reorder(-1);
    case 'crop':
      return s.setTool('crop');
    case 'resize':
      return s.doc && s.setDialog('resize');
    case 'rotate-left':
      return rotate(-90);
    case 'rotate-right':
      return rotate(90);
    case 'flip-h':
      return flip('h');
    case 'flip-v':
      return flip('v');
    case 'zoom-fit':
      return s.fit();
    case 'zoom-100':
      return s.zoomAt(1);
    case 'zoom-in':
      return s.zoomAt(s.zoom * 1.25);
    case 'zoom-out':
      return s.zoomAt(s.zoom / 1.25);
  }
}

/** Keys that are not on the native menu (and every shortcut when running in a plain browser). */
export function handleKeyDown(e: KeyboardEvent) {
  if (isTyping()) return;
  const s = st();
  const mod = e.metaKey || e.ctrlKey;

  if (mod) {
    if (isTauri()) return; // the native menu owns ⌘ shortcuts
    const k = e.key.toLowerCase();
    const map: Record<string, CommandId> = {
      o: 'open', s: e.shiftKey ? 'save-as' : 'save', z: e.shiftKey ? 'redo' : 'undo', d: 'duplicate',
      ']': 'bring-forward', '[': 'send-backward', '0': 'zoom-fit', '1': 'zoom-100', '=': 'zoom-in', '+': 'zoom-in', '-': 'zoom-out',
      a: 'select-all',
    };
    if (k === 'c' && e.shiftKey) {
      e.preventDefault();
      run('copy-result');
      return;
    }
    if (map[k]) {
      e.preventDefault();
      run(map[k]);
    }
    return;
  }

  if (!s.doc) return;

  if (e.key === 'Escape') {
    if (s.cropDraft) s.cancelCrop();
    else s.setSelection([]);
    return;
  }
  if (e.key === 'Enter' && s.cropDraft) {
    e.preventDefault();
    s.applyCrop();
    return;
  }
  if (e.key === 'Backspace' || e.key === 'Delete') {
    e.preventDefault();
    s.removeAnnotations(s.selection);
    return;
  }
  const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[e.key] && s.selection.length) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    nudge(arrows[e.key][0] * step, arrows[e.key][1] * step);
    return;
  }
  if (e.altKey || e.shiftKey) return;
  const tool = TOOLS.find((t) => t.key === e.key.toLowerCase());
  if (tool) {
    e.preventDefault();
    s.setTool(tool.id);
  }
}

export function outputLabel() {
  const s = st();
  if (!s.doc) return '';
  const o = outputSize(s.doc, s.transforms);
  return `${o.w}×${o.h}`;
}
