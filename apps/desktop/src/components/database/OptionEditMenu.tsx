import { useState } from "react";
import type * as Y from "yjs";
import { ArrowLeft, Check, CircleCheck, Plus, Trash } from "lucide-react";
import {
  addOption,
  countOptionUses,
  optionColors,
  removeOption,
  updateOption,
  type PropertyDefinition,
  type SelectOption,
} from "@revia/core";
import { undoableRows } from "../../lib/undo";
import { MenuItem, MenuLabel, MenuSeparator } from "../ui/Popover";
import { colorHex, nextOptionColor } from "./meta";
import { OptionChip } from "./OptionChip";

/** "status" or "option", for labels such as "Add status" and "Delete option". */
export function optionNoun(property: PropertyDefinition): string {
  return property.type === "status" ? "status" : "option";
}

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
  const [deleting, setDeleting] = useState(false);
  const noun = optionNoun(property);
  const record = (fn: () => void, mergeKey?: string) => undoableRows(databaseId, doc, fn, mergeKey ? { mergeKey } : {});
  const remove = (moveTo: string | null) => {
    record(() => removeOption(doc, property.id, option.id, { moveTo }));
    close();
  };

  if (deleting) {
    const others = (property.options ?? []).filter((o) => o.id !== option.id);
    return (
      <div className="w-64">
        <button
          type="button"
          onClick={() => setDeleting(false)}
          className="flex items-center gap-1.5 rounded-[8px] px-2 py-1 text-[12.5px] text-muted hover:bg-hover hover:text-fg"
        >
          <ArrowLeft className="size-3.5" /> Back
        </button>
        <p className="px-2.5 pt-1.5 pb-1 text-[12.5px] text-muted">
          Delete <span className="font-medium text-fg">{option.name || "Untitled"}</span> and move its cards to:
        </p>
        <div className="max-h-64 overflow-y-auto">
          {others.map((other) => (
            <MenuItem key={other.id} onClick={() => remove(other.id)}>
              <OptionChip color={other.color} dot={property.type === "status"}>
                {other.name || "Untitled"}
              </OptionChip>
            </MenuItem>
          ))}
          <MenuItem onClick={() => remove(null)}>
            <span className="text-muted">No {property.name || noun}</span>
          </MenuItem>
        </div>
      </div>
    );
  }

  return (
    <div className="w-64">
      <input
        autoFocus
        value={option.name}
        data-app-undo
        onChange={(e) =>
          record(() => updateOption(doc, property.id, option.id, { name: e.target.value }), `option-name:${option.id}`)
        }
        onKeyDown={(e) => e.key === "Enter" && close()}
        aria-label={`${noun === "status" ? "Status" : "Option"} name`}
        className="mb-1 w-full rounded-[8px] border border-line bg-panel px-2.5 py-1.5 text-[13px] outline-none focus:border-accent"
      />
      <MenuLabel>Color</MenuLabel>
      <div className="flex flex-wrap gap-0.5 px-2 pb-1">
        {optionColors.map((color) => (
          <button
            key={color}
            type="button"
            title={color}
            aria-label={`Color ${color}`}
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
          <CircleCheck className={`size-3.5 ${option.complete ? "text-accent" : "text-muted"}`} /> Counts as done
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
        <Trash className="size-3.5" /> Delete {noun}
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
  inputClassName = "",
}: {
  databaseId: string;
  doc: Y.Doc;
  property: PropertyDefinition;
  className?: string;
  inputClassName?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const options = property.options ?? [];
  const trimmed = name.trim();
  const duplicate = options.some((o) => o.name.trim().toLowerCase() === trimmed.toLowerCase());
  const noun = optionNoun(property);

  const add = () => {
    if (!trimmed || duplicate) return;
    undoableRows(databaseId, doc, () => addOption(doc, property.id, { name: trimmed, color: nextOptionColor(options.length) }));
    setName("");
  };

  if (!editing) {
    return (
      <button type="button" onClick={() => setEditing(true)} className={className}>
        <Plus className="size-3.5" /> Add {noun}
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
        placeholder={`New ${noun} name`}
        aria-label={`New ${noun} name`}
        className={`w-full rounded-[8px] border bg-panel px-2.5 py-1.5 text-[13px] outline-none placeholder:text-faint ${
          duplicate && trimmed ? "border-danger" : "border-line focus:border-accent"
        } ${inputClassName}`}
      />
      {duplicate && trimmed && <p className="px-1 pt-1 text-[11.5px] text-danger">That {noun} already exists.</p>}
    </div>
  );
}
