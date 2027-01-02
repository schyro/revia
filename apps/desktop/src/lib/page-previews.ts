import { useSyncExternalStore } from "react";
import type { PageMeta } from "@revia/core";
import { useTranslation } from "./i18n";
import { useSession } from "./session";

/*
 * First lines of pages, shown in place of a missing title. A rebuildable per-device cache fed
 * by the search indexer, which reads every loaded page doc anyway. All lines seen are kept in
 * memory, so a page that loses its title has one at once; only those of untitled pages are
 * stored, per workspace scope.
 */

const MAX_LENGTH = 120;
const MAX_STORED = 300;
const SAVE_MS = 1000;

type Scope = {
  lines: Map<string, string>;
  /** Ids whose line came from storage: kept while their page has not loaded yet. */
  stored: Set<string>;
  /** Whether the pages that were indexed before this cache existed have been read. */
  backfilled: boolean;
  saved: string;
};

const scopes = new Map<string, Scope>();
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let pagesById = new Map<string, PageMeta>();

const key = (scope: string) => `revia:page-previews:${scope}`;

function scopeOf(scope: string): Scope {
  let entry = scopes.get(scope);
  if (entry) return entry;
  entry = { lines: new Map(), stored: new Set(), backfilled: false, saved: "" };
  try {
    entry.saved = localStorage.getItem(key(scope)) ?? "";
    const parsed = JSON.parse(entry.saved || "{}") as { lines?: unknown; backfilled?: unknown } | null;
    entry.backfilled = parsed?.backfilled === true;
    for (const [id, line] of Object.entries(parsed?.lines ?? {})) {
      if (typeof line === "string" && line) entry.lines.set(id, line.slice(0, MAX_LENGTH));
    }
    entry.stored = new Set(entry.lines.keys());
  } catch {
    // Missing or unreadable: the indexer fills it again.
  }
  scopes.set(scope, entry);
  return entry;
}

/** The first line of `text` that is not blank, shortened for a row. */
export function firstLine(text: string): string {
  const line = /\S[^\n]*/.exec(text)?.[0] ?? "";
  // Cut by code points, so an emoji is never halved.
  return [...line.slice(0, MAX_LENGTH * 2).replace(/\s+/g, " ").trim()].slice(0, MAX_LENGTH).join("");
}

/** Whether a page's text may stand in for its title; other kinds are named after what they are. */
function usesPreview(page: PageMeta): boolean {
  return !page.title.trim() && page.kind === "page" && !page.folder && !page.whiteboard;
}

function save(scope: string) {
  const entry = scopeOf(scope);
  const lines = [...entry.lines].filter(([id]) => {
    const page = pagesById.get(id);
    return page ? usesPreview(page) : entry.stored.has(id);
  });
  const kept = lines.slice(-MAX_STORED);
  entry.stored = new Set(kept.map(([id]) => id));
  const next = JSON.stringify({ lines: Object.fromEntries(kept), backfilled: entry.backfilled });
  if (next === entry.saved) return;
  entry.saved = next;
  try {
    localStorage.setItem(key(scope), next);
  } catch {
    // Not stored; the lines still show until the app closes.
  }
}

function scheduleSave(scope: string) {
  if (timers.has(scope)) return;
  timers.set(
    scope,
    setTimeout(() => {
      timers.delete(scope);
      save(scope);
    }, SAVE_MS),
  );
}

/** Records the text of a page doc; the indexer calls it for every loaded page and after edits. */
export function notePageText(scope: string, pageId: string, text: string): void {
  const { lines } = scopeOf(scope);
  const line = firstLine(text);
  if ((lines.get(pageId) ?? "") === line) return;
  // Deleted first, so that the newest line is last and survives the cap.
  lines.delete(pageId);
  if (line) lines.set(pageId, line);
  scheduleSave(scope);
  listeners.forEach((listener) => listener());
}

/** Tells the cache the current pages, so stored lines of pages that now have a title go away. */
export function prunePreviews(scope: string, pages: readonly PageMeta[]): void {
  pagesById = new Map(pages.map((page) => [page.id, page]));
  scheduleSave(scope);
}

/** Untitled pages to read once, on a device that indexed them before this cache existed. */
export function previewBackfill(scope: string, pages: readonly PageMeta[]): PageMeta[] {
  const entry = scopeOf(scope);
  return entry.backfilled ? [] : pages.filter((page) => usesPreview(page) && !entry.lines.has(page.id));
}

export function previewsBackfilled(scope: string): void {
  scopeOf(scope).backfilled = true;
  scheduleSave(scope);
}

export function pagePreview(scope: string, pageId: string): string | undefined {
  return scopeOf(scope).lines.get(pageId);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const subscribeNothing = () => () => {};

/**
 * What to call a page in a list: its title, else its first line of text, else "Untitled".
 * `untitled` tells a page without a title apart from one that is really named "Untitled".
 */
export function usePageLabel(page: PageMeta): { label: string; untitled: boolean } {
  const t = useTranslation();
  const scope = useSession((s) => (s.activeRepoId === null ? "local" : String(s.activeRepoId)));
  const wanted = usesPreview(page);
  const preview = useSyncExternalStore(wanted ? subscribe : subscribeNothing, () => (wanted ? pagePreview(scope, page.id) : undefined));
  if (page.title.trim()) return { label: page.title, untitled: false };
  return { label: preview ?? t(page.folder ? "pages.untitledFolder" : "common.untitled"), untitled: true };
}
