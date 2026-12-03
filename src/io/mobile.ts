import { invoke } from '@tauri-apps/api/core';
import { useStore } from '../doc/store';
import { type ExportSettings, encode, extFor, prepare, saveExportSettings } from './export';
import { loadBlob } from './import';

/** Native helpers that MainActivity exposes to the page (PhotoMarkBridge.kt). */
type Bridge = {
  saveToGallery(path: string, mime: string, name: string): string;
  share(path: string, mime: string): string;
};
const bridge = () => (window as unknown as { PhotoMarkAndroid?: Bridge }).PhotoMarkAndroid;

export const isAndroid = () => !!bridge();

/** Phone layout: the Android app, or a narrow touch screen (also `?mobile` in a browser, for testing). */
export const isMobileLayout = () =>
  isAndroid() || /[?&]mobile\b/.test(location.search)
  || (matchMedia('(pointer: coarse)').matches && Math.min(innerWidth, innerHeight) < 600);

const MIME = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' } as const;

function outName(settings: ExportSettings) {
  const doc = useStore.getState().doc!;
  const d = new Date();
  const p2 = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  const base = doc.name.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40) || 'image';
  return `${base}-${stamp}.${extFor(settings.format)}`;
}

function toBase64(bytes: Uint8Array): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(new Blob([bytes as BlobPart]));
  });
}

/** Encodes the finished image and writes it to the app cache. Returns the path. */
async function writeCache(settings: ExportSettings): Promise<{ path: string; name: string; mime: string }> {
  const bytes = await encode(settings);
  const name = outName(settings);
  // Android's IPC is JSON-only, so the bytes travel as base64.
  const path = await invoke<string>('write_cache_file', { name, data: await toBase64(bytes) });
  return { path, name, mime: MIME[settings.format] };
}

/** Saves the finished image to Pictures/PhotoMark in the phone's gallery. */
export async function saveToGallery(settings: ExportSettings) {
  const s = useStore.getState();
  if (!(await prepare())) return;
  saveExportSettings(settings);
  try {
    const f = await writeCache(settings);
    const err = bridge()!.saveToGallery(f.path, f.mime, f.name);
    if (err) throw new Error(err);
    s.markSaved();
    s.showToast('Saved to Pictures/PhotoMark');
  } catch (e) {
    s.showToast(`Save failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Opens the Android share sheet with the finished image as PNG (JPEG if that is the saved format). */
export async function shareResult(settings: ExportSettings) {
  const s = useStore.getState();
  if (!(await prepare())) return;
  try {
    const f = await writeCache(settings.format === 'webp' ? { ...settings, format: 'png' } : settings);
    const err = bridge()!.share(f.path, f.mime);
    if (err) throw new Error(err);
  } catch (e) {
    s.showToast(`Share failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Picks an image with the system picker, or takes a photo when `camera` is set. */
export function pickImage(camera = false) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  if (camera) input.setAttribute('capture', 'environment');
  input.onchange = () => {
    const f = input.files?.[0];
    if (f) loadBlob(f, f.name.replace(/\.[^.]+$/, '') || 'Photo', null);
  };
  input.click();
}

