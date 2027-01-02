import { useState, type ReactNode } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Archive, Copy, FileDown, FileUp, FolderPlus, LayoutTemplate, Link, Pencil, Star, Trash2 } from "lucide-react";
import { createPage, docName, hasSubpages, type PageMeta } from "@revia/core";
import { isLocalWorkspace, workspaceDoc } from "../lib/workspace";
import { currentUserId } from "../lib/session";
import { useFavorite } from "../lib/favorites";
import { duplicatePage, duplicateRow, saveAsTemplate } from "../lib/templates";
import { archiveRow } from "../lib/database";
import { copyPageLink } from "../lib/page-link";
import { acquireDoc } from "../lib/docs";
import { setExpanded } from "../lib/tree-expanded";
import { undoableRows, undoableTree } from "../lib/undo";
import { archivePage, moveToTrash } from "../lib/trash";
import { showError } from "../lib/toast";
import { exitItem, markCreated } from "../lib/motion";
import { useTranslation } from "../lib/i18n";
import { actionHint } from "../lib/actions";
import { Dialog, PrimaryButton, SecondaryButton } from "./ui/Dialog";
import { MenuItem, MenuSeparator } from "./ui/Popover";
import { ExportDialog, useImportPicker } from "./TransferDialogs";

/**
 * The actions of one page, shared by its tree row and the page header. Render `items` inside
 * a Popover and `dialogs` outside it, so they stay open after the menu closes.
 */
