import { hiddenTreeIds, inactiveTreeIds, type PageMeta } from "@revia/core";
import type { RecentVisit } from "./recent-pages";
import { getLocale, translate } from "./i18n";

/** Pages that can be opened from Home: not archived, trashed, templates, or folders. */
function openable(pages: readonly PageMeta[]): (page: PageMeta | undefined) => page is PageMeta {
  const inactive = inactiveTreeIds(pages);
  const hidden = hiddenTreeIds(pages);
  return (page): page is PageMeta => !!page && !page.folder && !inactive.has(page.id) && !hidden.has(page.id);
}

/** Recently opened pages that still exist and can be opened, with the time they were opened. */
export function recentPages(pages: readonly PageMeta[], visits: readonly RecentVisit[], limit: number): { page: PageMeta; at: number | null }[] {
  const byId = new Map(pages.map((page) => [page.id, page]));
  const ok = openable(pages);
  return visits.flatMap((visit) => {
    const page = byId.get(visit.id);
    return ok(page) ? [{ page, at: visit.at }] : [];
  }).slice(0, limit);
}

export type TeamEdit = { page: PageMeta; by: string; at: number; parent: PageMeta | null };

/**
 * The latest change to each page made by someone other than `me`, newest first. Only pages
 * whose editor is known (`updatedBy`) are listed, so changes of older clients, which may be
 * your own, are left out.
 */
export function teamEdits(pages: readonly PageMeta[], me: string, limit: number): TeamEdit[] {
  const byId = new Map(pages.map((page) => [page.id, page]));
  const ok = openable(pages);
  return pages
    .filter((page) => ok(page) && page.updatedAt !== undefined && page.updatedBy !== undefined && page.updatedBy !== me)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, limit)
    .map((page) => ({
      page,
      by: page.updatedBy ?? "",
      at: page.updatedAt ?? 0,
      parent: (page.parentId !== null ? byId.get(page.parentId) : undefined) ?? null,
    }));
}

function startOfDay(at: number): number {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** "Today", "Yesterday", a weekday within the last week, else a date. */
export function dayLabel(at: number, now = Date.now()): string {
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
  if (days <= 0) return translate("dates.today");
  if (days === 1) return translate("dates.yesterday");
  const date = new Date(at);
  if (days < 7) return date.toLocaleDateString(getLocale(), { weekday: "long" });
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(getLocale(), { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/** Consecutive items grouped by `dayLabel` of their time. */
export function groupByDay<T extends { at: number }>(items: readonly T[], now = Date.now()): { label: string; items: T[] }[] {
  const groups: { label: string; items: T[] }[] = [];
  for (const item of items) {
    const label = dayLabel(item.at, now);
    const last = groups[groups.length - 1];
    if (last?.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}

function visitKey(scope: string): string {
  return `revia:home-visit:${scope}`;
}

/** When Home was last left in this workspace scope (ms), or null. */
export function loadLastHomeVisit(scope: string): number | null {
  try {
    const value = Number(localStorage.getItem(visitKey(scope)));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

export function saveLastHomeVisit(scope: string, at = Date.now()): void {
  try {
    localStorage.setItem(visitKey(scope), String(at));
  } catch {
    // Only used for the "since your last visit" count.
  }
}
