import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  addOption,
  addProperty,
  countOptionUses,
  addView,
  duplicateView,
  ensureRow,
  initDatabase,
  moveOption,
  moveProperty,
  moveRow,
  observeDatabase,
  readDatabaseSettings,
  readProperties,
  readRows,
  readValue,
  readViews,
  removeOption,
  removeProperty,
  removeRow,
  removeView,
  restoreOption,
  restoreProperty,
  restoreView,
  setDueProperty,
  setValue,
  updateOption,
  updateProperty,
  updateView,
} from "./database";
import { optionColors, type PropertyDefinition } from "./schema";
import { resolveDueProperty } from "./reminders";

const names = (doc: Y.Doc) => readProperties(doc).map((p) => p.name);

const rowOrder = (doc: Y.Doc) =>
  [...readRows(doc)]
    .sort(([, a], [, b]) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0))
    .map(([id]) => id);

const sync = (a: Y.Doc, b: Y.Doc) => {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
};

describe("initDatabase", () => {
  it("seeds the kanban template", () => {
    const doc = new Y.Doc();
    initDatabase(doc, { template: "kanban" });
    const props = readProperties(doc);
    expect(props.map((p) => [p.name, p.type])).toEqual([
      ["Status", "status"],
      ["Priority", "select"],
      ["Tags", "multiSelect"],
      ["Due", "date"],
    ]);
    expect(props[0]?.options?.map((o) => [o.name, o.color])).toEqual([
      ["To do", "gray"],
      ["In progress", "blue"],
      ["Done", "green"],
    ]);
    expect(props[1]?.options?.map((o) => [o.name, o.color])).toEqual([
      ["High", "red"],
      ["Medium", "yellow"],
      ["Low", "green"],
    ]);
    expect(props[2]?.options).toEqual([]);
    expect(props[3]?.options).toBeUndefined();
    const views = readViews(doc);
    expect(views.map((v) => [v.name, v.type])).toEqual([
      ["Board", "board"],
      ["Table", "table"],
    ]);
    expect(views[0]?.groupBy).toBe(props[0]?.id);
    expect(views[0]?.hiddenProperties).toEqual([]);
    expect(readDatabaseSettings(doc).dueProperty).toBe(props[3]?.id);
  });

  it("keeps the localized due date when a date named Due is added", () => {
    const doc = new Y.Doc();
    initDatabase(doc, { template: "kanban", labels: { due: "Son tarih" } });
    const seeded = readProperties(doc).find((property) => property.type === "date")!;
    addProperty(doc, { name: "Due", type: "date", afterId: null });
    expect(resolveDueProperty(readProperties(doc), readDatabaseSettings(doc))?.id).toBe(seeded.id);
  });

  it("seeds only a table view for the empty template", () => {
    const doc = new Y.Doc();
    initDatabase(doc, { template: "empty" });
    expect(readProperties(doc)).toEqual([]);
    expect(readViews(doc).map((v) => v.name)).toEqual(["Table"]);
  });

  it("is a no-op when the doc already has content", () => {
    const doc = new Y.Doc();
    initDatabase(doc, { template: "kanban" });
    initDatabase(doc, { template: "kanban" });
    expect(readProperties(doc)).toHaveLength(4);
    expect(readViews(doc)).toHaveLength(2);

    const withProperty = new Y.Doc();
    addProperty(withProperty, { name: "x", type: "text" });
    initDatabase(withProperty, { template: "empty" });
    expect(readViews(withProperty)).toEqual([]);
  });
});

