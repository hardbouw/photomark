import { ask } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { type Annotation, type Rotation, newId, outputSize } from './doc/model';
import { useStore } from './doc/store';
import { openDialog, pasteFromClipboard } from './io/import';
import { copyResult, quickSave } from './io/export';
import { saveProject } from './io/project';
import { isTauri } from './io/native';
import { TOOLS } from './tools/tools';
import {
  copySelection, cropToSelection, cutSelection, deleteSelection, dropSelection, invertSelection,
  moveSelectionBy, pasteIntoImage, selectAllPixels, transformSelection,
} from './canvas/pixels';
import { clearTransparency, removeBackground, wandDelete } from './canvas/transparencyActions';
import { aiCutout } from './canvas/aiCutout';
import { textSession } from './canvas/textSession';
import { isAboutOpen, openAbout } from './ui/about';

export type CommandId =
  | 'open' | 'paste-image' | 'save' | 'save-as' | 'save-project' | 'save-project-as' | 'copy-result' | 'close-image' | 'quit'
  | 'undo' | 'redo' | 'duplicate' | 'delete' | 'bring-forward' | 'send-backward' | 'select-all'
  | 'cut' | 'copy' | 'paste' | 'invert-selection' | 'deselect' | 'crop-selection'
  | 'crop' | 'resize' | 'rotate-left' | 'rotate-right' | 'flip-h' | 'flip-v'
  | 'zoom-fit' | 'zoom-100' | 'zoom-in' | 'zoom-out'
  | 'new-image' | 'rotate-180' | 'toggle-grid' | 'toggle-rulers' | 'toggle-status' | 'fullscreen' | 'edit-colors'
  | 'remove-background' | 'clear-transparency' | 'ai-cutout' | 'adjust' | 'canvas-size' | 'about' | 'image-preparer';

const st = () => useStore.getState();

const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'range', 'color', 'button', 'submit', 'reset', 'file']);

/** True while keyboard input belongs to a text field (not a checkbox, slider or colour well). */
export function isTextEntry(el: Element | null = document.activeElement): boolean {
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(el.type);
  return !!(el as HTMLElement | null)?.isContentEditable;
}

const isTyping = () => isTextEntry();

export async function confirmDiscard(action: string): Promise<boolean> {
  if (!st().dirty) return true;
  const msg = st().isProject
    ? `This project has unsaved changes. ${action} anyway?`
    : `You have changes that have not been saved or exported. ${action} anyway?`;
  if (isTauri()) return ask(msg, { title: 'PhotoMark', kind: 'warning', okLabel: action, cancelLabel: 'Cancel' });
  return window.confirm(msg);
}

function rotate(delta: 90 | -90 | 180) {
  const s = st();
  if (!s.doc) return;
  if (s.pixelSel) {
    transformSelection(delta === -90 ? 'rotate-left' : 'rotate-right');
    if (delta === 180) transformSelection('rotate-right');
    return;
  }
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
  if (s.pixelSel) return transformSelection(axis === 'h' ? 'flip-h' : 'flip-v');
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
    .map((a) => {
      const { img, ...rest } = a.props; // canvases can't be cloned; they are immutable, so share them
      const props = { ...structuredClone(rest), img };
      return {
        ...a,
        style: { ...a.style },
        id: newId(),
        x: a.x + d,
        y: a.y + d,
        props: a.type === 'step' ? { ...props, seq: s.nextStepSeq() } : props,
      };
    });
  s.commit((sn) => ({ ...sn, annotations: [...sn.annotations, ...copies] }));
  s.setSelection(copies.map((c) => c.id));
}

