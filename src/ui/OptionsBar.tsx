import type React from 'react';
import type { Style } from '../doc/model';
import { useStore } from '../doc/store';
import { CROP_RATIOS } from '../canvas/EditorStage';
import { refreshFloatTransparency, setSelectionBackground } from '../canvas/pixels';
import { run } from '../commands';
import { FONTS, FONT_SIZES, PALETTE, STYLE_FIELDS, type StyleKey, isSelectTool, styleKeyFor, toolDef, typeLabel } from '../tools/tools';
import { Icon } from './icons';
import { Dropdown, MenuItem, keepFocus } from './Menu';
import { MAX_FEATHER, MAX_TOLERANCE } from '../canvas/transparency';
import { clearTransparency, removeBackground, setMatte, updateRemoval, wandDelete } from '../canvas/transparencyActions';
import { aiCutout } from '../canvas/aiCutout';
import { type CaseMode, boldCase } from '../canvas/richText';
import { textSession } from '../canvas/textSession';
import { FORM_KINDS } from '../tools/form';
import { K } from './keys';

const st = () => useStore.getState();

function Toggle({ on, title, onClick, children }: { on?: boolean; title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className={`rb ${on ? 'on' : ''}`} title={title} aria-pressed={on} onMouseDown={keepFocus} onClick={onClick}>
      {children}
    </button>
  );
}

function Btn({ title, onClick, disabled, children }: { title: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button className="ob-btn" title={title} disabled={disabled} onMouseDown={keepFocus} onClick={onClick}>{children}</button>
  );
}

function Range({ label, value, min, max, unit = '', onChange }: {
  label: string; value: number; min: number; max: number; unit?: string; onChange: (v: number) => void;
}) {
  return (
    <label className="ob-range" title={label}>
      <span>{label}</span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="val">{Math.round(value)}{unit}</span>
    </label>
  );
}

const Sep = () => <div className="ob-sep" />;

