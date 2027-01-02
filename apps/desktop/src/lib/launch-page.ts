import { useEffect, useLayoutEffect, useState } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { create } from "zustand";
import { inactiveTreeIds, readPages, type PageMeta } from "@revia/core";
import { indexScope } from "./search-index";
import { workspaceDoc } from "./workspace";

/*
 * Where the app starts: the page that was open last, or Home. The last place is kept per
 * workspace on this device. A restart that installs an update always returns to it.
 */

export type LaunchPage = "last" | "home";

const SETTING_KEY = "revia-launch-page";
const RESUME_KEY = "revia-resume-after-update";
const lastPlaceKey = (scope: string) => `revia:last-place:${scope}`;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage may be unavailable; the app then starts on Home.
  }
}

type LaunchPrefs = { launchPage: LaunchPage; setLaunchPage: (value: LaunchPage) => void };

export const useLaunchPrefs = create<LaunchPrefs>()((set) => ({
  launchPage: read(SETTING_KEY) === "home" ? "home" : "last",
  setLaunchPage: (launchPage) => {
    write(SETTING_KEY, launchPage);
    set({ launchPage });
  },
}));

/** Makes the next start return to the open page whatever the setting; `false` takes it back. */
export function resumeAfterUpdate(resume: boolean): void {
  write(RESUME_KEY, resume ? "true" : null);
}

const FIXED_PLACES = new Set(["/tasks", "/meetings", "/archive", "/trash"]);

/** The path to start on, or null for Home: also when the page is gone, archived or in the Trash. */
export function launchTarget(saved: string | null, pages: PageMeta[]): string | null {
  if (!saved) return null;
  if (FIXED_PLACES.has(saved)) return saved;
  const id = /^\/p\/([A-Za-z0-9_-]+)$/.exec(saved)?.[1];
  if (!id || !pages.some((page) => page.id === id) || inactiveTreeIds(pages).has(id)) return null;
  return saved;
}

/** Only the first workspace of a run resumes; switching teamspaces later opens Home. */
let launched = false;

/**
 * Opens the last place when the app starts, and remembers the open one from then on. Returns
 * false until the starting place is known, so Home does not show before it.
 */
export function useLaunchPage(ready: boolean): boolean {
  const router = useRouter();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [settled, setSettled] = useState(launched);

  useLayoutEffect(() => {
    if (!ready || settled) return;
    if (!launched) {
      launched = true;
      const resume = read(RESUME_KEY) === "true" || useLaunchPrefs.getState().launchPage === "last";
      write(RESUME_KEY, null);
      // A link or notification that started the app has already chosen a page.
      const { pathname: start, state } = router.history.location;
      const untouched = start === "/" && state.__TSR_index === 0;
      const target = resume && untouched ? launchTarget(read(lastPlaceKey(indexScope())), readPages(workspaceDoc)) : null;
      if (target) router.history.replace(target);
    }
    setSettled(true);
  }, [ready, settled, router]);

  useEffect(() => {
    if (ready && settled) write(lastPlaceKey(indexScope()), pathname);
  }, [ready, settled, pathname]);

  return settled;
}