describe("properties", () => {
  it("adds at the end, after a given property, and with empty options for select types", () => {
    const doc = new Y.Doc();
    const a = addProperty(doc, { name: "a", type: "text" });
    addProperty(doc, { name: "b", type: "select" });
    addProperty(doc, { name: "c", type: "number", afterId: a });
    expect(names(doc)).toEqual(["a", "c", "b"]);
    expect(readProperties(doc).find((p) => p.name === "b")?.options).toEqual([]);
    expect(readProperties(doc).find((p) => p.name === "a")?.options).toBeUndefined();
  });

  it("updates name and type, adding options only when switching to a select type", () => {
    const doc = new Y.Doc();
    const id = addProperty(doc, { name: "a", type: "text" });
    updateProperty(doc, id, { name: "renamed", type: "status" });
    expect(readProperties(doc)[0]).toMatchObject({ name: "renamed", type: "status", options: [] });
    const option = addOption(doc, id, { name: "x" });
    updateProperty(doc, id, { type: "select" });
    expect(readProperties(doc)[0]?.options?.map((o) => o.id)).toEqual([option]);
    updateProperty(doc, id, { type: "text" });
    expect(readProperties(doc)[0]?.options?.map((o) => o.id)).toEqual([option]);
  });

  it("moves before and after another property", () => {
    const doc = new Y.Doc();
    const a = addProperty(doc, { name: "a", type: "text" });
    const b = addProperty(doc, { name: "b", type: "text" });
    const c = addProperty(doc, { name: "c", type: "text" });
    moveProperty(doc, c, { beforeId: a });
    expect(names(doc)).toEqual(["c", "a", "b"]);
    moveProperty(doc, c, { afterId: a });
    expect(names(doc)).toEqual(["a", "c", "b"]);
    moveProperty(doc, a, { afterId: b });
    expect(names(doc)).toEqual(["c", "b", "a"]);
  });

  it("removes a property, clears view references and keeps row values", () => {
    const doc = new Y.Doc();
    const a = addProperty(doc, { name: "a", type: "text" });
    const b = addProperty(doc, { name: "b", type: "text" });
    const grouped = addView(doc, { name: "g", type: "board", groupBy: a });
    const other = addView(doc, { name: "o", type: "board", groupBy: b });
    updateView(doc, grouped, { hiddenProperties: [a, b] });
    setValue(doc, "r1", a, "kept");
    removeProperty(doc, a);
    expect(names(doc)).toEqual(["b"]);
    const views = readViews(doc);
    expect(views.find((v) => v.id === grouped)).toMatchObject({
      groupBy: null,
      hiddenProperties: [b],
    });
    expect(views.find((v) => v.id === other)?.groupBy).toBe(b);
    expect(readRows(doc).get("r1")?.values).toEqual({ [a]: "kept" });
  });
});

