import { useState, type CSSProperties } from "react";
import type * as Y from "yjs";
import { Archive, Check, ChevronLeft, ChevronRight, CircleDot, Copy, Ellipsis, PanelRight, Pencil, Trash2 } from "lucide-react";
import { readValue, setValue, type PropertyDefinition } from "@revia/core";
import { archiveRow, deleteRow, type Row } from "../../lib/database";
import { duplicateRow } from "../../lib/templates";
import { undoableRows } from "../../lib/undo";
import { MenuItem, MenuLabel, MenuSeparator, Popover } from "../ui/Popover";
import { colorHex } from "./meta";

type CardMenuProps = {
  databaseId: string;
  doc: Y.Doc;
  /** The property the board is grouped by; the submenu changes its value. */
  groupBy: PropertyDefinition;
  row: Row;
  onOpen: (rowId: string) => void;
  onRename: () => void;
};

/** The "⋯" button in a board card's corner, shown on hover. */
export function CardMenu(props: CardMenuProps) {
  return (
    <Popover
      placement="bottom-end"
      // Taking focus back would blur the rename input and end the rename at once.
      returnFocus={false}
      trigger={(triggerProps, open) => (
        <button
          type="button"
          {...triggerProps}
          // Keeps an open row peek from closing before the menu is used.
          data-peek-opener
          title="Card actions"
          aria-label={`Actions for ${props.row.page.title || "Untitled"}`}
          className={`absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-md border border-line-strong bg-panel-2 text-muted group-hover/card:opacity-100 hover:bg-hover hover:text-fg focus-visible:opacity-100 ${
            open ? "opacity-100" : "opacity-0"
          }`}
        >
          <Ellipsis className="size-4" />
        </button>
      )}
    >
      {(close) => <CardMenuItems {...props} close={close} />}
    </Popover>
  );
}

function CardMenuItems({ databaseId, doc, groupBy, row, onOpen, onRename, close }: CardMenuProps & { close: () => void }) {
  // The options replace the menu in place; a nested popover would dismiss its parent.
  const [choosing, setChoosing] = useState(false);
  const rowId = row.page.id;

  const run = (action: () => void) => () => {
    close();
    action();
  };

  if (choosing) {
    const current = readValue(groupBy, row.values[groupBy.id]);
    const options = [...(groupBy.options ?? []), { id: undefined, name: `No ${groupBy.name}`, color: "gray" }];
    return (
      <div className="w-52">
        <MenuItem onClick={() => setChoosing(false)}>
          <ChevronLeft className="size-3.5 text-muted" /> Back
        </MenuItem>
        <MenuLabel>{groupBy.name}</MenuLabel>
        {options.map((option) => (
          <MenuItem
            key={option.id ?? ""}
            active={option.id === current}
            onClick={run(() => {
              if (option.id !== current) undoableRows(databaseId, doc, () => setValue(doc, rowId, groupBy.id, option.id));
            })}
          >
            <span style={{ "--c": colorHex(option.color) } as CSSProperties} className="size-2 shrink-0 rounded-full bg-(--c)" />
            <span className="min-w-0 flex-1 truncate">{option.name || "Untitled"}</span>
            {option.id === current && <Check className="size-3.5 text-muted" />}
          </MenuItem>
        ))}
      </div>
    );
  }

  const duplicate = () => {
    void undoableRows(databaseId, doc, () => duplicateRow(databaseId, doc, rowId)).catch((error: unknown) =>
      console.error("Could not duplicate the row", error),
    );
  };

  return (
    <div className="w-52">
      <MenuItem onClick={run(() => onOpen(rowId))}>
        <PanelRight className="size-3.5 text-muted" /> Open in side peek
      </MenuItem>
      <MenuItem onClick={run(onRename)}>
        <Pencil className="size-3.5 text-muted" /> Rename
      </MenuItem>
      <MenuItem onClick={() => setChoosing(true)}>
        <CircleDot className="size-3.5 text-muted" />
        <span className="min-w-0 flex-1 truncate">Change {groupBy.name.toLowerCase()}</span>
        <ChevronRight className="size-3.5 text-faint" />
      </MenuItem>
      <MenuItem onClick={run(duplicate)}>
        <Copy className="size-3.5 text-muted" /> Duplicate
      </MenuItem>
      <MenuSeparator />
      <MenuItem onClick={run(() => archiveRow(databaseId, doc, rowId))}>
        <Archive className="size-3.5 text-muted" /> Archive
      </MenuItem>
      <MenuItem danger onClick={run(() => deleteRow(databaseId, doc, rowId))}>
        <Trash2 className="size-3.5" /> Delete
      </MenuItem>
    </div>
  );
}
