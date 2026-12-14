import * as Y from "yjs";
import { WorkspaceSettings, type PageMeta } from "./schema";
import { childrenOf, descendantIds, readPages } from "./workspace";
import { rankBetween } from "./order";
import { clearWhiteboard } from "./whiteboard";
import { templateTreeIds } from "./templates";

// Archive and Trash are separate. Archiving hides a page until someone restores it.
// Moving a page to the Trash marks it `deletedAt`/`deletedBy` (and `archived`, so clients
// that predate the Trash hide it too); any client purges it for good once the teamspace's
// retention period has passed. Only the page that was archived or trashed carries the
// flag; its descendants go with it.

export const DEFAULT_TRASH_RETENTION_DAYS = 30;

/** Retention periods offered for the Trash and for unused images. */
export const RETENTION_CHOICES = [1, 7, 30] as const;

export const DEFAULT_IMAGE_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

type PageMap = Y.Map<unknown>;

function pagesMap(doc: Y.Doc): Y.Map<PageMap> {
  return doc.getMap<PageMap>("pages");
}

function settingsMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>("settings");
}

// ---------------------------------------------------------------------------
// Settings

export function readWorkspaceSettings(doc: Y.Doc): WorkspaceSettings {
  const parsed = WorkspaceSettings.safeParse(settingsMap(doc).toJSON());
  return parsed.success ? parsed.data : {};
}

/** Days trashed pages are kept, or null when they are never purged automatically. */
export function trashRetentionDays(settings: WorkspaceSettings): number | null {
  return settings.trashRetentionDays === undefined ? DEFAULT_TRASH_RETENTION_DAYS : settings.trashRetentionDays;
}

/** Sets the retention period in days; null turns automatic purging off. */
export function setTrashRetentionDays(doc: Y.Doc, days: number | null): void {
  if (days !== null && (!Number.isInteger(days) || days <= 0)) throw new Error(`Invalid retention: ${days}`);
  doc.transact(() => {
    settingsMap(doc).set("trashRetentionDays", days);
  });
}

/**
 * Days the relay keeps an image no page references any more. Only `RETENTION_CHOICES` count,
 * matching the relay, which ignores anything else.
 */
export function imageRetentionDays(settings: WorkspaceSettings): number {
  const days = settings.imageRetentionDays;
  return days !== undefined && (RETENTION_CHOICES as readonly number[]).includes(days) ? days : DEFAULT_IMAGE_RETENTION_DAYS;
}

export function setImageRetentionDays(doc: Y.Doc, days: number): void {
  if (!(RETENTION_CHOICES as readonly number[]).includes(days)) throw new Error(`Invalid image retention: ${days}`);
  doc.transact(() => {
    settingsMap(doc).set("imageRetentionDays", days);
  });
}

/** Calls `cb` after any change to the workspace settings. Returns an unsubscribe function. */
export function observeWorkspaceSettings(doc: Y.Doc, cb: () => void): () => void {
  const map = settingsMap(doc);
  const handler = () => cb();
  map.observe(handler);
  return () => map.unobserve(handler);
}

// ---------------------------------------------------------------------------
// Reading

export function isTrashed(page: PageMeta): boolean {
  return typeof page.deletedAt === "number";
}

/** Ids of every page that matches `flagged`, and everything below them. */
function treeIds(pages: readonly PageMeta[], flagged: (page: PageMeta) => boolean): Set<string> {
  const byParent = new Map<string, PageMeta[]>();
  for (const page of pages) {
    if (page.parentId === null) continue;
    byParent.set(page.parentId, [...(byParent.get(page.parentId) ?? []), page]);
  }
  const result = new Set<string>();
  const stack = pages.filter(flagged).map((page) => page.id);
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (result.has(id)) continue;
    result.add(id);
    for (const child of byParent.get(id) ?? []) stack.push(child.id);
  }
  return result;
}

/** Ids of every trashed page and everything below it. Lists, search and reminders leave these out. */
export function trashedTreeIds(pages: readonly PageMeta[]): Set<string> {
  return treeIds(pages, isTrashed);
}

/**
 * Ids that lists, search, mentions and reminders leave out: template trees and trashed
 * trees. (Archived pages themselves are filtered by their own flag.)
 */
export function hiddenTreeIds(pages: readonly PageMeta[]): Set<string> {
  const result = templateTreeIds(pages);
  for (const id of trashedTreeIds(pages)) result.add(id);
  return result;
}

/** Ids of every archived or trashed page and everything below it. */
export function inactiveTreeIds(pages: readonly PageMeta[]): Set<string> {
  return treeIds(pages, (page) => page.archived || isTrashed(page));
}

/**
 * What the Trash lists: trashed pages that are not inside another trashed page (those
 * come back, or go, with it). Most recently trashed first.
 */
