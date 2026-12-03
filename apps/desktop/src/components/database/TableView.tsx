import { useRef, type MouseEvent, type Ref } from "react";
import type * as Y from "yjs";
import { Archive, ArrowUpRight, Copy, Ellipsis, PanelRight, Plus, Trash2, Type } from "lucide-react";
import { updatePage, type DatabaseView, type PropertyDefinition } from "@revia/core";
import { archiveRow, createRow, filterPrefill, type Row } from "../../lib/database";
import { duplicateRow } from "../../lib/templates";
import { moveToTrash } from "../../lib/trash";
import { undoableRows } from "../../lib/undo";
import { workspaceDoc } from "../../lib/workspace";
import { exitThen, markCreated, useGrowIn } from "../../lib/motion";
import { PageIcon } from "../PageIcon";
import { MenuItem, MenuSeparator, openContextMenu, Popover, type PopoverHandle } from "../ui/Popover";
import { propertyTypeMeta } from "./meta";
import { AddPropertyButton, PropertyMenu } from "./PropertyMenu";
import { ValueEditor } from "./PropertyValue";

export function TableView({
  databaseId,
  doc,
  view,
  properties,
  rows,
  onOpen,
}: {
  databaseId: string;
  doc: Y.Doc;
  view: DatabaseView;
  properties: PropertyDefinition[];
  rows: Row[];
  onOpen: (rowId: string) => void;
}) {
  const shown = properties.filter((p) => !view.hiddenProperties.includes(p.id));
  const columns = `minmax(260px, 2fr) repeat(${shown.length}, minmax(160px, 1fr)) 44px`;
  const last = rows[rows.length - 1];

  return (
    <div className="overflow-x-auto rounded-card border border-line bg-panel/60">
      <div className="min-w-max" role="table">
        <div role="row" className="grid border-b border-line text-[12.5px] text-muted" style={{ gridTemplateColumns: columns }}>
          <div role="columnheader" className="flex items-center gap-2 px-3 py-2">
            <Type className="size-3.5" /> Name
          </div>
          {shown.map((property) => {
            const { Icon } = propertyTypeMeta[property.type];
            return (
              <PropertyMenu
                key={property.id}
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
                    <span className="truncate">{property.name || "Untitled"}</span>
                  </button>
                )}
              />
            );
          })}
          <div className="grid place-items-center border-l border-line">
            <AddPropertyButton doc={doc} className="grid size-7 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg" />
          </div>
        </div>

        {rows.map((row) => (
          <TableRow key={row.page.id} databaseId={databaseId} doc={doc} row={row} shown={shown} columns={columns} onOpen={onOpen} />
        ))}

        <button
          type="button"
          onClick={() =>
            markCreated(
              undoableRows(databaseId, doc, () =>
                createRow(databaseId, doc, { afterId: last?.page.id ?? null, values: filterPrefill(view, properties) }),
              ),
            )
          }
          className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[13px] text-faint hover:bg-hover hover:text-fg"
        >
          <Plus className="size-3.5" /> New
        </button>
      </div>
    </div>
  );
}

function TableRow({
  databaseId,
  doc,
  row,
  shown,
  columns,
  onOpen,
}: {
  databaseId: string;
  doc: Y.Doc;
  row: Row;
  shown: PropertyDefinition[];
  columns: string;
  onOpen: (rowId: string) => void;
}) {
  const menuHandle = useRef<PopoverHandle>(null);
  const openMenu = openContextMenu(menuHandle);
  const rowRef = useRef<HTMLDivElement>(null);
  useGrowIn(row.page.id, rowRef);

  return (
    <div
      ref={rowRef}
      data-table-row={row.page.id}
      role="row"
      className="group grid border-b border-line hover:bg-hover/50"
      style={{ gridTemplateColumns: columns }}
      onContextMenu={(event: MouseEvent) => {
        // Text fields keep their own context menu (cut, copy, paste).
        if ((event.target as HTMLElement).closest("input, textarea, [contenteditable='true']")) return;
        openMenu(event);
      }}
    >
      <div role="cell" className="flex items-center gap-1 px-1.5 py-1">
        <PageIcon page={row.page} size={16} fallback={false} className="ml-1" />
        <input
          data-app-undo
          value={row.page.title}
          onChange={(e) =>
            undoableRows(databaseId, doc, () => updatePage(workspaceDoc, row.page.id, { title: e.target.value }), {
              mergeKey: `title:${row.page.id}`,
            })
          }
          placeholder="Untitled"
          aria-label="Row title"
          className="min-w-0 flex-1 rounded-[6px] bg-transparent px-1.5 py-1 text-[13.5px] font-medium outline-none placeholder:text-faint focus:bg-panel focus:ring-1 focus:ring-accent"
        />
        <button
          type="button"
          data-peek-opener
          onClick={() => onOpen(row.page.id)}
          className="hidden items-center gap-1 rounded-md border border-line-strong bg-panel px-1.5 py-0.5 text-[11px] font-semibold text-muted group-hover:flex hover:text-fg"
        >
          <ArrowUpRight className="size-3" /> Open
        </button>
      </div>
      {shown.map((property) => (
        <div key={property.id} role="cell" className="flex items-center border-l border-line px-1.5 py-0.5">
          <ValueEditor doc={doc} property={property} rowId={row.page.id} raw={row.values[property.id]} />
        </div>
      ))}
      <div className="grid place-items-center border-l border-line">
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
  const rowId = row.page.id;

  const duplicate = () => {
    void undoableRows(databaseId, doc, () => duplicateRow(databaseId, doc, rowId)).then(markCreated, (error: unknown) =>
      console.error("Could not duplicate the row", error),
    );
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
          title="Row actions"
          aria-label={`Actions for ${row.page.title || "Untitled"}`}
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
              <PanelRight className="size-3.5 text-muted" /> Open in side peek
            </MenuItem>
            <MenuItem onClick={run(duplicate)}>
              <Copy className="size-3.5 text-muted" /> Duplicate
            </MenuItem>
            <MenuSeparator />
            <MenuItem onClick={run(() => exitThen(rowElement(rowId), () => archiveRow(databaseId, doc, rowId)))}>
              <Archive className="size-3.5 text-muted" /> Archive
            </MenuItem>
            <MenuItem danger onClick={run(() => exitThen(rowElement(rowId), () => moveToTrash(rowId)))}>
              <Trash2 className="size-3.5" /> Delete
            </MenuItem>
          </div>
        );
      }}
    </Popover>
  );
}

/** The table row of a row id, which closes before the row is archived or deleted. */
function rowElement(rowId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-table-row="${CSS.escape(rowId)}"]`);
}
