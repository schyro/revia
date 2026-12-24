/**
 * Checklist items in a page doc's BlockNote content. Edits touch only the Yjs nodes
 * involved (one attribute, or one inserted block); the page is never rebuilt.
 *
 * BlockNote stores a block as `blockContainer` (attribute `id`) whose first child is
 * the content node (`checkListItem`, attribute `checked`), optionally followed by a
 * `blockGroup` of nested blocks. The document root is one `blockGroup`.
 */
import * as Y from "yjs";
import type { HeadlessBlock } from "../transfer/headless";
import { ToolError } from "./args";
import { insertBlocks, removeContainers } from "./content";

export const CONTAINER = "blockContainer";
export const GROUP = "blockGroup";
const CHECK = "checkListItem";

export type ChecklistItem = { id: string; text: string; checked: boolean; depth: number };

export function text(node: Y.XmlElement | Y.XmlText | Y.XmlHook): string {
  if (node instanceof Y.XmlText) {
    return (node.toDelta() as { insert: unknown }[]).map((op) => (typeof op.insert === "string" ? op.insert : "")).join("");
  }
  if (!(node instanceof Y.XmlElement)) return "";
  // A mention is an inline element without text of its own.
  if (node.nodeName === "mention") {
    const attrs = node.getAttributes() as Record<string, unknown>;
    return attrs.kind === "page" ? "[page]" : "@" + String(attrs.id ?? "");
  }
  return node.toArray().map(text).join("");
}

function isChecked(value: unknown): boolean {
  return value === true || value === "true";
}

export function containers(group: Y.XmlElement | Y.XmlFragment, depth: number, visit: (el: Y.XmlElement, depth: number) => void) {
  for (const child of group.toArray()) {
    if (!(child instanceof Y.XmlElement)) continue;
    if (child.nodeName === GROUP) {
      containers(child, depth, visit);
      continue;
    }
    if (child.nodeName !== CONTAINER) continue;
    visit(child, depth);
    for (const nested of child.toArray()) {
      if (nested instanceof Y.XmlElement && nested.nodeName === GROUP) containers(nested, depth + 1, visit);
    }
  }
}

export function contentNode(container: Y.XmlElement): Y.XmlElement | null {
  const first = container.get(0);
  return first instanceof Y.XmlElement ? first : null;
}

/** Every checklist item in document order, nested ones included. */
export function readChecklist(fragment: Y.XmlFragment): ChecklistItem[] {
  const items: ChecklistItem[] = [];
  containers(fragment, 0, (container, depth) => {
    const content = contentNode(container);
    const id = container.getAttribute("id");
    if (!content || content.nodeName !== CHECK || typeof id !== "string") return;
    items.push({ id, text: text(content).trim(), checked: isChecked(content.getAttribute("checked")), depth });
  });
  return items;
}

/** Checks or unchecks one item and/or changes its text. Returns the item as it is afterwards. */
export function setChecklistItem(
  fragment: Y.XmlFragment,
  itemId: string,
  checked: boolean | null,
  origin: unknown,
  newText: string | null = null,
): ChecklistItem {
  let found: { content: Y.XmlElement; depth: number } | null = null;
  containers(fragment, 0, (container, depth) => {
    if (!found && container.getAttribute("id") === itemId) {
      const content = contentNode(container);
      if (content?.nodeName === CHECK) found = { content, depth };
    }
  });
  if (!found) throw new ToolError(`No checklist item with id "${itemId}" on this page. Read the page again for current ids.`);
  const { content, depth } = found as { content: Y.XmlElement; depth: number };
  fragment.doc!.transact(() => {
    if (checked !== null && isChecked(content.getAttribute("checked")) !== checked) {
      // Attribute values are stored as written; BlockNote writes booleans.
      content.setAttribute("checked", checked as unknown as string);
    }
    if (newText !== null && newText !== text(content)) {
      content.delete(0, content.length);
      content.insert(0, [new Y.XmlText(newText)]);
    }
  }, origin);
  return { id: itemId, text: text(content).trim(), checked: isChecked(content.getAttribute("checked")), depth };
}

/**
 * Adds unchecked items at the end of the page, or right after block `afterId`. Returns the
 * new items.
 */
export function addChecklistItems(fragment: Y.XmlFragment, texts: readonly string[], afterId: string | null, origin: unknown): ChecklistItem[] {
  // Partial blocks: BlockNote fills in ids and default props, as for imported Markdown.
  const blocks = texts.map((t) => ({ type: "checkListItem", props: { checked: false }, content: t, children: [] })) as unknown as HeadlessBlock[];
  const ids = fragment.doc!.transact(() => insertBlocks(fragment, blocks, { afterId }), origin);
  // Read back, so the items returned are what the page now holds.
  const current = new Map(readChecklist(fragment).map((item) => [item.id, item]));
  return ids.map((id) => current.get(id)).filter((item): item is ChecklistItem => item !== undefined);
}

/** Removes a checklist item and its nested blocks. Returns the removed item. */
export function deleteChecklistItem(fragment: Y.XmlFragment, itemId: string, origin: unknown): ChecklistItem {
  let found: { container: Y.XmlElement; depth: number } | null = null;
  containers(fragment, 0, (container, depth) => {
    if (!found && container.getAttribute("id") === itemId && contentNode(container)?.nodeName === CHECK) found = { container, depth };
  });
  if (!found) throw new ToolError(`No checklist item with id "${itemId}" on this page. Read the page again for current ids.`);
  const { container, depth } = found as { container: Y.XmlElement; depth: number };
  const content = contentNode(container)!;
  const item = { id: itemId, text: text(content).trim(), checked: isChecked(content.getAttribute("checked")), depth };
  fragment.doc!.transact(() => removeContainers([container]), origin);
  return item;
}
