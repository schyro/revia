import type { ReactNode } from "react";
import type * as Y from "yjs";
import { BellRing, Check, CircleCheck, EyeOff, Plus, Trash } from "lucide-react";
import {
  addProperty,
  readDatabaseSettings,
  readProperties,
  resolveDueProperty,
  setDueProperty,
  updateOption,
  updateProperty,
  updateView,
  optionColors,
  type DatabaseView,
  type PropertyDefinition,
} from "@revia/core";
import { MenuItem, MenuLabel, MenuSeparator, Popover } from "../ui/Popover";
import { isOptionType, propertyTypeMeta, selectableTypes } from "./meta";
import { ColorDot } from "./OptionChip";
import { useSession } from "../../lib/session";
import { useTranslation } from "../../lib/i18n";
import { deleteProperty } from "../../lib/database";
import { undoableRows } from "../../lib/undo";

/**
 * Header menu of a property: rename, change type, edit options, hide, delete. Every change
 * is part of the database's undo history.
 */
export function PropertyMenu({
  databaseId,
  doc,
  property,
  view,
  trigger,
}: {
  databaseId: string;
  doc: Y.Doc;
  property: PropertyDefinition;
  view?: DatabaseView;
  trigger: (props: Record<string, unknown>) => ReactNode;
}) {
  const t = useTranslation();
  const inTeamspace = useSession((s) => s.activeRepoId !== null);
  const record = (fn: () => void, mergeKey?: string) => undoableRows(databaseId, doc, fn, mergeKey ? { mergeKey } : {});
  const isDue =
    property.type === "date" &&
    resolveDueProperty(readProperties(doc), readDatabaseSettings(doc))?.id === property.id;
  return (
    <Popover contextMenu trigger={(props) => trigger(props)}>
      {(close) => (
        <div data-app-undo className="w-64">
          <input
            autoFocus
            value={property.name}
            onChange={(e) => record(() => updateProperty(doc, property.id, { name: e.target.value }), `property-name:${property.id}`)}
            onKeyDown={(e) => e.key === "Enter" && close()}
            aria-label={t("database.property.name")}
            className="mb-1 w-full rounded-[8px] border border-line bg-panel px-2.5 py-1.5 text-[13px] outline-none focus:border-accent"
          />
          <MenuLabel>{t("database.property.type")}</MenuLabel>
          <div className="grid grid-cols-2 gap-0.5">
            {selectableTypes(inTeamspace).map((type) => {
              const { labelKey, Icon } = propertyTypeMeta[type];
              return (
                <MenuItem
                  key={type}
                  active={property.type === type}
                  onClick={() => {
                    if (type !== property.type) record(() => updateProperty(doc, property.id, { type }));
                  }}
                >
                  <Icon className="size-3.5 text-muted" /> {t(labelKey)}
                </MenuItem>
              );
            })}
          </div>

          {property.type === "date" && (
            <>
              <MenuSeparator />
              <MenuItem active={isDue} onClick={() => record(() => setDueProperty(doc, isDue ? null : property.id))}>
                <BellRing className="size-3.5 text-muted" /> {t("database.property.useAsDueDate")}
                {isDue && <Check className="ml-auto size-3.5 text-accent" />}
              </MenuItem>
              <p className="px-2.5 pb-1 text-[11px] text-faint">{t("database.property.dueDateDescription")}</p>
            </>
          )}

          {isOptionType(property.type) && (property.options?.length ?? 0) > 0 && (
            <>
              <MenuLabel>{t("database.option.list")}</MenuLabel>
              {property.options?.map((option) => (
                <div key={option.id} className="flex items-center gap-2 px-2 py-0.5">
                  <button
                    type="button"
                    data-tooltip={t("icons.changeColor")}
                    aria-label={t("database.option.changeColor", { name: option.name })}
                    onClick={() => {
                      const index = optionColors.indexOf(option.color as (typeof optionColors)[number]);
                      const next = optionColors[(index + 1) % optionColors.length] ?? "gray";
                      record(() => updateOption(doc, property.id, option.id, { color: next }));
                    }}
                    className="grid size-5 place-items-center rounded hover:bg-hover"
                  >
                    <ColorDot color={option.color} />
                  </button>
                  <input
                    value={option.name}
                    onChange={(e) =>
                      record(() => updateOption(doc, property.id, option.id, { name: e.target.value }), `option-name:${option.id}`)
                    }
                    aria-label={t("database.option.name")}
                    className="min-w-0 flex-1 rounded-[6px] bg-transparent px-1.5 py-1 text-[13px] outline-none hover:bg-hover focus:bg-panel"
                  />
                  {property.type === "status" && (
                    <button
                      type="button"
                      data-tooltip={t("database.option.markComplete")}
                      aria-label={t("database.option.completeLabel", { name: option.name })}
                      aria-pressed={option.complete === true}
                      onClick={() => record(() => updateOption(doc, property.id, option.id, { complete: !option.complete }))}
                      className={`grid size-6 place-items-center rounded hover:bg-hover ${
                        option.complete ? "text-accent" : "text-faint"
                      }`}
                    >
                      <CircleCheck className="size-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </>
          )}

          <MenuSeparator />
          {view && (
            <MenuItem
              onClick={() => {
                record(() => updateView(doc, view.id, { hiddenProperties: [...view.hiddenProperties, property.id] }));
                close();
              }}
            >
              <EyeOff className="size-3.5 text-muted" /> {t("database.property.hideInView")}
            </MenuItem>
          )}
          <MenuItem
            danger
            onClick={() => {
              deleteProperty(databaseId, doc, property);
              close();
            }}
          >
            <Trash className="size-3.5" /> {t("database.property.delete")}
          </MenuItem>
        </div>
      )}
    </Popover>
  );
}

/** "+" button that adds a property of the chosen type. */
export function AddPropertyButton({ databaseId, doc, className = "" }: { databaseId: string; doc: Y.Doc; className?: string }) {
  const t = useTranslation();
  const inTeamspace = useSession((s) => s.activeRepoId !== null);
  return (
    <Popover
      trigger={(props) => (
        <button type="button" {...props} data-tooltip={t("database.property.add")} aria-label={t("database.property.add")} className={className}>
          <Plus className="size-4" />
        </button>
      )}
    >
      {(close) => (
        <div className="w-52">
          <MenuLabel>{t("database.property.add")}</MenuLabel>
          {selectableTypes(inTeamspace).map((type) => {
            const { labelKey, Icon } = propertyTypeMeta[type];
            return (
              <MenuItem
                key={type}
                onClick={() => {
                  undoableRows(databaseId, doc, () => addProperty(doc, { name: t(labelKey), type }));
                  close();
                }}
              >
                <Icon className="size-3.5 text-muted" /> {t(labelKey)}
              </MenuItem>
            );
          })}
        </div>
      )}
    </Popover>
  );
}
