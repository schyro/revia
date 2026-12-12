import { create } from "zustand";
import { persist } from "zustand/middleware";
import { hiddenTreeIds, trashedTreeIds, type PageMention, type PageMeta } from "@revia/core";
import { indexScope, onPageMentions } from "./search-index";
import { usePages } from "./workspace";
import { useTranslation } from "./i18n";

/**
 * Backlinks: which pages mention which pages. A rebuildable derived cache like the search
 * index, fed by the indexer (every loaded page doc reports its mentions) and kept per scope
 * so the local workspace and each teamspace stay apart. Nothing here is shared data.
 */

type Links = Record<string, string[]>;

type BacklinkState = {
  /** scope -> source page id -> target page ids (deduped, never the source itself). */
  scopes: Record<string, Links>;
  setLinks: (scope: string, sourceId: string, targets: string[]) => void;
};

/** Distinct page targets a page links to, excluding itself. */
export function pageLinkTargets(sourceId: string, mentions: readonly PageMention[]): string[] {
  const targets = new Set<string>();
  for (const mention of mentions) {
    if (mention.kind === "page" && mention.id !== sourceId) targets.add(mention.id);
  }
  return [...targets];
}

/** Returns `links` with the source's targets replaced; the same object when nothing changes. */
export function withSourceLinks(links: Links, sourceId: string, targets: string[]): Links {
  const previous = links[sourceId];
  if (targets.length === 0) {
    if (!previous) return links;
    const { [sourceId]: _removed, ...rest } = links;
    return rest;
  }
  if (previous && previous.length === targets.length && previous.every((id, i) => id === targets[i])) return links;
  return { ...links, [sourceId]: targets };
}

/** Ids of the pages in `links` that point at `pageId`. */
export function sourcesLinkingTo(links: Links, pageId: string): string[] {
  return Object.entries(links)
    .filter(([sourceId, targets]) => sourceId !== pageId && targets.includes(pageId))
    .map(([sourceId]) => sourceId);
}

export const useBacklinkStore = create<BacklinkState>()(
  persist(
    (set) => ({
      scopes: {},
      setLinks: (scope, sourceId, targets) =>
        set((s) => {
          const current = s.scopes[scope] ?? {};
          const next = withSourceLinks(current, sourceId, targets);
          return next === current ? s : { scopes: { ...s.scopes, [scope]: next } };
        }),
    }),
    { name: "revia-backlinks" },
  ),
);

onPageMentions((pageId, mentions) => {
  useBacklinkStore.getState().setLinks(indexScope(), pageId, pageLinkTargets(pageId, mentions));
});

const EMPTY: Links = {};

/** Live pages that link to `pageId`, sorted by title. */
export function useBacklinks(pageId: string): PageMeta[] {
  const t = useTranslation();
  const pages = usePages();
  const links = useBacklinkStore((s) => s.scopes[indexScope()] ?? EMPTY);
  const sources = sourcesLinkingTo(links, pageId);
  if (sources.length === 0) return [];
  const hidden = hiddenTreeIds(pages);
  const trashed = trashedTreeIds(pages);
  const live = new Map(pages.filter((p) => !p.archived && !hidden.has(p.id) && !trashed.has(p.id)).map((p) => [p.id, p]));
  return sources
    .flatMap((id) => live.get(id) ?? [])
    .sort((a, b) => (a.title || t("common.untitled")).localeCompare(b.title || t("common.untitled"), undefined, { sensitivity: "base" }));
}
