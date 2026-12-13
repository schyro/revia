import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { MessageKey } from "./i18n";

/*
 * Per-device sidebar layout: width, hidden state and which items are visible or collapsed. UI
 * state, not shared team data, so it lives in localStorage like the appearance prefs.
 */

export const SIDEBAR_DEFAULT_WIDTH = 256;
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 420;

export type SidebarSection = "favorites" | "pages" | "templates";

export const sidebarItems = {
  home: "navigation.home",
  search: "search.title",
  meetings: "navigation.meetings",
  inbox: "navigation.inbox",
  tasks: "navigation.myTasks",
  favorites: "navigation.favorites",
  pages: "navigation.pages",
  templates: "templates.list",
  archive: "navigation.archive",
  trash: "navigation.trash",
  changelog: "navigation.changelog",
} as const satisfies Record<string, MessageKey>;

type SidebarItem = keyof typeof sidebarItems;
export const sidebarItemIds = Object.keys(sidebarItems) as SidebarItem[];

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
  hiddenItems: SidebarItem[];
  setWidth: (width: number) => void;
  resetWidth: () => void;
  setHidden: (hidden: boolean) => void;
  toggleHidden: () => void;
  setCollapsed: (section: SidebarSection, collapsed: boolean) => void;
  toggleCollapsed: (section: SidebarSection) => void;
  setItemVisible: (item: SidebarItem, visible: boolean) => void;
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
      hiddenItems: [],
      setWidth: (width) => set({ width: clampSidebarWidth(width) }),
      resetWidth: () => set({ width: SIDEBAR_DEFAULT_WIDTH }),
      setHidden: (hidden) => set({ hidden }),
      toggleHidden: () => set((s) => ({ hidden: !s.hidden })),
      setCollapsed: (section, collapsed) => set((s) => ({ collapsed: { ...s.collapsed, [section]: collapsed } })),
      toggleCollapsed: (section) => set((s) => ({ collapsed: { ...s.collapsed, [section]: !s.collapsed[section] } })),
      setItemVisible: (item, visible) => set((s) => {
        if (s.hiddenItems.includes(item) === !visible) return s;
        return { hiddenItems: visible ? s.hiddenItems.filter((id) => id !== item) : [...s.hiddenItems, item] };
      }),
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      storage: safeStorage,
      partialize: ({ width, hidden, collapsed, hiddenItems }) => ({ width, hidden, collapsed, hiddenItems }),
      // Values written by another version or edited by hand must not break the layout.
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as {
          width?: unknown;
          hidden?: unknown;
          collapsed?: Partial<Record<SidebarSection, unknown>>;
          hiddenItems?: unknown;
        };
        const hiddenItems = Array.isArray(stored.hiddenItems) ? stored.hiddenItems : [];
        return {
          ...current,
          width: typeof stored.width === "number" ? clampSidebarWidth(stored.width) : current.width,
          hidden: typeof stored.hidden === "boolean" ? stored.hidden : current.hidden,
          hiddenItems: sidebarItemIds.filter((item) => hiddenItems.includes(item)),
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
