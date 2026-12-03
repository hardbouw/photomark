import { useMemo } from 'react';
import type Konva from 'konva';
import { Arrow, Circle, Ellipse, Group, Image as KImage, Label, Line, Rect, Shape, Tag, Text } from 'react-konva';
import type { Annotation, Doc } from '../doc/model';
import { contrastColor } from '../tools/tools';
import { measureTextHeight } from './geometry';
import { type EffectKind, effectCanvas } from './effects';
import { adjusted } from './adjust';
import { useStore } from '../doc/store';
import { paintBrush, traceShape } from './shapes';

type Props = {
  a: Annotation;
  doc: Doc;
  zoom: number;
  stepNumber?: number;
  draggable?: boolean;
  hidden?: boolean;
};

export const TEXT_PAD = 0.35; // × fontSize, background box padding
export const CALLOUT_PAD = 0.6;

export function calloutHeight(a: Annotation, unit: number) {
  const fs = a.style.fontSize * unit;
  return measureTextHeight(a.props.text ?? '', fs, a.style.fontFamily, a.props.w ?? 200, fs * CALLOUT_PAD);
}

export function AnnotationNode({ a, doc, zoom, stepNumber, draggable, hidden }: Props) {
  const u = doc.unit;
  const s = a.style;
  const sw = s.strokeWidth * u;
  const hit = Math.max(sw, 14 / zoom);
  const common = {
    id: a.id,
    name: 'annot',
    x: a.x,
    y: a.y,
    rotation: a.rotation,
    scaleX: a.scaleX,
    scaleY: a.scaleY,
    draggable,
    visible: !hidden,
  };
  const pts = a.props.points ?? [0, 0, 0, 0];

  switch (a.type) {
    case 'arrow':
      return (
        <Group {...common} opacity={s.opacity}>
          <Arrow points={pts} stroke={s.stroke} fill={s.stroke} strokeWidth={sw} hitStrokeWidth={hit}
            pointerLength={sw * 3 + 4 * u} pointerWidth={sw * 3 + 4 * u} lineCap="round" lineJoin="round" />
        </Group>
      );
    case 'line':
      return (
        <Group {...common} opacity={s.opacity}>
          <Line points={pts} stroke={s.stroke} strokeWidth={sw} hitStrokeWidth={hit} lineCap="round" />
        </Group>
      );
    case 'pen': {
      const brush = a.props.brush ?? 'brush';
      if (brush === 'brush' || brush === 'pencil') {
        return (
          <Group {...common} opacity={s.opacity}>
            <Line points={pts} stroke={s.stroke} strokeWidth={sw} hitStrokeWidth={hit}
              tension={brush === 'pencil' ? 0 : 0.4} lineCap="round" lineJoin="round" />
          </Group>
        );
      }
      return (
        <Group {...common} opacity={s.opacity}>
          <Shape listening={false} sceneFunc={(ctx) => paintBrush(ctx._context, brush, pts, s.stroke, sw, a.id)} />
          <Line points={pts} stroke="rgba(0,0,0,0)" strokeWidth={sw} hitStrokeWidth={hit * 1.5} />
        </Group>
      );
    }
    case 'shape': {
      const w = a.props.w ?? 0, h = a.props.h ?? 0, kind = a.props.shape ?? 'triangle';
      return (
        <Group {...common} opacity={s.opacity}>
          <Shape
            sceneFunc={(ctx, shape) => {
              traceShape(ctx, kind, w, h);
              ctx.fillStrokeShape(shape);
            }}
            stroke={sw > 0 ? s.stroke : undefined}
            strokeWidth={sw}
            strokeEnabled={sw > 0}
            fill={s.fill ?? undefined}
            fillEnabled={!!s.fill}
            lineJoin="round"
            hitStrokeWidth={hit}
          />
        </Group>
      );
    }
    case 'highlighter':
      return (
        <Group {...common} opacity={s.opacity} globalCompositeOperation="multiply">
          <Line points={pts} stroke={s.stroke} strokeWidth={sw} hitStrokeWidth={hit} tension={0.3}
            lineCap="round" lineJoin="round" />
        </Group>
      );
    case 'rect':
      return (
        <Group {...common} opacity={s.opacity}>
          <Rect width={a.props.w} height={a.props.h} stroke={s.stroke} strokeWidth={sw}
            fill={s.fill ?? undefined} cornerRadius={s.cornerRadius * u} hitStrokeWidth={hit}
            fillEnabled={!!s.fill} />
        </Group>
      );
    case 'ellipse': {
      const w = a.props.w ?? 0, h = a.props.h ?? 0;
      return (
        <Group {...common} opacity={s.opacity}>
          <Ellipse x={w / 2} y={h / 2} radiusX={w / 2} radiusY={h / 2} stroke={s.stroke} strokeWidth={sw}
            fill={s.fill ?? undefined} fillEnabled={!!s.fill} hitStrokeWidth={hit} />
        </Group>
      );
    }
    case 'text': {
      const fs = s.fontSize * u;
      return (
        <Label {...common} opacity={s.opacity}>
          <Tag fill={s.textBg ? (s.fill ?? contrastColor(s.stroke)) : 'rgba(0,0,0,0)'} cornerRadius={fs * 0.2} />
          <Text text={a.props.text ?? ''} fontSize={fs} fontFamily={s.fontFamily} fill={s.stroke}
            padding={s.textBg ? fs * TEXT_PAD : 0} lineHeight={1.25} {...textStyle(s)} />
        </Label>
      );
    }
    case 'step': {
      const r = s.fontSize * u * 0.85;
      return (
        <Group {...common} opacity={s.opacity}>
          <Circle radius={r} fill={s.stroke} stroke={contrastColor(s.stroke)} strokeWidth={r * 0.1} />
          <Text text={String(stepNumber ?? 1)} width={r * 2} height={r * 2} offsetX={r} offsetY={r}
            align="center" verticalAlign="middle" fontSize={s.fontSize * u} fontStyle="bold"
            fontFamily={s.fontFamily} fill={contrastColor(s.stroke)} listening={false} />
        </Group>
      );
    }
    case 'callout':
      return <Callout a={a} common={common} unit={u} />;
    case 'redact':
      return (
        <Group {...common}>
          <Rect width={a.props.w} height={a.props.h} fill={s.stroke} />
        </Group>
      );
    case 'blur':
    case 'pixelate':
      return <RegionEffect a={a} doc={doc} common={common} zoom={zoom} />;
    case 'eraser':
      return (
        <Group {...common}>
          <Line points={pts} stroke={s.stroke} strokeWidth={sw} hitStrokeWidth={hit} lineCap="square" lineJoin="round" />
        </Group>
      );
    case 'patch':
      return (
        <Group {...common} opacity={s.opacity}>
          <KImage image={a.props.img} width={a.props.w} height={a.props.h} />
        </Group>
      );
    case 'area':
      return <Area a={a} common={common} />;
  }
}

