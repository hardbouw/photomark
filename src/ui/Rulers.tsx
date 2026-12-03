import { useEffect, useRef } from 'react';
import { useStore } from '../doc/store';

export const RULER = 20;

/** Picks a tick spacing (in image px) that is at least ~60 screen px apart for labels. */
function spacing(zoom: number) {
  const nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000];
  return nice.find((n) => n * zoom >= 60) ?? 10000;
}

function Ruler({ vertical }: { vertical?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const zoom = useStore((s) => s.zoom);
  const pan = useStore((s) => s.pan);
  const viewport = useStore((s) => s.viewport);
  const pointer = useStore((s) => s.pointer);

  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const len = vertical ? viewport.h : viewport.w;
    const dpr = window.devicePixelRatio || 1;
    c.width = (vertical ? RULER : len) * dpr;
    c.height = (vertical ? len : RULER) * dpr;
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    const css = getComputedStyle(c);
    ctx.fillStyle = css.getPropertyValue('--ruler-bg') || '#f3f3f3';
    ctx.fillRect(0, 0, vertical ? RULER : len, vertical ? len : RULER);
    ctx.strokeStyle = ctx.fillStyle = css.color || '#666';
    ctx.font = '9px -apple-system, sans-serif';
    ctx.lineWidth = 1;
    const off = vertical ? pan.y : pan.x;
    const major = spacing(zoom);
    const minor = major / (major % 5 === 0 ? 5 : 2);
    const first = Math.floor(-off / zoom / minor) * minor;
    ctx.beginPath();
    for (let v = first; v * zoom + off < len; v += minor) {
      const p = Math.round(v * zoom + off) + 0.5;
      const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
      const tick = isMajor ? RULER : RULER * 0.3;
      if (vertical) {
        ctx.moveTo(RULER - tick, p);
        ctx.lineTo(RULER, p);
      } else {
        ctx.moveTo(p, RULER - tick);
        ctx.lineTo(p, RULER);
      }
      if (isMajor) {
        const label = String(Math.round(v));
        if (vertical) {
          ctx.save();
          ctx.translate(9, p + 3);
          ctx.rotate(-Math.PI / 2);
          ctx.fillText(label, 0, 0);
          ctx.restore();
        } else ctx.fillText(label, p + 3, 10);
      }
    }
    ctx.stroke();
    // pointer marker
    if (pointer) {
      const p = (vertical ? pointer.y : pointer.x) * zoom + off;
      ctx.strokeStyle = css.getPropertyValue('--accent') || '#0067c0';
      ctx.beginPath();
      if (vertical) {
        ctx.moveTo(0, p);
        ctx.lineTo(RULER, p);
      } else {
        ctx.moveTo(p, 0);
        ctx.lineTo(p, RULER);
      }
      ctx.stroke();
    }
  }, [zoom, pan, viewport, pointer, vertical]);

  return <canvas ref={ref} className={`ruler ${vertical ? 'v' : 'h'}`}
    style={vertical ? { width: RULER, height: '100%' } : { width: '100%', height: RULER }} />;
}

export function Rulers() {
  return (
    <>
      <div className="ruler-corner" />
      <Ruler />
      <Ruler vertical />
    </>
  );
}
