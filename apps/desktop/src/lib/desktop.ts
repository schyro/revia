import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { create } from "zustand";
import { translate } from "./i18n";
import { refreshTray } from "./taskbar";
import { showError } from "./toast";

/*
 * Desktop-only behavior of the app window: closing it to the tray and starting at login.
 * Per-device settings. Close to tray lives in localStorage like the other UI prefs; the
 * start-at-login state belongs to the OS (the autostart plugin's entry), so it is read
 * from there rather than copied.
 */

const STORAGE_KEY = "revia-close-to-tray";

function readCloseToTray(): boolean {
  try {
    // On unless turned off: the tray keeps reminders and mentions arriving.
    return localStorage.getItem(STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

type DesktopPrefsState = {
  closeToTray: boolean;
  setCloseToTray: (value: boolean) => void;
};

export const useDesktopPrefs = create<DesktopPrefsState>()((set) => ({
  closeToTray: readCloseToTray(),
  setCloseToTray: (closeToTray) => {
    try {
      localStorage.setItem(STORAGE_KEY, String(closeToTray));
    } catch {
      // Not persisted; the setting still applies for this session.
    }
    set({ closeToTray });
  },
}));

/**
 * Hides the window instead of closing it while "Close to tray" is on, for every close
 * request: the title bar button, Alt+F4 and the taskbar. The tray icon's Quit exits.
 * Call once at startup; a no-op in a plain browser.
 */
export function installCloseToTray(): void {
  if (!isTauri()) return;
  const win = getCurrentWindow();
  void win
    .onCloseRequested(async (event) => {
      if (!useDesktopPrefs.getState().closeToTray) return;
      event.preventDefault();
      await win.hide();
    })
    .catch((error: unknown) => {
      console.error("Could not watch window close", error);
      showError(translate("toast.closeToTrayFailed"));
    });
}

/** Whether the app starts when the user signs in to the OS. */
export async function isLaunchAtLoginEnabled(): Promise<boolean> {
  const { isEnabled } = await import("@tauri-apps/plugin-autostart");
  return isEnabled();
}

/** Adds or removes the OS entry that starts the app, hidden in the tray, at sign-in. */
export async function setLaunchAtLogin(enabled: boolean): Promise<void> {
  const { enable, disable } = await import("@tauri-apps/plugin-autostart");
  await (enabled ? enable() : disable());
  refreshTray();
}
