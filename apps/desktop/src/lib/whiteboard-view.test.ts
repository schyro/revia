import { describe, expect, it } from "vitest";
import { UNKNOWN_VIEW_MAX_AGE_MS, loadView, pruneViews, removeViews, saveView, viewScope } from "./whiteboard-view";

const view = { x: 10, y: -5, zoom: 2 };
const key = (id: string) => `revia-whiteboard-view:${id}`;

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

describe("saved whiteboard viewports", () => {
  it("loads what it saved, and the format without a workspace", () => {
    const storage = fakeStorage();
    saveView(storage, "a", view, viewScope(7), 1);
    storage.setItem(key("old"), JSON.stringify(view));
    storage.setItem(key("bad"), "{");
    expect(loadView(storage, "a")).toEqual(view);
    expect(loadView(storage, "old")).toEqual(view);
    expect(loadView(storage, "bad")).toBeNull();
    removeViews(storage, ["a", "old"]);
    expect(loadView(storage, "a")).toBeNull();
  });

  it("removes only this workspace's entries of missing pages", () => {
    const storage = fakeStorage();
    saveView(storage, "gone", view, "7", 1);
    saveView(storage, "kept", view, "7", 1);
    saveView(storage, "gone2", view, "7", 1);
    saveView(storage, "elsewhere", view, "8", 1);
    saveView(storage, "mine", view, viewScope(null), 1);
    storage.setItem("other", "x");
    pruneViews(storage, "7", new Set(["kept"]), 2);
    expect(loadView(storage, "gone")).toBeNull();
    expect(loadView(storage, "gone2")).toBeNull();
    for (const id of ["kept", "elsewhere", "mine"]) expect(loadView(storage, id)).toEqual(view);
    expect(storage.getItem("other")).toBe("x");
  });

  it("keeps entries without a workspace until they are old, counted from when first seen", () => {
    const storage = fakeStorage();
    storage.setItem(key("unknown"), JSON.stringify(view));
    storage.setItem(key("here"), JSON.stringify(view));
    const start = 1000;
    pruneViews(storage, "7", new Set(["here"]), start);
    pruneViews(storage, "7", new Set(["here"]), start + UNKNOWN_VIEW_MAX_AGE_MS);
    expect(loadView(storage, "unknown")).toEqual(view);
    pruneViews(storage, "7", new Set(["here"]), start + UNKNOWN_VIEW_MAX_AGE_MS + 1);
    expect(loadView(storage, "unknown")).toBeNull();
    // Claimed by this workspace on the first run, so it goes when its page does.
    pruneViews(storage, "7", new Set(), start);
    expect(loadView(storage, "here")).toBeNull();
  });
});
