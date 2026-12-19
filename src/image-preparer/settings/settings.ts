/**
 * Local application settings for the Image Preparer.
 *
 * Only settings that genuinely belong to this application are stored:
 * AI Assist configuration (optional, online) and user-defined custom
 * resolution presets. Everything else in the editor is either runtime state
 * or derived from the loaded image, so it is intentionally not persisted.
 *
 * Storage backends:
 *  - Tauri desktop app: a settings file in the OS application config directory,
 *    read and written by native commands in `src-tauri`.
 *  - Plain browser: localStorage, so a static deployment still remembers its
 *    configuration between sessions.
 */

import type { ResolutionPreset } from "../export/resolution-presets";

export type AiProviderId = "anthropic" | "openai" | "gemini" | "openrouter";

export type AppSettings = {
  aiEnabled: boolean;
  aiProvider: AiProviderId;
  aiModel: string;
  aiApiKey: string;
  customResolutions: ResolutionPreset[];
  /** Shift + mouse wheel zoom amount per step, as a percentage of image scale. */
  mouseWheelZoomStep: number;
};

export const DEFAULT_MOUSE_WHEEL_ZOOM_STEP = 1;
export const MIN_MOUSE_WHEEL_ZOOM_STEP = 0.1;
export const MAX_MOUSE_WHEEL_ZOOM_STEP = 25;

export const AI_PROVIDER_DEFAULTS: Record<
  AiProviderId,
  { model: string; baseUrl: string }
> = {
  anthropic: {
    model: "claude-sonnet-4-6",
    baseUrl: "https://api.anthropic.com",
  },
  openai: {
    model: "gpt-4o",
    baseUrl: "https://api.openai.com/v1",
  },
  gemini: {
    model: "gemini-2.5-flash",
    baseUrl: "https://generativelanguage.googleapis.com",
  },
  openrouter: {
    model: "xiaomi/mimo-v2.5",
    baseUrl: "https://openrouter.ai/api/v1",
  },
};

export const AI_PROVIDER_LABELS: Record<AiProviderId, string> = {
  anthropic: "Anthropic (Claude)",
  openai: "OpenAI (GPT)",
  gemini: "Google Gemini",
  openrouter: "OpenRouter",
};

export const VISION_CAPABLE_PROVIDERS: ReadonlySet<AiProviderId> = new Set([
  "anthropic",
  "openai",
  "gemini",
  "openrouter",
]);

export function defaultSettings(): AppSettings {
  return {
    aiEnabled: false,
    aiProvider: "anthropic",
    aiModel: AI_PROVIDER_DEFAULTS.anthropic.model,
    aiApiKey: "",
    customResolutions: [],
    mouseWheelZoomStep: DEFAULT_MOUSE_WHEEL_ZOOM_STEP,
  };
}

export function isAiProviderId(value: string): value is AiProviderId {
  return VISION_CAPABLE_PROVIDERS.has(value as AiProviderId);
}

const BROWSER_STORAGE_KEY = "image-preparer.settings";

function sanitizeResolutionList(
  raw: unknown,
): ResolutionPreset[] {
  if (!Array.isArray(raw)) return [];
  return (raw as unknown[]).filter(
    (entry): entry is ResolutionPreset => {
      if (!entry || typeof entry !== "object") return false;
      const r = entry as Record<string, unknown>;
      return (
        typeof r.id === "string" && r.id.length > 0 &&
        typeof r.name === "string" && r.name.trim().length > 0 &&
        typeof r.width === "number" && Number.isInteger(r.width) && r.width >= 4 &&
        typeof r.height === "number" && Number.isInteger(r.height) && r.height >= 4 &&
        r.builtIn !== true
      );
    },
  );
}

function sanitizeZoomStep(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_MOUSE_WHEEL_ZOOM_STEP;
  }
  return Math.min(MAX_MOUSE_WHEEL_ZOOM_STEP, Math.max(MIN_MOUSE_WHEEL_ZOOM_STEP, value));
}

function sanitize(parsed: Partial<AppSettings> | null | undefined): AppSettings {
  const defaults = defaultSettings();
  if (!parsed || typeof parsed !== "object") return defaults;
  const provider = isAiProviderId(String(parsed.aiProvider ?? ""))
    ? parsed.aiProvider as AiProviderId
    : defaults.aiProvider;
  return {
    aiEnabled: Boolean(parsed.aiEnabled),
    aiProvider: provider,
    aiModel: typeof parsed.aiModel === "string" && parsed.aiModel.trim()
      ? parsed.aiModel.trim()
      : AI_PROVIDER_DEFAULTS[provider].model,
    aiApiKey: typeof parsed.aiApiKey === "string" ? parsed.aiApiKey : "",
    customResolutions: sanitizeResolutionList(parsed.customResolutions),
    mouseWheelZoomStep: sanitizeZoomStep(parsed.mouseWheelZoomStep),
  };
}

async function tauriRead(): Promise<AppSettings | null> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const raw = await invoke<string | null>("read_settings");
    if (!raw) return null;
    return sanitize(JSON.parse(raw) as Partial<AppSettings>);
  } catch {
    return null;
  }
}

async function tauriWrite(settings: AppSettings): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("write_settings", { json: JSON.stringify(settings) });
}

function browserRead(): AppSettings {
  try {
    const raw = window.localStorage.getItem(BROWSER_STORAGE_KEY);
    if (!raw) return defaultSettings();
    return sanitize(JSON.parse(raw) as Partial<AppSettings>);
  } catch {
    return defaultSettings();
  }
}

function browserWrite(settings: AppSettings): void {
  try {
    window.localStorage.setItem(BROWSER_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota / privacy-mode failures; settings simply do not persist.
  }
}

async function browserClear(): Promise<void> {
  try {
    window.localStorage.removeItem(BROWSER_STORAGE_KEY);
  } catch {
    // ignore
  }
}

async function tauriClear(): Promise<void> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("clear_settings");
  } catch {
    // ignore
  }
}

export async function loadSettings(): Promise<AppSettings> {
  if (typeof window === "undefined") return defaultSettings();
  if (typeof window.__TAURI_INTERNALS__ !== "undefined") {
    return (await tauriRead()) ?? defaultSettings();
  }
  return browserRead();
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  if (typeof window === "undefined") return;
  if (typeof window.__TAURI_INTERNALS__ !== "undefined") {
    await tauriWrite(settings);
    return;
  }
  browserWrite(settings);
}

export async function resetSettings(): Promise<AppSettings> {
  const defaults = defaultSettings();
  if (typeof window === "undefined") return defaults;
  if (typeof window.__TAURI_INTERNALS__ !== "undefined") {
    await tauriClear();
    return defaults;
  }
  await browserClear();
  return defaults;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}
