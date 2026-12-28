import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../doc/store';
import { run } from '../commands';
import { refreshFloatTransparency } from '../canvas/pixels';
import type { BrushKind } from '../doc/model';
import {
  BRUSHES, SHAPES, SIZES, STYLE_FIELDS, type ToolId, isSelectTool, styleKeyFor, toolDef,
} from '../tools/tools';
import { Icon, brushIcon, shapeIcon } from './icons';
import { Dropdown, MenuItem, MenuSep, keepFocus, useCloseMenu } from './Menu';
import { ColorsGroup } from './Colors';
import { clearTransparency, removeBackground, setMatte } from '../canvas/transparencyActions';
import { aiCutout } from '../canvas/aiCutout';
import { FORM_KINDS } from '../tools/form';
import { K, isMac } from './keys';

const st = () => useStore.getState();

function tip(id: ToolId) {
  const t = toolDef(id);
  return `${t.label} (${t.key.toUpperCase()})`;
}

function ToolBtn({ id, icon, title }: { id: ToolId; icon: React.ReactNode; title?: string }) {
  const tool = useStore((s) => s.tool);
  const off = useStore((s) => !s.doc);
  return (
    <button className={`rb tool ${tool === id ? 'on' : ''}`} disabled={off} title={title ?? tip(id)}
      aria-pressed={tool === id} onMouseDown={keepFocus} onClick={() => st().setTool(id)}>
      {icon}
    </button>
  );
}

function Group({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`rgroup ${className}`}>
      <div className="rgroup-body">{children}</div>
      <div className="rgroup-label">{label}</div>
    </div>
  );
}

// ── top bar: File / View menus, Save, Undo, Redo ──────────────────
export function TopBar() {
  const doc = useStore((s) => s.doc);
  const canUndo = useStore((s) => s.canUndo);
  const canRedo = useStore((s) => s.canRedo);
  const grid = useStore((s) => s.showGrid);
  const rulers = useStore((s) => s.showRulers);
  const status = useStore((s) => s.showStatus);
  const isProject = useStore((s) => s.isProject);
  const off = !doc;
  return (
    <div className="topbar" data-tauri-drag-region>
      <Dropdown className="menu-btn" trigger="File">
        <MenuItem label="New" shortcut={K('⌘N')} onSelect={() => run('new-image')} />
        <MenuItem label="Open…" shortcut={K('⌘O')} onSelect={() => run('open')} />
        <MenuItem label="New from clipboard" shortcut={K('⌥⌘V')} onSelect={() => run('paste-image')} />
        <MenuSep />
        <MenuItem label="Save" shortcut={K('⌘S')} disabled={off} onSelect={() => run('save')} />
        <MenuItem label={isProject ? 'Export image…' : 'Save as / Export…'} shortcut={K('⇧⌘S')} disabled={off} onSelect={() => run('save-as')} />
        <MenuItem label="Save project (keeps objects editable)" shortcut={K('⌥⌘S')} disabled={off} onSelect={() => run('save-project')} />
        <MenuItem label="Save project as…" shortcut={K('⌥⇧⌘S')} disabled={off} onSelect={() => run('save-project-as')} />
        <MenuItem label="Copy result" shortcut={K('⇧⌘C')} disabled={off} onSelect={() => run('copy-result')} />
        <MenuSep />
        <MenuItem label="Image properties (resize)…" shortcut={K('⌥⌘I')} disabled={off} onSelect={() => run('resize')} />
        <MenuSep />
        <MenuItem label="Close image" shortcut={K('⌘W')} disabled={off} onSelect={() => run('close-image')} />
        <MenuSep />
        <MenuItem label="About PhotoMark" onSelect={() => run('about')} />
      </Dropdown>
      <Dropdown className="menu-btn" trigger="View">
        <MenuItem label="Zoom in" shortcut={K('⌘+')} disabled={off} onSelect={() => run('zoom-in')} />
        <MenuItem label="Zoom out" shortcut={K('⌘−')} disabled={off} onSelect={() => run('zoom-out')} />
        <MenuItem label="Actual size (100%)" shortcut={K('⌘1')} disabled={off} onSelect={() => run('zoom-100')} />
        <MenuItem label="Fit to window" shortcut={K('⌘0')} disabled={off} onSelect={() => run('zoom-fit')} />
        <MenuSep />
        <MenuItem label="Rulers" shortcut={K('⌘R')} checked={rulers} onSelect={() => run('toggle-rulers')} />
        <MenuItem label="Gridlines" shortcut={K('⌘G')} checked={grid} onSelect={() => run('toggle-grid')} />
        <MenuItem label="Status bar" checked={status} onSelect={() => run('toggle-status')} />
        <MenuSep />
        <MenuItem label="Full screen" shortcut={isMac ? '⌃⌘F' : 'F11'} onSelect={() => run('fullscreen')} />
      </Dropdown>
      <button className="rb preparer-btn" title="Image Preparer — remove the background, position the subject and export an exact-size PNG (opens its own window)"
        onMouseDown={keepFocus} onClick={() => run('image-preparer')}>{Icon.imagePreparer}Image Preparer</button>
      <div className="vsep" />
      <button className="rb small" disabled={off} title={`${isProject ? 'Save project' : 'Save'} (${K('⌘S')})`} onMouseDown={keepFocus} onClick={() => run('save')}>{Icon.save}</button>
      <button className="rb small" disabled={!canUndo} title={`Undo (${K('⌘Z')})`} onMouseDown={keepFocus} onClick={() => run('undo')}>{Icon.undo}</button>
      <button className="rb small" disabled={!canRedo} title={`Redo (${K('⇧⌘Z')})`} onMouseDown={keepFocus} onClick={() => run('redo')}>{Icon.redo}</button>
      <div className="spacer" data-tauri-drag-region />
      <button disabled={off} onClick={() => run('save-project')} title={`Save a project you can open again, with every object still editable (${K('⌥⌘S')})`}>Save project</button>
      <button disabled={off} onClick={() => run('save-as')} title={`Export / Save As (${K('⇧⌘S')})`}>Export</button>
      <button className="primary" disabled={off} onClick={() => run('copy-result')} title={`Copy the finished image (${K('⇧⌘C')})`}>Copy result</button>
    </div>
  );
}

