/*
 * Each board's pan and zoom, kept per device in localStorage under the page id. The key names
 * no workspace, so the value does: only then is it known that a missing page is really gone.
 */

const PREFIX = "revia-whiteboard-view:";
/** How long an entry saved without a workspace is kept after it was first seen. */
export const UNKNOWN_VIEW_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

export type SavedView = { x: number; y: number; zoom: number };

/** `space` is the workspace it was saved in, `at` when it was saved or first seen. */
type Entry = SavedView & { space?: string; at?: number };

type ViewStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** The name of a workspace in saved entries: a teamspace's repo id, or the device one (null). */
export function viewScope(repoId: number | null): string {
  return repoId === null ? "local" : String(repoId);
}

function read(storage: ViewStorage, pageId: string): Entry | null {
  try {
    const raw = JSON.parse(storage.getItem(PREFIX + pageId) ?? "null") as Entry | null;
    if (raw && Number.isFinite(raw.x) && Number.isFinite(raw.y) && Number.isFinite(raw.zoom) && raw.zoom > 0) return raw;
  } catch {
    // A malformed entry falls back to fitting the content.
  }
  return null;
}

export function loadView(storage: ViewStorage, pageId: string): SavedView | null {
  const entry = read(storage, pageId);
  return entry && { x: entry.x, y: entry.y, zoom: entry.zoom };
}

export function saveView(storage: ViewStorage, pageId: string, { x, y, zoom }: SavedView, space: string, now: number): void {
  try {
    storage.setItem(PREFIX + pageId, JSON.stringify({ x, y, zoom, space, at: now }));
  } catch {
    // Storage is full or unavailable; the board fits its content next time.
  }
}

export function removeViews(storage: ViewStorage, pageIds: Iterable<string>): void {
  for (const id of pageIds) storage.removeItem(PREFIX + id);
}

/**
 * Removes the entries of `space` whose page is not in `pageIds`, the complete list of that
 * workspace. Other workspaces' entries stay. Entries saved without a workspace are claimed
 * when their page is here, and otherwise expire by age.
 */
export function pruneViews(storage: ViewStorage, space: string, pageIds: ReadonlySet<string>, now: number): void {
  // Collected first: removing while walking the storage shifts its indexes.
  const saved: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(PREFIX)) saved.push(key.slice(PREFIX.length));
  }
  for (const pageId of saved) {
    const entry = read(storage, pageId);
    if (!entry) continue;
    if (entry.space !== undefined) {
      if (entry.space === space && !pageIds.has(pageId)) storage.removeItem(PREFIX + pageId);
    } else if (pageIds.has(pageId)) {
      saveView(storage, pageId, entry, space, now);
    } else if (entry.at === undefined) {
      storage.setItem(PREFIX + pageId, JSON.stringify({ ...entry, at: now }));
    } else if (now - entry.at > UNKNOWN_VIEW_MAX_AGE_MS) {
      storage.removeItem(PREFIX + pageId);
    }
  }
}
