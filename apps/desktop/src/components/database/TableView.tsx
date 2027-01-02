import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type Ref } from "react";
import type * as Y from "yjs";
import { Archive, ArrowUpRight, Copy, Ellipsis, Link, PanelRight, Plus, Trash2, Type } from "lucide-react";
import {
  emptySelection,
  pruneSelection,
  selectAllRows,
  toggleRowSelection,
  updatePage,
  type DatabaseView,
  type PropertyDefinition,
} from "@revia/core";
import { archiveRow, archiveRows, createRowInView, trashRows, type Row } from "../../lib/database";
import { duplicateRow } from "../../lib/templates";
import { moveToTrash } from "../../lib/trash";
import { showError } from "../../lib/toast";
import { undoableRows } from "../../lib/undo";
import { copyPageLink } from "../../lib/page-link";
import { isLocalWorkspace, workspaceDoc } from "../../lib/workspace";
import { exitItem, exitItems, markCreated, useGrowIn } from "../../lib/motion";
import { PageIcon } from "../PageIcon";
import { MenuItem, MenuSeparator, openContextMenu, Popover, type PopoverHandle } from "../ui/Popover";
import { BulkActionBar, SelectBox } from "./BulkActionBar";
import { propertyTypeMeta } from "./meta";
import { AddPropertyButton, PropertyMenu } from "./PropertyMenu";
import { ValueEditor } from "./PropertyValue";
import { useTranslation } from "../../lib/i18n";

/** Narrowest the columns get before the table scrolls sideways, in pixels. */
const columnMin = { select: 36, name: 220, property: 130, actions: 44 };

export function TableView({
  databaseId,
  doc,
  view,
  properties,
  rows,
  onOpen,
  peekId,
}: {
  databaseId: string;
  doc: Y.Doc;
  view: DatabaseView;
  properties: PropertyDefinition[];
  rows: Row[];
  onOpen: (rowId: string) => void;
  /** The row open in the side peek, if any. */
  peekId?: string | null;
}) {
  const t = useTranslation();
  const shown = properties.filter((p) => !view.hiddenProperties.includes(p.id));
  const { select, name, property, actions } = columnMin;
  const columns = `${select}px minmax(${name}px, 2fr) repeat(${shown.length}, minmax(${property}px, 1fr)) ${actions}px`;
  // Every row is its own grid, so the width must not depend on cell content or columns misalign.
  const minWidth = select + name + shown.length * property + actions;
  const last = rows[rows.length - 1];

  const order = rows.map((row) => row.page.id);
  const [stored, setSelection] = useState(emptySelection);
  // Rows that left the view (filtered out, deleted) leave the selection with it.
  const selection = pruneSelection(stored, order);
  if (selection !== stored) setSelection(selection);
  const selectedRows = rows.filter((row) => selection.ids.has(row.page.id));
  const selectedIds = selectedRows.map((row) => row.page.id);
  const allSelected = rows.length > 0 && selectedRows.length === rows.length;
  const containerRef = useRef<HTMLDivElement>(null);

  const clear = () => setSelection(emptySelection);
  const archiveSelected = () => exitItems(selectedIds, () => archiveRows(databaseId, doc, selectedIds));
  const trashSelected = () => exitItems(selectedIds, () => trashRows(databaseId, doc, selectedIds));

  useSelectionShortcuts(containerRef, selectedIds.length > 0, {
    clear,
    selectAll: () => setSelection(selectAllRows(order)),
    trash: trashSelected,
  });

  return (
    <div ref={containerRef}>
      <div className="overflow-x-auto rounded-card border border-line bg-panel/60">
        <div style={{ minWidth }} role="grid" aria-label={t("database.table.title")} onKeyDown={(event) => onGridKey(event, onOpen)}>
          <div role="row" className="grid border-b border-line text-[12.5px] text-muted" style={{ gridTemplateColumns: columns }}>
            <div role="columnheader" className="grid place-items-center">
              <SelectBox
                label={t("database.selection.selectAll")}
                checked={allSelected ? true : selectedRows.length > 0 ? "mixed" : false}
                onClick={() => setSelection(allSelected ? emptySelection : selectAllRows(order))}
              />
            </div>
            <div role="columnheader" className="flex items-center gap-2 px-3 py-2">
              <Type className="size-3.5" /> {t("common.name")}
            </div>
            {shown.map((property) => {
              const { Icon } = propertyTypeMeta[property.type];
              return (
                <PropertyMenu
                  key={property.id}
                  databaseId={databaseId}
                  doc={doc}
                  property={property}
                  view={view}
                  trigger={(props) => (
                    <button
                      type="button"
                      role="columnheader"
                      {...props}
                      className="flex min-w-0 items-center gap-2 border-l border-line px-3 py-2 text-left hover:bg-hover"
                    >
                      <Icon className="size-3.5 shrink-0" />
                      <span className="truncate">{property.name || t("common.untitled")}</span>
                    </button>
                  )}
                />
              );
            })}
            <div className="grid place-items-center border-l border-line">
              <AddPropertyButton databaseId={databaseId} doc={doc} className="grid size-7 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg" />
            </div>
          </div>

          {rows.map((row) => (
            <TableRow
              key={row.page.id}
              databaseId={databaseId}
              doc={doc}
              row={row}
              shown={shown}
              columns={columns}
              onOpen={onOpen}
              selected={selection.ids.has(row.page.id)}
              active={row.page.id === peekId}
              onSelect={(range) => setSelection(toggleRowSelection(selection, order, row.page.id, range))}
            />
          ))}

          <button
            type="button"
            onClick={() => {
              const created = createRowInView(databaseId, doc, view, properties, { afterId: last?.page.id ?? null });
              markCreated(created.id);
              // A row the filters hide would vanish from the table; open it instead.
              if (created.outsideView) onOpen(created.id);
            }}
            className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[13px] text-faint hover:bg-hover hover:text-fg"
          >
            <Plus className="size-3.5" /> {t("common.new")}
          </button>
        </div>
      </div>
      {selectedRows.length > 0 && (
        <BulkActionBar
          databaseId={databaseId}
          doc={doc}
          properties={properties}
          rows={selectedRows}
          onArchive={archiveSelected}
          onTrash={trashSelected}
          onClear={clear}
        />
      )}
    </div>
  );
}

