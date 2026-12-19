import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../doc/store';
import { EditorStage } from '../../canvas/EditorStage';
import { run } from '../../commands';
import { BRUSHES, PALETTE, SHAPES, STYLE_FIELDS, type ToolId, isSelectTool, styleKeyFor } from '../../tools/tools';
import { Icon, brushIcon, shapeIcon } from '../icons';
import { OptionsBar } from '../OptionsBar';
import { setSlotColor, useColor1 } from '../Colors';
import { EditColorsDialog } from '../Colors';
import { NewImageDialog } from '../NewImageDialog';
import { ExportDialog } from '../ExportDialog';
import { ResizeDialog } from '../ResizeDialog';
import { CanvasSizeDialog } from '../CanvasSizeDialog';
import { SignatureDialog } from '../SignatureDialog';
import { AdjustSliders, resetAdjust } from '../AdjustPanel';
import { FormKindPicker } from '../OptionsBar';
import { textSession } from '../../canvas/textSession';
import { aiCutout } from '../../canvas/aiCutout';
import { removeBackground } from '../../canvas/transparencyActions';
import { dropSelection } from '../../canvas/pixels';
import { loadExportSettings } from '../../io/export';
import { pickImage, shareResult } from '../../io/mobile';
import { closeAbout } from '../about';
import './mobile.css';

const st = () => useStore.getState();
const CROP_MARGIN = 40; // px round the photo while cropping, clear of the Back-gesture strip

const svg = (children: React.ReactNode) => (
  <svg width="22" height="22" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
);
const M = {
  menu: svg(<path d="M3 5.5h14M3 10h14M3 14.5h14" />),
  share: svg(<><circle cx="5" cy="10" r="2.2" /><circle cx="15" cy="4.8" r="2.2" /><circle cx="15" cy="15.2" r="2.2" /><path d="m7 9 6-3M7 11l6 3" /></>),
  photo: svg(<><rect x="2.5" y="3.5" width="15" height="13" rx="2" /><circle cx="7" cy="8" r="1.5" /><path d="m3 15 4.5-4.5 3 3 2-2 4.5 4" /></>),
  camera: svg(<><path d="M3 6.5h3l1.5-2h5l1.5 2h3v9.5H3Z" /><circle cx="10" cy="11" r="3" /></>),
  newFile: svg(<><path d="M5 2.5h6.5L15 6v11.5H5Z" /><path d="M10 8.5v6M7 11.5h6" /></>),
  download: svg(<path d="M10 3v10m-4-4 4 4 4-4M4 17h12" />),
  grid: svg(<path d="M3 3h14v14H3ZM3 7.7h14M3 12.3h14M7.7 3v14M12.3 3v14" />),
  fit: svg(<path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4" />),
  info: svg(<><circle cx="10" cy="10" r="7.5" /><path d="M10 9v5M10 6.2v.1" /></>),
  close: svg(<path d="m5 5 10 10M15 5 5 15" />),
  up: svg(<path d="m5 12.5 5-5 5 5" />),
  down: svg(<path d="m5 7.5 5 5 5-5" />),
};

type TabId = 'draw' | 'shapes' | 'annotate' | 'select' | 'image';
const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: 'draw', label: 'Draw', icon: Icon.brush },
  { id: 'shapes', label: 'Shapes', icon: Icon.shapes },
  { id: 'annotate', label: 'Annotate', icon: Icon.callout },
  { id: 'select', label: 'Select', icon: Icon.select },
  { id: 'image', label: 'Image', icon: Icon.resize },
];
const TAB_TOOLS: Record<Exclude<TabId, 'image'>, ToolId[]> = {
  draw: ['pen', 'pencil', 'highlighter', 'eraser', 'bucket', 'picker'],
  shapes: ['line', 'rect', 'ellipse', 'shape'],
  annotate: ['arrow', 'text', 'form', 'step', 'callout', 'blur', 'pixelate', 'redact'],
  select: ['select', 'rect-select', 'free-select', 'crop', 'wand', 'mask-eraser'],
};
const TOOL_LABEL: Partial<Record<ToolId, string>> = {
  pen: 'Brush', pencil: 'Pencil', highlighter: 'Marker', eraser: 'Eraser', bucket: 'Fill', picker: 'Pick colour',
  form: 'Fill in form', line: 'Line', rect: 'Rectangle', ellipse: 'Oval', shape: 'Shape', arrow: 'Arrow', text: 'Text', step: 'Number',
  callout: 'Callout', blur: 'Blur', pixelate: 'Pixelate', redact: 'Redact', select: 'Move objects',
  'rect-select': 'Select area', 'free-select': 'Free select', crop: 'Crop', wand: 'Magic wand', 'mask-eraser': 'Erase to transparent',
};
const tabOf = (t: ToolId): TabId => (Object.keys(TAB_TOOLS) as (keyof typeof TAB_TOOLS)[]).find((k) => TAB_TOOLS[k].includes(t)) ?? 'draw';

