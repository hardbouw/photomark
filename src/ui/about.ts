import { invoke } from '@tauri-apps/api/core';
import { version } from '../../package.json';
import { isTauri } from '../io/native';

/**
 * The shared About page from AboutKit (public/aboutkit, copied there by `aboutkit.py sync`; don't
 * edit it here). This app's own part (changelog, licences) is about-page.json at the repo root.
 */
type AboutKitApi = {
  open(opts: {
    version: string;
    theme?: { background: string; text: string; accent: string };
    openUrl?: (url: string) => void;
    onClose?: () => void;
  }): Promise<{ close(): void }>;
};
const kit = () => (window as unknown as { AboutKit?: AboutKitApi }).AboutKit;

let loading: Promise<void> | null = null;
function loadKit(): Promise<void> {
  if (kit()) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = `${import.meta.env.BASE_URL}aboutkit/aboutkit.js`;
    s.onload = () => resolve();
    s.onerror = () => { loading = null; reject(new Error('The About page could not be loaded')); };
    document.head.appendChild(s);
  });
  return loading;
}

/** Links and mailto: open in the system browser / mail app, never inside the app's WebView. */
function openUrl(url: string) {
  if (!/^(https?:|mailto:)/i.test(url)) return;
  const android = (window as unknown as { PhotoMarkAndroid?: { openUrl?(u: string): string } }).PhotoMarkAndroid;
  if (android?.openUrl) { android.openUrl(url); return; }
  if (isTauri()) { invoke('open_url', { url }).catch((e) => console.error('open_url', e)); return; }
  window.open(url, '_blank', 'noopener');
}

let current: { close(): void } | null = null;

export const isAboutOpen = () => current !== null;

/** Closes the About page if it is open (Android Back). Returns true when it was open. */
export function closeAbout(): boolean {
  if (!current) return false;
  current.close();
  return true;
}

export async function openAbout() {
  if (current) return;
  await loadKit();
  // The app's own colours (light or dark, from App.css); the phone layout uses the panel colour.
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  const phone = !!document.querySelector('.m-app');
  current = await kit()!.open({
    version,
    theme: { background: v(phone ? '--panel' : '--bg'), text: v('--text'), accent: v('--accent') },
    openUrl,
    onClose: () => { current = null; },
  });
}
