/**
 * Environment detection and cross-platform HTTP plumbing.
 *
 * The app runs as a plain static site in a browser (development / static host)
 * and inside a Tauri WebView on Windows. Networking, file saving and settings
 * storage each pick the Tauri native path when available and fall back to
 * browser behaviour otherwise.
 */

export function isTauri(): boolean {
  return typeof window !== "undefined" && (
    "__TAURI_INTERNALS__" in window || "isTauri" in window
  );
}

/** True when running inside a Tauri WebView window. */
export function inTauri(): boolean {
  return isTauri();
}

const tauriFetch = (url: string, init?: RequestInit) =>
  import("@tauri-apps/plugin-http").then((m) => m.fetch(url, init));

/**
 * Perform an HTTP request without browser CORS restrictions.
 *
 * In the Tauri desktop app this routes through the `http` plugin's native
 * client. In a plain browser it falls back to `window.fetch`, which is subject
 * to the usual CORS policy — acceptable for local development, while the
 * packaged desktop app is the production target.
 */
export async function httpFetch(url: string, init?: RequestInit): Promise<Response> {
  if (isTauri()) {
    return tauriFetch(url, init);
  }
  return fetch(url, init);
}