function toolIcon(t: ToolId, brush: string, shapeKind: Parameters<typeof shapeIcon>[0]): React.ReactNode {
  switch (t) {
    case 'pen': return brushIcon(brush as Parameters<typeof brushIcon>[0]);
    case 'shape': return shapeIcon(shapeKind, 22);
    case 'rect-select': return Icon.select;
    case 'free-select': return Icon.freeSelect;
    case 'mask-eraser': return Icon.maskEraser;
    case 'select': return Icon.move;
    default: return (Icon as Record<string, React.ReactNode>)[t] ?? Icon.pointer;
  }
}

// ── top bar ───────────────────────────────────────────────────────
function TopBar({ onMenu }: { onMenu: () => void }) {
  const name = useStore((s) => s.doc?.name);
  const dirty = useStore((s) => s.dirty);
  const canUndo = useStore((s) => s.canUndo);
  const canRedo = useStore((s) => s.canRedo);
  return (
    <header className="m-top">
      <button className="m-icon" aria-label="Menu" onClick={onMenu}>{M.menu}</button>
      <div className="m-title">{name ? <>{name}{dirty && <span className="m-dot" title="Unsaved changes" />}</> : 'PhotoMark'}</div>
      {name && (
        <>
          <button className="m-icon" aria-label="Undo" disabled={!canUndo} onClick={() => run('undo')}>{Icon.undo}</button>
          <button className="m-icon" aria-label="Redo" disabled={!canRedo} onClick={() => run('redo')}>{Icon.redo}</button>
          <button className="m-icon" aria-label="Share" onClick={() => shareResult(loadExportSettings())}>{M.share}</button>
        </>
      )}
    </header>
  );
}

// ── side menu ─────────────────────────────────────────────────────
function Drawer({ onClose }: { onClose: () => void }) {
  const doc = useStore((s) => s.doc);
  const grid = useStore((s) => s.showGrid);
  const item = (icon: React.ReactNode, label: string, fn: () => void, disabled = false) => (
    <button className="m-drawer-item" disabled={disabled} onClick={() => { onClose(); fn(); }}>{icon}<span>{label}</span></button>
  );
  return (
    <div className="m-drawer-backdrop" onClick={onClose}>
      <nav className="m-drawer" onClick={(e) => e.stopPropagation()}>
        <div className="m-drawer-head">PhotoMark</div>
        {item(M.newFile, 'New blank image', () => run('new-image'))}
        {item(M.photo, 'Open from gallery', () => pickImage(false))}
        {item(M.camera, 'Take photo', () => pickImage(true))}
        <div className="m-sep" />
        {item(Icon.save, 'Save to gallery', () => run('save'), !doc)}
        {item(M.download, 'Export as…', () => run('save-as'), !doc)}
        {item(M.share, 'Share', () => shareResult(loadExportSettings()), !doc)}
        <div className="m-sep" />
        {item(M.fit, 'Fit to screen', () => run('zoom-fit'), !doc)}
        {item(M.grid, grid ? 'Hide gridlines' : 'Show gridlines', () => run('toggle-grid'), !doc)}
        {item(M.close, 'Close image', () => run('close-image'), !doc)}
        <div className="m-sep" />
        {item(M.info, 'About PhotoMark', () => run('about'))}
      </nav>
    </div>
  );
}