// ── ribbon groups ─────────────────────────────────────────────────
function ClipboardGroup() {
  const doc = useStore((s) => s.doc);
  const hasSel = useStore((s) => !!s.pixelSel);
  return (
    <Group label="Clipboard">
      <Dropdown className="big" trigger={Icon.paste} title={`Paste (${K('⌘V')})`} split={() => run(doc ? 'paste' : 'paste-image')}>
        <MenuItem icon={Icon.paste} label="Paste" shortcut={K('⌘V')} onSelect={() => run(doc ? 'paste' : 'paste-image')} />
        <MenuItem label="Paste as new image" shortcut={K('⌥⌘V')} onSelect={() => run('paste-image')} />
        <MenuItem label="Paste from file…" shortcut={K('⌘O')} onSelect={() => run('open')} />
      </Dropdown>
      <div className="col">
        <button className="rb" disabled={!hasSel} title={`Cut (${K('⌘X')})`} onMouseDown={keepFocus} onClick={() => run('cut')}>{Icon.cut}</button>
        <button className="rb" disabled={!hasSel} title={`Copy (${K('⌘C')})`} onMouseDown={keepFocus} onClick={() => run('copy')}>{Icon.copy}</button>
      </div>
    </Group>
  );
}

function ImageGroup() {
  const tool = useStore((s) => s.tool);
  const off = useStore((s) => !s.doc);
  const hasSel = useStore((s) => !!s.pixelSel);
  const transparent = useStore((s) => s.transparentSel);
  const adjustOn = useStore((s) => !!s.adjust || s.dialog === 'adjust');
  const free = tool === 'free-select';
  const selActive = isSelectTool(tool);
  return (
    <Group label="Image">
      <Dropdown className={`big ${selActive ? 'on' : ''}`} disabled={off} trigger={free ? Icon.freeSelect : Icon.select}
        title={`Selection (${free ? 'F' : 'S'})`} split={() => st().setTool(free ? 'free-select' : 'rect-select')}>
        <div className="menu-head">Selection shapes</div>
        <MenuItem icon={Icon.select} label="Rectangle" shortcut="S" checked={tool === 'rect-select' || undefined}
          onSelect={() => st().setTool('rect-select')} />
        <MenuItem icon={Icon.freeSelect} label="Free-form" shortcut="F" checked={tool === 'free-select' || undefined}
          onSelect={() => st().setTool('free-select')} />
        <div className="menu-head">Selection options</div>
        <MenuItem icon={Icon.selectAll} label="Select all" shortcut={K('⌘A')} onSelect={() => {
          if (!isSelectTool(st().tool)) st().setTool('rect-select');
          run('select-all');
        }} />
        <MenuItem icon={Icon.invert} label="Invert selection" shortcut={K('⇧⌘I')} onSelect={() => {
          if (!isSelectTool(st().tool)) st().setTool('rect-select');
          run('invert-selection');
        }} />
        <MenuItem icon={Icon.trash} label="Delete" shortcut="⌫" disabled={!hasSel} onSelect={() => run('delete')} />
        <MenuItem icon={Icon.transparent} label="Transparent selection" checked={transparent} onSelect={() => {
          st().setPaintPrefs({ transparentSel: !transparent });
          refreshFloatTransparency();
        }} />
        <MenuSep />
        <MenuItem icon={Icon.crop} label="Crop to selection" shortcut={K('⇧⌘X')} disabled={!hasSel} onSelect={() => run('crop-selection')} />
      </Dropdown>
      <div className="col">
        <button className={`rb ${tool === 'crop' ? 'on' : ''}`} disabled={off} onMouseDown={keepFocus}
          title={hasSel ? `Crop to selection (${K('⇧⌘X')})` : 'Crop (C)'} onClick={() => run('crop')}>{Icon.crop}</button>
        <button className="rb" disabled={off} onMouseDown={keepFocus} title={`Resize (${K('⌥⌘I')})`} onClick={() => run('resize')}>{Icon.resize}</button>
      </div>
      <div className="col">
        <button className={`rb ${adjustOn ? 'on' : ''}`} disabled={off} onMouseDown={keepFocus}
          title={`Adjust — brightness, contrast, exposure, warmth… (${K('⇧⌘A')})`} onClick={() => run('adjust')}>{Icon.adjust}</button>
        <button className="rb" disabled={off} onMouseDown={keepFocus} title={`Canvas size — add space around the image (${K('⌥⌘C')})`}
          onClick={() => run('canvas-size')}>{Icon.canvasGrow}</button>
      </div>
      <div className="col">
        <Dropdown className="mini" disabled={off} trigger={Icon.rotate} title="Rotate">
          <MenuItem icon={Icon.rotateRight} label="Rotate right 90°" shortcut={K('⌥⌘R')} onSelect={() => run('rotate-right')} />
          <MenuItem icon={Icon.rotateLeft} label="Rotate left 90°" shortcut={K('⌥⌘L')} onSelect={() => run('rotate-left')} />
          <MenuItem icon={Icon.rotate180} label="Rotate 180°" onSelect={() => run('rotate-180')} />
        </Dropdown>
        <Dropdown className="mini" disabled={off} trigger={Icon.flip} title="Flip">
          <MenuItem icon={Icon.flipV} label="Flip vertical" onSelect={() => run('flip-v')} />
          <MenuItem icon={Icon.flipH} label="Flip horizontal" onSelect={() => run('flip-h')} />
        </Dropdown>
      </div>
    </Group>
  );
}

