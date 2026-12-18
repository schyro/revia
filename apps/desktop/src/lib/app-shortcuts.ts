import { useEffect, useRef } from "react";
import { useNavigate, useParams, useRouter } from "@tanstack/react-router";
import { createPage, readPages, trashedTreeIds } from "@revia/core";
import { currentUserId, useSession } from "./session";
import { toggleFavoritePage } from "./favorites";
import { historyStepOf, historyStepOfButton, trackHistory } from "./history-nav";
import { markCreated } from "./motion";
import { setExpanded } from "./tree-expanded";
import { undoableTree } from "./undo";
import { workspaceDoc } from "./workspace";

const isMac = /mac/i.test(navigator.platform);

type Navigate = ReturnType<typeof useNavigate>;

/** Creates a page (at the top level without a parent) and opens it, like Mod+N. */
export function createPageAndOpen(navigate: Navigate, parentId: string | null = null): void {
  const id = markCreated(undoableTree(() => createPage(workspaceDoc, { parentId, kind: "page", createdBy: currentUserId() })));
  if (parentId) setExpanded(parentId, true);
  void navigate({ to: "/p/$pageId", params: { pageId: id } });
}

/**
 * App-wide shortcuts (Ctrl, or Cmd on macOS):
 * Mod+N new page, Mod+Shift+N new subpage of the open page, Mod+Shift+I toggle the Inbox,
 * Mod+Shift+M open My tasks, Mod+Shift+F add or remove the open page to or from Favorites. None of these combinations
 * means anything inside a text field, so they also work while typing (e.g. in a page title).
 * Back and forward also answer to Alt+Left/Right, Mod+[ / Mod+] and the mouse side buttons.
 */
export function useAppShortcuts() {
  const navigate = useNavigate();
  const openId = useParams({ strict: false }).pageId ?? null;
  const { history } = useRouter();
  trackHistory(history);
  const current = useRef({ navigate, openId });
  current.current = { navigate, openId };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const step = historyStepOf(event);
      if (step) {
        event.preventDefault();
        history[step]();
        return;
      }
      if (event.isComposing || event.altKey || !(isMac ? event.metaKey : event.ctrlKey)) return;
      // Layouts without Latin letters report another character; fall back to the physical key.
      const typed = event.key.toLowerCase();
      const key = /^[a-z]$/.test(typed) ? typed : /^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase() ?? typed;
      const { navigate, openId } = current.current;

      const open = () => {
        if (!openId) return undefined;
        const all = readPages(workspaceDoc);
        const page = all.find((p) => p.id === openId);
        return page && !page.archived && !trashedTreeIds(all).has(page.id) ? { page, all } : undefined;
      };

      const create = (parentId: string | null) => createPageAndOpen(navigate, parentId);

      if (key === "n" && !event.shiftKey) {
        event.preventDefault();
        create(null);
      } else if (key === "n" && event.shiftKey) {
        event.preventDefault();
        const found = open();
        // Database rows live inside their board or table, so they and databases hold no
        // subpages; neither do whiteboards.
        const parent = found?.all.find((p) => p.id === found.page.parentId);
        const canHold = found && found.page.kind !== "database" && !found.page.whiteboard && parent?.kind !== "database";
        create(canHold ? found.page.id : null);
      } else if (key === "i" && event.shiftKey) {
        // Only exists in a signed-in teamspace, and while the sidebar is shown.
        const trigger = document.querySelector<HTMLElement>("[data-inbox-trigger]");
        if (!trigger) return;
        event.preventDefault();
        trigger.click();
      } else if (key === "m" && event.shiftKey) {
        // Only in a signed-in teamspace, like the sidebar link.
        const { activeRepoId, user } = useSession.getState();
        if (activeRepoId === null || user === null) return;
        event.preventDefault();
        void navigate({ to: "/tasks" });
      } else if (key === "f" && event.shiftKey) {
        event.preventDefault();
        const page = open()?.page;
        // The page menu offers Favorites for neither templates nor folders.
        if (page && !page.isTemplate && page.folder !== true) toggleFavoritePage(page.id);
      }
    };
    // Cancelling the side buttons keeps the webview from also navigating by itself.
    const onMouse = (event: MouseEvent) => {
      const step = historyStepOfButton(event.button);
      if (!step) return;
      event.preventDefault();
      if (event.type === "mouseup") history[step]();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onMouse);
    window.addEventListener("mouseup", onMouse);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onMouse);
      window.removeEventListener("mouseup", onMouse);
    };
  }, [history]);
}