// ── options sheet: size, colours, then the desktop options bar ────
function SizeRow() {
  const target = useStore((s) => {
    const sel = s.annotations.filter((a) => s.selection.includes(a.id));
    if (sel.length) return sel.some((a) => STYLE_FIELDS[a.type].includes('strokeWidth')) ? sel[0].style.strokeWidth : null;
    const key = styleKeyFor(s.tool);
    return key && STYLE_FIELDS[key].includes('strokeWidth') ? s.toolStyles[key].strokeWidth : null;
  });
  if (target === null) return null;
  return (
    <label className="m-row">
      <span className="m-row-label">Size</span>
      <input type="range" min={1} max={60} value={target} onChange={(e) => st().setStyle({ strokeWidth: Number(e.target.value) })} />
      <span className="m-row-val">{target} px</span>
    </label>
  );
}

function ColourRow() {
  const c1 = useColor1();
  const c2 = useStore((s) => s.bgColor);
  const slot = useStore((s) => s.activeSlot);
  const cur = (slot === 1 ? c1 : c2).toLowerCase();
  return (
    <div className="m-colours">
      <div className="m-slots">
        <button className={`m-slot ${slot === 1 ? 'on' : ''}`} aria-label="Colour 1" onClick={() => st().setActiveSlot(1)}>
          <span style={{ background: c1 }} />
        </button>
        <button className={`m-slot ${slot === 2 ? 'on' : ''}`} aria-label="Colour 2 (background and fill)" onClick={() => st().setActiveSlot(2)}>
          <span style={{ background: c2 }} />
        </button>
      </div>
      <div className="m-swatches">
        {PALETTE.map((c) => (
          <button key={c} className={`m-swatch ${cur === c ? 'on' : ''}`} style={{ background: c }} aria-label={c}
            onClick={() => setSlotColor(c)} />
        ))}
        <button className="m-swatch more" aria-label="More colours" onClick={() => run('edit-colors')}>{Icon.rainbow}</button>
      </div>
    </div>
  );
}

function ToolExtras() {
  const tool = useStore((s) => s.tool);
  const brush = useStore((s) => s.brush);
  const kind = useStore((s) => s.shapeKind);
  if (tool === 'pen') {
    return (
      <div className="m-chips">
        {BRUSHES.map((b) => (
          <button key={b.id} className={`m-chip ${brush === b.id ? 'on' : ''}`} aria-label={b.label}
            onClick={() => st().setPaintPrefs({ brush: b.id })}>{brushIcon(b.id)}</button>
        ))}
      </div>
    );
  }
  if (tool === 'form') return <FormKindPicker chips />;
  if (tool === 'shape') {
    return (
      <div className="m-chips">
        {SHAPES.map((sh) => (
          <button key={sh.id} className={`m-chip ${kind === sh.id ? 'on' : ''}`} aria-label={sh.label}
            onClick={() => st().setPaintPrefs({ shapeKind: sh.id })}>{shapeIcon(sh.id, 22)}</button>
        ))}
      </div>
    );
  }
  return null;
}

/** Photo adjustments in the bottom sheet, so the image stays visible above while sliding. */
function AdjustSheet() {
  const any = useStore((s) => !!s.adjust);
  return (
    <div className="m-sheet m-adjust">
      <div className="m-sheet-head">
        <button className="m-text-btn" disabled={!any} onClick={resetAdjust}>Reset</button>
        <span>Adjust</span>
        <button className="m-text-btn primary" onClick={() => st().setDialog(null)}>Done</button>
      </div>
      <AdjustSliders />
    </div>
  );
}

function Sheet({ onClose }: { onClose: () => void }) {
  const tool = useStore((s) => s.tool);
  const usesColour = !['crop', 'rect-select', 'free-select', 'wand', 'mask-eraser', 'magnifier', 'blur', 'pixelate'].includes(tool);
  return (
    <div className="m-sheet">
      <button className="m-grip" aria-label="Hide options" onClick={onClose}><span /></button>
      <ToolExtras />
      <SizeRow />
      {usesColour && <ColourRow />}
      <div className="m-ob"><OptionsBar /></div>
    </div>
  );
}