function ToolsGroup() {
  return (
    <Group label="Tools">
      <div className="grid3">
        <ToolBtn id="pencil" icon={Icon.pencil} />
        <ToolBtn id="bucket" icon={Icon.bucket} />
        <ToolBtn id="text" icon={Icon.text} />
        <ToolBtn id="eraser" icon={Icon.eraser} />
        <ToolBtn id="picker" icon={Icon.picker} />
        <ToolBtn id="magnifier" icon={Icon.magnifier} />
      </div>
    </Group>
  );
}

function TransparencyGroup() {
  const off = useStore((s) => !s.doc);
  const hasMask = useStore((s) => !!s.mask);
  const matte = useStore((s) => s.matte);
  const bgColor = useStore((s) => s.bgColor);
  return (
    <Group label="Transparency">
      <Dropdown className={`big ${hasMask ? 'on' : ''}`} disabled={off} trigger={Icon.removeBg}
        title="Remove background — makes the plain background around the subject transparent" split={() => removeBackground()}>
        <MenuItem icon={Icon.removeBg} label="Remove background" onSelect={() => removeBackground()} />
        <MenuItem icon={Icon.aiCutout} label="AI cut-out (keep the subject)" shortcut={K('⌥⇧⌘B')} onSelect={() => aiCutout()} />
        <MenuItem label="Re-detect background colour" disabled={!hasMask} onSelect={() => removeBackground({ redetect: true })} />
        <MenuItem label="Remove Colour 2 instead" onSelect={() => removeBackground({ bg: st().bgColor })} />
        <MenuItem icon={Icon.trash} label="Clear transparency" disabled={!hasMask} onSelect={() => clearTransparency()} />
        <div className="menu-head">Output background</div>
        <MenuItem icon={Icon.transparent} label="Transparent" checked={!matte} onSelect={() => setMatte(null)} />
        <MenuItem icon={<span className="mi-swatch" style={{ background: bgColor }} />} label="Fill with Colour 2"
          checked={!!matte} onSelect={() => setMatte(st().bgColor)} />
      </Dropdown>
      <div className="col">
        <ToolBtn id="wand" icon={Icon.wand} />
        <ToolBtn id="mask-eraser" icon={Icon.maskEraser} />
      </div>
    </Group>
  );
}

