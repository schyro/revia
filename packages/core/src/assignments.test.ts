import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addProperty, assignedRows, moveRow, readRows, removeProperty, setValue } from "./database";
import { copyDatabaseRows } from "./duplicate";

const alice = { by: "1", at: 100 };
const carol = { by: "3", at: 200 };

function setup() {
  const doc = new Y.Doc();
  const owner = addProperty(doc, { name: "Owner", type: "person" });
  const reviewer = addProperty(doc, { name: "Reviewer", type: "person" });
  const notes = addProperty(doc, { name: "Notes", type: "text" });
  return { doc, owner, reviewer, notes };
}

const assignedBy = (doc: Y.Doc, rowId: string): Record<string, unknown> | undefined => {
  const map = doc.getMap<Y.Map<unknown>>("rows").get(rowId)?.get("assignedBy");
  return map instanceof Y.Map ? (map.toJSON() as Record<string, unknown>) : undefined;
};

describe("person value writer", () => {
  it("records the writer when the value gains someone", () => {
    const { doc, owner } = setup();
    setValue(doc, "r1", owner, ["2"], alice);
    expect(assignedBy(doc, "r1")).toEqual({ [owner]: { by: "1", at: 100 } });
    expect(readRows(doc).get("r1")?.values[owner]).toEqual(["2"]);
  });

  it("leaves the entry alone when people are only removed", () => {
    const { doc, owner } = setup();
    setValue(doc, "r1", owner, ["2", "4"], alice);
    setValue(doc, "r1", owner, ["2"], carol);
    expect(assignedBy(doc, "r1")?.[owner]).toEqual({ by: "1", at: 100 });
  });

  it("overwrites the entry on a later gain", () => {
    const { doc, owner } = setup();
    setValue(doc, "r1", owner, ["2"], alice);
    setValue(doc, "r1", owner, ["2", "4"], carol);
    expect(assignedBy(doc, "r1")?.[owner]).toEqual({ by: "3", at: 200 });
  });

  it("does not count a reorder as a gain", () => {
    const { doc, owner } = setup();
    setValue(doc, "r1", owner, ["2", "4"], alice);
    setValue(doc, "r1", owner, ["4", "2", "2"], carol);
    expect(assignedBy(doc, "r1")?.[owner]).toEqual({ by: "1", at: 100 });
  });

  it("removes the entry when the value is cleared, with undefined or []", () => {
    const { doc, owner, reviewer } = setup();
    setValue(doc, "r1", owner, ["2"], alice);
    setValue(doc, "r1", reviewer, ["2"], alice);
    setValue(doc, "r1", owner, undefined);
    setValue(doc, "r1", reviewer, [], carol);
    expect(assignedBy(doc, "r1")).toEqual({});
  });

  it("writes nothing without a writer", () => {
    const { doc, owner } = setup();
    setValue(doc, "r1", owner, ["2"]);
    expect(assignedBy(doc, "r1")).toBeUndefined();
    expect(readRows(doc).get("r1")?.values[owner]).toEqual(["2"]);
  });

  it("ignores other property types", () => {
    const { doc, notes } = setup();
    setValue(doc, "r1", notes, "hello", alice);
    expect(assignedBy(doc, "r1")).toBeUndefined();
  });

  it("records the writer for person values applied by moveRow", () => {
    const { doc, owner, notes } = setup();
    moveRow(doc, "r1", { values: { [owner]: ["2"], [notes]: "x" } }, alice);
    expect(assignedBy(doc, "r1")).toEqual({ [owner]: { by: "1", at: 100 } });
  });

  it("writes the value and the entry in one transaction", () => {
    const { doc, owner } = setup();
    let updates = 0;
    doc.on("update", () => updates++);
    setValue(doc, "r1", owner, ["2"], alice);
    expect(updates).toBe(1);
  });
});

describe("assignedRows", () => {
  it("lists person values that include the user and have an entry", () => {
    const { doc, owner, reviewer } = setup();
    setValue(doc, "r1", owner, ["2"], carol);
    setValue(doc, "r2", reviewer, ["2", "5"], alice);
    setValue(doc, "r3", owner, ["5"], alice);
    expect(assignedRows(doc, "2")).toEqual([
      { rowId: "r2", propertyId: reviewer, by: "1", at: 100 },
      { rowId: "r1", propertyId: owner, by: "3", at: 200 },
    ]);
  });

  it("includes assignments the user wrote themselves", () => {
    const { doc, owner } = setup();
    setValue(doc, "r1", owner, ["2"], { by: "2", at: 50 });
    expect(assignedRows(doc, "2")).toEqual([{ rowId: "r1", propertyId: owner, by: "2", at: 50 }]);
  });

  it("skips values without an entry (older clients) and removed users", () => {
    const { doc, owner } = setup();
    setValue(doc, "r1", owner, ["2"]);
    setValue(doc, "r2", owner, ["2", "4"], alice);
    setValue(doc, "r2", owner, ["4"], carol);
    expect(assignedRows(doc, "2")).toEqual([]);
  });

  it("ignores entries of deleted properties and invalid entries", () => {
    const { doc, owner, reviewer } = setup();
    setValue(doc, "r1", owner, ["2"], alice);
    setValue(doc, "r1", reviewer, ["2"], alice);
    removeProperty(doc, owner);
    const map = doc.getMap<Y.Map<unknown>>("rows").get("r1")!.get("assignedBy") as Y.Map<unknown>;
    map.set(reviewer, { by: 1, at: "soon", extra: true });
    expect(assignedRows(doc, "2")).toEqual([]);
  });

  it("keeps unknown fields of an entry", () => {
    const { doc, owner } = setup();
    setValue(doc, "r1", owner, ["2"], alice);
    const map = doc.getMap<Y.Map<unknown>>("rows").get("r1")!.get("assignedBy") as Y.Map<unknown>;
    map.set(owner, { by: "1", at: 100, via: "newer-client" });
    expect(assignedRows(doc, "2")).toEqual([{ rowId: "r1", propertyId: owner, by: "1", at: 100 }]);
    expect(assignedBy(doc, "r1")?.[owner]).toEqual({ by: "1", at: 100, via: "newer-client" });
  });

  it("is not carried over to rows copied with a database", () => {
    const { doc, owner } = setup();
    setValue(doc, "r1", owner, ["2"], alice);
    const target = new Y.Doc();
    copyDatabaseRows(doc, target, new Map([["r1", "r1-copy"]]));
    expect(readRows(target).get("r1-copy")?.values[owner]).toEqual(["2"]);
    expect(assignedBy(target, "r1-copy")).toBeUndefined();
  });
});