// ── tool tray and tabs ────────────────────────────────────────────
function Tray({ tab, onToggleSheet }: { tab: TabId; onToggleSheet: () => void }) {
  const tool = useStore((s) => s.tool);
  const brush = useStore((s) => s.brush);
  const kind = useStore((s) => s.shapeKind);
  const c1 = useColor1();
  if (tab === 'image') {
    const act = (icon: React.ReactNode, label: string, fn: () => void) => (
      <button className="m-tool labelled" onClick={fn}>{icon}<span>{label}</span></button>
    );
    return (
      <div className="m-tray m-image-grid">
        {act(Icon.rotateLeft, 'Left', () => run('rotate-left'))}
        {act(Icon.rotateRight, 'Right', () => run('rotate-right'))}
        {act(Icon.flipH, 'Flip', () => run('flip-h'))}
        {act(Icon.flipV, 'Flip', () => run('flip-v'))}
        {act(Icon.crop, 'Crop', () => run('crop'))}
        {act(Icon.adjust, 'Adjust', () => st().setDialog('adjust'))}
        {act(Icon.resize, 'Resize', () => run('resize'))}
        {act(Icon.canvasGrow, 'Canvas', () => run('canvas-size'))}
        {act(Icon.aiCutout, 'AI cut-out', () => aiCutout())}
        {act(Icon.removeBg, 'Remove bg', () => removeBackground())}
      </div>
    );
  }
  return (
    <div className="m-tray">
      {TAB_TOOLS[tab].map((t) => (
        <button key={t} className={`m-tool ${tool === t ? 'on' : ''}`} aria-label={TOOL_LABEL[t]} aria-pressed={tool === t}
          onClick={() => (tool === t ? onToggleSheet() : st().setTool(t))}>
          {toolIcon(t, brush, kind)}
        </button>
      ))}
      <div className="m-spacer" />
      <button className="m-colour" aria-label="Colour and options" onClick={onToggleSheet}>
        <span style={{ background: c1 }} />
      </button>
    </div>
  );
}

function Tabs({ tab, onTab }: { tab: TabId; onTab: (t: TabId) => void }) {
  return (
    <nav className="m-tabs">
      {TABS.map((t) => (
        <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => onTab(t.id)}>
          {t.icon}<span>{t.label}</span>
        </button>
      ))}
    </nav>
  );
}

function Empty() {
  return (
    <div className="m-empty">
      <div className="m-empty-title">Edit a photo or screenshot</div>
      <p>Mark it up, blur or cover private details, crop it, then save or share.</p>
      <button className="m-big primary" onClick={() => pickImage(false)}>{M.photo}Open from gallery</button>
      <button className="m-big" onClick={() => pickImage(true)}>{M.camera}Take photo</button>
      <button className="m-big" onClick={() => run('new-image')}>{M.newFile}New blank image</button>
    </div>
  );
}

function Toast() {
  const toast = useStore((s) => s.toast);
  return toast ? <div className="m-toast">{toast}</div> : null;
}

type Bars = { top: boolean; bottom: boolean };
const BARS_KEY = 'photomark.mobileBars.v1';
function loadBars(): Bars {
  try {
    return { top: true, bottom: true, ...JSON.parse(localStorage.getItem(BARS_KEY) ?? '{}') };
  } catch {
    return { top: true, bottom: true };
  }
}

