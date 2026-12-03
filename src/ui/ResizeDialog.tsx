import { useEffect, useState } from 'react';
import { outputSize } from '../doc/model';
import { useStore } from '../doc/store';
import { backdropProps } from './backdrop';

export function ResizeDialog() {
  const doc = useStore((s) => s.doc)!;
  const transforms = useStore((s) => s.transforms);
  const base = outputSize(doc, transforms);
  const cur = transforms.resize ?? base;
  const [unit, setUnit] = useState<'px' | '%'>('px');
  const [lock, setLock] = useState(true);
  const [w, setW] = useState(cur.w);
  const [h, setH] = useState(cur.h);
  const close = () => useStore.getState().setDialog(null);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const toDisplay = (px: number, ref: number) => (unit === 'px' ? px : Math.round((px / ref) * 1000) / 10);
  const fromDisplay = (v: number, ref: number) => (unit === 'px' ? Math.round(v) : Math.round((v / 100) * ref));

  const setWidth = (v: number) => {
    const nw = Math.max(1, fromDisplay(v, base.w));
    setW(nw);
    if (lock) setH(Math.max(1, Math.round((nw * base.h) / base.w)));
  };
  const setHeight = (v: number) => {
    const nh = Math.max(1, fromDisplay(v, base.h));
    setH(nh);
    if (lock) setW(Math.max(1, Math.round((nh * base.w) / base.h)));
  };

  const apply = () => {
    const resize = w === base.w && h === base.h ? null : { w, h };
    const old = transforms.resize;
    if (!(resize === null && old === null) && !(resize && old && resize.w === old.w && resize.h === old.h)) {
      useStore.getState().commit((s) => ({ ...s, transforms: { ...s.transforms, resize } }));
    }
    close();
  };

  return (
    <div className="modal-backdrop" {...backdropProps(close)}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h2>Resize image</h2>
        <p className="muted">
          Original image: {doc.naturalWidth} × {doc.naturalHeight} px<br />
          Current size: {base.w} × {base.h} px. Applied on export at full quality.
        </p>
        <div className="chips">
          {(['px', '%'] as const).map((u) => (
            <button key={u} className={`chip ${unit === u ? 'on' : ''}`} onClick={() => setUnit(u)}>{u}</button>
          ))}
        </div>
        <div className="row inputs">
          <label>Width
            <input type="number" min={1} value={toDisplay(w, base.w)} onChange={(e) => setWidth(Number(e.target.value))} />
          </label>
          <span className="times">×</span>
          <label>Height
            <input type="number" min={1} value={toDisplay(h, base.h)} onChange={(e) => setHeight(Number(e.target.value))} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={lock} onChange={(e) => setLock(e.target.checked)} /> Lock aspect ratio
        </label>
        <p className="muted">Result: {w} × {h} px</p>
        <div className="row end">
          <button onClick={() => { setW(base.w); setH(base.h); }}>Original size</button>
          <button onClick={close}>Cancel</button>
          <button className="primary" onClick={apply}>Apply</button>
        </div>
      </div>
    </div>
  );
}
