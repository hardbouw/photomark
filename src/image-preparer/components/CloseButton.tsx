"use client";

import { forwardRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { X } from "lucide-react";

type CloseButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: ReactNode;
};

export const CloseButton = forwardRef<HTMLButtonElement, CloseButtonProps>(
  function CloseButton(
    { className = "", "aria-label": ariaLabel = "Close", icon, ...props },
    ref,
  ) {
    return (
      <button
        ref={ref}
        type="button"
        aria-label={ariaLabel}
        className={[
          "button-token-close inline-flex items-center justify-center",
          className,
        ].join(" ")}
        {...props}
      >
        {icon ?? <X className="button-token-close__icon" aria-hidden="true" />}
      </button>
    );
  },
);
