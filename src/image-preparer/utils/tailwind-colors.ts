/**
 * Central Tailwind color utility.
 *
 * Single source of truth for the standard Tailwind color palette used by the
 * shared color picker. Provides:
 *  - TAILWIND_COLOR_OPTIONS: the canonical swatch list for the shared color picker
 *  - nearestTailwindToken(): hex/rgb/rgba -> nearest Tailwind token
 *  - tokenToHex()/tokenToCss(): token -> real CSS color (for runtime application)
 *  - isTailwindToken(): guard for read paths
 *
 * A "token" is a Tailwind color identifier such as "red-600", "white", "black",
 * or an opacity variant like "black/50".
 *
 * Pure module: no React, no DOM.
 */

export interface TailwindColorOption {
  /** Human readable label, e.g. "Red 600" */
  label: string;
  /** Token stored in settings, e.g. "red-600" */
  value: string;
  /** Background utility class, e.g. "bg-red-600" */
  className: string;
  /** Resolved hex value, e.g. "#dc2626" */
  hex: string;
}

// Standard Tailwind palette (hex values match Tailwind's default theme).
// Keyed by family -> shade -> hex.
const PALETTE: Record<string, Record<string, string>> = {
  slate: {
    "50": "#f8fafc", "100": "#f1f5f9", "200": "#e2e8f0", "300": "#cbd5e1",
    "400": "#94a3b8", "500": "#64748b", "600": "#475569", "700": "#334155",
    "800": "#1e293b", "900": "#0f172a", "950": "#020617",
  },
  gray: {
    "50": "#f9fafb", "100": "#f3f4f6", "200": "#e5e7eb", "300": "#d1d5db",
    "400": "#9ca3af", "500": "#6b7280", "600": "#4b5563", "700": "#374151",
    "800": "#1f2937", "900": "#111827", "950": "#030712",
  },
  zinc: {
    "50": "#fafafa", "100": "#f4f4f5", "200": "#e4e4e7", "300": "#d4d4d8",
    "400": "#a1a1aa", "500": "#71717a", "600": "#52525b", "700": "#3f3f46",
    "800": "#27272a", "900": "#18181b", "950": "#09090b",
  },
  neutral: {
    "50": "#fafafa", "100": "#f5f5f5", "200": "#e5e5e5", "300": "#d4d4d4",
    "400": "#a3a3a3", "500": "#737373", "600": "#525252", "700": "#404040",
    "800": "#262626", "900": "#171717", "950": "#0a0a0a",
  },
  stone: {
    "50": "#fafaf9", "100": "#f5f5f4", "200": "#e7e5e4", "300": "#d6d3d1",
    "400": "#a8a29e", "500": "#78716c", "600": "#57534e", "700": "#44403c",
    "800": "#292524", "900": "#1c1917", "950": "#0c0a09",
  },
  red: {
    "50": "#fef2f2", "100": "#fee2e2", "200": "#fecaca", "300": "#fca5a5",
    "400": "#f87171", "500": "#ef4444", "600": "#dc2626", "700": "#b91c1c",
    "800": "#991b1b", "900": "#7f1d1d", "950": "#450a0a",
  },
  orange: {
    "50": "#fff7ed", "100": "#ffedd5", "200": "#fed7aa", "300": "#fdba74",
    "400": "#fb923c", "500": "#f97316", "600": "#ea580c", "700": "#c2410c",
    "800": "#9a3412", "900": "#7c2d12", "950": "#431407",
  },
  amber: {
    "50": "#fffbeb", "100": "#fef3c7", "200": "#fde68a", "300": "#fcd34d",
    "400": "#fbbf24", "500": "#f59e0b", "600": "#d97706", "700": "#b45309",
    "800": "#92400e", "900": "#78350f", "950": "#451a03",
  },
  yellow: {
    "50": "#fefce8", "100": "#fef9c3", "200": "#fef08a", "300": "#fde047",
    "400": "#facc15", "500": "#eab308", "600": "#ca8a04", "700": "#a16207",
    "800": "#854d0e", "900": "#713f12", "950": "#422006",
  },
  lime: {
    "50": "#f7fee7", "100": "#ecfccb", "200": "#d9f99d", "300": "#bef264",
    "400": "#a3e635", "500": "#84cc16", "600": "#65a30d", "700": "#4d7c0f",
    "800": "#3f6212", "900": "#365314", "950": "#1a2e05",
  },
  green: {
    "50": "#f0fdf4", "100": "#dcfce7", "200": "#bbf7d0", "300": "#86efac",
    "400": "#4ade80", "500": "#22c55e", "600": "#16a34a", "700": "#15803d",
    "800": "#166534", "900": "#14532d", "950": "#052e16",
  },
  emerald: {
    "50": "#ecfdf5", "100": "#d1fae5", "200": "#a7f3d0", "300": "#6ee7b7",
    "400": "#34d399", "500": "#10b981", "600": "#059669", "700": "#047857",
    "800": "#065f46", "900": "#064e3b", "950": "#022c22",
  },
  teal: {
    "50": "#f0fdfa", "100": "#ccfbf1", "200": "#99f6e4", "300": "#5eead4",
    "400": "#2dd4bf", "500": "#14b8a6", "600": "#0d9488", "700": "#0f766e",
    "800": "#115e59", "900": "#134e4a", "950": "#042f2e",
  },
  cyan: {
    "50": "#ecfeff", "100": "#cffafe", "200": "#a5f3fc", "300": "#67e8f9",
    "400": "#22d3ee", "500": "#06b6d4", "600": "#0891b2", "700": "#0e7490",
    "800": "#155e75", "900": "#164e63", "950": "#083344",
  },
  sky: {
    "50": "#f0f9ff", "100": "#e0f2fe", "200": "#bae6fd", "300": "#7dd3fc",
    "400": "#38bdf8", "500": "#0ea5e9", "600": "#0284c7", "700": "#0369a1",
    "800": "#075985", "900": "#0c4a6e", "950": "#082f49",
  },
  blue: {
    "50": "#eff6ff", "100": "#dbeafe", "200": "#bfdbfe", "300": "#93c5fd",
    "400": "#60a5fa", "500": "#3b82f6", "600": "#2563eb", "700": "#1d4ed8",
    "800": "#1e40af", "900": "#1e3a8a", "950": "#172554",
  },
  indigo: {
    "50": "#eef2ff", "100": "#e0e7ff", "200": "#c7d2fe", "300": "#a5b4fc",
    "400": "#818cf8", "500": "#6366f1", "600": "#4f46e5", "700": "#4338ca",
    "800": "#3730a3", "900": "#312e81", "950": "#1e1b4b",
  },
  violet: {
    "50": "#f5f3ff", "100": "#ede9fe", "200": "#ddd6fe", "300": "#c4b5fd",
    "400": "#a78bfa", "500": "#8b5cf6", "600": "#7c3aed", "700": "#6d28d9",
    "800": "#5b21b6", "900": "#4c1d95", "950": "#2e1065",
  },
  purple: {
    "50": "#faf5ff", "100": "#f3e8ff", "200": "#e9d5ff", "300": "#d8b4fe",
    "400": "#c084fc", "500": "#a855f7", "600": "#9333ea", "700": "#7e22ce",
    "800": "#6b21a8", "900": "#581c87", "950": "#3b0764",
  },
  fuchsia: {
    "50": "#fdf4ff", "100": "#fae8ff", "200": "#f5d0fe", "300": "#f0abfc",
    "400": "#e879f9", "500": "#d946ef", "600": "#c026d3", "700": "#a21caf",
    "800": "#86198f", "900": "#701a75", "950": "#4a044e",
  },
  pink: {
    "50": "#fdf2f8", "100": "#fce7f3", "200": "#fbcfe8", "300": "#f9a8d4",
    "400": "#f472b6", "500": "#ec4899", "600": "#db2777", "700": "#be185d",
    "800": "#9d174d", "900": "#831843", "950": "#500724",
  },
  rose: {
    "50": "#fff1f2", "100": "#ffe4e6", "200": "#fecdd3", "300": "#fda4af",
    "400": "#fb7185", "500": "#f43f5e", "600": "#e11d48", "700": "#be123c",
    "800": "#9f1239", "900": "#881337", "950": "#4c0519",
  },
};

