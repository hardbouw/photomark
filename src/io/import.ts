import exifr from 'exifr';
import { open, ask } from '@tauri-apps/plugin-dialog';
import { readFile } from '@tauri-apps/plugin-fs';
import type { Doc } from '../doc/model';
import { useStore } from '../doc/store';
import { isTauri, nativeReadClipboardImage } from './native';
import { pasteIntoImage } from '../canvas/pixels';
import { PROJECT_EXT, isProjectFile, loadProjectPath, openProject } from './project';

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'heic', 'heif', 'gif', 'bmp', 'tif', 'tiff'];
const PREVIEW_MAX = 2560;

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', heic: 'image/heic',
  heif: 'image/heif', gif: 'image/gif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
};

function pad(n: number) {
  return String(n).padStart(2, '0');
}

export function pastedName() {
  const d = new Date();
  return `pasted-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** Decodes via an <img> element (handles HEIC/TIFF in WKWebView, applies EXIF orientation). */
async function decodeWithImg(blob: Blob): Promise<ImageBitmap> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return await createImageBitmap(img);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function decodeBlob(blob: Blob): Promise<ImageBitmap> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    bmp = await decodeWithImg(blob);
  }
  // Safety net: if the decoder ignored a rotating EXIF orientation (5–8), apply it ourselves.
  try {
    const exif = await exifr.parse(blob, ['Orientation', 'ExifImageWidth', 'ExifImageHeight']);
    const o: number | undefined = typeof exif?.Orientation === 'number' ? exif.Orientation : undefined;
    const rw: number | undefined = exif?.ExifImageWidth;
    const rh: number | undefined = exif?.ExifImageHeight;
    if (o && o >= 5 && rw && rh && rw !== rh && bmp.width === rw && bmp.height === rh) {
      bmp = await applyOrientation(bmp, o);
    }
  } catch {
    /* no EXIF */
  }
  return bmp;
}

async function applyOrientation(bmp: ImageBitmap, o: number): Promise<ImageBitmap> {
  const { width: w, height: h } = bmp;
  const swap = o >= 5;
  const c = new OffscreenCanvas(swap ? h : w, swap ? w : h);
  const ctx = c.getContext('2d')!;
  switch (o) {
    case 2: ctx.transform(-1, 0, 0, 1, w, 0); break;
    case 3: ctx.transform(-1, 0, 0, -1, w, h); break;
    case 4: ctx.transform(1, 0, 0, -1, 0, h); break;
    case 5: ctx.transform(0, 1, 1, 0, 0, 0); break;
    case 6: ctx.transform(0, 1, -1, 0, h, 0); break;
    case 7: ctx.transform(0, -1, -1, 0, h, w); break;
    case 8: ctx.transform(0, -1, 1, 0, 0, w); break;
  }
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return c.transferToImageBitmap();
}

export async function makeDoc(original: ImageBitmap, name: string, path: string | null, source: Blob | null): Promise<Doc> {
  const w = original.width, h = original.height;
  const longest = Math.max(w, h);
  let preview = original;
  let previewScale = 1;
  if (longest > PREVIEW_MAX) {
    previewScale = PREVIEW_MAX / longest;
    preview = await createImageBitmap(original, {
      resizeWidth: Math.round(w * previewScale),
      resizeHeight: Math.round(h * previewScale),
      resizeQuality: 'high',
    });
  }
  return {
    original, preview, previewScale, naturalWidth: w, naturalHeight: h,
    unit: Math.max(1, longest / 1600), name, path, source,
  };
}

/** Asks before throwing away the current image. Returns true to proceed. */
export async function confirmReplace(): Promise<boolean> {
  const s = useStore.getState();
  if (!s.doc) return true;
  const msg = s.dirty
    ? 'Replace the current image? Your unsaved changes will be lost.'
    : 'Replace the current image?';
  if (isTauri()) return ask(msg, { title: 'PhotoMark', kind: 'warning', okLabel: 'Replace', cancelLabel: 'Cancel' });
  return window.confirm(msg);
}

export async function loadBlob(blob: Blob, name: string, path: string | null, skipConfirm = false) {
  if (!skipConfirm && !(await confirmReplace())) return;
  try {
    const bmp = await decodeBlob(blob);
    useStore.getState().setDoc(await makeDoc(bmp, name, path, blob));
  } catch (e) {
    useStore.getState().showToast(`Could not open the image: ${String(e)}`);
  }
}

export function baseName(path: string) {
  const file = path.split(/[\\/]/).pop() ?? 'image';
  return file.replace(/\.[^.]+$/, '');
}

/** A file dropped on or picked in a browser. */
export async function loadFile(f: File) {
  if (!isProjectFile(f.name)) return loadBlob(f, baseName(f.name), null);
  if (await confirmReplace()) await openProject(new Uint8Array(await f.arrayBuffer()), f.name, null);
}

export async function loadPath(path: string, skipConfirm = false) {
  if (isProjectFile(path)) return loadProjectPath(path);
  // Android's picker returns content:// URIs, which carry no extension; the decoder sniffs the bytes.
  const isUri = path.startsWith('content://');
  const ext = isUri ? '' : path.split('.').pop()?.toLowerCase() ?? '';
  if (!isUri && !IMAGE_EXTENSIONS.includes(ext)) {
    useStore.getState().showToast('That file is not a supported image or PhotoMark project.');
    return;
  }
  if (!skipConfirm && !(await confirmReplace())) return;
  try {
    const bytes = await readFile(path);
    await loadBlob(new Blob([bytes], { type: MIME[ext] ?? '' }), isUri ? 'Image' : baseName(path), path, true);
  } catch (e) {
    useStore.getState().showToast(`Could not read the file: ${String(e)}`);
  }
}

export async function openDialog() {
  if (!isTauri()) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = `image/*,.${PROJECT_EXT}`;
    input.onchange = () => {
      const f = input.files?.[0];
      if (f) loadFile(f);
    };
    input.click();
    return;
  }
  const path = await open({
    multiple: false,
    directory: false,
    filters: [{ name: 'Images and PhotoMark projects', extensions: [...IMAGE_EXTENSIONS, PROJECT_EXT] }],
  });
  if (typeof path === 'string') await loadPath(path);
}

/**
 * DOM paste event (⌘V). With an image open, the clipboard image is pasted into it as a floating
 * selection (like Paint); otherwise it opens as a new image. Returns true if an image was found.
 */
export async function handlePasteEvent(e: ClipboardEvent): Promise<boolean> {
  const items = Array.from(e.clipboardData?.items ?? []);
  const imageItem = items.find((i) => i.kind === 'file' && i.type.startsWith('image/'));
  const file = imageItem?.getAsFile() ?? null;
  if (useStore.getState().doc) {
    e.preventDefault();
    await pasteIntoImage(file);
    return true;
  }
  if (file) {
    e.preventDefault();
    await loadBlob(file, pastedName(), null);
    return true;
  }
  // Some apps put the image on the pasteboard in a form WebKit does not expose; ask Rust.
  const hasText = items.some((i) => i.kind === 'string');
  if (!hasText) return pasteFromClipboard();
  return false;
}

/** Reads the clipboard through the native plugin (toolbar Paste button, menu). */
export async function pasteFromClipboard(): Promise<boolean> {
  const data = await nativeReadClipboardImage();
  if (!data) {
    useStore.getState().showToast('There is no image on the clipboard.');
    return false;
  }
  if (!(await confirmReplace())) return true;
  const c = new OffscreenCanvas(data.width, data.height);
  c.getContext('2d')!.putImageData(data, 0, 0);
  const bmp = c.transferToImageBitmap();
  useStore.getState().setDoc(await makeDoc(bmp, pastedName(), null, null));
  return true;
}
