import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  childrenOf,
  createPage,
  descendantIds,
  hasContent,
  movePage,
  observePages,
  readPages,
  touchPage,
  updatePage,
} from "./workspace";

const make = (doc: Y.Doc, title: string, parentId: string | null = null, afterId?: string | null) =>
  createPage(doc, { title, parentId, kind: "page", createdBy: "u1", afterId });

const titles = (doc: Y.Doc, parentId: string | null) =>
  childrenOf(readPages(doc), parentId).map((p) => p.title);

describe("createPage", () => {
  it("appends at the end and can insert after a sibling", () => {
    const doc = new Y.Doc();
    const a = make(doc, "a");
    make(doc, "b");
    make(doc, "c", null, a);
    expect(titles(doc, null)).toEqual(["a", "c", "b"]);
  });

  it("stores the page metadata", () => {
    const doc = new Y.Doc();
    const id = createPage(doc, { parentId: null, kind: "database", createdBy: "u1", icon: "x" });
    expect(readPages(doc)[0]).toMatchObject({
      id,
      title: "",
      icon: "x",
      parentId: null,
      kind: "database",
      createdBy: "u1",
      archived: false,
    });
  });
});

describe("movePage", () => {
  it("moves between siblings", () => {
    const doc = new Y.Doc();
    const a = make(doc, "a");
    const b = make(doc, "b");
    const c = make(doc, "c");
    movePage(doc, c, { parentId: null, afterId: a });
    expect(titles(doc, null)).toEqual(["a", "c", "b"]);
    movePage(doc, a, { parentId: null, beforeId: c });
    expect(titles(doc, null)).toEqual(["a", "c", "b"]);
    movePage(doc, b, { parentId: null, beforeId: a });
    expect(titles(doc, null)).toEqual(["b", "a", "c"]);
  });

  it("moves to another parent", () => {
    const doc = new Y.Doc();
    const a = make(doc, "a");
    const b = make(doc, "b");
    movePage(doc, b, { parentId: a });
    expect(titles(doc, null)).toEqual(["a"]);
    expect(titles(doc, a)).toEqual(["b"]);
  });

  it("throws when moving into itself or a descendant", () => {
    const doc = new Y.Doc();
    const a = make(doc, "a");
    const b = make(doc, "b", a);
    const c = make(doc, "c", b);
    expect(() => movePage(doc, a, { parentId: a })).toThrow();
    expect(() => movePage(doc, a, { parentId: c })).toThrow();
    expect(descendantIds(readPages(doc), a)).toEqual(new Set([b, c]));
    expect(titles(doc, null)).toEqual(["a"]);
  });
});

describe("concurrent edits", () => {
  it("merges edits to different fields of the same page", () => {
    const docA = new Y.Doc();
    const id = make(docA, "old");
    const docB = new Y.Doc();
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));

    updatePage(docA, id, { title: "new title" });
    updatePage(docB, id, { icon: "star" });

    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB));
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));

    for (const doc of [docA, docB]) {
      expect(readPages(doc)[0]).toMatchObject({ title: "new title", icon: "star" });
    }
  });
});

describe("readPages", () => {
  it("skips invalid entries", () => {
    const doc = new Y.Doc();
    make(doc, "ok");
    const bad = new Y.Map<unknown>();
    doc.getMap<Y.Map<unknown>>("pages").set("bad", bad);
    bad.set("id", "bad");
    expect(readPages(doc).map((p) => p.title)).toEqual(["ok"]);
  });
});

describe("childrenOf", () => {
  it("hides archived pages unless asked", () => {
    const doc = new Y.Doc();
    make(doc, "a");
    const b = make(doc, "b");
    updatePage(doc, b, { archived: true });
    expect(titles(doc, null)).toEqual(["a"]);
    const all = childrenOf(readPages(doc), null, { includeArchived: true });
    expect(all.map((p) => p.title)).toEqual(["a", "b"]);
  });
});

describe("observePages", () => {
  it("fires on nested changes until unsubscribed", () => {
    const doc = new Y.Doc();
    const id = make(doc, "a");
    let calls = 0;
    const stop = observePages(doc, () => calls++);
    updatePage(doc, id, { title: "b" });
    expect(calls).toBe(1);
    stop();
    updatePage(doc, id, { title: "c" });
    expect(calls).toBe(1);
  });
});

describe("touchPage", () => {
  it("sets updatedAt and never moves it backwards", () => {
    const doc = new Y.Doc();
    const id = createPage(doc, { parentId: null, kind: "page", createdBy: "u" });
    expect(touchPage(doc, id, 100)).toBe(true);
    expect(readPages(doc)[0]?.updatedAt).toBe(100);
    expect(touchPage(doc, id, 50)).toBe(false);
    expect(touchPage(doc, id, 100)).toBe(false);
    expect(readPages(doc)[0]?.updatedAt).toBe(100);
    expect(touchPage(doc, "missing", 200)).toBe(false);
  });

  it("records who made the change and clears it when unknown", () => {
    const doc = new Y.Doc();
    const id = createPage(doc, { parentId: null, kind: "page", createdBy: "u" });
    touchPage(doc, id, 100, "42");
    expect(readPages(doc)[0]).toMatchObject({ updatedAt: 100, updatedBy: "42" });
    expect(touchPage(doc, id, 90, "7")).toBe(false);
    expect(readPages(doc)[0]?.updatedBy).toBe("42");
    touchPage(doc, id, 200);
    expect(readPages(doc)[0]?.updatedBy).toBeUndefined();
  });
});

