import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { createPage, readPages, updatePage } from "./workspace";
import { trashPage } from "./trash";
import { pruneFavorites, visibleFavorites } from "./favorites";

function setup() {
  const doc = new Y.Doc();
  const a = createPage(doc, { title: "A", parentId: null, kind: "page", createdBy: "u1" });
  const b = createPage(doc, { title: "B", parentId: null, kind: "page", createdBy: "u1" });
  const child = createPage(doc, { title: "C", parentId: b, kind: "page", createdBy: "u1" });
  return { doc, a, b, child };
}

describe("visibleFavorites", () => {
  it("keeps the order of the ids and skips unknown ones", () => {
    const { doc, a, b } = setup();
    expect(visibleFavorites(readPages(doc), [b, "missing", a]).map((p) => p.id)).toEqual([b, a]);
  });

  it("hides archived pages and pages under a trashed parent", () => {
    const { doc, a, b, child } = setup();
    updatePage(doc, a, { archived: true });
    expect(visibleFavorites(readPages(doc), [a, b, child]).map((p) => p.id)).toEqual([b, child]);
    trashPage(doc, b, { by: "u1", at: 1 });
    expect(visibleFavorites(readPages(doc), [a, b, child])).toEqual([]);
  });

  it("skips folders", () => {
    const { doc } = setup();
    const folder = createPage(doc, { title: "F", parentId: null, kind: "page", folder: true, createdBy: "u1" });
    expect(visibleFavorites(readPages(doc), [folder])).toEqual([]);
  });
});

describe("pruneFavorites", () => {
  it("drops ids without a page but keeps trashed ones, which can be restored", () => {
    const { doc, a, b } = setup();
    trashPage(doc, b, { by: "u1", at: 1 });
    expect(pruneFavorites(readPages(doc), [a, "gone", b])).toEqual([a, b]);
  });

  it("returns the same array when nothing changes", () => {
    const { doc, a } = setup();
    const ids = [a];
    expect(pruneFavorites(readPages(doc), ids)).toBe(ids);
  });
});
