import { useEffect } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Image } from "@tauri-apps/api/image";
import { getCurrentWindow, ProgressBarStatus, UserAttentionType } from "@tauri-apps/api/window";
import { translate, useLanguage } from "./i18n";

/*
 * The app's presence outside its window: the tray icon's menu and tooltip, the taskbar
 * badge for unread inbox items, the taskbar progress bar for long tasks, and flashing the
 * taskbar button for new mentions. Everything here is a no-op in a plain browser.
 */

const isWindows = /win/i.test(navigator.platform);

export type TrayAction = "new-page" | "search" | "check-updates";

/** Sends the tray menu's labels in the current language, now and on every language change. */
export function installTrayLabels(): void {
  if (!isTauri()) return;
  const update = () => {
    const labels = {
      open: translate("window.openRevia"),
      newPage: translate("tray.newPage"),
      search: translate("tray.search"),
      launchAtLogin: translate("settings.desktop.launchAtStartup"),
      checkUpdates: translate("updates.check"),
      quit: translate("window.quit"),
    };
    void invoke("set_tray_labels", { labels }).catch((error: unknown) => console.error("Could not update the tray labels", error));
  };
  update();
  useLanguage.subscribe(update);
}

/** Runs `handler` for tray menu items the frontend handles. The window is already shown. */
export function useTrayActions(handler: (action: TrayAction) => void): void {
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void listen<TrayAction>("tray-action", (event) => handler(event.payload))
      .then((stop) => {
        if (active) unlisten = stop;
        else stop();
      })
      .catch((error: unknown) => console.error("Could not listen to the tray menu", error));
    return () => {
      active = false;
      unlisten?.();
    };
  }, [handler]);
}

/** Has the tray's start-at-login check mark read the OS state again. */
export function refreshTray(): void {
  if (!isTauri()) return;
  void invoke("refresh_tray").catch((error: unknown) => console.error("Could not refresh the tray", error));
}

const BADGE_SIZE = 16;

/** A filled red dot with a white ring, antialiased, as RGBA pixels for the overlay icon. */
function badgePixels(): Uint8Array {
  const pixels = new Uint8Array(BADGE_SIZE * BADGE_SIZE * 4);
  const center = BADGE_SIZE / 2;
  const outer = BADGE_SIZE / 2 - 0.5;
  const inner = outer - 1.5;
  for (let y = 0; y < BADGE_SIZE; y++) {
    for (let x = 0; x < BADGE_SIZE; x++) {
      const distance = Math.hypot(x + 0.5 - center, y + 0.5 - center);
      const alpha = Math.min(1, Math.max(0, outer + 0.5 - distance));
      const fill = Math.min(1, Math.max(0, inner + 0.5 - distance));
      const i = (y * BADGE_SIZE + x) * 4;
      // White ring blended into the red fill (#e5484d).
      pixels[i] = Math.round(0xe5 * fill + 0xff * (1 - fill));
      pixels[i + 1] = Math.round(0x48 * fill + 0xff * (1 - fill));
      pixels[i + 2] = Math.round(0x4d * fill + 0xff * (1 - fill));
      pixels[i + 3] = Math.round(alpha * 255);
    }
  }
  return pixels;
}

let badgeImage: Promise<Image> | null = null;
let badgeShown = false;

/**
 * Shows the unread inbox count outside the window: a dot on the taskbar button on Windows,
 * the dock or launcher badge elsewhere, and the count in the tray tooltip.
 */
export function useUnreadBadge(unread: number): void {
  const language = useLanguage((s) => s.language);
  useEffect(() => {
    if (!isTauri()) return;
    const tooltip = unread > 0 ? translate("tray.unreadCount", { count: unread }) : "Revia";
    void invoke("set_tray_tooltip", { text: tooltip }).catch((error: unknown) => console.error("Could not set the tray tooltip", error));

    const win = getCurrentWindow();
    if (!isWindows) {
      void win.setBadgeCount(unread > 0 ? unread : undefined).catch((error: unknown) => console.error("Could not set the badge", error));
      return;
    }
    const show = unread > 0;
    if (show === badgeShown) return;
    badgeShown = show;
    const apply = show
      ? (badgeImage ??= Image.new(badgePixels(), BADGE_SIZE, BADGE_SIZE)).then((image) => win.setOverlayIcon(image))
      : win.setOverlayIcon(undefined);
    void apply.catch((error: unknown) => console.error("Could not set the taskbar badge", error));
  }, [unread, language]);
}

/** Tasks showing taskbar progress, by id; the newest one is shown. */
const progressTasks = new Map<number, number | null>();
let nextTaskId = 0;

function showProgress(): void {
  if (!isTauri()) return;
  const values = [...progressTasks.values()];
  const latest = values[values.length - 1];
  const state =
    latest === undefined
      ? { status: ProgressBarStatus.None }
      : latest === null
        ? { status: ProgressBarStatus.Indeterminate }
        : { status: ProgressBarStatus.Normal, progress: Math.round(latest * 100) };
  void getCurrentWindow()
    .setProgressBar(state)
    .catch((error: unknown) => console.error("Could not set the taskbar progress", error));
}

/**
 * Starts a progress bar on the taskbar button. Call `update` with a fraction from 0 to 1,
 * or null when the amount is unknown, and `done` when the task ends either way.
 */
export function startTaskbarProgress(fraction: number | null = null): { update: (fraction: number | null) => void; done: () => void } {
  const id = nextTaskId++;
  progressTasks.set(id, fraction);
  showProgress();
  return {
    update: (value) => {
      if (!progressTasks.has(id)) return;
      progressTasks.set(id, value);
      showProgress();
    },
    done: () => {
      if (progressTasks.delete(id)) showProgress();
    },
  };
}

/** Shows an indeterminate taskbar progress bar while `task` runs. */
export function withTaskbarProgress<T>(task: Promise<T>): Promise<T> {
  const progress = startTaskbarProgress();
  return task.finally(progress.done);
}

/** Flashes the taskbar button once when something new arrives while the window is in the background. */
export function requestAttention(): void {
  if (!isTauri() || document.hasFocus()) return;
  void getCurrentWindow()
    .requestUserAttention(UserAttentionType.Informational)
    .catch((error: unknown) => console.error("Could not request attention", error));
}
