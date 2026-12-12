import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  addOption,
  addProperty,
  initDatabase,
  moveRow,
  readProperties,
  setDueProperty,
  setValue,
  updateProperty,
} from "./database";
import { assignedDueRows, assignedOpenRows, dueBucket, groupByDue, isRowComplete, resolveDueProperty } from "./reminders";
import type { PropertyDefinition } from "./schema";

const def = (id: string, name: string, type: PropertyDefinition["type"], rank: string): PropertyDefinition =>
  ({ id, name, type, rank }) as PropertyDefinition;

describe("resolveDueProperty", () => {
  const props = [def("a", "Start", "date", "a"), def("b", "due", "date", "b"), def("c", "Name", "text", "c")];

  it("prefers a date property named Due, case-insensitively", () => {
    expect(resolveDueProperty(props, {})?.id).toBe("b");
  });
  it("recognizes the stock Turkish label on boards without a saved due property", () => {
    const localized = def("tr", "SON TARİH", "date", "a0");
    expect(resolveDueProperty([props[0]!, localized, props[1]!], {})?.id).toBe("tr");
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

describe("assignedOpenRows", () => {
  function setup() {
    const doc = new Y.Doc();
    initDatabase(doc, { template: "kanban" });
    const who = addProperty(doc, { name: "Who", type: "person" });
    const status = readProperties(doc).find((p) => p.type === "status")!;
    const due = readProperties(doc).find((p) => p.type === "date")!;
    return { doc, who, status, due };
  }

  it("keeps undated rows, sorted after dated ones, and drops complete or foreign rows", () => {
    const { doc, who, status, due } = setup();
    const row = (id: string, user: string, date?: string, option?: string) => {
      moveRow(doc, id, {});
      setValue(doc, id, who, [user]);
      if (date) setValue(doc, id, due.id, date);
      if (option) setValue(doc, id, status.id, option);
    };
    row("undated", "1");
    row("dated", "1", "2026-06-20");
    row("done", "1", "2026-06-10", status.options!.find((o) => o.complete)!.id);
    row("other", "2", "2026-06-10");

    expect(assignedOpenRows(doc, "1")).toEqual([
      { rowId: "dated", date: "2026-06-20" },
      { rowId: "undated", date: null },
    ]);
    expect(assignedDueRows(doc, "1")).toEqual([{ rowId: "dated", date: "2026-06-20" }]);
  });

  it("lists rows as undated when reminders are off", () => {
    const { doc, who, due } = setup();
    moveRow(doc, "a", {});
    setValue(doc, "a", who, ["1"]);
    setValue(doc, "a", due.id, "2026-06-20");
    setDueProperty(doc, null);
    expect(assignedOpenRows(doc, "1")).toEqual([{ rowId: "a", date: null }]);
    expect(assignedDueRows(doc, "1")).toEqual([]);
  });
});

describe("grouping by due date", () => {
  // 2026-06-17 is a Wednesday; its week ends on Sunday 2026-06-21.
  const today = "2026-06-17";

  it("splits at today and the coming Sunday", () => {
    expect(dueBucket("2026-06-16", today)).toBe("overdue");
    expect(dueBucket(today, today)).toBe("today");
    expect(dueBucket("2026-06-18", today)).toBe("thisWeek");
    expect(dueBucket("2026-06-21", today)).toBe("thisWeek");
    expect(dueBucket("2026-06-22", today)).toBe("later");
    expect(dueBucket(null, today)).toBe("noDate");
  });
  it("has nothing left in the week on a Sunday", () => {
    expect(dueBucket("2026-06-22", "2026-06-21")).toBe("later");
  });
  it("crosses month and year ends", () => {
    expect(dueBucket("2027-01-03", "2026-12-30")).toBe("thisWeek");
    expect(dueBucket("2027-01-04", "2026-12-30")).toBe("later");
  });
  it("orders groups and sorts by date, then title", () => {
    const task = (title: string, date: string | null) => ({ title, date });
    const groups = groupByDue(
      [task("n", null), task("b", "2026-06-10"), task("z", "2026-06-01"), task("a", "2026-06-10"), task("t", today)],
      today,
    );
    expect(groups.map((g) => [g.bucket, g.tasks.map((t) => t.title)])).toEqual([
      ["overdue", ["z", "a", "b"]],
      ["today", ["t"]],
      ["noDate", ["n"]],
    ]);
  });
});