describe("options", () => {
  it("cycles default colors by option count and accepts an explicit color", () => {
    const doc = new Y.Doc();
    const id = addProperty(doc, { name: "s", type: "select" });
    for (let i = 0; i < optionColors.length + 1; i++) addOption(doc, id, { name: `o${i}` });
    addOption(doc, id, { name: "custom", color: "pink" });
    const options = readProperties(doc)[0]?.options ?? [];
    expect(options.slice(0, optionColors.length + 1).map((o) => o.color)).toEqual([
      ...optionColors,
      optionColors[0],
    ]);
    expect(options[options.length - 1]?.color).toBe("pink");
  });

  it("updates an option", () => {
    const doc = new Y.Doc();
    const id = addProperty(doc, { name: "s", type: "select" });
    const o = addOption(doc, id, { name: "a", color: "red" });
    updateOption(doc, id, o, { name: "b" });
    expect(readProperties(doc)[0]?.options).toEqual([{ id: o, name: "b", color: "red", rank: expect.any(String) }]);
    updateOption(doc, id, o, { color: "blue" });
    expect(readProperties(doc)[0]?.options).toEqual([{ id: o, name: "b", color: "blue", rank: expect.any(String) }]);
  });

  it("removing an option clears it from select and multiSelect row values", () => {
    const doc = new Y.Doc();
    const sel = addProperty(doc, { name: "s", type: "select" });
    const multi = addProperty(doc, { name: "m", type: "multiSelect" });
    const s1 = addOption(doc, sel, { name: "s1" });
    const s2 = addOption(doc, sel, { name: "s2" });
    const m1 = addOption(doc, multi, { name: "m1" });
    const m2 = addOption(doc, multi, { name: "m2" });
    setValue(doc, "r1", sel, s1);
    setValue(doc, "r1", multi, [m1, m2]);
    setValue(doc, "r2", sel, s2);
    removeOption(doc, sel, s1);
    removeOption(doc, multi, m1);
    const rows = readRows(doc);
    expect(rows.get("r1")?.values).toEqual({ [multi]: [m2] });
    expect(rows.get("r2")?.values).toEqual({ [sel]: s2 });
    expect(readProperties(doc).find((p) => p.id === sel)?.options?.map((o) => o.id)).toEqual([s2]);
  });

  it("gives new options ascending ranks", () => {
    const doc = new Y.Doc();
    const id = addProperty(doc, { name: "s", type: "status" });
    addOption(doc, id, { name: "a" });
    addOption(doc, id, { name: "b" });
    const ranks = (readProperties(doc)[0]?.options ?? []).map((o) => o.rank ?? "");
    expect(ranks.every((r) => r !== "")).toBe(true);
    expect([...ranks].sort()).toEqual(ranks);
  });

  it("moves an option before or after another, rewriting the array in display order", () => {
    const doc = new Y.Doc();
    const id = addProperty(doc, { name: "s", type: "status" });
    const [a, b, c] = ["a", "b", "c"].map((name) => addOption(doc, id, { name }));
    const names = () => readProperties(doc)[0]?.options?.map((o) => o.name);
    moveOption(doc, id, c!, { beforeId: a });
    expect(names()).toEqual(["c", "a", "b"]);
    moveOption(doc, id, c!, { afterId: b });
    expect(names()).toEqual(["a", "b", "c"]);
    moveOption(doc, id, a!, { afterId: b });
    expect(names()).toEqual(["b", "a", "c"]);
    const stored = (doc.getMap<Y.Map<unknown>>("properties").get(id)?.get("options") as { name: string }[]).map((o) => o.name);
    expect(stored).toEqual(["b", "a", "c"]);
  });

  it("ranks legacy options in array order before moving, and lists unranked ones last", () => {
    const doc = new Y.Doc();
    const id = addProperty(doc, { name: "s", type: "status" });
    const property = doc.getMap<Y.Map<unknown>>("properties").get(id)!;
    property.set("options", [
      { id: "x", name: "x", color: "gray", extra: 1 },
      { id: "y", name: "y", color: "gray" },
      { id: "z", name: "z", color: "gray" },
    ]);
    const names = () => readProperties(doc)[0]?.options?.map((o) => o.name);
    expect(names()).toEqual(["x", "y", "z"]);
    moveOption(doc, id, "z", { beforeId: "x" });
    expect(names()).toEqual(["z", "x", "y"]);
    expect(readProperties(doc)[0]?.options?.find((o) => o.id === "x")).toMatchObject({ extra: 1 });

    // An older client appends an option without a rank: it shows last.
    const stored = property.get("options") as unknown[];
    property.set("options", [{ id: "w", name: "w", color: "gray" }, ...stored]);
    expect(names()).toEqual(["z", "x", "y", "w"]);
    addOption(doc, id, { name: "v" });
    expect(names()).toEqual(["z", "x", "y", "w", "v"]);
  });

  it("moves row values to another option when removing one", () => {
    const doc = new Y.Doc();
    const sel = addProperty(doc, { name: "s", type: "status" });
    const multi = addProperty(doc, { name: "m", type: "multiSelect" });
    const [s1, s2] = ["s1", "s2"].map((name) => addOption(doc, sel, { name }));
    const [m1, m2] = ["m1", "m2"].map((name) => addOption(doc, multi, { name }));
    setValue(doc, "r1", sel, s1);
    setValue(doc, "r2", sel, s2);
    setValue(doc, "r1", multi, [m1, m2]);
    setValue(doc, "r2", multi, [m1]);
    expect(countOptionUses(doc, sel, s1!)).toBe(1);
    expect(countOptionUses(doc, multi, m1!)).toBe(2);
    removeOption(doc, sel, s1!, { moveTo: s2 });
    removeOption(doc, multi, m1!, { moveTo: m2 });
    const rows = readRows(doc);
    expect(rows.get("r1")?.values).toEqual({ [sel]: s2, [multi]: [m2] });
    expect(rows.get("r2")?.values).toEqual({ [sel]: s2, [multi]: [m2] });
  });

  it("ignores a move target that is not an option of the property", () => {
    const doc = new Y.Doc();
    const sel = addProperty(doc, { name: "s", type: "select" });
    const s1 = addOption(doc, sel, { name: "s1" });
    setValue(doc, "r1", sel, s1);
    removeOption(doc, sel, s1, { moveTo: "missing" });
    expect(readRows(doc).get("r1")?.values).toEqual({});
  });

  it("drops a removed option from view filters", () => {
    const doc = new Y.Doc();
    const sel = addProperty(doc, { name: "s", type: "status" });
    const [s1, s2] = ["s1", "s2"].map((name) => addOption(doc, sel, { name }));
    const view = addView(doc, { name: "v", type: "board", groupBy: sel });
    updateView(doc, view, {
      filters: [
        { id: "f1", propertyId: sel, op: "isAnyOf", value: [s1, s2] },
        { id: "f2", propertyId: "other", op: "isAnyOf", value: [s1] },
      ],
    });
    removeOption(doc, sel, s1!);
    expect(readViews(doc)[0]?.filters).toEqual([
      { id: "f1", propertyId: sel, op: "isAnyOf", value: [s2] },
      { id: "f2", propertyId: "other", op: "isAnyOf", value: [s1] },
    ]);
  });
});

