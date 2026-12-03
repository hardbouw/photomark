import { useEffect, useRef, useState } from 'react';
import { useStore } from '../doc/store';
import { type Signature, loadSignature, saveSignature, traceStrokes } from '../tools/form';
import { backdropProps } from './backdrop';

/** Draw (or redraw) the signature that the Form tool's Signature stamp places. */
export function SignatureDialog() {
  const close = () => useStore.getState().setDialog(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<number[][]>([]);
  const drawing = useRef<number[] | null>(null);
  const [count, setCount] = useState(0);

  const redraw = () => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    const dpr = c.width / c.clientWidth;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, c.clientWidth, c.clientHeight);
    ctx.strokeStyle = '#1a1a1a';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    traceStrokes(ctx, drawing.current ? [...strokes.current, drawing.current] : strokes.current);
  };

  useEffect(() => {
    const c = ref.current!;
    const dpr = window.devicePixelRatio || 1;
    c.width = c.clientWidth * dpr;
    c.height = c.clientHeight * dpr;
    // Start from the saved signature, scaled into the pad.
    const sig = loadSignature();
    if (sig) {
      const k = Math.min((c.clientWidth - 20) / sig.w, (c.clientHeight - 20) / sig.h);
      strokes.current = sig.strokes.map((p) => p.map((v, i) => v * k + (i % 2 ? 10 : 10)));
      setCount(strokes.current.length);
    }
    redraw();
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const pt = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const down = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = pt(e);
    redraw();
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    drawing.current.push(...pt(e));
    redraw();
  };
  const up = () => {
    if (!drawing.current) return;
    strokes.current.push(drawing.current);
    drawing.current = null;
    setCount(strokes.current.length);
    redraw();
  };
  const clear = () => {
    strokes.current = [];
    setCount(0);
    redraw();
  };
  const save = () => {
    const all = strokes.current.flat();
    if (!all.length) {
      saveSignature(null);
      return close();
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < all.length; i += 2) {
      x0 = Math.min(x0, all[i]); x1 = Math.max(x1, all[i]);
      y0 = Math.min(y0, all[i + 1]); y1 = Math.max(y1, all[i + 1]);
    }
    const sig: Signature = {
      w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0),
      strokes: strokes.current.map((p) => p.map((v, i) => Math.round((v - (i % 2 ? y0 : x0)) * 10) / 10)),
    };
    saveSignature(sig);
    const s = useStore.getState();
    s.setPaintPrefs({ formKind: 'signature' });
    if (s.doc) s.setTool('form');
    s.showToast('Signature saved — tap the image to place it');
    close();
  };

  return (
    <div className="modal-backdrop" {...backdropProps(close)}>
      <div className="modal signature" onMouseDown={(e) => e.stopPropagation()}>
        <h2>Your signature</h2>
        <p className="muted">Sign with your finger, pen or mouse. It is kept on this device only.</p>
        <canvas ref={ref} className="sig-pad" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        <div className="row end">
          <button disabled={!count} onClick={clear}>Clear</button>
          <button onClick={close}>Cancel</button>
          <button className="primary" onClick={save}>Save</button>
        </div>
      </div>
    </div>
  );
}
