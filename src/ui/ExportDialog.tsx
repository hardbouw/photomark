import { useEffect, useState } from 'react';
import { outputSize } from '../doc/model';
import { useStore } from '../doc/store';
import { type Format, exportWithDialog, loadExportSettings } from '../io/export';
import { backdropProps } from './backdrop';

export function ExportDialog() {
  const doc = useStore((s) => s.doc)!;
  const transforms = useStore((s) => s.transforms);
  const close = () => useStore.getState().setDialog(null);
  const [format, setFormat] = useState<Format>(() => loadExportSettings().format);
  const [quality, setQuality] = useState(() => loadExportSettings().quality);
  const [busy, setBusy] = useState(false);
  const o = outputSize(doc, transforms);
  const final = transforms.resize ?? o;

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const go = async () => {
    setBusy(true);
    close();
    await exportWithDialog({ format, quality });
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
          Output: {final.w} × {final.h} px, rendered from the full-resolution original
          {transforms.resize ? ` (resized from ${o.w} × ${o.h})` : ''}.
        </p>
        <div className="row end">
          <button onClick={close}>Cancel</button>
          <button className="primary" disabled={busy} onClick={go}>Save…</button>
        </div>
      </div>
    </div>
  );
}