describe("views", () => {
  it("adds, updates and removes views in rank order", () => {
    const doc = new Y.Doc();
    const a = addView(doc, { name: "a", type: "table" });
    const b = addView(doc, { name: "b", type: "board", groupBy: "p" });
    expect(readViews(doc).map((v) => v.name)).toEqual(["a", "b"]);
    updateView(doc, a, { name: "renamed", groupBy: "q", hiddenProperties: ["x"] });
    expect(readViews(doc)[0]).toMatchObject({
      name: "renamed",
      groupBy: "q",
      hiddenProperties: ["x"],
    });
    removeView(doc, b);
    expect(readViews(doc).map((v) => v.id)).toEqual([a]);
  });

  it("stores filters and sorts", () => {
    const doc = new Y.Doc();
    const a = addView(doc, { name: "a", type: "table" });
    expect(readViews(doc)[0]).toMatchObject({ filters: [], sorts: [] });
    updateView(doc, a, {
      filters: [{ id: "f1", propertyId: "title", op: "contains", value: "x" }],
      sorts: [{ propertyId: "title", direction: "desc" }],
    });
    expect(readViews(doc)[0]).toMatchObject({
      filters: [{ id: "f1", propertyId: "title", op: "contains", value: "x" }],
      sorts: [{ propertyId: "title", direction: "desc" }],
    });
  });

  it("duplicates a view right after the source", () => {
    const doc = new Y.Doc();
    const a = addView(doc, { name: "a", type: "board", groupBy: "p" });
    const b = addView(doc, { name: "b", type: "table" });
    updateView(doc, a, {
      hiddenProperties: ["h"],
      filters: [{ id: "f1", propertyId: "p", op: "isAnyOf", value: ["o"] }],
      sorts: [{ propertyId: "title", direction: "asc" }],
    });
    const copy = duplicateView(doc, a);
    const views = readViews(doc);
    expect(views.map((v) => v.id)).toEqual([a, copy, b]);
    expect(views[1]).toMatchObject({
      name: "a copy",
      type: "board",
      groupBy: "p",
      hiddenProperties: ["h"],
      filters: [{ id: "f1", propertyId: "p", op: "isAnyOf", value: ["o"] }],
      sorts: [{ propertyId: "title", direction: "asc" }],
    });
    // Editing the copy leaves the source alone.
    updateView(doc, copy, { sorts: [] });
    expect(readViews(doc)[0]?.sorts).toHaveLength(1);
    // Duplicating the last view appends.
    const last = duplicateView(doc, b);
    expect(readViews(doc).map((v) => v.id)).toEqual([a, copy, b, last]);
    expect(() => duplicateView(doc, "missing")).toThrow();
  });
});

