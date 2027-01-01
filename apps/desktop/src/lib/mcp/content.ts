/**
 * Editing a page doc's BlockNote content for agents. Like the checklist edits, these touch
 * only the Yjs nodes involved, so a person typing elsewhere on the page is not disturbed;
 * the page is never rebuilt. See checklist.ts for how BlockNote lays out blocks.
 */
import { blocksToYXmlFragment, yXmlFragmentToBlocks } from "@blocknote/core/yjs";
import * as Y from "yjs";
import { headlessEditor, type HeadlessBlock } from "../transfer/headless";
import { prepareBlocks } from "../transfer/import";
import { blocksToMarkdown, type Blocks, type SerializeContext } from "../transfer/serialize";
import { ToolError } from "./args";
import { CONTAINER, containers, contentNode, GROUP, text } from "./checklist";

/** Images stored by Revia; Markdown shows and accepts them as they are. */
export const STORED_IMAGE = /^revia-(?:asset:[0-9a-f]{64}|local-image:[0-9a-f-]{36})$/i;

export type BlockEntry = { id: string; type: string; depth: number; markdown: string };

/** Short fingerprint of the content, to notice that a page changed between reading and editing. */
export function contentVersion(fragment: Y.XmlFragment): string {
  // cyrb53
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  const source = fragment.toString();
  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function requireVersion(fragment: Y.XmlFragment, version: string | null): void {
  if (version !== null && version !== contentVersion(fragment)) {
    throw new ToolError("The page changed since you read it, so nothing was edited. Read it again with get_page and redo the edit.");
  }
}

// ---------------------------------------------------------------------------
// Reading

/** Serializer settings for agents: like an export, but stored images keep their reference. */
export function agentContext(ctx: Omit<SerializeContext, "imageSrc">): SerializeContext {
  return { ...ctx, imageSrc: (url) => (STORED_IMAGE.test(url) ? url : null) };
}

export function readMarkdown(fragment: Y.XmlFragment, ctx: SerializeContext): string {
  return blocksToMarkdown(yXmlFragmentToBlocks(headlessEditor(), fragment) as Blocks, ctx);
}

/** Every block in document order. A block's Markdown leaves out the blocks nested in it, which have their own entries. */
export function readBlocks(fragment: Y.XmlFragment, ctx: SerializeContext): BlockEntry[] {
  const result: BlockEntry[] = [];
  const visit = (blocks: Blocks, depth: number) => {
    for (const block of blocks) {
      const own = [{ ...block, children: [] }] as unknown as Blocks;
      result.push({ id: block.id, type: block.type, depth, markdown: blocksToMarkdown(own, ctx).trimEnd() });
      visit(block.children as Blocks, depth + 1);
    }
  };
  visit(yXmlFragmentToBlocks(headlessEditor(), fragment) as Blocks, 0);
  return result;
}

// ---------------------------------------------------------------------------
// Markdown to blocks

export type MarkdownLinks = {
  /** Page id a link points at, when it is a page of the open teamspace. */
  pageOf(href: string): string | null;
  /** User id of a login, when it is a known person. */
  personOf(login: string): string | null;
};

/** Turns page links and @logins back into mentions, the way reading a page writes them out. */
function linkMentions(blocks: unknown[], links: MarkdownLinks): unknown[] {
  const inline = (item: unknown): unknown[] => {
    const node = item as { type?: unknown; href?: unknown; text?: unknown; styles?: { code?: unknown } };
    if (node?.type === "link" && typeof node.href === "string") {
      const id = links.pageOf(node.href);
      return [id === null ? item : { type: "mention", props: { kind: "page", id } }];
    }
    if (node?.type !== "text" || typeof node.text !== "string" || node.styles?.code) return [item];
    const parts: unknown[] = [];
    let from = 0;
    for (const match of node.text.matchAll(/(?<![\w@/.])@([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)/g)) {
      const id = links.personOf(match[1]!);
      if (id === null) continue;
      if (match.index > from) parts.push({ ...node, text: node.text.slice(from, match.index) });
      parts.push({ type: "mention", props: { kind: "person", id } });
      from = match.index + match[0].length;
    }
    if (from === 0) return [item];
    if (from < node.text.length) parts.push({ ...node, text: node.text.slice(from) });
    return parts;
  };
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== "object") return value;
    const node = value as Record<string, unknown>;
    if (node.type === "codeBlock") return node;
    const copy: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(node)) {
      copy[key] = key === "content" && node.type !== "link" && Array.isArray(child) ? child.flatMap(inline) : visit(child);
    }
    return copy;
  };
  return blocks.map(visit);
}

