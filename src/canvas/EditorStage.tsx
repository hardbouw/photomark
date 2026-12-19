import { useShallow } from 'zustand/react/shallow';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Konva from 'konva';
import { Circle, Group, Image as KImage, Layer, Line, Rect, Shape, Stage, Transformer } from 'react-konva';
import { type Annotation, type Rect as R, cropOrFull, isExpanded, isRegion, newId } from '../doc/model';
import { displayTransforms, useStore } from '../doc/store';
import { type ToolId, isSelectTool, styleKeyFor } from '../tools/tools';
import { formText, loadSignature, signatureCanvas } from '../tools/form';
import {
  bucketFill, floatAnnotation, liftSelection, makeSel, pointInSel, sampleColor, stampFloat,
} from './pixels';
import { AnnotationNode, useStepNumbers } from './AnnotationNode';
import { annotationTransform, contentPlacement, docToLayer, docToScreen, refs, uprightFrame } from './geometry';
import { TextEditor } from './TextEditor';
import { isTextBox, layoutText, resizeTextBox, scaleText } from './richText';
import { textSession } from './textSession';
import { isTextEntry } from '../commands';
import { blankMask, compositeRegion, maskedPreview, previewPixels, primeMaskedPreview, selectionOverlay, spillColour, stamp } from './transparency';
import { wandClick } from './transparencyActions';
import { isMobileLayout } from '../io/mobile';
import { adjusted } from './adjust';
import { outsideStrips, smartFill } from './canvasFill';
import type { AlphaMask } from '../doc/model';

type Pt = { x: number; y: number };

type Interaction =
  | { kind: 'pan'; start: Pt; startPan: Pt }
  | { kind: 'marquee'; start: Pt; additive: boolean }
  | { kind: 'text'; a: Annotation; isNew: boolean; start: Pt; startDoc: Pt; moved?: boolean }
  | { kind: 'draw'; tool: ToolId; start: Pt; startDoc: Pt; base: Annotation }
  | { kind: 'pixsel'; free: boolean; start: Pt; pts: number[] }
  | { kind: 'move-float'; id: string; startDoc: Pt; orig: Annotation; merge: boolean }
  | { kind: 'mask-erase'; base: AlphaMask; data: Uint8ClampedArray; canvas: HTMLCanvasElement; last: Pt; restore: boolean };

/** Checkerboard shown behind transparent pixels (a fixed screen-size pattern). */
let checkerCanvas: HTMLCanvasElement | null = null;
function checker() {
  if (checkerCanvas) return checkerCanvas;
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 16, 16);
  g.fillStyle = '#d9d9d9';
  g.fillRect(0, 0, 8, 8);
  g.fillRect(8, 8, 8, 8);
  return (checkerCanvas = c);
}

const ALL_ANCHORS = ['top-left', 'top-center', 'top-right', 'middle-left', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right'];
const CORNER_ANCHORS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
/** Free-standing text: corners scale the letters, the sides turn it into a wrapping box. */
const TEXT_ANCHORS = [...CORNER_ANCHORS, 'middle-left', 'middle-right'];

const DRAW_TOOLS: ToolId[] = ['arrow', 'line', 'rect', 'ellipse', 'pen', 'pencil', 'highlighter', 'eraser', 'shape', 'blur', 'pixelate', 'redact', 'callout'];

/** Marching ants: a white line under a dashed black one (dash offset is animated). */
function Ants({ points, zoom }: { points: number[]; zoom: number }) {
  return (
    <>
      <Line points={points} closed stroke="#fff" strokeWidth={1 / zoom} listening={false} />
      <Line name="ants" points={points} closed stroke="#000" strokeWidth={1 / zoom} dash={[4 / zoom, 4 / zoom]} listening={false} />
    </>
  );
}

const rectPoints = (r: R) => [r.x, r.y, r.x + r.w, r.y, r.x + r.w, r.y + r.h, r.x, r.y + r.h];

export const CROP_RATIOS: { id: string; label: string; r: number | null }[] = [
  { id: 'free', label: 'Free', r: null },
  { id: 'original', label: 'Original', r: null },
  { id: '1:1', label: '1:1', r: 1 },
  { id: '4:3', label: '4:3', r: 4 / 3 },
  { id: '3:2', label: '3:2', r: 3 / 2 },
  { id: '16:9', label: '16:9', r: 16 / 9 },
];

const sameText = (a: Annotation, b: Annotation) => a.x === b.x && a.y === b.y
  && JSON.stringify([a.props, a.style]) === JSON.stringify([b.props, b.style]);

function snap45(dx: number, dy: number) {
  const len = Math.hypot(dx, dy);
  const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: Math.cos(ang) * len, y: Math.sin(ang) * len };
}

