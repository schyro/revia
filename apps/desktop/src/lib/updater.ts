import { useEffect, useRef } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Update } from "@tauri-apps/plugin-updater";
import { create } from "zustand";
import { resumeAfterUpdate } from "./launch-page";
import { flushLocal } from "./persistence/attach";
import { startTaskbarProgress } from "./taskbar";

/*
 * App updates. With automatic updates on (the default), a new version downloads in the
 * background and is installed when the user restarts from the banner or quits. With them off,
 * nothing is downloaded or installed until the user asks, so a version can be kept.
 */

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const FLUSH_TIMEOUT_MS = 2000;
const AUTO_KEY = "revia-auto-update";

/** True in installed release builds, the only place the updater plugin is configured. */
export const updatesSupported = isTauri() && !import.meta.env.DEV;

export type UpdateState = {
  version: string;
  /** `ready` means downloaded: a restart or quitting installs it. */
  phase: "available" | "downloading" | "ready" | "installing";
  /** Download progress from 0 to 1, or null while the size is unknown. */
  progress: number | null;
  /** The last download or install the user asked for failed. */
  failed: boolean;
  /** Turned up while the app was in use, so the banner may announce it with motion. */
  fresh: boolean;
};

type UpdaterStore = {
  auto: boolean;
  update: UpdateState | null;
};

function readAuto(): boolean {
  try {
    return localStorage.getItem(AUTO_KEY) !== "false";
  } catch {
    return true;
  }
}

export const useUpdater = create<UpdaterStore>()(() => ({ auto: readAuto(), update: null }));

/** The plugin's handle of `update` in the store. It holds the downloaded installer. */
let handle: Update | null = null;
let download: Promise<void> | null = null;

function patch(values: Partial<UpdateState>): void {
  useUpdater.setState(({ update }) => ({ update: update && { ...update, ...values } }));
}

export function setAutoUpdate(auto: boolean): void {
  try {
    localStorage.setItem(AUTO_KEY, String(auto));
  } catch {
    // Not persisted; the setting still applies for this session.
  }
  useUpdater.setState({ auto });
  if (auto) downloadInBackground();
}

/** Downloads the found update once; a call during a download joins it. */
function ensureDownloaded(): Promise<void> {
  const target = handle;
  if (!target) return Promise.reject(new Error("No update to download"));
  if (useUpdater.getState().update?.phase === "ready") return Promise.resolve();
  download ??= (async () => {
    let total = 0;
    let done = 0;
    patch({ phase: "downloading", progress: null, failed: false });
    try {
      await target.download((event) => {
        if (event.event === "Started") total = event.data.contentLength ?? 0;
        if (event.event === "Progress") done += event.data.chunkLength;
        patch({ progress: total > 0 ? Math.min(1, done / total) : null });
      });
      patch({ phase: "ready", progress: null });
    } catch (error) {
      patch({ phase: "available", progress: null });
      throw error;
    } finally {
      download = null;
    }
  })();
  return download;
}

/** A failed background download is only logged; the next check tries again. */
function downloadInBackground(): void {
  if (useUpdater.getState().update?.phase !== "available") return;
  patch({ fresh: true });
  ensureDownloaded().catch((error: unknown) => console.warn("Update download failed", error));
}

let launchCheckDone = false;

/**
 * Asks the release endpoint for a newer version and returns whether there is one. Only
 * release builds have the updater configured (CI passes `plugins.updater` to `tauri build`);
 * elsewhere the plugin is not registered and this returns false. Throws when the check fails.
 */
export async function checkForUpdate(): Promise<boolean> {
  if (!updatesSupported) return false;
  const { check } = await import("@tauri-apps/plugin-updater");
  const found = await check();
  const { update: current, auto } = useUpdater.getState();
  const fresh = launchCheckDone;
  launchCheckDone = true;
  if (!found) return current !== null;

  const busy = current?.phase === "downloading" || current?.phase === "installing";
  if (current && (busy || current.version === found.version)) {
    void found.close().catch(() => undefined);
  } else {
    void handle?.close().catch(() => undefined);
    handle = found;
    useUpdater.setState({ update: { version: found.version, phase: "available", progress: null, failed: false, fresh } });
  }
  if (auto) downloadInBackground();
  return true;
}

/** An AI agent's tool call starts the app when it is closed; that must not happen while files are replaced. */
async function holdMcpBridge(): Promise<void> {
  await invoke("mcp_hold").catch((error: unknown) => console.warn("Could not hold the MCP bridge", error));
}

/** Installs the update and restarts the app, downloading it first when needed. */
export async function installAndRestart(): Promise<void> {
  const progress = startTaskbarProgress();
  const stop = useUpdater.subscribe(({ update }) => progress.update(update?.progress ?? null));
  try {
    patch({ failed: false });
    await ensureDownloaded();
    patch({ phase: "installing" });
    resumeAfterUpdate(true);
    // On Windows the installer ends this process, so pending writes must be saved before.
    if (!(await flushLocal(FLUSH_TIMEOUT_MS))) console.error("Updating with local writes still pending");
    await holdMcpBridge();
    await handle!.install({ restartAfterInstall: true });
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
  } catch (error) {
    console.error("Update failed", error);
    resumeAfterUpdate(false);
    if (useUpdater.getState().update?.phase === "installing") patch({ phase: "ready" });
    patch({ failed: true });
  } finally {
    stop();
    progress.done();
  }
}

/**
 * Installs a downloaded update while the app quits, without starting it again. Call it once
 * pending writes are saved: on Windows this ends the process. Never throws.
 */
export async function installOnQuit(): Promise<void> {
  const { auto, update } = useUpdater.getState();
  if (!auto || update?.phase !== "ready" || !handle) return;
  try {
    await holdMcpBridge();
    await handle.install({ restartAfterInstall: false });
  } catch (error) {
    console.error("Could not install the update on quit", error);
  }
}

/** Checks at start and every few hours while mounted. */
export function useUpdateChecks(): void {
  useEffect(() => {
    const run = () => void checkForUpdate().catch((error: unknown) => console.warn("Update check failed", error));
    run();
    const timer = window.setInterval(run, CHECK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, []);
}

/** The banner was shown; it must not announce the same update again after a remount. */
export function markUpdateSeen(): void {
  patch({ fresh: false });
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
