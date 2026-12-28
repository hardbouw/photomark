import { textSession } from '../canvas/textSession';
import Konva from 'konva';
import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import { outputSize } from '../doc/model';
import { useStore } from '../doc/store';
import { refs } from '../canvas/geometry';
import { prepareForOutput } from '../canvas/pixels';
import { isTauri, nativeEncodeWebp, nativeWriteClipboardPng } from './native';
import { isAndroid, saveToGallery } from './mobile';

export type Format = 'png' | 'jpeg' | 'webp';
/** `scale` (0–1, export only, not remembered) shrinks the output, e.g. 0.5 for half size. */
export type ExportSettings = { format: Format; quality: number; scale?: number };

const SETTINGS_KEY = 'photomark.export.v1';
const MAX_CANVAS_AREA = 268_435_456; // WebKit (macOS) canvas area limit

export function loadExportSettings(): ExportSettings {
  try {
    return { format: 'png', quality: 90, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') };
  } catch {
    return { format: 'png', quality: 90 };
  }
}
export function saveExportSettings(s: ExportSettings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ format: s.format, quality: s.quality }));
}

export const extFor = (f: Format) => (f === 'jpeg' ? 'jpg' : f);
export function formatFromPath(path: string): Format | null {
  const ext = path.split('.').pop()?.toLowerCase();
  if (ext === 'png') return 'png';
  if (ext === 'jpg' || ext === 'jpeg') return 'jpeg';
  if (ext === 'webp') return 'webp';
  return null;
}

/** Commits any open text edit and refuses while the crop tool is active. */
export async function prepare(): Promise<boolean> {
  if (textSession.current) {
    textSession.current.finish();
    await new Promise((r) => setTimeout(r, 0));
  }
  const s = useStore.getState();
  if (!s.doc) return false;
  if (s.cropDraft) {
    s.showToast('Finish cropping first: Enter applies, Esc cancels.');
    return false;
  }
  return true;
}

/**
 * Renders the final image at full resolution from the ORIGINAL bitmap, never the preview.
 * Blur/pixelate regions are re-filtered from original pixels and baked into the output.
 */
export async function renderOutput(opaque = false, scale = 1): Promise<HTMLCanvasElement> {
  const s = useStore.getState();
  const doc = s.doc!;
  const content = refs.content;
  if (!content) throw new Error('Canvas is not ready');
  await document.fonts.ready;

  const { w, h } = outputSize(doc, s.transforms);
  if (w * h > MAX_CANVAS_AREA) throw new Error(`The image is too large to export (${w}×${h}).`);

  const savedRatio = Konva.pixelRatio;
  Konva.pixelRatio = 1;
  const container = document.createElement('div');
  const stage = new Konva.Stage({ container, width: w, height: h });
  try {
    const layer = new Konva.Layer({ listening: false });
    stage.add(layer);
    const clone = content.clone() as Konva.Group;
    layer.add(clone);

    prepareForOutput(clone, doc);

    const rendered = layer.toCanvas({ x: 0, y: 0, width: w, height: h, pixelRatio: 1 });
    let out: HTMLCanvasElement = rendered;
    // A matte (Image ▸ Transparency ▸ output background) fills transparent areas; JPEG needs one anyway.
    const matte = s.matte ?? (opaque ? '#ffffff' : null);
    if (matte) {
      out = document.createElement('canvas');
      out.width = w;
      out.height = h;
      const ctx = out.getContext('2d')!;
      ctx.fillStyle = matte;
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(rendered, 0, 0);
    }
    const r = s.transforms.resize ?? { w, h };
    const tw = Math.max(1, Math.round(r.w * Math.min(1, scale))), th = Math.max(1, Math.round(r.h * Math.min(1, scale)));
    if (tw !== w || th !== h) out = resample(out, tw, th);
    return out;
  } finally {
    stage.destroy();
    Konva.pixelRatio = savedRatio;
  }
}

/** High-quality resize; large reductions are done in halving steps to avoid aliasing. */
function resample(src: HTMLCanvasElement, tw: number, th: number): HTMLCanvasElement {
  let cur: HTMLCanvasElement = src;
  let cw = src.width, ch = src.height;
  while (cw / 2 >= tw && ch / 2 >= th) {
    cw = Math.round(cw / 2);
    ch = Math.round(ch / 2);
    cur = drawScaled(cur, cw, ch);
  }
  return drawScaled(cur, tw, th);
}