export function nudge(dx: number, dy: number) {
  const s = st();
  if (!s.doc || (!s.selection.length && !s.pixelSel)) return;
  // Step is in output px. Content = R(θ)·S(f), so the doc-space step is S(f)·R(-θ)·step.
  const t = s.transforms;
  const rad = (-t.rotation * Math.PI) / 180;
  const fx = t.flipH ? -1 : 1, fy = t.flipV ? -1 : 1;
  const sx = (Math.cos(rad) * dx - Math.sin(rad) * dy) * fx;
  const sy = (Math.sin(rad) * dx + Math.cos(rad) * dy) * fy;
  if (s.pixelSel) return moveSelectionBy(sx, sy);
  s.updateAnnotations(s.selection, (a) => ({ ...a, x: a.x + sx, y: a.y + sy }));
}

const activeTyping = isTyping;

export async function run(cmd: CommandId) {
  const s = st();
  switch (cmd) {
    case 'open':
      return openDialog();
    case 'paste-image':
      return pasteFromClipboard();
    case 'save':
      return s.doc && (s.isProject ? saveProject() : quickSave());
    case 'save-project':
      return s.doc && saveProject();
    case 'save-project-as':
      return s.doc && saveProject(true);
    case 'save-as':
      return s.doc && s.setDialog('export');
    case 'copy-result':
      return s.doc && copyResult();
    case 'close-image':
      if (s.doc && (await confirmDiscard('Close'))) s.closeDoc();
      return;
    case 'quit':
      if (await confirmDiscard('Quit')) {
        if (isTauri() && !(await invoke<boolean>('quit_app', { force: false }))
          && (await ask('Image Preparer is still open. Work not exported there is lost. Quit anyway?', { title: 'PhotoMark', kind: 'warning', okLabel: 'Quit', cancelLabel: 'Cancel' }))) {
          await invoke('quit_app', { force: true });
        }
      }
      return;
    case 'undo':
      if (textSession.current) return textSession.current.undo();
      if (isTyping()) return document.execCommand('undo');
      return s.undo();
    case 'redo':
      if (textSession.current) return textSession.current.redo();
      if (isTyping()) return document.execCommand('redo');
      return s.redo();
    case 'select-all':
      if (isTyping()) return document.execCommand('selectAll');
      if (!s.doc) return;
      if (s.tool === 'select') return s.setSelection(s.annotations.map((a) => a.id));
      return selectAllPixels();
    case 'invert-selection':
      return s.doc && invertSelection();
    case 'deselect':
      dropSelection();
      return s.setSelection([]);
    case 'cut':
      if (activeTyping()) return document.execCommand('cut');
      return s.pixelSel ? cutSelection() : undefined;
    case 'copy':
      if (activeTyping()) return document.execCommand('copy');
      return s.pixelSel ? copySelection() : undefined;
    case 'paste':
      return s.doc ? pasteIntoImage() : pasteFromClipboard();
    case 'crop-selection':
      return s.pixelSel ? cropToSelection() : s.showToast('Select an area first (S or F).');
    case 'duplicate':
      return duplicate();
    case 'remove-background':
      return s.doc && removeBackground();
    case 'clear-transparency':
      return clearTransparency();
    case 'ai-cutout':
      return s.doc && aiCutout();
    case 'adjust':
      return s.doc && s.setDialog(s.dialog === 'adjust' ? null : 'adjust');
    case 'canvas-size':
      return s.doc && s.setDialog('canvas');
    case 'delete':
      if (isTyping()) return;
      if (s.pixelSel) return deleteSelection();
      if (s.wandSel) return wandDelete();
      return s.removeAnnotations(s.selection);
    case 'bring-forward':
      return reorder(1);
    case 'send-backward':
      return reorder(-1);
    case 'crop':
      return s.pixelSel ? cropToSelection() : s.setTool('crop');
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
    case 'rotate-180':
      return rotate(180);
    case 'new-image':
      return s.setDialog('new');
    case 'about':
      return openAbout().catch((e) => s.showToast(String(e instanceof Error ? e.message : e)));
    case 'image-preparer':
      if (isTauri()) return invoke('open_image_preparer').catch((e) => s.showToast(`Image Preparer could not open: ${String(e)}`));
      window.open('/image-preparer.html', 'image-preparer');
      return;
    case 'edit-colors':
      return s.setDialog('colors');
    case 'toggle-grid':
      return s.setPaintPrefs({ showGrid: !s.showGrid });
    case 'toggle-rulers':
      return s.setPaintPrefs({ showRulers: !s.showRulers });
    case 'toggle-status':
      return s.setPaintPrefs({ showStatus: !s.showStatus });
    case 'fullscreen':
      if (isTauri()) {
        const w = getCurrentWindow();
        return w.setFullscreen(!(await w.isFullscreen()));
      }
      return document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  }
}

