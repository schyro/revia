import { makeSnippet, searchTokens, hiddenTreeIds, inactiveTreeIds, titleScore, type PageMeta, type Snippet } from "@revia/core";
import { indexScope } from "./search-index";
import { indexSearch } from "./search-store";

export type SearchResult = {
  page: PageMeta;
  /** Body text around the first match, when the content matched. */
  snippet: Snippet | null;
  /** True when every query word is in the title. */
  titleMatch: boolean;
};

const BODY_LIMIT = 50;

/**
 * Searches the active workspace: titles in memory (every page is in the workspace
 * doc) and page content through the local FTS index. Title matches come first,
 * then content-only matches by relevance. Template pages never match; archived
 * pages, and everything inside them, only with `includeArchived`.
 */
export async function searchPages(
  query: string,
  pages: readonly PageMeta[],
  opts: { includeArchived?: boolean; limit?: number } = {},
): Promise<SearchResult[]> {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return [];
  // Template and trashed trees never match; an archived page hides everything below it too.
  const hidden = opts.includeArchived ? hiddenTreeIds(pages) : new Set([...hiddenTreeIds(pages), ...inactiveTreeIds(pages)]);
  const candidates = new Map(pages.filter((page) => !hidden.has(page.id)).map((page) => [page.id, page]));

  const hits = await indexSearch(indexScope(), tokens, BODY_LIMIT).catch((error: unknown) => {
    console.error("Search failed", error);
    return [];
  });
  const bodies = new Map(hits.filter((hit) => candidates.has(hit.pageId)).map((hit) => [hit.pageId, hit.body]));

  const titled = [...candidates.values()]
    .map((page) => ({ page, score: titleScore(page.title, tokens) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.page.title.length - b.page.title.length);

  const results: SearchResult[] = titled.map(({ page }) => {
    const body = bodies.get(page.id);
    return { page, snippet: body ? makeSnippet(body, tokens) : null, titleMatch: true };
  });
  const seen = new Set(results.map((r) => r.page.id));
  for (const [pageId, body] of bodies) {
    if (seen.has(pageId)) continue;
    results.push({ page: candidates.get(pageId)!, snippet: makeSnippet(body, tokens), titleMatch: false });
  }
  return results.slice(0, opts.limit ?? 50);
}