/**
 * Keys that work while rows are selected: Escape clears, Ctrl+A (Cmd on macOS) selects
 * every row on screen, Delete moves the selection to the Trash. Only for key presses on
 * the table itself or with nothing focused, never in text fields.
 */
function useSelectionShortcuts(
  containerRef: { current: HTMLElement | null },
  active: boolean,
  actions: { clear: () => void; selectAll: () => void; trash: () => void },
) {
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target !== document.body && !containerRef.current?.contains(target)) return;
      if (target.isContentEditable || target.closest("input, textarea, select")) return;
      // Open menus and dialogs, and the side panels (Escape closes them), come first.
      if (document.querySelector("[data-floating-ui-portal] > *, [role='dialog'], aside[data-state]")) return;
      const mod = event.ctrlKey || event.metaKey;
      if (event.key === "Escape") latest.current.clear();
      else if (event.key === "Delete" && !mod && !event.repeat) latest.current.trash();
      else if (event.key.toLowerCase() === "a" && mod && !event.altKey) latest.current.selectAll();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, containerRef]);
}

/** Every body cell is a stop of the cell cursor; the controls inside it are its editors. */
const cellProps = { "data-cell": true, tabIndex: -1 } as const;
const cellFocus = "outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset";

const isMac = /mac/i.test(navigator.platform);

/**
 * The table's cell cursor (an ARIA grid). On a cell: arrows, Home and End (with Ctrl, the
 * first or last row) move it; Tab and Shift+Tab move right and left, wrapping to the next
 * row; Enter edits the cell (focuses its text field, or presses its button); Ctrl+Enter
 * opens the row; Space selects the row; Shift+F10 or the menu key opens the row menu.
 * In an editor, Enter (in a text field) and Escape go back to the cell, and Tab moves on.
 */