/** Keys that are not on the native menu (and every shortcut when running in a plain browser). */
export function handleKeyDown(e: KeyboardEvent) {
  if (isTyping() || isAboutOpen()) return;
  const s = st();
  const mod = e.metaKey || e.ctrlKey;

  if (mod) {
    const k = e.key.toLowerCase();
    // ⌘C / ⌘X on a pixel selection. (When the native menu's Copy/Cut handles the key instead,
    // the DOM copy/cut event is caught in App.tsx.)
    if ((k === 'c' || k === 'x') && !e.shiftKey && !e.altKey && s.pixelSel) {
      e.preventDefault();
      run(k === 'c' ? 'copy' : 'cut');
      return;
    }
    if (isTauri()) return; // the native menu owns ⌘ shortcuts
    if (k === 'i' && e.shiftKey) {
      e.preventDefault();
      run('invert-selection');
      return;
    }
    if (k === 'x' && e.shiftKey) {
      e.preventDefault();
      run('crop-selection');
      return;
    }
    const map: Record<string, CommandId> = {
      o: 'open', s: e.shiftKey ? 'save-as' : 'save', z: e.shiftKey ? 'redo' : 'undo', d: 'duplicate',
      ']': 'bring-forward', '[': 'send-backward', '0': 'zoom-fit', '1': 'zoom-100', '=': 'zoom-in', '+': 'zoom-in', '-': 'zoom-out',
      a: 'select-all', n: 'new-image', g: 'toggle-grid', r: 'toggle-rulers',
    };
    if (e.code === 'KeyS' && e.altKey) { // by code: ⌥S types ß on a Mac
      e.preventDefault();
      run(e.shiftKey ? 'save-project-as' : 'save-project');
      return;
    }
    if (k === 'b' && e.shiftKey) {
      e.preventDefault();
      run(e.altKey ? 'ai-cutout' : 'remove-background');
      return;
    }
    if (k === 'a' && e.shiftKey) {
      e.preventDefault();
      run('adjust');
      return;
    }
    if (k === 'c' && e.altKey) {
      e.preventDefault();
      run('canvas-size');
      return;
    }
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
    else if (s.pixelSel) dropSelection();
    else if (s.wandSel) s.setWandSel(null);
    else s.setSelection([]);
    return;
  }
  if (e.key === 'Enter' && s.cropDraft) {
    e.preventDefault();
    s.applyCrop();
    return;
  }
  if (e.key === 'Enter' && s.pixelSel) {
    e.preventDefault();
    dropSelection();
    return;
  }
  if (e.key === 'Backspace' || e.key === 'Delete') {
    e.preventDefault();
    run('delete');
    return;
  }
  const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[e.key] && (s.selection.length || s.pixelSel)) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    nudge(arrows[e.key][0] * step, arrows[e.key][1] * step);
    return;
  }
  if ((e.key === '[' || e.key === ']') && s.tool === 'mask-eraser') {
    e.preventDefault();
    const size = s.eraserSize;
    const step = size < 20 ? 2 : size < 60 ? 5 : 10;
    s.setPaintPrefs({ eraserSize: Math.max(4, Math.min(200, size + (e.key === ']' ? step : -step))) });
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
