import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { create } from "zustand";
import { flushLocal } from "./persistence/attach";
import { translate } from "./i18n";
import { refreshTray } from "./taskbar";
import { showError } from "./toast";
import { installOnQuit } from "./updater";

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
 * How long exiting waits for pending local writes. The tray's Quit in Rust gives up a
 * little later (`QUIT_TIMEOUT` in lib.rs), so keep the two in step.
 */
const EXIT_FLUSH_TIMEOUT_MS = 2000;

/** Tray Quit: Rust asks the frontend to save, then waits for `quit_now` or a timeout. */
const QUIT_REQUESTED_EVENT = "quit-requested";

async function flushBeforeExit(): Promise<void> {
  try {
    if (!(await flushLocal(EXIT_FLUSH_TIMEOUT_MS))) {
      console.error("Exiting with local writes still pending");
    }
  } catch (error) {
    console.error("Could not flush local writes before exit", error);
  }
}

/**
 * Handles every close request (the title bar button, Alt+F4, the taskbar): hides the
 * window while "Close to tray" is on, and otherwise lets it close once pending local
 * writes are saved. Also answers the tray's Quit the same way. Call once at startup;
 * a no-op in a plain browser.
 */
export function installCloseToTray(): void {
  if (!isTauri()) return;
  const win = getCurrentWindow();
  void win
    .onCloseRequested(async (event) => {
      if (useDesktopPrefs.getState().closeToTray) {
        event.preventDefault();
        await win.hide();
        return;
      }
      // The window closes when this handler returns, and with it the app.
      await flushBeforeExit();
      await installOnQuit();
    })
    .catch((error: unknown) => {
      console.error("Could not watch window close", error);
      showError(translate("toast.closeToTrayFailed"));
    });
  void listen(QUIT_REQUESTED_EVENT, async () => {
    await flushBeforeExit();
    await installOnQuit();
    await invoke("quit_now");
  }).catch((error: unknown) => console.error("Could not watch tray quit", error));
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
