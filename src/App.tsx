import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useStore } from './doc/store';
import { EditorStage } from './canvas/EditorStage';
import { Ribbon, TopBar } from './ui/Ribbon';
import { OptionsBar } from './ui/OptionsBar';
import { StatusBar } from './ui/StatusBar';
import { Rulers } from './ui/Rulers';
import { EditColorsDialog } from './ui/Colors';
import { NewImageDialog } from './ui/NewImageDialog';
import { EmptyState } from './ui/EmptyState';
import { ExportDialog } from './ui/ExportDialog';
import { ResizeDialog } from './ui/ResizeDialog';
import { AdjustDialog } from './ui/AdjustPanel';
import { CanvasSizeDialog } from './ui/CanvasSizeDialog';
import { SignatureDialog } from './ui/SignatureDialog';
import { type CommandId, confirmDiscard, handleKeyDown, isTextEntry, run } from './commands';
import { baseName, handlePasteEvent, loadFile, loadPath } from './io/import';
import { isTauri } from './io/native';
import { isAboutOpen } from './ui/about';
import './App.css';

/** Runs an async subscription and cleans it up even if the effect is torn down first. */
function useAsyncListener(subscribe: () => Promise<() => void>) {
  useEffect(() => {
    let off: (() => void) | null = null;
    let cancelled = false;
    subscribe().then((u) => (cancelled ? u() : (off = u)));
    return () => {
      cancelled = true;
      off?.();
    };
  }, []);
}

export default function App() {
  const doc = useStore((s) => s.doc);
  const dialog = useStore((s) => s.dialog);
  const name = useStore((s) => (s.projectPath ? baseName(s.projectPath) : s.doc?.name));
  const dirty = useStore((s) => s.dirty);
  const showRulers = useStore((s) => s.showRulers);
  const showStatus = useStore((s) => s.showStatus);
  const [dragging, setDragging] = useState(false);

  // Paste (⌘V) and keyboard shortcuts
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isTextEntry() || isAboutOpen()) return;
      e.preventDefault();
      handlePasteEvent(e);
    };
    // Copy/Cut from the native Edit menu arrive as DOM events.
    const onCopyCut = (e: ClipboardEvent) => {
      if (isTextEntry()) return;
      if (!useStore.getState().pixelSel) return;
      e.preventDefault();
      run(e.type === 'cut' ? 'cut' : 'copy');
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('copy', onCopyCut);
    window.addEventListener('cut', onCopyCut);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('copy', onCopyCut);
      window.removeEventListener('cut', onCopyCut);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // Native menu
  useAsyncListener(async () => (isTauri() ? listen<string>('menu', (e) => run(e.payload as CommandId)) : () => {}));

  // Projects opened from Finder: the app may still be starting, so Rust keeps the path until it is asked for.
  useAsyncListener(async () => {
    if (!isTauri()) return () => {};
    const take = async () => {
      const path = await invoke<string | null>('take_opened_file');
      if (path) await loadPath(path);
    };
    const off = await listen('open-file', take);
    take();
    return off;
  });

  // Drag and drop of files
  useAsyncListener(async () => {
    if (!isTauri()) {
      const over = (e: DragEvent) => {
        e.preventDefault();
        setDragging(true);
      };
      const leave = () => setDragging(false);
      const drop = (e: DragEvent) => {
        e.preventDefault();
        setDragging(false);
        const f = e.dataTransfer?.files[0];
        if (f) loadFile(f);
      };
      window.addEventListener('dragover', over);
      window.addEventListener('dragleave', leave);
      window.addEventListener('drop', drop);
      return () => {
        window.removeEventListener('dragover', over);
        window.removeEventListener('dragleave', leave);
        window.removeEventListener('drop', drop);
      };
    }
    return getCurrentWebview().onDragDropEvent((e) => {
      const p = e.payload;
      if (p.type === 'enter' || p.type === 'over') setDragging(true);
      else if (p.type === 'leave') setDragging(false);
      else if (p.type === 'drop') {
        setDragging(false);
        if (p.paths[0]) loadPath(p.paths[0]);
      }
    });
  });

  // Warn before closing with unsaved changes
  useAsyncListener(async () => {
    if (!isTauri()) {
      const before = (e: BeforeUnloadEvent) => {
        if (useStore.getState().dirty) e.preventDefault();
      };
      window.addEventListener('beforeunload', before);
      return () => window.removeEventListener('beforeunload', before);
    }
    return getCurrentWindow().onCloseRequested(async (e) => {
      if (!(await confirmDiscard('Close'))) e.preventDefault();
    });
  });

  // Window title
  useEffect(() => {
    const title = doc ? `${name}${dirty ? ' — edited' : ''} — PhotoMark` : 'PhotoMark';
    document.title = title;
    if (isTauri()) getCurrentWindow().setTitle(title).catch(() => {});
  }, [doc, name, dirty]);

  return (
    <div className="app">
      <TopBar />
      <Ribbon />
      <div className="main">
        <div className={`canvas-area ${doc && showRulers ? 'with-rulers' : ''}`}>
          {doc && showRulers && <Rulers />}
          {doc ? <EditorStage /> : <EmptyState dragging={dragging} />}
        </div>
        <OptionsBar />
        {doc && dragging && <div className="drop-overlay">Drop to open</div>}
      </div>
      {showStatus && <StatusBar />}
      {dialog === 'export' && doc && <ExportDialog />}
      {dialog === 'resize' && doc && <ResizeDialog />}
      {dialog === 'colors' && <EditColorsDialog />}
      {dialog === 'new' && <NewImageDialog />}
      {dialog === 'adjust' && doc && <AdjustDialog />}
      {dialog === 'canvas' && doc && <CanvasSizeDialog />}
      {dialog === 'signature' && <SignatureDialog />}
    </div>
  );
}
