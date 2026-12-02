import Konva from 'konva';
import { save } from '@tauri-apps/plugin-dialog';
import { writeFile } from '@tauri-apps/plugin-fs';
import { outputSize } from '../doc/model';
import { useStore } from '../doc/store';
import { refs } from '../canvas/geometry';
import { type EffectKind, effectCanvas } from '../canvas/effects';
import { isTauri, nativeEncodeWebp, nativeWriteClipboardPng } from './native';

export type Format = 'png' | 'jpeg' | 'webp';
export type ExportSettings = { format: Format; quality: number };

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
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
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
async function prepare(): Promise<boolean> {
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement) {
    active.blur();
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
export async function renderOutput(opaque = false): Promise<HTMLCanvasElement> {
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

    clone.find('.screen-only').forEach((n) => n.destroy());
    clone.find('.base-image').forEach((n) => (n as Konva.Image).image(doc.original));
    clone.find('.region-img').forEach((n) => {
      const img = n as Konva.Image;
      const c = img.getAttr('docCrop') as { x: number; y: number; width: number; height: number };
      const strength = img.getAttr('docStrength') as number;
      img.image(effectCanvas(doc.original, c.x, c.y, c.width, c.height, img.getAttr('regionType') as EffectKind, strength));
    });

    const rendered = layer.toCanvas({ x: 0, y: 0, width: w, height: h, pixelRatio: 1 });
    let out: HTMLCanvasElement = rendered;
    if (opaque) {
      out = document.createElement('canvas');
      out.width = w;
      out.height = h;
      const ctx = out.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(rendered, 0, 0);
    }
    const r = s.transforms.resize;
    if (r && (r.w !== w || r.h !== h)) out = resample(out, r.w, r.h);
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
  const canvas = await renderOutput(settings.format === 'jpeg');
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

function defaultFileName(format: Format) {
  const doc = useStore.getState().doc!;
  const base = doc.path ? `${doc.name}-edited` : doc.name;
  return `${base}.${extFor(format)}`;
}

function defaultDir() {
  const p = useStore.getState().doc?.path;
  return p ? p.replace(/[\\/][^\\/]*$/, '') : null;
}

async function writeTo(path: string, settings: ExportSettings) {
  const s = useStore.getState();
  try {
    const bytes = await encode(settings);
    await writeFile(path, bytes);
    s.markSaved(path);
    s.showToast(`Saved ${path.split('/').pop()}`);
  } catch (e) {
    s.showToast(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Shows the save dialog, then writes. Format follows the chosen extension. */
export async function exportWithDialog(settings: ExportSettings) {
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
  const fmt = formatFromPath(path) ?? settings.format;
  const finalPath = formatFromPath(path) ? path : `${path}.${extFor(fmt)}`;
  await writeTo(finalPath, { ...settings, format: fmt });
}

/** ⌘S: write again to the last saved file, or ask where. */
export async function quickSave() {
  const s = useStore.getState();
  if (!s.doc) return;
  if (s.savePath && isTauri()) {
    if (!(await prepare())) return;
    const fmt = formatFromPath(s.savePath) ?? 'png';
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
