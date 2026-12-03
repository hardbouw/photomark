import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type Konva from 'konva';
import type { Annotation, Doc } from '../doc/model';
import { contrastColor } from '../tools/tools';
import { CALLOUT_PAD, TEXT_PAD } from './AnnotationNode';

type Props = {
  a: Annotation;
  doc: Doc;
  screen: Konva.Transform; // annotation frame → container px
  zoom: number;
  onDone: (text: string | null) => void;
};

/**
 * In-place text editing. The textarea keeps its own native undo while typing;
 * the change becomes one history step when editing finishes.
 */
export function TextEditor({ a, doc, screen, zoom, onDone }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(a.props.text ?? '');
  const done = useRef(false);
  const s = a.style;
  const fs = s.fontSize * doc.unit;
  const isCallout = a.type === 'callout';
  const pad = isCallout ? fs * CALLOUT_PAD : s.textBg ? fs * TEXT_PAD : 0;
  const bg = isCallout ? (s.fill ?? '#ffffff') : s.textBg ? (s.fill ?? contrastColor(s.stroke)) : 'transparent';
  const color = isCallout ? contrastColor(s.fill ?? '#ffffff') : s.stroke;
  const [m0, m1, m2, m3, m4, m5] = screen.getMatrix();

  const finish = (text: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(text);
  };

  useEffect(() => {
    const el = ref.current!;
    el.focus();
    el.select();
  }, []);

  useLayoutEffect(() => {
    const el = ref.current!;
    if (!isCallout) {
      el.style.width = '0px';
      el.style.width = `${Math.max(el.scrollWidth + 2, fs * zoom)}px`;
    }
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight}px`;
  }, [value, zoom, isCallout, fs, s.fontFamily, s.bold, s.italic, s.textBg]);

  return (
    <textarea
      ref={ref}
      className="text-editor"
      value={value}
      wrap={isCallout ? 'soft' : 'off'}
      spellCheck={false}
      placeholder={isCallout ? 'Callout text' : 'Text'}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          finish(value);
        }
      }}
      style={{
        transform: `matrix(${m0 / zoom}, ${m1 / zoom}, ${m2 / zoom}, ${m3 / zoom}, ${m4}, ${m5})`,
        fontSize: `${fs * zoom}px`,
        fontFamily: s.fontFamily,
        fontWeight: s.bold ? 'bold' : 'normal',
        fontStyle: s.italic ? 'italic' : 'normal',
        textDecoration: [s.underline && 'underline', s.strike && 'line-through'].filter(Boolean).join(' ') || 'none',
        textAlign: s.align ?? 'left',
        lineHeight: 1.25,
        padding: `${pad * zoom}px`,
        color,
        background: bg,
        opacity: s.opacity,
        width: isCallout ? `${(a.props.w ?? 200) * zoom}px` : undefined,
        borderRadius: isCallout ? `${s.cornerRadius * doc.unit * zoom}px` : `${fs * 0.2 * zoom}px`,
      }}
    />
  );
}
