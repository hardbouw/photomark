import type React from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type Konva from 'konva';
import type { Annotation, Doc, Style, TextFmt, TextRun } from '../doc/model';
import { useStore } from '../doc/store';
import { isTextEntry } from '../commands';
import { isTauri } from '../io/native';
import { contrastColor } from '../tools/tools';
import { annotationTransform } from './geometry';
import {
  LINE_HEIGHT, boldCase, fmtAt, foldUniform, formatRange, isFmtKey, isTextBox, layoutText, rangeStyle, replaceRange,
  resizeTextBox, runsOf, scaleText, styleWhole, textColor, textPad, withRuns,
} from './richText';
import { textSession } from './textSession';

type Props = {
  a: Annotation; // as it was when editing started
  doc: Doc;
  view: Konva.Transform; // original px → container px
  zoom: number;
  at: { x: number; y: number } | null; // where existing text was clicked (client px): the caret goes there
  onDone: (a: Annotation) => void;
};

type Sel = { anchor: number; focus: number };
type Step = { a: Annotation; sel: Sel };

const TOGGLES = ['bold', 'italic', 'underline', 'strike'];
const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const SIDES = ['middle-left', 'middle-right'];
const EDGES = ['top-center', 'bottom-center'];

// ── letters ↔ DOM: one <span> per run, line breaks as "\n" ────────

const formats = new WeakMap<Node, TextFmt | undefined>();

function paint(root: HTMLElement, a: Annotation) {
  const color = textColor(a);
  const nodes: Node[] = runsOf(a).map((r) => {
    const s: Style = { ...a.style, ...r.f };
    const el = document.createElement('span');
    el.textContent = r.t;
    el.style.fontWeight = s.bold ? 'bold' : 'normal';
    el.style.fontStyle = s.italic ? 'italic' : 'normal';
    el.style.textDecoration = [s.underline && 'underline', s.strike && 'line-through'].filter(Boolean).join(' ') || 'none';
    el.style.color = r.f?.stroke ?? color;
    el.style.fontFamily = s.fontFamily;
    el.style.fontSize = `${s.fontSize / a.style.fontSize}em`;
    formats.set(el, r.f);
    return el;
  });
  const text = a.props.text ?? '';
  if (!text || text.endsWith('\n')) { // an empty last line needs something to hold the caret
    const br = document.createElement('br');
    br.dataset.end = '';
    nodes.push(br);
  }
  root.replaceChildren(...nodes);
  root.toggleAttribute('data-empty', !text);
}

function readRuns(root: HTMLElement): TextRun[] {
  const out: TextRun[] = [];
  const walk = (n: Node, f: TextFmt | undefined) => {
    if (n.nodeType === Node.TEXT_NODE) out.push({ t: n.nodeValue ?? '', f });
    else if (n.nodeName === 'BR') {
      if (!(n as HTMLElement).hasAttribute('data-end')) out.push({ t: '\n', f });
    } else n.childNodes.forEach((c) => walk(c, formats.has(n) ? formats.get(n) : f));
  };
  walk(root, undefined);
  return out;
}

function offsetOf(root: HTMLElement, node: Node, offset: number): number {
  const r = document.createRange();
  r.setStart(root, 0);
  r.setEnd(node, offset);
  return r.toString().length;
}

function pointAt(root: HTMLElement, offset: number): [Node, number] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let left = offset;
  let last: Node | null = null;
  while (walker.nextNode()) {
    last = walker.currentNode;
    const len = last.nodeValue!.length;
    // After a final line break the caret belongs on the empty line below it.
    if (left < len || (left === len && !last.nodeValue!.endsWith('\n'))) return [last, left];
    left -= len;
  }
  return last && !root.querySelector('br[data-end]') ? [last, last.nodeValue!.length] : [root, Math.max(0, root.childNodes.length - 1)];
}

function readSel(root: HTMLElement): Sel | null {
  const s = window.getSelection();
  if (!s?.anchorNode || !s.focusNode || !root.contains(s.anchorNode) || !root.contains(s.focusNode)) return null;
  return { anchor: offsetOf(root, s.anchorNode, s.anchorOffset), focus: offsetOf(root, s.focusNode, s.focusOffset) };
}

function caretFromPoint(root: HTMLElement, p: { x: number; y: number }): number | null {
  const d = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  const pos = d.caretPositionFromPoint?.(p.x, p.y);
  const range = pos ? null : document.caretRangeFromPoint?.(p.x, p.y);
  const node = pos?.offsetNode ?? range?.startContainer;
  if (!node || !root.contains(node)) return null;
  return offsetOf(root, node, pos?.offset ?? range!.startOffset);
}

