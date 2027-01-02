import type * as Y from "yjs";
import { ArrowUpDown, Plus, X } from "lucide-react";
import { TITLE_PROPERTY, updateView, type DatabaseView, type PropertyDefinition, type ViewSort } from "@revia/core";
import { undoableRows } from "../../lib/undo";
import { Popover } from "../ui/Popover";
import { MiniSelect, ToolbarCount } from "./ViewFilterMenu";
import { useTranslation } from "../../lib/i18n";

export function ViewSortMenu({
  databaseId,
  doc,
  view,
  properties,
}: {
  databaseId: string;
  doc: Y.Doc;
  view: DatabaseView;
  properties: PropertyDefinition[];
}) {
  const t = useTranslation();
  const targets = [
    { id: TITLE_PROPERTY, name: t("common.title") },
    ...properties.map((p) => ({ id: p.id, name: p.name || t("common.untitled") })),
  ];
  const write = (sorts: ViewSort[]) => undoableRows(databaseId, doc, () => updateView(doc, view.id, { sorts }));
  const patch = (index: number, change: Partial<ViewSort>) =>
    write(view.sorts.map((s, i) => (i === index ? { ...s, ...change } : s)));

  const add = () => {
    const used = new Set(view.sorts.map((s) => s.propertyId));
    const next = targets.find((t) => !used.has(t.id)) ?? targets[0]!;
    write([...view.sorts, { propertyId: next.id, direction: "asc" }]);
  };

  return (
    <Popover
      placement="bottom-end"
      trigger={(props) => (
        <ToolbarCount label={t("database.sort.title")} count={view.sorts.length} icon={<ArrowUpDown className="size-3.5" />} props={props} />
      )}
    >
      {() => (
        <div data-app-undo className="w-[340px] p-1">
          {view.sorts.length === 0 && (
            <p className="px-2 py-1.5 text-[12.5px] text-faint">{t("database.sort.empty")}</p>
          )}
          {view.sorts.map((sort, index) => {
            const known = targets.some((t) => t.id === sort.propertyId);
            return (
              <div key={index} className="mb-1 flex items-center gap-1.5">
                <MiniSelect
                  label={t("database.sort.property")}
                  className="flex-1"
                  value={known ? sort.propertyId : ""}
                  onChange={(id) => patch(index, { propertyId: id })}
                >
                  {!known && <option value="">{t("database.property.deleted")}</option>}
                  {targets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </MiniSelect>
                <MiniSelect
                  label={t("database.sort.direction")}
                  value={sort.direction}
                  onChange={(direction) => patch(index, { direction: direction === "desc" ? "desc" : "asc" })}
                >
                  <option value="asc">{t("database.sort.ascending")}</option>
                  <option value="desc">{t("database.sort.descending")}</option>
                </MiniSelect>
                <button
                  type="button"
                  data-tooltip={t("database.sort.remove")}
                  aria-label={t("database.sort.remove")}
                  onClick={() => write(view.sorts.filter((_, i) => i !== index))}
                  className="grid size-7 shrink-0 place-items-center rounded-md text-faint hover:bg-hover hover:text-danger"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={add}
            className="flex w-full items-center gap-1.5 rounded-[8px] px-2 py-1.5 text-left text-[13px] text-muted hover:bg-hover hover:text-fg"
          >
            <Plus className="size-3.5" /> {t("database.sort.add")}
          </button>
        </div>
      )}
    </Popover>
  );
}