export function EditorStage() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const contentRef = useRef<Konva.Group>(null);
  const trRef = useRef<Konva.Transformer>(null);
  const cropRectRef = useRef<Konva.Rect>(null);
  const cropTrRef = useRef<Konva.Transformer>(null);

  const doc = useStore((s) => s.doc)!;
  const annotations = useStore((s) => s.annotations);
  const selection = useStore((s) => s.selection);
  const tool = useStore((s) => s.tool);
  const showGrid = useStore((s) => s.showGrid);
  const zoom = useStore((s) => s.zoom);
  const pan = useStore((s) => s.pan);
  const viewport = useStore((s) => s.viewport);
  const cropDraft = useStore((s) => s.cropDraft);
  const cropRatio = useStore((s) => s.cropRatio);
  const editingTextId = useStore((s) => s.editingTextId);
  const pixelSel = useStore((s) => s.pixelSel);
  const transforms = useStore(useShallow(displayTransforms));
  const mask = useStore((s) => s.mask);
  const matte = useStore((s) => s.matte);
  const adjust = useStore((s) => s.adjust);
  const wandSel = useStore((s) => s.wandSel);
  const eraserSize = useStore((s) => s.eraserSize);
  const eraserShape = useStore((s) => s.eraserShape);

  const [draft, setDraft] = useState<Annotation | null>(null);
  const [marquee, setMarquee] = useState<{ a: Pt; b: Pt } | null>(null);
  const [override, setOverride] = useState<Annotation | null>(null);
  const [textEdit, setTextEdit] = useState<{ a: Annotation; isNew: boolean; at: Pt | null } | null>(null);
  /** Text tool: the text under the pointer, which shows its handles. */
  const [hoverText, setHoverText] = useState<string | null>(null);
  /** Text whose box is being resized with the handles: as it was, and as shown now. */
  const liveText = useRef<{ from: Annotation; shown: Annotation } | null>(null);
  const [selDraft, setSelDraft] = useState<{ free: boolean; pts: number[] } | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [liveMask, setLiveMask] = useState<HTMLCanvasElement | null>(null);
  const brushRef = useRef<HTMLDivElement>(null);
  // Handle drag on a fresh selection outline: the pixels are lifted on the first move and follow the proxy box.
  const selProxyRef = useRef<Konva.Rect>(null);
  const [selGesture, setSelGesture] = useState<{ rect: R; floatId: string | null } | null>(null);
  const selGestureRef = useRef(selGesture);
  selGestureRef.current = selGesture;
  const act = useRef<Interaction | null>(null);
  /** Touch: time of the last finger press (the browser follows a tap with a compatibility mousedown). */
  const lastTouch = useRef(0);
  /** Touch: true from the second finger down until every finger is lifted. */
  const pinching = useRef(false);
  const cancelRef = useRef<() => void>(() => {});
  const touchUI = useMemo(isMobileLayout, []);

  const stepNumbers = useStepNumbers(annotations);
  const place = contentPlacement(doc, transforms);
  const expanded = isExpanded(doc, transforms);
  const frame = cropOrFull(doc, transforms);
  const showChecker = (!!mask || (expanded && !transforms.canvasFill)) && !matte;

  // ── viewport size ────────────────────────────────────────────────
  useLayoutEffect(() => {
    const el = wrapRef.current!;
    const ro = new ResizeObserver(() => useStore.getState().setViewport(el.clientWidth, el.clientHeight));
    ro.observe(el);
    useStore.getState().setViewport(el.clientWidth, el.clientHeight);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    refs.stage = stageRef.current;
    refs.content = contentRef.current;
    return () => {
      refs.stage = null;
      refs.content = null;
    };
  });

  // ── space bar for panning ───────────────────────────────────────
  useEffect(() => {
    const isTyping = () => isTextEntry();
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping()) {
        e.preventDefault();
        setSpaceHeld(true);
      }
    };
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpaceHeld(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // ── wheel / pinch ────────────────────────────────────────────────
  useEffect(() => {
    const el = wrapRef.current!;
    const local = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = useStore.getState();
      if (e.ctrlKey || e.metaKey) {
        const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002));
        s.zoomAt(s.zoom * factor, local(e));
      } else {
        s.setView(s.zoom, { x: s.pan.x - e.deltaX, y: s.pan.y - e.deltaY });
      }
    };
    // Safari/WKWebView trackpad pinch arrives as gesture events.
    let gestureStartZoom = 1;
    const gStart = (e: Event) => {
      e.preventDefault();
      gestureStartZoom = useStore.getState().zoom;
    };
    const gChange = (e: Event) => {
      e.preventDefault();
      const ge = e as unknown as { scale: number; clientX: number; clientY: number };
      useStore.getState().zoomAt(gestureStartZoom * ge.scale, local(ge));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('gesturestart', gStart);
    el.addEventListener('gesturechange', gChange);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('gesturestart', gStart);
      el.removeEventListener('gesturechange', gChange);
    };
  }, []);

  // ── touch: two fingers pinch-zoom and pan; a second finger cancels what the first started ──
  useEffect(() => {
    const el = wrapRef.current!;
    const local = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const fingers = new Map<number, Pt>();
    let start: { d: number; mid: Pt; zoom: number; pan: Pt } | null = null;
    const pair = () => {
      const [a, b] = Array.from(fingers.values());
      return { d: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      fingers.set(e.pointerId, local(e));
      if (fingers.size < 2) return;
      e.stopPropagation(); // Konva never sees the second finger
      if (!pinching.current) {
        pinching.current = true;
        cancelRef.current();
      }
      const s = useStore.getState();
      start = { ...pair(), zoom: s.zoom, pan: { ...s.pan } };
    };
    const touchStart = (e: TouchEvent) => {
      if (e.touches.length > 1) e.stopPropagation();
    };
    const move = (e: PointerEvent) => {
      if (!fingers.has(e.pointerId)) return;
      fingers.set(e.pointerId, local(e));
      if (!start || fingers.size < 2) return;
      const { d, mid } = pair();
      const z = Math.min(32, Math.max(0.02, start.zoom * (d / start.d)));
      const wx = (start.mid.x - start.pan.x) / start.zoom, wy = (start.mid.y - start.pan.y) / start.zoom;
      useStore.getState().setView(z, { x: mid.x - wx * z, y: mid.y - wy * z });
    };
    const up = (e: PointerEvent) => {
      if (!fingers.delete(e.pointerId)) return;
      if (fingers.size < 2) start = null;
      if (fingers.size === 0) pinching.current = false;
      else if (fingers.size >= 2) {
        const s = useStore.getState();
        start = { ...pair(), zoom: s.zoom, pan: { ...s.pan } };
      }
    };
    el.addEventListener('pointerdown', down, true);
    el.addEventListener('touchstart', touchStart, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('pointerdown', down, true);
      el.removeEventListener('touchstart', touchStart, true);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, []);

  cancelRef.current = () => {
    act.current = null;
    liveText.current = null;
    setDraft(null);
    setMarquee(null);
    setSelDraft(null);
    setOverride(null);
    setLiveMask(null);
    stageRef.current?.find((n: Konva.Node) => n.isDragging()).forEach((n) => n.stopDrag());
    trRef.current?.stopTransform();
  };

  // ── coordinates ──────────────────────────────────────────────────
  const screenToDoc = useCallback(
    (p: Pt) => docToScreen(doc, transforms, zoom, pan).invert().point(p),
    [doc, transforms, zoom, pan],
  );

  const pointerFromEvent = (e: { clientX: number; clientY: number }): Pt => {
    const r = wrapRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  // ── transformer attachment ───────────────────────────────────────
  const selectedAnns = annotations.filter((a) => selection.includes(a.id));
  const singleLine = selectedAnns.length === 1 && (selectedAnns[0].type === 'arrow' || selectedAnns[0].type === 'line')
    ? selectedAnns[0] : null;
  const hoveredText = tool === 'text' && !textEdit ? annotations.find((a) => a.id === hoverText) ?? null : null;
  /** The one text object the handles act on. */
  const handledText = hoveredText ?? (tool === 'select' && selectedAnns.length === 1 && selectedAnns[0].type === 'text' ? selectedAnns[0] : null);

  useEffect(() => {
    const tr = trRef.current;
    const stage = stageRef.current;
    if (!tr || !stage) return;
    const proxy = selProxyRef.current;
    if (proxy && isSelectTool(tool)) {
      if (tr.nodes()[0] !== proxy) tr.nodes([proxy]);
      tr.getLayer()?.batchDraw();
      return;
    }
    const floatId = isSelectTool(tool) && pixelSel?.kind === 'float' ? pixelSel.id : null;
    const ids = floatId ? [floatId] : tool === 'select' && !singleLine ? selection.filter((id) => id !== editingTextId)
      : hoveredText ? [hoveredText.id] : [];
    const nodes = ids.map((id) => stage.findOne('#' + id)).filter(Boolean) as Konva.Node[];
    tr.nodes(nodes);
    tr.getLayer()?.batchDraw();
  });

  useEffect(() => {
    const tr = cropTrRef.current;
    if (tr && cropRectRef.current) tr.nodes([cropRectRef.current]);
  }, [cropDraft !== null]);

  // Marching ants (redrawn ~10×/s, only while an outline is shown).
  useEffect(() => {
    const layer = stageRef.current?.getLayers()[0];
    if (!layer) return;
    let step = -1;
    const anim = new Konva.Animation((f) => {
      const ants = layer.find('.ants');
      const n = Math.floor((f?.time ?? 0) / 100);
      if (!ants.length || n === step) return false;
      step = n;
      const z = useStore.getState().zoom;
      ants.forEach((a) => (a as Konva.Line).dashOffset(-(n % 8) / z));
    }, layer);
    anim.start();
    return () => {
      anim.stop();
    };
  }, []);

  // ── text editing ─────────────────────────────────────────────────
  const beginTextEdit = (a: Annotation, isNew: boolean, at: Pt | null = null) => {
    setTextEdit({ a, isNew, at });
    setHoverText(null);
    useStore.getState().setEditingText(a.id);
    useStore.getState().setSelection(isNew ? [] : [a.id]);
  };

  const endTextEdit = (next: Annotation) => {
    const te = textEdit;
    setTextEdit(null);
    const s = useStore.getState();
    s.setEditingText(null);
    if (!te) return;
    const empty = !next.props.text?.trim() && next.type === 'text';
    if (te.isNew) {
      if (!empty) s.addAnnotation(next);
    } else if (empty) {
      s.removeAnnotations([next.id]);
    } else {
      s.updateAnnotations([next.id], (a) => (sameText(a, next) ? a : next));
    }
  };

  // ── pointer handling ─────────────────────────────────────────────
  const newAnnotation = (type: Annotation['type'], at: Pt, fromTool?: ToolId): Annotation => {
    const s = useStore.getState();
    const style = type === 'eraser' ? { ...s.toolStyles.eraser, stroke: s.bgColor }
      : fromTool === 'pencil' ? { ...s.toolStyles.pencil } : { ...s.toolStyles[type] };
    const frame = isRegion(type) ? { rotation: 0, scaleX: 1 as const, scaleY: 1 as const } : uprightFrame(transforms);
    const props: Annotation['props'] = fromTool === 'pencil' ? { brush: 'pencil' }
      : type === 'pen' && s.brush !== 'brush' ? { brush: s.brush }
      : type === 'shape' ? { shape: s.shapeKind } : {};
    return { id: newId(), type, x: at.x, y: at.y, ...frame, props, style };
  };

  /** Form tool: a tick, cross, dot or date centred on the tap; typed text; or the saved signature. */
  const placeFormStamp = (p: Pt, at: Pt, annotNode: Konva.Node | null | undefined) => {
    const s = useStore.getState();
    const kind = s.formKind;
    const frame = uprightFrame(transforms);
    // Doc-space offset of a local point (dx, dy) in an upright annotation frame.
    const rad = (frame.rotation * Math.PI) / 180;
    const local = (dx: number, dy: number) => {
      const x = dx * frame.scaleX, y = dy * frame.scaleY;
      return { x: x * Math.cos(rad) - y * Math.sin(rad), y: x * Math.sin(rad) + y * Math.cos(rad) };
    };
    if (kind === 'text') {
      const existing = annotNode && s.annotations.find((a) => a.id === annotNode.id());
      act.current = existing && (existing.type === 'text' || existing.type === 'callout')
        ? { kind: 'text', a: existing, isNew: false, start: p, startDoc: at }
        : { kind: 'text', a: { ...newAnnotation('text', at), props: { text: '' } }, isNew: true, start: p, startDoc: at };
      return;
    }
    const style = s.toolStyles.text;
    const fs = style.fontSize * doc.unit;
    if (kind === 'signature') {
      const sig = loadSignature();
      if (!sig) {
        s.setDialog('signature');
        return;
      }
      const img = signatureCanvas(sig, fs * 2, style.stroke);
      const o = local(-img.width / 2, -img.height / 2);
      s.addAnnotation({
        id: newId(), type: 'patch', x: at.x + o.x, y: at.y + o.y, ...frame,
        props: { w: img.width, h: img.height, img }, style: { ...s.toolStyles.patch, opacity: style.opacity },
      });
      return;
    }
    const text = formText(kind)!;
    // Centre the glyph on the tap (text is anchored at its top-left; the line box is 1.25 em tall).
    const w = kind === 'date' ? fs * 0.55 * text.length : fs * 0.62;
    const o = local(-w / 2, -fs * 0.625);
    s.addAnnotation({
      id: newId(), type: 'text', x: at.x + o.x, y: at.y + o.y, ...frame,
      props: { text }, style: { ...style, textBg: false },
    });
  };

  /** Stamps the transparency eraser from the last point to `to` (preview px) and repaints that area. */
  const eraseTo = (a: Extract<Interaction, { kind: 'mask-erase' }>, to: Pt, first = false) => {
    const s = useStore.getState();
    const px = previewPixels(doc);
    const r = Math.max(0.5, (s.eraserSize / 2) * doc.previewScale);
    const spacing = Math.max(1, r * 0.4);
    const dist = Math.hypot(to.x - a.last.x, to.y - a.last.y);
    const n = first ? 0 : Math.max(1, Math.ceil(dist / spacing));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = first ? 0 : 1; i <= n; i++) {
      const t = n ? i / n : 1;
      const b = stamp(a.data, px.w, px.h, a.last.x + (to.x - a.last.x) * t, a.last.y + (to.y - a.last.y) * t, r,
        s.eraserHardness, s.eraserShape, a.restore, px.rgba);
      x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
    }
    a.last = to;
    if (x1 <= x0 || y1 <= y0) return;
    const ctx = a.canvas.getContext('2d')!;
    ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
    compositeRegion(px, a.data, spillColour(a.base), ctx, x0, y0, x1, y1);
    stageRef.current?.batchDraw();
  };

  /** Finger presses arrive as pointer events; mouse and pen keep using mousedown. */
  const onStagePointerDown = (e: Konva.KonvaEventObject<PointerEvent>) => {
    if (e.evt.pointerType !== 'touch') return;
    lastTouch.current = performance.now();
    if (pinching.current) return;
    onStageMouseDown(e);
  };

  const onStageMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (textEdit) { // a click outside finishes the text
      textSession.current?.finish();
      return;
    }
    const evt = e.evt;
    if (evt.type === 'mousedown' && performance.now() - lastTouch.current < 1000) return; // emulated after a tap
    const p = pointerFromEvent(evt);
    const s = useStore.getState();

    if (evt.button === 1 || (evt.button === 0 && spaceHeld)) {
      evt.preventDefault();
      act.current = { kind: 'pan', start: p, startPan: { ...s.pan } };
      return;
    }
    if (tool === 'magnifier' && (evt.button === 0 || evt.button === 2)) {
      const out = evt.button === 2 || evt.altKey;
      s.zoomAt(out ? s.zoom / 2 : s.zoom * 2, p);
      return;
    }
    if (tool === 'picker' && (evt.button === 0 || evt.button === 2)) {
      const c = sampleColor(screenToDoc(p));
      if (!c) return;
      if (evt.button === 2 || s.prevTool === 'eraser') { // the eraser paints with Colour 2
        if (evt.button === 0) s.setTool('eraser');
        s.setPaintPrefs({ bgColor: c });
        s.showToast(`Background colour (Colour 2) set to ${c}`);
        return;
      }
      const back = s.prevTool;
      s.setTool(back);
      if (styleKeyFor(back) || useStore.getState().selection.length) useStore.getState().setStyle({ stroke: c });
      s.showToast(`Picked ${c}`);
      return;
    }
    if (evt.button !== 0) return;
    if (tool === 'crop') return;

    if (tool === 'wand') {
      wandClick(screenToDoc(p), evt.altKey);
      return;
    }
    if (tool === 'mask-eraser') {
      const base = s.mask ?? blankMask(doc, { tolerance: s.removeTolerance, feather: s.removeFeather });
      const canvas = document.createElement('canvas');
      canvas.width = base.w;
      canvas.height = base.h;
      canvas.getContext('2d')!.drawImage(maskedPreview(doc, base), 0, 0);
      const d = screenToDoc(p);
      const at = { x: d.x * doc.previewScale, y: d.y * doc.previewScale };
      const a: Interaction = { kind: 'mask-erase', base, data: new Uint8ClampedArray(base.data), canvas, last: at, restore: s.eraserRestore !== evt.altKey };
      act.current = a;
      eraseTo(a, at, true);
      setLiveMask(canvas);
      return;
    }

    const target = e.target;
    const annotNode = target.findAncestor('.annot', true) as Konva.Node | undefined;
    const isUi = target.getParent()?.className === 'Transformer' || target.name() === 'endpoint';
    if (isUi) return;

    if (isSelectTool(tool)) {
      const d = screenToDoc(p);
      const ps = s.pixelSel;
      const copy = evt.altKey || evt.metaKey;
      if (ps?.kind === 'float' && annotNode?.id() === ps.id) {
        if (copy) stampFloat();
        const orig = floatAnnotation(ps);
        if (orig) act.current = { kind: 'move-float', id: orig.id, startDoc: d, orig, merge: false };
        return;
      }
      if (ps?.kind === 'outline' && pointInSel(ps.sel, d)) {
        try {
          const patch = liftSelection(copy);
          if (patch) act.current = { kind: 'move-float', id: patch.id, startDoc: d, orig: patch, merge: true };
        } catch (err) {
          s.showToast(`Could not lift the selection: ${String(err)}`);
        }
        return;
      }
      s.setPixelSel(null);
      act.current = { kind: 'pixsel', free: tool === 'free-select', start: p, pts: [d.x, d.y] };
      setSelDraft(null);
      return;
    }

    if (tool === 'bucket') {
      const st = s.toolStyles.bucket;
      try {
        bucketFill(screenToDoc(p), st.stroke, st.tolerance);
      } catch (err) {
        s.showToast(`Fill failed: ${String(err)}`);
      }
      return;
    }

    if (tool === 'select') {
      if (annotNode) {
        const id = annotNode.id();
        if (evt.shiftKey) {
          s.setSelection(s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id]);
          annotNode.stopDrag();
        } else if (!s.selection.includes(id)) {
          s.setSelection([id]);
        }
        return;
      }
      if (!evt.shiftKey) s.setSelection([]);
      act.current = { kind: 'marquee', start: p, additive: evt.shiftKey };
      setMarquee({ a: p, b: p });
      return;
    }

    const docPt = screenToDoc(p);

    if (tool === 'text') {
      const existing = annotNode && s.annotations.find((a) => a.id === annotNode.id());
      // Opened on pointer-up: opening now would lose focus to this mousedown.
      act.current = existing && (existing.type === 'text' || existing.type === 'callout')
        ? { kind: 'text', a: existing, isNew: false, start: p, startDoc: docPt }
        : { kind: 'text', a: { ...newAnnotation('text', docPt), props: { text: '' } }, isNew: true, start: p, startDoc: docPt };
      return;
    }

    if (tool === 'step') {
      s.addAnnotation({ ...newAnnotation('step', docPt), props: { seq: s.nextStepSeq() } });
      return;
    }

    if (tool === 'form') {
      placeFormStamp(p, docPt, annotNode);
      return;
    }

    if (DRAW_TOOLS.includes(tool)) {
      s.setSelection([]);
      const base = newAnnotation(tool === 'pencil' ? 'pen' : tool as Annotation['type'], docPt, tool);
      act.current = { kind: 'draw', tool, start: p, startDoc: docPt, base };
      setDraft(null);
    }
  };

  const updateDraw = (p: Pt, shift: boolean, final: boolean, a = act.current): Annotation | null => {
    if (!a || a.kind !== 'draw') return null;
    const u = doc.unit;
    let dx = (p.x - a.start.x) / zoom;
    let dy = (p.y - a.start.y) / zoom;
    const b = a.base;
    switch (a.tool) {
      case 'arrow':
      case 'line': {
        if (shift) ({ x: dx, y: dy } = snap45(dx, dy));
        return { ...b, props: { points: [0, 0, dx, dy] } };
      }
      case 'pen':
      case 'pencil':
      case 'eraser':
      case 'highlighter': {
        if ((a.tool === 'highlighter' || a.tool === 'pencil') && shift) return { ...b, props: { ...b.props, points: [0, 0, dx, dy] } };
        const prev = draft && draft.id === b.id ? draft.props.points ?? [0, 0] : [0, 0];
        const lx = prev[prev.length - 2], ly = prev[prev.length - 1];
        if (!final && Math.hypot(dx - lx, dy - ly) * zoom < 2) return draft;
        return { ...b, props: { ...b.props, points: [...prev, dx, dy] } };
      }
      case 'rect':
      case 'shape':
      case 'ellipse': {
        if (shift) {
          const m = Math.max(Math.abs(dx), Math.abs(dy));
          dx = Math.sign(dx || 1) * m;
          dy = Math.sign(dy || 1) * m;
        }
        // Keep w/h positive: move the origin along the node's own axes.
        const ox = Math.min(0, dx), oy = Math.min(0, dy);
        const origin = annotationTransform(b).point({ x: ox, y: oy });
        return { ...b, x: origin.x, y: origin.y, props: { ...b.props, w: Math.abs(dx), h: Math.abs(dy) } };
      }
      case 'blur':
      case 'pixelate':
      case 'redact': {
        const d = screenToDoc(p);
        const x0 = Math.min(a.startDoc.x, d.x), y0 = Math.min(a.startDoc.y, d.y);
        return { ...b, x: x0, y: y0, props: { w: Math.abs(d.x - a.startDoc.x), h: Math.abs(d.y - a.startDoc.y) } };
      }
      case 'callout': {
        // Pressed at the point of interest; the box goes where the pointer is released.
        const boxW = b.style.fontSize * u * 11;
        if (Math.hypot(dx, dy) * zoom < 6) {
          dx = 40 * u;
          dy = -90 * u;
        }
        const origin = annotationTransform(b).point({ x: dx - boxW / 2, y: dy });
        return { ...b, x: origin.x, y: origin.y, props: { w: boxW, tx: boxW / 2 - dx, ty: -dy, text: '' } };
      }
    }
    return null;
  };

  type TextPress = Extract<Interaction, { kind: 'text' }>;
  /** Text tool: the box dragged out so far. */
  const textBoxAt = (a: TextPress, p: Pt): Annotation => {
    const dx = (p.x - a.start.x) / zoom, dy = (p.y - a.start.y) / zoom;
    const origin = annotationTransform(a.a).point({ x: Math.min(0, dx), y: Math.min(0, dy) });
    return { ...a.a, x: origin.x, y: origin.y, props: { ...a.a.props, w: Math.abs(dx), h: Math.abs(dy) } };
  };
  const movedText = (a: TextPress, p: Pt): Annotation => {
    const d = screenToDoc(p);
    return { ...a.a, x: a.a.x + d.x - a.startDoc.x, y: a.a.y + d.y - a.startDoc.y };
  };

  // Window-level move/up so drags keep working outside the canvas.
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const a = act.current;
      if (!a) return;
      const p = pointerFromEvent(e);
      if (a.kind === 'pan') {
        useStore.getState().setView(zoom, { x: a.startPan.x + p.x - a.start.x, y: a.startPan.y + p.y - a.start.y });
      } else if (a.kind === 'marquee') {
        setMarquee({ a: a.start, b: p });
      } else if (a.kind === 'text') {
        if (!a.moved && Math.hypot(p.x - a.start.x, p.y - a.start.y) < (e.pointerType === 'touch' ? 10 : 5)) return;
        a.moved = true;
        if (!a.isNew) setOverride(movedText(a, p));
        else {
          const box = textBoxAt(a, p);
          setDraft({ ...box, type: 'rect', style: { ...box.style, stroke: '#0a84ff', strokeWidth: 1 / zoom / doc.unit, fill: null, cornerRadius: 0, opacity: 1 } });
        }
      } else if (a.kind === 'draw') {
        setDraft(updateDraw(p, e.shiftKey, false));
      } else if (a.kind === 'pixsel') {
        const d = screenToDoc(p);
        if (a.free) {
          const n = a.pts.length;
          const dx = (d.x - a.pts[n - 2]) * zoom, dy = (d.y - a.pts[n - 1]) * zoom;
          if (Math.hypot(dx, dy) >= 2) a.pts.push(d.x, d.y);
          setSelDraft({ free: true, pts: [...a.pts] });
        } else {
          a.pts = [a.pts[0], a.pts[1], d.x, d.y];
          const [x0, y0] = a.pts;
          setSelDraft({ free: false, pts: rectPoints({ x: Math.min(x0, d.x), y: Math.min(y0, d.y), w: Math.abs(d.x - x0), h: Math.abs(d.y - y0) }) });
        }
      } else if (a.kind === 'mask-erase') {
        const d = screenToDoc(p);
        eraseTo(a, { x: d.x * doc.previewScale, y: d.y * doc.previewScale });
      } else if (a.kind === 'move-float') {
        const d = screenToDoc(p);
        setOverride({ ...a.orig, x: a.orig.x + d.x - a.startDoc.x, y: a.orig.y + d.y - a.startDoc.y });
      }
    };
    const up = (e: PointerEvent) => {
      const a = act.current;
      if (!a) return;
      act.current = null;
      const p = pointerFromEvent(e);
      const s = useStore.getState();
      if (a.kind === 'text') {
        setDraft(null);
        setOverride(null);
        if (!a.moved) return beginTextEdit(a.a, a.isNew, { x: e.clientX, y: e.clientY });
        if (!a.isNew) {
          const to = movedText(a, p);
          s.updateAnnotations([a.a.id], (x) => ({ ...x, x: to.x, y: to.y }));
          return;
        }
        const box = textBoxAt(a, p);
        const big = box.props.w! * zoom >= 12 && box.props.h! * zoom >= 8;
        beginTextEdit(big ? box : a.a, true);
        return;
      }
      if (a.kind === 'mask-erase') {
        const next: AlphaMask = { ...a.base, data: a.data };
        primeMaskedPreview(next, a.canvas); // the stroke canvas is already the composite
        s.commit((sn) => ({ ...sn, mask: next }));
        setLiveMask(null);
        return;
      }
      if (a.kind === 'pixsel') {
        setSelDraft(null);
        const d = screenToDoc(p);
        const pts = a.free ? [...a.pts, d.x, d.y] : [a.pts[0], a.pts[1], d.x, d.y];
        // A click (no real extent) deselects. A free-form loop ends near its start, so measure the spread.
        let w = 0, h = 0;
        for (let i = 2; i < pts.length; i += 2) {
          w = Math.max(w, Math.abs(pts[i] - pts[0]));
          h = Math.max(h, Math.abs(pts[i + 1] - pts[1]));
        }
        if (Math.max(w, h) * zoom < 3) return;
        const sel = makeSel(pts, a.free);
        s.setPixelSel(sel ? { kind: 'outline', sel } : null);
        return;
      }
      if (a.kind === 'move-float') {
        const d = screenToDoc(p);
        const dx = d.x - a.startDoc.x, dy = d.y - a.startDoc.y;
        setOverride(null);
        if (dx === 0 && dy === 0) return;
        s.commit((sn) => ({
          ...sn,
          annotations: sn.annotations.map((x) => (x.id === a.id ? { ...x, x: a.orig.x + dx, y: a.orig.y + dy } : x)),
        }), a.merge ? `float:${a.id}` : undefined, a.merge);
        return;
      }
      if (a.kind === 'marquee') {
        setMarquee(null);
        const x0 = Math.min(a.start.x, p.x), y0 = Math.min(a.start.y, p.y);
        const x1 = Math.max(a.start.x, p.x), y1 = Math.max(a.start.y, p.y);
        if (x1 - x0 < 3 && y1 - y0 < 3) return;
        const hits = s.annotations.filter((ann) => {
          const node = stageRef.current?.findOne('#' + ann.id);
          if (!node) return false;
          const r = node.getClientRect();
          return r.x < x1 && r.x + r.width > x0 && r.y < y1 && r.y + r.height > y0;
        }).map((ann) => ann.id);
        s.setSelection(a.additive ? Array.from(new Set([...s.selection, ...hits])) : hits);
      } else if (a.kind === 'draw') {
        const final = updateDraw(p, e.shiftKey, true, a);
        setDraft(null);
        if (!final) return;
        const tiny = (() => {
          const pr = final.props;
          if (pr.points) {
            let len = 0;
            for (let i = 2; i < pr.points.length; i += 2) len += Math.hypot(pr.points[i] - pr.points[i - 2], pr.points[i + 1] - pr.points[i - 1]);
            return len * zoom < 4 && final.type !== 'pen'; // a pen click leaves a dot
          }
          if (final.type === 'callout') return false;
          return ((pr.w ?? 0) * zoom < 4 || (pr.h ?? 0) * zoom < 4);
        })();
        if (tiny) return;
        if (final.type === 'callout') {
          beginTextEdit(final, true);
          return;
        }
        s.addAnnotation(final);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  });

  const onDblClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (tool !== 'select') return;
    const node = e.target.findAncestor('.annot', true);
    if (!node) return;
    const a = useStore.getState().annotations.find((x) => x.id === node.id());
    if (a && (a.type === 'text' || a.type === 'callout')) beginTextEdit(a, false, { x: e.evt.clientX, y: e.evt.clientY });
  };

  /** Text tool: pointing at text shows its handles; they stay while the pointer is on or near them. */
  const onStageMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const tr = trRef.current;
    if (tool !== 'text' || textEdit || act.current || spaceHeld || !tr || tr.isTransforming()) return;
    if (e.target.getParent() === tr) return;
    const id = e.target.findAncestor('.annot', true)?.id();
    if (id && useStore.getState().annotations.find((a) => a.id === id)?.type === 'text') {
      setHoverText(id);
      return;
    }
    if (!hoverText) return;
    const p = pointerFromEvent(e.evt);
    const r = tr.getClientRect();
    const near = 8;
    if (p.x < r.x - near || p.x > r.x + r.width + near || p.y < r.y - near || p.y > r.y + r.height + near) setHoverText(null);
  };

  // ── drag / transform commits ─────────────────────────────────────
  const onDragEnd = (e: Konva.KonvaEventObject<DragEvent>) => {
    if (!e.target.hasName('annot')) return;
    const s = useStore.getState();
    const ids = s.selection.includes(e.target.id()) ? s.selection : [e.target.id()];
    const pos = new Map<string, Pt>();
    for (const id of ids) {
      const n = stageRef.current?.findOne('#' + id);
      if (n) pos.set(id, { x: n.x(), y: n.y() });
    }
    s.updateAnnotations(ids, (a) => {
      const p = pos.get(a.id);
      return p && (p.x !== a.x || p.y !== a.y) ? { ...a, x: p.x, y: p.y } : a;
    });
  };

  // ── handles on a selection outline (Paint: dragging a handle stretches the selected pixels) ──
  const onSelProxyTransformStart = () => {
    const ps = useStore.getState().pixelSel;
    if (ps?.kind !== 'outline') return;
    setSelGesture({ rect: ps.sel.rect, floatId: null });
  };

  const onSelProxyTransform = () => {
    const g = selGestureRef.current, proxy = selProxyRef.current;
    if (!g || !proxy) return;
    let id = g.floatId;
    if (!id) {
      try {
        id = liftSelection(false)?.id ?? null;
      } catch (err) {
        useStore.getState().showToast(`Could not lift the selection: ${String(err)}`);
      }
      if (!id) return;
      g.floatId = id; // the ref sees it on the next move; state catches up on render
      setSelGesture({ ...g });
    }
    const node = stageRef.current?.findOne('#' + id);
    if (!node) return;
    node.setAttrs({ x: proxy.x(), y: proxy.y(), rotation: proxy.rotation(), scaleX: proxy.scaleX(), scaleY: proxy.scaleY() });
  };

  const onSelProxyTransformEnd = () => {
    const g = selGestureRef.current, proxy = selProxyRef.current;
    setSelGesture(null);
    if (!g?.floatId || !proxy) return;
    const s = useStore.getState();
    const a = s.annotations.find((x) => x.id === g.floatId);
    const node = stageRef.current?.findOne('#' + g.floatId);
    if (!a) return;
    const fx = Math.abs(proxy.scaleX()), fy = Math.abs(proxy.scaleY());
    const next: Annotation = {
      ...a, x: proxy.x(), y: proxy.y(), rotation: proxy.rotation(),
      props: { ...a.props, w: (a.props.w ?? g.rect.w) * fx, h: (a.props.h ?? g.rect.h) * fy },
    };
    node?.setAttrs({ scaleX: a.scaleX, scaleY: a.scaleY });
    // One undo step together with the lift.
    s.commit((sn) => ({ ...sn, annotations: sn.annotations.map((x) => (x.id === a.id ? next : x)) }), `float:${a.id}`, true);
  };

  /** Resizing a text box re-flows its text as you drag (Shift on a corner scales the letters instead). */
  const onTextTransform = (e: Konva.KonvaEventObject<Event>) => {
    const tr = trRef.current;
    const anchor = tr?.getActiveAnchor();
    const node = tr?.nodes()[0];
    if (!handledText || !node || !anchor || anchor === 'rotater') return;
    const { from, shown } = liveText.current ?? { from: handledText, shown: handledText };
    const corner = CORNER_ANCHORS.includes(anchor);
    if (corner && !isTextBox(from)) return; // scaled as a whole, see onTransformEnd
    const size = layoutText(shown, doc.unit);
    const w = size.w * Math.abs(node.scaleX()), h = size.h * Math.abs(node.scaleY());
    const at = { x: node.x(), y: node.y() };
    const next = corner && (e.evt as MouseEvent | undefined)?.shiftKey
      ? { ...scaleText(from, w / layoutText(from, doc.unit).w), ...at }
      : resizeTextBox(from, doc.unit, anchor, w, h, at);
    node.setAttrs({ x: next.x, y: next.y, scaleX: from.scaleX, scaleY: from.scaleY });
    liveText.current = { from, shown: next };
    flushSync(() => setOverride(next)); // the handles measure the new size straight away
  };

  const onTransformEnd = () => {
    const tr = trRef.current;
    if (!tr) return;
    const s = useStore.getState();
    if (liveText.current) {
      const next = liveText.current.shown;
      liveText.current = null;
      setOverride(null);
      s.updateAnnotations([next.id], () => next);
      return;
    }
    const changes = new Map<string, Annotation>();
    for (const node of tr.nodes()) {
      const a = s.annotations.find((x) => x.id === node.id());
      if (!a) continue;
      const fx = Math.abs(node.scaleX()), fy = Math.abs(node.scaleY());
      node.scaleX(a.scaleX);
      node.scaleY(a.scaleY);
      if (a.type === 'text') {
        changes.set(a.id, { ...scaleText(a, Math.sqrt(fx * fy)), x: node.x(), y: node.y(), rotation: node.rotation() });
        continue;
      }
      const p = { ...a.props };
      const style = { ...a.style };
      if (p.points) p.points = p.points.map((v, i) => (i % 2 === 0 ? v * fx : v * fy));
      if (p.w !== undefined) p.w *= fx;
      if (p.h !== undefined) p.h *= fy;
      if (p.tx !== undefined) p.tx *= fx;
      if (p.ty !== undefined) p.ty *= fy;
      if (a.type === 'step') style.fontSize = Math.max(4, style.fontSize * Math.sqrt(fx * fy));
      changes.set(a.id, { ...a, x: node.x(), y: node.y(), rotation: node.rotation(), props: p, style });
    }
    s.updateAnnotations([...changes.keys()], (a) => changes.get(a.id) ?? a);
  };

  // ── endpoint handles for a single arrow/line ─────────────────────
  const lineShown = singleLine && override?.id === singleLine.id ? override : singleLine;
  const layerFromDoc = docToLayer(doc, transforms);
  const endpointHandles = tool === 'select' && lineShown ? (() => {
    const m = layerFromDoc.copy().multiply(annotationTransform(lineShown));
    const pts = lineShown.props.points ?? [0, 0, 0, 0];
    return [0, 1].map((i) => {
      const lp = m.point({ x: pts[i * 2], y: pts[i * 2 + 1] });
      return (
        <Circle
          key={i}
          name="endpoint"
          x={lp.x}
          y={lp.y}
          radius={6 / zoom}
          fill="#fff"
          stroke="#0a84ff"
          strokeWidth={2 / zoom}
          draggable
          onDragMove={(ev) => {
            const inv = m.copy().invert();
            const local = inv.point({ x: ev.target.x(), y: ev.target.y() });
            const np = [...pts];
            if (ev.evt.shiftKey) {
              const o = i === 0 ? 1 : 0;
              const sn = snap45(local.x - np[o * 2], local.y - np[o * 2 + 1]);
              local.x = np[o * 2] + sn.x;
              local.y = np[o * 2 + 1] + sn.y;
            }
            np[i * 2] = local.x;
            np[i * 2 + 1] = local.y;
            setOverride({ ...lineShown, props: { ...lineShown.props, points: np } });
          }}
          onDragEnd={() => {
            if (override) {
              const o = override;
              useStore.getState().updateAnnotations([o.id], () => o);
            }
            setOverride(null);
          }}
        />
      );
    });
  })() : null;

  // ── crop overlay ─────────────────────────────────────────────────
  const ratioDoc = (() => {
    const def = CROP_RATIOS.find((r) => r.id === cropRatio);
    if (!def || def.id === 'free') return null;
    if (def.id === 'original') return doc.naturalWidth / doc.naturalHeight;
    return transforms.rotation % 180 === 0 ? def.r! : 1 / def.r!;
  })();

  const clampCrop = (r: R): R => {
    const W = doc.naturalWidth, H = doc.naturalHeight;
    let w = Math.min(Math.max(8, r.w), W), h = Math.min(Math.max(8, r.h), H);
    if (ratioDoc) {
      if (w / h > ratioDoc) w = h * ratioDoc;
      else h = w / ratioDoc;
    }
    const x = Math.min(Math.max(0, r.x), W - w), y = Math.min(Math.max(0, r.y), H - h);
    return { x, y, w, h };
  };

  const cropOverlay = cropDraft ? (
    <Group {...place.outer}>
      <Group {...place.inner}>
        <Shape
          listening={false}
          sceneFunc={(ctx) => {
            ctx.beginPath();
            ctx.rect(0, 0, doc.naturalWidth, doc.naturalHeight);
            ctx.rect(cropDraft.x, cropDraft.y, cropDraft.w, cropDraft.h);
            ctx.setAttr('fillStyle', 'rgba(0,0,0,0.55)');
            ctx._context.fill('evenodd');
            ctx.beginPath();
            for (const f of [1 / 3, 2 / 3]) {
              ctx.moveTo(cropDraft.x + cropDraft.w * f, cropDraft.y);
              ctx.lineTo(cropDraft.x + cropDraft.w * f, cropDraft.y + cropDraft.h);
              ctx.moveTo(cropDraft.x, cropDraft.y + cropDraft.h * f);
              ctx.lineTo(cropDraft.x + cropDraft.w, cropDraft.y + cropDraft.h * f);
            }
            ctx.setAttr('strokeStyle', 'rgba(255,255,255,0.4)');
            ctx.setAttr('lineWidth', 1 / zoom);
            ctx.stroke();
          }}
        />
        <Rect
          ref={cropRectRef}
          name="crop-rect"
          x={cropDraft.x}
          y={cropDraft.y}
          width={cropDraft.w}
          height={cropDraft.h}
          fill="rgba(0,0,0,0)"
          draggable
          onDragMove={(ev) => {
            const n = ev.target;
            const c = clampCrop({ x: n.x(), y: n.y(), w: cropDraft.w, h: cropDraft.h });
            n.position({ x: c.x, y: c.y });
            useStore.getState().setCropDraft(c);
          }}
          onTransform={(ev) => {
            const n = ev.target;
            const c = { x: n.x(), y: n.y(), w: n.width() * Math.abs(n.scaleX()), h: n.height() * Math.abs(n.scaleY()) };
            n.scale({ x: 1, y: 1 });
            const cl = clampCrop(c);
            n.setAttrs({ x: cl.x, y: cl.y, width: cl.w, height: cl.h });
            useStore.getState().setCropDraft(cl);
          }}
        />
      </Group>
    </Group>
  ) : null;

  // Apply a ratio preset: largest rect of that ratio centred on the current crop.
  useEffect(() => {
    const d = useStore.getState().cropDraft;
    if (!d || !ratioDoc) return;
    const W = doc.naturalWidth, H = doc.naturalHeight;
    let w = W, h = W / ratioDoc;
    if (h > H) {
      h = H;
      w = H * ratioDoc;
    }
    const cx = d.x + d.w / 2, cy = d.y + d.h / 2;
    useStore.getState().setCropDraft(clampCrop({ x: cx - w / 2, y: cy - h / 2, w, h }));
  }, [cropRatio]);

  // ── render ───────────────────────────────────────────────────────
  const regionSelected = selectedAnns.some((a) => isRegion(a.type));
  const ratioLocked = selectedAnns.some((a) => a.type === 'text' || a.type === 'step');
  const cursor = spaceHeld || act.current?.kind === 'pan' ? 'grab'
    : tool === 'select' ? 'default' : tool === 'text' ? 'text' : tool === 'crop' ? 'default'
    : tool === 'picker' ? 'copy' : tool === 'magnifier' ? 'zoom-in' : tool === 'mask-eraser' ? 'none' : 'crosshair';

  // Selection outline (or the one being drawn), in original px.
  const outlineSel = pixelSel?.kind === 'outline' ? pixelSel.sel : null;
  const selOverlay = outlineSel || selDraft ? (
    <Group {...place.outer}>
      <Group {...place.inner}>
        {outlineSel && <Ants points={outlineSel.path ?? rectPoints(outlineSel.rect)} zoom={zoom} />}
        {outlineSel?.invert && <Ants points={rectPoints(cropOrFull(doc, transforms))} zoom={zoom} />}
        {selDraft && <Ants points={selDraft.pts} zoom={zoom} />}
      </Group>
    </Group>
  ) : null;
  const floating = isSelectTool(tool) && pixelSel?.kind === 'float';
  // Proxy box for the handles: the outline (not inverted ones) or, mid-drag, the box being stretched.
  const selProxyRect = !isSelectTool(tool) ? null
    : selGesture ? selGesture.rect
    : outlineSel && !outlineSel.invert && !selDraft ? outlineSel.rect : null;
  const pixelHandles = floating || !!selProxyRect;

  const onPointerTrack = (e: { clientX: number; clientY: number }) => {
    const r = wrapRef.current!.getBoundingClientRect();
    const b = brushRef.current;
    if (b) {
      b.style.left = `${e.clientX - r.left}px`;
      b.style.top = `${e.clientY - r.top}px`;
      b.style.display = 'block';
    }
    const x = Math.floor((e.clientX - r.left - pan.x) / zoom), y = Math.floor((e.clientY - r.top - pan.y) / zoom);
    const cur = useStore.getState().pointer;
    if (!cur || cur.x !== x || cur.y !== y) useStore.getState().setPointer({ x, y });
  };

  const wandSelImg = useMemo(() => {
    if (!wandSel) return null;
    const px = previewPixels(doc);
    return selectionOverlay(wandSel, px.w, px.h);
  }, [wandSel, doc]);

  const tr0IsProxy = () => trRef.current?.nodes()[0] === selProxyRef.current;

  return (
    <div className="canvas-wrap" ref={wrapRef} style={{ cursor, touchAction: 'none' }} onContextMenu={(e) => e.preventDefault()}
      onMouseMove={onPointerTrack} onMouseLeave={() => {
        useStore.getState().setPointer(null);
        if (!trRef.current?.isTransforming()) setHoverText(null);
        if (brushRef.current) brushRef.current.style.display = 'none';
      }}>
      <Stage
        ref={stageRef}
        width={viewport.w}
        height={viewport.h}
        scaleX={zoom}
        scaleY={zoom}
        x={pan.x}
        y={pan.y}
        onMouseDown={onStageMouseDown}
        onMouseMove={onStageMouseMove}
        onPointerDown={onStagePointerDown}
        onDblClick={onDblClick}
        onDblTap={onDblClick as unknown as (e: Konva.KonvaEventObject<TouchEvent>) => void}
        onDragEnd={onDragEnd}
      >
        <Layer>
          <Rect name="backdrop" x={0} y={0} width={place.out.w} height={place.out.h} listening={false}
            fill={showChecker ? undefined : matte ?? '#fff'}
            fillPatternImage={showChecker ? (checker() as unknown as HTMLImageElement) : undefined}
            fillPatternScaleX={1 / zoom} fillPatternScaleY={1 / zoom}
            shadowColor="#000" shadowBlur={24 / zoom} shadowOpacity={0.35} />
          <Group ref={contentRef} {...place.outer}>
            <Group {...place.inner} clipX={place.clip.x} clipY={place.clip.y} clipWidth={place.clip.w} clipHeight={place.clip.h}>
              {expanded && transforms.canvasFill === 'smart' && (
                <KImage name="canvas-fill" x={frame.x} y={frame.y} width={frame.w} height={frame.h} listening={false}
                  image={smartFill(adjusted(doc.preview, adjust), doc.previewScale, frame)} docFrame={frame} />
              )}
              {expanded && transforms.canvasFill && transforms.canvasFill !== 'smart'
                && outsideStrips(frame, doc.naturalWidth, doc.naturalHeight).map((r, i) => (
                  <Rect key={i} name="canvas-fill-rect" x={r.x} y={r.y} width={r.w} height={r.h} fill={transforms.canvasFill!} listening={false} />
                ))}
              <KImage name="base-image" image={liveMask ?? adjusted(mask ? maskedPreview(doc, mask) : doc.preview, adjust)} width={doc.naturalWidth} height={doc.naturalHeight} listening={false} />
              {annotations.map((a) => (
                <AnnotationNode
                  key={a.id}
                  a={override?.id === a.id ? override : a}
                  doc={doc}
                  zoom={zoom}
                  stepNumber={stepNumbers.get(a.id)}
                  draggable={tool === 'select' && !spaceHeld}
                  hidden={editingTextId === a.id}
                />
              ))}
              {draft && <AnnotationNode a={draft} doc={doc} zoom={zoom} />}
              {selProxyRect && (
                <Rect ref={selProxyRef} id="sel-proxy" name="screen-only" x={selProxyRect.x} y={selProxyRect.y}
                  width={selProxyRect.w} height={selProxyRect.h} listening={false} />
              )}
              {wandSelImg && (
                <KImage name="screen-only" image={wandSelImg} width={doc.naturalWidth} height={doc.naturalHeight} listening={false} />
              )}
            </Group>
          </Group>
          {showGrid && (
            <Shape
              listening={false}
              sceneFunc={(ctx) => {
                // Paint-style gridlines, spaced so they stay ≥ 8 screen px apart.
                let step = 1;
                while (step * zoom < 8) step *= 2;
                ctx.beginPath();
                for (let x = step; x < place.out.w; x += step) {
                  ctx.moveTo(x, 0);
                  ctx.lineTo(x, place.out.h);
                }
                for (let y = step; y < place.out.h; y += step) {
                  ctx.moveTo(0, y);
                  ctx.lineTo(place.out.w, y);
                }
                ctx.setAttr('strokeStyle', 'rgba(128,128,128,0.45)');
                ctx.setAttr('lineWidth', 1 / zoom);
                ctx.stroke();
              }}
            />
          )}
          {cropOverlay}
          {selOverlay}
          <Transformer
            ref={trRef}
            borderDash={pixelHandles ? [4, 3] : undefined}
            borderEnabled={!selProxyRect || !!selGesture}
            rotateEnabled={pixelHandles || !regionSelected}
            flipEnabled={false}
            keepRatio={!pixelHandles && (handledText ? !isTextBox(handledText) : ratioLocked)}
            enabledAnchors={pixelHandles ? ALL_ANCHORS
              : handledText ? (isTextBox(handledText) ? ALL_ANCHORS : TEXT_ANCHORS)
              : ratioLocked ? CORNER_ANCHORS : ALL_ANCHORS}
            ignoreStroke
            anchorSize={touchUI ? 18 : 9}
            anchorCornerRadius={2}
            borderStroke="#0a84ff"
            anchorStroke="#0a84ff"
            rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]}
            boundBoxFunc={(oldBox, newBox) => (Math.abs(newBox.width) < 4 || Math.abs(newBox.height) < 4 ? oldBox : newBox)}
            onTransformStart={() => selProxyRef.current && tr0IsProxy() && onSelProxyTransformStart()}
            onTransform={(e) => (selProxyRef.current && tr0IsProxy() ? onSelProxyTransform() : onTextTransform(e))}
            onTransformEnd={() => (selProxyRef.current && tr0IsProxy() ? onSelProxyTransformEnd() : onTransformEnd())}
          />
          {cropDraft && (
            <Transformer
              ref={cropTrRef}
              rotateEnabled={false}
              flipEnabled={false}
              keepRatio={!!ratioDoc}
              enabledAnchors={ratioDoc ? CORNER_ANCHORS : ALL_ANCHORS}
              borderStroke="#fff"
              anchorStroke="#fff"
              anchorFill="#0a84ff"
              anchorSize={touchUI ? 22 : 11}
            />
          )}
          {endpointHandles}
          {marquee && (
            <Rect
              x={(Math.min(marquee.a.x, marquee.b.x) - pan.x) / zoom}
              y={(Math.min(marquee.a.y, marquee.b.y) - pan.y) / zoom}
              width={Math.abs(marquee.b.x - marquee.a.x) / zoom}
              height={Math.abs(marquee.b.y - marquee.a.y) / zoom}
              fill="rgba(10,132,255,0.12)"
              stroke="#0a84ff"
              strokeWidth={1 / zoom}
              listening={false}
            />
          )}
        </Layer>
      </Stage>
      {textEdit && (
        <TextEditor
          key={textEdit.a.id}
          a={textEdit.a}
          doc={doc}
          view={docToScreen(doc, transforms, zoom, pan)}
          zoom={zoom}
          at={textEdit.at}
          onDone={endTextEdit}
        />
      )}
      {tool === 'mask-eraser' && (
        <div ref={brushRef} className="brush-outline" style={{
          width: eraserSize * zoom, height: eraserSize * zoom, borderRadius: eraserShape === 'circle' ? '50%' : 0,
        }} />
      )}
    </div>
  );
}
