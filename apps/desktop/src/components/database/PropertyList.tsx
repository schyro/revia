import type * as Y from "yjs";
import type { PropertyDefinition } from "@revia/core";
import { propertyTypeMeta } from "./meta";
import { AddPropertyButton, PropertyMenu } from "./PropertyMenu";
import { ValueEditor } from "./PropertyValue";
import { useTranslation } from "../../lib/i18n";

/** Vertical list of a row's properties, used in the side peek and on full row pages. */
export function PropertyList({
  databaseId,
  doc,
  properties,
  rowId,
  values,
}: {
  databaseId: string;
  doc: Y.Doc;
  properties: PropertyDefinition[];
  rowId: string;
  values: Record<string, unknown>;
}) {
  const t = useTranslation();
  return (
    <div className="flex flex-col gap-0.5">
      {properties.map((property) => {
        const { Icon } = propertyTypeMeta[property.type];
        return (
          <div key={property.id} className="grid grid-cols-[150px_1fr] items-center gap-2">
            <PropertyMenu
              databaseId={databaseId}
              doc={doc}
              property={property}
              trigger={(props) => (
                <button
                  type="button"
                  {...props}
                  className="flex min-w-0 items-center gap-2 rounded-[6px] px-1.5 py-1 text-left text-[13px] text-muted hover:bg-hover"
                >
                  <Icon className="size-3.5 shrink-0" />
                  <span className="truncate">{property.name || t("common.untitled")}</span>
                </button>
              )}
            />
            <ValueEditor databaseId={databaseId} doc={doc} property={property} rowId={rowId} raw={values[property.id]} />
          </div>
        );
      })}
      <div className="mt-1 flex items-center gap-2 text-[13px] text-faint">
        <AddPropertyButton databaseId={databaseId} doc={doc} className="grid size-7 place-items-center rounded-[6px] hover:bg-hover hover:text-fg" />
        {t("database.addPropertyHint")}
      </div>
    </div>
  );
}