export function usePageMenu(page: PageMeta, pages: PageMeta[], { onRename }: { onRename?: () => void } = {}) {
  const t = useTranslation();
  const navigate = useNavigate();
  const openId = useParams({ strict: false }).pageId;
  const [askDuplicate, setAskDuplicate] = useState(false);
  const [exporting, setExporting] = useState(false);
  const importPicker = useImportPicker();
  const [favorite, toggleFavorite] = useFavorite(page.id);

  const isFolder = page.folder === true;
  const isWhiteboard = page.whiteboard === true;
  // A database row (or row template) is opened as a page too, but its database owns it.
  const databaseId = pages.find((p) => p.id === page.parentId && p.kind === "database")?.id ?? null;
  const holdsPages = page.kind !== "database" && !isWhiteboard && databaseId === null;

  const open = (id: string) => navigate({ to: "/p/$pageId", params: { pageId: id } });

  const addFolder = () => {
    markCreated(
      undoableTree(() =>
        createPage(workspaceDoc, { title: t("pages.newFolder"), parentId: page.id, kind: "page", folder: true, createdBy: currentUserId() }),
      ),
    );
    setExpanded(page.id, true);
  };

  /** Runs `action` with the database doc of a row. */
  const withDatabase = async (id: string, action: (doc: ReturnType<typeof acquireDoc>["doc"]) => unknown) => {
    const database = acquireDoc(docName.database(id));
    try {
      await database.ready;
      await action(database.doc);
    } finally {
      database.release();
    }
  };

  // Leaves the page that is about to go, then removes it (its row or card closes first).
  const remove = (commit: () => void) => {
    if (openId === page.id) void (databaseId ? open(databaseId) : navigate({ to: "/" }));
    exitItem(page.id, commit);
  };

  const archive = () => {
    if (databaseId === null) return remove(() => archivePage(page.id));
    void withDatabase(databaseId, (doc) => remove(() => archiveRow(databaseId, doc, page.id))).catch((error: unknown) => {
      console.error("Could not archive the row", error);
      showError(t("toast.archiveFailed"));
    });
  };

  const trash = () => remove(() => moveToTrash(page.id));

  const saveTemplate = () => {
    void saveAsTemplate(page.id)
      .then(open)
      .catch((error: unknown) => {
        console.error("Could not save the template", error);
        showError(t("toast.saveTemplateFailed"));
      });
  };

  const duplicate = (includeSubpages: boolean) => {
    setAskDuplicate(false);
    void duplicatePage(page.id, { includeSubpages })
      .then((id) => open(markCreated(id)))
      .catch((error: unknown) => {
        console.error("Could not duplicate the page", error);
        showError(t("toast.duplicateFailed"));
      });
  };

  // A row is copied with its values. A page asks about sub-pages only when there are some.
  const startDuplicate = () => {
    if (databaseId === null) return hasSubpages(pages, page.id) ? setAskDuplicate(true) : duplicate(false);
    void withDatabase(databaseId, async (doc) => {
      const id = await undoableRows(databaseId, doc, () => duplicateRow(databaseId, doc, page.id));
      await open(markCreated(id));
    }).catch((error: unknown) => {
      console.error("Could not duplicate the row", error);
      showError(t("toast.duplicateFailed"));
    });
  };

  const items = (close: () => void): ReactNode => {
    const run = (action: () => void) => () => {
      close();
      action();
    };
    return (
      <>
        {onRename && (
          <MenuItem onClick={run(onRename)} shortcut={actionHint("tree.rename")}>
            <Pencil className="size-3.5 text-muted" /> {t("common.rename")}
          </MenuItem>
        )}
        {holdsPages && (
          <MenuItem onClick={run(addFolder)}>
            <FolderPlus className="size-3.5 text-muted" /> {t("pages.newFolderInside")}
          </MenuItem>
        )}
        {!(databaseId !== null && page.isTemplate) && (
          <MenuItem onClick={run(startDuplicate)}>
            <Copy className="size-3.5 text-muted" /> {t("common.duplicate")}
          </MenuItem>
        )}
        {!isLocalWorkspace() && (
          <MenuItem onClick={run(() => copyPageLink(page.id))} shortcut={openId === page.id ? actionHint("page.copyLink") : undefined}>
            <Link className="size-3.5 text-muted" /> {t("pages.copyLink")}
          </MenuItem>
        )}
        {!page.isTemplate && !isFolder && (
          // Mod+Shift+F acts on the open page only.
          <MenuItem onClick={run(toggleFavorite)} shortcut={openId === page.id ? actionHint("page.toggleFavorite") : undefined}>
            <Star className={`size-3.5 ${favorite ? "fill-current" : ""} text-muted`} />{" "}
            {favorite ? t("pages.removeFavorite") : t("pages.addFavorite")}
          </MenuItem>
        )}
        {!page.isTemplate && !isFolder && databaseId === null && (
          <MenuItem onClick={run(saveTemplate)}>
            <LayoutTemplate className="size-3.5 text-muted" /> {t("templates.save")}
          </MenuItem>
        )}
        {!isWhiteboard && <MenuSeparator />}
        {!isWhiteboard && (
          <MenuItem onClick={run(() => setExporting(true))}>
            <FileDown className="size-3.5 text-muted" /> {t("transfer.exportMenu")}
          </MenuItem>
        )}
        {holdsPages && (
          <MenuItem onClick={run(() => importPicker.pick(page.id))}>
            <FileUp className="size-3.5 text-muted" /> {t("transfer.importInto")}
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem onClick={run(archive)}>
          <Archive className="size-3.5 text-muted" /> {t(databaseId === null ? "pages.archive" : "database.row.archive")}
        </MenuItem>
        {/* Delete acts on the focused tree row, which only the tree's menu belongs to. */}
        <MenuItem danger onClick={run(trash)} shortcut={onRename ? actionHint("tree.trash") : undefined}>
          <Trash2 className="size-3.5" /> {t("trash.move")}
        </MenuItem>
      </>
    );
  };

  const dialogs = (
    <>
      <Dialog open={askDuplicate} onClose={() => setAskDuplicate(false)} title={t("pages.duplicate")}>
        <p className="text-[13.5px] text-muted">
          {t("pages.duplicateChildrenPrompt", { name: page.title || t(isFolder ? "pages.untitledFolder" : "common.untitled") })}
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <SecondaryButton onClick={() => setAskDuplicate(false)}>{t("common.cancel")}</SecondaryButton>
          <SecondaryButton onClick={() => duplicate(false)}>{t("pages.duplicateOnlyPage")}</SecondaryButton>
          <PrimaryButton onClick={() => duplicate(true)}>{t("pages.duplicateWithSubpages")}</PrimaryButton>
        </div>
      </Dialog>
      <ExportDialog page={page} open={exporting} onClose={() => setExporting(false)} />
      {importPicker.element}
    </>
  );

  return { items, dialogs, trash, databaseId };
}