/**
 * Blocks for agent Markdown. Unsafe links and media are dropped as in an import. References
 * to images stored by Revia only work when `images` (the ones already on the page) has them.
 */
export function markdownBlocks(markdown: string, links: MarkdownLinks, images: ReadonlySet<string> = new Set()): HeadlessBlock[] {
  const blocks = headlessEditor().tryParseMarkdownToBlocks(markdown);
  return prepareBlocks(linkMentions(blocks, links), new Map(), images);
}

/** References of the stored images on a page. */
export function storedImages(fragment: Y.XmlFragment): Set<string> {
  const urls = new Set<string>();
  containers(fragment, 0, (container) => {
    const url: unknown = contentNode(container)?.getAttribute("url");
    if (typeof url === "string" && STORED_IMAGE.test(url)) urls.add(url);
  });
  return urls;
}

/** Block nodes built in a scratch doc: BlockNote assigns ids and the exact node layout there. */
function build(blocks: readonly HeadlessBlock[]): Y.XmlElement[] {
  const scratch = new Y.Doc().getXmlFragment("content");
  blocksToYXmlFragment(headlessEditor(), blocks as HeadlessBlock[], scratch);
  const root = scratch.get(0);
  if (!(root instanceof Y.XmlElement)) throw new Error("Could not build the blocks");
  return root.toArray().filter((n): n is Y.XmlElement => n instanceof Y.XmlElement);
}

// ---------------------------------------------------------------------------
// Editing. Call these inside a transaction.

function isEmptyParagraph(container: Y.XmlElement): boolean {
  const content = contentNode(container);
  return container.length === 1 && content?.nodeName === "paragraph" && text(content) === "";
}

/** The blocks with these ids, in document order. */
function findContainers(fragment: Y.XmlFragment, ids: readonly string[]): Y.XmlElement[] {
  const byId = new Map<string, Y.XmlElement>();
  containers(fragment, 0, (container) => {
    const id = container.getAttribute("id");
    if (typeof id === "string" && !byId.has(id)) byId.set(id, container);
  });
  const unknown = ids.filter((id) => !byId.has(id));
  if (unknown.length) {
    throw new ToolError(`No block with id ${unknown.map((id) => `"${id}"`).join(", ")} on this page. Read the page again with includeBlocks for current ids.`);
  }
  const wanted = new Set(ids);
  return [...byId].filter(([id]) => wanted.has(id)).map(([, container]) => container);
}

const parentOf = (container: Y.XmlElement) => container.parent as Y.XmlElement;
const indexIn = (container: Y.XmlElement) => parentOf(container).toArray().indexOf(container);

/** Removes blocks with everything nested in them. The editor needs at least one block, and no empty groups. */
export function removeContainers(targets: readonly Y.XmlElement[]): void {
  for (const container of targets) {
    const index = container.parent ? indexIn(container) : -1;
    // Gone already, together with a block it was nested in.
    if (index < 0) continue;
    const parent = parentOf(container);
    parent.delete(index, 1);
    if (parent.length > 0) continue;
    const holder = parent.parent;
    if (holder instanceof Y.XmlElement && holder.nodeName === CONTAINER) holder.delete(holder.toArray().indexOf(parent), 1);
    else parent.insert(0, build([{ type: "paragraph" } as HeadlessBlock]).map((el) => el.clone()));
  }
}

export type InsertPlace = { afterId?: string | null; beforeId?: string | null; atStart?: boolean };

/**
 * Adds blocks next to a block, at the start, or at the end of the page (before the empty
 * paragraph the editor keeps last). Returns the new top blocks' ids.
 */
