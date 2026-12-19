import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../doc/store';
import type { AnnotationType } from '../doc/model';
import { refreshFloatTransparency } from '../canvas/pixels';
import { PALETTE, type StyleKey, saveToolStyles, styleKeyFor } from '../tools/tools';
import { Icon } from './icons';
import { backdropProps } from './backdrop';

/** Tools that draw in Colour 1, as in Paint (the highlighter keeps its own colour, redact its cover colour). */
const COLOUR1_KEYS: StyleKey[] = ['arrow', 'line', 'rect', 'ellipse', 'text', 'pen', 'pencil', 'step', 'callout', 'shape', 'bucket'];
const FILL_TYPES: AnnotationType[] = ['rect', 'ellipse', 'shape'];

const st = () => useStore.getState();

/** Colour 1 as shown in the ribbon: the selected object's colour, else the current tool's, else the pen's. */
export function useColor1(): string {
  return useStore((s) => {
    if (s.textFmt) return s.textFmt.style.stroke;
    const sel = s.annotations.find((a) => s.selection.includes(a.id));
    if (sel) return sel.style.stroke;
    const key = styleKeyFor(s.tool);
    if (key && key !== 'eraser') return s.toolStyles[key].stroke;
    return s.toolStyles.pen.stroke;
  });
}

export function setColor1(c: string) {
  const s = st();
  if (s.textFmt || s.selection.length) return s.setStyle({ stroke: c });
  const styles = { ...s.toolStyles };
  const key = styleKeyFor(s.tool);
  const keys = new Set<StyleKey>(COLOUR1_KEYS);
  if (key && key !== 'eraser') keys.add(key);
  for (const k of keys) styles[k] = { ...styles[k], stroke: c };
  saveToolStyles(styles);
  useStore.setState({ toolStyles: styles });
}

/** Colour 2: Delete / eraser colour, transparent-selection key, and the fill of filled shapes. */
export function setColor2(c: string) {
  const s = st();
  s.setPaintPrefs({ bgColor: c });
  refreshFloatTransparency();
  const sel = s.annotations.filter((a) => s.selection.includes(a.id));
  const target = s.textFmt ? [s.textFmt] : sel.length ? sel.map((a) => ({ type: a.type, style: a.style })) : (() => {
    const key = styleKeyFor(s.tool);
    return key && key !== 'bucket' && key !== 'pencil' ? [{ type: key as AnnotationType, style: s.toolStyles[key] }] : [];
  })();
  if (target.some((t) => (FILL_TYPES.includes(t.type) && t.style.fill) || (t.type === 'text' && t.style.textBg))) {
    s.setStyle({ fill: c });
  }
}

export function setSlotColor(c: string, slot = st().activeSlot) {
  if (slot === 1) setColor1(c);
  else setColor2(c);
}

export function addCustomColor(c: string) {
  const s = st();
  const list = [...s.customColors.filter((x) => x.toLowerCase() !== c.toLowerCase()), c.toLowerCase()].slice(-10);
  s.setPaintPrefs({ customColors: list });
}

