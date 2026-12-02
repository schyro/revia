import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  childrenOf,
  createPage,
  descendantIds,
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
});
