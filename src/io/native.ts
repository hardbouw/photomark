import { invoke } from '@tauri-apps/api/core';

export const isTauri = () => '__TAURI_INTERNALS__' in window;

/** Reads an image from the system clipboard via Rust. Returns null if there is none. */
export async function nativeReadClipboardImage(): Promise<ImageData | null> {
  if (!isTauri()) return null;
  try {
    const buf = await invoke<ArrayBuffer>('clipboard_read_image');
    const view = new DataView(buf);
    const w = view.getUint32(0, true);
    const h = view.getUint32(4, true);
    if (!w || !h) return null;
    const rgba = new Uint8ClampedArray(buf, 8, w * h * 4);
    return new ImageData(new Uint8ClampedArray(rgba), w, h);
  } catch {
    return null;
  }
}

export async function nativeWriteClipboardPng(png: Uint8Array): Promise<void> {
  await invoke('clipboard_write_png', png);
}

export async function nativeEncodeWebp(png: Uint8Array): Promise<Uint8Array> {
  const buf = await invoke<ArrayBuffer>('encode_webp', png);
  return new Uint8Array(buf);
}