/**
 * In-place text editing with per-letter formatting, handles to resize and edges to move. It keeps its own
 * undo while open; everything done here becomes one history step when editing finishes.
 */
export function TextEditor({ a: initial, doc, view, zoom, at, onDone }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [cur, setCur] = useState(initial);
  const live = useRef({ a: initial, sel: { anchor: 0, focus: 0 } as Sel, pending: null as TextFmt | null, composing: false, done: false });
  const undo = useRef<{ past: Step[]; future: Step[]; key: string | null }>({ past: [], future: [], key: null });
  /** True while the mouse is used in the options bar or colour dialog: losing focus there does not end the edit. */
  const styling = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const unit = doc.unit;

  const range = () => {
    const { anchor, focus } = live.current.sel;
    return [Math.min(anchor, focus), Math.max(anchor, focus)] as const;
  };

  const publish = () => {
    const l = live.current;
    useStore.setState({ textFmt: { type: l.a.type, style: rangeStyle(l.a, ...range(), l.pending) } });
  };

  const showSel = () => {
    const root = rootRef.current!;
    if (document.activeElement !== root) return;
    const { anchor, focus } = live.current.sel;
    window.getSelection()?.setBaseAndExtent(...pointAt(root, anchor), ...pointAt(root, focus));
  };

  const show = (a: Annotation, sel: Sel) => {
    const l = live.current;
    l.a = a;
    l.sel = sel;
    setCur(a);
    if (!l.composing) {
      paint(rootRef.current!, a);
      showSel();
    }
    publish();
  };

  /** One undoable change; consecutive ones with the same key are undone together. */
  const change = (a: Annotation, sel: Sel = live.current.sel, key: string | null = null) => {
    const u = undo.current;
    if (!key || key !== u.key) u.past.push({ a: live.current.a, sel: live.current.sel });
    u.key = key;
    u.future = [];
    show(a, sel);
  };

  const step = (from: Step[], to: Step[]) => {
    const s = from.pop();
    if (!s) return;
    to.push({ a: live.current.a, sel: live.current.sel });
    undo.current.key = null;
    live.current.pending = null;
    show(s.a, s.sel);
  };

  const replace = (from: number, to: number, text: string, key: string | null) => {
    const l = live.current;
    const runs = runsOf(l.a);
    const insert = text ? [{ t: text, f: { ...fmtAt(runs, to > from ? from + 1 : from), ...l.pending } }] : [];
    l.pending = null;
    const end = from + text.length;
    change(withRuns(l.a, replaceRange(runs, from, to, insert)), { anchor: end, focus: end }, key);
  };

  const remember = (patch: Partial<Style>) => {
    if (Object.keys(patch).length) useStore.getState().rememberStyle(live.current.a.type, patch);
  };

  const apply = (patch: Partial<Style>) => {
    const l = live.current;
    const [from, to] = range();
    const text = l.a.props.text ?? '';
    const all = from === 0 && to === text.length;
    const callout = l.a.type === 'callout';
    const whole: Record<string, unknown> = {}, letters: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch)) {
      const outline = callout && k === 'stroke'; // a callout's own colour is its outline
      if (!isFmtKey(k) || (outline && to === from)) whole[k] = v;
      else if (all && !outline && (text || !TOGGLES.includes(k))) whole[k] = v;
      else letters[k] = v;
    }
    let a = l.a;
    if (Object.keys(whole).length) a = styleWhole(a, whole as Partial<Style>);
    if (Object.keys(letters).length) {
      if (to > from) a = withRuns(a, formatRange(runsOf(a), from, to, letters as TextFmt));
      else l.pending = { ...l.pending, ...letters } as TextFmt;
    }
    if (a !== l.a) change(a, l.sel, `style:${Object.keys(patch).join()}:${from}:${to}`);
    else publish();
    remember(whole as Partial<Style>);
  };

  const changeCase = (mode: 'proper' | 'sentence') => {
    const l = live.current;
    const [from, to] = range();
    const text = l.a.props.text ?? '';
    if (!text) return;
    l.pending = null;
    change(to > from ? boldCase(l.a, from, to, mode) : boldCase(l.a, 0, text.length, mode));
  };

  const finish = () => {
    const l = live.current;
    if (l.done) return;
    if (l.composing) l.a = withRuns(l.a, readRuns(rootRef.current!));
    l.done = true;
    onDoneRef.current(foldUniform(l.a));
  };

  const actions = useRef({ apply, changeCase, finish, step, replace, range, publish });
  actions.current = { apply, changeCase, finish, step, replace, range, publish };

  useLayoutEffect(() => {
    const root = rootRef.current!;
    const l = live.current;
    const act = () => actions.current;
    const session = {
      apply: (p: Partial<Style>) => act().apply(p),
      changeCase: (m: 'proper' | 'sentence') => act().changeCase(m),
      undo: () => act().step(undo.current.past, undo.current.future),
      redo: () => act().step(undo.current.future, undo.current.past),
      finish: () => act().finish(),
    };
    textSession.current = session;
    paint(root, l.a);
    root.focus({ preventScroll: true });
    const end = (l.a.props.text ?? '').length;
    const caret = (at && caretFromPoint(root, at)) ?? end;
    l.sel = { anchor: caret, focus: caret };
    showSel();
    act().publish();

    const onSelection = () => {
      if (l.composing || document.activeElement !== root) return;
      const s = readSel(root);
      if (!s || (s.anchor === l.sel.anchor && s.focus === l.sel.focus)) return;
      l.sel = s;
      l.pending = null;
      undo.current.key = null;
      act().publish();
    };

    // Native listener: React's onBeforeInput is a synthetic event without inputType.
    const beforeInput = (e: InputEvent) => {
      const type = e.inputType;
      if (type.startsWith('format') || type.startsWith('history')) return e.preventDefault();
      if (l.composing || e.isComposing || type === 'insertCompositionText') return;
      const target = e.getTargetRanges?.()[0];
      let [from, to] = act().range();
      if (target && root.contains(target.startContainer) && root.contains(target.endContainer)) {
        from = offsetOf(root, target.startContainer, target.startOffset);
        to = offsetOf(root, target.endContainer, target.endOffset);
      }
      if (type.startsWith('delete')) {
        if (to === from) return; // left to the browser, then read back in onInput
        e.preventDefault();
        return act().replace(from, to, '', 'delete');
      }
      if (!type.startsWith('insert')) return;
      const text = type === 'insertParagraph' || type === 'insertLineBreak' ? '\n'
        : e.data ?? e.dataTransfer?.getData('text/plain');
      if (text == null) return;
      e.preventDefault();
      act().replace(from, to, text.replace(/\r\n?/g, '\n'), type === 'insertText' ? 'type' : null);
    };

    const zone = (t: EventTarget | null) => !!(t as Element | null)?.closest?.('.optionsbar, .popover, .edit-colors');
    const down = (e: MouseEvent) => (styling.current = zone(e.target));
    const click = (e: MouseEvent) => {
      if (!zone(e.target)) return;
      setTimeout(() => {
        if (l.done || isTextEntry() || document.querySelector('.modal')) return;
        root.focus({ preventScroll: true });
        showSel();
      }, 0);
    };
    document.addEventListener('selectionchange', onSelection);
    root.addEventListener('beforeinput', beforeInput);
    window.addEventListener('mousedown', down, true);
    window.addEventListener('click', click);
    return () => {
      document.removeEventListener('selectionchange', onSelection);
      root.removeEventListener('beforeinput', beforeInput);
      window.removeEventListener('mousedown', down, true);
      window.removeEventListener('click', click);
      if (textSession.current === session) textSession.current = null;
      useStore.setState({ textFmt: null });
    };
  }, []);

  /** Changes the browser made itself (composition, some deletions) are read back from the DOM. */
  const readBack = () => {
    const l = live.current;
    const root = rootRef.current!;
    const sel = readSel(root) ?? l.sel;
    change(withRuns(l.a, readRuns(root)), sel, 'type');
    if (l.composing) root.toggleAttribute('data-empty', !l.a.props.text);
  };

  useEffect(() => publish(), [cur.style]);

  // ── handles and edges ───────────────────────────────────────────
  const drag = (anchor: string | null) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const start = live.current.a;
    // Without letters there is nothing to scale: the field as shown (its placeholder) becomes a text box.
    const empty = !start.props.text;
    const root = rootRef.current!;
    const size = empty ? { w: root.offsetWidth / zoom, h: root.offsetHeight / zoom } : layoutText(start, unit);
    const frame = annotationTransform(start);
    const toLocal = view.copy().multiply(frame).invert();
    const p0 = toLocal.point({ x: e.clientX, y: e.clientY });
    const key = `drag:${performance.now()}`;
    const move = (ev: PointerEvent) => {
      const p = toLocal.point({ x: ev.clientX, y: ev.clientY });
      const dx = p.x - p0.x, dy = p.y - p0.y;
      let next: Annotation;
      if (!anchor) {
        next = { ...start, ...frame.point({ x: dx, y: dy }) };
      } else {
        const left = anchor.includes('left'), top = anchor.includes('top');
        const w = size.w + (left ? -dx : anchor.includes('right') ? dx : 0);
        const h = size.h + (top ? -dy : anchor.includes('bottom') ? dy : 0);
        if (CORNERS.includes(anchor) && !empty && (!isTextBox(start) || ev.shiftKey)) {
          const scaled = scaleText(start, (w / size.w + h / size.h) / 2);
          const k = scaled.style.fontSize / start.style.fontSize;
          next = { ...scaled, ...frame.point({ x: left ? size.w * (1 - k) : 0, y: top ? size.h * (1 - k) : 0 }) };
        } else {
          next = resizeTextBox(start, unit, anchor, w, h, frame.point({ x: left ? dx : 0, y: top ? dy : 0 }));
        }
      }
      change(next, live.current.sel, key);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const s = cur.style;
  const fs = s.fontSize * unit;
  const isCallout = cur.type === 'callout';
  const boxed = isCallout || isTextBox(cur);
  const bg = isCallout ? (s.fill ?? '#ffffff') : s.textBg ? (s.fill ?? contrastColor(s.stroke)) : 'transparent';
  const [m0, m1, m2, m3, m4, m5] = view.copy().multiply(annotationTransform(cur)).getMatrix();
  const anchors = isCallout ? [] : isTextBox(cur) ? [...EDGES, ...SIDES, ...CORNERS] : [...SIDES, ...CORNERS];
  const keep = (e: React.MouseEvent) => {
    e.preventDefault(); // the text keeps the focus
    e.stopPropagation();
  };

  return (
    <div className="text-frame" style={{ transform: `matrix(${m0 / zoom}, ${m1 / zoom}, ${m2 / zoom}, ${m3 / zoom}, ${m4}, ${m5})` }}>
      <div
        ref={rootRef}
        className="text-editor"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline
        aria-label={isCallout ? 'Callout text' : 'Text'}
        spellCheck={false}
        data-placeholder={isCallout ? 'Callout text' : 'Text'}
        onInput={readBack}
        onCompositionStart={() => (live.current.composing = true)}
        onCompositionEnd={() => {
          live.current.composing = false;
          readBack();
        }}
        onCut={(e) => {
          const [from, to] = range();
          e.preventDefault();
          if (to === from) return;
          e.clipboardData.setData('text/plain', (live.current.a.props.text ?? '').slice(from, to));
          replace(from, to, '', null);
        }}
        onBlur={() => !styling.current && finish()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          const mod = e.metaKey || e.ctrlKey;
          const k = e.key.toLowerCase();
          if (e.key === 'Escape' || (e.key === 'Enter' && mod)) {
            e.preventDefault();
            finish();
          } else if (mod && !e.altKey && !e.shiftKey && (k === 'b' || k === 'i' || k === 'u')) {
            e.preventDefault();
            const now = rangeStyle(live.current.a, ...range(), live.current.pending);
            apply(k === 'b' ? { bold: !now.bold } : k === 'i' ? { italic: !now.italic } : { underline: !now.underline });
          } else if (mod && !e.altKey && k === 'z' && !isTauri()) { // the native menu's Undo / Redo call the session
            e.preventDefault();
            if (e.shiftKey) textSession.current?.redo();
            else textSession.current?.undo();
          }
        }}
        style={{
          fontSize: `${fs * zoom}px`,
          fontFamily: s.fontFamily,
          fontWeight: s.bold ? 'bold' : 'normal',
          fontStyle: s.italic ? 'italic' : 'normal',
          textAlign: s.align ?? 'left',
          lineHeight: LINE_HEIGHT,
          padding: `${textPad(cur, unit) * zoom}px`,
          color: textColor(cur),
          caretColor: textColor(cur),
          background: bg,
          opacity: s.opacity,
          whiteSpace: boxed ? 'pre-wrap' : 'pre',
          overflowWrap: boxed ? 'anywhere' : undefined,
          width: boxed ? `${(cur.props.w ?? 200) * zoom}px` : 'max-content',
          minHeight: isTextBox(cur) && cur.props.h ? `${cur.props.h * zoom}px` : undefined,
          borderRadius: isCallout ? `${s.cornerRadius * unit * zoom}px` : `${fs * 0.2 * zoom}px`,
        }}
      />
      {!isCallout && ['top', 'right', 'bottom', 'left'].map((side) => (
        <div key={side} className={`tf-edge ${side}`} title="Drag to move" onMouseDown={keep} onPointerDown={drag(null)} />
      ))}
      {anchors.map((n) => (
        <div key={n} className={`tf-node ${n}`} data-anchor={n} onMouseDown={keep} onPointerDown={drag(n)}
          title={!CORNERS.includes(n) ? 'Drag to resize the text box'
            : !cur.props.text ? 'Drag to resize the text box'
            : isTextBox(cur) ? 'Drag to resize the text box · Shift also resizes the letters' : 'Drag to resize the text'} />
      ))}
    </div>
  );
}
