import type React from 'react';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './icons';

const CloseCtx = createContext<() => void>(() => {});

/** Keeps keyboard focus where it is (e.g. in the text being edited) when a control is clicked. */
export const keepFocus = (e: React.MouseEvent) => e.preventDefault();

/**
 * A button that opens a popover. Clicking an item, clicking outside, or Esc closes it.
 * The trigger and items never take focus, so a text edit in progress stays open.
 */
export function Dropdown({ trigger, title, className = '', disabled, children, align = 'left', split }: {
  trigger: React.ReactNode;
  title?: string;
  className?: string;
  disabled?: boolean;
  children: React.ReactNode;
  align?: 'left' | 'right';
  /** With split, the trigger runs this and only the chevron opens the menu (like Paint's Paste / Select). */
  split?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !popRef.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('mousedown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [open]);

  // Fixed position under the trigger (portalled, so the ribbon's overflow can't clip it), kept on screen.
  useLayoutEffect(() => {
    if (!open || !ref.current || !popRef.current) return setPos(null);
    const t = ref.current.getBoundingClientRect();
    const p = popRef.current.getBoundingClientRect();
    let left = align === 'right' ? t.right - p.width : t.left;
    left = Math.max(8, Math.min(left, window.innerWidth - p.width - 8));
    let top = t.bottom + 4;
    if (top + p.height > window.innerHeight - 8) top = Math.max(8, t.top - p.height - 4);
    setPos({ left, top });
  }, [open, align]);

  const toggle = () => !disabled && setOpen((o) => !o);
  return (
    <div className={`dropdown ${className} ${open ? 'open' : ''}`} ref={ref}>
      {split ? (
        <div className="split">
          <button className="rb split-main" title={title} disabled={disabled} onMouseDown={keepFocus} onClick={split}>{trigger}</button>
          <button className="rb split-chev" title={title} disabled={disabled} onMouseDown={keepFocus} onClick={toggle}>{Icon.chevron}</button>
        </div>
      ) : (
        <button className="rb dd-trigger" title={title} disabled={disabled} onMouseDown={keepFocus} onClick={toggle}>
          {trigger}
          <span className="chev">{Icon.chevron}</span>
        </button>
      )}
      {open && createPortal(
        <div className="popover" ref={popRef} onMouseDown={keepFocus}
          style={{ left: pos?.left ?? -9999, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}>
          <CloseCtx.Provider value={() => setOpen(false)}>{children}</CloseCtx.Provider>
        </div>,
        document.body,
      )}
    </div>
  );
}

export function MenuItem({ icon, label, shortcut, checked, disabled, onSelect, keepOpen }: {
  icon?: React.ReactNode;
  label: React.ReactNode;
  shortcut?: string;
  checked?: boolean;
  disabled?: boolean;
  onSelect: () => void;
  keepOpen?: boolean;
}) {
  const close = useContext(CloseCtx);
  return (
    <button className={`menu-item ${checked ? 'checked' : ''}`} disabled={disabled} onMouseDown={keepFocus}
      role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={checked}
      onClick={() => {
        if (!keepOpen) close();
        onSelect();
      }}>
      <span className="mi-icon">{checked ? Icon.check : icon}</span>
      <span className="mi-label">{label}</span>
      {shortcut && <span className="mi-key">{shortcut}</span>}
    </button>
  );
}

export const MenuSep = () => <div className="menu-sep" />;

/** Closes the enclosing dropdown (for custom popover content such as galleries). */
export const useCloseMenu = () => useContext(CloseCtx);
