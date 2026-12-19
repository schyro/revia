import { useRef } from "react";
import { useNavigate, useParams, useRouter } from "@tanstack/react-router";
import { readPages, trashedTreeIds } from "@revia/core";
import type { ActionId } from "./actions";
import { modeOf, resolveTheme, useAppearance } from "./appearance";
import { useCreateActions } from "./create-actions";
import { toggleFavoritePage } from "./favorites";
import { copyPageLink } from "./page-link";
import { useSession } from "./session";
import { useSidebarPrefs } from "./sidebar-prefs";
import { isLocalWorkspace, workspaceDoc } from "./workspace";
import { createPageAndOpen } from "./app-shortcuts";
import { openAppSettings } from "../components/settings/AppSettings";
import { openChangelog } from "../components/ChangelogDialog";
import { openShortcutList } from "../components/ShortcutList";

/**
 * How an action runs. `available` says whether it applies right now (the palette hides it
 * otherwise); `run` returns false when it did nothing, so a shortcut leaves the key alone.
 */
export type CommandRunner = { run: () => boolean | void; available?: () => boolean };

export type CommandRunners = Partial<Record<ActionId, CommandRunner>>;

/** The open page, unless it is archived or in the Trash. */
function openPageOf(openId: string | null) {
  if (!openId) return undefined;
  const all = readPages(workspaceDoc);
  const page = all.find((p) => p.id === openId);
  return page && !page.archived && !trashedTreeIds(all).has(page.id) ? { page, all } : undefined;
}

/** The open page when it can hold subpages: not a database, a whiteboard or a database row. */
function subpageParent(openId: string | null) {
  const found = openPageOf(openId);
  if (!found) return null;
  const parent = found.all.find((p) => p.id === found.page.parentId);
  return found.page.kind !== "database" && !found.page.whiteboard && parent?.kind !== "database" ? found.page.id : null;
}

/** The open page when it can be a favorite; the page menu offers it for neither templates nor folders. */
function favoriteCandidate(openId: string | null) {
  const page = openPageOf(openId)?.page;
  return page && !page.isTemplate && page.folder !== true ? page : null;
}

const signedIn = () => {
  const { activeRepoId, user } = useSession.getState();
  return activeRepoId !== null && user !== null;
};

const inboxTrigger = () => document.querySelector<HTMLElement>("[data-inbox-trigger]");

/**
 * The runners of the app's actions, for the shortcut handler and the command palette. The
 * returned object is stable; each runner reads the current route when it runs.
 */
export function useCommandRunners(): CommandRunners {
  const navigate = useNavigate();
  const openId = useParams({ strict: false }).pageId ?? null;
  const { history } = useRouter();
  const create = useCreateActions();
  const current = useRef({ navigate, openId, create });
  current.current = { navigate, openId, create };

  const runners = useRef<CommandRunners | null>(null);
  if (!runners.current) {
    const go = (to: "/" | "/meetings" | "/archive" | "/trash" | "/tasks") => () => void current.current.navigate({ to });
    runners.current = {
      "shortcuts.show": { run: () => openShortcutList() },
      "settings.open": { run: () => openAppSettings() },
      "sidebar.toggle": { run: () => useSidebarPrefs.getState().toggleHidden() },
      "theme.toggle": {
        run: () => {
          const { theme, setTheme } = useAppearance.getState();
          const systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
          setTheme(modeOf(resolveTheme(theme, systemDark)) === "dark" ? "daylight" : "midnight");
        },
      },
      "page.toggleFavorite": {
        available: () => favoriteCandidate(current.current.openId) !== null,
        run: () => {
          const page = favoriteCandidate(current.current.openId);
          if (page) toggleFavoritePage(page.id);
          // The key is still taken, so the webview never acts on it.
          return true;
        },
      },
      "page.copyLink": {
        available: () => !isLocalWorkspace() && openPageOf(current.current.openId) !== undefined,
        run: () => {
          const page = openPageOf(current.current.openId)?.page;
          if (page) copyPageLink(page.id);
          // Taken either way: in a webview the key would open the developer tools.
          return true;
        },
      },
      "page.new": { run: () => createPageAndOpen(current.current.navigate) },
      "page.newSubpage": {
        available: () => subpageParent(current.current.openId) !== null,
        // From the keyboard it falls back to a top-level page, like Mod+N.
        run: () => createPageAndOpen(current.current.navigate, subpageParent(current.current.openId)),
      },
      "board.new": { run: () => current.current.create.newBoard() },
      "table.new": { run: () => current.current.create.newTable() },
      "whiteboard.new": { available: isLocalWorkspace, run: () => current.current.create.newWhiteboard() },
      "folder.new": { run: () => current.current.create.newFolder() },
      "nav.back": { available: () => history.canGoBack(), run: () => history.back() },
      "nav.forward": { run: () => history.forward() },
      "nav.home": { run: go("/") },
      // Only exists in a signed-in teamspace, and while the sidebar shows it.
      "inbox.toggle": {
        available: () => inboxTrigger() !== null,
        run: () => {
          const trigger = inboxTrigger();
          if (!trigger) return false;
          trigger.click();
        },
      },
      // Only in a signed-in teamspace, like the sidebar link.
      "tasks.open": { available: signedIn, run: () => (signedIn() ? go("/tasks")() : false) },
      "nav.meetings": { run: go("/meetings") },
      "nav.archive": { run: go("/archive") },
      "nav.trash": { run: go("/trash") },
      "changelog.open": { run: () => openChangelog() },
    };
  }
  return runners.current;
}
