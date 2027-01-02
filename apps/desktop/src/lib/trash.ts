import { useEffect, useState } from "react";
import type * as Y from "yjs";
import {
  clearDatabaseDoc,
  clearPageDoc,
  docName,
  expiredTrashItems,
  hasContent,
  observeWorkspaceSettings,
  purgeSet,
  readPages,
  readWorkspaceSettings,
  removePages,
  removeRow,
  restoreFromArchive,
  restoreFromTrash,
  trashPage,
  updatePage,
  RETENTION_CHOICES,
  trashRetentionDays,
  type PageMeta,
  type WorkspaceSettings,
} from "@revia/core";
import { acquireDoc, waitForSync } from "./docs";
import { translate, type MessageKey, type Translate } from "./i18n";
import { compactLocal } from "./persistence/attach";
import { activeTeamspace, currentUserId } from "./session";
import { showToast } from "./toast";
import { databaseScope, TREE_SCOPE, undoable, undoableTree } from "./undo";
import { withUndoToast } from "./undo-toast";
import { pruneViews, removeViews, viewScope } from "./whiteboard-view";
import { isLocalWorkspace, workspaceDoc, workspaceProvider } from "./workspace";

/** Transaction origin of purges. No undo history tracks it: a purge cannot be undone. */
export const purgeOrigin = "purge";

/** How long a purge waits for a doc it clears to sync with the relay. */
const DOC_SYNC_TIMEOUT_MS = 20_000;
/** How long the automatic purge waits for the workspace doc to sync before giving up until the next run. */
const WORKSPACE_SYNC_TIMEOUT_MS = 30_000;
/** How often an open teamspace checks the Trash for expired pages. */
const AUTO_PURGE_INTERVAL_MS = 60 * 60 * 1000;

function findPage(id: string): PageMeta | undefined {
  return readPages(workspaceDoc).find((p) => p.id === id);
}

/**
 * The undo history a change to one page belongs to: its database's for a database row
 * (also when the board or table is on screen), else the page tree's.
 */
function scopeOf(id: string): string {
  const page = findPage(id);
  const parent = page?.parentId ? findPage(page.parentId) : undefined;
  return parent?.kind === "database" ? databaseScope(parent.id) : TREE_SCOPE;
}

/** A toast text that names the page. */
function named(key: MessageKey, pageId: string): string {
  const page = findPage(pageId);
  return translate(key, { name: page?.title || translate(page?.folder ? "pages.untitledFolder" : "common.untitled") });
}

/** Records `change` in `scopeId` and offers to undo it (`revert`: see `withUndoToast`). */
function recordWithUndo(scopeId: string, message: string, change: () => void, revert: () => void): void {
  const record = (fn: () => void) => () => undoable(scopeId, [workspaceDoc], fn);
  withUndoToast(scopeId, message, record(change), record(revert));
}

/** Moves a page, folder, database or database row (with everything below it) to the Trash. Undoable. */
export function moveToTrash(pageId: string): void {
  recordWithUndo(
    scopeOf(pageId),
    named("toast.trashed", pageId),
    () => trashPage(workspaceDoc, pageId, { by: currentUserId(), at: Date.now() }),
    () => restoreFromTrash(workspaceDoc, pageId),
  );
}

/** Archives a page or database row. Undoable. */
export function archivePage(pageId: string): void {
  recordWithUndo(
    scopeOf(pageId),
    named("toast.archived", pageId),
    () => updatePage(workspaceDoc, pageId, { archived: true }),
    () => restoreFromArchive(workspaceDoc, pageId),
  );
}

// The Archive and Trash screens undo in the page tree's history, whatever the item is.

/** Moves an archived page to the Trash from the Archive screen. Undoable there. */
export function trashArchived(pageId: string): void {
  recordWithUndo(
    TREE_SCOPE,
    named("toast.trashed", pageId),
    () => trashPage(workspaceDoc, pageId, { by: currentUserId(), at: Date.now() }),
    () => restoreFromTrash(workspaceDoc, pageId),
  );
}

/** Takes a page out of the Trash (back to the Archive if it was archived before). Undoable on the Trash screen. */
export function restoreTrashed(pageId: string): void {
  undoableTree(() => restoreFromTrash(workspaceDoc, pageId));
  showToast({ message: named("toast.restored", pageId) });
}

/** Takes a page out of the Archive. Undoable on the Archive screen. */
export function restoreArchived(pageId: string): void {
  undoableTree(() => restoreFromArchive(workspaceDoc, pageId));
  showToast({ message: named("toast.restored", pageId) });
}

/** Opens a doc, lets it load (and sync when it has a relay), changes it, and lets it go. */
async function editDoc(name: string, edit: (doc: Y.Doc) => void): Promise<void> {
  const acquired = acquireDoc(name);
  try {
    await acquired.ready;
    const provider = acquired.handle().provider;
    if (provider) await waitForSync(provider, DOC_SYNC_TIMEOUT_MS);
    edit(acquired.doc);
    // The edit deletes content; drop the older updates that still hold it from this device's store.
    await compactLocal(acquired.doc);
  } finally {
    acquired.release();
  }
}