const SHADES = ["50", "100", "200", "300", "400", "500", "600", "700", "800", "900", "950"];
const FAMILY_ORDER = Object.keys(PALETTE);

// Base (no-shade) tokens.
const BASE_HEX: Record<string, string> = {
  white: "#ffffff",
  black: "#000000",
  transparent: "#00000000",
};

const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Map of token -> hex for every palette entry (no opacity variants). */
const TOKEN_HEX: Record<string, string> = (() => {
  const map: Record<string, string> = { ...BASE_HEX };
  for (const family of FAMILY_ORDER) {
    for (const shade of SHADES) {
      const hex = PALETTE[family][shade];
      if (hex) map[`${family}-${shade}`] = hex;
    }
  }
  return map;
})();

/** Canonical swatch list for the shared color picker. */
export const TAILWIND_COLOR_OPTIONS: ReadonlyArray<TailwindColorOption> = (() => {
  const options: TailwindColorOption[] = [
    { label: "White", value: "white", className: "bg-white", hex: "#ffffff" },
    { label: "Black", value: "black", className: "bg-black", hex: "#000000" },
  ];
  for (const family of FAMILY_ORDER) {
    for (const shade of SHADES) {
      const hex = PALETTE[family][shade];
      if (!hex) continue;
      options.push({
        label: `${capitalize(family)} ${shade}`,
        value: `${family}-${shade}`,
        className: `bg-${family}-${shade}`,
        hex,
      });
    }
  }
  return options;
})();

