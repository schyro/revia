import { useState } from "react";
import type * as Y from "yjs";
import { ArrowLeft, Check, CircleCheck, Plus, Trash } from "lucide-react";
import {
  addOption,
  countOptionUses,
  optionColors,
  updateOption,
  type PropertyDefinition,
  type SelectOption,
} from "@revia/core";
import { deleteOption } from "../../lib/database";
import { undoableRows } from "../../lib/undo";
import { MenuItem, MenuLabel, MenuSeparator } from "../ui/Popover";
import { colorHex, nextOptionColor } from "./meta";
import { OptionChip } from "./OptionChip";
import { useTranslation } from "../../lib/i18n";

/**
 * Edits one option of a select or status property: name, color, "counts as done" and
 * delete. Deleting an option that rows use first asks where their values move. Every
 * change is part of the database's undo history.
 */
export function OptionEditMenu({
  databaseId,
  doc,
  property,
  option,
  close,
}: {
  databaseId: string;
  doc: Y.Doc;
  property: PropertyDefinition;
  option: SelectOption;
  close: () => void;
}) {
  const t = useTranslation();
  const [deleting, setDeleting] = useState(false);
  const isStatus = property.type === "status";
  const record = (fn: () => void, mergeKey?: string) => undoableRows(databaseId, doc, fn, mergeKey ? { mergeKey } : {});
  const remove = (moveTo: string | null) => {
    deleteOption(databaseId, doc, property.id, option, moveTo);
    close();
  };

  if (deleting) {
    const others = (property.options ?? []).filter((o) => o.id !== option.id);
    return (
      <div data-app-undo className="w-64">
        <button
          type="button"
          onClick={() => setDeleting(false)}
          className="flex items-center gap-1.5 rounded-[8px] px-2 py-1 text-[12.5px] text-muted hover:bg-hover hover:text-fg"
        >
          <ArrowLeft className="size-3.5" /> {t("common.back")}
        </button>
        <p className="px-2.5 pt-1.5 pb-1 text-[12.5px] text-muted">
          {t("database.option.deleteAndMoveCards", { name: option.name || t("common.untitled") })}
        </p>
        <div className="max-h-64 overflow-y-auto">
          {others.map((other) => (
            <MenuItem key={other.id} onClick={() => remove(other.id)}>
              <OptionChip color={other.color} dot={property.type === "status"}>
                {other.name || t("common.untitled")}
              </OptionChip>
            </MenuItem>
          ))}
          <MenuItem onClick={() => remove(null)}>
            <span className="text-muted">
              {property.name ? t("database.property.noValue", { name: property.name }) : t(isStatus ? "database.status.none" : "database.option.none")}
            </span>
          </MenuItem>
        </div>
      </div>
    );
  }

  return (
    <div data-app-undo className="w-64">
      <input
        autoFocus
        value={option.name}
        onChange={(e) =>
          record(() => updateOption(doc, property.id, option.id, { name: e.target.value }), `option-name:${option.id}`)
        }
        onKeyDown={(e) => e.key === "Enter" && close()}
        aria-label={t(isStatus ? "database.status.name" : "database.option.name")}
        className="mb-1 w-full rounded-[8px] border border-line bg-panel px-2.5 py-1.5 text-[13px] outline-none focus:border-accent"
      />
      <MenuLabel>{t("common.color")}</MenuLabel>
      <div className="flex flex-wrap px-1 pb-1">
        {optionColors.map((color) => (
          <button
            key={color}
            type="button"
            data-tooltip={t(`colors.${color}`)}
            aria-label={t("colors.named", { color: t(`colors.${color}`) })}
            aria-pressed={option.color === color}
            onClick={() => record(() => updateOption(doc, property.id, option.id, { color }))}
            className={`grid size-6 place-items-center rounded-full hover:bg-hover ${
              option.color === color ? "ring-1 ring-line-strong" : ""
            }`}
          >
            <span style={{ background: colorHex(color) }} className="grid size-3.5 place-items-center rounded-full">
              {option.color === color && <Check className="size-2.5 text-white" strokeWidth={3} />}
            </span>
          </button>
        ))}
      </div>
      {property.type === "status" && (
        <MenuItem onClick={() => record(() => updateOption(doc, property.id, option.id, { complete: !option.complete }))}>
          <CircleCheck className={`size-3.5 ${option.complete ? "text-accent" : "text-muted"}`} /> {t("database.option.markComplete")}
          {option.complete && <Check className="ml-auto size-3.5 text-accent" />}
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem
        danger
        onClick={() => {
          if (countOptionUses(doc, property.id, option.id) > 0) setDeleting(true);
          else remove(null);
        }}
      >
        <Trash className="size-3.5" /> {t(isStatus ? "database.status.delete" : "database.option.delete")}
      </MenuItem>
    </div>
  );
}

/**
 * Inline "+ Add status" field. Shows a button until clicked, then a text field that
 * adds an option on Enter and stays open for the next one; Escape or blur closes it.
 */
export function AddOptionField({
  databaseId,
  doc,
  property,
  className = "",
}: {
  databaseId: string;
  doc: Y.Doc;
  property: PropertyDefinition;
  className?: string;
}) {
  const t = useTranslation();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const options = property.options ?? [];
  const trimmed = name.trim();
  const duplicate = options.some((o) => o.name.trim().toLowerCase() === trimmed.toLowerCase());
  const isStatus = property.type === "status";
  const fieldLabel = t(isStatus ? "database.status.newName" : "database.option.newName");

  const add = () => {
    if (!trimmed || duplicate) return;
    undoableRows(databaseId, doc, () => addOption(doc, property.id, { name: trimmed, color: nextOptionColor(options.length) }));
    setName("");
  };

  if (!editing) {
    return (
      <button type="button" onClick={() => setEditing(true)} className={className}>
        <Plus className="size-3.5" /> {t(isStatus ? "database.status.add" : "database.option.add")}
      </button>
    );
  }

  return (
    <div>
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          } else if (e.key === "Escape") {
            e.stopPropagation();
            setName("");
            setEditing(false);
          }
        }}
        onBlur={() => {
          add();
          setName("");
          setEditing(false);
        }}
        placeholder={fieldLabel}
        aria-label={fieldLabel}
        className={`w-full rounded-[8px] border bg-panel px-2.5 py-1.5 text-[13px] outline-none placeholder:text-faint ${
          duplicate && trimmed ? "border-danger" : "border-line focus:border-accent"
        }`}
      />
      {duplicate && trimmed && <p className="px-1 pt-1 text-[11.5px] text-danger">{t(isStatus ? "database.status.alreadyExists" : "database.option.alreadyExists")}</p>}
    </div>
  );
}