/**
 * Deletes pages and everything below them for good. The workspace-doc entries go at
 * once; afterwards, best effort, each page's own doc is emptied so its content leaves
 * the relay, later backups and this device's store, and rows of databases that stay
 * lose their values. Older backup snapshots, and other devices' stores of docs they
 * had loaded, keep what they had.
 */
export async function deletePermanently(rootIds: string[]): Promise<void> {
  const pages = readPages(workspaceDoc);
  const doomed = purgeSet(pages, rootIds);
  if (doomed.length === 0) return;
  const ids = new Set(doomed.map((p) => p.id));
  const byId = new Map(pages.map((p) => [p.id, p]));

  removePages(workspaceDoc, ids, purgeOrigin);
  removeViews(localStorage, ids);

  const jobs: Array<() => Promise<void>> = [];
  const rowsByDatabase = new Map<string, string[]>();
  for (const page of doomed) {
    if (hasContent(page)) jobs.push(() => editDoc(docName.page(page.id), clearPageDoc));
    if (page.kind === "database") jobs.push(() => editDoc(docName.database(page.id), clearDatabaseDoc));
    const parent = page.parentId ? byId.get(page.parentId) : undefined;
    if (parent?.kind === "database" && !ids.has(parent.id)) {
      rowsByDatabase.set(parent.id, [...(rowsByDatabase.get(parent.id) ?? []), page.id]);
    }
  }
  for (const [databaseId, rowIds] of rowsByDatabase) {
    jobs.push(() =>
      editDoc(docName.database(databaseId), (doc) => doc.transact(() => rowIds.forEach((id) => removeRow(doc, id)))),
    );
  }
  for (const job of jobs) {
    try {
      await job();
    } catch (error) {
      console.error("Could not clear the doc of a deleted page", error);
    }
  }
}

/** Whether the workspace doc can be trusted to list every page: always locally, else once synced. */
async function workspaceSynced(): Promise<boolean> {
  if (isLocalWorkspace()) return true;
  const provider = workspaceProvider();
  return !!provider && (await waitForSync(provider, WORKSPACE_SYNC_TIMEOUT_MS)) && provider.wsconnected;
}

/** Forgets the saved whiteboard viewports of pages that are gone, e.g. deleted on another device. */
async function pruneWhiteboardViews(): Promise<void> {
  const doc = workspaceDoc;
  const scope = viewScope(activeTeamspace()?.repoId ?? null);
  // A workspace opened while waiting has its own run.
  if (!(await workspaceSynced()) || doc !== workspaceDoc) return;
  pruneViews(localStorage, scope, new Set(readPages(doc).map((p) => p.id)), Date.now());
}

/**
 * Purges Trash items older than the teamspace's retention period. In a teamspace this
 * only runs once the workspace doc is synced with the relay, so a stale copy cannot purge
 * a page someone else has restored in the meantime. Safe to run on several clients at once.
 */
export async function purgeExpired(now = Date.now()): Promise<number> {
  if (!(await workspaceSynced())) return 0;
  const retention = trashRetentionDays(readWorkspaceSettings(workspaceDoc));
  const expired = expiredTrashItems(readPages(workspaceDoc), now, retention);
  if (expired.length > 0) await deletePermanently(expired.map((p) => p.id));
  return expired.length;
}

/** Runs `purgeExpired` and the viewport cleanup now and every hour while the workspace stays open. Returns a stop function. */
export function startAutoPurge(): () => void {
  let stopped = false;
  let running = false;
  const run = () => {
    if (stopped || running) return;
    running = true;
    void pruneWhiteboardViews()
      .catch((error: unknown) => console.error("Could not clean up whiteboard viewports", error))
      .then(() => purgeExpired())
      .catch((error: unknown) => console.error("Could not purge the Trash", error))
      .finally(() => {
        running = false;
      });
  };
  run();
  const timer = window.setInterval(run, AUTO_PURGE_INTERVAL_MS);
  return () => {
    stopped = true;
    window.clearInterval(timer);
  };
}

/**
 * Segmented options for a retention setting: the offered choices, plus the stored value when
 * it is not one of them (set before the choices changed), so the control always shows it.
 */
export function retentionOptions(current: number | null, t: Translate): { value: string; label: string }[] {
  const days: (number | null)[] = [...RETENTION_CHOICES];
  if (!days.includes(current)) days.push(current);
  return days.map((value) => ({ value: value === null ? "never" : String(value), label: retentionLabel(value, t) }));
}

/** Label of a retention period, e.g. "30 days" or "Never". */
export function retentionLabel(days: number | null, t: Translate): string {
  return days === null ? t("common.never") : t("dates.dayCount", { count: days });
}

/** Live workspace settings (Trash retention). */
export function useWorkspaceSettings(): WorkspaceSettings {
  const [settings, setSettings] = useState(() => readWorkspaceSettings(workspaceDoc));
  useEffect(() => {
    const doc = workspaceDoc;
    const read = () => setSettings(readWorkspaceSettings(doc));
    read();
    return observeWorkspaceSettings(doc, read);
  }, []);
  return settings;
}
