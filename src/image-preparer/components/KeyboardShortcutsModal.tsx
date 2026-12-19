"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Keyboard } from "lucide-react";
import { CloseButton } from "./CloseButton";

export type ShortcutListing = {
  /** Human-readable key combination, e.g. "Ctrl / Cmd + Z". */
  keys: string;
  /** What the shortcut does. */
  label: string;
  /** Section heading the shortcut is listed under. */
  group: string;
};

type Props = {
  open: boolean;
  shortcuts: readonly ShortcutListing[];
  onClose: () => void;
};

/**
 * Lightbox listing every shortcut the editor currently handles.
 *
 * The list is passed in from the same array the key handler dispatches from, so
 * the modal cannot drift out of sync with the implemented shortcuts.
 */
export default function KeyboardShortcutsModal({ open, shortcuts, onClose }: Props) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;

  const groups = shortcuts.reduce<Record<string, ShortcutListing[]>>((acc, shortcut) => {
    (acc[shortcut.group] ??= []).push(shortcut);
    return acc;
  }, {});

  return createPortal(
    <div
      className="fixed inset-0 z-[900] flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="image-preparer-shortcuts-title"
      onClick={onClose}
    >
      <div
        className="relative max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-red-50 text-red-600">
              <Keyboard className="h-5 w-5" />
            </div>
            <div>
              <h2 id="image-preparer-shortcuts-title" className="text-lg font-semibold text-slate-900">
                Keyboard shortcuts
              </h2>
              <p className="text-xs text-slate-500">
                Shortcuts are ignored while you are typing in a text field.
              </p>
            </div>
          </div>
          <CloseButton onClick={onClose} aria-label="Close keyboard shortcuts" />
        </div>

        <div className="space-y-4">
          {Object.entries(groups).map(([group, items]) => (
            <div key={group}>
              <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-400">
                {group}
              </h3>
              <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {items.map((shortcut) => (
                  <div
                    key={`${group}-${shortcut.keys}-${shortcut.label}`}
                    className="flex items-center justify-between gap-4 px-3 py-2"
                  >
                    <dt className="text-sm text-slate-700">{shortcut.label}</dt>
                    <dd className="shrink-0 rounded border border-slate-300 bg-slate-50 px-2 py-1 font-mono text-xs font-semibold text-slate-800">
                      {shortcut.keys}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
