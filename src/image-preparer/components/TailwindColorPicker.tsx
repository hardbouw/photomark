"use client";

import { useState, useRef, useEffect } from "react";
import {
  TAILWIND_COLOR_GROUPS,
  tokenToHex,
  isTailwindToken,
  nearestTailwindToken,
} from "../utils/tailwind-colors";

interface TailwindColorPickerProps {
  /** Optional field label rendered above the swatch trigger. */
  label?: string;
  /** Current value as a Tailwind token (e.g. "red-600", "white", "black/50"). */
  value: string;
  /** Called with the selected Tailwind token. */
  onChange: (token: string) => void;
  /** Allow choosing an opacity for the selected color. Default false. */
  allowOpacity?: boolean;
  /** Disable interaction. */
  disabled?: boolean;
  /** Optional id for the trigger button. */
  id?: string;
  /** Extra classes for the wrapper. */
  className?: string;
}

const OPACITY_CHOICES = [100, 90, 75, 50, 25, 10];

/**
 * Shared Tailwind color picker. Renders a swatch trigger that opens a grid of
 * the standard Tailwind palette. Stores/returns Tailwind tokens, not raw colors.
 * This is the single standard color picker for the app.
 */
export default function TailwindColorPicker({
  label,
  value,
  onChange,
  allowOpacity = false,
  disabled = false,
  id,
  className,
}: TailwindColorPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState<"bottom" | "top">("bottom");
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Normalize incoming value to a token for display/highlight (handles legacy hex).
  const token = isTailwindToken(value) ? value : nearestTailwindToken(value);
  const [base, opacityStr] = token.split("/");
  const opacity = opacityStr ? parseInt(opacityStr, 10) : 100;
  const swatchHex = tokenToHex(token);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen]);

  const handleToggle = () => {
    if (disabled) return;
    if (!isOpen && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      const popoverHeight = 420;
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      setPosition(spaceBelow < popoverHeight && spaceAbove > popoverHeight ? "top" : "bottom");
    }
    setIsOpen(!isOpen);
  };

  const selectBase = (newBase: string) => {
    const next = allowOpacity && opacity < 100 ? `${newBase}/${opacity}` : newBase;
    onChange(next);
  };

  const selectOpacity = (op: number) => {
    onChange(op >= 100 ? base : `${base}/${op}`);
  };

  return (
    <div className={`space-y-2 ${className ?? ""}`}>
      {label && <label className="block text-sm font-medium text-gray-700">{label}</label>}
      <div className="relative">
        <div className="flex items-center gap-2">
          <button
            ref={buttonRef}
            id={id}
            type="button"
            onClick={handleToggle}
            disabled={disabled}
            className="w-10 h-10 rounded border-2 border-gray-300 flex-shrink-0 hover:border-gray-400 focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            style={{
              background: `linear-gradient(45deg, #ccc 25%, transparent 25%),
                           linear-gradient(-45deg, #ccc 25%, transparent 25%),
                           linear-gradient(45deg, transparent 75%, #ccc 75%),
                           linear-gradient(-45deg, transparent 75%, #ccc 75%)`,
              backgroundSize: "8px 8px",
              backgroundPosition: "0 0, 0 4px, 4px -4px, -4px 0px",
            }}
            title="Click to choose a color"
          >
            <div className="w-full h-full rounded" style={{ backgroundColor: swatchHex }} />
          </button>
          <div className="flex-1 min-w-0 px-3 py-2 border border-gray-300 rounded-md font-mono text-xs text-gray-700 truncate">
            {token}
          </div>
        </div>

        {isOpen && !disabled && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setIsOpen(false)} />
            <div
              className={`absolute z-20 p-3 bg-white border border-gray-200 rounded-[0.7rem] shadow-xl w-[280px] max-h-[420px] overflow-y-auto ${
                position === "top" ? "bottom-full mb-2" : "top-full mt-2"
              }`}
              onClick={(e) => e.stopPropagation()}
            >
              {TAILWIND_COLOR_GROUPS.map((group) => (
                <div key={group.family} className="mb-2 last:mb-0">
                  <div className="text-[10px] uppercase tracking-wide text-gray-400 mb-1">{group.label}</div>
                  <div className="flex flex-wrap gap-1">
                    {group.options.map((opt) => {
                      const selected = opt.value === base;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          title={opt.label}
                          onClick={() => selectBase(opt.value)}
                          className={`w-6 h-6 rounded border ${
                            selected ? "ring-2 ring-red-500 ring-offset-1 border-gray-400" : "border-gray-200 hover:border-gray-400"
                          } ${opt.value === "white" ? "shadow-inner" : ""}`}
                          style={{ backgroundColor: opt.hex }}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}

              {allowOpacity && (
                <div className="mt-2 pt-2 border-t border-gray-100">
                  <div className="text-[10px] uppercase tracking-wide text-gray-400 mb-1">Opacity</div>
                  <div className="flex flex-wrap gap-1">
                    {OPACITY_CHOICES.map((op) => (
                      <button
                        key={op}
                        type="button"
                        onClick={() => selectOpacity(op)}
                        className={`px-2 py-1 text-xs rounded transition-colors ${
                          opacity === op ? "bg-red-600 text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                        }`}
                      >
                        {op}%
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
