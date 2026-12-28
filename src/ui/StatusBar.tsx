import { useShallow } from 'zustand/react/shallow';
import { outputSize } from '../doc/model';
import { displayTransforms, useStore } from '../doc/store';
import { toolDef } from '../tools/tools';
import { Icon } from './icons';
import { K } from './keys';

const ZMIN = 0.02, ZMAX = 32;
const toSlider = (z: number) => (Math.log(z / ZMIN) / Math.log(ZMAX / ZMIN)) * 100;
const fromSlider = (v: number) => ZMIN * Math.pow(ZMAX / ZMIN, v / 100);
const STEPS = [0.02, 0.05, 0.1, 0.125, 0.25, 0.33, 0.5, 0.67, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];

/** Paint's status bar: pointer position, selection size, canvas size, and the zoom slider. */
export function StatusBar() {
  const doc = useStore((s) => s.doc);
  const zoom = useStore((s) => s.zoom);
  const tool = useStore((s) => s.tool);
  const resize = useStore((s) => s.transforms.resize);
  const t = useStore(useShallow(displayTransforms));
  const dirty = useStore((s) => s.dirty);
  const isProject = useStore((s) => s.isProject);
  const toast = useStore((s) => s.toast);
  const pointer = useStore((s) => s.pointer);
  const selSize = useStore((s) => {
    const ps = s.pixelSel;
    if (ps?.kind === 'outline') return ps.sel.invert ? 'inverted' : `${Math.round(ps.sel.rect.w)} × ${Math.round(ps.sel.rect.h)}px`;
    if (ps?.kind === 'float') {
      const a = s.annotations.find((x) => x.id === ps.id);
      return a ? `${Math.round(a.props.w ?? 0)} × ${Math.round(a.props.h ?? 0)}px` : null;
    }
    return null;
  });

  if (!doc) return <footer className="status"><span className="muted">No image</span><span className="spacer" />{toast && <span className="toast">{toast}</span>}</footer>;
  const o = outputSize(doc, t);
  const inside = pointer && pointer.x >= 0 && pointer.y >= 0 && pointer.x < o.w && pointer.y < o.h;
  const s = useStore.getState();
  const step = (dir: 1 | -1) => {
    const next = dir > 0 ? STEPS.find((z) => z > zoom * 1.001) : [...STEPS].reverse().find((z) => z < zoom / 1.001);
    if (next) s.zoomAt(next);
  };
  return (
    <footer className="status">
      <span className="st-cell st-optional" title="Pointer position">{Icon.pointer}{inside ? `${pointer.x}, ${pointer.y}px` : ''}</span>
      <span className="st-cell st-optional" title="Selection size">{Icon.selSize}{selSize ?? ''}</span>
      <span className="st-cell" title="Canvas size">{Icon.canvasSize}{o.w} × {o.h}px{resize ? ` → ${resize.w} × ${resize.h}px` : ''}</span>
      <span className="muted hint">{toolDef(tool).hint}</span>
      <span className="spacer" />
      {toast ? <span className="toast">{toast}</span> : dirty ? <span className="muted">{isProject ? 'Unsaved changes' : 'Unexported changes'}</span> : null}
      <button className="link zoom-pct" onClick={() => s.fit()} title={K('Fit to window (⌘0)')}>{Math.round(zoom * 100)}%</button>
      <button className="rb tiny" onClick={() => step(-1)} title={K('Zoom out (⌘−)')}>{Icon.minus}</button>
      <input className="zoom-slider" type="range" min={0} max={100} step={0.1} value={toSlider(zoom)}
        onChange={(e) => s.zoomAt(fromSlider(Number(e.target.value)))} title="Zoom" />
      <button className="rb tiny" onClick={() => step(1)} title={K('Zoom in (⌘+)')}>{Icon.plus}</button>
    </footer>
  );
}