describe("rows", () => {
  it("ensureRow appends and is idempotent", () => {
    const doc = new Y.Doc();
    ensureRow(doc, "a");
    ensureRow(doc, "b");
    const rank = readRows(doc).get("a")?.rank;
    ensureRow(doc, "a");
    expect(readRows(doc).get("a")?.rank).toBe(rank);
    expect(rowOrder(doc)).toEqual(["a", "b"]);
  });

  it("setValue creates the row, and undefined deletes the key", () => {
    const doc = new Y.Doc();
    setValue(doc, "r", "p", "hello");
    setValue(doc, "r", "q", 3);
    expect(readRows(doc).get("r")?.values).toEqual({ p: "hello", q: 3 });
    setValue(doc, "r", "p", undefined);
    expect(readRows(doc).get("r")?.values).toEqual({ q: 3 });
  });

  it("moveRow places a row between two rows, at the end, and applies values in one update", () => {
    const doc = new Y.Doc();
    const status = addProperty(doc, { name: "Status", type: "status" });
    const done = addOption(doc, status, { name: "Done" });
    ensureRow(doc, "a");
    ensureRow(doc, "b");
    ensureRow(doc, "c");

    let updates = 0;
    doc.on("update", () => updates++);
    moveRow(doc, "c", { afterId: "a", beforeId: "b", values: { [status]: done } });
    expect(updates).toBe(1);
    expect(rowOrder(doc)).toEqual(["a", "c", "b"]);
    expect(readRows(doc).get("c")?.values).toEqual({ [status]: done });

    moveRow(doc, "a", {});
    expect(rowOrder(doc)).toEqual(["c", "b", "a"]);

    moveRow(doc, "a", { beforeId: "c" });
    expect(rowOrder(doc)).toEqual(["a", "c", "b"]);

    moveRow(doc, "new", { afterId: "b" });
    expect(rowOrder(doc)).toEqual(["a", "c", "b", "new"]);
  });

  it("removeRow deletes the entry", () => {
    const doc = new Y.Doc();
    ensureRow(doc, "a");
    removeRow(doc, "a");
    expect(readRows(doc).size).toBe(0);
  });

  it("converges when two docs move different rows and set different values", () => {
    const a = new Y.Doc();
    const prop1 = addProperty(a, { name: "p1", type: "text" });
    const prop2 = addProperty(a, { name: "p2", type: "text" });
    ensureRow(a, "r1");
    ensureRow(a, "r2");
    ensureRow(a, "r3");
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));

    moveRow(a, "r3", { beforeId: "r1" });
    setValue(a, "r1", prop1, "from a");
    moveRow(b, "r1", {});
    setValue(b, "r1", prop2, "from b");
    sync(a, b);

    expect(rowOrder(a)).toEqual(rowOrder(b));
    expect(rowOrder(a)).toEqual(["r3", "r2", "r1"]);
    expect(readRows(a).get("r1")?.values).toEqual({ [prop1]: "from a", [prop2]: "from b" });
    expect(readRows(b)).toEqual(readRows(a));
  });
});

describe("observeDatabase", () => {
  it("fires for properties, views and rows until unsubscribed", () => {
    const doc = new Y.Doc();
    let calls = 0;
    const off = observeDatabase(doc, () => calls++);
    const p = addProperty(doc, { name: "a", type: "text" });
    addView(doc, { name: "v", type: "table" });
    setValue(doc, "r", p, "x");
    expect(calls).toBe(3);
    off();
    setValue(doc, "r", p, "y");
    expect(calls).toBe(3);
  });
});

