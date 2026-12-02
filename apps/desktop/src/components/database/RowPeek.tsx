import { useEffect, useRef } from "react";
import type * as Y from "yjs";
import { useNavigate } from "@tanstack/react-router";
import { Archive, Maximize2, X } from "lucide-react";
import { updatePage, type PropertyDefinition } from "@revia/core";
import { usePageDoc } from "../../lib/page-doc";
import { undoableRows } from "../../lib/undo";
import { usePage, workspaceDoc } from "../../lib/workspace";
import { Editor, type EditorHandle } from "../Editor";
import { focusEditorOnBlankClick } from "../editor/blank-click";
import { windowControlsInset } from "../WindowControls";
import { PropertyList } from "./PropertyList";

/**
 * Pointer-downs on these never close the peek: elements that open a row in it (the click then
 * switches rows in place), floating menus, BlockNote UI, the title bar and window controls.
 */
const KEEP_OPEN_SELECTOR = [
  "[data-peek-opener]",
  "[data-floating-ui-portal]",
  ".bn-container",
  "[class*='mantine-']",
  "[role='dialog']",
  "[role='menu']",
  "[role='listbox']",
  "[data-tauri-drag-region]",
  "[data-window-controls]",
].join(",");

/** Side panel that shows a row's properties and content next to the board or table. */
export function RowPeek({
  rowId,
  doc,
  properties,
  values,
  onClose,
}: {
  rowId: string;
  doc: Y.Doc;
  properties: PropertyDefinition[];
  values: Record<string, unknown>;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const page = usePage(rowId);
  const pageDoc = usePageDoc(rowId);
  const editorRef = useRef<EditorHandle>(null);
  const asideRef = useRef<HTMLElement>(null);
  const editorAreaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Escape closes an open popover first; only close the panel when none is open.
      if (e.key === "Escape" && !document.querySelector("[data-floating-ui-portal] > *")) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // A pointer-down outside the panel closes it.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Element) || !target.isConnected) return;
      if (asideRef.current?.contains(target)) return;
      // Popovers, pickers and BlockNote menus, toolbars and dialogs render in portals outside the panel.
      if (target.closest(KEEP_OPEN_SELECTOR)) return;
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [onClose]);

  useEffect(() => {
    if (page?.archived) onClose();
  }, [page?.archived, onClose]);

  if (!page) return null;

  // Rows belong to their database's history; a row template's parent is its database too.
  const recordRow = (fn: () => void, mergeKey?: string) =>
    page.parentId ? undoableRows(page.parentId, doc, fn, mergeKey ? { mergeKey } : {}) : fn();

  const button = "grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg";

  return (
    <aside
      ref={asideRef}
      aria-label="Row details"
      className="fixed inset-y-0 right-0 z-40 flex w-[min(600px,62vw)] animate-[peek-in_180ms_cubic-bezier(0.2,0,0,1)] flex-col border-l border-line-strong bg-panel shadow-[-24px_0_60px_-30px_rgba(0,0,0,0.6)]"
    >
      {/* The panel reaches the window's top edge, so its bar is a drag region that clears the window controls. */}
      <div data-tauri-drag-region className={`flex h-12 shrink-0 items-center gap-1 border-b border-line px-3 ${windowControlsInset}`}>
        <button type="button" title="Close" aria-label="Close" onClick={onClose} className={button}>
          <X className="size-4" />
        </button>
        <button
          type="button"
          title="Open as full page"
          aria-label="Open as full page"
          onClick={() => void navigate({ to: "/p/$pageId", params: { pageId: rowId } })}
          className={button}
        >
          <Maximize2 className="size-3.5" />
        </button>
        {page.isTemplate && (
          <span className="ml-2 rounded-full border border-line-strong px-2 py-0.5 text-[11px] text-faint">Template</span>
        )}
        <span data-tauri-drag-region className="flex-1 self-stretch" />
        <button
          type="button"
          title="Archive"
          aria-label="Archive"
          onClick={() => recordRow(() => updatePage(workspaceDoc, rowId, { archived: true }))}
          className={button}
        >
          <Archive className="size-3.5" />
        </button>
      </div>

      <div
        className="flex-1 overflow-y-auto px-10 pt-8 pb-24"
        onMouseDown={(e) => focusEditorOnBlankClick(e, editorAreaRef.current, editorRef)}
      >
        <input
          key={rowId}
          autoFocus={page.title === ""}
          value={page.title}
          data-app-undo
          onChange={(e) => recordRow(() => updatePage(workspaceDoc, rowId, { title: e.target.value }), `title:${rowId}`)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              editorRef.current?.focus();
            }
          }}
          placeholder="Untitled"
          aria-label="Row title"
          className="w-full bg-transparent text-[28px] leading-tight font-bold tracking-tight outline-none placeholder:text-faint"
        />
        <div className="mt-5 border-b border-line pb-4">
          <PropertyList doc={doc} properties={properties} rowId={rowId} values={values} />
        </div>
        <div ref={editorAreaRef} className="mt-4">{pageDoc ? <Editor key={rowId} ref={editorRef} doc={pageDoc.doc} provider={pageDoc.provider} /> : null}</div>
      </div>
    </aside>
  );
}
