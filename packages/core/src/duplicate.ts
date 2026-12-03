import * as Y from "yjs";
import { rankBetween } from "./order";
import type { PageMeta } from "./schema";
import { childrenOf, readPages } from "./workspace";

// The core tsconfig has neither DOM nor Node typings; every supported runtime provides this global.
declare const crypto: { randomUUID(): string };

// Duplicating a page happens in two steps. `duplicatePageEntries` creates every workspace
// entry synchronously in one transaction (so an undo history wrapping it records the whole
// duplicate). The caller then fills each copy's own doc: `copyContent` for page docs, and
// `copyDatabaseSchema` plus `copyDatabaseRows` for database docs. Contents are cloned as Yjs
// nodes, never rebuilt from JSON.

/** One page created by `duplicatePageEntries`. */
export type PageCopy = {
  sourceId: string;
  newId: string;
  kind: PageMeta["kind"];
  /** False for folders, which have no doc to copy. */
  hasContent: boolean;
};

export type DuplicateResult = {
  /** Id of the copy of the duplicated page. */
  id: string;
  /** Every page created, the top copy first. */
  copies: PageCopy[];
  /** Source page id to copy id, for every page created. */
  idMap: Map<string, string>;
};

/** Page fields that describe the source's own history or state, not what is being copied. */
const RESET_FIELDS = ["updatedAt", "updatedBy", "deletedAt", "deletedBy", "archivedBeforeTrash"] as const;

/** Title of a duplicate. */
export function copyTitle(title: string): string {
  return `${title || "Untitled"} (copy)`;
}

/** Database rows (and row templates) of a database page that a duplicate copies, in rank order. */
function rowsOf(pages: PageMeta[], databaseId: string): PageMeta[] {
  return childrenOf(pages, databaseId, { includeTemplates: true });
}

/**
 * Sub-pages of `page` that the "with subpages" choice decides about: its visible children
 * (not archived, not templates). A database's rows are not sub-pages; they are always copied.
 */
export function subpagesOf(pages: PageMeta[], page: PageMeta): PageMeta[] {
  return page.kind === "database" ? [] : childrenOf(pages, page.id);
}

/**
 * Whether duplicating `id` should ask about sub-pages: the page, or one of the database rows
 * that a duplicate always copies, has sub-pages.
 */
export function hasSubpages(pages: PageMeta[], id: string): boolean {
  const page = pages.find((p) => p.id === id);
  if (!page) return false;
  if (page.kind === "database") return rowsOf(pages, id).some((row) => subpagesOf(pages, row).length > 0);
  return subpagesOf(pages, page).length > 0;
}

/**
 * Creates a copy of page `sourceId` right after it among its siblings, titled with
 * `copyTitle`. A database's rows are always copied (row templates too); sub-pages, at any
 * depth and also below rows, only with `includeSubpages`. Archived and trashed pages are
 * skipped. Each entry is a clone of the source's map, so unknown fields, icons, colors and
 * the folder and template flags carry over; id, parent, rank, creation and history fields
 * are set anew. Only the workspace doc changes; the copies' own docs are still empty.
 */
export function duplicatePageEntries(
  doc: Y.Doc,
  sourceId: string,
  opts: { includeSubpages: boolean; createdBy: string; at?: number },
): DuplicateResult {
  const pages = readPages(doc);
  const byId = new Map(pages.map((page) => [page.id, page]));
  const source = byId.get(sourceId);
  const map = doc.getMap<Y.Map<unknown>>("pages");
  if (!source || !map.get(sourceId)) throw new Error(`Page not found: ${sourceId}`);
  const at = opts.at ?? Date.now();

  const copies: PageCopy[] = [];
  const idMap = new Map<string, string>();

  const copyEntry = (page: PageMeta, parentId: string | null, rank: string, title?: string) => {
    const original = map.get(page.id);
    if (!original) return;
    const newId = crypto.randomUUID();
    const entry = original.clone();
    map.set(newId, entry);
    entry.set("id", newId);
    entry.set("parentId", parentId);
    entry.set("rank", rank);
    entry.set("createdAt", at);
    entry.set("createdBy", opts.createdBy);
    entry.set("archived", false);
    for (const field of RESET_FIELDS) entry.delete(field);
    if (title !== undefined) entry.set("title", title);
    copies.push({ sourceId: page.id, newId, kind: page.kind, hasContent: page.folder !== true });
    idMap.set(page.id, newId);

    // Children keep their ranks: they are the only ones below the new parent.
    const children = page.kind === "database" ? rowsOf(pages, page.id) : opts.includeSubpages ? subpagesOf(pages, page) : [];
    for (const child of children) copyEntry(child, newId, child.rank);
  };

  doc.transact(() => {
    const siblings = childrenOf(pages, source.parentId, { includeArchived: true, includeTemplates: true });
    const index = siblings.findIndex((p) => p.id === source.id);
    const next = index >= 0 ? siblings[index + 1] : undefined;
    copyEntry(source, source.parentId, rankBetween(source.rank, next?.rank ?? null), copyTitle(source.title));
  });

  return { id: copies[0]!.newId, copies, idMap };
}

/**
 * Copies the row entries (rank and values, not `assignedBy`) of database doc `from` into `to` for every row in
 * `idMap`, under the row's new id. Rows not in `idMap` (for example archived ones) are left
 * out. Property ids are kept by `copyDatabaseSchema`, so values stay valid as they are.
 */
export function copyDatabaseRows(from: Y.Doc, to: Y.Doc, idMap: ReadonlyMap<string, string>): void {
  const source = from.getMap<Y.Map<unknown>>("rows");
  const target = to.getMap<Y.Map<unknown>>("rows");
  to.transact(() => {
    source.forEach((row, id) => {
      const newId = idMap.get(id);
      if (!newId || target.has(newId)) return;
      const copy = row.clone();
      if (copy.has("id")) copy.set("id", newId);
      // The copies are new rows nobody assigned; keep them out of "assigned to you" (ADR 0010).
      copy.delete("assignedBy");
      target.set(newId, copy);
    });
  });
}
