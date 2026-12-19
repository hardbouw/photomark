"use client";

import { useMemo } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { pickMinorStep, pickRulerStep } from "../utils/ruler";

type RulerProps = {
  variant: "top" | "bottom" | "left" | "right";
  /** Active output width (top/bottom) or height (left/right) in pixels. */
  pixelCount: number;
  /** Fires on pointer down anywhere on the ruler (used to start a guide). */
  onPointerDown?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMove?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerUp?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerCancel?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  /** Optional right-hand side content (e.g. a clear-guides button). Top/bottom only. */
  rightSlot?: ReactNode;
};

/**
 * A lightweight pixel ruler shown on all four sides of the workspace canvas.
 *
 * It is an editor overlay only: it lives outside the exported/preview canvas
 * and is rendered in pure CSS, so it can never leak into a saved PNG. Ticks and
 * labels are positioned with percentage offsets against the active output pixel
 * count, so the ruler always represents 0..pixelCount regardless of how the
 * canvas is scaled on screen.
 */
export default function PixelRuler({
  variant,
  pixelCount,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  rightSlot,
}: RulerProps) {
  const horizontal = variant === "top" || variant === "bottom";
  const count = Math.max(1, pixelCount);
  const majorStep = pickRulerStep(count);
  const minorStep = pickMinorStep(majorStep);

  const ticks = useMemo(() => {
    const minors: number[] = [];
    const majors: number[] = [];
    for (let value = 0; value <= count; value += minorStep) {
      if (value % majorStep === 0) majors.push(value);
      else minors.push(value);
    }
    return { minors, majors };
  }, [count, majorStep, minorStep]);

  const percent = (value: number) => (value / count) * 100;

  if (horizontal) {
    return (
      <div
        data-ruler={variant}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        className={`relative h-6 w-full shrink-0 touch-none select-none overflow-hidden border-slate-300 bg-slate-100 ${
          variant === "top" ? "border-b" : "border-t"
        }`}
      >
        <div className="pointer-events-none absolute inset-0">
          {ticks.minors.map((value) => (
            <span
              key={`minor-${value}`}
              className="absolute top-0 h-1.5 w-px bg-slate-400"
              style={{ left: `${percent(value)}%` }}
            />
          ))}
          {ticks.majors.map((value) => (
            <span
              key={`major-${value}`}
              className="absolute top-0 h-3 w-px bg-slate-600"
              style={{ left: `${percent(value)}%` }}
            />
          ))}
          {ticks.majors.map((value) => (
            <span
              key={`label-${value}`}
              className="absolute top-1/2 pl-0.5 text-[10px] font-bold leading-none tracking-tight text-slate-800"
              style={{
                left: `${percent(value)}%`,
                transform:
                  value === 0
                    ? "translateY(-50%) translateX(0)"
                    : value === count
                      ? "translateY(-50%) translateX(-100%)"
                      : "translateY(-50%) translateX(-50%)",
              }}
            >
              {value}
            </span>
          ))}
        </div>
        {rightSlot && (
          <div className="absolute right-1 top-0 bottom-0 flex items-center">{rightSlot}</div>
        )}
      </div>
    );
  }

  return (
    <div
      data-ruler={variant}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      className={`relative h-full w-6 shrink-0 touch-none select-none overflow-hidden border-slate-300 bg-slate-100 ${
        variant === "left" ? "border-r" : "border-l"
      }`}
    >
      <div className="pointer-events-none absolute inset-0">
        {ticks.minors.map((value) => (
          <span
            key={`minor-${value}`}
            className={`absolute h-px w-1.5 bg-slate-400 ${variant === "left" ? "right-0" : "left-0"}`}
            style={{ top: `${percent(value)}%` }}
          />
        ))}
        {ticks.majors.map((value) => (
          <span
            key={`major-${value}`}
            className={`absolute h-px w-3 bg-slate-600 ${variant === "left" ? "right-0" : "left-0"}`}
            style={{ top: `${percent(value)}%` }}
          />
        ))}
        {ticks.majors.map((value) => (
          <span
            key={`label-${value}`}
            className={`absolute whitespace-nowrap text-[10px] font-bold leading-none tracking-tight text-slate-800 ${
              variant === "left" ? "right-3.5 origin-right" : "left-3.5 origin-left"
            }`}
            style={{
              top: `${percent(value)}%`,
              writingMode: "vertical-rl",
              transform:
                variant === "left"
                  ? value === 0
                    ? "translateY(0) rotate(180deg)"
                    : value === count
                      ? "translateY(-100%) rotate(180deg)"
                      : "translateY(-50%) rotate(180deg)"
                  : value === 0
                    ? "translateY(0)"
                    : value === count
                      ? "translateY(-100%)"
                      : "translateY(-50%)",
            }}
          >
            {value}
          </span>
        ))}
      </div>
    </div>
  );
}
