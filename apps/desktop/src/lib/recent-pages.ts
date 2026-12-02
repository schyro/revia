const MAX_RECENT = 20;

function key(scope: string): string {
  return `revia:recent-pages:${scope}`;
}

/** Page ids the user opened in this workspace scope, most recent first. */
export function loadRecentPages(scope: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key(scope)) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Moves a page to the front of the scope's recent list. */
export function recordRecentPage(scope: string, pageId: string): void {
  const next = [pageId, ...loadRecentPages(scope).filter((id) => id !== pageId)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(key(scope), JSON.stringify(next));
  } catch {
    // Storage may be unavailable; recents are a convenience only.
  }
}
