const MAX_RECENT = 20;

/** A page the user opened, and when (ms). `at` is null for entries stored before times were kept. */
export type RecentVisit = { id: string; at: number | null };

function key(scope: string): string {
  return `revia:recent-pages:${scope}`;
}

/** Opened pages in this workspace scope, most recent first. Older versions stored bare ids. */
export function loadRecentVisits(scope: string): RecentVisit[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key(scope)) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    const visits: RecentVisit[] = [];
    for (const entry of parsed) {
      if (typeof entry === "string") visits.push({ id: entry, at: null });
      else if (entry && typeof entry === "object" && typeof (entry as { id?: unknown }).id === "string") {
        const at = (entry as { at?: unknown }).at;
        visits.push({ id: (entry as { id: string }).id, at: typeof at === "number" ? at : null });
      }
    }
    return visits;
  } catch {
    return [];
  }
}

/** Page ids the user opened in this workspace scope, most recent first. */
export function loadRecentPages(scope: string): string[] {
  return loadRecentVisits(scope).map((visit) => visit.id);
}

/** Moves a page to the front of the scope's recent list. */
export function recordRecentPage(scope: string, pageId: string, at = Date.now()): void {
  const next = [{ id: pageId, at }, ...loadRecentVisits(scope).filter((visit) => visit.id !== pageId)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(key(scope), JSON.stringify(next));
  } catch {
    // Storage may be unavailable; recents are a convenience only.
  }
}
