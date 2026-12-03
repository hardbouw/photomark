import { useEffect, useState } from 'react';
import { outputSize } from '../doc/model';
import { useStore } from '../doc/store';
import { type Format, exportWithDialog, loadExportSettings } from '../io/export';
import { isAndroid } from '../io/mobile';
import { backdropProps } from './backdrop';

export function ExportDialog() {
  const doc = useStore((s) => s.doc)!;
  const transforms = useStore((s) => s.transforms);
  const close = () => useStore.getState().setDialog(null);
  const [format, setFormat] = useState<Format>(() => loadExportSettings().format);
  const [quality, setQuality] = useState(() => loadExportSettings().quality);
  const [busy, setBusy] = useState(false);
  const o = outputSize(doc, transforms);
  const full = transforms.resize ?? o;
  const [scale, setScale] = useState(1);
  const [customW, setCustomW] = useState<number | null>(null);
  const k = customW !== null ? Math.min(1, Math.max(1 / full.w, customW / full.w)) : scale;
  const final = { w: Math.max(1, Math.round(full.w * k)), h: Math.max(1, Math.round(full.h * k)) };

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const go = async () => {
    setBusy(true);
    close();
    await exportWithDialog({ format, quality, scale: k });
  };

  return (
    <div className="modal-backdrop" {...backdropProps(close)}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h2>Export image</h2>
        <div className="field">
          <div className="field-label"><span>Format</span></div>
          <div className="chips">
            {(['png', 'jpeg', 'webp'] as Format[]).map((f) => (
              <button key={f} className={`chip ${format === f ? 'on' : ''}`} onClick={() => setFormat(f)}>
                {f.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <div className="field-label"><span>Size</span><span className="value">{final.w} × {final.h} px</span></div>
          <div className="chips">
            {[1, 0.75, 0.5, 0.25].map((f) => (
              <button key={f} className={`chip ${customW === null && scale === f ? 'on' : ''}`}
                onClick={() => { setScale(f); setCustomW(null); }}>
                {f === 1 ? 'Full size' : `${f * 100}%`}
              </button>
            ))}
            <button className={`chip ${customW !== null ? 'on' : ''}`} onClick={() => setCustomW(final.w)}>Custom width</button>
          </div>
          {customW !== null && (
            <div className="row inputs">
              <label>Width (px)
                <input type="number" min={1} max={full.w} value={customW} onChange={(e) => setCustomW(Math.round(Number(e.target.value) || 1))} />
              </label>
              <span className="muted">Height follows: {final.h} px</span>
            </div>
          )}
        </div>
        {format === 'jpeg' && (
          <div className="field">
            <div className="field-label"><span>Quality</span><span className="value">{quality}</span></div>
            <input type="range" min={40} max={100} value={quality} onChange={(e) => setQuality(Number(e.target.value))} />
          </div>
        )}
        {format === 'webp' && <p className="muted">WebP is saved lossless.</p>}
        <label className="check">
          <input type="checkbox" checked disabled /> Strip metadata (EXIF, GPS, camera info)
        </label>
        <p className="muted">
          Always on: the image is re-encoded from pixels, so no metadata from the original is carried over.
        </p>
        <p className="muted">
          Original image: {doc.naturalWidth} × {doc.naturalHeight} px · canvas {o.w} × {o.h} px
          {transforms.resize ? ` · resized to ${full.w} × ${full.h}` : ''}.<br />
          Output: {final.w} × {final.h} px, rendered from the full-resolution original.
        </p>
        <div className="row end">
          <button onClick={close}>Cancel</button>
          <button className="primary" disabled={busy} onClick={go}>{isAndroid() ? 'Save to gallery' : 'Save…'}</button>
        </div>
      </div>
    </div>
  );
}