/** Konva text attributes for bold / italic / underline / strikethrough / alignment. */
export function textStyle(s: Annotation['style']) {
  const fontStyle = [s.italic && 'italic', s.bold && 'bold'].filter(Boolean).join(' ') || 'normal';
  const textDecoration = [s.underline && 'underline', s.strike && 'line-through'].filter(Boolean).join(' ');
  return { fontStyle, textDecoration, align: s.align ?? 'left' };
}

/** Solid polygon (or a box minus the polygon, for an inverted selection). */
function Area({ a, common }: { a: Annotation; common: Record<string, unknown> }) {
  const p = a.props.points ?? [];
  const w = a.props.w ?? 0, h = a.props.h ?? 0;
  const trace = (ctx: Konva.Context) => {
    ctx.beginPath();
    if (a.props.invert) ctx.rect(0, 0, w, h);
    if (p.length >= 6) {
      ctx.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
      ctx.closePath();
    }
  };
  return (
    <Group {...common}>
      <Shape
        fill="#000"
        sceneFunc={(ctx) => {
          trace(ctx);
          ctx.setAttr('fillStyle', a.style.stroke);
          ctx._context.fill('evenodd');
        }}
        hitFunc={(ctx, shape) => {
          trace(ctx);
          ctx.fillStrokeShape(shape);
        }}
      />
    </Group>
  );
}

