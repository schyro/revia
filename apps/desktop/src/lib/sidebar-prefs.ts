import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/*
 * Per-device sidebar layout: width, hidden state and which sections are collapsed. UI
 * state, not shared team data, so it lives in localStorage like the appearance prefs.
 */

export const SIDEBAR_DEFAULT_WIDTH = 256;
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 420;

export type SidebarSection = "favorites" | "pages" | "templates";

const STORAGE_KEY = "revia-sidebar";

const isMac = /mac/i.test(navigator.platform);
/** Shortcut that toggles the sidebar, for tooltips. */
export const sidebarToggleHint = isMac ? "⌘\\" : "Ctrl+\\";

/** True for the sidebar toggle shortcut: Ctrl+\ (Cmd+\ on macOS). */
export function isSidebarToggleKey(event: KeyboardEvent): boolean {
  return (isMac ? event.metaKey : event.ctrlKey) && !event.altKey && !event.shiftKey && event.key === "\\";
}

type SidebarPrefsState = {
  width: number;
  hidden: boolean;
  collapsed: Record<SidebarSection, boolean>;
  setWidth: (width: number) => void;
  resetWidth: () => void;
  setHidden: (hidden: boolean) => void;
  toggleHidden: () => void;
  setCollapsed: (section: SidebarSection, collapsed: boolean) => void;
  toggleCollapsed: (section: SidebarSection) => void;
};

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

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
      // Not persisted; the preference still applies for this session.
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

export const useSidebarPrefs = create<SidebarPrefsState>()(
  persist(
    (set) => ({
      width: SIDEBAR_DEFAULT_WIDTH,
      hidden: false,
      collapsed: { favorites: false, pages: false, templates: false },
      setWidth: (width) => set({ width: clampSidebarWidth(width) }),
      resetWidth: () => set({ width: SIDEBAR_DEFAULT_WIDTH }),
      setHidden: (hidden) => set({ hidden }),
      toggleHidden: () => set((s) => ({ hidden: !s.hidden })),
      setCollapsed: (section, collapsed) => set((s) => ({ collapsed: { ...s.collapsed, [section]: collapsed } })),
      toggleCollapsed: (section) => set((s) => ({ collapsed: { ...s.collapsed, [section]: !s.collapsed[section] } })),
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      storage: safeStorage,
      partialize: ({ width, hidden, collapsed }) => ({ width, hidden, collapsed }),
      // Values written by another version or edited by hand must not break the layout.
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as { width?: unknown; hidden?: unknown; collapsed?: Partial<Record<SidebarSection, unknown>> };
        return {
          ...current,
          width: typeof stored.width === "number" ? clampSidebarWidth(stored.width) : current.width,
          hidden: typeof stored.hidden === "boolean" ? stored.hidden : current.hidden,
          collapsed: {
            favorites: typeof stored.collapsed?.favorites === "boolean" ? stored.collapsed.favorites : current.collapsed.favorites,
            pages: typeof stored.collapsed?.pages === "boolean" ? stored.collapsed.pages : current.collapsed.pages,
            templates: typeof stored.collapsed?.templates === "boolean" ? stored.collapsed.templates : current.collapsed.templates,
          },
        };
      },
    },
  ),
);
