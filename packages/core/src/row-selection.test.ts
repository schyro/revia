import { describe, expect, it } from "vitest";
import { emptySelection, pruneSelection, selectAllRows, toggleRowSelection } from "./row-selection";

const order = ["a", "b", "c", "d", "e"];
const picked = (ids: ReadonlySet<string>) => order.filter((id) => ids.has(id));

describe("toggleRowSelection", () => {
  it("selects and deselects one row", () => {
    const on = toggleRowSelection(emptySelection, order, "b");
    expect(picked(on.ids)).toEqual(["b"]);
    expect(picked(toggleRowSelection(on, order, "b").ids)).toEqual([]);
  });

  it("selects the range from the anchor in either direction", () => {
    const start = toggleRowSelection(emptySelection, order, "d");
    expect(picked(toggleRowSelection(start, order, "b", true).ids)).toEqual(["b", "c", "d"]);
    expect(picked(toggleRowSelection(start, order, "e", true).ids)).toEqual(["d", "e"]);
  });

  it("keeps rows selected outside the range", () => {
    let selection = toggleRowSelection(emptySelection, order, "a");
    selection = toggleRowSelection(selection, order, "c");
    selection = toggleRowSelection(selection, order, "e", true);
    expect(picked(selection.ids)).toEqual(["a", "c", "d", "e"]);
  });

  it("deselects a range when the clicked row was selected", () => {
    const all = toggleRowSelection(selectAllRows(order), order, "b");
    expect(picked(toggleRowSelection(all, order, "d", true).ids)).toEqual(["a", "e"]);
  });

  it("follows the order on screen, such as after sorting", () => {
    const start = toggleRowSelection(emptySelection, order, "a");
    const sorted = ["c", "a", "e", "b", "d"];
    expect(picked(toggleRowSelection(start, sorted, "b", true).ids)).toEqual(["a", "b", "e"]);
  });

  it("is a plain click without a visible anchor", () => {
    expect(picked(toggleRowSelection(emptySelection, order, "c", true).ids)).toEqual(["c"]);
    const gone = { ids: new Set<string>(), anchor: "x" };
    expect(picked(toggleRowSelection(gone, order, "c", true).ids)).toEqual(["c"]);
  });
});

describe("pruneSelection", () => {
  it("drops hidden rows and a hidden anchor", () => {
    const selection = { ids: new Set(["a", "c"]), anchor: "c" };
    const pruned = pruneSelection(selection, ["a", "b"]);
    expect([...pruned.ids]).toEqual(["a"]);
    expect(pruned.anchor).toBeNull();
  });

  it("returns the same object when every selected row is still visible", () => {
    const selection = { ids: new Set(["a"]), anchor: "a" };
    expect(pruneSelection(selection, ["b", "a"])).toBe(selection);
  });
});
