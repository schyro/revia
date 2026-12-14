/**
 * Checklist items in a page doc's BlockNote content. Edits touch only the Yjs nodes
 * involved (one attribute, or one inserted block); the page is never rebuilt.
 *
 * BlockNote stores a block as `blockContainer` (attribute `id`) whose first child is
 * the content node (`checkListItem`, attribute `checked`), optionally followed by a
 * `blockGroup` of nested blocks. The document root is one `blockGroup`.
 */
import { blocksToYXmlFragment } from "@blocknote/core/yjs";
import * as Y from "yjs";
import { headlessEditor, type HeadlessBlock } from "../transfer/headless";
import { ToolError } from "./protocol";

const CONTAINER = "blockContainer";
const GROUP = "blockGroup";
const CHECK = "checkListItem";

export type ChecklistItem = { id: string; text: string; checked: boolean; depth: number };

function text(node: Y.XmlElement | Y.XmlText | Y.XmlHook): string {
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

function containers(group: Y.XmlElement | Y.XmlFragment, depth: number, visit: (el: Y.XmlElement, depth: number) => void) {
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

function contentNode(container: Y.XmlElement): Y.XmlElement | null {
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

/** Checks or unchecks one item. Returns the item as it is afterwards. */
export function setChecklistItem(fragment: Y.XmlFragment, itemId: string, checked: boolean, origin: unknown): ChecklistItem {
  let found: { content: Y.XmlElement; depth: number } | null = null;
  containers(fragment, 0, (container, depth) => {
    if (!found && container.getAttribute("id") === itemId) {
      const content = contentNode(container);
      if (content?.nodeName === CHECK) found = { content, depth };
    }
  });
  if (!found) throw new ToolError(`No checklist item with id "${itemId}" on this page. Read the page again for current ids.`);
  const { content, depth } = found as { content: Y.XmlElement; depth: number };
  if (isChecked(content.getAttribute("checked")) !== checked) {
    // Attribute values are stored as written; BlockNote writes booleans.
    fragment.doc!.transact(() => content.setAttribute("checked", checked as unknown as string), origin);
  }
  return { id: itemId, text: text(content).trim(), checked, depth };
}

function isEmptyParagraph(container: Y.XmlElement): boolean {
  const content = contentNode(container);
  return container.length === 1 && content?.nodeName === "paragraph" && text(content) === "";
}

/**
 * Adds unchecked items at the end of the page, or right after item `afterId`. A trailing
 * empty paragraph (BlockNote keeps one at the end) stays last. Returns the new items.
 */
export function addChecklistItems(fragment: Y.XmlFragment, texts: readonly string[], afterId: string | null, origin: unknown): ChecklistItem[] {
  // Partial blocks: BlockNote fills in ids and default props, as for imported Markdown.
  const blocks = texts.map((t) => ({ type: "checkListItem", props: { checked: false }, content: t, children: [] })) as unknown as HeadlessBlock[];
  const editor = headlessEditor();
  // Built in a scratch doc first: BlockNote assigns ids and the exact node layout.
  const scratch = new Y.Doc().getXmlFragment("content");
  blocksToYXmlFragment(editor, blocks, scratch);
  const scratchRoot = scratch.get(0);
  if (!(scratchRoot instanceof Y.XmlElement)) throw new Error("Could not build checklist blocks");
  const built = scratchRoot.toArray().filter((n): n is Y.XmlElement => n instanceof Y.XmlElement);
  const ids = built.map((el) => el.getAttribute("id") as string);

  const before = new Set(readChecklist(fragment).map((item) => item.id));
  let filledEmptyPage = false;
  fragment.doc!.transact(() => {
    const root = fragment.get(0);
    if (!(root instanceof Y.XmlElement) || root.nodeName !== GROUP) {
      if (fragment.length > 0) throw new ToolError("This page's content has an unexpected layout; cannot add items.");
      blocksToYXmlFragment(editor, blocks, fragment);
      filledEmptyPage = true;
      return;
    }
    let parent: Y.XmlElement = root;
    let index = root.length;
    if (afterId) {
      let target: Y.XmlElement | null = null;
      containers(fragment, 0, (container) => {
        if (!target && container.getAttribute("id") === afterId) target = container;
      });
      if (!target) throw new ToolError(`No block with id "${afterId}" on this page.`);
      const container = target as Y.XmlElement;
      parent = container.parent as Y.XmlElement;
      index = parent.toArray().indexOf(container) + 1;
    } else {
      const last = root.get(root.length - 1);
      if (last instanceof Y.XmlElement && isEmptyParagraph(last)) index -= 1;
    }
    parent.insert(index, built.map((el) => el.clone()));
  }, origin);

  // Read back, so the ids returned are what the page now holds.
  const after = readChecklist(fragment);
  if (filledEmptyPage) return after.filter((item) => !before.has(item.id));
  const current = new Map(after.map((item) => [item.id, item]));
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
  const parent = container.parent as Y.XmlElement;
  fragment.doc!.transact(() => parent.delete(parent.toArray().indexOf(container), 1), origin);
  return item;
}
