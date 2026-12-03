import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { pruneFavorites, readPages, visibleFavorites, type PageMeta } from "@revia/core";
import { useSession } from "./session";
import { usePages, workspaceDoc } from "./workspace";

/*
 * Personal favorites: page ids the user pinned in the sidebar, per workspace scope (a
 * teamspace's repo id, or "local"). Per user and device, so they live in localStorage and
 * never in the shared Yjs docs. The order is the order they were added.
 */

const STORAGE_KEY = "revia-favorites";
const EMPTY: readonly string[] = [];

type FavoritesState = {
  byScope: Record<string, readonly string[]>;
  /** Flips a page; `pages` are the workspace's pages, used to drop ids of pages that were purged. */
  toggle: (scope: string, pageId: string, pages: readonly PageMeta[]) => void;
};

/** localStorage that never throws: the app must work when storage is blocked or full. */
const safeStorage = createJSONStorage(() => ({
  getItem: (name: string) => {
    try {
      return localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name: string, value: string) => {
    try {
      localStorage.setItem(name, value);
    } catch {
      // Not persisted; the favorites still apply for this session.
    }
  },
  removeItem: (name: string) => {
    try {
      localStorage.removeItem(name);
    } catch {
      // Nothing to remove.
    }
  },
}));

const useFavoritesStore = create<FavoritesState>()(
  persist(
    (set) => ({
      byScope: {},
      toggle: (scope, pageId, pages) =>
        set((s) => {
          const current = pruneFavorites(pages, s.byScope[scope] ?? EMPTY);
          const next = current.includes(pageId) ? current.filter((id) => id !== pageId) : [...current, pageId];
          return { byScope: { ...s.byScope, [scope]: next } };
        }),
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      storage: safeStorage,
      partialize: ({ byScope }) => ({ byScope }),
      // Values written by another version or edited by hand must not break the sidebar.
      merge: (persisted, current) => {
        const stored = (persisted as { byScope?: unknown } | undefined)?.byScope;
        const byScope: Record<string, readonly string[]> = {};
        if (stored && typeof stored === "object") {
          for (const [scope, ids] of Object.entries(stored)) {
            if (Array.isArray(ids)) byScope[scope] = [...new Set(ids.filter((id): id is string => typeof id === "string"))];
          }
        }
        return { ...current, byScope };
      },
    },
  ),
);

function useScope(): string {
  return useSession((s) => (s.activeRepoId === null ? "local" : String(s.activeRepoId)));
}

/** Whether a page is a favorite in the active workspace, and a function that flips it. */
export function useFavorite(pageId: string): [boolean, () => void] {
  const scope = useScope();
  const favorite = useFavoritesStore((s) => (s.byScope[scope] ?? EMPTY).includes(pageId));
  const toggle = useFavoritesStore((s) => s.toggle);
  const pages = usePages();
  return [favorite, () => toggle(scope, pageId, pages)];
}

/** Flips a page outside React rendering (keyboard shortcuts). */
export function toggleFavoritePage(pageId: string): void {
  const { activeRepoId } = useSession.getState();
  useFavoritesStore.getState().toggle(activeRepoId === null ? "local" : String(activeRepoId), pageId, readPages(workspaceDoc));
}

/**
 * Favorite pages of the active workspace that can be opened, in the order they were added.
 * Ids of purged pages are dropped from storage the next time a favorite is toggled; they
 * are not pruned on load, because the pages may not have synced yet.
 */
export function useFavoritePages(): PageMeta[] {
  const scope = useScope();
  const ids = useFavoritesStore((s) => s.byScope[scope] ?? EMPTY);
  return visibleFavorites(usePages(), ids);
}