export function ColorsGroup() {
  const c1 = useColor1();
  const c2 = useStore((s) => s.bgColor);
  const slot = useStore((s) => s.activeSlot);
  const custom = useStore((s) => s.customColors);
  const cur = (slot === 1 ? c1 : c2).toLowerCase();
  const pick = (c: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    setSlotColor(c, e.type === 'contextmenu' ? 2 : slot);
  };
  const cells = [...PALETTE, ...Array.from({ length: 10 }, (_, i) => custom[i] ?? null)];
  return (
    <div className="colors">
      <div className="slots">
        <button className={`slot slot1 ${slot === 1 ? 'on' : ''}`} title={`Colour 1 (foreground): ${c1}`}
          onMouseDown={(e) => e.preventDefault()} onClick={() => st().setActiveSlot(1)}>
          <span style={{ background: c1 }} />
        </button>
        <button className={`slot slot2 ${slot === 2 ? 'on' : ''}`} title={`Colour 2 (background): ${c2}`}
          onMouseDown={(e) => e.preventDefault()} onClick={() => st().setActiveSlot(2)}>
          <span style={{ background: c2 }} />
        </button>
      </div>
      <div className="palette">
        {cells.map((c, i) => c ? (
          <button key={i} className={`pal ${c.toLowerCase() === cur ? 'on' : ''}`} style={{ background: c }}
            title={`${c} — click: Colour ${slot}, right-click: Colour 2`}
            onMouseDown={(e) => e.preventDefault()} onClick={pick(c)} onContextMenu={pick(c)} />
        ) : (
          <button key={i} className="pal empty" title="Custom colour — Edit colours to add one"
            onMouseDown={(e) => e.preventDefault()} onClick={() => st().setDialog('colors')} />
        ))}
      </div>
      <button className="rb rainbow-btn" title="Edit colours" onMouseDown={(e) => e.preventDefault()}
        onClick={() => st().setDialog('colors')}>{Icon.rainbow}</button>
    </div>
  );
}

// ── colour maths ──────────────────────────────────────────────────
type HSV = { h: number; s: number; v: number };
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgbToHex = (r: number, g: number, b: number) => '#' + [r, g, b].map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('');
function rgbToHsv(r: number, g: number, b: number): HSV {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}
function hsvToRgb({ h, s, v }: HSV): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
  };
  return [f(5), f(3), f(1)];
}

const BASIC = [
  '#ff8080', '#ffff80', '#80ff80', '#00ff80', '#80ffff', '#0080ff', '#ff80c0', '#ff80ff',
  '#ff0000', '#ffff00', '#80ff00', '#00ff40', '#00ffff', '#0080c0', '#8080c0', '#ff00ff',
  '#804040', '#ff8040', '#00ff00', '#008080', '#004080', '#8080ff', '#800040', '#ff0080',
  '#800000', '#ff8000', '#008000', '#008040', '#0000ff', '#0000a0', '#800080', '#8000ff',
  '#400000', '#804000', '#004000', '#004040', '#000080', '#000040', '#400040', '#400080',
  '#000000', '#808000', '#808040', '#808080', '#408080', '#c0c0c0', '#404040', '#ffffff',
];