export function insertBlocks(fragment: Y.XmlFragment, blocks: readonly HeadlessBlock[], place: InsertPlace): string[] {
  const built = build(blocks);
  insertNodes(fragment, built.map((el) => el.clone()), place);
  return built.map((el) => el.getAttribute("id") as string);
}

/** Puts block nodes that are not in a doc yet where `place` says. */
function insertNodes(fragment: Y.XmlFragment, nodes: Y.XmlElement[], place: InsertPlace): void {
  const root = fragment.get(0);
  if (!(root instanceof Y.XmlElement) || root.nodeName !== GROUP) {
    if (fragment.length > 0) throw new ToolError("This page's content has an unexpected layout; cannot edit it.");
    if (place.afterId || place.beforeId) findContainers(fragment, [(place.afterId ?? place.beforeId)!]);
    const group = new Y.XmlElement(GROUP);
    fragment.insert(0, [group]);
    group.insert(0, nodes);
  } else if (place.afterId || place.beforeId) {
    const [target] = findContainers(fragment, [(place.afterId ?? place.beforeId)!]);
    parentOf(target!).insert(indexIn(target!) + (place.afterId ? 1 : 0), nodes);
  } else {
    const last = root.get(root.length - 1);
    const end = last instanceof Y.XmlElement && isEmptyParagraph(last) ? root.length - 1 : root.length;
    root.insert(place.atStart ? 0 : end, nodes);
  }
}

/**
 * Puts `blocks` where the topmost block of `ids` was and removes the listed blocks. The first new
 * block keeps the first id. Replacing a single block keeps what is nested in it, unless the
 * new blocks bring nested ones; when several are replaced, nested blocks must be listed too,
 * so none disappears unnoticed.
 */
export function replaceBlocks(fragment: Y.XmlFragment, ids: readonly string[], blocks: readonly HeadlessBlock[]): string[] {
  const targets = findContainers(fragment, ids);
  const listed = new Set(ids);
  const nestedOf = (container: Y.XmlElement) =>
    container.toArray().find((n): n is Y.XmlElement => n instanceof Y.XmlElement && n.nodeName === GROUP);
  if (targets.length > 1) {
    const missing: string[] = [];
    for (const target of targets) {
      const group = nestedOf(target);
      if (group) containers(group, 0, (nested) => {
        const id = nested.getAttribute("id") as string;
        if (!listed.has(id)) missing.push(id);
      });
    }
    if (missing.length) throw new ToolError(`These blocks are nested in the ones to replace; list them too: ${[...new Set(missing)].join(", ")}.`);
  }
  const first = targets[0]!;
  const built = build(blocks).map((el) => el.clone());
  const kept = targets.length === 1 ? nestedOf(first) : undefined;
  const nested = kept?.clone();
  const parent = parentOf(first);
  const index = indexIn(first);
  const firstId = first.getAttribute("id") as string;
  parent.insert(index, built);
  built[0]!.setAttribute("id", firstId);
  const last = built[built.length - 1]!;
  if (nested && !built.some(nestedOf)) last.insert(last.length, [nested]);
  removeContainers(targets);
  return built.map((el) => el.getAttribute("id") as string);
}

/**
 * Moves blocks, with everything nested in them, next to a block or to the start or end of the
 * page. They keep their order on the page, their ids and their settings, such as an image's
 * width. Returns the ids of the moved top blocks.
 */
export function moveBlocks(fragment: Y.XmlFragment, ids: readonly string[], place: InsertPlace): string[] {
  const listed = new Set(findContainers(fragment, ids));
  const inListed = (container: Y.XmlElement) => {
    for (let node = container.parent; node instanceof Y.XmlElement; node = node.parent) if (listed.has(node)) return true;
    return false;
  };
  // A block nested in another listed one goes along with it.
  const targets = [...listed].filter((container) => !inListed(container));
  const anchorId = place.afterId ?? place.beforeId;
  if (anchorId) {
    const [anchor] = findContainers(fragment, [anchorId]);
    if (listed.has(anchor!) || inListed(anchor!)) throw new ToolError("Blocks cannot be moved next to or into themselves.");
  }
  const moved = targets.map((container) => container.getAttribute("id") as string);
  // Yjs cannot move nodes, so copies take their place.
  insertNodes(fragment, targets.map((container) => container.clone()), place);
  removeContainers(targets);
  return moved;
}

