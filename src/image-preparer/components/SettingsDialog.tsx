"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle, Eye, EyeOff, Loader2, Plus, Save, Settings2, Trash2 } from "lucide-react";
import { CloseButton } from "./CloseButton";
import {
  loadSettings,
  saveSettings,
  resetSettings,
  defaultSettings,
  AI_PROVIDER_DEFAULTS,
  AI_PROVIDER_LABELS,
  MAX_MOUSE_WHEEL_ZOOM_STEP,
  MIN_MOUSE_WHEEL_ZOOM_STEP,
  type AppSettings,
  type AiProviderId,
} from "../settings/settings";
import type { ResolutionPreset } from "../export/resolution-presets";

type Props = {
  open: boolean;
  onClose: () => void;
};

export default function SettingsDialog({ open, onClose }: Props) {
  const [draft, setDraft] = useState<AppSettings>(defaultSettings);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showKeys, setShowKeys] = useState(false);

  // Custom resolution editing state.
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editWidth, setEditWidth] = useState("");
  const [editHeight, setEditHeight] = useState("");

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSaved(false);
    loadSettings()
      .then((settings) => {
        if (!cancelled) setDraft(settings);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load settings.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  const patch = (partial: Partial<AppSettings>) => {
    setDraft((current) => ({ ...current, ...partial }));
    setSaved(false);
  };

  const clampZoomStep = (value: string | number): number => {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return 1;
    return Math.min(MAX_MOUSE_WHEEL_ZOOM_STEP, Math.max(MIN_MOUSE_WHEEL_ZOOM_STEP, parsed));
  };

  const changeProvider = (provider: AiProviderId) => {
    setDraft((current) => {
      const previousDefault = AI_PROVIDER_DEFAULTS[current.aiProvider as AiProviderId]?.model;
      const model = current.aiModel === previousDefault ? AI_PROVIDER_DEFAULTS[provider].model : current.aiModel;
      return { ...current, aiProvider: provider, aiModel: model };
    });
    setSaved(false);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await saveSettings(draft);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save settings.");
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    setLoading(true);
    setError(null);
    try {
      const defaults = await resetSettings();
      setDraft(defaults);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset settings.");
    } finally {
      setLoading(false);
    }
  };

  const startEdit = (preset: ResolutionPreset) => {
    setEditId(preset.id);
    setEditName(preset.name);
    setEditWidth(String(preset.width));
    setEditHeight(String(preset.height));
    setError(null);
  };

  const cancelEdit = () => {
    setEditId(null);
    setEditName("");
    setEditWidth("");
    setEditHeight("");
    setError(null);
  };

  const deletePreset = (id: string) => {
    cancelEdit();
    setDraft((current) => ({
      ...current,
      customResolutions: current.customResolutions.filter((p) => p.id !== id),
    }));
    setSaved(false);
  };

  const upsertPreset = () => {
    const name = editName.trim();
    if (!name) { setError("Name is required."); return; }
    const w = Number(editWidth);
    const h = Number(editHeight);
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 4 || h < 4 || w > 4000 || h > 4000) {
      setError("Width and height must be integers between 4 and 4000 px.");
      return;
    }
    // Duplicate name check (exclude the currently edited preset).
    if (draft.customResolutions.some((r) => r.name.trim().toLowerCase() === name.toLowerCase() && r.id !== editId)) {
      setError("A preset with this name already exists.");
      return;
    }
    const preset: ResolutionPreset = {
      id: editId ?? `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      width: w,
      height: h,
      builtIn: false,
    };
    setDraft((current) => {
      const list = editId
        ? current.customResolutions.map((r) => (r.id === editId ? preset : r))
        : [...current.customResolutions, preset];
      return { ...current, customResolutions: list };
    });
    cancelEdit();
    setSaved(false);
  };

  const keyInputClasses =
    "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-800 focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-100 disabled:opacity-50";

  return createPortal(
    <div className="fixed inset-0 z-[900] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="image-preparer-settings-title" onClick={onClose}>
      <div className="relative max-h-[88vh] w-full max-w-xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl" onClick={(event) => event.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-red-50 text-red-600"><Settings2 className="h-5 w-5" /></div>
            <div>
              <h2 id="image-preparer-settings-title" className="text-lg font-semibold text-slate-900">Settings</h2>
              <p className="text-xs text-slate-500">Local configuration. Nothing here is sent anywhere except the online services you explicitly enable.</p>
            </div>
          </div>
          <CloseButton onClick={onClose} aria-label="Close settings" />
        </div>

        {loading ? (
          <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>
        ) : (
          <div className="space-y-5">
            <section className="rounded-xl border border-slate-200 p-3">
              <h3 className="text-sm font-semibold text-slate-900">AI mask assistant</h3>
              <p className="mt-1 text-xs text-slate-500">Optional and online-only. Suggests background colour, tolerance and feather values. Core editing, masks and export always work offline.</p>
              <label className="mt-3 flex items-center gap-3 rounded-lg border border-slate-200 p-3 text-sm">
                <input type="checkbox" checked={draft.aiEnabled} onChange={(event) => patch({ aiEnabled: event.target.checked })} />
                Enable AI assistance
              </label>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-medium text-slate-600">
                  Provider
                  <select value={draft.aiProvider} onChange={(event) => changeProvider(event.target.value as AiProviderId)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                    {(Object.keys(AI_PROVIDER_LABELS) as AiProviderId[]).map((provider) => (<option key={provider} value={provider}>{AI_PROVIDER_LABELS[provider]}</option>))}
                  </select>
                </label>
                <label className="block text-xs font-medium text-slate-600">
                  Vision model
                  <input value={draft.aiModel} onChange={(event) => patch({ aiModel: event.target.value })} placeholder={AI_PROVIDER_DEFAULTS[draft.aiProvider].model} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono" />
                </label>
              </div>
              <label className="mt-3 block text-xs font-medium text-slate-600">
                Provider API key
                <span className="relative block">
                  <input type={showKeys ? "text" : "password"} value={draft.aiApiKey} onChange={(event) => patch({ aiApiKey: event.target.value })} placeholder="sk-..." autoComplete="off" className={keyInputClasses} />
                  <button type="button" onClick={() => setShowKeys(!showKeys)} aria-label={showKeys ? "Hide API keys" : "Show API keys"} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600">
                    {showKeys ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </span>
              </label>
            </section>

            <section className="rounded-xl border border-slate-200 p-3">
              <h3 className="text-sm font-semibold text-slate-900">Custom output resolutions</h3>
              <p className="mt-1 text-xs text-slate-500">User-defined presets appear in the Quality & Export resolution selector alongside the built-in sizes. Built-in presets cannot be deleted.</p>

              {draft.customResolutions.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {draft.customResolutions.map((preset) => (
                    <li key={preset.id} className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs">
                      <span className="font-medium text-slate-800">{preset.name}</span>
                      <span className="mx-2 text-slate-400">{preset.width} x {preset.height}</span>
                      <div className="flex gap-1">
                        <button type="button" onClick={() => startEdit(preset)} className="rounded border border-slate-300 px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-red-50">Edit</button>
                        <button type="button" onClick={() => deletePreset(preset.id)} className="rounded border border-red-200 px-2 py-0.5 text-[11px] font-semibold text-red-600 hover:bg-red-50">Delete</button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {/* Add / Edit form */}
              <div className="mt-3 space-y-2">
                <input value={editName} onChange={(event) => setEditName(event.target.value)} placeholder="Preset name"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-100" />
                <div className="grid grid-cols-2 gap-2">
                  <input type="number" min={4} max={4000} step={1} value={editWidth} onChange={(event) => setEditWidth(event.target.value)} placeholder="Width"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  <input type="number" min={4} max={4000} step={1} value={editHeight} onChange={(event) => setEditHeight(event.target.value)} placeholder="Height"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={upsertPreset}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-red-50">
                    <Plus className="h-3.5 w-3.5" /> {editId ? "Update preset" : "Add preset"}
                  </button>
                  {editId && (
                    <button type="button" onClick={cancelEdit}
                      className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50">
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 p-3">
              <h3 className="text-sm font-semibold text-slate-900">Editor</h3>
              <p className="mt-1 text-xs text-slate-500">How much one Shift + mouse-wheel notch changes the image scale.</p>
              <label className="mt-3 block text-xs font-medium text-slate-600">
                Mouse wheel zoom step
                <input
                  type="number"
                  min={MIN_MOUSE_WHEEL_ZOOM_STEP}
                  max={MAX_MOUSE_WHEEL_ZOOM_STEP}
                  step={0.1}
                  value={draft.mouseWheelZoomStep}
                  onChange={(event) => patch({ mouseWheelZoomStep: clampZoomStep(event.target.value) })}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </label>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[0.5, 1, 2, 5].map((step) => (
                  <button key={step} type="button" onClick={() => patch({ mouseWheelZoomStep: step })}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${draft.mouseWheelZoomStep === step ? "border-red-600 bg-red-600 text-white" : "border-slate-300 text-slate-700 hover:bg-red-50"}`}>
                    {step}%
                  </button>
                ))}
              </div>
            </section>

            {error && <p className="text-xs text-red-700">{error}</p>}

            <div className="flex items-center justify-between gap-2">
              <button type="button" onClick={() => void reset()} disabled={loading}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-red-50 disabled:opacity-40"><Trash2 className="h-4 w-4" /> Reset</button>
              <button type="button" onClick={() => void save()} disabled={saving}
                className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-40">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : saved ? <CheckCircle className="h-4 w-4" /> : <Save className="h-4 w-4" />}
                {saving ? "Saving..." : saved ? "Saved" : "Save settings"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