function useDrag(onPoint: (fx: number, fy: number) => void) {
  return (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const apply = (ev: { clientX: number; clientY: number }) =>
      onPoint(clamp((ev.clientX - r.left) / r.width, 0, 1), clamp((ev.clientY - r.top) / r.height, 0, 1));
    apply(e);
    const move = (ev: PointerEvent) => apply(ev);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
}

/** Paint's Edit colours dialog: basic and custom colours, a spectrum, and HSV / RGB / hex entry. */
export function EditColorsDialog() {
  const slot = useStore((s) => s.activeSlot);
  const c1 = useColor1();
  const c2 = useStore((s) => s.bgColor);
  const custom = useStore((s) => s.customColors);
  const [hsv, setHsv] = useState<HSV>(() => rgbToHsv(...hexToRgb(slot === 1 ? c1 : c2)));
  const [hexText, setHexText] = useState('');
  const rgb = hsvToRgb(hsv).map(Math.round) as [number, number, number];
  const hex = rgbToHex(...rgb);
  const hexFocused = useRef(false);
  useEffect(() => {
    if (!hexFocused.current) setHexText(hex);
  }, [hex]);

  const setHex = (h: string) => {
    if (/^#?[0-9a-f]{6}$/i.test(h)) setHsv(rgbToHsv(...hexToRgb(h)));
  };
  const close = () => st().setDialog(null);
  const ok = () => {
    setSlotColor(hex, slot);
    close();
  };
  const svDrag = useDrag((fx, fy) => setHsv((p) => ({ ...p, s: fx, v: 1 - fy })));
  const hueDrag = useDrag((_, fy) => setHsv((p) => ({ ...p, h: fy * 360 })));
  const num = (label: string, value: number, max: number, set: (n: number) => void) => (
    <label className="num">
      <span>{label}</span>
      <input type="number" min={0} max={max} value={Math.round(value)}
        onChange={(e) => set(clamp(Number(e.target.value) || 0, 0, max))} />
    </label>
  );
  const setRgb = (i: number, n: number) => {
    const next = [...rgb] as [number, number, number];
    next[i] = n;
    setHsv(rgbToHsv(...next));
  };

  return (
    <div className="modal-backdrop" {...backdropProps(close)}>
      <div className="modal edit-colors" role="dialog" aria-label="Edit colours"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') close();
          if (e.key === 'Enter') ok();
        }}>
        <div className="modal-title">
          <h2>Edit colours <span className="muted">— Colour {slot}</span></h2>
          <button className="rb close" onClick={close} title="Close">✕</button>
        </div>
        <div className="ec-body">
          <div className="ec-left">
            <div className="ec-label">Basic colours</div>
            <div className="ec-grid">
              {BASIC.map((c) => (
                <button key={c} className={`ec-cell ${c === hex ? 'on' : ''}`} style={{ background: c }} title={c} onClick={() => setHex(c)} />
              ))}
            </div>
            <div className="ec-label">Custom colours</div>
            <div className="ec-grid">
              {Array.from({ length: 16 }, (_, i) => custom[i]).map((c, i) => (
                <button key={i} className={`ec-cell ${c ? '' : 'empty'}`} style={{ background: c }} title={c ?? 'Empty'}
                  disabled={!c} onClick={() => c && setHex(c)} />
              ))}
            </div>
          </div>
          <div className="ec-right">
            <div className="ec-pickers">
              <div className="ec-sv" style={{ background: `hsl(${hsv.h}, 100%, 50%)` }} onPointerDown={svDrag}>
                <div className="ec-sv-white" />
                <div className="ec-sv-black" />
                <div className="ec-sv-dot" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%` }} />
              </div>
              <div className="ec-hue" onPointerDown={hueDrag}>
                <div className="ec-hue-mark" style={{ top: `${(hsv.h / 360) * 100}%` }} />
              </div>
            </div>
            <div className="ec-fields">
              <div className="ec-preview">
                <div style={{ background: slot === 1 ? c1 : c2 }} title="Current" />
                <div style={{ background: hex }} title="New" />
              </div>
              <div className="ec-cols">
                <div>
                  {num('Hue', hsv.h, 359, (n) => setHsv({ ...hsv, h: n }))}
                  {num('Sat', hsv.s * 100, 100, (n) => setHsv({ ...hsv, s: n / 100 }))}
                  {num('Val', hsv.v * 100, 100, (n) => setHsv({ ...hsv, v: n / 100 }))}
                </div>
                <div>
                  {num('Red', rgb[0], 255, (n) => setRgb(0, n))}
                  {num('Green', rgb[1], 255, (n) => setRgb(1, n))}
                  {num('Blue', rgb[2], 255, (n) => setRgb(2, n))}
                </div>
              </div>
              <label className="num hex">
                <span>Hex</span>
                <input value={hexText} spellCheck={false}
                  onFocus={() => (hexFocused.current = true)}
                  onBlur={() => {
                    hexFocused.current = false;
                    setHexText(hex);
                  }}
                  onChange={(e) => {
                    setHexText(e.target.value);
                    setHex(e.target.value.startsWith('#') ? e.target.value : '#' + e.target.value);
                  }} />
              </label>
            </div>
            <button className="wide" onClick={() => addCustomColor(hex)}>Add to custom colours</button>
          </div>
        </div>
        <div className="row end">
          <button onClick={close}>Cancel</button>
          <button className="primary" onClick={ok}>OK</button>
        </div>
      </div>
    </div>
  );
}