function Callout({ a, common, unit }: { a: Annotation; common: Record<string, unknown>; unit: number }) {
  const s = a.style;
  const fs = s.fontSize * unit;
  const w = a.props.w ?? 200;
  const h = calloutHeight(a, unit);
  const tx = a.props.tx ?? 0, ty = a.props.ty ?? 0;
  const sw = s.strokeWidth * unit;
  const fill = s.fill ?? '#ffffff';
  const r = Math.min(s.cornerRadius * unit, w / 2, h / 2);

  const path = (ctx: Konva.Context) => {
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.arcTo(w, 0, w, h, r);
    ctx.arcTo(w, h, 0, h, r);
    ctx.arcTo(0, h, 0, 0, r);
    ctx.arcTo(0, 0, w, 0, r);
    ctx.closePath();
    const cx = w / 2, cy = h / 2;
    const dx = tx - cx, dy = ty - cy;
    const len = Math.hypot(dx, dy) || 1;
    const bw = Math.min(w, h) * 0.22;
    const nx = (-dy / len) * bw, ny = (dx / len) * bw;
    ctx.moveTo(cx + nx, cy + ny);
    ctx.lineTo(tx, ty);
    ctx.lineTo(cx - nx, cy - ny);
    ctx.closePath();
  };

  return (
    <Group {...common} opacity={s.opacity}>
      <Shape
        fill="#000"
        sceneFunc={(ctx) => {
          path(ctx);
          if (sw > 0) {
            ctx.setAttr('lineWidth', sw * 2);
            ctx.setAttr('lineJoin', 'round');
            ctx.setAttr('strokeStyle', s.stroke);
            ctx.stroke();
          }
          ctx.setAttr('fillStyle', fill);
          ctx.fill();
        }}
        hitFunc={(ctx, shape) => {
          path(ctx);
          ctx.fillStrokeShape(shape);
        }}
      />
      <Text text={a.props.text ?? ''} width={w} padding={fs * CALLOUT_PAD} fontSize={fs} fontFamily={s.fontFamily}
        fill={contrastColor(fill)} lineHeight={1.25} wrap="word" listening={false} {...textStyle(s)} />
    </Group>
  );
}

/**
 * Blur / pixelate: draws a processed copy of the image region. The region is first cut out
 * of what is below it (destination-out), so the original pixels can never show through.
 * Export re-processes the region from the full-resolution original (see io/export.ts).
 */
function RegionEffect({ a, doc, common, zoom }: { a: Annotation; doc: Doc; common: Record<string, unknown>; zoom: number }) {
  const w = a.props.w ?? 0, h = a.props.h ?? 0;
  const ix = Math.max(0, a.x), iy = Math.max(0, a.y);
  const iw = Math.min(doc.naturalWidth, a.x + w) - ix;
  const ih = Math.min(doc.naturalHeight, a.y + h) - iy;
  const ps = doc.previewScale;
  const kind = a.type as EffectKind;
  const strength = (kind === 'blur' ? a.style.blurStrength : a.style.pixelSize) * doc.unit; // original px
  const valid = iw > 0.5 && ih > 0.5;

  const adjust = useStore((s) => s.adjust);
  const processed = useMemo(
    () => (valid ? effectCanvas(adjusted(doc.preview, adjust), ix * ps, iy * ps, iw * ps, ih * ps, kind, strength * ps) : null),
    [valid, doc.preview, adjust, ix, iy, iw, ih, ps, kind, strength],
  );

  return (
    <Group {...common}>
      {processed && (
        <>
          <Rect name="region-cut" x={ix - a.x} y={iy - a.y} width={iw} height={ih} fill="#000"
            globalCompositeOperation="destination-out" listening={false} />
          <KImage
            name="region-img"
            x={ix - a.x}
            y={iy - a.y}
            width={iw}
            height={ih}
            image={processed}
            regionType={kind}
            docCrop={{ x: ix, y: iy, width: iw, height: ih }}
            docStrength={strength}
            listening={false}
          />
        </>
      )}
      <Rect name="screen-only" width={w} height={h} fill="rgba(0,0,0,0)" stroke="rgba(255,255,255,0.55)"
        strokeWidth={1 / zoom} dash={[4 / zoom, 4 / zoom]} />
    </Group>
  );
}

export function useStepNumbers(annotations: Annotation[]) {
  return useMemo(() => {
    const steps = annotations.filter((a) => a.type === 'step').sort((p, q) => (p.props.seq ?? 0) - (q.props.seq ?? 0));
    const m = new Map<string, number>();
    steps.forEach((s, i) => m.set(s.id, i + 1));
    return m;
  }, [annotations]);
}
