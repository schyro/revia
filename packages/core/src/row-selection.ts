/** Pure selection logic for lists with checkboxes, such as the rows of a table view. */

export type RowSelection = {
  ids: ReadonlySet<string>;
  /** The row a Shift+click range starts from. */
  anchor: string | null;
};

export const emptySelection: RowSelection = { ids: new Set(), anchor: null };

/**
 * A click on the checkbox of `id`, with `order` being the rows on screen. With `range`
 * (Shift+click) every row from the anchor to `id` takes the state `id` is switching to;
 * without a visible anchor it is a plain click. The clicked row becomes the anchor.
 */
export function toggleRowSelection(selection: RowSelection, order: string[], id: string, range = false): RowSelection {
  const select = !selection.ids.has(id);
  const from = range && selection.anchor !== null ? order.indexOf(selection.anchor) : -1;
  const to = order.indexOf(id);
  const changed = from >= 0 && to >= 0 ? order.slice(Math.min(from, to), Math.max(from, to) + 1) : [id];
  const ids = new Set(selection.ids);
  for (const rowId of changed) {
    if (select) ids.add(rowId);
    else ids.delete(rowId);
  }
  return { ids, anchor: id };
}

export function selectAllRows(order: string[]): RowSelection {
  return { ids: new Set(order), anchor: null };
}

/**
 * Drops rows that are no longer on screen, so an action never reaches a row the user
 * cannot see. Returns `selection` itself when nothing changes.
 */
export function pruneSelection(selection: RowSelection, order: string[]): RowSelection {
  if (selection.ids.size === 0) return selection;
  const visible = new Set(order);
  const ids = new Set([...selection.ids].filter((id) => visible.has(id)));
  if (ids.size === selection.ids.size) return selection;
  return { ids, anchor: selection.anchor !== null && visible.has(selection.anchor) ? selection.anchor : null };
}