describe("readValue", () => {
  const prop = (type: PropertyDefinition["type"], optionIds: string[] = []): PropertyDefinition => ({
    id: "p",
    name: "p",
    type,
    rank: "a0",
    options: optionIds.map((id) => ({ id, name: id, color: "gray" })),
  });

  it("coerces text, url, number, date, checkbox and person", () => {
    expect(readValue(prop("text"), "x")).toBe("x");
    expect(readValue(prop("text"), 1)).toBeUndefined();
    expect(readValue(prop("url"), "https://a.b")).toBe("https://a.b");
    expect(readValue(prop("url"), null)).toBeUndefined();
    expect(readValue(prop("number"), 4.5)).toBe(4.5);
    expect(readValue(prop("number"), Infinity)).toBeUndefined();
    expect(readValue(prop("number"), NaN)).toBeUndefined();
    expect(readValue(prop("number"), "4")).toBeUndefined();
    expect(readValue(prop("date"), "2026-12-01")).toBe("2026-12-01");
    expect(readValue(prop("date"), "2026-12-01T10:00")).toBeUndefined();
    expect(readValue(prop("date"), 5)).toBeUndefined();
    expect(readValue(prop("checkbox"), true)).toBe(true);
    expect(readValue(prop("checkbox"), false)).toBe(false);
    expect(readValue(prop("checkbox"), "true")).toBeUndefined();
    expect(readValue(prop("person"), ["u1", "u2"])).toEqual(["u1", "u2"]);
    expect(readValue(prop("person"), "u1")).toBeUndefined();
    expect(readValue(prop("person"), ["u1", 7])).toEqual(["u1"]);
    expect(readValue(prop("person"), [])).toBeUndefined();
  });

  it("accepts select and status values only when the option exists", () => {
    for (const type of ["select", "status"] as const) {
      expect(readValue(prop(type, ["a", "b"]), "a")).toBe("a");
      expect(readValue(prop(type, ["a", "b"]), "gone")).toBeUndefined();
      expect(readValue(prop(type, ["a"]), ["a"])).toBeUndefined();
    }
  });

  it("filters multiSelect to existing options and returns undefined when empty", () => {
    const p = prop("multiSelect", ["a", "b"]);
    expect(readValue(p, ["a", "gone", "b"])).toEqual(["a", "b"]);
    expect(readValue(p, ["gone"])).toBeUndefined();
    expect(readValue(p, [])).toBeUndefined();
    expect(readValue(p, "a")).toBeUndefined();
  });
});

describe("settings and complete options", () => {
  it("marks Done as complete in the kanban template", () => {
    const doc = new Y.Doc();
    initDatabase(doc, { template: "kanban" });
    const options = readProperties(doc)[0]?.options ?? [];
    expect(options.map((o) => [o.name, o.complete === true])).toEqual([
      ["To do", false],
      ["In progress", false],
      ["Done", true],
    ]);
  });

  it("updateOption sets complete and keeps other fields", () => {
    const doc = new Y.Doc();
    const status = addProperty(doc, { name: "S", type: "status" });
    const id = addOption(doc, status, { name: "Done", color: "green" });
    updateOption(doc, status, id, { complete: true });
    updateOption(doc, status, id, { name: "Shipped" });
    expect(readProperties(doc)[0]?.options?.[0]).toMatchObject({ name: "Shipped", color: "green", complete: true });
    updateOption(doc, status, id, { complete: false });
    expect(readProperties(doc)[0]?.options?.[0]?.complete).toBe(false);
  });

  it("reads and writes the due property, with null kept distinct from missing", () => {
    const doc = new Y.Doc();
    expect(readDatabaseSettings(doc)).toEqual({});
    setDueProperty(doc, "p1");
    expect(readDatabaseSettings(doc).dueProperty).toBe("p1");
    setDueProperty(doc, null);
    expect(readDatabaseSettings(doc).dueProperty).toBeNull();
  });

  it("keeps unknown settings fields", () => {
    const doc = new Y.Doc();
    doc.getMap("settings").set("future", 7);
    setDueProperty(doc, "p1");
    expect(readDatabaseSettings(doc)).toMatchObject({ future: 7, dueProperty: "p1" });
  });

  it("removeProperty clears an explicit due property but keeps null", () => {
    const doc = new Y.Doc();
    const a = addProperty(doc, { name: "A", type: "date" });
    setDueProperty(doc, a);
    removeProperty(doc, a);
    expect(readDatabaseSettings(doc).dueProperty).toBeUndefined();
    setDueProperty(doc, null);
    removeProperty(doc, addProperty(doc, { name: "B", type: "date" }));
    expect(readDatabaseSettings(doc).dueProperty).toBeNull();
  });

  it("observeDatabase fires on settings changes", () => {
    const doc = new Y.Doc();
    let calls = 0;
    const stop = observeDatabase(doc, () => calls++);
    setDueProperty(doc, null);
    stop();
    expect(calls).toBe(1);
  });

  it("syncs settings between docs", () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    setDueProperty(a, "x");
    sync(a, b);
    expect(readDatabaseSettings(b).dueProperty).toBe("x");
  });
});

