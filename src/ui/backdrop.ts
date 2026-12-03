import type React from 'react';

let pressedBackdrop = false;

/**
 * Closes a modal on a full click on its backdrop: pressed and released there. On touch screens the
 * tap that opened the modal is followed by an emulated mousedown that would otherwise close it.
 */
export function backdropProps(close: () => void) {
  return {
    onMouseDown: (e: React.MouseEvent) => {
      pressedBackdrop = e.target === e.currentTarget;
    },
    onClick: (e: React.MouseEvent) => {
      if (pressedBackdrop && e.target === e.currentTarget) close();
      pressedBackdrop = false;
    },
  };
}
