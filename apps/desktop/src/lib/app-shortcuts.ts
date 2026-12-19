import { useEffect } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { createPage } from "@revia/core";
import { currentUserId } from "./session";
import { matchesAction, type ActionId } from "./actions";
import { useCommandRunners } from "./commands";
import { historyStepOf, historyStepOfButton, trackHistory } from "./history-nav";
import { markCreated } from "./motion";
import { setExpanded } from "./tree-expanded";
import { undoableTree } from "./undo";
import { workspaceDoc } from "./workspace";

type Navigate = ReturnType<typeof useNavigate>;

/** Creates a page (at the top level without a parent) and opens it, like Mod+N. */
export function createPageAndOpen(navigate: Navigate, parentId: string | null = null, title?: string): void {
  const id = markCreated(undoableTree(() => createPage(workspaceDoc, { title, parentId, kind: "page", createdBy: currentUserId() })));
  if (parentId) setExpanded(parentId, true);
  void navigate({ to: "/p/$pageId", params: { pageId: id } });
}

/** Actions run by their shortcut from anywhere in the workspace. Others have listeners of their own. */
const GLOBAL_ACTIONS = ["page.new", "page.newSubpage", "inbox.toggle", "tasks.open", "page.toggleFavorite", "page.copyLink"] as const satisfies readonly ActionId[];

/**
 * App-wide shortcuts from the action registry (`actions.ts`): Mod+N new page, Mod+Shift+N new
 * subpage of the open page, Mod+Shift+I toggle the Inbox, Mod+Shift+M open My tasks, Mod+Shift+F
 * add or remove the open page to or from Favorites, Mod+Shift+C copy its link. None of these combinations means anything
 * inside a text field, so they also work while typing (e.g. in a page title).
 * Back and forward also answer to Alt+Left/Right, Mod+[ / Mod+] and the mouse side buttons.
 */
export function useAppShortcuts() {
  const { history } = useRouter();
  trackHistory(history);
  const runners = useCommandRunners();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const step = historyStepOf(event);
      if (step) {
        event.preventDefault();
        history[step]();
        return;
      }
      const id = GLOBAL_ACTIONS.find((action) => matchesAction(event, action));
      if (!id) return;
      if (runners[id]?.run() !== false) event.preventDefault();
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
  }, [history, runners]);
}
