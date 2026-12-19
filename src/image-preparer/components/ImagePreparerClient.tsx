// image-preparer-visible-workspace-v2
// image-preparer-signal-red-layout-v1
// image-preparer-color-mode-v1
// image-preparer-rotation-controls-v1
// image-preparer-integrated-editor-v1
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenter,
  BrainCircuit,
  Brush,
  ClipboardPaste,
  Copy,
  Download,
  Eraser,
  FlipHorizontal,
  FlipVertical,
  ImagePlus,
  Keyboard,
  Loader2,
  Move,
  Redo2,
  RotateCcw,
  RotateCw,
  Scaling,
  Settings2,
  Trash2,
  Undo2,
  WandSparkles,
} from "lucide-react";
import TailwindColorPicker from "./TailwindColorPicker";
import KeyboardShortcutsModal, {
  type ShortcutListing,
} from "./KeyboardShortcutsModal";
import SettingsDialog from "./SettingsDialog";
import PixelRuler from "./PixelRuler";
import { ConfirmDialog } from "./ConfirmDialog";
import { tokenToHex } from "../utils/tailwind-colors";
import { formatBytes } from "../utils/format";
import { inTauri } from "../utils/environment";
import {
  clampGuide,
  cssToOutput,
  nextGuidePosition,
  outputToCss,
} from "../utils/ruler";
import {
  createDrawObject,
  drawObjectBounds,
  hitTestDrawObjects,
  moveDrawObject,
  paintDrawObjects,
  type DrawObject,
} from "../image-processing/draw-objects";
import {
  buildBackgroundMask,
  decontaminateBackgroundSpill,
  findForegroundBounds,
  hexToRgb,
  MAX_FEATHER_RADIUS,
} from "../image-processing/background-mask";
import {
  combineSelection,
  deleteSelection,
  eraseShape,
  floodSelect,
  interpolatePoints,
  type CanvasOrientation,
  type EraserShape,
  type Point,
} from "../image-processing/editor-mask";
import {
  resolveExportRenderScale,
  type PreviewQualityLevel,
} from "../image-processing/preview-quality";
import {
  canvasPointToSource,
  clampScale,
  computeCenterTransform,
  computeFitTransform,
  createDefaultTransform,
  normalizeRotation,
  MAX_SCALE,
  MIN_SCALE,
  type EditorTransform,
  type ForegroundBounds,
} from "../image-processing/editor-transform";
import { enhanceBlackAndWhite } from "../image-processing/bw-conversion";
import { loadImageFile } from "../image-processing/image-loader";
import { compressTransparentPng } from "../export/compress-image";
import {
  composeOutputCanvas,
  canvasToRgba,
} from "../export/render-output";
import { safeFilename, exportFileName } from "../export/filename";
import {
  BUILT_IN_PRESETS,
  CUSTOM_ID,
  DEFAULT_RESOLUTION_ID,
  findPresetOrDefault,
  defaultResolution,
  validatedCustomDimensions,
  type ResolutionPreset,
} from "../export/resolution-presets";
import { analyzeBackgroundWithAi } from "../integrations/ai-assist";
import { loadSettings, DEFAULT_MOUSE_WHEEL_ZOOM_STEP } from "../settings/settings";
import type {
  DrawTool,
  EditorState,
  EditorTool,
  ImagePreparationMode,
  OutputBackgroundMode,
  Pixels,
  SidebarTab,
} from "../types";

const MAX_HISTORY = 24;
/** 30% larger than the previous 660 px width, restored after the canvas rendered too small. */
const CANVAS_DISPLAY_MAX_WIDTH = 858;
/** Edge feather is a radius in source pixels, so its useful range is small. */
const MAX_FEATHER = MAX_FEATHER_RADIUS;
const COMMIT_COALESCE_MS = 700;
/** How close (in on-screen CSS pixels) a click must land to a Line/Ellipse to select it. */
const HIT_TEST_CSS_PX = 8;

type AiStatus = { enabled: boolean; provider?: string; model?: string };

type Guideline = {
  id: string;
  orientation: "vertical" | "horizontal";
  /** Position in output-pixel coordinates (0..outputWidth / 0..outputHeight). */
  position: number;
};

type GuideDrag = {
  pointerId: number;
  /** True when dragging a guide from a ruler; false when moving an existing one. */
  creating: boolean;
  orientation: "vertical" | "horizontal";
  /** Id of an existing guide being moved, if any. */
  guideId?: string;
};

const SIDEBAR_TABS: readonly { id: SidebarTab; label: string }[] = [
  { id: "remove", label: "Remove" },
  { id: "edit", label: "Transform & Edit" },
  { id: "export", label: "Quality & Export" },
];

const DRAW_SUB_TOOLS: readonly { id: DrawTool; label: string }[] = [
  { id: "brush", label: "Brush" },
  { id: "line", label: "Line" },
  { id: "rectangle", label: "Rect" },
  { id: "ellipse", label: "Ellipse" },
];

const INITIAL_RESOLUTION = defaultResolution();

const CONTROL_DEFAULTS = {
  background: "#ffffff",
  tolerance: 28,
  feather: 2,
  wandTolerance: 28,
  brushSize: 12,
  brushHardness: 0.8,
  eraserSize: 40,
  eraserShape: "circle" as EraserShape,
  strokeWidth: 6,
  drawColor: "#111827",
  drawObjects: [] as DrawObject[],
  imageMode: "bw" as ImagePreparationMode,
  quality: 5 as PreviewQualityLevel,
  outputBackgroundMode: "transparent" as OutputBackgroundMode,
  outputBackgroundColor: "#ffffff",
  activeResolutionId: INITIAL_RESOLUTION.id,
  outputWidth: INITIAL_RESOLUTION.width,
  outputHeight: INITIAL_RESOLUTION.height,
};

function createDefaultState(pixels: Pixels, outW: number, outH: number, resolutionId: string): EditorState {
  return {
    ...CONTROL_DEFAULTS,
    pixels,
    transform: createDefaultTransform(outW, outH),
    outputWidth: outW,
    outputHeight: outH,
    activeResolutionId: resolutionId,
  };
}

