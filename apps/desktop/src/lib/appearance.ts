import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { create } from "zustand";
import { persist } from "zustand/middleware";

/*
 * Per-device appearance preferences. They are UI state, not shared team data, so they
 * live in localStorage: it is synchronous, which lets the inline script in index.html
 * apply them before the first paint. That script duplicates STORAGE_KEY, LEGACY_KEY,
 * the theme ids with their modes, the attribute names and the accepted values; keep both
 * in sync.
 */

export const themes = [
  { id: "daylight", labelKey: "settings.theme.daylight", mode: "light" },
  { id: "paper", labelKey: "settings.theme.paper", mode: "light" },
  { id: "rose", labelKey: "settings.theme.rose", mode: "light" },
  { id: "midnight", labelKey: "settings.theme.midnight", mode: "dark" },
  { id: "dusk", labelKey: "settings.theme.dusk", mode: "dark" },
  { id: "forest", labelKey: "settings.theme.forest", mode: "dark" },
  { id: "obsidian", labelKey: "settings.theme.obsidian", mode: "dark" },
  { id: "plum", labelKey: "settings.theme.plum", mode: "dark" },
] as const;

export type ThemeId = (typeof themes)[number]["id"];
export type ThemeMode = "light" | "dark";
/** "system" follows the OS between Daylight and Midnight. */
export type ThemePreference = "system" | ThemeId;
/** Text size of page content (title and editor). The rest of the UI keeps its size. */
export type TextSize = "small" | "default" | "large";
/** Width of document pages. Boards and tables always use the full width. */
export type PageWidth = "default" | "full";
export const boardCardStyles = [
  { value: "compact", labelKey: "settings.cardStyle.compact" },
  { value: "assignment-row", labelKey: "settings.cardStyle.assignmentRow" },
  { value: "edge-accent", labelKey: "settings.cardStyle.edgeAccent" },
] as const;
export type BoardCardStyle = (typeof boardCardStyles)[number]["value"];
/** Zoom of the whole app window, applied through the webview (desktop app only). */
export const appScales = [0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25] as const;
export type AppScale = (typeof appScales)[number];
/** Reduce motion: "system" follows the OS setting (prefers-reduced-motion). */
export type MotionPreference = "system" | "reduced" | "full";

const STORAGE_KEY = "revia-appearance";
/** Before named themes, only the mode was stored here as "system" | "light" | "dark". */
const LEGACY_KEY = "revia-theme";

const SYSTEM_THEMES: Record<ThemeMode, ThemeId> = { light: "daylight", dark: "midnight" };

type AppearanceState = {
  theme: ThemePreference;
  textSize: TextSize;
  pageWidth: PageWidth;
  boardCardStyle: BoardCardStyle;
  motion: MotionPreference;
  scale: AppScale;
  /** Spell checking in the page editor. Other fields never have it (lib/input-hygiene.ts). */
  spellCheck: boolean;
  setTheme: (theme: ThemePreference) => void;
  setTextSize: (textSize: TextSize) => void;
  setPageWidth: (pageWidth: PageWidth) => void;
  setBoardCardStyle: (boardCardStyle: BoardCardStyle) => void;
  setMotion: (motion: MotionPreference) => void;
  setScale: (scale: AppScale) => void;
  setSpellCheck: (spellCheck: boolean) => void;
};

const textSizes: readonly TextSize[] = ["small", "default", "large"];
const pageWidths: readonly PageWidth[] = ["default", "full"];
const motions: readonly MotionPreference[] = ["system", "reduced", "full"];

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
      boardCardStyle: "compact",
      motion: "system",
      scale: 1,
      spellCheck: true,
      setTheme: (theme) => set({ theme }),
      setTextSize: (textSize) => set({ textSize }),
      setPageWidth: (pageWidth) => set({ pageWidth }),
      setBoardCardStyle: (boardCardStyle) => set({ boardCardStyle }),
      setMotion: (motion) => set({ motion }),
      setScale: (scale) => set({ scale }),
      setSpellCheck: (spellCheck) => set({ spellCheck }),
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      partialize: ({ theme, textSize, pageWidth, boardCardStyle, motion, scale, spellCheck }) => ({ theme, textSize, pageWidth, boardCardStyle, motion, scale, spellCheck }),
      // Values written by a newer or older version must not break the app.
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<Record<keyof AppearanceState, unknown>>;
        return {
          ...current,
          theme: themeFrom(stored.theme) ?? current.theme,
          textSize: textSizes.includes(stored.textSize as TextSize) ? (stored.textSize as TextSize) : current.textSize,
          pageWidth: pageWidths.includes(stored.pageWidth as PageWidth) ? (stored.pageWidth as PageWidth) : current.pageWidth,
          boardCardStyle: boardCardStyles.find((style) => style.value === stored.boardCardStyle)?.value ?? current.boardCardStyle,
          motion: motions.includes(stored.motion as MotionPreference) ? (stored.motion as MotionPreference) : current.motion,
          scale: appScales.includes(stored.scale as AppScale) ? (stored.scale as AppScale) : current.scale,
          spellCheck: typeof stored.spellCheck === "boolean" ? stored.spellCheck : current.spellCheck,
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
const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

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

/**
 * Changes the theme with a short cross-fade (240ms). Everything that follows the theme,
 * including BlockNote's colour scheme, renders inside the transition's update, so the
 * new snapshot already shows it.
 */
export function changeTheme(theme: ThemePreference): void {
  const { theme: current, setTheme } = useAppearance.getState();
  const changes = resolveTheme(current, darkQuery.matches) !== resolveTheme(theme, darkQuery.matches);
  if (!changes || typeof document.startViewTransition !== "function") return setTheme(theme);
  const transition = document.startViewTransition({ update: () => flushSync(() => setTheme(theme)), types: ["theme"] });
  // Rejects when a newer transition replaces this one; the theme is applied either way.
  transition.ready.catch(() => {});
}

/** Writes the preferences to <html> attributes, which app.css reads. */
function applyAppearance() {
  const { theme, textSize, pageWidth, motion } = useAppearance.getState();
  const resolved = resolveTheme(theme, darkQuery.matches);
  const root = document.documentElement.dataset;
  root.theme = resolved;
  root.mode = modeOf(resolved);
  root.textSize = textSize;
  root.pageWidth = pageWidth;
  root.motion = motion === "system" ? (reducedMotionQuery.matches ? "reduced" : "full") : motion;
}

// Applied when this module loads, before React renders, and kept in sync afterwards.
applyAppearance();
useAppearance.subscribe(applyAppearance);
darkQuery.addEventListener("change", applyAppearance);
reducedMotionQuery.addEventListener("change", applyAppearance);
