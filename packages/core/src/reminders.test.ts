import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  addOption,
  addProperty,
  initDatabase,
  readProperties,
  setDueProperty,
  setValue,
  updateProperty,
} from "./database";
import { assignedDueRows, isRowComplete, resolveDueProperty } from "./reminders";
import type { PropertyDefinition } from "./schema";

const def = (id: string, name: string, type: PropertyDefinition["type"], rank: string): PropertyDefinition =>
  ({ id, name, type, rank }) as PropertyDefinition;

describe("resolveDueProperty", () => {
  const props = [def("a", "Start", "date", "a"), def("b", "due", "date", "b"), def("c", "Name", "text", "c")];

  it("prefers a date property named Due, case-insensitively", () => {
    expect(resolveDueProperty(props, {})?.id).toBe("b");
  });
  it("falls back to the first date property", () => {
    expect(resolveDueProperty([props[0]!, props[2]!], {})?.id).toBe("a");
  });
  it("returns null without date properties", () => {
    expect(resolveDueProperty([props[2]!], {})).toBeNull();
  });
  it("honours an explicit property", () => {
    expect(resolveDueProperty(props, { dueProperty: "a" })?.id).toBe("a");
  });
  it("null means off", () => {
    expect(resolveDueProperty(props, { dueProperty: null })).toBeNull();
  });
  it("falls back when the explicit id is gone or not a date", () => {
    expect(resolveDueProperty(props, { dueProperty: "gone" })?.id).toBe("b");
    expect(resolveDueProperty(props, { dueProperty: "c" })?.id).toBe("b");
  });
});

describe("isRowComplete", () => {
  const status = {
    ...def("s", "Status", "status", "a"),
    options: [
      { id: "o1", name: "Todo", color: "gray" },
      { id: "o2", name: "Done", color: "green", complete: true },
    ],
  } as PropertyDefinition;
  it("is true for a complete option", () => {
    expect(isRowComplete([status], { s: "o2" })).toBe(true);
  });
  it("is false otherwise", () => {
    expect(isRowComplete([status], { s: "o1" })).toBe(false);
    expect(isRowComplete([status], {})).toBe(false);
    expect(isRowComplete([status], { s: "unknown" })).toBe(false);
  });
  it("ignores complete flags on non-status properties", () => {
    const select = { ...status, type: "select" } as PropertyDefinition;
    expect(isRowComplete([select], { s: "o2" })).toBe(false);
  });
});

describe("assignedDueRows", () => {
  const setup = () => {
    const doc = new Y.Doc();
    initDatabase(doc, { template: "kanban" });
    const props = readProperties(doc);
    const status = props.find((p) => p.type === "status")!;
    const due = props.find((p) => p.type === "date")!;
    const person = addProperty(doc, { name: "Owner", type: "person" });
    const done = status.options!.find((o) => o.complete)!.id;
    const todo = status.options![0]!.id;
    return { doc, status, due, person, done, todo };
  };

  it("returns assigned, dated, incomplete rows sorted by date then id", () => {
    const { doc, due, person, status, done, todo } = setup();
    setValue(doc, "r3", person, ["42"]);
    setValue(doc, "r3", due.id, "2026-12-05");
    setValue(doc, "r2", person, ["7", "42"]);
    setValue(doc, "r2", due.id, "2026-12-01");
    setValue(doc, "r1", person, ["42"]);
    setValue(doc, "r1", due.id, "2026-12-01");
    setValue(doc, "r1", status.id, todo);
    setValue(doc, "rDone", person, ["42"]);
    setValue(doc, "rDone", due.id, "2026-11-01");
    setValue(doc, "rDone", status.id, done);
    setValue(doc, "rOther", person, ["7"]);
    setValue(doc, "rOther", due.id, "2026-11-01");
    setValue(doc, "rNoDate", person, ["42"]);
    expect(assignedDueRows(doc, "42")).toEqual([
      { rowId: "r1", date: "2026-12-01" },
      { rowId: "r2", date: "2026-12-01" },
      { rowId: "r3", date: "2026-12-05" },
    ]);
  });

  it("matches any person property", () => {
    const { doc, due, person } = setup();
    const reviewer = addProperty(doc, { name: "Reviewer", type: "person" });
    setValue(doc, "r1", person, ["1"]);
    setValue(doc, "r1", reviewer, ["42"]);
    setValue(doc, "r1", due.id, "2026-12-01");
    expect(assignedDueRows(doc, "42")).toHaveLength(1);
  });

  it("ignores invalid dates", () => {
    const { doc, due, person } = setup();
    setValue(doc, "r1", person, ["42"]);
    setValue(doc, "r1", due.id, "2026-13-45");
    setValue(doc, "r2", person, ["42"]);
    setValue(doc, "r2", due.id, "tomorrow");
    setValue(doc, "r3", person, ["42"]);
    setValue(doc, "r3", due.id, "2026-02-30");
    expect(assignedDueRows(doc, "42")).toEqual([]);
  });

  it("returns nothing when reminders are off", () => {
    const { doc, due, person } = setup();
    setValue(doc, "r1", person, ["42"]);
    setValue(doc, "r1", due.id, "2026-12-01");
    setDueProperty(doc, null);
    expect(assignedDueRows(doc, "42")).toEqual([]);
  });

  it("uses the explicit property and falls back when its type changed", () => {
    const { doc, due, person } = setup();
    const other = addProperty(doc, { name: "Review", type: "date" });
    setValue(doc, "r1", person, ["42"]);
    setValue(doc, "r1", due.id, "2026-12-01");
    setValue(doc, "r1", other, "2026-12-09");
    setDueProperty(doc, other);
    expect(assignedDueRows(doc, "42")).toEqual([{ rowId: "r1", date: "2026-12-09" }]);
    updateProperty(doc, other, { type: "text" });
    expect(assignedDueRows(doc, "42")).toEqual([{ rowId: "r1", date: "2026-12-01" }]);
  });

  it("keeps rows in an option added later that is not complete", () => {
    const { doc, status, due, person } = setup();
    const id = addOption(doc, status.id, { name: "Archived" });
    setValue(doc, "r1", person, ["42"]);
    setValue(doc, "r1", due.id, "2026-12-01");
    setValue(doc, "r1", status.id, id);
    expect(assignedDueRows(doc, "42")).toHaveLength(1);
  });
});