describe("restoring what a removal took away", () => {
  const value = (doc: Y.Doc, row: string, property: string) => readRows(doc).get(row)?.values[property];
  const addOptions = (doc: Y.Doc, property: string) =>
    ["A", "B", "C"].map((name) => addOption(doc, property, { name })) as [string, string, string];
  /** The doc as another device sees it: a restore must survive a sync, not just work locally. */
  const synced = (doc: Y.Doc) => {
    const other = new Y.Doc();
    for (const name of ["properties", "views", "rows", "settings"]) other.getMap(name);
    sync(doc, other);
    return other;
  };

  it("restoreProperty brings back every field and its references", () => {
    const doc = new Y.Doc();
    const first = addProperty(doc, { name: "First", type: "text" });
    const status = addProperty(doc, { name: "Status", type: "status" });
    const option = addOption(doc, status, { name: "To do" });
    addProperty(doc, { name: "Last", type: "text" });
    const raw = doc.getMap<Y.Map<unknown>>("properties").get(status)!;
    raw.set("future", { a: 1 });
    raw.set("nested", new Y.Map([["b", 2]]));
    addView(doc, { name: "Board", type: "board", groupBy: status });
    const table = addView(doc, { name: "Table", type: "table" });
    updateView(doc, table, { hiddenProperties: [first, status] });
    setDueProperty(doc, status);
    setValue(doc, "r1", status, option);
    const before = doc.toJSON();

    const removed = removeProperty(doc, status)!;
    expect(names(doc)).toEqual(["First", "Last"]);
    restoreProperty(doc, removed);

    expect(synced(doc).toJSON()).toEqual(before);
    expect(names(doc)).toEqual(["First", "Status", "Last"]);
    expect(doc.getMap<Y.Map<unknown>>("properties").get(status)!.get("nested")).toBeInstanceOf(Y.Map);
  });

  it("restoreProperty keeps a grouping, a due date and a deleted view changed since", () => {
    const doc = new Y.Doc();
    const a = addProperty(doc, { name: "A", type: "select" });
    const b = addProperty(doc, { name: "B", type: "select" });
    const board = addView(doc, { name: "Board", type: "board", groupBy: a });
    const gone = addView(doc, { name: "Gone", type: "board", groupBy: a });
    setDueProperty(doc, a);
    const removed = removeProperty(doc, a)!;
    updateView(doc, board, { groupBy: b });
    setDueProperty(doc, null);
    removeView(doc, gone);
    restoreProperty(doc, removed);
    expect(names(doc)).toEqual(["A", "B"]);
    expect(readViews(doc).map((v) => [v.id, v.groupBy])).toEqual([[board, b]]);
    expect(readDatabaseSettings(doc).dueProperty).toBeNull();
  });

  it("does nothing when the entry is back already, or never existed", () => {
    const doc = new Y.Doc();
    const a = addProperty(doc, { name: "A", type: "text" });
    const removed = removeProperty(doc, a)!;
    restoreProperty(doc, removed);
    updateProperty(doc, a, { name: "Renamed" });
    restoreProperty(doc, removed);
    expect(names(doc)).toEqual(["Renamed"]);
    expect(removeProperty(doc, "missing")).toBeNull();
    expect(removeView(doc, "missing")).toBeNull();
  });

  it("restoreView brings back the view where it was, with unknown fields", () => {
    const doc = new Y.Doc();
    const a = addView(doc, { name: "A", type: "table" });
    addView(doc, { name: "B", type: "table" });
    updateView(doc, a, { filters: [{ id: "f", propertyId: "title", op: "contains", value: "x" }] });
    doc.getMap<Y.Map<unknown>>("views").get(a)!.set("future", true);
    const before = doc.getMap("views").toJSON();
    const removed = removeView(doc, a)!;
    expect(readViews(doc).map((v) => v.name)).toEqual(["B"]);
    restoreView(doc, removed);
    expect(synced(doc).getMap("views").toJSON()).toEqual(before);
    expect(readViews(doc).map((v) => v.name)).toEqual(["A", "B"]);
  });

  it("restoreOption brings back the option, row values and view filters", () => {
    const doc = new Y.Doc();
    const tags = addProperty(doc, { name: "Tags", type: "multiSelect" });
    const [a, b, c] = addOptions(doc, tags);
    updateOption(doc, tags, b, { complete: true });
    setValue(doc, "r1", tags, [b, c]);
    setValue(doc, "r2", tags, [a]);
    const view = addView(doc, { name: "Table", type: "table" });
    updateView(doc, view, { filters: [{ id: "f", propertyId: tags, op: "hasAnyOf", value: [a, b] }] });
    const state = (d: Y.Doc) => ["properties", "views", "rows"].map((name) => d.getMap(name).toJSON());
    const before = state(doc);
    restoreOption(doc, removeOption(doc, tags, b)!);
    expect(state(synced(doc))).toEqual(before);
    expect(removeOption(doc, tags, "missing")).toBeNull();
  });

  it("restoreOption returns rows from the option they moved to, unless they changed since", () => {
    const doc = new Y.Doc();
    const status = addProperty(doc, { name: "Status", type: "status" });
    const [a, b, c] = addOptions(doc, status);
    for (const row of ["r1", "r2", "r4"]) setValue(doc, row, status, a);
    setValue(doc, "r3", status, b);
    const removed = removeOption(doc, status, a, { moveTo: b })!;
    setValue(doc, "r2", status, c);
    removeRow(doc, "r4");
    restoreOption(doc, removed);
    expect(["r1", "r2", "r3", "r4"].map((row) => value(doc, row, status))).toEqual([a, c, b, undefined]);
    expect(readProperties(doc)[0]!.options!.map((o) => o.id)).toEqual([a, b, c]);
  });

  it("restoreOption merges into lists edited since and leaves cleared ones", () => {
    const doc = new Y.Doc();
    const tags = addProperty(doc, { name: "Tags", type: "multiSelect" });
    const [a, b, c] = addOptions(doc, tags);
    for (const row of ["added", "taken", "cleared"]) setValue(doc, row, tags, [a, b]);
    const view = addView(doc, { name: "Table", type: "table" });
    const filter = (id: string, ids: string[]) => ({ id, propertyId: tags, op: "hasAnyOf", value: ids });
    updateView(doc, view, { filters: [filter("f1", [a]), filter("f2", [a])] });
    const removed = removeOption(doc, tags, a)!;
    setValue(doc, "added", tags, [b, c]);
    setValue(doc, "taken", tags, [c]);
    setValue(doc, "cleared", tags, undefined);
    updateView(doc, view, { filters: [filter("f2", [c])] });
    restoreOption(doc, removed);
    expect(value(doc, "added", tags)).toEqual([a, b, c]);
    expect(value(doc, "taken", tags)).toEqual([a, c]);
    expect(value(doc, "cleared", tags)).toBeUndefined();
    expect(readViews(doc)[0]!.filters).toEqual([filter("f2", [a, c])]);
  });

  it("two removed options both come back to a row that had them", () => {
    const doc = new Y.Doc();
    const tags = addProperty(doc, { name: "Tags", type: "multiSelect" });
    const [a, b] = addOptions(doc, tags);
    setValue(doc, "r", tags, [a, b]);
    const first = removeOption(doc, tags, a)!;
    const second = removeOption(doc, tags, b)!;
    restoreOption(doc, first);
    expect(value(doc, "r", tags)).toEqual([a]);
    restoreOption(doc, second);
    expect(value(doc, "r", tags)).toEqual([b, a]);
  });

  it("restoreOption does nothing once its property is gone", () => {
    const doc = new Y.Doc();
    const status = addProperty(doc, { name: "Status", type: "status" });
    const removed = removeOption(doc, status, addOption(doc, status, { name: "A" }))!;
    removeProperty(doc, status);
    restoreOption(doc, removed);
    expect(readProperties(doc)).toEqual([]);
  });
});
