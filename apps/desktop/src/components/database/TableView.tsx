import type * as Y from "yjs";
import { ArrowUpRight, Plus, Type } from "lucide-react";
import { updatePage, type DatabaseView, type PropertyDefinition } from "@revia/core";
import { createRow, filterPrefill, type Row } from "../../lib/database";
import { undoableRows } from "../../lib/undo";
import { workspaceDoc } from "../../lib/workspace";
import { PageIcon } from "../PageIcon";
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
          <div
            key={row.page.id}
            role="row"
            className="group grid border-b border-line hover:bg-hover/50"
            style={{ gridTemplateColumns: columns }}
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
            <div className="border-l border-line" />
          </div>
        ))}

        <button
          type="button"
          onClick={() =>
            undoableRows(databaseId, doc, () =>
              createRow(databaseId, doc, { afterId: last?.page.id ?? null, values: filterPrefill(view, properties) }),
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
