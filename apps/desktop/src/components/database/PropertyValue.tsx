import { useState } from "react";
import type * as Y from "yjs";
import { readValue, setValue, type PropertyDefinition } from "@revia/core";
import { valueWriter } from "../../lib/database";
import { DatePicker } from "../ui/DatePicker";
import { Popover } from "../ui/Popover";
import { formatDate } from "./meta";
import { OptionChip } from "./OptionChip";
import { OptionPicker } from "./OptionPicker";
import { PersonEditor, PersonView } from "./PersonValue";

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

function CheckBox({ checked, onClick }: { checked: boolean; onClick?: () => void }) {
  // The tick draws only when the user checks the box, not when a checked box first renders.
  const [toggled, setToggled] = useState(false);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={
        onClick &&
        (() => {
          setToggled(true);
          onClick();
        })
      }
      className={`m-press m-press-box grid size-4 place-items-center rounded-[5px] border ${
        checked ? "border-transparent bg-accent text-on-accent" : "border-line-strong bg-panel"
      }`}
    >
      {checked && (
        // Lucide "check" as a stroke that can be drawn.
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" className="size-3">
          <path d="M20 6 9 17l-5-5" pathLength={1} className={toggled ? "m-tick" : undefined} />
        </svg>
      )}
    </button>
  );
}

const inputClass =
  "w-full min-w-0 rounded-[6px] bg-transparent px-1.5 py-1 text-[13px] outline-none placeholder:text-faint hover:bg-hover focus:bg-panel focus:ring-1 focus:ring-accent";

/** Editable value for table cells and property lists. */
export function ValueEditor({
  doc,
  property,
  rowId,
  raw,
}: {
  doc: Y.Doc;
  property: PropertyDefinition;
  rowId: string;
  raw: unknown;
}) {
  const set = (value: unknown) => setValue(doc, rowId, property.id, value, valueWriter());
  const value = readValue(property, raw);

  switch (property.type) {
    case "text":
    case "url":
      return (
        <input
          value={(value as string | undefined) ?? ""}
          onChange={(e) => set(e.target.value === "" ? undefined : e.target.value)}
          placeholder="Empty"
          className={inputClass}
        />
      );
    case "number":
      return (
        <input
          type="number"
          value={(value as number | undefined) ?? ""}
          onChange={(e) => set(e.target.value === "" ? undefined : Number(e.target.value))}
          placeholder="Empty"
          className={`${inputClass} tabular-nums`}
        />
      );
    case "date":
      return <DatePicker value={value as string | undefined} onChange={set} />;
    case "person":
      return <PersonEditor ids={(value as string[] | undefined) ?? []} onChange={set} />;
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
              <ValueView property={property} raw={raw} /> {selected.length === 0 && <span className="text-[13px] text-faint">Empty</span>}
            </button>
          )}
        >
          {(close) => (
            <OptionPicker
              doc={doc}
              property={property}
              selected={selected}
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
      return <span className="px-1.5 text-[13px] text-faint">Not supported yet</span>;
  }
}
