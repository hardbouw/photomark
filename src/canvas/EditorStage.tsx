import { useShallow } from 'zustand/react/shallow';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Konva from 'konva';
import { Circle, Group, Image as KImage, Layer, Rect, Shape, Stage, Transformer } from 'react-konva';
import { type Annotation, type Rect as R, isRegion, newId } from '../doc/model';
import { displayTransforms, useStore } from '../doc/store';
import { type ToolId } from '../tools/tools';
import { AnnotationNode, useStepNumbers } from './AnnotationNode';
import { annotationTransform, contentPlacement, docToLayer, docToScreen, refs, uprightFrame } from './geometry';
import { TextEditor } from './TextEditor';

type Pt = { x: number; y: number };

type Interaction =
  | { kind: 'pan'; start: Pt; startPan: Pt }
  | { kind: 'marquee'; start: Pt; additive: boolean }
  | { kind: 'text'; a: Annotation; isNew: boolean }
  | { kind: 'draw'; tool: ToolId; start: Pt; startDoc: Pt; base: Annotation };

const ALL_ANCHORS = ['top-left', 'top-center', 'top-right', 'middle-left', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right'];
const CORNER_ANCHORS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

const DRAW_TOOLS: ToolId[] = ['arrow', 'line', 'rect', 'ellipse', 'pen', 'highlighter', 'blur', 'pixelate', 'redact', 'callout'];

export const CROP_RATIOS: { id: string; label: string; r: number | null }[] = [
  { id: 'free', label: 'Free', r: null },
  { id: 'original', label: 'Original', r: null },
  { id: '1:1', label: '1:1', r: 1 },
  { id: '4:3', label: '4:3', r: 4 / 3 },
  { id: '3:2', label: '3:2', r: 3 / 2 },
  { id: '16:9', label: '16:9', r: 16 / 9 },
];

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
  const zoom = useStore((s) => s.zoom);
  const pan = useStore((s) => s.pan);
  const viewport = useStore((s) => s.viewport);
  const cropDraft = useStore((s) => s.cropDraft);
  const cropRatio = useStore((s) => s.cropRatio);
  const editingTextId = useStore((s) => s.editingTextId);
  const transforms = useStore(useShallow(displayTransforms));

  const [draft, setDraft] = useState<Annotation | null>(null);
  const [marquee, setMarquee] = useState<{ a: Pt; b: Pt } | null>(null);
  const [override, setOverride] = useState<Annotation | null>(null);
  const [textEdit, setTextEdit] = useState<{ a: Annotation; isNew: boolean } | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const act = useRef<Interaction | null>(null);

  const stepNumbers = useStepNumbers(annotations);
  const place = contentPlacement(doc, transforms);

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
    const isTyping = () => {
      const el = document.activeElement;
      return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el as HTMLElement)?.isContentEditable;
    };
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

  useEffect(() => {
    const tr = trRef.current;
    const stage = stageRef.current;
    if (!tr || !stage) return;
    const nodes = tool === 'select' && !singleLine
      ? selection.filter((id) => id !== editingTextId).map((id) => stage.findOne('#' + id)).filter(Boolean) as Konva.Node[]
      : [];
    tr.nodes(nodes);
    tr.getLayer()?.batchDraw();
  });

  useEffect(() => {
    const tr = cropTrRef.current;
    if (tr && cropRectRef.current) tr.nodes([cropRectRef.current]);
  }, [cropDraft !== null]);

  // ── text editing ─────────────────────────────────────────────────
  const beginTextEdit = (a: Annotation, isNew: boolean) => {
    setTextEdit({ a, isNew });
    useStore.getState().setEditingText(a.id);
    useStore.getState().setSelection(isNew ? [] : [a.id]);
  };

  const endTextEdit = (text: string | null) => {
    const te = textEdit;
    setTextEdit(null);
    useStore.getState().setEditingText(null);
    if (!te || text === null) return;
    const s = useStore.getState();
    const empty = text.trim() === '' && te.a.type === 'text';
    if (te.isNew) {
      if (!empty) s.addAnnotation({ ...te.a, props: { ...te.a.props, text } });
    } else if (empty) {
      s.removeAnnotations([te.a.id]);
    } else if (text !== te.a.props.text) {
      s.updateAnnotations([te.a.id], (a) => ({ ...a, props: { ...a.props, text } }));
    }
  };

  // ── pointer handling ─────────────────────────────────────────────
  const newAnnotation = (type: Annotation['type'], at: Pt): Annotation => {
    const s = useStore.getState();
    const style = { ...s.toolStyles[type] };
    const frame = isRegion(type) ? { rotation: 0, scaleX: 1 as const, scaleY: 1 as const } : uprightFrame(transforms);
    return { id: newId(), type, x: at.x, y: at.y, ...frame, props: {}, style };
  };

  const onStageMouseDown = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (textEdit) return; // blur of the textarea commits it
    const evt = e.evt;
    const p = pointerFromEvent(evt);
    const s = useStore.getState();

    if (evt.button === 1 || (evt.button === 0 && spaceHeld)) {
      evt.preventDefault();
      act.current = { kind: 'pan', start: p, startPan: { ...s.pan } };
      return;
    }
    if (evt.button !== 0) return;
    if (tool === 'crop') return;

    const target = e.target;
    const annotNode = target.findAncestor('.annot', true) as Konva.Node | undefined;
    const isUi = target.getParent()?.className === 'Transformer' || target.name() === 'endpoint';
    if (isUi) return;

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
        ? { kind: 'text', a: existing, isNew: false }
        : { kind: 'text', a: { ...newAnnotation('text', docPt), props: { text: '' } }, isNew: true };
      return;
    }

    if (tool === 'step') {
      s.addAnnotation({ ...newAnnotation('step', docPt), props: { seq: s.nextStepSeq() } });
      return;
    }

    if (DRAW_TOOLS.includes(tool)) {
      s.setSelection([]);
      const base = newAnnotation(tool as Annotation['type'], docPt);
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
      case 'highlighter': {
        if (a.tool === 'highlighter' && shift) return { ...b, props: { points: [0, 0, dx, dy] } };
        const prev = draft && draft.id === b.id ? draft.props.points ?? [0, 0] : [0, 0];
        const lx = prev[prev.length - 2], ly = prev[prev.length - 1];
        if (!final && Math.hypot(dx - lx, dy - ly) * zoom < 2) return draft;
        return { ...b, props: { points: [...prev, dx, dy] } };
      }
      case 'rect':
      case 'ellipse': {
        if (shift) {
          const m = Math.max(Math.abs(dx), Math.abs(dy));
          dx = Math.sign(dx || 1) * m;
          dy = Math.sign(dy || 1) * m;
        }
        // Keep w/h positive: move the origin along the node's own axes.
        const ox = Math.min(0, dx), oy = Math.min(0, dy);
        const origin = annotationTransform(b).point({ x: ox, y: oy });
        return { ...b, x: origin.x, y: origin.y, props: { w: Math.abs(dx), h: Math.abs(dy) } };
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
      } else if (a.kind === 'draw') {
        setDraft(updateDraw(p, e.shiftKey, false));
      }
    };
    const up = (e: PointerEvent) => {
      const a = act.current;
      if (!a) return;
      act.current = null;
      const p = pointerFromEvent(e);
      const s = useStore.getState();
      if (a.kind === 'text') {
        beginTextEdit(a.a, a.isNew);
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
            return len * zoom < 4 && final.type !== 'pen';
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
    if (a && (a.type === 'text' || a.type === 'callout')) beginTextEdit(a, false);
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

  const onTransformEnd = () => {
    const tr = trRef.current;
    if (!tr) return;
    const s = useStore.getState();
    const changes = new Map<string, Annotation>();
    for (const node of tr.nodes()) {
      const a = s.annotations.find((x) => x.id === node.id());
      if (!a) continue;
      const fx = Math.abs(node.scaleX()), fy = Math.abs(node.scaleY());
      node.scaleX(a.scaleX);
      node.scaleY(a.scaleY);
      const p = { ...a.props };
      const style = { ...a.style };
      if (p.points) p.points = p.points.map((v, i) => (i % 2 === 0 ? v * fx : v * fy));
      if (p.w !== undefined) p.w *= fx;
      if (p.h !== undefined) p.h *= fy;
      if (p.tx !== undefined) p.tx *= fx;
      if (p.ty !== undefined) p.ty *= fy;
      if (a.type === 'text' || a.type === 'step') style.fontSize = Math.max(4, style.fontSize * Math.sqrt(fx * fy));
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
    : tool === 'select' ? 'default' : tool === 'text' ? 'text' : tool === 'crop' ? 'default' : 'crosshair';

  const textEditStyleAnn = textEdit ? (annotations.find((a) => a.id === textEdit.a.id) ?? textEdit.a) : null;

  return (
    <div className="canvas-wrap" ref={wrapRef} style={{ cursor }} onContextMenu={(e) => e.preventDefault()}>
      <Stage
        ref={stageRef}
        width={viewport.w}
        height={viewport.h}
        scaleX={zoom}
        scaleY={zoom}
        x={pan.x}
        y={pan.y}
        onMouseDown={onStageMouseDown}
        onDblClick={onDblClick}
        onDragEnd={onDragEnd}
      >
        <Layer>
          <Rect name="backdrop" x={0} y={0} width={place.out.w} height={place.out.h} fill="#fff" listening={false}
            shadowColor="#000" shadowBlur={24 / zoom} shadowOpacity={0.35} />
          <Group ref={contentRef} {...place.outer}>
            <Group {...place.inner} clipX={place.clip.x} clipY={place.clip.y} clipWidth={place.clip.w} clipHeight={place.clip.h}>
              <KImage name="base-image" image={doc.preview} width={doc.naturalWidth} height={doc.naturalHeight} listening={false} />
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
            </Group>
          </Group>
          {cropOverlay}
          <Transformer
            ref={trRef}
            rotateEnabled={!regionSelected}
            flipEnabled={false}
            keepRatio={ratioLocked}
            enabledAnchors={ratioLocked ? CORNER_ANCHORS : ALL_ANCHORS}
            ignoreStroke
            anchorSize={9}
            anchorCornerRadius={2}
            borderStroke="#0a84ff"
            anchorStroke="#0a84ff"
            rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]}
            boundBoxFunc={(oldBox, newBox) => (Math.abs(newBox.width) < 4 || Math.abs(newBox.height) < 4 ? oldBox : newBox)}
            onTransformEnd={onTransformEnd}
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
              anchorSize={11}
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
      {textEdit && textEditStyleAnn && (
        <TextEditor
          key={textEdit.a.id}
          a={{ ...textEditStyleAnn, props: { ...textEditStyleAnn.props, text: textEdit.a.props.text } }}
          doc={doc}
          screen={docToScreen(doc, transforms, zoom, pan).multiply(annotationTransform(textEdit.a))}
          zoom={zoom}
          onDone={endTextEdit}
        />
      )}
    </div>
  );
}
