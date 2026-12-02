import { useSyncExternalStore } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

/*
 * Per-device appearance preferences. They are UI state, not shared team data, so they
 * live in localStorage: it is synchronous, which lets the inline script in index.html
 * apply them before the first paint. That script duplicates STORAGE_KEY, LEGACY_KEY,
 * the theme ids with their modes and the attribute names; keep both in sync.
 */

export const themes = [
  { id: "daylight", name: "Daylight", mode: "light" },
  { id: "paper", name: "Paper", mode: "light" },
  { id: "rose", name: "Rosé", mode: "light" },
  { id: "midnight", name: "Midnight", mode: "dark" },
  { id: "dusk", name: "Dusk", mode: "dark" },
  { id: "forest", name: "Forest", mode: "dark" },
  { id: "obsidian", name: "Obsidian", mode: "dark" },
  { id: "plum", name: "Plum", mode: "dark" },
] as const;

export type ThemeId = (typeof themes)[number]["id"];
export type ThemeMode = "light" | "dark";
/** "system" follows the OS between Daylight and Midnight. */
export type ThemePreference = "system" | ThemeId;
/** Text size of page content (title and editor). The rest of the UI keeps its size. */
export type TextSize = "small" | "default" | "large";
/** Width of document pages. Boards and tables always use the full width. */
export type PageWidth = "default" | "full";

const STORAGE_KEY = "revia-appearance";
/** Before named themes, only the mode was stored here as "system" | "light" | "dark". */
const LEGACY_KEY = "revia-theme";

const SYSTEM_THEMES: Record<ThemeMode, ThemeId> = { light: "daylight", dark: "midnight" };

type AppearanceState = {
  theme: ThemePreference;
  textSize: TextSize;
  pageWidth: PageWidth;
  setTheme: (theme: ThemePreference) => void;
  setTextSize: (textSize: TextSize) => void;
  setPageWidth: (pageWidth: PageWidth) => void;
};

const textSizes: readonly TextSize[] = ["small", "default", "large"];
const pageWidths: readonly PageWidth[] = ["default", "full"];

function isTheme(value: unknown): value is ThemePreference {
  return value === "system" || themes.some((t) => t.id === value);
}

/** Maps the stored values of older versions; anything unknown falls back to the default. */
function themeFrom(value: unknown): ThemePreference | undefined {
  if (value === "light") return "daylight";
  if (value === "dark") return "midnight";
  return isTheme(value) ? value : undefined;
}

export const useAppearance = create<AppearanceState>()(
  persist(
    (set) => ({
      theme: "system",
      textSize: "default",
      pageWidth: "default",
      setTheme: (theme) => set({ theme }),
      setTextSize: (textSize) => set({ textSize }),
      setPageWidth: (pageWidth) => set({ pageWidth }),
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      partialize: ({ theme, textSize, pageWidth }) => ({ theme, textSize, pageWidth }),
      // Values written by a newer or older version must not break the app.
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<Record<keyof AppearanceState, unknown>>;
        return {
          ...current,
          theme: themeFrom(stored.theme) ?? current.theme,
          textSize: textSizes.includes(stored.textSize as TextSize) ? (stored.textSize as TextSize) : current.textSize,
          pageWidth: pageWidths.includes(stored.pageWidth as PageWidth) ? (stored.pageWidth as PageWidth) : current.pageWidth,
        };
      },
    },
  ),
);

// Carry the theme over from the old key once, then drop that key.
try {
  const legacy = localStorage.getItem(LEGACY_KEY);
  if (legacy !== null) {
    if (localStorage.getItem(STORAGE_KEY) === null) {
      const parsed = JSON.parse(legacy) as { state?: { preference?: unknown } } | null;
      const theme = themeFrom(parsed?.state?.preference);
      if (theme) useAppearance.getState().setTheme(theme);
    }
    localStorage.removeItem(LEGACY_KEY);
  }
} catch (error) {
  console.warn("Could not migrate the old theme setting", error);
}

const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

function subscribeSystem(onChange: () => void) {
  darkQuery.addEventListener("change", onChange);
  return () => darkQuery.removeEventListener("change", onChange);
}

/** The palette shown for a preference, after resolving "system" against the OS setting. */
export function resolveTheme(preference: ThemePreference, systemDark: boolean): ThemeId {
  return preference === "system" ? SYSTEM_THEMES[systemDark ? "dark" : "light"] : preference;
}

export function modeOf(theme: ThemeId): ThemeMode {
  return themes.find((t) => t.id === theme)?.mode ?? "light";
}

/** Light or dark for the theme on screen, for components that only know those two (BlockNote). */
export function useThemeMode(): ThemeMode {
  const preference = useAppearance((s) => s.theme);
  const systemDark = useSyncExternalStore(subscribeSystem, () => darkQuery.matches);
  return modeOf(resolveTheme(preference, systemDark));
}

/** Writes the preferences to <html> attributes, which app.css reads. */
function applyAppearance() {
  const { theme, textSize, pageWidth } = useAppearance.getState();
  const resolved = resolveTheme(theme, darkQuery.matches);
  const root = document.documentElement.dataset;
  root.theme = resolved;
  root.mode = modeOf(resolved);
  root.textSize = textSize;
  root.pageWidth = pageWidth;
}

// Applied when this module loads, before React renders, and kept in sync afterwards.
applyAppearance();
useAppearance.subscribe(applyAppearance);
darkQuery.addEventListener("change", applyAppearance);
