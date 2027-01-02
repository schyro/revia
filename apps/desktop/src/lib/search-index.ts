import type * as Y from "yjs";
import { docName, extractPageText, foldText, hasContent, type PageMention, type PageMeta } from "@revia/core";
import { notePageText, previewBackfill, previewsBackfilled } from "./page-previews";
import { indexedPageIds, indexPut } from "./search-store";
import { useSession } from "./session";

/**
 * Keeps the local search index (SQLite FTS5, a rebuildable cache) in step with page
 * docs: every loaded page doc is indexed once on load and again after edits settle.
 * Background sync loads every doc of a teamspace at start, which indexes them all;
 * `backfillIndex` covers the local workspace and signed-out use.
 */

const DEBOUNCE_MS = 1500;
const PAGE_PREFIX = "page:";

type MentionListener = (pageId: string, mentions: PageMention[]) => void;
const mentionListeners = new Set<MentionListener>();

/** Called with a page's mentions every time it is indexed. */
export function onPageMentions(listener: MentionListener): () => void {
  mentionListeners.add(listener);
  return () => mentionListeners.delete(listener);
}

/** Index scope of the active workspace: the teamspace repo id, or "local". */
export function indexScope(): string {
  const repoId = useSession.getState().activeRepoId;
  return repoId === null ? "local" : String(repoId);
}

/** Indexes a page doc now and after every burst of edits. Returns a detach function that flushes. */
export function attachIndexer(name: string, doc: Y.Doc): () => void {
  if (!name.startsWith(PAGE_PREFIX)) return () => {};
  const pageId = name.slice(PAGE_PREFIX.length);
  const scope = indexScope();
  let timer: number | undefined;
  let lastText: string | null = null;

  const run = () => {
    timer = undefined;
    const { text, mentions } = extractPageText(doc.getXmlFragment("content"));
    for (const listener of mentionListeners) listener(pageId, mentions);
    notePageText(scope, pageId, text);
    if (text === lastText) return;
    lastText = text;
    indexPut(scope, pageId, text, foldText(text)).catch((error) => console.error("Search index write failed", error));
  };
  const onUpdate = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(run, DEBOUNCE_MS);
  };

  run();
  doc.on("update", onUpdate);
  return () => {
    doc.off("update", onUpdate);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      run();
    }
  };
}

/**
 * Loads and indexes page docs that have no index entry yet, one at a time, and once the
 * untitled ones whose first line is not known (see page-previews.ts). Used
 * where background sync does not run (local workspace, signed out). `acquire`
 * opens a doc by name; the indexer attached by the doc layer does the indexing.
 */
export async function backfillIndex(
  pages: readonly PageMeta[],
  acquire: (name: string) => { ready: Promise<void>; release: () => void },
  isCancelled: () => boolean,
): Promise<void> {
  const scope = indexScope();
  const indexed = new Set(await indexedPageIds(scope));
  const unread = new Set(previewBackfill(scope, pages));
  const missing = pages.filter((page) => hasContent(page) && (!indexed.has(page.id) || unread.has(page)));
  for (const page of missing) {
    if (isCancelled()) return;
    const acquired = acquire(docName.page(page.id));
    await acquired.ready;
    acquired.release();
  }
  previewsBackfilled(scope);
}
