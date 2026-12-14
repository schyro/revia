// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import * as Y from "yjs";
import { blocksToYXmlFragment, yXmlFragmentToBlocks } from "@blocknote/core/yjs";
import { headlessEditor, type HeadlessBlock } from "../transfer/headless";
import { addChecklistItems, deleteChecklistItem, readChecklist, setChecklistItem } from "./checklist";

function page(markdown: string) {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment("content");
  blocksToYXmlFragment(headlessEditor(), headlessEditor().tryParseMarkdownToBlocks(markdown) as HeadlessBlock[], fragment);
  return fragment;
}

describe("MCP checklist", () => {
  test("reads items with ids, nested ones included", () => {
    const fragment = page("Intro\n\n- [ ] one\n- [x] two\n  - [ ] nested\n");
    const items = readChecklist(fragment);
    expect(items.map(({ text, checked, depth }) => ({ text, checked, depth }))).toEqual([
      { text: "one", checked: false, depth: 0 },
      { text: "two", checked: true, depth: 0 },
      { text: "nested", checked: false, depth: 1 },
    ]);
    expect(new Set(items.map((i) => i.id)).size).toBe(3);
  });

  test("checks an item in place, keeping block ids and other content", () => {
    const fragment = page("Intro\n\n- [ ] one\n- [ ] two\n");
    const before = yXmlFragmentToBlocks(headlessEditor(), fragment);
    const [one] = readChecklist(fragment);
    expect(setChecklistItem(fragment, one.id, true, "mcp").checked).toBe(true);
    const after = yXmlFragmentToBlocks(headlessEditor(), fragment);
    expect(after.map((b) => b.id)).toEqual(before.map((b) => b.id));
    expect(after[1].props).toMatchObject({ checked: true });
    expect(after[2].props).toMatchObject({ checked: false });
    expect(() => setChecklistItem(fragment, "missing", true, "mcp")).toThrow(/No checklist item/);
  });

  test("adds items at the end, before a trailing empty paragraph, or after a block", () => {
    const fragment = page("- [ ] one\n");
    // BlockNote keeps an empty paragraph at the end of a page.
    const root = fragment.get(0) as Y.XmlElement;
    const trailing = new Y.XmlElement("blockContainer");
    trailing.setAttribute("id", "trailing");
    trailing.insert(0, [new Y.XmlElement("paragraph")]);
    root.insert(root.length, [trailing]);

    const added = addChecklistItems(fragment, ["two", "three"], null, "mcp");
    expect(added.map((i) => i.text)).toEqual(["two", "three"]);
    const [first] = readChecklist(fragment);
    addChecklistItems(fragment, ["between"], first.id, "mcp");
    expect(readChecklist(fragment).map((i) => i.text)).toEqual(["one", "between", "two", "three"]);
    const blocks = yXmlFragmentToBlocks(headlessEditor(), fragment);
    expect(blocks[blocks.length - 1].id).toBe("trailing");
  });

  test("fills an empty page", () => {
    const fragment = new Y.Doc().getXmlFragment("content");
    const added = addChecklistItems(fragment, ["first"], null, "mcp");
    expect(added).toHaveLength(1);
    expect(readChecklist(fragment)[0]).toMatchObject({ text: "first", checked: false });
  });

  test("deletes an item with its nested items", () => {
    const fragment = page("- [ ] one\n- [ ] two\n  - [ ] nested\n- [ ] three\n");
    const two = readChecklist(fragment)[1];
    expect(deleteChecklistItem(fragment, two.id, "mcp").text).toBe("two");
    expect(readChecklist(fragment).map((i) => i.text)).toEqual(["one", "three"]);
    expect(() => deleteChecklistItem(fragment, two.id, "mcp")).toThrow(/No checklist item/);
  });
});
