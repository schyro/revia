/*
 * The app's named themes and the light/dark choice between them. Free of DOM and storage, so
 * it can be tested; lib/appearance.ts applies the preference.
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

export const SYSTEM_THEMES: Record<ThemeMode, ThemeId> = { light: "daylight", dark: "midnight" };

/** The theme last used in each mode, which the light/dark toggle goes back to. */
export type RememberedThemes = { lastLight: ThemeId; lastDark: ThemeId };

export const DEFAULT_REMEMBERED: RememberedThemes = { lastLight: SYSTEM_THEMES.light, lastDark: SYSTEM_THEMES.dark };

/** The palette shown for a preference, after resolving "system" against the OS setting. */
export function resolveTheme(preference: ThemePreference, systemDark: boolean): ThemeId {
  return preference === "system" ? SYSTEM_THEMES[systemDark ? "dark" : "light"] : preference;
}

export function modeOf(theme: ThemeId): ThemeMode {
  return themes.find((t) => t.id === theme)?.mode ?? "light";
}

/**
 * The remembered themes after `preference` was chosen; "system" keeps what was there. Returns
 * these two fields only: callers pass the whole appearance state and spread the result over it.
 */
export function rememberTheme({ lastLight, lastDark }: RememberedThemes, preference: ThemePreference): RememberedThemes {
  if (preference === "system") return { lastLight, lastDark };
  return modeOf(preference) === "dark" ? { lastLight, lastDark: preference } : { lastLight: preference, lastDark };
}

/** The remembered themes from stored values; one that is unknown or of the other mode is dropped. */
export function rememberedFrom(lastLight: unknown, lastDark: unknown, preference: ThemePreference): RememberedThemes {
  const valid = (value: unknown, mode: ThemeMode) => themes.find((t) => t.id === value && t.mode === mode)?.id;
  // The stored preference is the latest choice of its mode, also for data saved before these fields.
  return rememberTheme(
    { lastLight: valid(lastLight, "light") ?? DEFAULT_REMEMBERED.lastLight, lastDark: valid(lastDark, "dark") ?? DEFAULT_REMEMBERED.lastDark },
    preference,
  );
}

/** The theme the light/dark toggle switches to: the remembered one of the mode not on screen. */
export function toggledTheme(preference: ThemePreference, systemDark: boolean, remembered: RememberedThemes): ThemeId {
  return modeOf(resolveTheme(preference, systemDark)) === "dark" ? remembered.lastLight : remembered.lastDark;
}
