// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import * as Y from "yjs";
import { blocksToYXmlFragment, yXmlFragmentToBlocks } from "@blocknote/core/yjs";
import { headlessEditor, type HeadlessBlock } from "../transfer/headless";
import {
  agentContext,
  contentVersion,
  deleteBlocks,
  insertBlocks,
  markdownBlocks,
  moveBlocks,
  readBlocks,
  readMarkdown,
  replaceBlocks,
  replaceText,
  requireVersion,
  storedImages,
} from "./content";

const PAGE = "https://example.com/page-1";
const ctx = agentContext({ pageHref: () => PAGE, pageTitle: () => "Plan", personName: () => "ada" });
const links = {
  pageOf: (href: string) => (href === PAGE ? "page-1" : null),
  personOf: (login: string) => (login === "ada" ? "1" : null),
};
const blocks = (markdown: string, images?: Set<string>) => markdownBlocks(markdown, links, images);

function page(markdown: string) {
  const fragment = new Y.Doc().getXmlFragment("content");
  blocksToYXmlFragment(headlessEditor(), blocks(markdown), fragment);
  return fragment;
}
const markdownOf = (fragment: Y.XmlFragment) => readMarkdown(fragment, ctx);
const idOf = (fragment: Y.XmlFragment, text: string) => readBlocks(fragment, ctx).find((b) => b.markdown.includes(text))!.id;