export function MobileApp() {
  const doc = useStore((s) => s.doc);
  const dialog = useStore((s) => s.dialog);
  const tool = useStore((s) => s.tool);
  const hasSel = useStore((s) => s.selection.length > 0 || !!s.pixelSel || !!s.cropDraft);
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [tab, setTab] = useState<TabId>(() => tabOf(st().tool));
  const [bars, setBars] = useState<Bars>(loadBars);

  // The image fills the screen: no margin around it, and small images are enlarged to fit.
  useEffect(() => {
    useStore.setState({ fitPadding: 0, fitFill: true });
    st().fit();
  }, []);

  const adjusting = dialog === 'adjust';
  // The adjust sheet swaps in for the tool bars: fit the photo into the space that is left, and back.
  useEffect(() => {
    if (!doc) return;
    const t = setTimeout(() => st().fit(), 80);
    return () => clearTimeout(t);
  }, [adjusting]);

  const toggleBar = (which: keyof Bars) => {
    const next = { ...bars, [which]: !bars[which] };
    setBars(next);
    try {
      localStorage.setItem(BARS_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable */
    }
    setTimeout(() => st().fit(), 80); // after the canvas has its new size
  };

  // Start on the brush the first time, since 'move objects' does nothing on an empty image.
  useEffect(() => {
    if (doc && st().tool === 'select' && !st().annotations.length) {
      st().setTool('pen');
      setTab('draw');
    }
  }, [doc]);

  const onTab = (t: TabId) => {
    setTab(t);
    setSheet(false);
    if (t !== 'image' && !TAB_TOOLS[t].includes(st().tool)) st().setTool(TAB_TOOLS[t][0]);
  };
  // While cropping, keep a margin round the photo: at the screen edge a corner handle sits where
  // Android's swipe-from-the-edge Back gesture starts, so dragging it would leave the editor.
  const cropping = tool === 'crop';
  useEffect(() => {
    if (!doc) return;
    useStore.setState({ fitPadding: cropping ? CROP_MARGIN : 0 });
    const t = setTimeout(() => st().fit(), 60);
    return () => clearTimeout(t);
  }, [cropping]);

  // Android Back (button or edge swipe), called by MainActivity. Returns true when handled here;
  // false lets Android close the app (only from the start screen).
  const ui = useRef({ menu, sheet });
  ui.current = { menu, sheet };
  useEffect(() => {
    let armedUntil = 0;
    (window as unknown as { __pmBack?: () => boolean }).__pmBack = () => {
      const s = st();
      if (closeAbout()) return true;
      if (ui.current.menu) { setMenu(false); return true; }
      if (s.dialog) { s.setDialog(null); return true; }
      if (s.cropDraft) { s.cancelCrop(); return true; }
      if (textSession.current) { textSession.current.finish(); return true; }
      if (s.pixelSel) { dropSelection(); return true; }
      if (s.wandSel) { s.setWandSel(null); return true; }
      if (s.selection.length) { s.setSelection([]); return true; }
      if (ui.current.sheet) { setSheet(false); return true; }
      if (!s.doc) return false;
      if (s.dirty && Date.now() > armedUntil) {
        armedUntil = Date.now() + 3000;
        s.showToast('Unsaved changes. Press Back again to close the image.');
        return true;
      }
      armedUntil = 0;
      s.closeDoc();
      return true;
    };
    return () => { delete (window as unknown as { __pmBack?: () => boolean }).__pmBack; };
  }, []);

  // Crop, selections and selected objects bring their own buttons (Apply, Done, Delete…).
  const showSheet = sheet || (hasSel && (tool === 'crop' || isSelectTool(tool) || tool === 'select'));

  return (
    <div className="m-app">
      {(bars.top || !doc) && <TopBar onMenu={() => setMenu(true)} />}
      <main className="m-canvas">
        {doc ? <EditorStage /> : <Empty />}
        {doc && (
          <>
            <button className="m-bar-toggle top" aria-label={bars.top ? 'Hide top bar' : 'Show top bar'}
              onClick={() => toggleBar('top')}>{bars.top ? M.up : M.down}</button>
            <button className="m-bar-toggle bottom" aria-label={bars.bottom ? 'Hide tool bars' : 'Show tool bars'}
              onClick={() => toggleBar('bottom')}>{bars.bottom ? M.down : M.up}</button>
          </>
        )}
        <Toast />
      </main>
      {doc && adjusting && <AdjustSheet />}
      {doc && !adjusting && bars.bottom && showSheet && <Sheet onClose={() => setSheet(false)} />}
      {doc && bars.bottom && !adjusting && <Tray tab={tab} onToggleSheet={() => setSheet((v) => !v)} />}
      {doc && bars.bottom && !adjusting && <Tabs tab={tab} onTab={onTab} />}
      {menu && <Drawer onClose={() => setMenu(false)} />}
      {dialog === 'export' && doc && <ExportDialog />}
      {dialog === 'resize' && doc && <ResizeDialog />}
      {dialog === 'colors' && <EditColorsDialog />}
      {dialog === 'new' && <NewImageDialog />}
      {dialog === 'canvas' && doc && <CanvasSizeDialog />}
      {dialog === 'signature' && <SignatureDialog />}
    </div>
  );
}