function BrushesGroup() {
  const tool = useStore((s) => s.tool);
  const brush = useStore((s) => s.brush);
  const off = useStore((s) => !s.doc);
  const marker = tool === 'highlighter';
  const on = tool === 'pen' || marker;
  const choose = (b: BrushKind) => {
    st().setPaintPrefs({ brush: b });
    st().setTool('pen');
  };
  const label = marker ? 'Marker (highlighter)' : BRUSHES.find((b) => b.id === brush)?.label ?? 'Brush';
  return (
    <Group label="Brushes">
      <Dropdown className={`big ${on ? 'on' : ''}`} disabled={off} trigger={brushIcon(marker ? 'marker' : brush)}
        title={`${label} (P)`} split={() => st().setTool(marker ? 'highlighter' : 'pen')}>
        {BRUSHES.map((b) => (
          <MenuItem key={b.id} icon={brushIcon(b.id)} label={b.label}
            checked={(tool === 'pen' && brush === b.id) || undefined} onSelect={() => choose(b.id)} />
        ))}
        <MenuItem icon={brushIcon('marker')} label="Marker (highlighter)" shortcut="H" checked={marker || undefined}
          onSelect={() => st().setTool('highlighter')} />
      </Dropdown>
    </Group>
  );
}

const BASIC_SHAPES: { id: string; tool: ToolId; label: string; icon: React.ReactNode; radius?: number }[] = [
  { id: 'line', tool: 'line', label: 'Line (L)', icon: Icon.line },
  { id: 'arrow', tool: 'arrow', label: 'Arrow (A)', icon: Icon.arrow },
  { id: 'ellipse', tool: 'ellipse', label: 'Oval (E)', icon: Icon.ellipse },
  { id: 'rect', tool: 'rect', label: 'Rectangle (R)', icon: Icon.rect, radius: 0 },
  { id: 'round-rect', tool: 'rect', label: 'Rounded rectangle', icon: Icon.roundRect, radius: 10 },
];

function ShapeGallery() {
  const close = useCloseMenu();
  const tool = useStore((s) => s.tool);
  const kind = useStore((s) => s.shapeKind);
  const rectRadius = useStore((s) => s.toolStyles.rect.cornerRadius);
  const pickBasic = (b: (typeof BASIC_SHAPES)[number]) => {
    st().setTool(b.tool);
    if (b.radius !== undefined) {
      const s = st();
      if (!s.selection.length) s.setStyle({ cornerRadius: b.radius });
    }
    close();
  };
  return (
    <div className="gallery">
      {BASIC_SHAPES.map((b) => {
        const on = tool === b.tool && (b.radius === undefined || (b.radius > 0) === (rectRadius > 0));
        return (
          <button key={b.id} className={`rb ${on ? 'on' : ''}`} title={b.label} onMouseDown={keepFocus} onClick={() => pickBasic(b)}>
            {b.icon}
          </button>
        );
      })}
      {SHAPES.map((sh) => (
        <button key={sh.id} className={`rb ${tool === 'shape' && kind === sh.id ? 'on' : ''}`} title={`${sh.label} (U)`}
          onMouseDown={keepFocus} onClick={() => {
            st().setPaintPrefs({ shapeKind: sh.id });
            st().setTool('shape');
            close();
          }}>
          {shapeIcon(sh.id)}
        </button>
      ))}
    </div>
  );
}

function ShapesGroup() {
  const tool = useStore((s) => s.tool);
  const kind = useStore((s) => s.shapeKind);
  const off = useStore((s) => !s.doc);
  const basic = BASIC_SHAPES.find((b) => b.tool === tool);
  const on = tool === 'shape' || !!basic;
  const icon = tool === 'shape' ? shapeIcon(kind) : basic ? basic.icon : Icon.shapes;
  return (
    <Group label="Shapes">
      <Dropdown className={`big ${on ? 'on' : ''}`} disabled={off} trigger={icon} title="Shapes"
        split={() => st().setTool(on ? tool : 'shape')}>
        <ShapeGallery />
      </Dropdown>
    </Group>
  );
}

