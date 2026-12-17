import { useEffect, useRef, useState, type DragEvent, type MouseEvent } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Archive, ChevronRight, Copy, FileDown, FileUp, FolderPlus, LayoutTemplate, MoreHorizontal, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { childrenOf, createPage, descendantIds, hasSubpages, movePage, updatePage, type PageMeta } from "@revia/core";
import { usePages, workspaceDoc } from "../lib/workspace";
import { currentUserId } from "../lib/session";
import { useFavorite } from "../lib/favorites";
import { duplicatePage, saveAsTemplate } from "../lib/templates";
import { setExpanded, useExpanded } from "../lib/tree-expanded";
import { undoableTree } from "../lib/undo";
import { moveToTrash } from "../lib/trash";
import { IconPicker } from "./IconPicker";
import { PageIcon } from "./PageIcon";
import { Dialog, PrimaryButton, SecondaryButton } from "./ui/Dialog";
import { MenuItem, MenuSeparator, openContextMenu, Popover, type PopoverHandle } from "./ui/Popover";
import { Collapse } from "./ui/Collapse";
import { Tree, TREE_DELETE_EVENT, TREE_MENU_EVENT, TREE_RENAME_EVENT } from "./ui/Tree";
import { ExportDialog, useImportPicker } from "./TransferDialogs";
import { exitThen, flash, markCreated, useFlashing, useGrowIn } from "../lib/motion";
import { useTranslation } from "../lib/i18n";

type DropPosition = "before" | "inside" | "after";

const DRAG_TYPE = "application/x-revia-page";

export function PageTree() {
  const t = useTranslation();
  const pages = usePages();
  const roots = childrenOf(pages, null);

  if (roots.length === 0) {
    return <p className="px-2.5 py-2 text-[13px] text-faint">{t("pages.noPages")}</p>;
  }

  return (
    <Tree label={t("navigation.pages")} className="flex flex-col gap-px">
      {roots.map((page) => (
        <TreeNode key={page.id} page={page} pages={pages} depth={0} />
      ))}
    </Tree>
  );
}