function drawScaled(src: HTMLCanvasElement, w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return c;
}

function toBlob(c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Encoding failed'))), type, quality));
}

export async function encode(settings: ExportSettings): Promise<Uint8Array> {
  const canvas = await renderOutput(settings.format === 'jpeg', settings.scale ?? 1);
  const q = settings.quality / 100;
  if (settings.format === 'webp') {
    const b = await toBlob(canvas, 'image/webp', q);
    if (b.type === 'image/webp') return new Uint8Array(await b.arrayBuffer());
    // WKWebView cannot encode WebP: encode PNG, convert to lossless WebP in Rust.
    const png = new Uint8Array(await (await toBlob(canvas, 'image/png')).arrayBuffer());
    if (!isTauri()) throw new Error('WebP export is not supported here.');
    return nativeEncodeWebp(png);
  }
  const blob = await toBlob(canvas, settings.format === 'jpeg' ? 'image/jpeg' : 'image/png', q);
  return new Uint8Array(await blob.arrayBuffer());
}

const fileBase = (path: string) => path.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');

function defaultFileName(format: Format) {
  const { doc, projectPath } = useStore.getState();
  const base = projectPath ? fileBase(projectPath) : doc!.path ? `${doc!.name}-edited` : doc!.name;
  return `${base}.${extFor(format)}`;
}

function defaultDir() {
  const s = useStore.getState();
  const p = s.projectPath ?? s.doc?.path;
  return p ? p.replace(/[\\/][^\\/]*$/, '') : null;
}

async function writeTo(path: string, settings: ExportSettings) {
  const s = useStore.getState();
  try {
    const bytes = await encode(settings);
    await writeFile(path, bytes);
    s.markSaved(path);
    s.showToast(path.startsWith('content://') ? 'Saved' : `Saved ${path.split('/').pop()}`);
  } catch (e) {
    s.showToast(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Shows the save dialog, then writes. Format follows the chosen extension. */
export async function exportWithDialog(settings: ExportSettings) {
  if (isAndroid()) return saveToGallery(settings);
  if (!(await prepare())) return;
  saveExportSettings(settings);
  const name = defaultFileName(settings.format);
  if (!isTauri()) {
    const bytes = await encode(settings);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes as BlobPart]));
    a.download = name;
    a.click();
    useStore.getState().markSaved();
    return;
  }
  const dir = defaultDir();
  const path = await save({
    defaultPath: dir ? `${dir}/${name}` : name,
    filters: [
      { name: 'PNG', extensions: ['png'] },
      { name: 'JPEG', extensions: ['jpg', 'jpeg'] },
      { name: 'WebP', extensions: ['webp'] },
    ],
  });
  if (!path) return;
  // Android returns a content:// URI: the format is whatever was chosen, and the URI must not be altered.
  const isUri = path.startsWith('content://');
  const fmt = (!isUri && formatFromPath(path)) || settings.format;
  const finalPath = isUri || formatFromPath(path) ? path : `${path}.${extFor(fmt)}`;
  await writeTo(finalPath, { ...settings, format: fmt });
}

/** ⌘S on a picture that is not a project: write again to the last exported file, or ask where. */
export async function quickSave() {
  const s = useStore.getState();
  if (!s.doc) return;
  if (isAndroid()) return saveToGallery(loadExportSettings());
  if (s.savePath && isTauri()) {
    if (!(await prepare())) return;
    const fmt = formatFromPath(s.savePath) ?? loadExportSettings().format;
    await writeTo(s.savePath, { ...loadExportSettings(), format: fmt });
  } else {
    s.setDialog('export');
  }
}

/** ⇧⌘C: copies the full-resolution result as PNG. */
export async function copyResult() {
  if (!(await prepare())) return;
  const s = useStore.getState();
  try {
    const canvas = await renderOutput();
    const blob = await toBlob(canvas, 'image/png');
    if (isTauri()) {
      await nativeWriteClipboardPng(new Uint8Array(await blob.arrayBuffer()));
    } else {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    }
    s.markSaved();
    s.showToast('Copied to clipboard');
  } catch (e) {
    s.showToast(`Copy failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
