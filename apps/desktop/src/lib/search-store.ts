import { invoke, isTauri } from "@tauri-apps/api/core";

export interface IndexHit {
  pageId: string;
  body: string;
  /** bm25 rank: lower (more negative) is more relevant. */
  score: number;
}

/** Inserts or replaces the indexed text of a page. `folded` is the case/diacritic-folded `body`. */
export async function indexPut(scope: string, pageId: string, body: string, folded: string): Promise<void> {
  if (!isTauri()) return;
  await invoke<void>("index_put", { scope, pageId, body, folded });
}

/** Removes a page from the index. */
export async function indexRemove(pageId: string): Promise<void> {
  if (!isTauri()) return;
  await invoke<void>("index_remove", { pageId });
}

/** Finds pages in a scope matching all tokens as prefixes, best matches first. */
export async function indexSearch(scope: string, tokens: string[], limit: number): Promise<IndexHit[]> {
  if (!isTauri()) return [];
  return invoke<IndexHit[]>("index_search", { scope, tokens, limit });
}

/** Ids of all pages currently indexed in a scope. */
export async function indexedPageIds(scope: string): Promise<string[]> {
  if (!isTauri()) return [];
  return invoke<string[]>("index_page_ids", { scope });
}
