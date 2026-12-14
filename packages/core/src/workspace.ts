import * as Y from "yjs";
import { PageMeta } from "./schema";
import { rankBetween, sortByRank } from "./order";

// The core tsconfig has neither DOM nor Node typings; every supported runtime provides this global.
declare const crypto: { randomUUID(): string };

// Each page is its own nested Y.Map so concurrent edits to different fields merge.
type PageMap = Y.Map<unknown>;

function pagesMap(doc: Y.Doc): Y.Map<PageMap> {
  return doc.getMap<PageMap>("pages");
}

function requirePage(doc: Y.Doc, id: string): PageMap {
  const page = pagesMap(doc).get(id);
  if (!page) throw new Error(`Page not found: ${id}`);
  return page;
}

/**
 * Concurrent moves on different replicas can merge into a parent cycle (A under B and B
 * under A), which would make the whole cycle unreachable from the root. Every replica
 * breaks each cycle the same way, without writing: the page with the smallest id in the
 * cycle is read as a root. A parent that is missing from `pages` ends the chain and is
 * left alone.
 */
function breakParentCycles(pages: PageMeta[]): PageMeta[] {
  const parentOf = new Map<string, string | null>();
  for (const page of pages) parentOf.set(page.id, page.parentId);
  const settled = new Set<string>();
  const roots = new Set<string>();
  for (const start of parentOf.keys()) {
    if (settled.has(start)) continue;
    const path: string[] = [];
    const onPath = new Map<string, number>();
    let current: string | null | undefined = start;
    while (current != null && parentOf.has(current) && !settled.has(current)) {
      const seenAt = onPath.get(current);
      if (seenAt !== undefined) {
        const cycle = path.slice(seenAt);
        roots.add(cycle.reduce((min, id) => (id < min ? id : min)));
        break;
      }
      onPath.set(current, path.length);
      path.push(current);
      current = parentOf.get(current);
    }
    for (const id of path) settled.add(id);
  }
  if (roots.size === 0) return pages;
  return pages.map((page) => (roots.has(page.id) ? { ...page, parentId: null } : page));
}

/**
 * Reads every page, skipping entries that fail validation. Parent cycles left by
 * concurrent moves are broken deterministically in the returned data (see
 * `breakParentCycles`); the doc itself is not modified.
 */
export function readPages(doc: Y.Doc): PageMeta[] {
  const result: PageMeta[] = [];
  pagesMap(doc).forEach((page) => {
    const parsed = PageMeta.safeParse(page.toJSON());
    if (parsed.success) result.push(parsed.data);
  });
  return breakParentCycles(result);
}

/**
 * Returns the children of `parentId` in rank order. Archived pages, template pages and
 * meetings (listed by the Meetings calendar, not the tree) are hidden by default.
 */
export function childrenOf(
  pages: PageMeta[],
  parentId: string | null,
  opts: { includeArchived?: boolean; includeTemplates?: boolean; includeMeetings?: boolean } = {},
): PageMeta[] {
  return sortByRank(
    pages.filter(
      (p) =>
        p.parentId === parentId &&
        (opts.includeArchived || !p.archived) &&
        (opts.includeTemplates || !p.isTemplate) &&
        (opts.includeMeetings || !p.meeting),
    ),
  );
}

/** False for folders, which have no page doc to load, sync or index. */
export function hasContent(page: PageMeta): boolean {
  return !page.folder;
}

/** Returns the ids of every page below `id`, at any depth. */
export function descendantIds(pages: PageMeta[], id: string): Set<string> {
  const result = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const page of pages) {
      if (page.parentId === current && !result.has(page.id)) {
        result.add(page.id);
        stack.push(page.id);
      }
    }
  }
  return result;
}

/**
 * Picks a rank among `siblings` (already sorted, without the page being placed).
 * Placed after `afterId`, before `beforeId`, or at the end when neither is given.
 */
function rankAmong(
  siblings: PageMeta[],
  beforeId?: string | null,
  afterId?: string | null,
): string {
  if (afterId) {
    const index = siblings.findIndex((p) => p.id === afterId);
    if (index >= 0) {
      return rankBetween(siblings[index]?.rank ?? null, siblings[index + 1]?.rank ?? null);
    }
  }
  if (beforeId) {
    const index = siblings.findIndex((p) => p.id === beforeId);
    if (index >= 0) {
      return rankBetween(siblings[index - 1]?.rank ?? null, siblings[index]?.rank ?? null);
    }
  }
  return rankBetween(siblings[siblings.length - 1]?.rank ?? null, null);
}

