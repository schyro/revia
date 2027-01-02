import { useState } from "react";
import type * as Y from "yjs";
import { Check, Plus, Trash } from "lucide-react";
import { addOption, type PropertyDefinition } from "@revia/core";
import { deleteOption } from "../../lib/database";
import { undoableRows } from "../../lib/undo";
import { nextOptionColor, propertyTypeMeta } from "./meta";
import { OptionChip } from "./OptionChip";
import { pickerInputClass, usePickerList } from "./usePickerList";
import { useTranslation } from "../../lib/i18n";
import { Trans } from "../ui/Trans";

/** Key of the "create" row; option ids are never empty. */
const CREATE = "";

/** Search, pick, create and delete options of a select-like property. */
export function OptionPicker({
  databaseId,
  doc,
  property,
  selected,
  onToggle,
  onKeep,
}: {
  databaseId: string;
  doc: Y.Doc;
  property: PropertyDefinition;
  selected: string[];
  onToggle: (optionId: string) => void;
  /** Enter on the option that is already selected; without it Enter toggles like a click. */
  onKeep?: () => void;
}) {
  const t = useTranslation();
  const [query, setQuery] = useState("");
  const options = property.options ?? [];
  const multi = property.type === "multiSelect";
  const exactMatch = (text: string) => options.find((o) => o.name.toLowerCase() === text.trim().toLowerCase());
  const trimmed = query.trim();
  const filtered = options.filter((o) => o.name.toLowerCase().includes(trimmed.toLowerCase()));
  const canCreate = trimmed !== "" && !exactMatch(trimmed);

  const create = () => {
    // Picking the new option joins this history entry, so one undo takes back both.
    const id = undoableRows(databaseId, doc, () => {
      const created = addOption(doc, property.id, { name: trimmed, color: nextOptionColor(options.length) });
      onToggle(created);
      return created;
    });
    setQuery("");
    setActive(id);
  };

  const { inputProps, listProps, rowProps, home, setActive } = usePickerList({
    rows: [...filtered.map((o) => o.id), ...(canCreate ? [CREATE] : [])],
    selected,
    onPick: (key) => (key === CREATE ? create() : onToggle(key)),
    onKeep,
    onRemoveLast: multi ? onToggle : undefined,
  });
  const hint = options.length ? t("database.option.searchOrCreate") : t("database.option.createHint");

  return (
    // While there is search text, Ctrl+Z belongs to the field.
    <div data-app-undo={query === "" || undefined} className="w-60">
      <input
        autoFocus
        {...inputProps}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          home(e.target.value.trim() !== "", exactMatch(e.target.value)?.id);
        }}
        placeholder={hint}
        aria-label={hint}
        className={pickerInputClass}
      />
      <div
        {...listProps}
        aria-multiselectable={multi}
        aria-label={property.name || t(propertyTypeMeta[property.type].labelKey)}
        className="relative max-h-64 overflow-y-auto"
      >
        {filtered.map((option) => (
          <div key={option.id} {...rowProps(option.id)}>
            <span className="min-w-0 flex-1">
              <OptionChip color={option.color} dot={property.type === "status"}>
                {option.name}
              </OptionChip>
            </span>
            {selected.includes(option.id) && <Check className="size-3.5 text-accent" />}
            <button
              type="button"
              data-tooltip={t("database.option.delete")}
              aria-label={t("database.option.deleteNamed", { name: option.name })}
              onClick={(e) => {
                e.stopPropagation();
                deleteOption(databaseId, doc, property.id, option);
              }}
              className="hidden size-5 place-items-center rounded text-faint group-hover:grid hover:text-danger"
            >
              <Trash className="size-3" />
            </button>
          </div>
        ))}
        {canCreate && (
          <div {...rowProps(CREATE)}>
            <Plus className="size-3.5 shrink-0 text-muted" />
            <span className="min-w-0 truncate text-muted">
              <Trans messageKey="database.option.createNamed" values={{ name: <OptionChip color="gray">{trimmed}</OptionChip> }} />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