describe("MCP content", () => {
  test("lists blocks with nested ones separately", () => {
    const list = readBlocks(page("# Title\n\n- one\n  - two\n"), ctx);
    expect(list.map(({ type, depth, markdown }) => [type, depth, markdown])).toEqual([
      ["heading", 0, "# Title"],
      ["bulletListItem", 0, "- one"],
      ["bulletListItem", 1, "- two"],
    ]);
  });

  test("inserts at the end, the start and next to a block, and fills an empty page", () => {
    const fragment = page("one\n\ntwo\n");
    insertBlocks(fragment, blocks("end"), {});
    insertBlocks(fragment, blocks("start"), { atStart: true });
    insertBlocks(fragment, blocks("after one"), { afterId: idOf(fragment, "one") });
    insertBlocks(fragment, blocks("before two"), { beforeId: idOf(fragment, "two") });
    expect(markdownOf(fragment)).toBe("start\n\none\n\nafter one\n\nbefore two\n\ntwo\n\nend\n");
    expect(() => insertBlocks(fragment, blocks("x"), { afterId: "missing" })).toThrow(/No block with id "missing"/);

    const empty = new Y.Doc().getXmlFragment("content");
    const [id] = insertBlocks(empty, blocks("first"), {});
    expect(readBlocks(empty, ctx)).toMatchObject([{ id, markdown: "first" }]);
  });

  test("replaces text inside a block and keeps its formatting", () => {
    const fragment = page("Ship **version one** today. See create_row.\n\nother\n");
    expect(replaceText(fragment, "version one", "version two", false)).toBe(1);
    expect(replaceText(fragment, "today", "", false)).toBe(1);
    // Escaped the way get_page writes it.
    expect(replaceText(fragment, "create\\_row", "update\\_row", false)).toBe(1);
    expect(markdownOf(fragment)).toBe("Ship **version two** . See update\\_row.\n\nother\n");
  });

  test("wants a unique passage unless all are meant", () => {
    const fragment = page("a cat and a cat\n\ncat\n");
    expect(() => replaceText(fragment, "cat", "dog", false)).toThrow(/appears 3 times/);
    expect(() => replaceText(fragment, "bird", "dog", false)).toThrow(/not on the page/);
    expect(() => replaceText(fragment, "", "dog", true)).toThrow(/must not be empty/);
    expect(replaceText(fragment, "cat", "concatenate", true)).toBe(3);
    expect(markdownOf(fragment)).toBe("a concatenate and a concatenate\n\nconcatenate\n");
  });

  test("replaces blocks, keeping the first id, the rest of the page and nested blocks", () => {
    const fragment = page("intro\n\n- one\n  - nested\n- two\n");
    const one = idOf(fragment, "one");
    const intro = idOf(fragment, "intro");
    expect(replaceBlocks(fragment, [one], blocks("- uno"))[0]).toBe(one);
    expect(markdownOf(fragment)).toBe("intro\n\n- uno\n  - nested\n- two\n");
    // Several blocks: a nested one must be named, so it cannot vanish unnoticed.
    expect(() => replaceBlocks(fragment, [one, intro], blocks("all"))).toThrow(/nested/);
    // The order of the ids does not matter, nor that one is inside another.
    replaceBlocks(fragment, [idOf(fragment, "nested"), one], blocks("## New\n\ntext"));
    expect(markdownOf(fragment)).toBe("intro\n\n## New\n\ntext\n\n- two\n");
    expect(idOf(fragment, "New")).toBe(one);
  });

  test("deleting never leaves an empty group", () => {
    const fragment = page("- one\n  - nested\n");
    deleteBlocks(fragment, [idOf(fragment, "nested")]);
    expect(fragment.toString().match(/<blockgroup/gi)).toHaveLength(1);
    deleteBlocks(fragment, [idOf(fragment, "one")]);
    expect(yXmlFragmentToBlocks(headlessEditor(), fragment)).toMatchObject([{ type: "paragraph" }]);
  });

  test("moves blocks with what is nested in them, their ids and their settings", () => {
    const url = `revia-asset:${"b".repeat(64)}`;
    const fragment = page("intro\n\n- one\n  - nested\n- two\n");
    insertBlocks(fragment, [{ type: "image", props: { url, name: "shot.png", previewWidth: 321 } } as unknown as HeadlessBlock], {});
    const image = idOf(fragment, "shot.png");
    const [one, nested, two, intro] = ["one", "nested", "two", "intro"].map((text) => idOf(fragment, text));
    expect(moveBlocks(fragment, [image], { beforeId: intro })).toEqual([image]);
    expect(yXmlFragmentToBlocks(headlessEditor(), fragment)[0]).toMatchObject({ id: image, props: { url, previewWidth: 321 } });
    // The nested one goes along, also when it is listed.
    expect(moveBlocks(fragment, [nested!, one!], { afterId: two })).toEqual([one]);
    expect(readBlocks(fragment, ctx).map((b) => [b.id, b.depth])).toEqual([[image, 0], [intro, 0], [two, 0], [one, 0], [nested, 1]]);
    expect(() => moveBlocks(fragment, [one!], { afterId: nested })).toThrow(/into themselves/);
    expect(() => moveBlocks(fragment, [one!], { afterId: one })).toThrow(/into themselves/);
    moveBlocks(fragment, [nested!], { atStart: true });
    expect(readBlocks(fragment, ctx).map((b) => [b.id, b.depth])).toEqual([[nested, 0], [image, 0], [intro, 0], [two, 0], [one, 0]]);
    expect(fragment.toString().match(/<blockgroup/gi)).toHaveLength(1);
  });

  test("page links and logins survive reading and writing as mentions", () => {
    const source = `See [Plan](${PAGE}) with @ada, not @bob or mail@ada.\n`;
    const fragment = page(source);
    expect(fragment.toString().match(/<mention/g)).toHaveLength(2);
    expect(markdownOf(fragment)).toBe(source);
    expect(page("`@ada`\n").toString()).not.toContain("<mention");
  });

  test("keeps images that are on the page and drops references to others", () => {
    const url = `revia-asset:${"a".repeat(64)}`;
    const fragment = page("text\n");
    insertBlocks(fragment, [{ type: "image", props: { url, name: "shot.png" } } as unknown as HeadlessBlock], {});
    expect(storedImages(fragment)).toEqual(new Set([url]));
    expect(markdownOf(fragment)).toContain(`![shot.png](${url})`);
    replaceBlocks(fragment, [idOf(fragment, "shot.png")], blocks(`![new](${url})`, storedImages(fragment)));
    expect(storedImages(fragment)).toEqual(new Set([url]));
    expect(JSON.stringify(blocks(`![x](${url})`))).not.toContain(url);
  });

  test("notices that a page changed since it was read", () => {
    const fragment = page("one\n");
    const version = contentVersion(fragment);
    expect(() => requireVersion(fragment, version)).not.toThrow();
    replaceText(fragment, "one", "two", false);
    expect(() => requireVersion(fragment, version)).toThrow(/changed since you read it/);
    expect(() => requireVersion(fragment, null)).not.toThrow();
  });
});
