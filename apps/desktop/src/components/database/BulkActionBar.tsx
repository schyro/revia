import { useState, type MouseEvent } from "react";
import type * as Y from "yjs";
import { Archive, Check, ChevronLeft, Minus, SquarePen, Trash2, X } from "lucide-react";
import { readValue, type PropertyDefinition } from "@revia/core";
import { setRowsValue, type Row } from "../../lib/database";
import { Calendar } from "../ui/DatePicker";
import { MenuItem, MenuLabel, Popover } from "../ui/Popover";
import { propertyTypeMeta } from "./meta";
import { OptionPicker } from "./OptionPicker";
import { PersonList } from "./PersonValue";
import { useTranslation } from "../../lib/i18n";

/** The selection checkbox of a row, or of the header ("mixed" when some rows are selected). */
export function SelectBox({
  label,
  checked,
  onClick,
}: {
  label: string;
  checked: boolean | "mixed";
  onClick: (range: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      // Keeps Shift+click from selecting the text between two rows.
      onMouseDown={(event: MouseEvent) => event.shiftKey && event.preventDefault()}
      onClick={(event) => onClick(event.shiftKey)}
      className="group/box grid size-7 place-items-center"
    >
      <span
        className={`grid size-4 place-items-center rounded-[5px] border ${
          checked ? "border-transparent bg-accent text-on-accent" : "border-line-strong bg-panel group-hover/box:border-accent"
        }`}
      >
        {checked === true && <Check className="size-3" strokeWidth={3} />}
        {checked === "mixed" && <Minus className="size-3" strokeWidth={3} />}
      </span>
    </button>
  );
}

const barButton = "flex items-center gap-1.5 rounded-[8px] px-2.5 py-1.5 text-[13px] hover:bg-hover";

/** Actions on the selected rows, stuck to the bottom of the screen under the table. */
export function BulkActionBar({
  databaseId,
  doc,
  properties,
  rows,
  onArchive,
  onTrash,
  onClear,
}: {
  databaseId: string;
  doc: Y.Doc;
  properties: PropertyDefinition[];
  rows: Row[];
  onArchive: () => void;
  onTrash: () => void;
  onClear: () => void;
}) {
  const t = useTranslation();
  return (
    <div className="pointer-events-none sticky bottom-4 z-30 mt-3 flex justify-center">
      <div
        role="toolbar"
        aria-label={t("database.selection.title")}
        className="pointer-events-auto flex items-center gap-1 rounded-[12px] border border-line-strong bg-panel-2 p-1 text-fg shadow-[0_16px_40px_-12px_rgba(0,0,0,0.45)]"
      >
        <span className="px-2.5 text-[13px] font-semibold tabular-nums">{t("database.selection.count", { count: rows.length })}</span>
        <Popover
          placement="top-start"
          trigger={(props) => (
            <button type="button" {...props} className={barButton}>
              <SquarePen className="size-3.5 text-muted" /> {t("database.property.setValue")}
            </button>
          )}
        >
          {(close) => <SetValue databaseId={databaseId} doc={doc} properties={properties} rows={rows} close={close} />}
        </Popover>
        <button type="button" onClick={onArchive} className={barButton}>
          <Archive className="size-3.5 text-muted" /> {t("database.selection.archive")}
        </button>
        <button type="button" onClick={onTrash} className={`${barButton} text-danger`}>
          <Trash2 className="size-3.5" /> {t("common.delete")}
        </button>
        <button type="button" data-tooltip={t("database.selection.clear")} aria-label={t("database.selection.clear")} onClick={onClear} className={barButton}>
          <X className="size-4 text-muted" />
        </button>
      </div>
    </div>
  );
}

/** Two steps in one menu: pick a property, then the value every selected row gets. */
function SetValue({
  databaseId,
  doc,
  properties,
  rows,
  close,
}: {
  databaseId: string;
  doc: Y.Doc;
  properties: PropertyDefinition[];
  rows: Row[];
  close: () => void;
}) {
  const t = useTranslation();
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const property = properties.find((p) => p.id === propertyId);

  if (!property) {
    return (
      <div className="max-h-72 w-56 overflow-y-auto">
        <MenuLabel>{t("database.property.setValue")}</MenuLabel>
        {properties.length === 0 && <p className="px-2.5 py-1 text-[12.5px] text-faint">{t("database.property.empty")}</p>}
        {properties.map((p) => {
          const { Icon } = propertyTypeMeta[p.type];
          return (
            <MenuItem key={p.id} onClick={() => setPropertyId(p.id)}>
              <Icon className="size-3.5 shrink-0 text-muted" />
              <span className="truncate">{p.name || t("common.untitled")}</span>
            </MenuItem>
          );
        })}
      </div>
    );
  }

  const apply = (next: (current: unknown) => unknown) => setRowsValue(databaseId, doc, rows, property.id, next);
  const applyAndClose = (value: unknown) => {
    apply(() => value);
    close();
  };

  // Single-value properties read as a scalar, so only arrays count as lists.
  const listOf = (raw: unknown): string[] => {
    const value = readValue(property, raw);
    return Array.isArray(value) ? value : [];
  };
  // Multi-value properties show what every selected row has.
  const common = listOf(rows[0]?.values[property.id]).filter((id) =>
    rows.every((row) => listOf(row.values[property.id]).includes(id)),
  );
  /** Adds `id` to every row, or removes it when all of them have it; other entries stay. */
  const toggleInAll = (id: string) => {
    const remove = common.includes(id);
    apply((current) => {
      const ids = listOf(current);
      if (ids.includes(id) !== remove) return current;
      const next = remove ? ids.filter((x) => x !== id) : [...ids, id];
      return next.length ? next : undefined;
    });
  };

  let editor;
  switch (property.type) {
    case "select":
    case "status": {
      const first = readValue(property, rows[0]?.values[property.id]) as string | undefined;
      const shared = first && rows.every((row) => row.values[property.id] === first) ? [first] : [];
      editor = <OptionPicker databaseId={databaseId} doc={doc} property={property} selected={shared} onToggle={applyAndClose} />;
      break;
    }
    case "multiSelect":
      editor = <OptionPicker databaseId={databaseId} doc={doc} property={property} selected={common} onToggle={toggleInAll} />;
      break;
    case "person":
      editor = <PersonList ids={common} onToggle={toggleInAll} />;
      break;
    case "date":
      editor = (
        <div className="w-[264px] p-2">
          <Calendar value={undefined} onPick={applyAndClose} />
        </div>
      );
      break;
    case "checkbox":
      editor = (
        <>
          <MenuItem onClick={() => applyAndClose(true)}>{t("database.value.checked")}</MenuItem>
          <MenuItem onClick={() => applyAndClose(undefined)}>{t("database.value.unchecked")}</MenuItem>
        </>
      );
      break;
    case "text":
    case "url":
    case "number":
      editor = <TextValue numeric={property.type === "number"} onSubmit={applyAndClose} />;
      break;
    default:
      editor = <p className="px-2.5 py-1 text-[13px] text-faint">{t("common.notSupported")}</p>;
  }

  return (
    <div className="min-w-56">
      <button
        type="button"
        onClick={() => setPropertyId(null)}
        className="mb-1 flex w-full items-center gap-1 rounded-[8px] px-1.5 py-1 text-left text-[12px] font-semibold text-muted hover:bg-hover"
      >
        <ChevronLeft className="size-3.5" /> {property.name || t("common.untitled")}
      </button>
      {editor}
      {property.type !== "checkbox" && (
        <MenuItem onClick={() => applyAndClose(undefined)}>
          <X className="size-3.5 text-muted" /> {t("database.value.clear")}
        </MenuItem>
      )}
    </div>
  );
}

/** Applies on Enter, so typing does not record an undo step per keystroke. */
function TextValue({ numeric, onSubmit }: { numeric: boolean; onSubmit: (value: string | number) => void }) {
  const t = useTranslation();
  const [text, setText] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (text !== "") onSubmit(numeric ? Number(text) : text);
      }}
    >
      <input
        autoFocus
        type={numeric ? "number" : "text"}
        step="any"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={t("database.value.enterHint")}
        aria-label={t("common.value")}
        className="mb-1 w-full rounded-[8px] border border-line bg-panel px-2.5 py-1.5 text-[13px] outline-none placeholder:text-faint focus:border-accent"
      />
    </form>
  );
}
