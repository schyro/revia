import * as Y from "yjs";
import { MENTION_NODE } from "./page-text";
import { copyWhiteboard } from "./whiteboard";
import type { PageMeta } from "./schema";

// The core tsconfig has neither DOM nor Node typings; every supported runtime provides this global.
declare const crypto: { randomUUID(): string };

// Templates are ordinary pages flagged with `isTemplate` in the workspace doc (see
// `createPage` / `setTemplate`). These helpers copy a template's content into a new
// page doc or database doc. Content is copied by cloning Yjs nodes, never by
// rebuilding it from JSON.

/**
 * Clones every node of `from`'s `content` fragment into the empty `content` fragment
 * of `to`, in one transaction, and a whiteboard's elements likewise. Mentions in the copy get new ids (and `by`/`at`), so
 * each copy counts as a new mention. Throws when the target already has content.
 */
export function copyContent(from: Y.Doc, to: Y.Doc, opts: { by?: string; at?: number } = {}): void {
  const source = from.getXmlFragment("content");
  const target = to.getXmlFragment("content");
  if (target.length > 0) throw new Error("Cannot copy content into a non-empty page");
  // Hooks (custom serialised nodes) are not used by the editor and cannot be cloned into a fragment.
  const nodes = source
    .toArray()
    .filter((node): node is Y.XmlElement | Y.XmlText => node instanceof Y.XmlElement || node instanceof Y.XmlText)
    .map((node) => node.clone());
  // A whiteboard's canvas lives in the same page doc.
  copyWhiteboard(from, to);
  if (nodes.length === 0) return;
  to.transact(() => {
    target.insert(0, nodes);
    // Each copy is a new mention for the inbox: fresh id, and the copier as author.
    const renew = (node: Y.XmlElement | Y.XmlText) => {
      if (!(node instanceof Y.XmlElement)) return;
      if (node.nodeName === MENTION_NODE) {
        node.setAttribute("mentionId", crypto.randomUUID());
        node.setAttribute("at", (opts.at ?? Date.now()) as unknown as string);
        if (opts.by !== undefined) node.setAttribute("by", opts.by);
        return;
      }
      for (const child of node.toArray()) if (!(child instanceof Y.XmlHook)) renew(child);
    };
    for (const node of nodes) renew(node);
  });
}

const schemaMaps = ["properties", "views"] as const;

/**
 * Copies the schema of database doc `from` into the empty database doc `to`: properties
 * (with options), views (with filters, sorts, grouping, hidden properties) and settings.
 * Ids are kept, so references between them stay valid. Rows are not copied. Throws when
 * the target already has properties, views or settings.
 */
export function copyDatabaseSchema(from: Y.Doc, to: Y.Doc): void {
  if ([...schemaMaps, "settings"].some((name) => to.getMap(name).size > 0)) {
    throw new Error("Cannot copy a database schema into a non-empty database");
  }
  to.transact(() => {
    for (const name of schemaMaps) {
      const target = to.getMap<Y.Map<unknown>>(name);
      from.getMap<Y.Map<unknown>>(name).forEach((entry, id) => {
        target.set(id, entry.clone());
      });
    }
    const settings = to.getMap<unknown>("settings");
    from.getMap<unknown>("settings").forEach((value, key) => {
      settings.set(key, value instanceof Y.AbstractType ? value.clone() : value);
    });
  });
}

/**
 * Ids of every template page and everything below it (sub-pages of a page template).
 * Lists and search leave these out.
 */
export function templateTreeIds(pages: readonly PageMeta[]): Set<string> {
  const byParent = new Map<string, PageMeta[]>();
  for (const page of pages) {
    if (page.parentId === null) continue;
    byParent.set(page.parentId, [...(byParent.get(page.parentId) ?? []), page]);
  }
  const result = new Set<string>();
  const stack = pages.filter((page) => page.isTemplate).map((page) => page.id);
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (result.has(id)) continue;
    result.add(id);
    for (const child of byParent.get(id) ?? []) stack.push(child.id);
  }
  return result;
}
