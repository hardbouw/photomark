import { useState } from 'react';
import { useStore } from '../doc/store';
import { confirmDiscard } from '../commands';
import { loadBlob } from '../io/import';
import { backdropProps } from './backdrop';
import { isMobileLayout } from '../io/mobile';

const SIZE_KEY = 'photomark.newSize.v1';

/** File ▸ New: a blank canvas filled with Colour 2 (white by default), like Paint. */
export function NewImageDialog() {
  const bg = useStore((s) => s.bgColor);
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(SIZE_KEY) ?? 'null') as { w: number; h: number } | null;
    } catch {
      return null;
    }
  })();
  const [w, setW] = useState(saved?.w ?? 1200);
  const [h, setH] = useState(saved?.h ?? 800);
  const [fill, setFill] = useState<'white' | 'bg' | 'transparent'>('white');
  const close = () => useStore.getState().setDialog(null);
  const create = async () => {
    const W = Math.min(10000, Math.max(1, Math.round(w))), H = Math.min(10000, Math.max(1, Math.round(h)));
    if (!(await confirmDiscard('Discard'))) return;
    try {
      localStorage.setItem(SIZE_KEY, JSON.stringify({ w: W, h: H }));
    } catch {
      /* ignore */
    }
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d')!;
    if (fill !== 'transparent') {
      ctx.fillStyle = fill === 'bg' ? bg : '#ffffff';
      ctx.fillRect(0, 0, W, H);
    }
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
    close();
    if (blob) await loadBlob(blob, 'Untitled', null, true);
  };
  const presets: [string, number, number][] = [['1200 × 800', 1200, 800], ['1920 × 1080', 1920, 1080], ['1080 × 1080', 1080, 1080], ['A4 @150dpi', 1240, 1754]];
  return (
    <div className="modal-backdrop" {...backdropProps(close)}>
      <div className="modal" role="dialog" aria-label="New image" onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') close();
        if (e.key === 'Enter') create();
      }}>
        <h2>New image</h2>
        <div className="chips">
          {presets.map(([label, pw, ph]) => (
            <button key={label} className={`chip ${w === pw && h === ph ? 'on' : ''}`} onClick={() => { setW(pw); setH(ph); }}>{label}</button>
          ))}
        </div>
        <div className="row inputs">
          <label>Width (px)<input type="number" min={1} max={10000} value={w} autoFocus={!isMobileLayout()} onChange={(e) => setW(Number(e.target.value))} /></label>
          <span className="times">×</span>
          <label>Height (px)<input type="number" min={1} max={10000} value={h} onChange={(e) => setH(Number(e.target.value))} /></label>
        </div>
        <div className="chips">
          <button className={`chip ${fill === 'white' ? 'on' : ''}`} onClick={() => setFill('white')}>White</button>
          <button className={`chip ${fill === 'bg' ? 'on' : ''}`} onClick={() => setFill('bg')}>
            <span className="ob-swatch" style={{ background: bg }} /> Colour 2
          </button>
          <button className={`chip ${fill === 'transparent' ? 'on' : ''}`} onClick={() => setFill('transparent')}>Transparent</button>
        </div>
        <div className="row end">
          <button onClick={close}>Cancel</button>
          <button className="primary" onClick={create}>Create</button>
        </div>
      </div>
    </div>
  );
}
