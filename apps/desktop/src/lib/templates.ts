import type * as Y from "yjs";
import {
  childrenOf,
  copyContent,
  copyDatabaseRows,
  copyDatabaseSchema,
  createPage,
  duplicatePageEntries,
  docName,
  ensureRow,
  readPages,
  readRows,
  updatePage,
  type PageMeta,
} from "@revia/core";
import { acquireDoc, waitForSync } from "./docs";
import { createRow } from "./database";
import { currentUserId } from "./session";
import { undoableTree } from "./undo";
import { usePages, workspaceDoc } from "./workspace";
import { translate } from "./i18n";

// Templates are ordinary pages flagged `isTemplate` in the workspace doc; their content lives
// in their own page doc. Page templates have no database parent. Row templates are children
// of a database page, and their property values sit in the database doc like any row's.

/** How long to wait for an unsynced template doc before copying what is available locally. */
const SYNC_WAIT_MS = 4000;


/** Page templates (not row templates), in rank order. */
export function pageTemplatesOf(pages: PageMeta[]): PageMeta[] {
  return childrenOf(pages, null, { includeTemplates: true }).filter((p) => p.isTemplate);
}

/** Row templates of one database, in rank order. */
export function rowTemplatesOf(pages: PageMeta[], databaseId: string): PageMeta[] {
  return childrenOf(pages, databaseId, { includeTemplates: true }).filter((p) => p.isTemplate);
}

export function usePageTemplates(): PageMeta[] {
  return pageTemplatesOf(usePages());
}

type Copy = { sourceId: string; newId: string; kind: PageMeta["kind"] };

/**
 * Creates `source` and, recursively, its normal children (rank order) below `parentId`.
 * Child templates and archived children are skipped; database rows are not copied.
 * Returns the id of the top copy and every (source, copy) pair whose docs still need copying.
 */
function createCopies(
  source: PageMeta,
  pages: PageMeta[],
  parentId: string | null,
  opts: { isTemplate?: boolean },
  copies: Copy[],
): string {
  const newId = createPage(workspaceDoc, {
    title: source.title,
    ...(source.icon !== undefined ? { icon: source.icon } : {}),
    parentId,
    kind: source.kind,
    createdBy: currentUserId(),
    ...(opts.isTemplate ? { isTemplate: true } : {}),
    ...(source.whiteboard ? { whiteboard: true } : {}),
  });
  copies.push({ sourceId: source.id, newId, kind: source.kind });
  if (source.kind === "page") {
    for (const child of childrenOf(pages, source.id)) createCopies(child, pages, newId, {}, copies);
  }
  return newId;
}

/**
 * Copies the content (or database schema) of one page doc into another new doc. With `rows`
 * (source row id to copy id), a database's row entries are copied too.
 */
async function copyDocs(
  sourceId: string,
  targetId: string,
  kind: PageMeta["kind"],
  rows?: ReadonlyMap<string, string>,
): Promise<void> {
  const name = kind === "database" ? docName.database : docName.page;
  const from = acquireDoc(name(sourceId));
  const to = acquireDoc(name(targetId));
  try {
    await Promise.all([from.ready, to.ready]);
    // An unsynced template doc is empty locally; copying it would silently lose its content.
    const provider = from.handle().provider;
    if (provider) await waitForSync(provider, SYNC_WAIT_MS);
    if (kind === "database") {
      copyDatabaseSchema(from.doc, to.doc);
      if (rows) copyDatabaseRows(from.doc, to.doc, rows);
    } else copyContent(from.doc, to.doc, { by: currentUserId() });
  } finally {
    from.release();
    to.release();
  }
}

async function copyTree(sourceId: string, parentId: string | null, opts: { isTemplate?: boolean }): Promise<string> {
  const pages = readPages(workspaceDoc);
  const source = pages.find((p) => p.id === sourceId);
  if (!source) throw new Error(translate("pages.notFound", { id: sourceId }));
  const copies: Copy[] = [];
  let newId = "";
  workspaceDoc.transact(() => {
    newId = createCopies(source, pages, parentId, opts, copies);
  });
  // Every copy is filled before the caller navigates, so the editor mounts on filled content.
  await Promise.all(copies.map((copy) => copyDocs(copy.sourceId, copy.newId, copy.kind)));
  return newId;
}