function onGridKey(event: ReactKeyboardEvent<HTMLElement>, onOpen: (rowId: string) => void) {
  if (event.nativeEvent.isComposing) return;
  const target = event.target as HTMLElement;
  const grid = event.currentTarget;
  const cell = target.closest<HTMLElement>("[data-cell]");
  const row = cell?.closest<HTMLElement>("[data-grid-row]");
  if (!cell || !row || !grid.contains(row)) return;
  const rows = [...grid.querySelectorAll<HTMLElement>("[data-grid-row]")];
  const cellsOf = (r: HTMLElement) => [...r.querySelectorAll<HTMLElement>(":scope > [data-cell]")];
  const r = rows.indexOf(row);
  const c = cellsOf(row).indexOf(cell);
  const onCell = target === cell;
  const textField = target.matches("input, textarea, [contenteditable='true']");
  const mod = isMac ? event.metaKey : event.ctrlKey;
  const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;

  const done = () => {
    event.preventDefault();
    event.stopPropagation();
  };
  const go = (rowIndex: number, cellIndex: number) => {
    const nextRow = rows[Math.max(0, Math.min(rows.length - 1, rowIndex))];
    if (!nextRow) return;
    const cells = cellsOf(nextRow);
    const next = cells[Math.max(0, Math.min(cells.length - 1, cellIndex))];
    next?.focus();
    next?.scrollIntoView({ block: "nearest", inline: "nearest" });
    done();
  };

  if (event.key === "Tab" && !event.ctrlKey && !event.metaKey && !event.altKey) {
    const cells = cellsOf(row);
    if (event.shiftKey) {
      if (c > 0) go(r, c - 1);
      else if (r > 0) go(r - 1, Infinity);
    } else if (c < cells.length - 1) go(r, c + 1);
    else if (r < rows.length - 1) go(r + 1, 0);
    // Past the last or first cell, Tab leaves the table as usual.
    return;
  }

  if (!onCell) {
    if ((event.key === "Escape" && plain) || (event.key === "Enter" && plain && textField)) {
      cell.focus();
      done();
      return;
    }
    // Buttons and check boxes have no use for arrows, so the cursor keeps moving from them.
    if (textField) return;
  }

  switch (event.key) {
    case "ArrowUp":
      return go(r - 1, c);
    case "ArrowDown":
      return go(r + 1, c);
    case "ArrowLeft":
      return go(r, c - 1);
    case "ArrowRight":
      return go(r, c + 1);
    case "Home":
      return go(mod ? 0 : r, 0);
    case "End":
      return go(mod ? rows.length - 1 : r, Infinity);
  }
  if (!onCell) return;

  if (event.key === "Enter" && mod && !event.altKey && !event.shiftKey) {
    onOpen(row.dataset.gridRow!);
    done();
  } else if (event.key === "Enter" && plain) {
    const editor = cell.querySelector<HTMLElement>("input, textarea, button, [role='checkbox']");
    if (editor instanceof HTMLInputElement) {
      editor.focus();
      editor.select();
    } else editor?.click();
    done();
  } else if (event.key === " " && plain) {
    row.querySelector<HTMLElement>(":scope > [data-cell] [role='checkbox']")?.click();
    done();
  } else if ((event.key === "F10" && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) || (event.key === "ContextMenu" && plain)) {
    row.querySelector<HTMLElement>("[data-row-menu]")?.click();
    done();
  }
}