/**
 * Repairs what undoing an edit can leave behind when the page was changed in between: two
 * groups in one block, an empty group, an id used twice, or a page without blocks. The editor
 * would drop content it cannot place.
 */
export function tidy(fragment: Y.XmlFragment): void {
  const groupsOf = (node: Y.XmlFragment) => node.toArray().filter((n): n is Y.XmlElement => n instanceof Y.XmlElement && n.nodeName === GROUP);
  const drop = (node: Y.XmlElement) => {
    const parent = node.parent as Y.XmlFragment;
    parent.delete(parent.toArray().indexOf(node), 1);
  };
  const all: Y.XmlElement[] = [];
  containers(fragment, 0, (container) => all.push(container));
  // From the innermost out, so a group emptied here is seen by the block around it.
  for (const holder of [...all.reverse(), fragment]) {
    const [first, ...others] = groupsOf(holder);
    if (!first) continue;
    for (const other of others) {
      first.insert(first.length, other.toArray().map((n) => (n as Y.XmlElement).clone()));
      drop(other);
    }
    if (first.length > 0) continue;
    if (holder === fragment) first.insert(0, build([{ type: "paragraph" } as HeadlessBlock]).map((el) => el.clone()));
    else drop(first);
  }
  const seen = new Set<unknown>();
  containers(fragment, 0, (container) => {
    const id = container.getAttribute("id");
    if (seen.has(id)) container.setAttribute("id", crypto.randomUUID());
    else seen.add(id);
  });
}

/** Removes blocks and what is nested in them. */
export function deleteBlocks(fragment: Y.XmlFragment, ids: readonly string[]): void {
  removeContainers(findContainers(fragment, ids));
}

const unescapeMarkdown = (value: string) => value.replace(/\\([\\`*_[\]<~#>+\-=.)])/g, "$1");

function textNodes(node: Y.XmlFragment | Y.XmlElement, visit: (text: Y.XmlText) => void): void {
  for (const child of node.toArray()) {
    if (child instanceof Y.XmlText) visit(child);
    else if (child instanceof Y.XmlElement) textNodes(child, visit);
  }
}

/**
 * Replaces a passage inside blocks, keeping its formatting. The passage must be unique
 * unless `all` is set. Returns how many were replaced.
 */
export function replaceText(fragment: Y.XmlFragment, find: string, replacement: string, all: boolean): number {
  if (!find) throw new ToolError(`"find" must not be empty.`);
  const search = (needle: string) => {
    const hits: { node: Y.XmlText; index: number }[] = [];
    textNodes(fragment, (node) => {
      const value = text(node);
      for (let at = value.indexOf(needle); at >= 0; at = value.indexOf(needle, at + needle.length)) hits.push({ node, index: at });
    });
    return hits;
  };
  let needle = find;
  let insert = replacement;
  let hits = search(needle);
  // Text copied from get_page carries Markdown escapes such as "\_".
  if (hits.length === 0 && unescapeMarkdown(find) !== find) {
    needle = unescapeMarkdown(find);
    insert = unescapeMarkdown(replacement);
    hits = search(needle);
  }
  if (hits.length === 0) {
    throw new ToolError(
      "That text is not on the page. It must be inside one block, exactly as written (case included) and without Markdown marks such as ** or #. " +
        "To change formatting or whole blocks use replace_blocks.",
    );
  }
  if (hits.length > 1 && !all) throw new ToolError(`That text appears ${hits.length} times. Give a longer passage that is unique, or set all to true.`);
  // From the end, so earlier positions stay valid.
  for (const { node, index } of hits.reverse()) {
    // Inserted behind the passage's first character, the new text takes that character's formatting.
    if (insert) node.insert(index + 1, insert);
    if (needle.length > 1) node.delete(index + 1 + insert.length, needle.length - 1);
    node.delete(index, 1);
  }
  return hits.length;
}
