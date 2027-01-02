import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

export const pickerInputClass =
  "mb-1 w-full rounded-[8px] border border-line bg-panel px-2.5 py-1.5 text-[13px] outline-none placeholder:text-faint focus:border-accent";

/**
 * Keyboard and ARIA wiring of a search field with a list under it (a combobox). Focus stays
 * in the field: Up and Down move the active row, wrapping around; Enter picks it; Backspace
 * in the empty field removes the last selected entry. Hovering moves the active row too.
 */
export function usePickerList({
  rows,
  selected,
  onPick,
  onKeep,
  onRemoveLast,
}: {
  /** Keys of the rows on screen, in order. */
  rows: string[];
  /** Keys of the selected entries; they need not all be on screen. */
  selected: string[];
  onPick: (key: string) => void;
  /** Enter on a row that is already selected, where picking it again would clear the value. */
  onKeep?: (() => void) | undefined;
  /** Left out when Backspace should not remove anything. */
  onRemoveLast?: ((key: string) => void) | undefined;
}) {
  const id = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const firstSelected = () => rows.find((key) => selected.includes(key)) ?? null;
  const [stored, setActive] = useState<string | null>(firstSelected);
  // The active row may have been filtered out or deleted.
  const active = stored !== null && rows.includes(stored) ? stored : (rows[0] ?? null);
  const rowId = (key: string) => `${id}-row-${rows.indexOf(key)}`;

  // Scrolls only the list: `scrollIntoView` would also scroll the page behind the menu.
  useEffect(() => {
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>("[data-active]");
    if (!list || !row) return;
    const end = row.offsetTop + row.offsetHeight - list.clientHeight;
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (end > list.scrollTop) list.scrollTop = end;
  }, [active]);

  const pick = (key: string) => {
    // Pins the row, which may only be active as the first one.
    setActive(key);
    onPick(key);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (active === null) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive(rows[(rows.indexOf(active) + step + rows.length) % rows.length]!);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (active === null) return;
      if (onKeep && selected.includes(active)) onKeep();
      else pick(active);
    } else if (event.key === "Backspace" && onRemoveLast && event.currentTarget.value === "") {
      event.preventDefault();
      const last = selected[selected.length - 1];
      // Holding the key to clear the search must not go on into the selection.
      if (last !== undefined && !event.repeat) onRemoveLast(last);
    }
  };

  return {
    setActive,
    /** Call when the search text changes: back to `match`, else the selected or first row. */
    home: (searching: boolean, match?: string) => setActive(match ?? (searching ? null : (selected[0] ?? null))),
    inputProps: {
      role: "combobox",
      "aria-expanded": true,
      "aria-autocomplete": "list",
      "aria-controls": `${id}-list`,
      "aria-activedescendant": active === null ? undefined : rowId(active),
      autoComplete: "off",
      onKeyDown,
    } as const,
    listProps: { ref: listRef, id: `${id}-list`, role: "listbox" } as const,
    rowProps: (key: string) =>
      ({
        id: rowId(key),
        role: "option",
        "aria-selected": selected.includes(key),
        "data-active": key === active || undefined,
        onMouseMove: () => setActive(key),
        // Keeps focus, and with it the keyboard, in the search field.
        onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault(),
        onClick: () => pick(key),
        className: `group flex cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1.5 text-[13px] ${key === active ? "bg-hover" : ""}`,
      }) as const,
  };
}