export function trashItems(pages: readonly PageMeta[]): PageMeta[] {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const trashed = trashedTreeIds(pages);
  return pages
    .filter((page) => isTrashed(page) && !(page.parentId !== null && trashed.has(page.parentId) && byId.has(page.parentId)))
    .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0));
}

/** What the Archive lists: archived pages that are not in the Trash, by title. */
export function archiveItems(pages: readonly PageMeta[]): PageMeta[] {
  const trashed = trashedTreeIds(pages);
  return pages
    .filter((page) => page.archived && !trashed.has(page.id))
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

/** Trash items whose retention period has passed at `now`. None when retention is null. */
export function expiredTrashItems(pages: readonly PageMeta[], now: number, retentionDays: number | null): PageMeta[] {
  if (retentionDays === null) return [];
  return trashItems(pages).filter((page) => now - (page.deletedAt ?? now) >= retentionDays * DAY_MS);
}

/** When a trashed page will be purged, or null when it never will be automatically. */
export function purgeDueAt(page: PageMeta, retentionDays: number | null): number | null {
  if (retentionDays === null || page.deletedAt === undefined) return null;
  return page.deletedAt + retentionDays * DAY_MS;
}

// ---------------------------------------------------------------------------
// Writing

/** Moves a page (and with it everything below it) to the Trash. Does nothing when it is already there. */
export function trashPage(doc: Y.Doc, id: string, opts: { by: string; at: number }): void {
  doc.transact(() => {
    const page = pagesMap(doc).get(id);
    if (!page) throw new Error(`Page not found: ${id}`);
    if (typeof page.get("deletedAt") === "number") return;
    page.set("archivedBeforeTrash", page.get("archived") === true);
    page.set("archived", true);
    page.set("deletedAt", opts.at);
    page.set("deletedBy", opts.by);
  });
}

/**
 * Moves a page to the end of the top level when its parent can no longer show it: the
 * parent is gone, or (unless it is a database, whose rows must stay rows) archived or
 * trashed. A row whose database is gone becomes a top-level page.
 */
function reattach(doc: Y.Doc, page: PageMap): void {
  const parentId = page.get("parentId");
  if (typeof parentId !== "string") return;
  const pages = readPages(doc);
  const parent = pages.find((p) => p.id === parentId);
  if (parent && (parent.kind === "database" || !inactiveTreeIds(pages).has(parent.id))) return;
  const siblings = childrenOf(pages, null, { includeArchived: true, includeTemplates: true });
  page.set("parentId", null);
  page.set("rank", rankBetween(siblings[siblings.length - 1]?.rank ?? null, null));
}

/** Takes a page out of the Trash, back to the Archive if it was archived before. */
export function restoreFromTrash(doc: Y.Doc, id: string): void {
  doc.transact(() => {
    const page = pagesMap(doc).get(id);
    if (!page) throw new Error(`Page not found: ${id}`);
    page.set("archived", page.get("archivedBeforeTrash") === true);
    page.delete("deletedAt");
    page.delete("deletedBy");
    page.delete("archivedBeforeTrash");
    reattach(doc, page);
  });
}

/** Takes a page out of the Archive. */
export function restoreFromArchive(doc: Y.Doc, id: string): void {
  doc.transact(() => {
    const page = pagesMap(doc).get(id);
    if (!page) throw new Error(`Page not found: ${id}`);
    page.set("archived", false);
    reattach(doc, page);
  });
}

/** The given pages and everything below them: what purging them removes. */
export function purgeSet(pages: readonly PageMeta[], rootIds: Iterable<string>): PageMeta[] {
  const ids = new Set<string>();
  for (const id of rootIds) {
    ids.add(id);
    for (const child of descendantIds(pages as PageMeta[], id)) ids.add(child);
  }
  return pages.filter((page) => ids.has(page.id));
}

/**
 * Removes the given pages' entries from the workspace doc for good. Idempotent: ids that
 * are already gone are skipped, so clients purging the same pages at once is harmless.
 * The callers clear the pages' own docs (`clearPageDoc`, `clearDatabaseDoc`).
 */
export function removePages(doc: Y.Doc, ids: Iterable<string>, origin?: unknown): void {
  doc.transact(() => {
    const map = pagesMap(doc);
    for (const id of ids) if (map.has(id)) map.delete(id);
  }, origin);
}

/** Deletes a page doc's content, so its text leaves the relay and later backups. */
export function clearPageDoc(doc: Y.Doc): void {
  doc.transact(() => {
    const content = doc.getXmlFragment("content");
    if (content.length > 0) content.delete(0, content.length);
    clearWhiteboard(doc);
  });
}

/** Deletes everything in a database doc (schema, views, row values, settings). */
export function clearDatabaseDoc(doc: Y.Doc): void {
  doc.transact(() => {
    for (const name of ["properties", "views", "rows", "settings"]) {
      const map = doc.getMap<unknown>(name);
      for (const key of [...map.keys()]) map.delete(key);
    }
  });
}
