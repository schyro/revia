/*
 * The view last opened in each database, on this device. A reading position like scroll,
 * not shared data, so it stays out of the Yjs docs.
 */

const STORAGE_KEY = "revia:last-views";
const MAX_DATABASES = 200;

/** `[databaseId, viewId]` pairs, most recent first. */
function load(): [string, string][] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is [string, string] => Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "string",
    );
  } catch {
    return [];
  }
}

/** The view last opened in a database. It may have been deleted since. */
export function loadLastView(databaseId: string): string | null {
  return load().find(([id]) => id === databaseId)?.[1] ?? null;
}

export function recordLastView(databaseId: string, viewId: string): void {
  const next = [[databaseId, viewId], ...load().filter(([id]) => id !== databaseId)].slice(0, MAX_DATABASES);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage may be unavailable; the view still stays open for this visit.
  }
}
