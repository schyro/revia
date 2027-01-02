import type * as Y from "yjs";
import { readValue, setValue, type PropertyDefinition } from "@revia/core";
import { valueWriter } from "../../lib/database";
import { undoableRows } from "../../lib/undo";
import { CheckBox } from "../ui/CheckBox";
import { DatePicker } from "../ui/DatePicker";
import { Popover } from "../ui/Popover";
import { formatDate } from "./meta";
import { OptionChip } from "./OptionChip";
import { OptionPicker } from "./OptionPicker";
import { PersonEditor, PersonView } from "./PersonValue";
import { useTranslation } from "../../lib/i18n";

/** Read-only rendering of a value; returns null when empty. */
export function ValueView({ property, raw }: { property: PropertyDefinition; raw: unknown }) {
  const value = readValue(property, raw);
  if (value === undefined || value === "") return null;
  const options = property.options ?? [];

  switch (property.type) {
    case "select":
    case "status": {
      const option = options.find((o) => o.id === value);
      return option ? (
        <OptionChip color={option.color} dot={property.type === "status"}>
          {option.name}
        </OptionChip>
      ) : null;
    }
    case "multiSelect":
      return (
        <span className="flex flex-wrap gap-1">
          {(value as string[]).map((id) => {
            const option = options.find((o) => o.id === id);
            return option ? (
              <OptionChip key={id} color={option.color}>
                {option.name}
              </OptionChip>
            ) : null;
          })}
        </span>
      );
    case "date":
      return <span className="text-[12.5px] text-muted">{formatDate(value as string)}</span>;
    case "checkbox":
      return value ? <CheckBox checked /> : null;
    case "person":
      return <PersonView ids={value as string[]} compact />;
    case "number":
      return <span className="text-[13px] tabular-nums">{String(value)}</span>;
    default:
      return <span className="truncate text-[13px]">{String(value)}</span>;
  }
}

const inputClass =
  "w-full min-w-0 rounded-[6px] bg-transparent px-1.5 py-1 text-[13px] outline-none placeholder:text-faint hover:bg-hover focus:bg-panel focus:ring-1 focus:ring-accent";

/** Editable value for table cells and property lists. Edits go in the database's undo history. */
export function ValueEditor({
  databaseId,
  doc,
  property,
  rowId,
  raw,
}: {
  databaseId: string;
  doc: Y.Doc;
  property: PropertyDefinition;
  rowId: string;
  raw: unknown;
}) {
  const t = useTranslation();
  const set = (value: unknown, opts?: { mergeKey: string }) =>
    undoableRows(databaseId, doc, () => setValue(doc, rowId, property.id, value, valueWriter()), opts);
  /** Typing in a field undoes as a whole, not letter by letter. */
  const type = (value: unknown) => set(value, { mergeKey: `value:${rowId}:${property.id}` });
  const value = readValue(property, raw);

  switch (property.type) {
    case "text":
    case "url":
      return (
        <input
          data-app-undo
          value={(value as string | undefined) ?? ""}
          onChange={(e) => type(e.target.value === "" ? undefined : e.target.value)}
          placeholder={t("common.empty")}
          className={inputClass}
        />
      );
    case "number":
      return (
        <input
          data-app-undo
          type="number"
          value={(value as number | undefined) ?? ""}
          onChange={(e) => type(e.target.value === "" ? undefined : Number(e.target.value))}
          placeholder={t("common.empty")}
          className={`${inputClass} tabular-nums`}
        />
      );
    case "date":
      return <DatePicker value={value as string | undefined} onChange={(next) => set(next)} />;
    case "person":
      return <PersonEditor ids={(value as string[] | undefined) ?? []} onChange={(next) => set(next)} />;
    case "checkbox":
      return (
        <div className="px-1.5 py-1">
          <CheckBox checked={value === true} onClick={() => set(value === true ? undefined : true)} />
        </div>
      );
    case "select":
    case "status":
    case "multiSelect": {
      const multi = property.type === "multiSelect";
      const selected = multi ? ((value as string[] | undefined) ?? []) : value ? [value as string] : [];
      return (
        <Popover
          trigger={(props) => (
            <button
              type="button"
              {...props}
              className="flex min-h-7 w-full min-w-0 items-center rounded-[6px] px-1.5 py-1 text-left hover:bg-hover"
            >
              <ValueView property={property} raw={raw} /> {selected.length === 0 && <span className="text-[13px] text-faint">{t("common.empty")}</span>}
            </button>
          )}
        >
          {(close) => (
            <OptionPicker
              databaseId={databaseId}
              doc={doc}
              property={property}
              selected={selected}
              {...(multi ? {} : { onKeep: close })}
              onToggle={(id) => {
                if (multi) {
                  const next = selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id];
                  set(next.length ? next : undefined);
                } else {
                  set(selected[0] === id ? undefined : id);
                  close();
                }
              }}
            />
          )}
        </Popover>
      );
    }
    default:
      return <span className="px-1.5 text-[13px] text-faint">{t("common.notSupported")}</span>;
  }
}
