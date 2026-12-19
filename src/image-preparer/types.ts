import type { EditorTransform } from "./image-processing/editor-transform";
import type { EraserShape } from "./image-processing/editor-mask";
import type { DrawObject } from "./image-processing/draw-objects";
import type { PreviewQualityLevel } from "./image-processing/preview-quality";

export type ImagePreparationMode = "bw" | "color";
export type OutputBackgroundMode = "transparent" | "color";
export type EditorTool =
  | "move"
  | "wand"
  | "draw"
  | "eraser"
  | "rotation"
  | "scale";

/** Drawing sub-tool — selected when the top-level Draw tool is active. */
export type DrawTool = "brush" | "line" | "rectangle" | "ellipse";

export type SidebarTab = "remove" | "edit" | "export";

export type ResolutionPreset = {
  id: string;
  name: string;
  width: number;
  height: number;
  builtIn: boolean;
};

/**
 * Immutable pixel buffers.
 *
 * Every edit produces new arrays instead of mutating in place, so a history
 * entry can hold a plain reference: unchanged buffers cost nothing and a
 * restored snapshot can never share mutable memory with the live editor.
 */
export type Pixels = {
  rgba: Uint8ClampedArray;
  alpha: Uint8ClampedArray;
  selection: Uint8Array;
  /**
   * Whether `selection` holds anything.
   *
   * Cached because the preview would otherwise scan every pixel on every frame
   * just to decide it has no overlay to draw.
   */
  selectionActive: boolean;
  width: number;
  height: number;
};

/**
 * The complete undoable editor state.
 *
 * Controls and pixels live in the same object, which is why Undo/Redo can never
 * show one value while the canvas renders another.
 */
export type EditorState = {
  pixels: Pixels;
  transform: EditorTransform;
  background: string;
  tolerance: number;
  feather: number;
  wandTolerance: number;
  brushSize: number;
  brushHardness: number;
  eraserSize: number;
  eraserShape: EraserShape;
  strokeWidth: number;
  drawColor: string;
  /** Editable Line/Ellipse objects — see draw-objects.ts. Brush/Rectangle strokes
   *  are still flattened directly into `pixels`, so they are not stored here. */
  drawObjects: DrawObject[];
  imageMode: ImagePreparationMode;
  quality: PreviewQualityLevel;
  outputBackgroundMode: OutputBackgroundMode;
  outputBackgroundColor: string;
  /** Current output resolution for the entire editor. */
  activeResolutionId: string;
  outputWidth: number;
  outputHeight: number;
};