/** Families grouped, for laying the picker out as rows. */
export const TAILWIND_COLOR_GROUPS: ReadonlyArray<{ family: string; label: string; options: TailwindColorOption[] }> = (() => {
  const groups: { family: string; label: string; options: TailwindColorOption[] }[] = [
    {
      family: "base",
      label: "Base",
      options: [
        { label: "White", value: "white", className: "bg-white", hex: "#ffffff" },
        { label: "Black", value: "black", className: "bg-black", hex: "#000000" },
      ],
    },
  ];
  for (const family of FAMILY_ORDER) {
    groups.push({
      family,
      label: capitalize(family),
      options: SHADES.filter((shade) => PALETTE[family][shade]).map((shade) => ({
        label: `${capitalize(family)} ${shade}`,
        value: `${family}-${shade}`,
        className: `bg-${family}-${shade}`,
        hex: PALETTE[family][shade],
      })),
    });
  }
  return groups;
})();

/** Opacity steps supported on tokens (matches Tailwind's common steps). */
const OPACITY_STEPS = [0, 5, 10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 95, 100];

interface Rgba { r: number; g: number; b: number; a: number; }

/** Parse a hex / rgb / rgba string into rgba components. Returns null if unparseable. */
function parseColorString(input: string): Rgba | null {
  if (!input) return null;
  const value = input.trim().toLowerCase();

  if (value === "transparent") return { r: 0, g: 0, b: 0, a: 0 };

  const rgbaMatch = value.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/);
  if (rgbaMatch) {
    return {
      r: parseInt(rgbaMatch[1], 10),
      g: parseInt(rgbaMatch[2], 10),
      b: parseInt(rgbaMatch[3], 10),
      a: rgbaMatch[4] !== undefined ? parseFloat(rgbaMatch[4]) : 1,
    };
  }

  // #rgb / #rgba / #rrggbb / #rrggbbaa
  const hex = value.replace(/^#/, "");
  if (/^[0-9a-f]{3}$/.test(hex)) {
    return { r: parseInt(hex[0] + hex[0], 16), g: parseInt(hex[1] + hex[1], 16), b: parseInt(hex[2] + hex[2], 16), a: 1 };
  }
  if (/^[0-9a-f]{4}$/.test(hex)) {
    return { r: parseInt(hex[0] + hex[0], 16), g: parseInt(hex[1] + hex[1], 16), b: parseInt(hex[2] + hex[2], 16), a: parseInt(hex[3] + hex[3], 16) / 255 };
  }
  if (/^[0-9a-f]{6}$/.test(hex)) {
    return { r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16), a: 1 };
  }
  if (/^[0-9a-f]{8}$/.test(hex)) {
    return { r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16), a: parseInt(hex.slice(6, 8), 16) / 255 };
  }
  return null;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const h = hex.replace(/^#/, "");
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

/** True if the value is already a known Tailwind token (optionally with /opacity). */
export function isTailwindToken(value: string | null | undefined): boolean {
  if (!value || typeof value !== "string") return false;
  const [base] = value.trim().split("/");
  return base in TOKEN_HEX;
}

/** Split a token like "black/50" into its base token and opacity (0-100). */
function splitToken(token: string): { base: string; opacity: number | null } {
  const [base, op] = token.trim().split("/");
  if (op === undefined) return { base, opacity: null };
  const opacity = parseInt(op, 10);
  return { base, opacity: Number.isFinite(opacity) ? opacity : null };
}

/**
 * Resolve a token to a hex string. Opacity variants return an 8-digit hex.
 * Unknown tokens fall back to black.
 */
export function tokenToHex(token: string | null | undefined): string {
  if (!token) return "#000000";
  const { base, opacity } = splitToken(token);
  const hex = TOKEN_HEX[base];
  if (!hex) {
    // Maybe it's already a raw color value (legacy) — return as-is so it still renders.
    if (parseColorString(token)) return token;
    return "#000000";
  }
  if (opacity === null || opacity >= 100) return hex;
  const a = Math.round((opacity / 100) * 255);
  return `${hex}${a.toString(16).padStart(2, "0")}`;
}

/**
 * Resolve a token to a CSS color value. Opacity variants return rgba(...) which
 * is broadly compatible; solid tokens return hex.
 */
export function tokenToCss(token: string | null | undefined): string {
  if (!token) return "#000000";
  const { base, opacity } = splitToken(token);
  const hex = TOKEN_HEX[base];
  if (!hex) {
    if (parseColorString(token)) return token; // legacy raw value
    return "#000000";
  }
  if (opacity === null || opacity >= 100) return hex;
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${(opacity / 100).toFixed(2)})`;
}

/** Nearest opacity step to an arbitrary alpha (0-1). */
function nearestOpacityStep(a: number): number {
  const pct = Math.round(a * 100);
  let best = OPACITY_STEPS[0];
  let bestDist = Infinity;
  for (const step of OPACITY_STEPS) {
    const d = Math.abs(step - pct);
    if (d < bestDist) { bestDist = d; best = step; }
  }
  return best;
}

/**
 * Convert an arbitrary color (hex/rgb/rgba) to the nearest Tailwind token.
 * Already-valid tokens are returned unchanged. Alpha < ~0.95 is mapped to the
 * nearest opacity step (e.g. "black/50"); fully transparent maps to "transparent".
 */
export function nearestTailwindToken(input: string | null | undefined): string {
  if (!input || typeof input !== "string") return "black";
  const trimmed = input.trim();

  // Already a token (with or without opacity) — keep as-is.
  if (isTailwindToken(trimmed)) return trimmed;

  const rgba = parseColorString(trimmed);
  if (!rgba) return "black"; // unparseable (e.g. "var(--x)", "inherit") — caller should special-case

  if (rgba.a <= 0.02) return "transparent";

  // Find nearest solid token by weighted Euclidean distance in RGB.
  let bestToken = "black";
  let bestDist = Infinity;
  for (const [token, hex] of Object.entries(TOKEN_HEX)) {
    if (token === "transparent") continue;
    const { r, g, b } = hexToRgb(hex);
    // Perceptual weighting (ITU-R BT.601-ish).
    const dr = (r - rgba.r) * 0.3;
    const dg = (g - rgba.g) * 0.59;
    const db = (b - rgba.b) * 0.11;
    const dist = dr * dr + dg * dg + db * db;
    if (dist < bestDist) { bestDist = dist; bestToken = token; }
  }

  if (rgba.a < 0.95) {
    const step = nearestOpacityStep(rgba.a);
    if (step < 100) return `${bestToken}/${step}`;
  }
  return bestToken;
}
