import { useContext, useEffect, useRef } from "react";
import type * as Y from "yjs";
import { useNavigate } from "@tanstack/react-router";
import { Archive, Maximize2, Trash2, X } from "lucide-react";
import { updatePage, type PropertyDefinition } from "@revia/core";
import { usePageDoc } from "../../lib/page-doc";
import { PeekedCardContext } from "../../lib/presence";
import { moveToTrash } from "../../lib/trash";
import { undoableRows } from "../../lib/undo";
import { exitItem } from "../../lib/motion";
import { usePage, workspaceDoc } from "../../lib/workspace";
import { Editor, type EditorHandle } from "../Editor";
import { focusEditorOnBlankClick } from "../editor/blank-click";
import { FindBar } from "../editor/FindBar";
import { useSidePanelDismiss } from "../ui/useSidePanelDismiss";
import { windowControlsInset } from "../WindowControls";
import { PropertyList } from "./PropertyList";
import { useTranslation } from "../../lib/i18n";

/** Side panel that shows a row's properties and content next to the board or table. */
export function RowPeek({
  rowId,
  doc,
  properties,
  values,
  closing = false,
  onClose,
}: {
  rowId: string;
  doc: Y.Doc;
  properties: PropertyDefinition[];
  values: Record<string, unknown>;
  /** True while the panel slides out after closing. */
  closing?: boolean;
  onClose: () => void;
}) {
  const t = useTranslation();
  const navigate = useNavigate();
  const page = usePage(rowId);
  const pageDoc = usePageDoc(rowId);
  const editorRef = useRef<EditorHandle>(null);
  const asideRef = useRef<HTMLElement>(null);
  const editorAreaRef = useRef<HTMLDivElement>(null);
  const setPeekedCard = useContext(PeekedCardContext);
  const visibleCardId = !closing && page && !page.archived && !page.isTemplate ? rowId : null;

  useSidePanelDismiss(asideRef, onClose, "[data-peek-opener]");

  useEffect(() => {
    if (!visibleCardId || !setPeekedCard) return;
    setPeekedCard(visibleCardId);
    return () => setPeekedCard((id) => id === visibleCardId ? null : id);
  }, [setPeekedCard, visibleCardId]);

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
      aria-label={t("database.row.details")}
      data-state={closing ? "closing" : "open"}
      className="m-peek fixed inset-y-0 right-0 z-40 flex w-[min(600px,62vw)] flex-col border-l border-line-strong bg-panel shadow-[-24px_0_60px_-30px_rgba(0,0,0,0.6)]"
    >
      {/* The panel reaches the window's top edge, so its bar is a drag region that clears the window controls. */}
      <div data-tauri-drag-region className={`flex h-12 shrink-0 items-center gap-1 border-b border-line px-3 ${windowControlsInset}`}>
        <button type="button" title={t("common.close")} aria-label={t("common.close")} onClick={onClose} className={button}>
          <X className="size-4" />
        </button>
        <button
          type="button"
          title={t("database.row.openFullPage")}
          aria-label={t("database.row.openFullPage")}
          onClick={() => void navigate({ to: "/p/$pageId", params: { pageId: rowId } })}
          className={button}
        >
          <Maximize2 className="size-3.5" />
        </button>
        {page.isTemplate && (
          <span className="ml-2 rounded-full border border-line-strong px-2 py-0.5 text-[11px] text-faint">{t("templates.template")}</span>
        )}
        <span data-tauri-drag-region className="flex-1 self-stretch" />
        <button
          type="button"
            title={t("database.row.archive")}
            aria-label={t("database.row.archive")}
          onClick={() => exitItem(rowId, () => recordRow(() => updatePage(workspaceDoc, rowId, { archived: true })))}
          className={button}
        >
          <Archive className="size-3.5" />
        </button>
        <button type="button" title={t("trash.move")} aria-label={t("trash.move")} onClick={() => exitItem(rowId, () => moveToTrash(rowId))} className={button}>
          <Trash2 className="size-3.5" />
        </button>
      </div>

      <div
        className="flex-1 overflow-y-auto px-10 pt-8 pb-24"
        onMouseDown={(e) => focusEditorOnBlankClick(e, editorAreaRef.current, editorRef)}
      >
        <FindBar key={`find:${rowId}`} editorRef={editorRef} />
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
          placeholder={t("common.untitled")}
          aria-label={t("database.row.name")}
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
