import { useShallow } from 'zustand/react/shallow';
import { outputSize } from '../doc/model';
import { displayTransforms, useStore } from '../doc/store';
import { toolDef } from '../tools/tools';

export function StatusBar() {
  const doc = useStore((s) => s.doc);
  const zoom = useStore((s) => s.zoom);
  const tool = useStore((s) => s.tool);
  const resize = useStore((s) => s.transforms.resize);
  const t = useStore(useShallow(displayTransforms));
  const dirty = useStore((s) => s.dirty);
  const toast = useStore((s) => s.toast);

  if (!doc) return <footer className="status"><span className="muted">No image</span>{toast && <span className="toast">{toast}</span>}</footer>;
  const o = outputSize(doc, t);
  return (
    <footer className="status">
      <span>{o.w}×{o.h} px{resize ? ` → ${resize.w}×${resize.h}` : ''}</span>
      <span>·</span>
      <button className="link" onClick={() => useStore.getState().fit()} title="Fit (⌘0)">{Math.round(zoom * 100)}%</button>
      <span>·</span>
      <span className="muted hint">{toolDef(tool).hint}</span>
      <span className="spacer" />
      {toast ? <span className="toast">{toast}</span> : dirty ? <span className="muted">Unexported changes</span> : null}
    </footer>
  );
}