function TableRow({
  databaseId,
  doc,
  row,
  shown,
  columns,
  onOpen,
  selected,
  active,
  onSelect,
}: {
  databaseId: string;
  doc: Y.Doc;
  row: Row;
  shown: PropertyDefinition[];
  columns: string;
  onOpen: (rowId: string) => void;
  selected: boolean;
  /** The row is open in the side peek. */
  active: boolean;
  /** `range` is true for a Shift+click. */
  onSelect: (range: boolean) => void;
}) {
  const t = useTranslation();
  const menuHandle = useRef<PopoverHandle>(null);
  const openMenu = openContextMenu(menuHandle);
  const rowRef = useRef<HTMLDivElement>(null);
  useGrowIn(row.page.id, rowRef);

  return (
    <div
      ref={rowRef}
      data-motion-item={row.page.id}
      role="row"
      data-grid-row={row.page.id}
      aria-selected={selected}
      className={`group grid border-b border-line ${selected ? "bg-accent/10" : active ? "bg-accent/5" : "hover:bg-hover/50"} ${
        active ? "shadow-[inset_2px_0_0_var(--accent)]" : ""
      }`}
      style={{ gridTemplateColumns: columns }}
      onContextMenu={(event: MouseEvent) => {
        // Text fields keep their own context menu (cut, copy, paste).
        if ((event.target as HTMLElement).closest("input, textarea, [contenteditable='true']")) return;
        openMenu(event);
      }}
    >
      <div role="gridcell" {...cellProps} className={`grid place-items-center ${cellFocus}`}>
        <SelectBox label={t("database.selection.selectNamed", { name: row.page.title || t("common.untitled") })} checked={selected} onClick={onSelect} />
      </div>
      <div role="gridcell" {...cellProps} className={`flex items-center gap-1 px-1.5 py-1 ${cellFocus}`}>
        <PageIcon page={row.page} size={16} fallback={false} className="ml-1" />
        <input
          data-app-undo
          value={row.page.title}
          onChange={(e) =>
            undoableRows(databaseId, doc, () => updatePage(workspaceDoc, row.page.id, { title: e.target.value }), {
              mergeKey: `title:${row.page.id}`,
            })
          }
          placeholder={t("common.untitled")}
          aria-label={t("database.row.name")}
          className="min-w-0 flex-1 rounded-[6px] bg-transparent px-1.5 py-1 text-[13.5px] font-medium outline-none placeholder:text-faint focus:bg-panel focus:ring-1 focus:ring-accent"
        />
        <button
          type="button"
          data-peek-opener
          onClick={() => onOpen(row.page.id)}
          className="hidden items-center gap-1 rounded-md border border-line-strong bg-panel px-1.5 py-0.5 text-[11px] font-semibold text-muted group-hover:flex hover:text-fg"
        >
          <ArrowUpRight className="size-3" /> {t("common.open")}
        </button>
      </div>
      {shown.map((property) => (
        <div key={property.id} role="gridcell" {...cellProps} className={`flex items-center border-l border-line px-1.5 py-0.5 ${cellFocus}`}>
          <ValueEditor databaseId={databaseId} doc={doc} property={property} rowId={row.page.id} raw={row.values[property.id]} />
        </div>
      ))}
      <div role="gridcell" {...cellProps} className={`grid place-items-center border-l border-line ${cellFocus}`}>
        <RowMenu handleRef={menuHandle} databaseId={databaseId} doc={doc} row={row} onOpen={onOpen} />
      </div>
    </div>
  );
}

/** The "⋯" button at the end of a table row, shown on hover. A right-click on the row opens it too. */
function RowMenu({
  handleRef,
  databaseId,
  doc,
  row,
  onOpen,
}: {
  handleRef: Ref<PopoverHandle>;
  databaseId: string;
  doc: Y.Doc;
  row: Row;
  onOpen: (rowId: string) => void;
}) {
  const t = useTranslation();
  const rowId = row.page.id;

  const duplicate = () => {
    void undoableRows(databaseId, doc, () => duplicateRow(databaseId, doc, rowId)).then(markCreated, (error: unknown) => {
      console.error("Could not duplicate the row", error);
      showError(t("toast.duplicateFailed"));
    });
  };

  return (
    <Popover
      placement="bottom-end"
      handleRef={handleRef}
      trigger={(triggerProps, open) => (
        <button
          type="button"
          {...triggerProps}
          // Keeps an open row peek from closing before the menu is used.
          data-peek-opener
          data-row-menu
          data-tooltip={t("database.row.actions")}
          aria-label={t("common.actionsFor", { name: row.page.title || t("common.untitled") })}
          className={`grid size-6 place-items-center rounded-md text-muted group-hover:opacity-100 hover:bg-hover hover:text-fg focus-visible:opacity-100 ${
            open ? "bg-hover text-fg opacity-100" : "opacity-0"
          }`}
        >
          <Ellipsis className="size-4" />
        </button>
      )}
    >
      {(close) => {
        const run = (action: () => void) => () => {
          close();
          action();
        };
        return (
          <div className="w-52">
            <MenuItem onClick={run(() => onOpen(rowId))}>
              <PanelRight className="size-3.5 text-muted" /> {t("database.row.openSidePeek")}
            </MenuItem>
            <MenuItem onClick={run(duplicate)}>
              <Copy className="size-3.5 text-muted" /> {t("common.duplicate")}
            </MenuItem>
            {!isLocalWorkspace() && (
              <MenuItem onClick={run(() => copyPageLink(rowId))}>
                <Link className="size-3.5 text-muted" /> {t("pages.copyLink")}
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuItem onClick={run(() => exitItem(rowId, () => archiveRow(databaseId, doc, rowId)))}>
              <Archive className="size-3.5 text-muted" /> {t("database.row.archive")}
            </MenuItem>
            <MenuItem danger onClick={run(() => exitItem(rowId, () => moveToTrash(rowId)))}>
              <Trash2 className="size-3.5" /> {t("common.delete")}
            </MenuItem>
          </div>
        );
      }}
    </Popover>
  );
}