export function createPage(
  doc: Y.Doc,
  input: {
    title?: string;
    parentId: string | null;
    kind: "page" | "database";
    createdBy: string;
    icon?: string;
    afterId?: string | null;
    /** Creates a template page (hidden from the tree and views; see templates.ts). */
    isTemplate?: boolean;
    /** Creates a folder (kind "page", no content; see `PageMeta.folder`). */
    folder?: boolean;
    /** Creates a whiteboard (kind "page"; see `PageMeta.whiteboard`). */
    whiteboard?: boolean;
  },
): string {
  const id = crypto.randomUUID();
  doc.transact(() => {
    const siblings = childrenOf(readPages(doc), input.parentId, { includeArchived: true, includeTemplates: true, includeMeetings: true });
    const page: PageMap = new Y.Map<unknown>();
    pagesMap(doc).set(id, page);
    page.set("id", id);
    page.set("title", input.title ?? "");
    if (input.icon !== undefined) page.set("icon", input.icon);
    page.set("parentId", input.parentId);
    page.set("rank", rankAmong(siblings, null, input.afterId));
    page.set("kind", input.kind);
    page.set("createdAt", Date.now());
    page.set("createdBy", input.createdBy);
    page.set("archived", false);
    if (input.isTemplate) page.set("isTemplate", true);
    if (input.folder) page.set("folder", true);
    if (input.whiteboard) page.set("whiteboard", true);
  });
  return id;
}

/** Marks a page as a template or turns it back into a normal page. */
export function setTemplate(doc: Y.Doc, id: string, isTemplate: boolean): void {
  doc.transact(() => {
    const page = requirePage(doc, id);
    if (isTemplate) page.set("isTemplate", true);
    else page.delete("isTemplate");
  });
}

export function updatePage(
  doc: Y.Doc,
  id: string,
  patch: Partial<Pick<PageMeta, "title" | "icon" | "iconName" | "color" | "archived">>,
): void {
  doc.transact(() => {
    const page = requirePage(doc, id);
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) page.delete(key);
      else page.set(key, value);
    }
  });
}

/**
 * Records that a page's content (its page doc, or for a database its database doc)
 * changed at `at` (ms), so other clients re-sync just that page. Never
 * moves the value backwards, which keeps concurrent writers from flapping. Returns
 * false when the page is missing or already newer.
 */
export function touchPage(doc: Y.Doc, id: string, at: number, by?: string): boolean {
  const page = pagesMap(doc).get(id);
  if (!page) return false;
  const current = page.get("updatedAt");
  if (typeof current === "number" && current >= at) return false;
  doc.transact(() => {
    page.set("updatedAt", at);
    if (by !== undefined) page.set("updatedBy", by);
    // Without an editor, a previous editor would be credited for this change.
    else page.delete("updatedBy");
  });
  return true;
}

export function movePage(
  doc: Y.Doc,
  id: string,
  target: { parentId: string | null; beforeId?: string | null; afterId?: string | null },
): void {
  doc.transact(() => {
    const page = requirePage(doc, id);
    const pages = readPages(doc);
    if (target.parentId !== null) {
      if (target.parentId === id || descendantIds(pages, id).has(target.parentId)) {
        throw new Error("Cannot move a page into itself or one of its descendants");
      }
    }
    const siblings = childrenOf(pages, target.parentId, { includeArchived: true, includeTemplates: true, includeMeetings: true }).filter(
      (p) => p.id !== id,
    );
    page.set("parentId", target.parentId);
    page.set("rank", rankAmong(siblings, target.beforeId, target.afterId));
  });
}

/** Calls `cb` after any change to any page. Returns an unsubscribe function. */
export function observePages(doc: Y.Doc, cb: () => void): () => void {
  const pages = pagesMap(doc);
  const handler = () => cb();
  pages.observeDeep(handler);
  return () => pages.unobserveDeep(handler);
}
