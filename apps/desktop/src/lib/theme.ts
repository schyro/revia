import { useEffect, useSyncExternalStore } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const useThemeStore = create<{
  preference: ThemePreference;
  setPreference: (preference: ThemePreference) => void;
}>()(
  persist((set) => ({ preference: "system", setPreference: (preference) => set({ preference }) }), {
    name: "revia-theme",
  }),
);

const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

function subscribeSystem(onChange: () => void) {
  darkQuery.addEventListener("change", onChange);
  return () => darkQuery.removeEventListener("change", onChange);
}

/** The theme actually shown, after resolving "system" against the OS setting. */
export function useResolvedTheme(): ResolvedTheme {
  const preference = useThemeStore((s) => s.preference);
  const systemDark = useSyncExternalStore(subscribeSystem, () => darkQuery.matches);
  return preference === "system" ? (systemDark ? "dark" : "light") : preference;
}

/** Keeps <html data-theme> in sync with the resolved theme. Mount once at the root. */
export function useApplyTheme(): ResolvedTheme {
  const theme = useResolvedTheme();
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return theme;
}
