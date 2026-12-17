import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { startTaskbarProgress } from "./taskbar";

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

export type AvailableUpdate = {
  version: string;
  notes: string | undefined;
  /** Downloads and installs the update, then restarts the app. */
  install: (onProgress?: (fraction: number | null) => void) => Promise<void>;
};

/** True in installed release builds, the only place the updater plugin is configured. */
export const updatesSupported = isTauri() && !import.meta.env.DEV;

/**
 * Asks the release endpoint for a newer version. Only release builds have the
 * updater configured (CI passes `plugins.updater` to `tauri build`); elsewhere the
 * plugin is not registered and this returns null. Also returns null when the check
 * succeeded and there is no update; throws when the check itself fails.
 */
export async function findUpdate(): Promise<AvailableUpdate | null> {
  if (!updatesSupported) return null;
  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check();
  if (!update) return null;
  return {
    version: update.version,
    notes: update.body,
    install: async (onProgress) => {
      let total = 0;
      let done = 0;
      const progress = startTaskbarProgress();
      try {
        await update.downloadAndInstall((event) => {
          if (event.event === "Started") total = event.data.contentLength ?? 0;
          if (event.event === "Progress") done += event.data.chunkLength;
          const fraction = total > 0 ? done / total : null;
          progress.update(fraction);
          onProgress?.(fraction);
        });
      } finally {
        progress.done();
      }
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    },
  };
}

/** Like `findUpdate`, but logs a failed check and returns null instead of throwing. */
export async function checkForUpdate(): Promise<AvailableUpdate | null> {
  try {
    return await findUpdate();
  } catch (error) {
    console.warn("Update check failed", error);
    return null;
  }
}

const CHECK_REQUEST_EVENT = "revia:check-for-updates";
let checkRequested = false;

/** Asks the About settings to check for updates as soon as they are shown (the tray's item). */
export function requestUpdateCheck(): void {
  checkRequested = true;
  window.dispatchEvent(new Event(CHECK_REQUEST_EVENT));
}

/**
 * Runs `check` for a pending `requestUpdateCheck`, now (the request came before mounting)
 * and for each later request while mounted.
 */
export function useUpdateCheckRequests(check: () => void): void {
  const latest = useRef(check);
  latest.current = check;
  useEffect(() => {
    const run = () => {
      if (!checkRequested) return;
      checkRequested = false;
      latest.current();
    };
    run();
    window.addEventListener(CHECK_REQUEST_EVENT, run);
    return () => window.removeEventListener(CHECK_REQUEST_EVENT, run);
  }, []);
}

/** Versions the banner has already shown, and whether the launch check has finished. */
const shownVersions = new Set<string>();
let launchCheckDone = false;

/**
 * The newest available update, checked at start and every few hours. `fresh` is true for an
 * update found after launch that was not shown before, so the banner can announce it with
 * motion; one found at launch, or shown again after a remount, appears in place.
 */
export function useAvailableUpdate(): { update: AvailableUpdate; fresh: boolean } | null {
  const [found, setFound] = useState<{ update: AvailableUpdate; fresh: boolean } | null>(null);
  useEffect(() => {
    let active = true;
    const run = () =>
      void checkForUpdate().then((update) => {
        const fresh = launchCheckDone && !!update && !shownVersions.has(update.version);
        launchCheckDone = true;
        if (!active || !update) return;
        shownVersions.add(update.version);
        setFound({ update, fresh });
      });
    run();
    const timer = window.setInterval(run, CHECK_EVERY_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);
  return found;
}
