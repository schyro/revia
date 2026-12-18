import { useNavigate } from "@tanstack/react-router";
import { createPage } from "@revia/core";
import { createDatabase } from "./database";
import { markCreated } from "./motion";
import { currentUserId } from "./session";
import { useSidebarPrefs } from "./sidebar-prefs";
import { instantiate } from "./templates";
import { setExpanded } from "./tree-expanded";
import { undoableTree } from "./undo";
import { workspaceDoc } from "./workspace";
import { useTranslation } from "./i18n";
import { showError } from "./toast";

/** Creating top-level workspace items, shared by the sidebar and Home. */
export function useCreateActions() {
  const t = useTranslation();
  const navigate = useNavigate();
  const open = (id: string) => void navigate({ to: "/p/$pageId", params: { pageId: id } });

  return {
    newPage: () => open(markCreated(undoableTree(() => createPage(workspaceDoc, { parentId: null, kind: "page", createdBy: currentUserId() })))),
    newBoard: () => open(markCreated(undoableTree(createDatabase))),
    newTable: () => open(markCreated(undoableTree(() => createDatabase("empty")))),
    /** Whiteboards exist only in the device workspace until their canvas can sync. */
    newWhiteboard: () =>
      open(
        markCreated(
          undoableTree(() =>
            createPage(workspaceDoc, { title: "", parentId: null, kind: "page", whiteboard: true, createdBy: currentUserId() }),
          ),
        ),
      ),
    /** Reveal the folder in the page tree, or open its folder view when the tree is hidden. */
    newFolder: () => {
      const id = markCreated(
        undoableTree(() =>
          createPage(workspaceDoc, { title: t("pages.newFolder"), parentId: null, kind: "page", folder: true, createdBy: currentUserId() }),
        ),
      );
      setExpanded(id, true);
      const prefs = useSidebarPrefs.getState();
      if (prefs.hiddenItems.includes("pages")) {
        open(id);
        return;
      }
      prefs.setCollapsed("pages", false);
      prefs.setHidden(false);
    },
    newFromTemplate: (templateId: string) => {
      // The pages are created before `instantiate` first awaits, so they are recorded.
      void undoableTree(() => instantiate(templateId, { kind: "page" }))
        .then((id) => open(markCreated(id)))
        .catch((error: unknown) => {
          console.error("Could not create a page from the template", error);
          showError(t("toast.templateFailed"));
        });
    },
  };
}