describe("folders", () => {
  it("creates a folder that holds pages and has no content", () => {
    const doc = new Y.Doc();
    const folder = createPage(doc, { title: "Projects", parentId: null, kind: "page", createdBy: "u1", folder: true });
    const page = make(doc, "a");
    movePage(doc, page, { parentId: folder });
    const meta = readPages(doc).find((p) => p.id === folder);
    expect(meta).toMatchObject({ kind: "page", folder: true });
    expect(meta && hasContent(meta)).toBe(false);
    expect(titles(doc, folder)).toEqual(["a"]);
    const child = readPages(doc).find((p) => p.id === page);
    expect(child && hasContent(child)).toBe(true);
  });

  it("sets and clears the icon name and color", () => {
    const doc = new Y.Doc();
    const id = make(doc, "a");
    updatePage(doc, id, { iconName: "star", color: "blue", icon: undefined });
    expect(readPages(doc)[0]).toMatchObject({ iconName: "star", color: "blue" });
    updatePage(doc, id, { iconName: undefined, color: undefined, icon: "x" });
    const page = readPages(doc)[0];
    expect(page?.iconName).toBeUndefined();
    expect(page?.color).toBeUndefined();
    expect(page?.icon).toBe("x");
  });
});

describe("concurrent moves that form a parent cycle", () => {
  const sync = (a: Y.Doc, b: Y.Doc) => {
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  };
  const fork = (a: Y.Doc) => {
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    return b;
  };
  const folder = (doc: Y.Doc, title: string) =>
    createPage(doc, { title, parentId: null, kind: "page", createdBy: "u1", folder: true });
  const reachable = (doc: Y.Doc) => {
    const pages = readPages(doc);
    const result = new Set<string>();
    for (const root of childrenOf(pages, null)) {
      result.add(root.id);
      for (const id of descendantIds(pages, root.id)) result.add(id);
    }
    return result;
  };

  it("keeps both folders reachable after a 2-cycle merge, identically on both replicas", () => {
    const d1 = new Y.Doc();
    const a = folder(d1, "A");
    const b = folder(d1, "B");
    const leaf = make(d1, "leaf", a);
    const d2 = fork(d1);
    movePage(d1, a, { parentId: b });
    movePage(d2, b, { parentId: a });
    sync(d1, d2);
    for (const doc of [d1, d2]) {
      expect(reachable(doc)).toEqual(new Set([a, b, leaf]));
    }
    expect(readPages(d1)).toEqual(readPages(d2));
    // The smallest id in the cycle becomes the root.
    const root = [a, b].sort()[0]!;
    expect(childrenOf(readPages(d1), null).map((p) => p.id)).toEqual([root]);
  });

  it("breaks a 3-cycle", () => {
    const d1 = new Y.Doc();
    const a = folder(d1, "A");
    const b = folder(d1, "B");
    const c = folder(d1, "C");
    const d2 = fork(d1);
    const d3 = fork(d1);
    movePage(d1, a, { parentId: b });
    movePage(d2, b, { parentId: c });
    movePage(d3, c, { parentId: a });
    sync(d1, d2);
    sync(d1, d3);
    sync(d2, d3);
    sync(d1, d2);
    for (const doc of [d1, d2, d3]) {
      expect(reachable(doc)).toEqual(new Set([a, b, c]));
      expect(childrenOf(readPages(doc), null).map((p) => p.id)).toEqual([[a, b, c].sort()[0]]);
    }
    expect(readPages(d1)).toEqual(readPages(d3));
  });

  it("does not write to the doc while reading and keeps stored parentIds", () => {
    const d1 = new Y.Doc();
    const a = folder(d1, "A");
    const b = folder(d1, "B");
    const d2 = fork(d1);
    movePage(d1, a, { parentId: b });
    movePage(d2, b, { parentId: a });
    sync(d1, d2);
    const before = Y.encodeStateAsUpdate(d1);
    readPages(d1);
    expect(Y.encodeStateAsUpdate(d1)).toEqual(before);
    expect(d1.getMap<Y.Map<unknown>>("pages").get(a)!.get("parentId")).toBe(b);
  });

  it("still rejects moving into a descendant and keeps orphans as before", () => {
    const doc = new Y.Doc();
    const a = folder(doc, "A");
    const b = make(doc, "B", a);
    expect(() => movePage(doc, a, { parentId: b })).toThrow();
    const orphan = make(doc, "O", "missing-parent");
    expect(readPages(doc).find((p) => p.id === orphan)!.parentId).toBe("missing-parent");
  });
});
