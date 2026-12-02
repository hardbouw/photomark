import type React from 'react';
import { useStore } from '../doc/store';
import { run } from '../commands';
import { TOOLS } from '../tools/tools';

// Glyphs the macOS system font lacks are drawn as SVG instead.
const svg = (children: React.ReactNode) => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    {children}
  </svg>
);
const SVG_ICONS: Partial<Record<string, React.ReactNode>> = {
  select: svg(<path d="M3 2 L3 13 L6 10 L8.5 14.5 L10.5 13.5 L8 9 L12 9 Z" fill="currentColor" strokeLinejoin="round" />),
  blur: svg(
    <>
      <circle cx="8" cy="8" r="6" strokeDasharray="2 2" />
      <circle cx="8" cy="8" r="2.5" fill="currentColor" stroke="none" opacity="0.6" />
    </>,
  ),
};

export function Toolbar() {
  const doc = useStore((s) => s.doc);
  const tool = useStore((s) => s.tool);
  const canUndo = useStore((s) => s.canUndo);
  const canRedo = useStore((s) => s.canRedo);
  const setTool = useStore((s) => s.setTool);
  const off = !doc;

  return (
    <div className="toolbar" data-tauri-drag-region>
      <div className="group">
        <button onClick={() => run('open')} title="Open (⌘O)">Open</button>
        <button onClick={() => run('paste-image')} title="Paste image from clipboard (⌘V)">Paste</button>
      </div>
      <div className="group">
        <button className="icon" disabled={!canUndo} onClick={() => run('undo')} title="Undo (⌘Z)">↶</button>
        <button className="icon" disabled={!canRedo} onClick={() => run('redo')} title="Redo (⇧⌘Z)">↷</button>
      </div>
      <div className="group tools">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            className={`icon tool ${tool === t.id ? 'active' : ''}`}
            disabled={off}
            onClick={() => setTool(t.id)}
            title={`${t.label} (${t.key.toUpperCase()})`}
          >
            {SVG_ICONS[t.id] ?? t.icon}
          </button>
        ))}
      </div>
      <div className="group">
        <button className="icon" disabled={off} onClick={() => run('rotate-left')} title="Rotate left (⌥⌘L)">⟲</button>
        <button className="icon" disabled={off} onClick={() => run('rotate-right')} title="Rotate right (⌥⌘R)">⟳</button>
        <button className="icon" disabled={off} onClick={() => run('flip-h')} title="Flip horizontal">⇋</button>
        <button className="icon" disabled={off} onClick={() => run('flip-v')} title="Flip vertical">⥮</button>
        <button disabled={off} onClick={() => run('resize')} title="Resize image (⌥⌘I)">Resize</button>
      </div>
      <div className="spacer" data-tauri-drag-region />
      <div className="group">
        <button disabled={off} onClick={() => run('save-as')} title="Export / Save As (⇧⌘S)">Export</button>
        <button className="primary" disabled={off} onClick={() => run('copy-result')} title="Copy result (⇧⌘C)">Copy</button>
      </div>
    </div>
  );
}
