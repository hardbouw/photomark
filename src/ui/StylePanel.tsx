import type { AnnotationType, Style } from '../doc/model';
import { useStore } from '../doc/store';
import { CROP_RATIOS } from '../canvas/EditorStage';
import { PALETTE, STYLE_FIELDS, toolDef } from '../tools/tools';

function Swatches({ value, onChange, allowNone }: { value: string | null; onChange: (c: string | null) => void; allowNone?: boolean }) {
  return (
    <div className="swatches">
      {allowNone && (
        <button className={`swatch none ${value === null ? 'on' : ''}`} title="None" onClick={() => onChange(null)} />
      )}
      {PALETTE.map((c) => (
        <button
          key={c}
          className={`swatch ${value?.toLowerCase() === c ? 'on' : ''}`}
          style={{ background: c }}
          title={c}
          onClick={() => onChange(c)}
        />
      ))}
      <label className="swatch custom" title="Custom colour" style={{ background: value && !PALETTE.includes(value.toLowerCase()) ? value : undefined }}>
        <input type="color" value={value ?? '#ffffff'} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  );
}

function Slider({ label, value, min, max, step = 1, unit = '', onChange }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void;
}) {
  return (
    <div className="field">
      <div className="field-label">
        <span>{label}</span>
        <span className="value">{Math.round(value * 10) / 10}{unit}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

function CropControls() {
  const ratio = useStore((s) => s.cropRatio);
  const draft = useStore((s) => s.cropDraft);
  const s = useStore.getState();
  return (
    <div className="panel-section">
      <h3>Crop</h3>
      <div className="chips">
        {CROP_RATIOS.map((r) => (
          <button key={r.id} className={`chip ${ratio === r.id ? 'on' : ''}`} onClick={() => s.setCropRatio(r.id)}>
            {r.label}
          </button>
        ))}
      </div>
      {draft && <p className="muted">{Math.round(draft.w)} × {Math.round(draft.h)} px</p>}
      <div className="row">
        <button onClick={() => s.cancelCrop()}>Cancel</button>
        <button className="primary" onClick={() => s.applyCrop()}>Apply</button>
      </div>
      <p className="muted">Enter applies · Esc cancels. Annotations outside the crop are kept, just hidden.</p>
    </div>
  );
}

export function StylePanel() {
  const doc = useStore((s) => s.doc);
  const tool = useStore((s) => s.tool);
  const selection = useStore((s) => s.selection);
  const annotations = useStore((s) => s.annotations);
  const toolStyles = useStore((s) => s.toolStyles);
  const setStyle = useStore((s) => s.setStyle);

  if (!doc) return <aside className="panel" />;
  if (tool === 'crop') return <aside className="panel"><CropControls /></aside>;

  const selected = annotations.filter((a) => selection.includes(a.id));
  let types: AnnotationType[];
  let style: Style;
  let title: string;
  if (selected.length) {
    types = Array.from(new Set(selected.map((a) => a.type)));
    style = selected[0].style;
    title = selected.length === 1 ? `${toolDef(selected[0].type).label}` : `${selected.length} selected`;
  } else if (tool !== 'select') {
    types = [tool];
    style = toolStyles[tool];
    title = toolDef(tool).label;
  } else {
    return (
      <aside className="panel">
        <div className="panel-section">
          <h3>Select</h3>
          <p className="muted">Pick a tool from the toolbar, or click an annotation to change it.</p>
          <p className="muted">Space+drag or two-finger scroll to pan · pinch or ⌘+scroll to zoom.</p>
        </div>
      </aside>
    );
  }

  const fields = new Set(types.flatMap((t) => STYLE_FIELDS[t]));
  const isText = types.every((t) => t === 'text');
  const hl = types.includes('highlighter');

  return (
    <aside className="panel">
      <div className="panel-section">
        <h3>{title}</h3>
        {fields.has('stroke') && (
          <div className="field">
            <div className="field-label"><span>{isText ? 'Text colour' : types.includes('redact') && types.length === 1 ? 'Cover colour' : 'Colour'}</span></div>
            <Swatches value={style.stroke} onChange={(c) => c && setStyle({ stroke: c })} />
          </div>
        )}
        {fields.has('strokeWidth') && (
          <Slider label="Stroke width" value={style.strokeWidth} min={hl ? 4 : 1} max={hl ? 60 : 24}
            onChange={(v) => setStyle({ strokeWidth: v })} />
        )}
        {fields.has('fontSize') && (
          <Slider label="Font size" value={style.fontSize} min={8} max={120} onChange={(v) => setStyle({ fontSize: v })} />
        )}
        {fields.has('textBg') && (
          <label className="check">
            <input type="checkbox" checked={style.textBg} onChange={(e) => setStyle({ textBg: e.target.checked })} />
            Background box
          </label>
        )}
        {fields.has('fill') && (!isText || style.textBg) && (
          <div className="field">
            <div className="field-label"><span>{isText ? 'Background' : 'Fill'}</span></div>
            <Swatches value={style.fill} allowNone={!types.includes('callout')} onChange={(c) => setStyle({ fill: c })} />
          </div>
        )}
        {fields.has('cornerRadius') && (
          <Slider label="Corner radius" value={style.cornerRadius} min={0} max={40} onChange={(v) => setStyle({ cornerRadius: v })} />
        )}
        {fields.has('blurStrength') && (
          <Slider label="Blur strength" value={style.blurStrength} min={2} max={60} onChange={(v) => setStyle({ blurStrength: v })} />
        )}
        {fields.has('pixelSize') && (
          <Slider label="Block size" value={style.pixelSize} min={3} max={60} onChange={(v) => setStyle({ pixelSize: v })} />
        )}
        {fields.has('opacity') && (
          <Slider label="Opacity" value={Math.round(style.opacity * 100)} min={10} max={100} unit="%"
            onChange={(v) => setStyle({ opacity: v / 100 })} />
        )}
        {(types.includes('blur') || types.includes('pixelate')) && (
          <p className="muted">Applied to the pixels on export, so the hidden content can't be recovered. For text that must stay secret, Redact is the safest.</p>
        )}
      </div>
      {selected.length > 0 && (
        <div className="panel-section">
          <p className="muted">⌘D duplicate · ⌘] / ⌘[ order · arrows nudge · ⌫ delete</p>
        </div>
      )}
    </aside>
  );
}