function fontLabel(css: string) {
  return FONTS.find((f) => f.css === css)?.label ?? css.split(',')[0].replace(/"/g, '');
}

/** Proper / Sentence case with bold first letters: on the highlighted text, or on the selected text objects. */
function applyCase(mode: CaseMode) {
  if (textSession.current) return textSession.current.changeCase(mode);
  const s = st();
  s.updateAnnotations(s.selection, (a) => (a.props.text ? boldCase(a, 0, a.props.text.length, mode) : a));
}

function CaseButton() {
  const usable = useStore((s) => !!s.textFmt || s.selection.length > 0);
  return (
    <Dropdown className="ob-case" disabled={!usable} split={() => applyCase('proper')} trigger={<span><b>A</b>a <b>B</b>b</span>}
      title="Proper Case with bold first letters — highlight the text to change first">
      <MenuItem label={<span><b>P</b>roper <b>C</b>ase, <b>E</b>ach <b>W</b>ord</span>} onSelect={() => applyCase('proper')} />
      <MenuItem label={<span><b>S</b>entence case, first letter only</span>} onSelect={() => applyCase('sentence')} />
    </Dropdown>
  );
}

function TextControls({ style, isText }: { style: Style; isText: boolean }) {
  const set = (p: Partial<Style>) => st().setStyle(p);
  return (
    <>
      <Dropdown className="ob-select font" trigger={<span style={{ fontFamily: style.fontFamily }}>{fontLabel(style.fontFamily)}</span>} title="Font">
        <div className="menu-scroll">
          {FONTS.map((f) => (
            <MenuItem key={f.label} checked={f.css === style.fontFamily || undefined}
              label={<span style={{ fontFamily: f.css }}>{f.label}</span>} onSelect={() => set({ fontFamily: f.css })} />
          ))}
        </div>
      </Dropdown>
      <Dropdown className="ob-select size" trigger={<span>{Math.round(style.fontSize)}</span>} title="Font size">
        <div className="menu-scroll">
          {FONT_SIZES.map((n) => (
            <MenuItem key={n} checked={Math.round(style.fontSize) === n || undefined} label={String(n)} onSelect={() => set({ fontSize: n })} />
          ))}
        </div>
      </Dropdown>
      <Sep />
      <Toggle on={style.bold} title="Bold" onClick={() => set({ bold: !style.bold })}>{Icon.bold}</Toggle>
      <Toggle on={style.italic} title="Italic" onClick={() => set({ italic: !style.italic })}>{Icon.italic}</Toggle>
      <Toggle on={style.underline} title="Underline" onClick={() => set({ underline: !style.underline })}>{Icon.underline}</Toggle>
      <Toggle on={style.strike} title="Strikethrough" onClick={() => set({ strike: !style.strike })}>{Icon.strike}</Toggle>
      <CaseButton />
      <Sep />
      <Toggle on={(style.align ?? 'left') === 'left'} title="Align left" onClick={() => set({ align: 'left' })}>{Icon.alignLeft}</Toggle>
      <Toggle on={style.align === 'center'} title="Align centre" onClick={() => set({ align: 'center' })}>{Icon.alignCenter}</Toggle>
      <Toggle on={style.align === 'right'} title="Align right" onClick={() => set({ align: 'right' })}>{Icon.alignRight}</Toggle>
      {isText && (
        <>
          <Sep />
          <label className="ob-check" onMouseDown={keepFocus}>
            <input type="checkbox" checked={style.textBg} tabIndex={-1}
              onChange={(e) => set(e.target.checked ? { textBg: true, fill: st().bgColor } : { textBg: false })} />
            Background fill
            {style.textBg && <span className="ob-swatch" style={{ background: style.fill ?? '#fff' }} title="Uses Colour 2" />}
          </label>
        </>
      )}
    </>
  );
}

function OutlineFill({ style, fill, outline }: { style: Style; fill: boolean; outline: boolean }) {
  const set = (p: Partial<Style>) => st().setStyle(p);
  return (
    <>
      {outline && (
        <Dropdown className="ob-select" title="Outline" trigger={<span>Outline: {style.strokeWidth > 0 ? 'Solid' : 'None'}</span>}>
          <MenuItem label="No outline" checked={style.strokeWidth === 0 || undefined} onSelect={() => set({ strokeWidth: 0 })} />
          <MenuItem label="Solid colour (Colour 1)" checked={style.strokeWidth > 0 || undefined}
            onSelect={() => style.strokeWidth === 0 && set({ strokeWidth: 3 })} />
        </Dropdown>
      )}
      {fill && (
        <Dropdown className="ob-select" title="Fill" trigger={
          <span className="ob-fill">Fill: {style.fill ? <span className="ob-swatch" style={{ background: style.fill }} /> : 'None'}</span>
        }>
          <MenuItem label="No fill" checked={!style.fill || undefined} onSelect={() => set({ fill: null })} />
          <MenuItem label="Solid colour (Colour 2)" checked={!!style.fill || undefined} onSelect={() => set({ fill: st().bgColor })} />
        </Dropdown>
      )}
    </>
  );
}

/** Background colour of the selected pixels (for opaque selections). */
function SelectionBackground() {
  const hasSel = useStore((s) => !!s.pixelSel);
  const bg = useStore((s) => (s.pixelSel?.kind === 'float' ? s.pixelSel.bg ?? null : null));
  const colour2 = useStore((s) => s.bgColor);
  const custom = useStore((s) => s.customColors);
  return (
    <Dropdown className="ob-select" disabled={!hasSel} title="Change the background colour of the selected area" trigger={
        <span className="ob-fill">Background: {bg ? <span className="ob-swatch" style={{ background: bg }} /> : 'Original'}</span>
      }>
        <MenuItem label="Original" checked={!bg || undefined} onSelect={() => setSelectionBackground(null)} />
        <MenuItem icon={<span className="mi-swatch" style={{ background: colour2 }} />} label="Colour 2" onSelect={() => setSelectionBackground(colour2)} />
        <div className="sel-bg-grid">
          {[...PALETTE, ...custom].map((c, i) => (
            <button key={i} className={`pal ${c === bg ? 'on' : ''}`} style={{ background: c }} title={c}
              onMouseDown={keepFocus} onClick={() => setSelectionBackground(c)} />
          ))}
        </div>
        <label className="sel-bg-any" onMouseDown={(e) => e.stopPropagation()}>
          Any colour
          <input type="color" value={bg ?? colour2} onChange={(e) => setSelectionBackground(e.target.value)} />
        </label>
    </Dropdown>
  );
}

function SelectionOptions() {
  const hasSel = useStore((s) => !!s.pixelSel);
  const transparent = useStore((s) => s.transparentSel);
  return (
    <>
      <Toggle on={transparent} title="Transparent selection — leaves out Colour 2 pixels when moving or pasting" onClick={() => {
        st().setPaintPrefs({ transparentSel: !transparent });
        refreshFloatTransparency();
      }}>{Icon.transparent}</Toggle>
      <span className="ob-text">Transparent selection</span>
      {!transparent && <SelectionBackground />}
      <Sep />
      <Btn title={K('Select all (⌘A)')} onClick={() => run('select-all')}>Select all</Btn>
      <Btn title={K('Invert selection (⇧⌘I)')} onClick={() => run('invert-selection')}>Invert</Btn>
      <Btn title="Fill with Colour 2 (⌫)" disabled={!hasSel} onClick={() => run('delete')}>Delete</Btn>
      <Btn title={K('Crop to selection (⇧⌘X)')} disabled={!hasSel} onClick={() => run('crop-selection')}>Crop</Btn>
      <Sep />
      <Toggle title="Rotate selection left" onClick={() => hasSel && run('rotate-left')}>{Icon.rotateLeft}</Toggle>
      <Toggle title="Rotate selection right" onClick={() => hasSel && run('rotate-right')}>{Icon.rotateRight}</Toggle>
      <Toggle title="Flip selection horizontally" onClick={() => hasSel && run('flip-h')}>{Icon.flipH}</Toggle>
      <Toggle title="Flip selection vertically" onClick={() => hasSel && run('flip-v')}>{Icon.flipV}</Toggle>
      {hasSel && <><Sep /><Btn title="Place the selection (Esc)" onClick={() => run('deselect')}>Done</Btn></>}
    </>
  );
}

/** Image Preparer's background-removal settings: they rebuild the mask from the border (replacing wand/eraser edits). */
function RemovalOptions() {
  const mask = useStore((s) => s.mask);
  const tol = useStore((s) => s.removeTolerance);
  const feather = useStore((s) => s.removeFeather);
  const bgColor = useStore((s) => s.bgColor);
  if (!mask) {
    return (
      <>
        <button className="ob-btn primary" title="Make the plain background around the subject transparent" onClick={() => removeBackground()}>
          Remove background
        </button>
        <Btn title="Keep the main subject (person, product, pet…) and remove everything else — runs on this device" onClick={() => aiCutout()}>
          {Icon.aiCutout} AI cut-out
        </Btn>
        <Btn title="Remove the Colour 2 background instead of the detected one" onClick={() => removeBackground({ bg: bgColor })}>
          <span className="ob-swatch" style={{ background: bgColor }} /> Remove Colour 2
        </Btn>
      </>
    );
  }
  if (mask.ai) {
    return (
      <>
        <span className="ob-text">{K('AI cut-out · touch up with the Transparency eraser (⌥ restores)')}</span>
        <Btn title="Run the AI cut-out again" onClick={() => aiCutout()}>Redo</Btn>
        <Btn title="Switch to removing a plain background colour" onClick={() => removeBackground({ redetect: true })}>Colour removal</Btn>
        <Sep />
        <OutputMatte />
        <Btn title="Make the whole image opaque again" onClick={() => clearTransparency()}>Clear</Btn>
      </>
    );
  }
  return (
    <>
      <span className="ob-text" title="Background colour being removed">
        Removing <span className="ob-swatch" style={{ background: mask.bg }} />
      </span>
      <Btn title="Keep the main subject and remove everything else (AI, on this device)" onClick={() => aiCutout()}>AI cut-out</Btn>
      <Btn title="Detect the background colour again" onClick={() => removeBackground({ redetect: true })}>Detect</Btn>
      <Btn title="Remove Colour 2 instead" onClick={() => updateRemoval({ bg: bgColor })}>
        <span className="ob-swatch" style={{ background: bgColor }} />
      </Btn>
      <Range label="Tolerance" value={mask.tolerance ?? tol} min={1} max={MAX_TOLERANCE} onChange={(v) => updateRemoval({ tolerance: v })} />
      <Range label="Feather" value={mask.feather ?? feather} min={0} max={MAX_FEATHER} unit=" px" onChange={(v) => updateRemoval({ feather: v })} />
      <Sep />
      <OutputMatte />
      <Btn title="Make the whole image opaque again" onClick={() => clearTransparency()}>Clear</Btn>
    </>
  );
}

function OutputMatte() {
  const matte = useStore((s) => s.matte);
  const bgColor = useStore((s) => s.bgColor);
  return (
    <Dropdown className="ob-select" title="Background in exports and copies" trigger={
      <span className="ob-fill">Output: {matte ? <span className="ob-swatch" style={{ background: matte }} /> : 'Transparent'}</span>
    }>
      <MenuItem label="Transparent" checked={!matte || undefined} onSelect={() => setMatte(null)} />
      <MenuItem label="Fill with Colour 2" checked={!!matte || undefined} onSelect={() => setMatte(bgColor)} />
    </Dropdown>
  );
}

/** Which stamp the Form tool places. */
export function FormKindPicker({ chips = false }: { chips?: boolean }) {
  const kind = useStore((s) => s.formKind);
  const pick = (k: (typeof FORM_KINDS)[number]['id']) => st().setPaintPrefs({ formKind: k });
  return (
    <div className={chips ? 'chips form-kinds' : 'ob-group form-kinds-bar'}>
      {FORM_KINDS.map((k) => (
        <button key={k.id} className={chips ? `chip ${kind === k.id ? 'on' : ''}` : `rb ${kind === k.id ? 'on' : ''}`}
          title={k.label} aria-pressed={kind === k.id} onMouseDown={keepFocus} onClick={() => pick(k.id)}>
          <span className="form-glyph">{k.glyph}</span>{chips ? k.label : <span className="ob-label">{k.label}</span>}
        </button>
      ))}
      <button className={chips ? 'chip' : 'ob-btn'} title="Draw or change your saved signature"
        onMouseDown={keepFocus} onClick={() => st().setDialog('signature')}>Edit signature…</button>
    </div>
  );
}

function WandOptions() {
  const tol = useStore((s) => s.wandTolerance);
  const hasSel = useStore((s) => !!s.wandSel);
  return (
    <>
      <Range label="Wand tolerance" value={tol} min={1} max={MAX_TOLERANCE} onChange={(v) => st().setPaintPrefs({ wandTolerance: v })} />
      <Btn title="Make the selected pixels transparent (⌫)" disabled={!hasSel} onClick={() => wandDelete()}>Delete selected</Btn>
      <Btn title="Clear the wand selection (Esc)" disabled={!hasSel} onClick={() => st().setWandSel(null)}>Clear selection</Btn>
      <Sep />
      <RemovalOptions />
    </>
  );
}

function MaskEraserOptions() {
  const size = useStore((s) => s.eraserSize);
  const hardness = useStore((s) => s.eraserHardness);
  const shape = useStore((s) => s.eraserShape);
  const restore = useStore((s) => s.eraserRestore);
  const set = st().setPaintPrefs;
  return (
    <>
      <Toggle on={!restore} title="Erase to transparency" onClick={() => set({ eraserRestore: false })}><span className="ob-label">Erase</span></Toggle>
      <Toggle on={restore} title={K('Bring erased pixels back (or hold ⌥ while erasing)')} onClick={() => set({ eraserRestore: true })}><span className="ob-label">Restore</span></Toggle>
      <Sep />
      <Range label="Size" value={size} min={4} max={200} unit=" px" onChange={(v) => set({ eraserSize: v })} />
      <Range label="Hardness" value={Math.round(hardness * 100)} min={0} max={100} unit="%" onChange={(v) => set({ eraserHardness: v / 100 })} />
      <Toggle on={shape === 'circle'} title="Round brush" onClick={() => set({ eraserShape: 'circle' })}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
      </Toggle>
      <Toggle on={shape === 'square'} title="Square brush" onClick={() => set({ eraserShape: 'square' })}>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><rect x="2" y="2" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
      </Toggle>
      <Sep />
      <RemovalOptions />
    </>
  );
}

function CropOptions() {
  const ratio = useStore((s) => s.cropRatio);
  const draft = useStore((s) => s.cropDraft);
  return (
    <>
      <span className="ob-text">Aspect</span>
      {CROP_RATIOS.map((r) => (
        <button key={r.id} className={`ob-btn ${ratio === r.id ? 'on' : ''}`} onClick={() => st().setCropRatio(r.id)}>{r.label}</button>
      ))}
      {draft && <span className="ob-text muted">{Math.round(draft.w)} × {Math.round(draft.h)} px</span>}
      <Sep />
      <Btn title="Esc" onClick={() => st().cancelCrop()}>Cancel</Btn>
      <button className="ob-btn primary" title="Enter" onClick={() => st().applyCrop()}>Apply</button>
    </>
  );
}

/** Context toolbar under the ribbon, like Paint's text toolbar: options for the current tool or the selected objects. */
export function OptionsBar() {
  const doc = useStore((s) => s.doc);
  const tool = useStore((s) => s.tool);
  const selection = useStore((s) => s.selection);
  const annotations = useStore((s) => s.annotations);
  const toolStyles = useStore((s) => s.toolStyles);
  const textFmt = useStore((s) => s.textFmt);
  if (!doc) return null;

  let content: React.ReactNode = null;
  if (tool === 'crop') content = <CropOptions />;
  else if (isSelectTool(tool)) content = <SelectionOptions />;
  else if (tool === 'wand') content = <WandOptions />;
  else if (tool === 'mask-eraser') content = <MaskEraserOptions />;
  else if (tool === 'picker' || tool === 'magnifier') content = <span className="ob-text muted">{toolDef(tool).hint}</span>;
  else {
    const selected = textFmt ? [textFmt] : annotations.filter((a) => selection.includes(a.id));
    const key = styleKeyFor(tool);
    let types: StyleKey[];
    let style: Style;
    let title: string | null = null;
    if (selected.length) {
      types = Array.from(new Set(selected.map((a) => a.type)));
      style = selected[0].style;
      title = selected.length === 1 ? typeLabel(selected[0].type) : `${selected.length} objects`;
    } else if (key) {
      types = [key];
      style = toolStyles[key];
    } else {
      return null;
    }
    const fields = new Set(types.flatMap((t) => STYLE_FIELDS[t]));
    const textish = types.every((t) => t === 'text' || t === 'callout');
    const shapeish = types.every((t) => t === 'rect' || t === 'ellipse' || t === 'shape');
    const set = (p: Partial<Style>) => st().setStyle(p);
    content = (
      <>
        {title && <span className="ob-title">{title}</span>}
        {tool === 'form' && !selected.length && <><FormKindPicker /><Sep /></>}
        {textish && <TextControls style={style} isText={types.every((t) => t === 'text')} />}
        {shapeish && <OutlineFill style={style} fill={fields.has('fill')} outline />}
        {fields.has('cornerRadius') && (
          <Range label="Corners" value={style.cornerRadius} min={0} max={40} onChange={(v) => set({ cornerRadius: v })} />
        )}
        {fields.has('blurStrength') && (
          <Range label="Blur" value={style.blurStrength} min={2} max={60} onChange={(v) => set({ blurStrength: v })} />
        )}
        {fields.has('pixelSize') && (
          <Range label="Block size" value={style.pixelSize} min={3} max={60} onChange={(v) => set({ pixelSize: v })} />
        )}
        {fields.has('tolerance') && (
          <Range label="Tolerance" value={style.tolerance} min={0} max={100} unit="%" onChange={(v) => set({ tolerance: v })} />
        )}
        {fields.has('opacity') && (
          <Range label="Opacity" value={Math.round(style.opacity * 100)} min={10} max={100} unit="%"
            onChange={(v) => set({ opacity: v / 100 })} />
        )}
        {tool === 'eraser' && !selected.length && <span className="ob-text muted">Erases to Colour 2 · Size sets the width</span>}
        {(types.includes('blur') || types.includes('pixelate')) && (
          <span className="ob-text muted" title="For text that must stay secret, Redact is the safest.">Applied to the pixels on export</span>
        )}
        {selected.length > 0 && tool === 'select' && (
          <>
            <Sep />
            <Btn title={K('Duplicate (⌘D)')} onClick={() => run('duplicate')}>Duplicate</Btn>
            <Btn title={K('Bring forward (⌘])')} onClick={() => run('bring-forward')}>Forward</Btn>
            <Btn title={K('Send backward (⌘[)')} onClick={() => run('send-backward')}>Backward</Btn>
            <Btn title="Delete (⌫)" onClick={() => run('delete')}>Delete</Btn>
          </>
        )}
      </>
    );
  }
  if (!content) return null;
  return (
    <div className="optionsbar-wrap">
      <div className="optionsbar">{content}</div>
    </div>
  );
}
