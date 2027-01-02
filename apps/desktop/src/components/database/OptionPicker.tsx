import { useState } from "react";
import type * as Y from "yjs";
import { Check, Plus, Trash } from "lucide-react";
import { addOption, type PropertyDefinition } from "@revia/core";
import { deleteOption } from "../../lib/database";
import { undoableRows } from "../../lib/undo";
import { nextOptionColor } from "./meta";
import { OptionChip } from "./OptionChip";
import { useTranslation } from "../../lib/i18n";
import { Trans } from "../ui/Trans";

/** Search, pick, create and delete options of a select-like property. */
export function OptionPicker({
  databaseId,
  doc,
  property,
  selected,
  onToggle,
}: {
  databaseId: string;
  doc: Y.Doc;
  property: PropertyDefinition;
  selected: string[];
  onToggle: (optionId: string) => void;
}) {
  const t = useTranslation();
  const [query, setQuery] = useState("");
  const options = property.options ?? [];
  const trimmed = query.trim();
  const filtered = options.filter((o) => o.name.toLowerCase().includes(trimmed.toLowerCase()));
  const exact = options.some((o) => o.name.toLowerCase() === trimmed.toLowerCase());

  const create = () => {
    if (!trimmed || exact) return;
    // Picking the new option joins this history entry, so one undo takes back both.
    undoableRows(databaseId, doc, () => {
      const created = addOption(doc, property.id, { name: trimmed, color: nextOptionColor(options.length) });
      onToggle(created);
    });
    setQuery("");
  };

  return (
    <div className="w-60">
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (filtered[0] && trimmed) onToggle(filtered[0].id);
          else create();
        }}
        placeholder={options.length ? t("database.option.searchOrCreate") : t("database.option.createHint")}
        className="mb-1 w-full rounded-[8px] border border-line bg-panel px-2.5 py-1.5 text-[13px] outline-none placeholder:text-faint focus:border-accent"
      />
      <div className="max-h-64 overflow-y-auto">
        {filtered.map((option) => (
          <div
            key={option.id}
            role="option"
            aria-selected={selected.includes(option.id)}
            onClick={() => onToggle(option.id)}
            className="group flex cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1.5 hover:bg-hover"
          >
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
        {trimmed && !exact && (
          <button
            type="button"
            onClick={create}
            className="flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[13px] text-muted hover:bg-hover"
          >
            <Plus className="size-3.5" />
            <span className="min-w-0 truncate">
              <Trans messageKey="database.option.createNamed" values={{ name: <OptionChip color="gray">{trimmed}</OptionChip> }} />
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
