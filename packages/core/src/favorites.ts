import type { PageMeta } from "./schema";
import { hiddenTreeIds, inactiveTreeIds } from "./trash";

/**
 * Pages to list as favorites, in the order of `ids`. Skips ids that no longer exist and
 * pages that are archived, trashed, folders or inside a template.
 */
export function visibleFavorites(pages: readonly PageMeta[], ids: readonly string[]): PageMeta[] {
  const byId = new Map(pages.map((page) => [page.id, page]));
  const inactive = inactiveTreeIds(pages);
  const hidden = hiddenTreeIds(pages);
  const result: PageMeta[] = [];
  for (const id of ids) {
    const page = byId.get(id);
    if (page && !page.folder && !inactive.has(id) && !hidden.has(id)) result.push(page);
  }
  return result;
}

/**
 * `ids` with favorite `id` moved before or after `targetId`. Only the places of `visibleIds` are
 * dealt out again: ids that are not shown now (trashed, archived or not synced yet) keep theirs.
 * Returns the same array when nothing changes.
 */
export function reorderFavorites(
  ids: readonly string[],
  visibleIds: readonly string[],
  id: string,
  targetId: string,
  position: "before" | "after",
): readonly string[] {
  const shown = new Set(visibleIds);
  const visible = ids.filter((other) => shown.has(other));
  if (id === targetId || !visible.includes(id) || !visible.includes(targetId)) return ids;
  const order = visible.filter((other) => other !== id);
  order.splice(order.indexOf(targetId) + (position === "after" ? 1 : 0), 0, id);
  if (order.every((other, i) => other === visible[i])) return ids;
  let next = 0;
  return ids.map((other) => (shown.has(other) ? order[next++]! : other));
}

/** `ids` without the ones that match no page. Returns the same array when nothing is dropped. */
export function pruneFavorites(pages: readonly PageMeta[], ids: readonly string[]): readonly string[] {
  const known = new Set(pages.map((page) => page.id));
  const kept = ids.filter((id) => known.has(id));
  return kept.length === ids.length ? ids : kept;
}