/** One page in the tree, with its sub-pages. Also used for the entries of the Templates section. */
export function TreeNode({ page, pages, depth }: { page: PageMeta; pages: PageMeta[]; depth: number }) {
  const t = useTranslation();
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  const expanded = useExpanded(page.id);
  const expand = (value: boolean) => setExpanded(page.id, value);
  const [drop, setDrop] = useState<DropPosition | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [askDuplicate, setAskDuplicate] = useState(false);
  const [exporting, setExporting] = useState(false);
  const importPicker = useImportPicker();
  const menuHandle = useRef<PopoverHandle>(null);
  const itemRef = useRef<HTMLLIElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  useGrowIn(page.id, itemRef);
  const flashing = useFlashing(page.id);
  const [favorite, toggleFavorite] = useFavorite(page.id);
  const isDatabase = page.kind === "database";
  const isFolder = page.folder === true;
  // A whiteboard holds no pages of its own.
  const isWhiteboard = page.whiteboard === true;
  // Database rows live inside the board/table, not in the sidebar.
  const children = isDatabase || isWhiteboard ? [] : childrenOf(pages, page.id);
  const active = params.pageId === page.id;

  // A folder has no content of its own, so clicking it opens or closes it instead.
  const open = () => (isFolder ? expand(!expanded) : void navigate({ to: "/p/$pageId", params: { pageId: page.id } }));

  const addChild = () => {
    const id = markCreated(undoableTree(() => createPage(workspaceDoc, { parentId: page.id, kind: "page", createdBy: currentUserId() })));
    expand(true);
    void navigate({ to: "/p/$pageId", params: { pageId: id } });
  };

  const addFolder = () => {
    markCreated(
      undoableTree(() =>
        createPage(workspaceDoc, { title: t("pages.newFolder"), parentId: page.id, kind: "page", folder: true, createdBy: currentUserId() }),
      ),
    );
    expand(true);
  };

  const endRename = () => {
    setRenaming(false);
    rowRef.current?.focus();
  };

  const rename = (title: string) => {
    endRename();
    const next = title.trim();
    if (next !== page.title) undoableTree(() => updatePage(workspaceDoc, page.id, { title: next }));
  };

  // The row closes first, then the change is written.
  const archive = () => {
    if (active) void navigate({ to: "/" });
    exitThen(itemRef.current, () => undoableTree(() => updatePage(workspaceDoc, page.id, { archived: true })));
  };

  const trash = () => {
    if (active) void navigate({ to: "/" });
    exitThen(itemRef.current, () => moveToTrash(page.id));
  };

  // Keyboard actions from the tree: F2, Delete and the menu keys.
  const keyActions = useRef({ rename: () => {}, trash: () => {}, menu: () => {} });
  keyActions.current = {
    rename: () => setRenaming(true),
    trash,
    menu: () => {
      const rect = rowRef.current?.getBoundingClientRect();
      if (rect) menuHandle.current?.openAt(rect.left + 28, rect.bottom);
    },
  };
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const rename = () => keyActions.current.rename();
    const remove = () => keyActions.current.trash();
    const menu = () => keyActions.current.menu();
    row.addEventListener(TREE_RENAME_EVENT, rename);
    row.addEventListener(TREE_DELETE_EVENT, remove);
    row.addEventListener(TREE_MENU_EVENT, menu);
    return () => {
      row.removeEventListener(TREE_RENAME_EVENT, rename);
      row.removeEventListener(TREE_DELETE_EVENT, remove);
      row.removeEventListener(TREE_MENU_EVENT, menu);
    };
  }, []);

  const saveTemplate = () => {
    void saveAsTemplate(page.id)
      .then((id) => navigate({ to: "/p/$pageId", params: { pageId: id } }))
      .catch((error: unknown) => console.error("Could not save the template", error));
  };

  const duplicate = (includeSubpages: boolean) => {
    setAskDuplicate(false);
    void duplicatePage(page.id, { includeSubpages })
      .then((id) => navigate({ to: "/p/$pageId", params: { pageId: markCreated(id) } }))
      .catch((error: unknown) => console.error("Could not duplicate the page", error));
  };

  // Asks about sub-pages only when there are some; otherwise duplicates at once.
  const startDuplicate = () => (hasSubpages(pages, page.id) ? setAskDuplicate(true) : duplicate(false));

  const positionFor = (event: DragEvent<HTMLDivElement>): DropPosition => {
    const rect = event.currentTarget.getBoundingClientRect();
    const y = (event.clientY - rect.top) / rect.height;
    return y < 0.25 ? "before" : y > 0.75 ? "after" : "inside";
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const draggedId = event.dataTransfer.getData(DRAG_TYPE);
    const position = positionFor(event);
    setDrop(null);
    if (!draggedId || draggedId === page.id || descendantIds(pages, draggedId).has(page.id)) return;

    if (position === "inside" && (isDatabase || isWhiteboard)) return;
    if (position === "inside") {
      undoableTree(() => movePage(workspaceDoc, draggedId, { parentId: page.id }));
      expand(true);
    } else {
      undoableTree(() =>
        movePage(workspaceDoc, draggedId, {
          parentId: page.parentId,
          ...(position === "before" ? { beforeId: page.id } : { afterId: page.id }),
        }),
      );
    }
    flash(draggedId);
  };

  return (
    <li ref={itemRef} role="none" data-motion-item={page.id}>
      <div
        ref={rowRef}
        role="treeitem"
        data-tree-id={page.id}
        aria-label={page.title || (isFolder ? t("pages.untitledFolder") : t("common.untitled"))}
        aria-level={depth + 1}
        aria-expanded={children.length > 0 ? expanded : undefined}
        aria-selected={active}
        draggable={!renaming}
        onDragStart={(event) => {
          event.dataTransfer.setData(DRAG_TYPE, page.id);
          event.dataTransfer.effectAllowed = "move";
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
          event.preventDefault();
          setDrop(positionFor(event));
        }}
        onDragLeave={(event) => {
          // Moving onto a child of the row is not leaving it; the drop line keeps its place.
          if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
          setDrop(null);
        }}
        onDrop={onDrop}
        onContextMenu={openContextMenu(menuHandle)}
        onClick={(event) => {
          // React bubbles clicks from this row's popovers (rendered in portals) through here too.
          if (event.currentTarget.contains(event.target as Node)) open();
        }}
        style={{ paddingLeft: 6 + depth * 14 }}
        className={`group relative flex h-8 cursor-pointer items-center gap-1 rounded-control pr-1 text-[13.5px] select-none -outline-offset-2 ${
          active ? "bg-panel-2 text-fg" : "text-muted hover:bg-hover hover:text-fg"
        } ${drop === "inside" ? "ring-1 ring-accent ring-inset" : ""} ${flashing ? "m-flash" : ""}`}
      >
        {drop === "before" && <span className="m-drop-line absolute inset-x-2 -top-px h-0.5 rounded bg-accent" />}
        {drop === "after" && <span className="m-drop-line absolute inset-x-2 -bottom-px h-0.5 rounded bg-accent" />}

        <button
          type="button"
          disabled={isDatabase || isWhiteboard}
          aria-label={expanded ? t("common.collapse") : t("common.expand")}
          onClick={(event) => {
            event.stopPropagation();
            expand(!expanded);
          }}
          className="grid size-5 shrink-0 place-items-center rounded text-faint hover:bg-hover hover:text-fg disabled:invisible"
        >
          <ChevronRight data-open={expanded || undefined} className={`m-chevron size-3.5 ${expanded ? "rotate-90" : ""}`} />
        </button>
        <Popover
          placement="bottom-start"
          className="p-0"
          trigger={(props) => (
            <button
              type="button"
              {...props}
              title={t("icons.change")}
              aria-label={t("icons.change")}
              onClick={(event: MouseEvent) => {
                event.stopPropagation();
                (props.onClick as ((e: MouseEvent) => void) | undefined)?.(event);
              }}
              className="grid size-5 shrink-0 place-items-center rounded hover:bg-hover"
            >
              <PageIcon page={page} open={expanded} />
            </button>
          )}
        >
          {(close) => (
            <IconPicker
              page={page}
              onChange={(patch) => undoableTree(() => updatePage(workspaceDoc, page.id, patch))}
              onClose={close}
            />
          )}
        </Popover>
        {renaming ? (
          <RenameInput initial={page.title} onDone={rename} onCancel={endRename} />
        ) : (
          <span className="min-w-0 flex-1 truncate" onDoubleClick={() => setRenaming(true)}>
            {page.title || (isFolder ? t("pages.untitledFolder") : t("common.untitled"))}
          </span>
        )}

        {!renaming && (
          <span className="hidden shrink-0 items-center group-hover:flex has-[[aria-expanded=true]]:flex">
            <Popover
              placement="bottom-start"
              handleRef={menuHandle}
              trigger={(props) => (
                <button
                  type="button"
                  {...props}
                  title={t("common.more")}
                  aria-label={t("common.moreActions")}
                  onClick={(event: MouseEvent) => {
                    event.stopPropagation();
                    (props.onClick as ((e: MouseEvent) => void) | undefined)?.(event);
                  }}
                  className="grid size-6 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
                >
                  <MoreHorizontal className="size-3.5" />
                </button>
              )}
            >
              {(close) => (
                <>
                  <MenuItem
                    onClick={() => {
                      close();
                      setRenaming(true);
                    }}
                  >
                    <Pencil className="size-3.5 text-muted" /> {t("common.rename")}
                  </MenuItem>
                  {!isDatabase && !isWhiteboard && (
                    <MenuItem
                      onClick={() => {
                        close();
                        addFolder();
                      }}
                    >
                      <FolderPlus className="size-3.5 text-muted" /> {t("pages.newFolderInside")}
                    </MenuItem>
                  )}
                  <MenuItem
                    onClick={() => {
                      close();
                      startDuplicate();
                    }}
                  >
                    <Copy className="size-3.5 text-muted" /> {t("common.duplicate")}
                  </MenuItem>
                  {!page.isTemplate && !isFolder && (
                    <MenuItem
                      onClick={() => {
                        close();
                        toggleFavorite();
                      }}
                    >
                      <Star className={`size-3.5 ${favorite ? "fill-current" : ""} text-muted`} />{" "}
                      {favorite ? t("pages.removeFavorite") : t("pages.addFavorite")}
                    </MenuItem>
                  )}
                  {!page.isTemplate && !isFolder && (
                    <MenuItem
                      onClick={() => {
                        close();
                        saveTemplate();
                      }}
                    >
                      <LayoutTemplate className="size-3.5 text-muted" /> {t("templates.save")}
                    </MenuItem>
                  )}
                  {!isWhiteboard && <MenuSeparator />}
                  {!isWhiteboard && (
                    <MenuItem
                      onClick={() => {
                        close();
                        setExporting(true);
                      }}
                    >
                      <FileDown className="size-3.5 text-muted" /> {t("transfer.exportMenu")}
                    </MenuItem>
                  )}
                  {!isDatabase && !isWhiteboard && (
                    <MenuItem
                      onClick={() => {
                        close();
                        importPicker.pick(page.id);
                      }}
                    >
                      <FileUp className="size-3.5 text-muted" /> {t("transfer.importInto")}
                    </MenuItem>
                  )}
                  <MenuSeparator />
                  <MenuItem
                    onClick={() => {
                      close();
                      archive();
                    }}
                  >
                    <Archive className="size-3.5 text-muted" /> {t("pages.archive")}
                  </MenuItem>
                  <MenuItem
                    danger
                    onClick={() => {
                      close();
                      trash();
                    }}
                  >
                    <Trash2 className="size-3.5" /> {t("trash.move")}
                  </MenuItem>
                </>
              )}
            </Popover>
            {!isDatabase && !isWhiteboard && (
              <RowAction label={isFolder ? t("pages.addToFolder") : t("pages.addSubpage")} onClick={addChild}>
                <Plus className="size-3.5" />
              </RowAction>
            )}
          </span>
        )}
      </div>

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

      <Collapse open={expanded}>
        {children.length > 0 ? (
          <ul role="group" className="flex flex-col gap-px">
            {children.map((child) => (
              <TreeNode key={child.id} page={child} pages={pages} depth={depth + 1} />
            ))}
          </ul>
        ) : (
          <p className="py-1 text-[12.5px] text-faint" style={{ paddingLeft: 34 + depth * 14 }}>
            {isFolder ? t("pages.emptyFolder") : t("pages.noChildren")}
          </p>
        )}
      </Collapse>
    </li>
  );
}

function RowAction({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className="grid size-6 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
    >
      {children}
    </button>
  );
}

/** Inline title editor for a tree item or board card; Enter or blur saves, Escape cancels. */
export function RenameInput({ initial, onDone, onCancel }: { initial: string; onDone: (title: string) => void; onCancel: () => void }) {
  const t = useTranslation();
  const [value, setValue] = useState(initial);
  const [done, setDone] = useState(false);
  const finish = (save: boolean) => {
    if (done) return;
    setDone(true);
    if (save) onDone(value);
    else onCancel();
  };
  return (
    <input
      autoFocus
      value={value}
      aria-label={t("common.name")}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setValue(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") finish(true);
        if (event.key === "Escape") finish(false);
      }}
      className="min-w-0 flex-1 rounded-sm bg-panel px-1 text-fg ring-1 ring-accent outline-none"
    />
  );
}