function AnnotateGroup() {
  return (
    <Group label="Annotate">
      <div className="grid3">
        <ToolBtn id="select" icon={Icon.move} />
        <ToolBtn id="step" icon={Icon.step} />
        <ToolBtn id="callout" icon={Icon.callout} />
        <ToolBtn id="blur" icon={Icon.blur} />
        <ToolBtn id="pixelate" icon={Icon.pixelate} />
        <ToolBtn id="redact" icon={Icon.redact} />
      </div>
    </Group>
  );
}

function FormGroup() {
  const tool = useStore((s) => s.tool);
  const kind = useStore((s) => s.formKind);
  const off = useStore((s) => !s.doc);
  const on = tool === 'form';
  const cur = FORM_KINDS.find((k) => k.id === kind)!;
  return (
    <Group label="Form">
      <Dropdown className={`big ${on ? 'on' : ''}`} disabled={off} trigger={Icon.form}
        title={`Fill in form: ${cur.label} (O)`} split={() => st().setTool('form')}>
        {FORM_KINDS.map((k) => (
          <MenuItem key={k.id} icon={<span className="form-glyph">{k.glyph}</span>} label={k.label}
            checked={(on && kind === k.id) || undefined} onSelect={() => {
              st().setPaintPrefs({ formKind: k.id });
              st().setTool('form');
            }} />
        ))}
        <MenuSep />
        <MenuItem label="Draw signature…" onSelect={() => st().setDialog('signature')} />
      </Dropdown>
    </Group>
  );
}

function SizeGroup() {
  const target = useStore((s) => {
    const sel = s.annotations.filter((a) => s.selection.includes(a.id));
    if (sel.length) return sel.some((a) => STYLE_FIELDS[a.type].includes('strokeWidth')) ? sel[0].style.strokeWidth : null;
    const key = styleKeyFor(s.tool);
    return key && STYLE_FIELDS[key].includes('strokeWidth') ? s.toolStyles[key].strokeWidth : null;
  });
  const eraser = useStore((s) => s.tool === 'eraser' || s.tool === 'highlighter');
  const sizes = eraser ? [4, 8, 12, 16, 24, 32, 48, 60] : SIZES;
  return (
    <Group label="Size">
      <Dropdown className="big" disabled={target === null} trigger={Icon.size} title={target === null ? 'Size (choose a drawing tool)' : `Size: ${target}`}>
        {sizes.map((n) => (
          <MenuItem key={n} checked={target === n || undefined}
            icon={<span className="size-line" style={{ height: Math.min(14, Math.max(1, n / 2)) }} />}
            label={String(n)} onSelect={() => st().setStyle({ strokeWidth: n })} />
        ))}
      </Dropdown>
    </Group>
  );
}

/** Shows edge arrows when the ribbon is wider than the window, and lets the mouse wheel scroll it sideways. */
function useRibbonScroll() {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
    };
    const wheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    el.addEventListener('scroll', update, { passive: true });
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', update);
      el.removeEventListener('wheel', wheel);
    };
  }, []);
  const scrollBy = (dir: 1 | -1) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.6, behavior: 'smooth' });
  };
  return { ref, edges, scrollBy };
}

export function Ribbon() {
  const { ref, edges, scrollBy } = useRibbonScroll();
  return (
    <div className="ribbon-wrap">
    {edges.left && (
      <button className="ribbon-scroll left" title="Scroll the ribbon left" aria-label="Scroll the ribbon left"
        onMouseDown={keepFocus} onClick={() => scrollBy(-1)}>‹</button>
    )}
    {edges.right && (
      <button className="ribbon-scroll right" title="More tools" aria-label="Scroll the ribbon right"
        onMouseDown={keepFocus} onClick={() => scrollBy(1)}>›</button>
    )}
    <div className="ribbon" ref={ref}>
      <ClipboardGroup />
      <ImageGroup />
      <ToolsGroup />
      <TransparencyGroup />
      <BrushesGroup />
      <ShapesGroup />
      <AnnotateGroup />
      <FormGroup />
      <SizeGroup />
      <Group label="Colours" className="colors-group">
        <ColorsGroup />
      </Group>
    </div>
    </div>
  );
}
