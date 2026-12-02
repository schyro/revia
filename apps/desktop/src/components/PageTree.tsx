import { useState, type DragEvent } from "react";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Archive, ChevronRight, FileText, LayoutTemplate, Plus, SquareKanban } from "lucide-react";
import { childrenOf, createPage, descendantIds, movePage, updatePage, type PageMeta } from "@revia/core";
import { usePages, workspaceDoc } from "../lib/workspace";
import { currentUserId } from "../lib/session";
import { saveAsTemplate } from "../lib/templates";
import { undoableTree } from "../lib/undo";

type DropPosition = "before" | "inside" | "after";

const DRAG_TYPE = "application/x-revia-page";

export function PageTree() {
  const pages = usePages();
  const roots = childrenOf(pages, null);

  if (roots.length === 0) {
    return <p className="px-2.5 py-2 text-[13px] text-faint">No pages yet.</p>;
  }

  return (
    <ul className="flex flex-col gap-px">
      {roots.map((page) => (
        <TreeNode key={page.id} page={page} pages={pages} depth={0} />
      ))}
    </ul>
  );
}

/** One page in the tree, with its sub-pages. Also used for the entries of the Templates section. */
export function TreeNode({ page, pages, depth }: { page: PageMeta; pages: PageMeta[]; depth: number }) {
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  const [expanded, setExpanded] = useState(false);
  const [drop, setDrop] = useState<DropPosition | null>(null);
  const isDatabase = page.kind === "database";
  // Database rows live inside the board/table, not in the sidebar.
  const children = isDatabase ? [] : childrenOf(pages, page.id);
  const active = params.pageId === page.id;

  const open = () => void navigate({ to: "/p/$pageId", params: { pageId: page.id } });

  const addChild = () => {
    const id = undoableTree(() => createPage(workspaceDoc, { parentId: page.id, kind: "page", createdBy: currentUserId() }));
    setExpanded(true);
    void navigate({ to: "/p/$pageId", params: { pageId: id } });
  };

  const archive = () => {
    undoableTree(() => updatePage(workspaceDoc, page.id, { archived: true }));
    if (active) void navigate({ to: "/" });
  };

  const saveTemplate = () => {
    void saveAsTemplate(page.id)
      .then((id) => navigate({ to: "/p/$pageId", params: { pageId: id } }))
      .catch((error: unknown) => console.error("Could not save the template", error));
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

    if (position === "inside" && isDatabase) return;
    if (position === "inside") {
      undoableTree(() => movePage(workspaceDoc, draggedId, { parentId: page.id }));
      setExpanded(true);
    } else {
      undoableTree(() =>
        movePage(workspaceDoc, draggedId, {
          parentId: page.parentId,
          ...(position === "before" ? { beforeId: page.id } : { afterId: page.id }),
        }),
      );
    }
  };

  return (
    <li>
      <div
        role="treeitem"
        aria-expanded={children.length > 0 ? expanded : undefined}
        aria-selected={active}
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData(DRAG_TYPE, page.id);
          event.dataTransfer.effectAllowed = "move";
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
          event.preventDefault();
          setDrop(positionFor(event));
        }}
        onDragLeave={() => setDrop(null)}
        onDrop={onDrop}
        onClick={open}
        style={{ paddingLeft: 6 + depth * 14 }}
        className={`group relative flex h-8 cursor-pointer items-center gap-1 rounded-control pr-1 text-[13.5px] select-none ${
          active ? "bg-panel-2 text-fg" : "text-muted hover:bg-hover hover:text-fg"
        } ${drop === "inside" ? "ring-1 ring-accent ring-inset" : ""}`}
      >
        {drop === "before" && <span className="absolute inset-x-2 -top-px h-0.5 rounded bg-accent" />}
        {drop === "after" && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded bg-accent" />}

        <button
          type="button"
          disabled={isDatabase}
          aria-label={expanded ? "Collapse" : "Expand"}
          onClick={(event) => {
            event.stopPropagation();
            setExpanded((value) => !value);
          }}
          className="grid size-5 shrink-0 place-items-center rounded text-faint hover:bg-hover hover:text-fg disabled:invisible"
        >
          <ChevronRight className={`size-3.5 transition-transform ${expanded ? "rotate-90" : ""}`} />
        </button>
        <span className="grid size-5 shrink-0 place-items-center text-[14px]">
          {page.icon ?? (isDatabase ? <SquareKanban className="size-4" /> : <FileText className="size-4" />)}
        </span>
        <span className="min-w-0 flex-1 truncate">{page.title || "Untitled"}</span>

        <span className="hidden shrink-0 items-center group-hover:flex">
          {!page.isTemplate && (
            <RowAction label="Save as template" onClick={saveTemplate}>
              <LayoutTemplate className="size-3.5" />
            </RowAction>
          )}
          <RowAction label="Archive" onClick={archive}>
            <Archive className="size-3.5" />
          </RowAction>
          {!isDatabase && (
            <RowAction label="Add sub-page" onClick={addChild}>
              <Plus className="size-3.5" />
            </RowAction>
          )}
        </span>
      </div>

      {expanded &&
        (children.length > 0 ? (
          <ul className="flex flex-col gap-px">
            {children.map((child) => (
              <TreeNode key={child.id} page={child} pages={pages} depth={depth + 1} />
            ))}
          </ul>
        ) : (
          <p className="py-1 text-[12.5px] text-faint" style={{ paddingLeft: 34 + depth * 14 }}>
            No pages inside
          </p>
        ))}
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