export type InstantiateTarget =
  | { kind: "page"; parentId?: string | null }
  | {
      kind: "row";
      databaseId: string;
      doc: Y.Doc;
      /** Row the new one is placed after. */
      afterId?: string | null;
      /** Row the new one is placed before (the first visible row). */
      beforeId?: string | null;
      /** Values applied under the template's own (for example filter prefill). */
      defaults?: Record<string, unknown>;
    };

/** Creates a page (with its sub-pages) or a database row from a template. Returns the new page id. */
export async function instantiate(templateId: string, target: InstantiateTarget): Promise<string> {
  if (target.kind === "page") return copyTree(templateId, target.parentId ?? null, {});

  const template = readPages(workspaceDoc).find((p) => p.id === templateId);
  if (!template) throw new Error(translate("templates.notFound", { id: templateId }));
  const values = readRows(target.doc).get(templateId)?.values ?? {};
  const id = createRow(target.databaseId, target.doc, {
    afterId: target.afterId ?? null,
    beforeId: target.beforeId ?? null,
    values: { ...target.defaults, ...values },
  });
  const { title, icon, iconName, color } = template;
  updatePage(workspaceDoc, id, { title, icon, iconName, color });
  await copyDocs(templateId, id, "page");
  return id;
}

/**
 * Copies a database row (title, icon, values and content) right after it. The row is created
 * before the first await, so a surrounding `undoableRows` records it. Returns the copy's id.
 */
export function duplicateRow(databaseId: string, doc: Y.Doc, rowId: string): Promise<string> {
  const rows = readRows(doc);
  const rank = rows.get(rowId)?.rank;
  // The row with the next higher rank, whatever the current view filters or sorts.
  let next: { id: string; rank: string } | null = null;
  for (const [id, row] of rows) {
    if (rank !== undefined && row.rank > rank && (!next || row.rank < next.rank)) next = { id, rank: row.rank };
  }
  return instantiate(rowId, { kind: "row", databaseId, doc, afterId: rowId, beforeId: next?.id ?? null });
}

/**
 * Copies a page right after itself (see `duplicatePageEntries`): a database with its
 * properties, views and rows, and with `includeSubpages` every sub-page. The workspace
 * entries are created at once in the page tree's undo history; the copies' docs are filled
 * before the returned promise resolves, so the caller can navigate to a filled page.
 */
export async function duplicatePage(pageId: string, opts: { includeSubpages: boolean }): Promise<string> {
  const { id, copies, idMap } = undoableTree(() =>
    duplicatePageEntries(workspaceDoc, pageId, { includeSubpages: opts.includeSubpages, createdBy: currentUserId() }),
  );
  await Promise.all(
    copies
      .filter((copy) => copy.hasContent)
      .map((copy) => copyDocs(copy.sourceId, copy.newId, copy.kind, copy.kind === "database" ? idMap : undefined)),
  );
  return id;
}

/** Creates a page template that is a copy of `pageId` and its sub-pages. Returns the template id. */
export function saveAsTemplate(pageId: string): Promise<string> {
  return copyTree(pageId, null, { isTemplate: true });
}

/** Creates an empty page template. */
export function createPageTemplate(): string {
  return createPage(workspaceDoc, { title: "", parentId: null, kind: "page", createdBy: currentUserId(), isTemplate: true });
}

/** Creates an empty row template in a database. */
export function createRowTemplate(databaseId: string, doc: Y.Doc): string {
  const id = createPage(workspaceDoc, { title: "", parentId: databaseId, kind: "page", createdBy: currentUserId(), isTemplate: true });
  ensureRow(doc, id);
  return id;
}

