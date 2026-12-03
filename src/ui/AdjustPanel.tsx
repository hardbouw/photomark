import { useEffect } from 'react';
import { type Adjustments, NEUTRAL_ADJUST, isNeutral } from '../doc/model';
import { useStore } from '../doc/store';
import { ADJUSTMENTS } from '../canvas/adjust';

const st = () => useStore.getState();

let frame = 0;
let pending: { patch: Partial<Adjustments>; key: string } | null = null;

/** Slider changes are applied at most once per frame; one drag of one slider is one undo step. */
function setAdjust(patch: Partial<Adjustments>) {
  const key = `adjust:${Object.keys(patch).join(',')}`;
  pending = pending && pending.key === key ? { patch: { ...pending.patch, ...patch }, key } : { patch, key };
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const p = pending;
    pending = null;
    if (!p) return;
    st().commit((sn) => {
      const next = { ...(sn.adjust ?? NEUTRAL_ADJUST), ...p.patch };
      return { ...sn, adjust: isNeutral(next) ? null : next };
    }, p.key);
  });
}

export function resetAdjust() {
  if (st().adjust) st().commit((sn) => ({ ...sn, adjust: null }));
}

/** The sliders (exposure, brightness, contrast…), shared by the desktop panel and the phone sheet. */
export function AdjustSliders() {
  const adjust = useStore((s) => s.adjust) ?? NEUTRAL_ADJUST;
  return (
    <div className="adjust-sliders">
      {ADJUSTMENTS.map((d) => (
        <label key={d.key} className="adjust-row" onDoubleClick={() => setAdjust({ [d.key]: 0 })}>
          <span className="adjust-label">{d.label}</span>
          <input type="range" min={d.min} max={d.max} step={1} value={adjust[d.key]}
            onChange={(e) => setAdjust({ [d.key]: Number(e.target.value) })} />
          <span className="adjust-val">{adjust[d.key] > 0 && d.min < 0 ? '+' : ''}{adjust[d.key]}</span>
        </label>
      ))}
    </div>
  );
}

/** Desktop: a panel at the right that leaves the image visible and editable while adjusting. */
export function AdjustDialog() {
  const any = useStore((s) => !!s.adjust);
  const close = () => st().setDialog(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => (e.key === 'Escape' || e.key === 'Enter') && close();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  return (
    <div className="side-panel" role="dialog" aria-label="Adjust image">
      <div className="modal-title"><h2>Adjust</h2></div>
      <AdjustSliders />
      <p className="muted">Double-click a slider to reset it. Applied to the full-resolution image on export.</p>
      <div className="row end">
        <button disabled={!any} onClick={resetAdjust}>Reset all</button>
        <button className="primary" onClick={close}>Done</button>
      </div>
    </div>
  );
}
