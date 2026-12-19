import type { CSSProperties, Ref } from "react";
import type * as Y from "yjs";
import { Archive, Check, CircleDot, Copy, Ellipsis, Link, PanelRight, Pencil, Trash2 } from "lucide-react";
import { readValue, setValue, type PropertyDefinition } from "@revia/core";
import { archiveRow, type Row } from "../../lib/database";
import { moveToTrash } from "../../lib/trash";
import { showError } from "../../lib/toast";
import { duplicateRow } from "../../lib/templates";
import { exitItem, markCreated } from "../../lib/motion";
import { undoableRows } from "../../lib/undo";
import { MenuItem, MenuSeparator, Popover, Submenu, type PopoverHandle } from "../ui/Popover";
import { colorHex } from "./meta";
import { useTranslation } from "../../lib/i18n";
import { copyPageLink } from "../../lib/page-link";
import { isLocalWorkspace } from "../../lib/workspace";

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
export function CardMenu({ handleRef, ...props }: CardMenuProps & { handleRef?: Ref<PopoverHandle> }) {
  const t = useTranslation();
  return (
    <Popover
      placement="bottom-end"
      handleRef={handleRef}
      // Taking focus back would blur the rename input and end the rename at once.
      returnFocus={false}
      trigger={(triggerProps, open) => (
        <button
          type="button"
          {...triggerProps}
          // Keeps an open row peek from closing before the menu is used.
          data-peek-opener
          data-tooltip={t("database.card.actions")}
          aria-label={t("common.actionsFor", { name: props.row.page.title || t("common.untitled") })}
          className={`absolute top-2 right-2 grid size-6 place-items-center rounded-md text-muted group-hover/card:opacity-100 hover:bg-hover hover:text-fg focus-visible:opacity-100 ${
            open ? "bg-hover text-fg opacity-100" : "opacity-0"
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
  const t = useTranslation();
  const rowId = row.page.id;
  const current = readValue(groupBy, row.values[groupBy.id]);
  const options = [...(groupBy.options ?? []), { id: undefined, name: t("database.property.noValue", { name: groupBy.name }), color: "gray" }];

  const run = (action: () => void) => () => {
    close();
    action();
  };

  const duplicate = () => {
    void undoableRows(databaseId, doc, () => duplicateRow(databaseId, doc, rowId)).then(markCreated, (error: unknown) => {
      console.error("Could not duplicate the row", error);
      showError(t("toast.duplicateFailed"));
    });
  };

  return (
    <div className="w-52">
      <MenuItem onClick={run(() => onOpen(rowId))}>
        <PanelRight className="size-3.5 text-muted" /> {t("database.row.openSidePeek")}
      </MenuItem>
      <MenuItem onClick={run(onRename)}>
        <Pencil className="size-3.5 text-muted" /> {t("common.rename")}
      </MenuItem>
      <Submenu
        label={
          <>
            <CircleDot className="size-3.5 text-muted" />
            <span className="min-w-0 flex-1 truncate">{t("database.property.changeValue", { name: groupBy.name || t("common.untitled") })}</span>
          </>
        }
      >
        {options.map((option) => (
          <MenuItem
            key={option.id ?? ""}
            active={option.id === current}
            onClick={run(() => {
              if (option.id !== current) undoableRows(databaseId, doc, () => setValue(doc, rowId, groupBy.id, option.id));
            })}
          >
            <span style={{ "--c": colorHex(option.color) } as CSSProperties} className="size-2 shrink-0 rounded-full bg-(--c)" />
            <span className="min-w-0 flex-1 truncate">{option.name || t("common.untitled")}</span>
            {option.id === current && <Check className="size-3.5 text-muted" />}
          </MenuItem>
        ))}
      </Submenu>
      <MenuItem onClick={run(duplicate)}>
        <Copy className="size-3.5 text-muted" /> {t("common.duplicate")}
      </MenuItem>
      {!isLocalWorkspace() && (
        <MenuItem onClick={run(() => copyPageLink(rowId))}>
          <Link className="size-3.5 text-muted" /> {t("pages.copyLink")}
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem onClick={run(() => exitItem(rowId, () => archiveRow(databaseId, doc, rowId)))}>
        <Archive className="size-3.5 text-muted" /> {t("database.row.archive")}
      </MenuItem>
      <MenuItem danger onClick={run(() => exitItem(rowId, () => moveToTrash(rowId)))}>
        <Trash2 className="size-3.5" /> {t("common.delete")}
      </MenuItem>
    </div>
  );
}
