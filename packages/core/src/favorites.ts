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

/** `ids` without the ones that match no page. Returns the same array when nothing is dropped. */
export function pruneFavorites(pages: readonly PageMeta[], ids: readonly string[]): readonly string[] {
  const known = new Set(pages.map((page) => page.id));
  const kept = ids.filter((id) => known.has(id));
  return kept.length === ids.length ? ids : kept;
}
