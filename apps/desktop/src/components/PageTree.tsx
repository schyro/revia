import { useRef, useState, type DragEvent, type MouseEvent, type Ref } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { ChevronRight, MoreHorizontal, Plus } from "lucide-react";
import { childrenOf, createPage, descendantIds, movePage, updatePage, type PageMeta } from "@revia/core";
import { usePages, workspaceDoc } from "../lib/workspace";
import { currentUserId } from "../lib/session";
import { setExpanded, useExpanded } from "../lib/tree-expanded";
import { databaseScope, TREE_SCOPE, undoable, undoableTree } from "../lib/undo";
import { IconPicker } from "./IconPicker";
import { PageIcon } from "./PageIcon";
import { usePageMenu } from "./PageMenu";
import { openContextMenu, Popover, type PopoverHandle } from "./ui/Popover";
import { Collapse } from "./ui/Collapse";
import { Tree, useTreeItemKeys } from "./ui/Tree";
import { flash, markCreated, useFlashing, useGrowIn } from "../lib/motion";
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

/**
 * What the page tree's and the Favorites' rows share: the page menu, renaming in place and the
 * keyboard actions. `move` makes the row answer to Alt+Up/Down.
 */
export function usePageRow(page: PageMeta, pages: PageMeta[], move?: (step: 1 | -1) => void) {
  const [renaming, setRenaming] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const menuHandle = useRef<PopoverHandle>(null);
  const startRename = () => setRenaming(true);
  const menu = usePageMenu(page, pages, { onRename: startRename });

  const endRename = () => {
    setRenaming(false);
    rowRef.current?.focus();
  };

  const rename = (title: string) => {
    endRename();
    const next = title.trim();
    if (next === page.title) return;
    // A database row's title belongs to its database's history.
    const scope = menu.databaseId ? databaseScope(menu.databaseId) : TREE_SCOPE;
    undoable(scope, [workspaceDoc], () => updatePage(workspaceDoc, page.id, { title: next }));
  };

  useTreeItemKeys(rowRef, {
    rename: startRename,
    trash: menu.trash,
    menu: () => {
      const rect = rowRef.current?.getBoundingClientRect();
      if (rect) menuHandle.current?.openAt(rect.left + 28, rect.bottom);
    },
    move,
  });

  return { rowRef, menuHandle, menu, renaming, startRename, endRename, rename };
}

/** The "…" button of a row with the page menu. */
export function RowMenu({ handleRef, children }: { handleRef: Ref<PopoverHandle>; children: (close: () => void) => React.ReactNode }) {
  const t = useTranslation();
  return (
    <Popover
      placement="bottom-start"
      handleRef={handleRef}
      trigger={(props) => (
        <button
          type="button"
          {...props}
          data-tooltip={t("common.more")}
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
      {children}
    </Popover>
  );
}

/** Where a dragged row would land. */
export function DropLine({ position }: { position: "before" | "after" }) {
  return <span className={`m-drop-line absolute inset-x-2 h-0.5 rounded bg-accent ${position === "before" ? "-top-px" : "-bottom-px"}`} />;
}

/** One page in the tree, with its sub-pages. Also used for the entries of the Templates section. */
export function TreeNode({ page, pages, depth }: { page: PageMeta; pages: PageMeta[]; depth: number }) {
  const t = useTranslation();
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  const expanded = useExpanded(page.id);
  const expand = (value: boolean) => setExpanded(page.id, value);
  const [drop, setDrop] = useState<DropPosition | null>(null);
  const { rowRef, menuHandle, menu, renaming, startRename, endRename, rename } = usePageRow(page, pages);
  const itemRef = useRef<HTMLLIElement>(null);
  useGrowIn(page.id, itemRef);
  const flashing = useFlashing(page.id);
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
        aria-expanded={isDatabase || isWhiteboard ? undefined : expanded}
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
        {(drop === "before" || drop === "after") && <DropLine position={drop} />}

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
              data-tooltip={t("icons.change")}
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
          <span className="min-w-0 flex-1 truncate" onDoubleClick={startRename}>
            {page.title || (isFolder ? t("pages.untitledFolder") : t("common.untitled"))}
          </span>
        )}

        {!renaming && (
          <span className="hidden shrink-0 items-center group-hover:flex has-[[aria-expanded=true]]:flex">
            <RowMenu handleRef={menuHandle}>{menu.items}</RowMenu>
            {!isDatabase && !isWhiteboard && (
              <RowAction label={isFolder ? t("pages.addToFolder") : t("pages.addSubpage")} onClick={addChild}>
                <Plus className="size-3.5" />
              </RowAction>
            )}
          </span>
        )}
      </div>

      {menu.dialogs}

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
      data-tooltip={label}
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
  // A ref: saving moves the focus, and that blur comes before a re-render and must not save again.
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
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
