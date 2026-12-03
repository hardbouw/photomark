import { useEffect, useState } from 'react';
import { isExpanded, outputSize } from '../doc/model';
import { useStore } from '../doc/store';
import { type Sides, applyCanvasSize, trimToImage } from '../doc/canvasSize';
import { backdropProps } from './backdrop';

type Mode = 'size' | 'sides' | 'all';
type Fill = 'white' | 'bg' | 'smart' | 'transparent';

/** Canvas size: add (or trim) area around the image, by new total size, per side, or on all sides. */
export function CanvasSizeDialog() {
  const doc = useStore((s) => s.doc)!;
  const transforms = useStore((s) => s.transforms);
  const bg = useStore((s) => s.bgColor);
  const cur = outputSize(doc, transforms);
  const close = () => useStore.getState().setDialog(null);
  const [mode, setMode] = useState<Mode>('all');
  const [w, setW] = useState(cur.w);
  const [h, setH] = useState(cur.h);
  const [anchor, setAnchor] = useState(4); // 3×3 grid, 4 = centre
  const [sides, setSides] = useState<Sides>({ left: 0, right: 0, top: 0, bottom: 0 });
  const [all, setAll] = useState(50);
  const [fill, setFill] = useState<Fill>(() => {
    const f = transforms.canvasFill;
    return f === null ? 'transparent' : f === 'smart' ? 'smart' : f === '#ffffff' ? 'white' : 'bg';
  });

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const result = (): Sides => {
    if (mode === 'all') return { left: all, right: all, top: all, bottom: all };
    if (mode === 'sides') return sides;
    const dx = Math.round(w) - cur.w, dy = Math.round(h) - cur.h;
    const col = anchor % 3, row = Math.floor(anchor / 3);
    const left = col === 0 ? 0 : col === 1 ? Math.floor(dx / 2) : dx;
    const top = row === 0 ? 0 : row === 1 ? Math.floor(dy / 2) : dy;
    return { left, right: dx - left, top, bottom: dy - top };
  };
  const r = result();
  const nw = cur.w + r.left + r.right, nh = cur.h + r.top + r.bottom;
  const valid = nw >= 1 && nh >= 1 && nw <= 20000 && nh <= 20000;

  const apply = () => {
    if (!valid) return;
    const f = fill === 'white' ? '#ffffff' : fill === 'bg' ? bg : fill === 'smart' ? 'smart' : null;
    applyCanvasSize(r, f);
    close();
  };

  const num = (v: number, set: (n: number) => void, label: string) => (
    <label>{label}
      <input type="number" value={v} onChange={(e) => set(Math.round(Number(e.target.value) || 0))} />
    </label>
  );

  return (
    <div className="modal-backdrop" {...backdropProps(close)}>
      <div className="modal canvas-size" onMouseDown={(e) => e.stopPropagation()}>
        <h2>Canvas size</h2>
        <p className="muted">
          Original image: {doc.naturalWidth} × {doc.naturalHeight} px<br />
          Current canvas: {cur.w} × {cur.h} px
        </p>
        <div className="chips">
          <button className={`chip ${mode === 'all' ? 'on' : ''}`} onClick={() => setMode('all')}>Add to all sides</button>
          <button className={`chip ${mode === 'sides' ? 'on' : ''}`} onClick={() => setMode('sides')}>Each side</button>
          <button className={`chip ${mode === 'size' ? 'on' : ''}`} onClick={() => setMode('size')}>New size</button>
        </div>
        {mode === 'all' && (
          <div className="row inputs">{num(all, setAll, 'Add px on every side')}</div>
        )}
        {mode === 'sides' && (
          <div className="sides-grid">
            <span />{num(sides.top, (v) => setSides({ ...sides, top: v }), 'Top')}<span />
            {num(sides.left, (v) => setSides({ ...sides, left: v }), 'Left')}
            <span className="sides-mid">px</span>
            {num(sides.right, (v) => setSides({ ...sides, right: v }), 'Right')}
            <span />{num(sides.bottom, (v) => setSides({ ...sides, bottom: v }), 'Bottom')}<span />
          </div>
        )}
        {mode === 'size' && (
          <>
            <div className="row inputs">
              {num(w, setW, 'Width')}
              <span className="times">×</span>
              {num(h, setH, 'Height')}
            </div>
            <div className="field-label"><span>Anchor (where the image sits)</span></div>
            <div className="anchor-grid">
              {Array.from({ length: 9 }, (_, i) => (
                <button key={i} className={anchor === i ? 'on' : ''} aria-label={`Anchor ${i + 1}`} onClick={() => setAnchor(i)} />
              ))}
            </div>
          </>
        )}
        <p className="muted">Negative numbers trim the canvas.</p>
        <div className="field-label"><span>Fill new area with</span></div>
        <div className="chips">
          <button className={`chip ${fill === 'white' ? 'on' : ''}`} onClick={() => setFill('white')}>White</button>
          <button className={`chip ${fill === 'bg' ? 'on' : ''}`} onClick={() => setFill('bg')}>
            <span className="ob-swatch" style={{ background: bg }} /> Colour 2
          </button>
          <button className={`chip ${fill === 'smart' ? 'on' : ''}`} onClick={() => setFill('smart')}>Smart fill (extend edges)</button>
          <button className={`chip ${fill === 'transparent' ? 'on' : ''}`} onClick={() => setFill('transparent')}>Transparent</button>
        </div>
        <p className={valid ? '' : 'error'}>
          New canvas: <b>{nw} × {nh} px</b> {valid ? '' : '(must be 1–20000 px)'}
        </p>
        <div className="row end">
          {isExpanded(doc, transforms) && <button onClick={() => { trimToImage(); close(); }}>Remove added canvas</button>}
          <button onClick={close}>Cancel</button>
          <button className="primary" disabled={!valid} onClick={apply}>Apply</button>
        </div>
      </div>
    </div>
  );
}