function safeFilenameFor(name: string): string {
  return safeFilename(name);
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function applyImageTransform(
  ctx: CanvasRenderingContext2D,
  transform: EditorTransform,
): void {
  ctx.translate(transform.x, transform.y);
  ctx.rotate((transform.rotation * Math.PI) / 180);
  ctx.scale(
    transform.scale * (transform.flipHorizontal ? -1 : 1),
    transform.scale * (transform.flipVertical ? -1 : 1),
  );
}

/**
 * How the source bitmap currently sits relative to the canvas, for tools
 * (the Eraser) whose footprint must stay level with the canvas rather than
 * rotate/flip along with the image. See `eraseShape`.
 */
function canvasOrientationOf(transform: EditorTransform): CanvasOrientation {
  return {
    rotation: transform.rotation,
    flipHorizontal: transform.flipHorizontal,
    flipVertical: transform.flipVertical,
  };
}

export default function ImagePreparerClient() {
  const previewRef = useRef<HTMLCanvasElement>(null);
  const canvasFrameRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<File | null>(null);
  const originalRef = useRef<{
    rgba: Uint8ClampedArray;
    width: number;
    height: number;
    background: string;
    imageMode: ImagePreparationMode;
  } | null>(null);

  const [state, setState] = useState<EditorState | null>(null);
  const stateRef = useRef<EditorState | null>(null);
  const historyRef = useRef<EditorState[]>([]);
  const futureRef = useRef<EditorState[]>([]);
  const lastCommitRef = useRef<{ key: string; at: number }>({ key: "", at: 0 });

  const workingRef = useRef<{
    pixels: Pixels;
    imageMode: ImagePreparationMode;
    background: string;
    canvas: HTMLCanvasElement;
  } | null>(null);

  const strokeRef = useRef<{
    pointerId: number;
    kind: "drag" | "erase" | "shape" | "move-object";
    pixels: Pixels | null;
    points: Point[];
    last: Point | null;
    origin: { startX: number; startY: number; x: number; y: number } | null;
    /** Set only for kind "move-object": the object being repositioned. */
    object: { id: string; original: DrawObject; start: Point; live: DrawObject } | null;
  } | null>(null);

  const [tool, setTool] = useState<EditorTool>("scale");
  const toolRef = useRef<EditorTool>("scale");
  const [drawTool, setDrawTool] = useState<DrawTool>("brush");
  const drawToolRef = useRef<DrawTool>("brush");

  // Selected editable Line/Ellipse draw object. Ephemeral UI state — selecting
  // an object is not itself an undoable edit, only add/move/delete are.
  const [selectedDrawObjectId, setSelectedDrawObjectId] = useState<string | null>(null);
  // Selected guideline, for the visible delete control. Same ephemeral treatment.
  const [selectedGuideId, setSelectedGuideId] = useState<string | null>(null);

  // Temporary Shift key state: while held, Move behaviour is active regardless
  // of the selected tool. Never pushed into the tool state or undo history.
  const [shiftHeld, setShiftHeld] = useState(false);
  const shiftHeldRef = useRef(false);

  const [guides, setGuides] = useState<Guideline[]>([]);
  const [guidePreview, setGuidePreview] = useState<Guideline | null>(null);
  const guideDragRef = useRef<GuideDrag | null>(null);
  const [frameWidth, setFrameWidth] = useState(0);

  // Shift + mouse wheel zoom step, in percent of image scale per notch.
  const [zoomStep, setZoomStep] = useState(DEFAULT_MOUSE_WHEEL_ZOOM_STEP);
  const zoomStepRef = useRef(DEFAULT_MOUSE_WHEEL_ZOOM_STEP);
  const [activeTab, setActiveTab] = useState<SidebarTab>("remove");
  const [filename, setFilename] = useState("image-600x450");
  const [sourceSize, setSourceSize] = useState({ width: 0, height: 0 });
  const [originalBytes, setOriginalBytes] = useState(0);
  const [exportBytes, setExportBytes] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("Upload a PNG, JPEG, or WebP image.");
  const [aiStatus, setAiStatus] = useState<AiStatus>({ enabled: false });
  const [dropActive, setDropActive] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<
    { kind: "open"; file: File } | { kind: "clear" } | null
  >(null);
  const [pointerPreview, setPointerPreview] = useState<{
    x: number;
    y: number;
    size: number;
  } | null>(null);

  // Resolution state (driven by the Quality & Export selector; also kept in
  // the editor state for undo-ability so changing resolution is one undo step).
  const [customResolutions, setCustomResolutions] = useState<ResolutionPreset[]>([]);
  // Custom resolution dims when CUSTOM_ID is selected.
  const [customWidth, setCustomWidth] = useState("600");
  const [customHeight, setCustomHeight] = useState("450");

  const [tick, setTick] = useState(0);

  const redraw = useCallback(() => setTick((value) => value + 1), []);

  const applyState = useCallback((next: EditorState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const commit = useCallback(
    (
      updater: (current: EditorState) => EditorState,
      options?: { coalesceKey?: string },
    ) => {
      const current = stateRef.current;
      if (!current) return;
      const next = updater(current);
      if (next === current) return;
      const key = options?.coalesceKey ?? "";
      const now = Date.now();
      const coalesce =
        key.length > 0 &&
        lastCommitRef.current.key === key &&
        now - lastCommitRef.current.at < COMMIT_COALESCE_MS;
      if (!coalesce) {
        historyRef.current.push(current);
        if (historyRef.current.length > MAX_HISTORY) historyRef.current.shift();
      }
      lastCommitRef.current = { key, at: now };
      futureRef.current = [];
      applyState(next);
    },
    [applyState],
  );

  const undo = useCallback(() => {
    const current = stateRef.current;
    const snapshot = historyRef.current.pop();
    if (!current || !snapshot) {
      setMessage("Nothing to undo.");
      return;
    }
    futureRef.current.push(current);
    lastCommitRef.current = { key: "", at: 0 };
    applyState(snapshot);
    setMessage("Undo applied.");
  }, [applyState]);

  const redo = useCallback(() => {
    const current = stateRef.current;
    const snapshot = futureRef.current.pop();
    if (!current || !snapshot) {
      setMessage("Nothing to redo.");
      return;
    }
    historyRef.current.push(current);
    lastCommitRef.current = { key: "", at: 0 };
    applyState(snapshot);
    setMessage("Redo applied.");
  }, [applyState]);

  // ---------------------------------------------------------------- rendering

  const getWorkingCanvas = useCallback(
    (
      pixels: Pixels,
      imageMode: ImagePreparationMode,
      background: string,
    ): HTMLCanvasElement | null => {
      const cached = workingRef.current;
      if (
        cached &&
        cached.pixels === pixels &&
        cached.imageMode === imageMode &&
        cached.background === background
      ) {
        return cached.canvas;
      }

      const result = new ImageData(
        new Uint8ClampedArray(pixels.rgba),
        pixels.width,
        pixels.height,
      );
      for (let index = 0; index < pixels.alpha.length; index += 1) {
        result.data[index * 4 + 3] = Math.min(
          result.data[index * 4 + 3] ?? 255,
          pixels.alpha[index] ?? 255,
        );
      }
      decontaminateBackgroundSpill(result.data, hexToRgb(background));
      if (imageMode === "bw") enhanceBlackAndWhite(result.data);

      const canvas = document.createElement("canvas");
      canvas.width = pixels.width;
      canvas.height = pixels.height;
      canvas.getContext("2d")?.putImageData(result, 0, 0);
      workingRef.current = { pixels, imageMode, background, canvas };
      return canvas;
    },
    [],
  );

  const paintPendingShape = useCallback(
    (ctx: CanvasRenderingContext2D, current: EditorState, points: Point[], subTool: DrawTool) => {
      if (points.length === 0) return;
      ctx.save();
      ctx.strokeStyle = current.drawColor;
      ctx.fillStyle = current.drawColor;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.lineWidth = Math.max(1, subTool === "brush" ? current.brushSize : current.strokeWidth);
      ctx.beginPath();

      const first = points[0]!;
      const last = points[points.length - 1]!;

      if (subTool === "brush") {
        ctx.moveTo(first.x, first.y);
        for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
        if (points.length === 1) ctx.lineTo(first.x + 0.01, first.y + 0.01);
      } else if (subTool === "line") {
        ctx.moveTo(first.x, first.y);
        ctx.lineTo(last.x, last.y);
      } else if (subTool === "rectangle") {
        ctx.rect(first.x, first.y, last.x - first.x, last.y - first.y);
      } else if (subTool === "ellipse") {
        const centreX = (first.x + last.x) / 2;
        const centreY = (first.y + last.y) / 2;
        ctx.ellipse(
          centreX,
          centreY,
          Math.abs(last.x - first.x) / 2,
          Math.abs(last.y - first.y) / 2,
          0,
          0,
          Math.PI * 2,
        );
      }

      ctx.stroke();
      ctx.restore();
    },
    [],
  );

  const drawPreview = useCallback(() => {
    const canvas = previewRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const current = stateRef.current;
    if (!current) return;
    const outW = current.outputWidth;
    const outH = current.outputHeight;

    const backingScale = canvas.width / outW || 1;
    ctx.setTransform(backingScale, 0, 0, backingScale, 0, 0);
    ctx.clearRect(0, 0, outW, outH);

    if (current.outputBackgroundMode === "color") {
      ctx.fillStyle = current.outputBackgroundColor;
      ctx.fillRect(0, 0, outW, outH);
    }

    const stroke = strokeRef.current;
    const pixels = stroke?.pixels ?? current.pixels;
    const working = getWorkingCanvas(pixels, current.imageMode, current.background);
    if (!working) return;

    ctx.save();
    applyImageTransform(ctx, current.transform);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(working, -pixels.width / 2, -pixels.height / 2);

    if (pixels.selectionActive) {
      const overlay = document.createElement("canvas");
      overlay.width = pixels.width;
      overlay.height = pixels.height;
      const overlayCtx = overlay.getContext("2d");
      if (overlayCtx) {
        const image = overlayCtx.createImageData(pixels.width, pixels.height);
        for (let index = 0; index < pixels.selection.length; index += 1) {
          if (!pixels.selection[index]) continue;
          image.data[index * 4] = 239;
          image.data[index * 4 + 1] = 68;
          image.data[index * 4 + 2] = 68;
          image.data[index * 4 + 3] = 96;
        }
        overlayCtx.putImageData(image, 0, 0);
        ctx.drawImage(overlay, -pixels.width / 2, -pixels.height / 2);
      }
    }

    ctx.translate(-pixels.width / 2, -pixels.height / 2);

    // Editable Line/Ellipse objects, live-substituting the one being dragged
    // so the move preview tracks the pointer before it's committed.
    const liveObjects =
      stroke?.kind === "move-object" && stroke.object
        ? current.drawObjects.map((object) => (object.id === stroke.object!.id ? stroke.object!.live : object))
        : current.drawObjects;
    paintDrawObjects(ctx, liveObjects);

    const selected = tool === "draw" ? liveObjects.find((object) => object.id === selectedDrawObjectId) : undefined;
    if (selected) {
      const bounds = drawObjectBounds(selected);
      const pad = Math.max(4, selected.strokeWidth);
      ctx.save();
      ctx.strokeStyle = "#0284c7";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(
        bounds.minX - pad,
        bounds.minY - pad,
        bounds.maxX - bounds.minX + pad * 2,
        bounds.maxY - bounds.minY + pad * 2,
      );
      ctx.restore();
    }

    if (stroke?.kind === "shape" && stroke.points.length > 0) {
      paintPendingShape(ctx, current, stroke.points, drawToolRef.current);
    }
    ctx.restore();
  }, [getWorkingCanvas, paintPendingShape, selectedDrawObjectId, tool]);

  useEffect(() => {
    drawPreview();
  }, [drawPreview, state, tick]);

  // Size the backing store to the real displayed size times devicePixelRatio.
  useEffect(() => {
    const canvas = previewRef.current;
    const frame = canvasFrameRef.current;
    if (!canvas || !frame) return;

    const apply = () => {
      const cur = stateRef.current;
      const ratio = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
      const cssWidth = frame.clientWidth || CANVAS_DISPLAY_MAX_WIDTH;
      const width = Math.max(1, Math.round(cssWidth * ratio));
      const outW = cur?.outputWidth ?? INITIAL_RESOLUTION.width;
      const outH = cur?.outputHeight ?? INITIAL_RESOLUTION.height;
      const height = Math.max(1, Math.round((width * outH) / outW));
      if (canvas.width === width && canvas.height === height) return;
      canvas.width = width;
      canvas.height = height;
      redraw();
    };

    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(frame);
    window.addEventListener("resize", apply);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", apply);
    };
  }, [redraw]);

  const refreshAiStatus = useCallback(() => {
    loadSettings()
      .then((settings) => {
        setAiStatus({ enabled: settings.aiEnabled, provider: settings.aiProvider, model: settings.aiModel });
        setCustomResolutions(settings.customResolutions);
        setZoomStep(settings.mouseWheelZoomStep);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    refreshAiStatus();
  }, [refreshAiStatus]);

  useEffect(() => {
    toolRef.current = tool;
  }, [tool]);

  useEffect(() => {
    drawToolRef.current = drawTool;
    if (drawTool !== "line" && drawTool !== "ellipse") setSelectedDrawObjectId(null);
  }, [drawTool]);

  useEffect(() => {
    if (tool !== "draw") setSelectedDrawObjectId(null);
  }, [tool]);

  useEffect(() => {
    shiftHeldRef.current = shiftHeld;
  }, [shiftHeld]);

  useEffect(() => {
    zoomStepRef.current = zoomStep;
  }, [zoomStep]);

  // ------------------------------------------------------------ image loading

  /**
   * Visible (non-transparent) bounds of the current image content, cached on
   * the immutable pixels object. `pixels` is replaced whenever the source or
   * mask changes, so the cache never goes stale and a plain Move never rescans
   * the bitmap.
   */
  const visibleBoundsRef = useRef<{ pixels: Pixels; bounds: ForegroundBounds } | null>(null);
  const getVisibleBounds = useCallback((source: EditorState): ForegroundBounds => {
    const cached = visibleBoundsRef.current;
    if (cached?.pixels === source.pixels) return cached.bounds;
    const bounds =
      findForegroundBounds(
        source.pixels.alpha,
        source.pixels.width,
        source.pixels.height,
      ) ?? {
        x: 0,
        y: 0,
        width: source.pixels.width,
        height: source.pixels.height,
      };
    visibleBoundsRef.current = { pixels: source.pixels, bounds };
    return bounds;
  }, []);

  const fitState = useCallback(
    (source: EditorState, mode: "width" | "height" | "both" = "both"): EditorState => {
      return {
        ...source,
        transform: computeFitTransform({
          bounds: getVisibleBounds(source),
          sourceWidth: source.pixels.width,
          sourceHeight: source.pixels.height,
          transform: source.transform,
          mode,
          outputWidth: source.outputWidth,
          outputHeight: source.outputHeight,
        }),
      };
    },
    [getVisibleBounds],
  );

  const centerState = useCallback(
    (source: EditorState): EditorState => {
      return {
        ...source,
        transform: computeCenterTransform({
          bounds: getVisibleBounds(source),
          sourceWidth: source.pixels.width,
          sourceHeight: source.pixels.height,
          transform: source.transform,
          outputWidth: source.outputWidth,
          outputHeight: source.outputHeight,
        }),
      };
    },
    [getVisibleBounds],
  );

  const centerToCanvas = useCallback(() => {
    commit((current) => centerState(current));
    setMessage("Image centred on its visible content.");
  }, [centerState, commit]);

  const fitToCanvas = useCallback(
    (mode: "width" | "height" | "both" = "both") => {
      commit((current) => fitState(current, mode));
      setMessage(`Fitted to ${mode === "both" ? "the canvas" : mode}.`);
    },
    [commit, fitState],
  );

  const loadFile = useCallback(
    async (file: File) => {
      setBusy(true);
      setMessage("Preparing image...");
      try {
        const loaded = await loadImageFile(file);
        const cur = stateRef.current;
        const outW = cur?.outputWidth ?? CONTROL_DEFAULTS.outputWidth;
        const outH = cur?.outputHeight ?? CONTROL_DEFAULTS.outputHeight;
        const resId = cur?.activeResolutionId ?? CONTROL_DEFAULTS.activeResolutionId;

        originalRef.current = {
          rgba: loaded.pixels.rgba,
          width: loaded.pixels.width,
          height: loaded.pixels.height,
          background: loaded.background,
          imageMode: loaded.imageMode,
        };
        fileRef.current = file;
        historyRef.current = [];
        futureRef.current = [];
        lastCommitRef.current = { key: "", at: 0 };
        workingRef.current = null;
        visibleBoundsRef.current = null;
        setGuides([]);
        setGuidePreview(null);
        guideDragRef.current = null;

        setSourceSize({ width: loaded.sourceWidth, height: loaded.sourceHeight });
        setOriginalBytes(file.size);
        setExportBytes(0);
        setFilename(safeFilenameFor(file.name));
        applyState(
          fitState({
            ...createDefaultState(loaded.pixels, outW, outH, resId),
            background: loaded.background,
            imageMode: loaded.imageMode,
          }),
        );
        setMessage(
          `Background detected as ${loaded.background}. ${
            loaded.imageMode === "color" ? "Colour" : "B & W"
          } mode selected automatically.`,
        );
        setActiveTab("remove");
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Failed to load image.");
      } finally {
        setBusy(false);
      }
    },
    [applyState, fitState],
  );

  const requestLoad = useCallback(
    (file: File) => {
      if (stateRef.current) {
        setPendingAction({ kind: "open", file });
        return;
      }
      void loadFile(file);
    },
    [loadFile],
  );

  const handleFiles = useCallback(
    (files: FileList | File[]) => {
      const file = Array.from(files)[0];
      if (file) requestLoad(file);
    },
    [requestLoad],
  );

  const pasteFromClipboard = useCallback(async () => {
    if (!navigator.clipboard?.read) {
      setMessage("Clipboard image access is not supported. Use Ctrl+V or upload instead.");
      return;
    }
    try {
      const clipboardItems = await navigator.clipboard.read();
      for (const item of clipboardItems) {
        const imageType = item.types.find((type) =>
          ["image/png", "image/jpeg", "image/webp"].includes(type),
        );
        if (!imageType) continue;
        const blob = await item.getType(imageType);
        const extension = imageType === "image/jpeg" ? "jpg" : imageType.split("/")[1] ?? "png";
        requestLoad(
          new File([blob], `clipboard-${Date.now()}.${extension}`, { type: imageType }),
        );
        return;
      }
      setMessage("No supported image was found on the clipboard.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not read the clipboard image.");
    }
  }, [requestLoad]);

  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const file = Array.from(event.clipboardData?.files ?? []).find((entry) =>
        entry.type.startsWith("image/"),
      );
      if (file) requestLoad(file);
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [requestLoad]);

  // -------------------------------------------------------------- mask edits

  const rebuildMask = useCallback(
    (patch: { background?: string; tolerance?: number; feather?: number }, coalesceKey: string) => {
      commit((current) => {
        const background = patch.background ?? current.background;
        const tolerance = patch.tolerance ?? current.tolerance;
        const feather = patch.feather ?? current.feather;
        const alpha = buildBackgroundMask(
          current.pixels.rgba,
          current.pixels.width,
          current.pixels.height,
          hexToRgb(background),
          tolerance,
          feather,
        );
        return {
          ...current,
          background,
          tolerance,
          feather,
          pixels: {
            ...current.pixels,
            alpha,
            selection: new Uint8Array(current.pixels.width * current.pixels.height),
            selectionActive: false,
          },
        };
      }, { coalesceKey });
    },
    [commit],
  );

  const deleteCurrentSelection = useCallback(() => {
    const current = stateRef.current;
    if (!current) return;
    if (!current.pixels.selectionActive) {
      setMessage("Nothing is selected.");
      return;
    }
    commit((value) => {
      const alpha = new Uint8ClampedArray(value.pixels.alpha);
      deleteSelection(alpha, value.pixels.selection);
      return {
        ...value,
        pixels: {
          ...value.pixels,
          alpha,
          selection: new Uint8Array(value.pixels.selection.length),
          selectionActive: false,
        },
      };
    });
    setMessage("Selected pixels were deleted to true transparency.");
  }, [commit]);

  const clearSelection = useCallback(() => {
    const current = stateRef.current;
    if (!current || !current.pixels.selectionActive) return;
    commit((value) => ({
      ...value,
      pixels: {
        ...value.pixels,
        selection: new Uint8Array(value.pixels.selection.length),
        selectionActive: false,
      },
    }));
    setMessage("Selection cleared.");
  }, [commit]);

  // --------------------------------------------------------------- draw objects

  const deleteSelectedDrawObject = useCallback(() => {
    const id = selectedDrawObjectId;
    if (!id) return;
    commit((value) => ({ ...value, drawObjects: value.drawObjects.filter((object) => object.id !== id) }));
    setSelectedDrawObjectId(null);
    setMessage("Drawing deleted.");
  }, [commit, selectedDrawObjectId]);

  // ------------------------------------------------------------------- AI ops

  const runAiAssist = useCallback(async () => {
    const file = fileRef.current;
    if (!file || !aiStatus.enabled) return;
    setBusy(true);
    setMessage("AI is analysing the background and fine edges...");
    try {
      const settings = await loadSettings();
      const suggestions = await analyzeBackgroundWithAi(file, settings);
      commit((current) => {
        const feather = Math.min(MAX_FEATHER, Math.max(0, suggestions.feather));
        const next: EditorState = {
          ...current,
          background: suggestions.background,
          tolerance: suggestions.tolerance,
          feather,
          pixels: {
            ...current.pixels,
            alpha: buildBackgroundMask(
              current.pixels.rgba,
              current.pixels.width,
              current.pixels.height,
              hexToRgb(suggestions.background),
              suggestions.tolerance,
              feather,
            ),
            selection: new Uint8Array(current.pixels.width * current.pixels.height),
            selectionActive: false,
          },
        };
        return fitState(next);
      });
      setMessage(suggestions.note || "AI settings applied.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "AI analysis failed.");
    } finally {
      setBusy(false);
    }
  }, [aiStatus.enabled, commit, fitState]);

  // ------------------------------------------------------------ pointer input

  const toCanvasPoint = useCallback(
    (canvas: HTMLCanvasElement, clientX: number, clientY: number) => {
      const current = stateRef.current;
      if (!current) return { x: 0, y: 0, rect: { left: 0, top: 0, width: 1, height: 1 } as DOMRect };
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((clientX - rect.left) / rect.width) * current.outputWidth,
        y: ((clientY - rect.top) / rect.height) * current.outputHeight,
        rect,
      };
    },
    [],
  );

  const toSourcePoint = useCallback(
    (canvas: HTMLCanvasElement, clientX: number, clientY: number, clamp = false) => {
      const current = stateRef.current;
      if (!current) return null;
      const { x, y } = toCanvasPoint(canvas, clientX, clientY);
      const point = canvasPointToSource({
        canvasX: x,
        canvasY: y,
        sourceWidth: current.pixels.width,
        sourceHeight: current.pixels.height,
        transform: current.transform,
      });
      if (point || !clamp) return point;
      // Shape tools keep tracking once the pointer leaves the image bounds.
      const radians = (-current.transform.rotation * Math.PI) / 180;
      const dx = x - current.transform.x;
      const dy = y - current.transform.y;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      return {
        x:
          ((dx * cos - dy * sin) / current.transform.scale) *
            (current.transform.flipHorizontal ? -1 : 1) +
          current.pixels.width / 2,
        y:
          ((dx * sin + dy * cos) / current.transform.scale) *
            (current.transform.flipVertical ? -1 : 1) +
          current.pixels.height / 2,
      };
    },
    [toCanvasPoint],
  );

  const rasterisePendingShape = useCallback(
    (current: EditorState, points: Point[], subTool: DrawTool): Pixels => {
      const { width, height } = current.pixels;
      const colour = document.createElement("canvas");
      colour.width = width;
      colour.height = height;
      const colourCtx = colour.getContext("2d", { willReadFrequently: true });
      const coverage = document.createElement("canvas");
      coverage.width = width;
      coverage.height = height;
      const coverageCtx = coverage.getContext("2d", { willReadFrequently: true });
      if (!colourCtx || !coverageCtx) return current.pixels;

      colourCtx.putImageData(
        new ImageData(new Uint8ClampedArray(current.pixels.rgba), width, height),
        0,
        0,
      );
      paintPendingShape(colourCtx, current, points, subTool);
      paintPendingShape(coverageCtx, current, points, subTool);

      const painted = colourCtx.getImageData(0, 0, width, height).data;
      const covered = coverageCtx.getImageData(0, 0, width, height).data;
      const alpha = new Uint8ClampedArray(current.pixels.alpha);
      for (let index = 0; index < alpha.length; index += 1) {
        const value = covered[index * 4 + 3] ?? 0;
        if (value > 0) alpha[index] = Math.max(alpha[index] ?? 0, value);
      }

      return {
        ...current.pixels,
        rgba: new Uint8ClampedArray(painted),
        alpha,
      };
    },
    [paintPendingShape],
  );

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const current = stateRef.current;
    if (!current) return;
    const canvas = event.currentTarget;
    const activeTool = shiftHeld && tool !== "move" ? "move" : tool;
    setSelectedGuideId(null);

    if (activeTool === "wand") {
      const point = toSourcePoint(canvas, event.clientX, event.clientY);
      if (!point) return;
      commit((value) => {
        const selected = floodSelect(
          value.pixels.rgba,
          value.pixels.width,
          value.pixels.height,
          Math.floor(point.x),
          Math.floor(point.y),
          value.wandTolerance,
          true,
        );
        // Plain clicks accumulate into the existing selection so multiple
        // disjoint areas can be built up one wand click at a time; Alt
        // subtracts. Use Clear Selection to start over.
        const selection = combineSelection(
          value.pixels.selection,
          selected,
          event.altKey ? "subtract" : "add",
        );
        return {
          ...value,
          pixels: {
            ...value.pixels,
            selection,
            selectionActive: selection.some((entry) => entry !== 0),
          },
        };
      });
      setMessage("Magic Wand selection updated. Click adds another area; Alt subtracts.");
      return;
    }

    if (activeTool === "eraser") {
      const point = toSourcePoint(canvas, event.clientX, event.clientY);
      if (!point) return;
      const pixels: Pixels = {
        ...current.pixels,
        alpha: new Uint8ClampedArray(current.pixels.alpha),
      };
      eraseShape(
        pixels.alpha,
        pixels.width,
        pixels.height,
        point,
        current.eraserSize / 2,
        current.brushHardness,
        current.eraserShape,
        canvasOrientationOf(current.transform),
      );
      strokeRef.current = {
        pointerId: event.pointerId,
        kind: "erase",
        pixels,
        points: [],
        last: point,
        origin: null,
        object: null,
      };
      canvas.setPointerCapture(event.pointerId);
      workingRef.current = null;
      drawPreview();
      return;
    }

    if (activeTool === "draw") {
      const point = toSourcePoint(canvas, event.clientX, event.clientY, true);
      if (!point) return;

      // Line/Ellipse are editable objects: a click on an existing one selects
      // and moves it instead of starting a new drawing.
      if (drawTool === "line" || drawTool === "ellipse") {
        const rect = event.currentTarget.getBoundingClientRect();
        const displayScale = rect.width / (current.outputWidth || 600);
        const hitTolerance = HIT_TEST_CSS_PX / Math.max(0.01, current.transform.scale * displayScale);
        const hit = hitTestDrawObjects(current.drawObjects, point, hitTolerance);
        if (hit) {
          setSelectedDrawObjectId(hit.id);
          strokeRef.current = {
            pointerId: event.pointerId,
            kind: "move-object",
            pixels: null,
            points: [],
            last: null,
            origin: null,
            object: { id: hit.id, original: hit, start: point, live: hit },
          };
          canvas.setPointerCapture(event.pointerId);
          return;
        }
        setSelectedDrawObjectId(null);
      }

      strokeRef.current = {
        pointerId: event.pointerId,
        kind: "shape",
        pixels: null,
        points: [point],
        last: point,
        origin: null,
        object: null,
      };
      canvas.setPointerCapture(event.pointerId);
      drawPreview();
      return;
    }

    const { x, y } = toCanvasPoint(canvas, event.clientX, event.clientY);
    canvas.setPointerCapture(event.pointerId);
    strokeRef.current = {
      pointerId: event.pointerId,
      kind: "drag",
      pixels: null,
      points: [],
      last: null,
      object: null,
      origin: {
        startX: x,
        startY: y,
        x: current.transform.x,
        y: current.transform.y,
      },
    };
  };

  const updatePointerPreview = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const current = stateRef.current;
    const activeTool = shiftHeld && tool !== "move" ? "move" : tool;
    const isEraser = activeTool === "eraser";
    const isDrawBrush = activeTool === "draw" && drawTool === "brush";
    if (!current || (!isEraser && !isDrawBrush)) {
      setPointerPreview(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const displayScale = rect.width / (current.outputWidth || 600);
    const sizeInSourcePixels = isEraser ? current.eraserSize : current.brushSize;
    setPointerPreview({
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      size: Math.max(4, sizeInSourcePixels * current.transform.scale * displayScale),
    });
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    updatePointerPreview(event);
    const current = stateRef.current;
    const stroke = strokeRef.current;
    if (!current || !stroke || stroke.pointerId !== event.pointerId) return;
    const canvas = event.currentTarget;

    if (stroke.kind === "erase" && stroke.pixels) {
      const point = toSourcePoint(canvas, event.clientX, event.clientY);
      if (!point) return;
      const from = stroke.last ?? point;
      const orientation = canvasOrientationOf(current.transform);
      for (const step of interpolatePoints(from, point, Math.max(1, current.eraserSize / 5))) {
        eraseShape(
          stroke.pixels.alpha,
          stroke.pixels.width,
          stroke.pixels.height,
          step,
          current.eraserSize / 2,
          current.brushHardness,
          current.eraserShape,
          orientation,
        );
      }
      stroke.last = point;
      workingRef.current = null;
      drawPreview();
      return;
    }

    if (stroke.kind === "shape") {
      const point = toSourcePoint(canvas, event.clientX, event.clientY, true);
      if (!point) return;
      if (drawTool === "brush") {
        stroke.points.push(point);
      } else {
        stroke.points = [stroke.points[0]!, point];
      }
      drawPreview();
      return;
    }

    if (stroke.kind === "move-object" && stroke.object) {
      const point = toSourcePoint(canvas, event.clientX, event.clientY, true);
      if (!point) return;
      const dx = point.x - stroke.object.start.x;
      const dy = point.y - stroke.object.start.y;
      stroke.object.live = moveDrawObject(stroke.object.original, dx, dy);
      drawPreview();
      return;
    }

    if (stroke.kind === "drag" && stroke.origin) {
      const { x, y } = toCanvasPoint(canvas, event.clientX, event.clientY);
      const origin = stroke.origin;
      applyState({
        ...current,
        transform: {
          ...current.transform,
          x: origin.x + x - origin.startX,
          y: origin.y + y - origin.startY,
        },
      });
    }
  };

  const endPointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const stroke = strokeRef.current;
    if (!stroke || stroke.pointerId !== event.pointerId) return;
    strokeRef.current = null;

    if (stroke.kind === "erase" && stroke.pixels) {
      const pixels = stroke.pixels;
      commit((value) => ({ ...value, pixels }));
      setMessage("Erased to transparency.");
      return;
    }

    if (stroke.kind === "shape" && stroke.points.length > 0) {
      const points = stroke.points;
      if (drawTool === "line" || drawTool === "ellipse") {
        const kind = drawTool;
        const first = points[0]!;
        const last = points[points.length - 1]!;
        // A click with no real drag distance doesn't create a stray zero-size object.
        if (Math.hypot(last.x - first.x, last.y - first.y) < 1) {
          setMessage("Drag to draw a shape.");
          return;
        }
        commit((value) => ({
          ...value,
          drawObjects: [...value.drawObjects, createDrawObject(kind, first, last, value.drawColor, value.strokeWidth)],
        }));
        setMessage(`${kind === "line" ? "Line" : "Ellipse"} added. Click it to select, drag to move, or use Delete.`);
        return;
      }
      commit((value) => ({ ...value, pixels: rasterisePendingShape(value, points, drawTool) }));
      setMessage("Drawing applied.");
      return;
    }

    if (stroke.kind === "move-object" && stroke.object) {
      const { id, live, original } = stroke.object;
      if (live.p1.x !== original.p1.x || live.p1.y !== original.p1.y || live.p2.x !== original.p2.x || live.p2.y !== original.p2.y) {
        commit((value) => ({
          ...value,
          drawObjects: value.drawObjects.map((object) => (object.id === id ? live : object)),
        }));
        setMessage("Drawing moved.");
      }
      return;
    }

    if (stroke.kind === "drag" && stroke.origin) {
      const current = stateRef.current;
      const origin = stroke.origin;
      if (!current) return;
      if (current.transform.x === origin.x && current.transform.y === origin.y) return;
      const moved = current.transform;
      const before: EditorState = {
        ...current,
        transform: { ...moved, x: origin.x, y: origin.y },
      };
      stateRef.current = before;
      commit((value) => ({ ...value, transform: moved }));
    }
  };
  const onCanvasKeyDown = (event: React.KeyboardEvent<HTMLCanvasElement>) => {
    const current = stateRef.current;
    const activeTool = shiftHeld && tool !== "move" ? "move" : tool;
    if (!current || activeTool === "wand" || activeTool === "eraser" || activeTool === "draw") return;
    const step = event.shiftKey ? 10 : 1;
    const delta =
      event.key === "ArrowLeft"
        ? [-step, 0]
        : event.key === "ArrowRight"
          ? [step, 0]
          : event.key === "ArrowUp"
            ? [0, -step]
            : event.key === "ArrowDown"
              ? [0, step]
              : null;
    if (!delta) return;
    event.preventDefault();
    commit(
      (value) => ({
        ...value,
        transform: {
          ...value.transform,
          x: value.transform.x + (delta[0] ?? 0),
          y: value.transform.y + (delta[1] ?? 0),
        },
      }),
      { coalesceKey: "nudge" },
    );
  };

  // ------------------------------------------------------------ guidelines

  const canvasRect = (): DOMRect | null => {
    const canvas = previewRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 ? rect : null;
  };

  const clientToOutput = (
    clientX: number,
    clientY: number,
    orientation: "vertical" | "horizontal",
  ): number => {
    const rect = canvasRect();
    const current = stateRef.current;
    if (!rect || !current) return 0;
    if (orientation === "vertical") {
      return cssToOutput(clientX - rect.left, rect.width, current.outputWidth);
    }
    return cssToOutput(clientY - rect.top, rect.height, current.outputHeight);
  };

  const beginGuideCreate = (
    event: React.PointerEvent<HTMLDivElement>,
    orientation: "vertical" | "horizontal",
  ) => {
    if (!stateRef.current || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const position = clientToOutput(event.clientX, event.clientY, orientation);
    guideDragRef.current = { pointerId: event.pointerId, creating: true, orientation };
    setGuidePreview({
      id: "",
      orientation,
      position: clampGuide(position, orientation === "vertical" ? stateRef.current.outputWidth : stateRef.current.outputHeight),
    });
  };

  const beginGuideMove = (event: React.PointerEvent<HTMLDivElement>, guide: Guideline) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelectedGuideId(guide.id);
    guideDragRef.current = { pointerId: event.pointerId, creating: false, orientation: guide.orientation, guideId: guide.id };
  };

  /** Add a guideline via a button rather than a ruler drag; see `nextGuidePosition`. */
  const addGuideline = (orientation: "vertical" | "horizontal") => {
    const current = stateRef.current;
    if (!current) return;
    const limit = orientation === "vertical" ? current.outputWidth : current.outputHeight;
    const existing = guides.filter((g) => g.orientation === orientation).map((g) => g.position);
    const position = nextGuidePosition(existing, limit);
    const id = `guide-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setGuides((prev) => [...prev, { id, orientation, position }]);
    setSelectedGuideId(id);
    setMessage(`${orientation === "vertical" ? "Vertical" : "Horizontal"} guideline added at ${Math.round(position)}px.`);
  };

  const deleteGuide = (id: string) => {
    setGuides((prev) => prev.filter((g) => g.id !== id));
    setSelectedGuideId((prev) => (prev === id ? null : prev));
    setMessage("Guideline deleted.");
  };

  const updateGuideDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = guideDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const current = stateRef.current;
    if (!current) return;
    const limit = drag.orientation === "vertical" ? current.outputWidth : current.outputHeight;
    const position = clientToOutput(event.clientX, event.clientY, drag.orientation);
    if (drag.creating) {
      setGuidePreview({ id: "", orientation: drag.orientation, position: clampGuide(position, limit) });
      return;
    }
    if (!drag.guideId) return;
    setGuides((prev) =>
      prev.map((g) => (g.id === drag.guideId ? { ...g, position: clampGuide(position, limit) } : g)),
    );
  };

  const endGuideDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = guideDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    guideDragRef.current = null;
    const current = stateRef.current;
    const rect = canvasRect();
    if (!current || !rect) {
      setGuidePreview(null);
      return;
    }
    const limit = drag.orientation === "vertical" ? current.outputWidth : current.outputHeight;
    const position = clientToOutput(event.clientX, event.clientY, drag.orientation);

    if (drag.creating) {
      setGuidePreview(null);
      // Only create when the pointer actually entered the canvas: a vertical
      // guide pulled from the top ruler needs the pointer inside the canvas
      // vertically, and a horizontal guide from the bottom ruler needs it
      // inside horizontally. Otherwise a plain click on the ruler would spawn
      // a guide.
      const insideCanvas =
        drag.orientation === "vertical"
          ? event.clientY >= rect.top && event.clientY <= rect.bottom
          : event.clientX >= rect.left && event.clientX <= rect.right;
      if (insideCanvas && position >= 0 && position <= limit) {
        const id = `guide-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        setGuides((prev) => [
          ...prev,
          { id, orientation: drag.orientation, position: clampGuide(position, limit) },
        ]);
        setSelectedGuideId(id);
      }
      return;
    }

    if (!drag.guideId) return;
    const margin = 0.5;
    if (position < -margin || position > limit + margin) {
      setGuides((prev) => prev.filter((g) => g.id !== drag.guideId));
      setSelectedGuideId((prev) => (prev === drag.guideId ? null : prev));
      return;
    }
    setGuides((prev) =>
      prev.map((g) => (g.id === drag.guideId ? { ...g, position: clampGuide(position, limit) } : g)),
    );
  };

  // Keep guides inside the current output bounds when the resolution changes.
  const outW = state?.outputWidth ?? CONTROL_DEFAULTS.outputWidth;
  const outH = state?.outputHeight ?? CONTROL_DEFAULTS.outputHeight;
  useEffect(() => {
    setGuides((prev) => {
      let changed = false;
      const next = prev.map((g) => {
        const limit = g.orientation === "vertical" ? outW : outH;
        const clamped = clampGuide(g.position, limit);
        if (clamped !== g.position) changed = true;
        return { ...g, position: clamped };
      });
      return changed ? next : prev;
    });
  }, [outW, outH]);

  // Track the canvas display width so guidelines can be placed in CSS px.
  useEffect(() => {
    const frame = canvasFrameRef.current;
    if (!frame) return;
    const update = () => setFrameWidth(frame.clientWidth || 0);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(frame);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  // ------------------------------------------------------------------- output

  const buildCompressedPng = useCallback(
    async (sizeMode?: ImagePreparationMode): Promise<Blob> => {
      const current = stateRef.current;
      if (!current) throw new Error("Upload an image first.");
      const { outputWidth: outW, outputHeight: outH } = current;
      const working = getWorkingCanvas(current.pixels, current.imageMode, current.background);
      if (!working) throw new Error("Could not prepare the working image.");
      const renderScale = resolveExportRenderScale(
        current.quality,
        current.transform.rotation,
      );
      const output = composeOutputCanvas({
        working,
        sourceWidth: current.pixels.width,
        sourceHeight: current.pixels.height,
        transform: current.transform,
        renderScale,
        outputWidth: outW,
        outputHeight: outH,
        outputBackgroundMode: current.outputBackgroundMode,
        outputBackgroundColor: current.outputBackgroundColor,
        drawObjects: current.drawObjects,
      });
      if (!output) throw new Error("Could not create output canvas.");

      const { data, width, height } = canvasToRgba(output);
      const result = compressTransparentPng(data, width, height, {
        mode: sizeMode ?? current.imageMode,
        quality: current.quality,
        outputWidth: outW,
        outputHeight: outH,
      });
      if (!result.withinLimit) {
        const limitKilobytes = Math.round(result.maxBytes / 1024);
        const actualKilobytes = Math.round(result.compressedBytes / 1024);
        throw new Error(
          `${result.mode === "color" ? "Color" : "B & W"} quality level ${result.quality} could not be compressed below ${limitKilobytes} KB (smallest was ${actualKilobytes} KB).`,
        );
      }
      return new Blob([result.buffer], { type: "image/png" });
    },
    [getWorkingCanvas],
  );

  const exportImage = useCallback(async () => {
    const current = stateRef.current;
    if (!current) return;
    setBusy(true);
    setMessage(`Rendering quality ${current.quality} PNG...`);
    try {
      const blob = await buildCompressedPng();
      setExportBytes(blob.size);
      const fileName = exportFileName(filename);
      const modeText = current.imageMode === "color" ? "Colour" : "B & W";

      if (inTauri()) {
        const { save } = await import("@tauri-apps/plugin-dialog");
        const { invoke } = await import("@tauri-apps/api/core");
        const path = await save({
          title: "Export prepared image",
          defaultPath: fileName,
          filters: [{ name: "PNG image", extensions: ["png"] }],
        });
        if (!path) {
          setMessage("Export cancelled.");
          return;
        }
        await invoke("write_file", { path, bytes: new Uint8Array(await blob.arrayBuffer()) });
        setMessage(`Exported quality ${current.quality} ${modeText} PNG (${formatBytes(blob.size)}).`);
      } else {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = fileName;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setMessage(`Exported quality ${current.quality} ${modeText} PNG (${formatBytes(blob.size)}).`);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Export failed.");
    } finally {
      setBusy(false);
    }
  }, [buildCompressedPng, filename]);

  const copyPreparedImage = useCallback(async () => {
    const current = stateRef.current;
    if (!current) return;
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
      setMessage("This browser does not allow copying images to the clipboard.");
      return;
    }
    try {
      const { outputWidth: outW, outputHeight: outH } = current;
      const working = getWorkingCanvas(current.pixels, current.imageMode, current.background);
      if (!working) throw new Error("Could not prepare the working image.");
      const output = composeOutputCanvas({
        working,
        sourceWidth: current.pixels.width,
        sourceHeight: current.pixels.height,
        transform: current.transform,
        renderScale: 1,
        outputWidth: outW,
        outputHeight: outH,
        outputBackgroundMode: current.outputBackgroundMode,
        outputBackgroundColor: current.outputBackgroundColor,
        drawObjects: current.drawObjects,
      });
      if (!output) throw new Error("Could not render the image.");
      const blob = await new Promise<Blob>((resolve, reject) => {
        output.toBlob(
          (value) => (value ? resolve(value) : reject(new Error("Copy failed."))),
          "image/png",
        );
      });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setMessage(`Prepared ${outW} x ${outH} image copied to the clipboard.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Copy failed.");
    }
  }, [getWorkingCanvas]);

  // Resolution change handler
  const changeResolution = useCallback(
    (resolutionId: string, outW?: number, outH?: number) => {
      const current = stateRef.current;
      if (!current) return;
      if (resolutionId === CUSTOM_ID) {
        const dims = validatedCustomDimensions(Number(customWidth), Number(customHeight));
        if (!dims) {
          setMessage(`Custom dimensions must be integers between 4 and 4000 px.`);
          return;
        }
        outW = dims.width;
        outH = dims.height;
      } else {
        const preset = findPresetOrDefault(resolutionId, customResolutions);
        outW = preset.width;
        outH = preset.height;
      }
      if (!outW || !outH) return;
      commit((value) => ({
        ...value,
        activeResolutionId: resolutionId,
        outputWidth: outW!,
        outputHeight: outH!,
        transform: { ...value.transform, x: outW! / 2, y: outH! / 2 },
      }));
      setExportBytes(0);
    },
    [commit, customWidth, customHeight, customResolutions],
  );

  // -------------------------------------------------------------------- reset

  const resetAll = useCallback(() => {
    const original = originalRef.current;
    if (!original) {
      setMessage("Upload an image first.");
      return;
    }
    const cur = stateRef.current;
    const outW = cur?.outputWidth ?? CONTROL_DEFAULTS.outputWidth;
    const outH = cur?.outputHeight ?? CONTROL_DEFAULTS.outputHeight;
    const resId = cur?.activeResolutionId ?? CONTROL_DEFAULTS.activeResolutionId;
    const alpha = buildBackgroundMask(
      original.rgba,
      original.width,
      original.height,
      hexToRgb(original.background),
      CONTROL_DEFAULTS.tolerance,
      CONTROL_DEFAULTS.feather,
    );
    const pixels: Pixels = {
      rgba: original.rgba,
      alpha,
      selection: new Uint8Array(original.width * original.height),
      selectionActive: false,
      width: original.width,
      height: original.height,
    };
    commit(() =>
      fitState({
        ...createDefaultState(pixels, outW, outH, resId),
        background: original.background,
        imageMode: original.imageMode,
      }),
    );
    setTool("scale");
    setExportBytes(0);
    setMessage("Every setting was reset to its default for the loaded image.");
  }, [commit, fitState]);

  const clearWorkspace = useCallback(() => {
    fileRef.current = null;
    originalRef.current = null;
    workingRef.current = null;
    visibleBoundsRef.current = null;
    strokeRef.current = null;
    guideDragRef.current = null;
    historyRef.current = [];
    futureRef.current = [];
    lastCommitRef.current = { key: "", at: 0 };
    if (fileInputRef.current) fileInputRef.current.value = "";
    stateRef.current = null;
    setState(null);
    setTool("scale");
    setActiveTab("remove");
    setFilename("image-600x450");
    setSourceSize({ width: 0, height: 0 });
    setOriginalBytes(0);
    setExportBytes(0);
    setPointerPreview(null);
    setGuides([]);
    setGuidePreview(null);
    setSelectedGuideId(null);
    setSelectedDrawObjectId(null);
    setMessage("Workspace cleared. Upload a PNG, JPEG, or WebP image.");
  }, []);

  const resetWorkspace = useCallback(() => {
    if (stateRef.current) {
      setPendingAction({ kind: "clear" });
      return;
    }
    clearWorkspace();
  }, [clearWorkspace]);

  // --------------------------------------------------------------- shortcuts

  const transformPatch = useCallback(
    (patch: Partial<EditorTransform>, coalesceKey?: string) => {
      commit(
        (current) => ({ ...current, transform: { ...current.transform, ...patch } }),
        coalesceKey ? { coalesceKey } : undefined,
      );
    },
    [commit],
  );

  const rotateBy = useCallback(
    (degrees: number) => {
      commit((current) => ({
        ...current,
        transform: {
          ...current.transform,
          rotation: normalizeRotation(current.transform.rotation + degrees),
        },
      }));
    },
    [commit],
  );

  const zoomBy = useCallback(
    (delta: number) => {
      commit(
        (current) => ({
          ...current,
          transform: {
            ...current.transform,
            scale: clampScale(current.transform.scale + delta),
          },
        }),
        { coalesceKey: "zoom" },
      );
    },
    [commit],
  );

  const shortcuts = useMemo(
    () =>
      [
        { group: "File", keys: "Ctrl / Cmd + V", label: "Paste an image from the clipboard", run: () => void pasteFromClipboard(), match: (event: KeyboardEvent) => (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "v" },
        { group: "File", keys: "Ctrl / Cmd + C", label: "Copy the prepared image", run: () => void copyPreparedImage(), match: (event: KeyboardEvent) => (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "c" },
        { group: "File", keys: "Ctrl / Cmd + S", label: "Export the PNG", run: () => void exportImage(), match: (event: KeyboardEvent) => (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" },
        { group: "History", keys: "Ctrl / Cmd + Z", label: "Undo", run: undo, match: (event: KeyboardEvent) => (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z" },
        { group: "History", keys: "Ctrl / Cmd + Shift + Z", label: "Redo", run: redo, match: (event: KeyboardEvent) => (event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "z" },
        { group: "History", keys: "Ctrl / Cmd + Y", label: "Redo", run: redo, match: (event: KeyboardEvent) => (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y" },
        {
          group: "Edit",
          keys: "Delete / Backspace",
          label: "Delete the selected drawing, guideline, or Wand selection",
          run: () => {
            if (selectedDrawObjectId) deleteSelectedDrawObject();
            else if (selectedGuideId) deleteGuide(selectedGuideId);
            else deleteCurrentSelection();
          },
          match: (event: KeyboardEvent) => !event.ctrlKey && !event.metaKey && (event.key === "Delete" || event.key === "Backspace"),
        },
        { group: "Edit", keys: "Escape", label: "Clear the current selection", run: clearSelection, match: (event: KeyboardEvent) => event.key === "Escape" },
        { group: "Tools", keys: "V", label: "Scale tool (drag to reposition, Move-Center to re-centre)", run: () => setTool("scale"), match: (event: KeyboardEvent) => !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "v" },
        { group: "Tools", keys: "W", label: "Magic Wand tool", run: () => setTool("wand"), match: (event: KeyboardEvent) => !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "w" },
        { group: "Tools", keys: "E", label: "Eraser tool", run: () => setTool("eraser"), match: (event: KeyboardEvent) => !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "e" },
        { group: "Tools", keys: "B", label: "Draw tool — brush", run: () => { setTool("draw"); setDrawTool("brush"); }, match: (event: KeyboardEvent) => !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "b" },
        { group: "Tools", keys: "L", label: "Draw tool — line", run: () => { setTool("draw"); setDrawTool("line"); }, match: (event: KeyboardEvent) => !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "l" },
        { group: "Tools", keys: "R", label: "Draw tool — rectangle", run: () => { setTool("draw"); setDrawTool("rectangle"); }, match: (event: KeyboardEvent) => !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "r" },
        { group: "Tools", keys: "O", label: "Draw tool — ellipse", run: () => { setTool("draw"); setDrawTool("ellipse"); }, match: (event: KeyboardEvent) => !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "o" },
        { group: "Transform", keys: "F", label: "Fit the image to the canvas", run: () => fitToCanvas("both"), match: (event: KeyboardEvent) => !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "f" },
        { group: "Transform", keys: "[", label: "Rotate left 90°", run: () => rotateBy(-90), match: (event: KeyboardEvent) => event.key === "[" },
        { group: "Transform", keys: "]", label: "Rotate right 90°", run: () => rotateBy(90), match: (event: KeyboardEvent) => event.key === "]" },
        { group: "Transform", keys: "H", label: "Flip horizontally", run: () => commit((current) => ({ ...current, transform: { ...current.transform, flipHorizontal: !current.transform.flipHorizontal } })), match: (event: KeyboardEvent) => !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "h" },
        { group: "Transform", keys: "J", label: "Flip vertically", run: () => commit((current) => ({ ...current, transform: { ...current.transform, flipVertical: !current.transform.flipVertical } })), match: (event: KeyboardEvent) => !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "j" },
        { group: "Transform", keys: "+ / −", label: "Zoom in / out by 10%", run: () => undefined, match: () => false },
        { group: "Transform", keys: "Arrow keys", label: "Move the image 1 px (Shift moves 10 px)", run: () => undefined, match: () => false },
        { group: "Transform", keys: "Shift + drag", label: "Temporarily move the image from any tool", run: () => undefined, match: () => false },
        { group: "Transform", keys: "Shift + mouse wheel", label: "Zoom the image in / out by the configured step", run: () => undefined, match: () => false },
        { group: "View", keys: "Add V-Guide / Add H-Guide", label: "Add a guideline at 200px, then the next free 50px step", run: () => undefined, match: () => false },
        { group: "View", keys: "Drag from a ruler", label: "Create a vertical (top) or horizontal (bottom) guideline", run: () => undefined, match: () => false },
        { group: "View", keys: "Click a guideline", label: "Select it and show its delete button", run: () => undefined, match: () => false },
        { group: "View", keys: "Drag a guide off-canvas", label: "Remove a guideline", run: () => undefined, match: () => false },
        { group: "Help", keys: "?", label: "Open this shortcut list", run: () => setShortcutsOpen(true), match: (event: KeyboardEvent) => event.key === "?" },
      ] as const,
    [
      clearSelection,
      commit,
      copyPreparedImage,
      deleteCurrentSelection,
      deleteSelectedDrawObject,
      exportImage,
      fitToCanvas,
      pasteFromClipboard,
      redo,
      rotateBy,
      selectedDrawObjectId,
      selectedGuideId,
      undo,
    ],
  );

  const shortcutListing: ShortcutListing[] = useMemo(
    () => shortcuts.map(({ keys, label, group }) => ({ keys, label, group })),
    [shortcuts],
  );

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Shift") {
        if (!event.repeat && !isTypingTarget(event.target) && !settingsOpen && !shortcutsOpen && !pendingAction) {
          setShiftHeld(true);
        }
        return;
      }
      if (isTypingTarget(event.target)) return;
      // Block browser/WebView page zoom via keyboard while keeping image zoom.
      if ((event.ctrlKey || event.metaKey) && (event.key === "+" || event.key === "=" || event.key === "-" || event.key === "_" || event.key === "0")) {
        event.preventDefault();
        if (event.key === "0") return;
        zoomBy(event.key === "+" || event.key === "=" ? 0.1 : -0.1);
        return;
      }
      if (!event.ctrlKey && !event.metaKey && (event.key === "+" || event.key === "=")) {
        event.preventDefault();
        zoomBy(0.1);
        return;
      }
      if (!event.ctrlKey && !event.metaKey && (event.key === "-" || event.key === "_")) {
        event.preventDefault();
        zoomBy(-0.1);
        return;
      }
      for (const shortcut of shortcuts) {
        if (!shortcut.match(event)) continue;
        if (shortcut.keys === "Ctrl / Cmd + V") return;
        event.preventDefault();
        shortcut.run();
        return;
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Shift") setShiftHeld(false);
    };
    const onBlur = () => {
      setShiftHeld(false);
      guideDragRef.current = null;
      setGuidePreview(null);
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        setShiftHeld(false);
        guideDragRef.current = null;
        setGuidePreview(null);
      }
    };
    window.addEventListener("keydown", handler);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("keydown", handler);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [shortcuts, zoomBy, settingsOpen, shortcutsOpen, pendingAction]);

  // Shift + mouse wheel adjusts the image scale (and nothing else). The wheel
  // listener is attached non-passively so page/WebView zoom can be cancelled.
  useEffect(() => {
    const frame = canvasFrameRef.current;
    if (!frame) return;
    let accumulated = 0;
    const onWheel = (event: WheelEvent) => {
      if (!event.shiftKey && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (!event.shiftKey || !stateRef.current) return;
      const deltaY =
        event.deltaMode === 1
          ? event.deltaY * 16
          : event.deltaMode === 2
            ? event.deltaY * frame.clientHeight
            : event.deltaY;
      accumulated += deltaY;
      const step = Math.trunc(accumulated / 100);
      if (step === 0) return;
      accumulated -= step * 100;
      zoomBy(step * (zoomStepRef.current / 100));
    };
    frame.addEventListener("wheel", onWheel, { passive: false });
    return () => frame.removeEventListener("wheel", onWheel);
  }, [zoomBy]);

  // ----------------------------------------------------------------- rendering

  const hasImage = state !== null;
  const maxExportKilobytes = (() => {
    const outW = state?.outputWidth ?? INITIAL_RESOLUTION.width;
    const outH = state?.outputHeight ?? INITIAL_RESOLUTION.height;
    const cap = state?.imageMode === "color"
      ? (500 * (outW * outH) / (600 * 450))
      : (200 * (outW * outH) / (600 * 450));
    return Math.round(cap);
  })();
  const modeLabel = state?.imageMode === "color" ? "Colour" : "B & W";
  const toolOptionsTitle =
    tool === "wand"
      ? "Wand"
      : tool === "draw"
        ? "Draw"
        : tool === "eraser"
          ? "Eraser"
          : tool === "rotation"
            ? "Rotation"
            : "Scale";
  const activeTool = shiftHeld && tool !== "move" ? "move" : tool;
  const cursorClass =
    activeTool === "move" || activeTool === "rotation" || activeTool === "scale"
      ? "cursor-move"
      : activeTool === "wand"
        ? "cursor-crosshair"
        : activeTool === "eraser" || (activeTool === "draw" && drawTool === "brush")
          ? "cursor-none"
          : "cursor-crosshair";

  const onEditorDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setDropActive(false);
    if (event.dataTransfer?.files?.length) handleFiles(event.dataTransfer.files);
  };

  // Build resolution options list for the selector.
  const resolutionOptions = useMemo(() => {
    const opts = [
      ...BUILT_IN_PRESETS.map((p) => ({ id: p.id, label: `${p.width} x ${p.height}` })),
      ...customResolutions.map((p) => ({ id: p.id, label: `${p.name} — ${p.width} x ${p.height}` })),
      { id: CUSTOM_ID, label: "\u00A0\u00A0Custom\u2026" },
    ];
    return opts;
  }, [customResolutions]);

  return (
    <div
      className="mx-auto flex w-full max-w-[1600px] flex-col gap-3 px-3 py-2 sm:px-4"
      onDragEnter={(event) => { event.preventDefault(); setDropActive(true); }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={(event) => { if (event.currentTarget === event.target) setDropActive(false); }}
      onDrop={onEditorDrop}
    >
      <header className="relative flex items-center justify-center text-center">
        <div className="flex min-w-0 items-center justify-center gap-3">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-red-50 text-red-600">
            <ImagePlus className="h-7 w-7" />
          </div>
          <div className="min-w-0">
            <h1 className="page-title text-2xl font-bold text-slate-950">
              Image Background & Resize Tool
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Remove backgrounds, refine transparency, position the item, and export an exact PNG.
            </p>
          </div>
        </div>
        <div className="absolute right-0 hidden items-center gap-2 lg:flex">
          <button type="button" onClick={() => setSettingsOpen(true)} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:border-red-300 hover:bg-red-50"><Settings2 className="h-4 w-4" /> Settings</button>
          <button type="button" onClick={resetAll} disabled={!hasImage} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:border-red-300 hover:bg-red-50 disabled:opacity-40"><RotateCcw className="h-4 w-4" /> Reset all</button>
          <button type="button" onClick={resetWorkspace} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:border-red-300 hover:bg-red-50"><Trash2 className="h-4 w-4" /> Clear</button>
        </div>
      </header>

      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_390px]">
        <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className={`mb-3 flex flex-wrap items-center gap-2 rounded-xl border-2 border-dashed p-2.5 transition ${dropActive ? "border-red-500 bg-red-50" : "border-slate-300"}`}>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg bg-red-600 px-3 py-2 text-sm font-bold text-white hover:bg-red-700">
              <ImagePlus className="h-4 w-4" /> Upload
              <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(event) => { if (event.target.files?.length) handleFiles(event.target.files); event.target.value = ""; }} />
            </label>
            <button type="button" onClick={() => void pasteFromClipboard()} disabled={busy} className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:border-red-300 hover:bg-red-50 disabled:opacity-40"><ClipboardPaste className="h-4 w-4" /> Paste</button>
            <button type="button" onClick={() => setShortcutsOpen(true)} className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:border-red-300 hover:bg-red-50"><Keyboard className="h-4 w-4" /> Keyboard Shortcuts</button>
            <span className="ml-auto text-xs text-slate-500">
              Drop or paste an image anywhere on the editor · PNG, JPEG or WebP · max 25 MB
              {sourceSize.width > 0 && ` · source ${sourceSize.width} x ${sourceSize.height} · ${formatBytes(originalBytes)}`}
            </span>
          </div>

          <div className="flex items-start justify-center gap-2">
            {/* Guideline controls — left of the canvas. */}
            <div className="mt-6 flex shrink-0 flex-col gap-1.5">
              <button type="button" disabled={!hasImage} onClick={() => addGuideline("vertical")} title="Add Vertical Guideline"
                className="flex flex-col items-center gap-0.5 rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-[10px] font-bold text-slate-700 shadow-sm hover:border-sky-400 hover:bg-sky-50 disabled:opacity-40">
                <span aria-hidden className="block h-4 w-px bg-sky-500" />
                Add V-Guide
              </button>
              <button type="button" disabled={!hasImage} onClick={() => addGuideline("horizontal")} title="Add Horizontal Guideline"
                className="flex flex-col items-center gap-0.5 rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-[10px] font-bold text-slate-700 shadow-sm hover:border-sky-400 hover:bg-sky-50 disabled:opacity-40">
                <span aria-hidden className="block h-px w-4 bg-sky-500" />
                Add H-Guide
              </button>
              {guides.length > 0 && (
                <button type="button" onClick={() => { setGuides([]); setSelectedGuideId(null); setMessage("Guidelines cleared."); }}
                  className="rounded-lg border border-slate-300 bg-white px-1.5 py-2 text-[10px] font-semibold text-slate-600 shadow-sm hover:border-red-300 hover:bg-red-50">
                  Clear guides
                </button>
              )}
            </div>

            <div className="grid min-w-0 flex-1 max-w-[858px] grid-cols-[1.5rem_1fr_1.5rem] grid-rows-[1.5rem_auto_1.5rem]">
              <div className="border-b border-r border-slate-300 bg-slate-100" />
              <PixelRuler
                variant="top"
                pixelCount={outW}
                onPointerDown={(event) => beginGuideCreate(event, "vertical")}
                onPointerMove={updateGuideDrag}
                onPointerUp={endGuideDrag}
                onPointerCancel={endGuideDrag}
              />
              <div className="border-b border-l border-slate-300 bg-slate-100" />

              <PixelRuler variant="left" pixelCount={outH} />
              <div ref={canvasFrameRef} className="relative w-full overflow-hidden border border-slate-400 bg-[linear-gradient(45deg,#d8d8d8_25%,transparent_25%),linear-gradient(-45deg,#d8d8d8_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#d8d8d8_75%),linear-gradient(-45deg,transparent_75%,#d8d8d8_75%)] bg-[length:24px_24px] bg-[position:0_0,0_12px,12px_-12px,-12px_0px]">
                <canvas ref={previewRef} tabIndex={0} aria-label="Image editing and positioning canvas" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endPointer} onPointerCancel={endPointer} onPointerLeave={() => setPointerPreview(null)} onKeyDown={onCanvasKeyDown} className={`block h-auto w-full touch-none outline-none focus:ring-2 focus:ring-red-500 ${cursorClass}`} />
                {pointerPreview && hasImage && (
                  <div aria-hidden className={`pointer-events-none absolute border-2 border-red-500 bg-red-500/10 ${tool === "eraser" && state?.eraserShape === "square" ? "" : "rounded-full"}`}
                    style={{ left: pointerPreview.x - pointerPreview.size/2, top: pointerPreview.y - pointerPreview.size/2, width: pointerPreview.size, height: pointerPreview.size }} />
                )}
                {/* Guideline overlay — editor-only, never exported. */}
                <div className="pointer-events-none absolute inset-0" aria-hidden>
                  {guides.map((guide) => {
                    const isSelected = selectedGuideId === guide.id;
                    const isDraggingThis = guideDragRef.current?.guideId === guide.id;
                    return guide.orientation === "vertical" ? (
                      <div
                        key={guide.id}
                        onPointerDown={(event) => beginGuideMove(event, guide)}
                        onPointerMove={updateGuideDrag}
                        onPointerUp={endGuideDrag}
                        onPointerCancel={endGuideDrag}
                        className="pointer-events-auto absolute top-0 bottom-0 w-2.5 cursor-ew-resize"
                        style={{ left: `${outputToCss(guide.position, outW, frameWidth || CANVAS_DISPLAY_MAX_WIDTH)}px`, transform: "translateX(-50%)" }}
                        data-guide={`vertical-${guide.id}`}
                      >
                        <div className={`absolute top-0 bottom-0 left-1/2 -translate-x-1/2 bg-sky-500/90 ${isSelected || isDraggingThis ? "w-0.5 bg-sky-600" : "w-px"}`} />
                        {isDraggingThis && (
                          <span className="pointer-events-none absolute left-1/2 top-1 -translate-x-1/2 whitespace-nowrap rounded bg-slate-900/90 px-1.5 py-0.5 text-[10px] font-bold text-white">
                            X: {Math.round(guide.position)}px
                          </span>
                        )}
                        {isSelected && !isDraggingThis && (
                          <button type="button" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); deleteGuide(guide.id); }} title="Delete guideline" aria-label="Delete vertical guideline"
                            className="pointer-events-auto absolute bottom-1 left-1/2 flex h-4 w-4 -translate-x-1/2 items-center justify-center rounded-full bg-red-600 text-[10px] font-bold leading-none text-white shadow hover:bg-red-700">
                            ×
                          </button>
                        )}
                      </div>
                    ) : (
                      <div
                        key={guide.id}
                        onPointerDown={(event) => beginGuideMove(event, guide)}
                        onPointerMove={updateGuideDrag}
                        onPointerUp={endGuideDrag}
                        onPointerCancel={endGuideDrag}
                        className="pointer-events-auto absolute left-0 right-0 h-2.5 cursor-ns-resize"
                        style={{ top: `${outputToCss(guide.position, outH, (frameWidth || CANVAS_DISPLAY_MAX_WIDTH) * (outH / outW))}px`, transform: "translateY(-50%)" }}
                        data-guide={`horizontal-${guide.id}`}
                      >
                        <div className={`absolute left-0 right-0 top-1/2 -translate-y-1/2 bg-sky-500/90 ${isSelected || isDraggingThis ? "h-0.5 bg-sky-600" : "h-px"}`} />
                        {isDraggingThis && (
                          <span className="pointer-events-none absolute left-1 top-1/2 -translate-y-1/2 whitespace-nowrap rounded bg-slate-900/90 px-1.5 py-0.5 text-[10px] font-bold text-white">
                            Y: {Math.round(guide.position)}px
                          </span>
                        )}
                        {isSelected && !isDraggingThis && (
                          <button type="button" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); deleteGuide(guide.id); }} title="Delete guideline" aria-label="Delete horizontal guideline"
                            className="pointer-events-auto absolute right-1 top-1/2 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded-full bg-red-600 text-[10px] font-bold leading-none text-white shadow hover:bg-red-700">
                            ×
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {guidePreview && (
                    guidePreview.orientation === "vertical" ? (
                      <div className="pointer-events-none absolute top-0 bottom-0 w-px bg-sky-500/90" style={{ left: `${outputToCss(guidePreview.position, outW, frameWidth || CANVAS_DISPLAY_MAX_WIDTH)}px` }}>
                        <span className="pointer-events-none absolute left-1/2 top-1 -translate-x-1/2 whitespace-nowrap rounded bg-slate-900/90 px-1.5 py-0.5 text-[10px] font-bold text-white">
                          X: {Math.round(guidePreview.position)}px
                        </span>
                      </div>
                    ) : (
                      <div className="pointer-events-none absolute left-0 right-0 h-px bg-sky-500/90" style={{ top: `${outputToCss(guidePreview.position, outH, (frameWidth || CANVAS_DISPLAY_MAX_WIDTH) * (outH / outW))}px` }}>
                        <span className="pointer-events-none absolute left-1 top-1/2 -translate-y-1/2 whitespace-nowrap rounded bg-slate-900/90 px-1.5 py-0.5 text-[10px] font-bold text-white">
                          Y: {Math.round(guidePreview.position)}px
                        </span>
                      </div>
                    )
                  )}
                </div>
                <div className="absolute bottom-3 left-3 flex overflow-hidden rounded-lg border border-slate-300 bg-white/95 shadow-sm">
                  <button type="button" onClick={() => zoomBy(-0.1)} className="px-3 py-2 text-sm font-bold hover:bg-red-50" aria-label="Zoom out">−</button>
                  <span className="grid min-w-16 place-items-center border-x border-slate-300 px-2 text-xs font-bold text-slate-700">{Math.round((state?.transform.scale ?? 1) * 100)}%</span>
                  <button type="button" onClick={() => zoomBy(0.1)} className="px-3 py-2 text-sm font-bold hover:bg-red-50" aria-label="Zoom in">+</button>
                </div>
              </div>
              <PixelRuler variant="right" pixelCount={outH} />

              <div className="border-r border-t border-slate-300 bg-slate-100" />
              <PixelRuler
                variant="bottom"
                pixelCount={outW}
                onPointerDown={(event) => beginGuideCreate(event, "horizontal")}
                onPointerMove={updateGuideDrag}
                onPointerUp={endGuideDrag}
                onPointerCancel={endGuideDrag}
              />
              <div className="border-l border-t border-slate-300 bg-slate-100" />
            </div>
            {/* B&W / Color mode switch */}
            <div className="flex w-24 shrink-0 flex-col gap-2">
              <button type="button" disabled={!hasImage} onClick={() => { commit((current) => (current.imageMode === "bw" ? current : { ...current, imageMode: "bw" })); setExportBytes(0); }} className={`flex h-14 w-full items-center justify-center rounded-lg border px-2 text-sm font-bold shadow-sm disabled:opacity-40 ${state?.imageMode === "bw" ? "border-red-600 bg-red-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-red-50"}`}>B & W</button>
              <button type="button" disabled={!hasImage} onClick={() => { commit((current) => (current.imageMode === "color" ? current : { ...current, imageMode: "color" })); setExportBytes(0); }} className={`flex h-14 w-full items-center justify-center rounded-lg border px-2 text-sm font-bold shadow-sm disabled:opacity-40 ${state?.imageMode === "color" ? "border-red-600 bg-red-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-red-50"}`}>Colour</button>
            </div>
          </div>
          <div className="mt-3 flex flex-col gap-2 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
            <span>
              {tool === "rotation" || tool === "scale" ? "Drag to move the image · arrow keys move 1 px · Shift moves 10 px"
                : tool === "wand" ? "Click adds an area to the selection · Alt subtracts"
                : tool === "eraser" ? "Drag to erase directly to transparency"
                : drawTool === "line" || drawTool === "ellipse" ? "Drag to draw · click a shape to select and move it"
                : "Drag on the image to draw"}
            </span>
            <span aria-live="polite" className="font-medium text-slate-700">{message}</span>
          </div>
        </section>

        <aside className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm xl:sticky xl:top-3">
          <div className="grid grid-cols-3 border-b border-slate-200 bg-slate-50">
            {SIDEBAR_TABS.map((tab) => (
              <button key={tab.id} type="button" aria-pressed={activeTab === tab.id} onClick={() => setActiveTab(tab.id)}
                className={`border-b-2 px-2 py-2.5 text-xs font-bold transition ${activeTab === tab.id ? "border-red-600 bg-white text-red-700" : "border-transparent text-slate-600 hover:bg-white hover:text-slate-950"}`}>
                {tab.label}
              </button>
            ))}
          </div>

          <div className="min-h-[430px] space-y-4 p-4">
            {activeTab === "remove" && (
              <>
                <div>
                  <h2 className="font-semibold text-slate-950">Background removal</h2>
                  <p className="mt-1 text-xs text-slate-500">Automatic mask controls.</p>
                </div>
                <TailwindColorPicker label={`Remove source colour (${state?.background ?? CONTROL_DEFAULTS.background})`} value={state?.background ?? CONTROL_DEFAULTS.background} onChange={(token) => rebuildMask({ background: tokenToHex(token) }, "mask-background")} disabled={!hasImage} />
                <label className="block text-sm font-medium text-slate-700">
                  Tolerance <span className="float-right font-mono text-xs">{state?.tolerance ?? CONTROL_DEFAULTS.tolerance}</span>
                  <input type="range" min="1" max="160" disabled={!hasImage} value={state?.tolerance ?? CONTROL_DEFAULTS.tolerance} onChange={(event) => rebuildMask({ tolerance: Number(event.target.value) }, "mask-tolerance")} className="mt-1 w-full accent-red-600" />
                </label>
                <label className="block text-sm font-medium text-slate-700">
                  Edge feather <span className="float-right font-mono text-xs">{state?.feather ?? CONTROL_DEFAULTS.feather}px</span>
                  <input type="range" min="0" max={MAX_FEATHER} disabled={!hasImage} value={state?.feather ?? CONTROL_DEFAULTS.feather} onChange={(event) => rebuildMask({ feather: Number(event.target.value) }, "mask-feather")} className="mt-1 w-full accent-red-600" />
                </label>
                <button type="button" onClick={() => void runAiAssist()} disabled={!hasImage || !aiStatus.enabled || busy} className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:border-red-300 hover:bg-red-50 disabled:opacity-40"><BrainCircuit className="h-4 w-4" /> Improve mask settings with AI</button>
                <p className="text-xs text-slate-500">{aiStatus.enabled ? `Mask assistant: ${aiStatus.provider} / ${aiStatus.model}` : "Mask assistant is disabled. Configure it in Settings (optional, online)."}</p>
              </>
            )}

            {activeTab === "edit" && (
              <>
                <div>
                  <h2 className="font-semibold text-slate-950">Transform and edit</h2>
                  <p className="mt-1 text-xs text-slate-500">Position, rotate, and edit the working image.</p>
                </div>

                {/* Tool buttons */}
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ["wand", WandSparkles, "Wand"],
                      ["draw", Brush, "Draw"],
                      ["eraser", Eraser, "Eraser"],
                      ["rotation", RotateCw, "Rotation"],
                      ["scale", Scaling, "Scale"],
                    ] as const
                  ).map(([id, Icon, label]) => (
                    <button key={id} type="button" onClick={() => setTool(id)}
                      className={`flex flex-col items-center gap-1 rounded-lg border px-1 py-2 text-[11px] font-bold ${tool === id ? "border-red-600 bg-red-600 text-white" : "border-slate-300 text-slate-700 hover:bg-red-50"}`}>
                      <Icon className="h-4 w-4" /> {label}
                    </button>
                  ))}
                </div>

                {/* Shared tool options panel */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">{toolOptionsTitle}</p>

                  {tool === "wand" && (
                    <div className="space-y-3">
                      <label className="block text-sm font-medium text-slate-700">
                        Magic Wand tolerance <span className="float-right font-mono text-xs">{state?.wandTolerance ?? CONTROL_DEFAULTS.wandTolerance}</span>
                        <input type="range" min="1" max="160" disabled={!hasImage} value={state?.wandTolerance ?? CONTROL_DEFAULTS.wandTolerance} onChange={(event) => commit((current) => ({ ...current, wandTolerance: Number(event.target.value) }), { coalesceKey: "wand" })} className="mt-1 w-full accent-red-600" />
                      </label>
                      <p className="text-xs text-slate-500">Click adds another area to the selection. Alt subtracts.</p>
                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" onClick={clearSelection} disabled={!hasImage || !state?.pixels.selectionActive} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-red-50 disabled:opacity-40">Clear selection</button>
                        <button type="button" onClick={deleteCurrentSelection} disabled={!hasImage || !state?.pixels.selectionActive} className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-red-50 disabled:opacity-40"><Trash2 className="h-4 w-4" /> Delete</button>
                      </div>
                    </div>
                  )}

                  {tool === "draw" && (
                    <div>
                      <div className="mb-2 grid grid-cols-4 gap-2">
                        {DRAW_SUB_TOOLS.map((sub) => (
                          <button key={sub.id} type="button" disabled={!hasImage} onClick={() => setDrawTool(sub.id)}
                            className={`flex flex-col items-center gap-1 rounded-lg border px-1 py-2 text-[11px] font-bold ${drawTool === sub.id ? "border-red-600 bg-red-600 text-white" : "border-slate-300 text-slate-700 hover:bg-red-50"}`}>
                            {sub.label}
                          </button>
                        ))}
                      </div>
                      <TailwindColorPicker label={`Draw colour (${state?.drawColor ?? CONTROL_DEFAULTS.drawColor})`} value={state?.drawColor ?? CONTROL_DEFAULTS.drawColor} onChange={(token) => commit((current) => ({ ...current, drawColor: tokenToHex(token) }))} disabled={!hasImage} />
                      <label className="mt-2 block text-sm font-medium text-slate-700">
                        Brush size <span className="float-right font-mono text-xs">{state?.brushSize ?? CONTROL_DEFAULTS.brushSize}px</span>
                        <input type="range" min="1" max="120" disabled={!hasImage} value={state?.brushSize ?? CONTROL_DEFAULTS.brushSize} onChange={(event) => commit((current) => ({ ...current, brushSize: Number(event.target.value) }), { coalesceKey: "brush-size" })} className="mt-1 w-full accent-red-600" />
                      </label>
                      <div className="mt-2 flex items-end gap-2">
                        <label className="block flex-1 text-sm font-medium text-slate-700">
                          Line / ellipse size <span className="float-right font-mono text-xs">{state?.strokeWidth ?? CONTROL_DEFAULTS.strokeWidth}px</span>
                          <input type="range" min="1" max="80" disabled={!hasImage} value={state?.strokeWidth ?? CONTROL_DEFAULTS.strokeWidth} onChange={(event) => commit((current) => ({ ...current, strokeWidth: Number(event.target.value) }), { coalesceKey: "stroke-width" })} className="mt-1 w-full accent-red-600" />
                        </label>
                        <button type="button" onClick={deleteSelectedDrawObject} disabled={!selectedDrawObjectId} title="Delete the selected line or ellipse" className="flex shrink-0 items-center justify-center gap-1 rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-semibold hover:bg-red-50 disabled:opacity-40"><Trash2 className="h-4 w-4" /> Delete</button>
                      </div>
                      {(drawTool === "line" || drawTool === "ellipse") && (
                        <p className="mt-2 text-xs text-slate-500">Drag to draw. Click an existing line or ellipse to select it, then drag to move or press Delete.</p>
                      )}
                    </div>
                  )}

                  {tool === "eraser" && (
                    <div>
                      <label className="block text-sm font-medium text-slate-700">
                        Eraser size <span className="float-right font-mono text-xs">{state?.eraserSize ?? CONTROL_DEFAULTS.eraserSize}px</span>
                        <input type="range" min="4" max="200" disabled={!hasImage} value={state?.eraserSize ?? CONTROL_DEFAULTS.eraserSize} onChange={(event) => commit((current) => ({ ...current, eraserSize: Number(event.target.value) }), { coalesceKey: "eraser-size" })} className="mt-1 w-full accent-red-600" />
                      </label>
                      <label className="mt-2 block text-sm font-medium text-slate-700">
                        Eraser hardness <span className="float-right font-mono text-xs">{Math.round((state?.brushHardness ?? CONTROL_DEFAULTS.brushHardness) * 100)}%</span>
                        <input type="range" min="0" max="1" step="0.05" disabled={!hasImage} value={state?.brushHardness ?? CONTROL_DEFAULTS.brushHardness} onChange={(event) => commit((current) => ({ ...current, brushHardness: Number(event.target.value) }), { coalesceKey: "eraser-hardness" })} className="mt-1 w-full accent-red-600" />
                      </label>
                      <div className="mt-2 grid grid-cols-2 overflow-hidden rounded-lg border border-slate-300">
                        {(["circle", "square"] as const).map((shape) => (
                          <button key={shape} type="button" disabled={!hasImage} onClick={() => commit((current) => (current.eraserShape === shape ? current : { ...current, eraserShape: shape }))}
                            className={`px-3 py-2 text-xs font-bold capitalize disabled:opacity-40 ${(state?.eraserShape ?? CONTROL_DEFAULTS.eraserShape) === shape ? "bg-red-600 text-white" : "bg-white text-slate-700 hover:bg-red-50"} ${shape === "square" ? "border-l border-slate-300" : ""}`}>
                            {shape}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {tool === "rotation" && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-4 gap-2">
                        <button type="button" onClick={() => rotateBy(-90)} disabled={!hasImage} title="Rotate left 90°" className="flex flex-col items-center gap-1 rounded-lg border border-slate-300 px-1 py-2 text-[11px] font-semibold hover:bg-red-50 disabled:opacity-40"><RotateCcw className="h-4 w-4" /> Rotate L</button>
                        <button type="button" onClick={() => rotateBy(90)} disabled={!hasImage} title="Rotate right 90°" className="flex flex-col items-center gap-1 rounded-lg border border-slate-300 px-1 py-2 text-[11px] font-semibold hover:bg-red-50 disabled:opacity-40"><RotateCw className="h-4 w-4" /> Rotate R</button>
                        <button type="button" onClick={() => commit((current) => ({ ...current, transform: { ...current.transform, flipHorizontal: !current.transform.flipHorizontal } }))} disabled={!hasImage} title="Flip horizontally"
                          className={`flex flex-col items-center gap-1 rounded-lg border px-1 py-2 text-[11px] font-semibold disabled:opacity-40 ${state?.transform.flipHorizontal ? "border-red-600 bg-red-600 text-white" : "border-slate-300 hover:bg-red-50"}`}>
                          <FlipHorizontal className="h-4 w-4" /> Flip H
                        </button>
                        <button type="button" onClick={() => commit((current) => ({ ...current, transform: { ...current.transform, flipVertical: !current.transform.flipVertical } }))} disabled={!hasImage} title="Flip vertically"
                          className={`flex flex-col items-center gap-1 rounded-lg border px-1 py-2 text-[11px] font-semibold disabled:opacity-40 ${state?.transform.flipVertical ? "border-red-600 bg-red-600 text-white" : "border-slate-300 hover:bg-red-50"}`}>
                          <FlipVertical className="h-4 w-4" /> Flip V
                        </button>
                      </div>
                      <label className="block text-sm font-medium text-slate-700">
                        <span className="flex items-center justify-between">
                          <span>Free rotation <span className="font-mono text-xs">{state?.transform.rotation ?? 0}°</span></span>
                          <button type="button" disabled={!hasImage} title="Reset rotation and flips" onClick={() => transformPatch({ rotation: 0, flipHorizontal: false, flipVertical: false })} className="flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold hover:bg-red-50 disabled:opacity-40"><RotateCcw className="h-3.5 w-3.5" /> Reset</button>
                        </span>
                        <input type="range" min="-180" max="180" step="1" disabled={!hasImage} value={state?.transform.rotation ?? 0} onChange={(event) => transformPatch({ rotation: Number(event.target.value) }, "rotation")} className="mt-1 w-full accent-red-600" />
                      </label>
                    </div>
                  )}

                  {tool === "scale" && (
                    <div className="space-y-3">
                      <label className="block text-sm font-medium text-slate-700">
                        Scale <span className="float-right font-mono text-xs">{Math.round((state?.transform.scale ?? 1) * 100)}%</span>
                        <input type="range" min={MIN_SCALE} max={MAX_SCALE} step="0.01" disabled={!hasImage} value={state?.transform.scale ?? 1} onChange={(event) => transformPatch({ scale: clampScale(Number(event.target.value)) }, "scale")} className="mt-1 w-full accent-red-600" />
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        <button type="button" disabled={!hasImage} onClick={() => fitToCanvas("width")} className="flex items-center justify-center gap-1 rounded-lg border border-slate-300 px-2 py-2 text-xs font-semibold hover:bg-red-50 disabled:opacity-40"><AlignCenter className="h-4 w-4" /> Fit width</button>
                        <button type="button" disabled={!hasImage} onClick={() => fitToCanvas("height")} className="flex items-center justify-center gap-1 rounded-lg border border-slate-300 px-2 py-2 text-xs font-semibold hover:bg-red-50 disabled:opacity-40"><AlignCenter className="h-4 w-4" /> Fit height</button>
                        <button type="button" disabled={!hasImage} onClick={centerToCanvas} title="Drag anywhere on the canvas to reposition, or click to re-centre" className="flex items-center justify-center gap-1 rounded-lg border border-slate-300 px-2 py-2 text-xs font-semibold hover:bg-red-50 disabled:opacity-40"><Move className="h-4 w-4" /> Move-Center</button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Reset All / Undo / Redo */}
                <div className="grid grid-cols-3 gap-2">
                  <button type="button" onClick={resetAll} disabled={!hasImage} className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-red-50 disabled:opacity-40"><RotateCcw className="h-4 w-4" /> Reset All</button>
                  <button type="button" onClick={undo} className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-red-50"><Undo2 className="h-4 w-4" /> Undo</button>
                  <button type="button" onClick={redo} className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-red-50"><Redo2 className="h-4 w-4" /> Redo</button>
                </div>
              </>
            )}

            {activeTab === "export" && (
              <>
                <div>
                  <h2 className="font-semibold text-slate-950">Quality and export</h2>
                  <p className="mt-1 text-xs text-slate-500">Configure quality, resolution and export the final image.</p>
                </div>

                {/* Quality level */}
                <div>
                  <div className="mb-2 flex items-center justify-between text-sm font-semibold text-slate-800"><span>Quality level</span><span>{state?.quality ?? CONTROL_DEFAULTS.quality} / 5</span></div>
                  <div className="grid grid-cols-5 gap-1">
                    {([1, 2, 3, 4, 5] as const).map((level) => (
                      <button key={level} type="button" disabled={!hasImage} onClick={() => { commit((current) => (current.quality === level ? current : { ...current, quality: level })); setExportBytes(0); setMessage(`Export quality set to ${level}.`); }}
                        className={`rounded-lg border px-2 py-2.5 text-sm font-bold disabled:opacity-40 ${state?.quality === level ? "border-red-600 bg-red-600 text-white" : "border-slate-300 text-slate-700 hover:bg-red-50"}`}>{level}</button>
                    ))}
                  </div>
                </div>

                {/* Output background */}
                <div>
                  <span className="text-sm font-medium text-slate-700">Output background</span>
                  <div className="mt-1 grid grid-cols-2 overflow-hidden rounded-lg border border-slate-300">
                    <button type="button" disabled={!hasImage} onClick={() => commit((current) => (current.outputBackgroundMode === "transparent" ? current : { ...current, outputBackgroundMode: "transparent" }))}
                      className={`px-3 py-2 text-xs font-bold disabled:opacity-40 ${state?.outputBackgroundMode === "transparent" ? "bg-red-600 text-white" : "bg-white text-slate-700 hover:bg-slate-50"}`}>Transparent</button>
                    <button type="button" disabled={!hasImage} onClick={() => commit((current) => (current.outputBackgroundMode === "color" ? current : { ...current, outputBackgroundMode: "color" }))}
                      className={`border-l border-slate-300 px-3 py-2 text-xs font-bold disabled:opacity-40 ${state?.outputBackgroundMode === "color" ? "bg-red-600 text-white" : "bg-white text-slate-700 hover:bg-slate-50"}`}>Colour</button>
                  </div>
                  {state?.outputBackgroundMode === "color" && (
                    <TailwindColorPicker label={`Output background colour (${state.outputBackgroundColor})`} value={state.outputBackgroundColor} onChange={(token) => commit((current) => ({ ...current, outputBackgroundColor: tokenToHex(token) }))} className="mt-2" />
                  )}
                </div>

                <hr className="border-slate-200" />

                {/* Resolution selector */}
                <div>
                  <span className="text-sm font-medium text-slate-700">Resolution</span>
                  <select disabled={!hasImage} value={state?.activeResolutionId ?? DEFAULT_RESOLUTION_ID} onChange={(event) => changeResolution(event.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                    {resolutionOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>{opt.label}</option>
                    ))}
                  </select>
                  {state?.activeResolutionId === CUSTOM_ID && (
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <label className="block text-xs font-medium text-slate-600">
                        Width
                        <input type="number" min={4} max={4000} step={1} value={customWidth} onChange={(event) => { setCustomWidth(event.target.value); setExportBytes(0); }}
                          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                      </label>
                      <label className="block text-xs font-medium text-slate-600">
                        Height
                        <input type="number" min={4} max={4000} step={1} value={customHeight} onChange={(event) => { setCustomHeight(event.target.value); setExportBytes(0); }}
                          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                      </label>
                    </div>
                  )}
                  {state?.activeResolutionId === CUSTOM_ID && (
                    <button type="button" disabled={!hasImage} onClick={() => changeResolution(CUSTOM_ID)}
                      className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-red-50 disabled:opacity-40">
                      Apply custom dimensions
                    </button>
                  )}
                </div>

                <hr className="border-slate-200" />

                {/* Export filename */}
                <label className="block text-sm font-medium text-slate-700">
                  Export filename
                  <input value={filename} onChange={(event) => setFilename(event.target.value.replace(/\.png$/i, ""))} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-100" />
                </label>

                <hr className="border-slate-200" />

                {/* Info panel + Export */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                  <div className="flex justify-between gap-3"><span>Mode</span><span>{modeLabel}</span></div>
                  <div className="mt-1.5 flex justify-between gap-3"><span>Quality</span><span>{state?.quality ?? CONTROL_DEFAULTS.quality} / 5</span></div>
                  <div className="mt-1.5 flex justify-between gap-3"><span>Last export</span><span>{formatBytes(exportBytes)}</span></div>
                  <div className="mt-1.5 flex justify-between gap-3"><span>Maximum</span><span>{maxExportKilobytes} KB</span></div>
                  <div className="mt-1.5 flex justify-between gap-3 font-semibold text-slate-900"><span>Output</span><span>{state?.outputWidth ?? 600} x {state?.outputHeight ?? 450} PNG</span></div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => void copyPreparedImage()} disabled={!hasImage} className="flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-semibold hover:bg-red-50 disabled:opacity-40"><Copy className="h-4 w-4" /> Copy</button>
                  <button type="button" onClick={() => void exportImage()} disabled={!hasImage || busy} className="flex items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-40">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Export</button>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>

      <KeyboardShortcutsModal open={shortcutsOpen} shortcuts={shortcutListing} onClose={() => setShortcutsOpen(false)} />
      <SettingsDialog open={settingsOpen} onClose={() => { setSettingsOpen(false); refreshAiStatus(); }} />

      <ConfirmDialog
        open={pendingAction !== null}
        title={pendingAction?.kind === "open" ? "Open another image?" : "Clear the workspace?"}
        message={pendingAction?.kind === "open" ? "Your current image and edits will be replaced by the new image." : "This removes the current image and all edits."}
        confirmLabel={pendingAction?.kind === "open" ? "Open image" : "Clear"}
        onConfirm={() => { const action = pendingAction; setPendingAction(null); if (action?.kind === "open") void loadFile(action.file); if (action?.kind === "clear") clearWorkspace(); }}
        onCancel={() => setPendingAction(null)} />
    </div>
  );
}
