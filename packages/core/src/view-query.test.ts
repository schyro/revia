import { describe, expect, it } from "vitest";
import type { PropertyDefinition, ViewFilter, ViewSort } from "./schema";
import { filterOps, queryRows, type QueryContext } from "./view-query";

const opt = (id: string) => ({ id, name: id, color: "gray" });
const prop = (id: string, type: PropertyDefinition["type"], options?: string[]): PropertyDefinition => ({
  id,
  name: id,
  type,
  rank: id,
  ...(options ? { options: options.map(opt) } : {}),
});

const properties = [
  prop("text", "text"),
  prop("num", "number"),
  prop("sel", "select", ["s1", "s2", "s3"]),
  prop("stat", "status", ["todo", "doing", "done"]),
  prop("multi", "multiSelect", ["m1", "m2", "m3"]),
  prop("who", "person"),
  prop("due", "date"),
  prop("chk", "checkbox"),
  prop("link", "url"),
];

type R = { id: string; title: string; rank: string; values: Record<string, unknown> };
const row = (id: string, title: string, values: Record<string, unknown> = {}, rank = id): R => ({
  id,
  title,
  rank,
  values,
});

const ctx: QueryContext = { userId: "42", today: "2026-06-15" };
const f = (propertyId: string, op: string, value?: unknown): ViewFilter => ({
  id: `${propertyId}-${op}`,
  propertyId,
  op,
  ...(value !== undefined ? { value } : {}),
});
const filter = (rows: R[], ...filters: ViewFilter[]) =>
  queryRows(rows, properties, { filters, sorts: [] }, ctx).map((r) => r.id);
const sort = (rows: R[], ...sorts: ViewSort[]) =>
  queryRows(rows, properties, { filters: [], sorts }, ctx).map((r) => r.id);

describe("filters: text and title", () => {
  const rows = [
    row("a", "Alpha plan", { text: "Hello World", link: "https://x.dev" }),
    row("b", "beta", { text: "hello" }),
    row("c", "", {}),
  ];
  it("contains / notContains are case-insensitive", () => {
    expect(filter(rows, f("title", "contains", "ALPHA"))).toEqual(["a"]);
    expect(filter(rows, f("text", "contains", "hello"))).toEqual(["a", "b"]);
    expect(filter(rows, f("text", "notContains", "world"))).toEqual(["b", "c"]);
  });
  it("is / isNot", () => {
    expect(filter(rows, f("text", "is", "HELLO"))).toEqual(["b"]);
    expect(filter(rows, f("text", "isNot", "hello"))).toEqual(["a", "c"]);
  });
  it("isEmpty / isNotEmpty, including the title", () => {
    expect(filter(rows, f("title", "isEmpty"))).toEqual(["c"]);
    expect(filter(rows, f("title", "isNotEmpty"))).toEqual(["a", "b"]);
    expect(filter(rows, f("link", "isNotEmpty"))).toEqual(["a"]);
    expect(filter(rows, f("text", "isEmpty"))).toEqual(["c"]);
  });
  it("conditions are ANDed", () => {
    expect(filter(rows, f("text", "contains", "hello"), f("title", "contains", "beta"))).toEqual(["b"]);
  });
});

describe("filters: number", () => {
  const rows = [row("a", "", { num: 1 }), row("b", "", { num: 5 }), row("c", "", { num: "7" }), row("d", "")];
  it("compares numbers; stale values count as empty", () => {
    expect(filter(rows, f("num", "eq", 5))).toEqual(["b"]);
    expect(filter(rows, f("num", "neq", 5))).toEqual(["a", "c", "d"]);
    expect(filter(rows, f("num", "gt", 1))).toEqual(["b"]);
    expect(filter(rows, f("num", "gte", 1))).toEqual(["a", "b"]);
    expect(filter(rows, f("num", "lt", 5))).toEqual(["a"]);
    expect(filter(rows, f("num", "lte", 5))).toEqual(["a", "b"]);
    expect(filter(rows, f("num", "isEmpty"))).toEqual(["c", "d"]);
    expect(filter(rows, f("num", "isNotEmpty"))).toEqual(["a", "b"]);
  });
  it("ignores a non-number value", () => {
    expect(filter(rows, f("num", "gt", "3"))).toEqual(["a", "b", "c", "d"]);
    expect(filter(rows, f("num", "gt"))).toEqual(["a", "b", "c", "d"]);
  });
});

describe("filters: select, status, multiSelect", () => {
  const rows = [
    row("a", "", { sel: "s1", multi: ["m1", "m2"] }),
    row("b", "", { sel: "s2", multi: ["m2"] }),
    row("c", "", { sel: "gone", multi: ["gone"] }),
    row("d", ""),
  ];
  it("isAnyOf / isNoneOf", () => {
    expect(filter(rows, f("sel", "isAnyOf", ["s1", "s3"]))).toEqual(["a"]);
    expect(filter(rows, f("sel", "isNoneOf", ["s1"]))).toEqual(["b", "c", "d"]);
    expect(filter(rows, f("sel", "isEmpty"))).toEqual(["c", "d"]);
    expect(filter(rows, f("sel", "isNotEmpty"))).toEqual(["a", "b"]);
    expect(filter([row("x", "", { stat: "done" }), row("y", "")], f("stat", "isAnyOf", ["done"]))).toEqual(["x"]);
  });
  it("hasAnyOf / hasAllOf / hasNoneOf", () => {
    expect(filter(rows, f("multi", "hasAnyOf", ["m1", "m2"]))).toEqual(["a", "b"]);
    expect(filter(rows, f("multi", "hasAllOf", ["m1", "m2"]))).toEqual(["a"]);
    expect(filter(rows, f("multi", "hasNoneOf", ["m1"]))).toEqual(["b", "c", "d"]);
    expect(filter(rows, f("multi", "isEmpty"))).toEqual(["c", "d"]);
    expect(filter(rows, f("multi", "isNotEmpty"))).toEqual(["a", "b"]);
  });
  it("ignores empty option lists", () => {
    expect(filter(rows, f("sel", "isAnyOf", []))).toHaveLength(4);
    expect(filter(rows, f("multi", "hasAllOf"))).toHaveLength(4);
  });
});

describe("filters: person", () => {
  const rows = [row("a", "", { who: ["42"] }), row("b", "", { who: ["7", "42"] }), row("c", "", { who: ["7"] }), row("d", "")];
  it("matches ids and the me token", () => {
    expect(filter(rows, f("who", "hasAnyOf", ["7"]))).toEqual(["b", "c"]);
    expect(filter(rows, f("who", "hasAnyOf", ["me"]))).toEqual(["a", "b"]);
    expect(filter(rows, f("who", "hasAnyOf", ["me", "7"]))).toEqual(["a", "b", "c"]);
    expect(filter(rows, f("who", "hasNoneOf", ["me"]))).toEqual(["c", "d"]);
    expect(filter(rows, f("who", "isEmpty"))).toEqual(["d"]);
    expect(filter(rows, f("who", "isNotEmpty"))).toEqual(["a", "b", "c"]);
  });
  it("me matches nothing when signed out", () => {
    const out = (op: string) =>
      queryRows(rows, properties, { filters: [f("who", op, ["me"])], sorts: [] }, { ...ctx, userId: null }).map((r) => r.id);
    expect(out("hasAnyOf")).toEqual([]);
    expect(out("hasNoneOf")).toEqual(["a", "b", "c", "d"]);
  });
});

describe("filters: date", () => {
  const rows = [
    row("a", "", { due: "2026-06-14" }),
    row("b", "", { due: "2026-06-15" }),
    row("c", "", { due: "2026-06-16" }),
    row("d", "", { due: "June 15" }),
    row("e", ""),
  ];
  it("compares dates", () => {
    expect(filter(rows, f("due", "is", "2026-06-15"))).toEqual(["b"]);
    expect(filter(rows, f("due", "before", "2026-06-15"))).toEqual(["a"]);
    expect(filter(rows, f("due", "after", "2026-06-15"))).toEqual(["c"]);
    expect(filter(rows, f("due", "onOrBefore", "2026-06-15"))).toEqual(["a", "b"]);
    expect(filter(rows, f("due", "onOrAfter", "2026-06-15"))).toEqual(["b", "c"]);
    expect(filter(rows, f("due", "isEmpty"))).toEqual(["d", "e"]);
    expect(filter(rows, f("due", "isNotEmpty"))).toEqual(["a", "b", "c"]);
  });
  it("resolves the today token", () => {
    expect(filter(rows, f("due", "is", "today"))).toEqual(["b"]);
    expect(filter(rows, f("due", "before", "today"))).toEqual(["a"]);
  });
  it("ignores an incomplete or malformed date", () => {
    expect(filter(rows, f("due", "is"))).toHaveLength(5);
    expect(filter(rows, f("due", "is", "soon"))).toHaveLength(5);
  });
});

describe("filters: checkbox", () => {
  const rows = [row("a", "", { chk: true }), row("b", "", { chk: false }), row("c", "")];
  it("treats missing as unchecked", () => {
    expect(filter(rows, f("chk", "isChecked"))).toEqual(["a"]);
    expect(filter(rows, f("chk", "isUnchecked"))).toEqual(["b", "c"]);
  });
});

describe("filters: ignored conditions", () => {
  const rows = [row("a", "x", { text: "t" }), row("b", "y")];
  it("ignores unknown properties, unknown ops and ops of another type", () => {
    expect(filter(rows, f("deleted", "contains", "zzz"))).toEqual(["a", "b"]);
    expect(filter(rows, f("text", "futureOp", "zzz"))).toEqual(["a", "b"]);
    expect(filter(rows, f("text", "gt", 3))).toEqual(["a", "b"]);
    expect(filter(rows, f("title", "isChecked"))).toEqual(["a", "b"]);
  });
  it("ignores missing or empty values", () => {
    expect(filter(rows, f("text", "contains"))).toEqual(["a", "b"]);
    expect(filter(rows, f("text", "contains", ""))).toEqual(["a", "b"]);
    expect(filter(rows, f("title", "is", 5))).toEqual(["a", "b"]);
  });
  it("an ignored condition does not hide the working ones", () => {
    expect(filter(rows, f("text", "contains"), f("title", "is", "y"))).toEqual(["b"]);
  });
});

describe("sorting", () => {
  it("keeps rank order with no sorts, ties by id, and does not mutate", () => {
    const rows = [row("b", "", {}, "n"), row("a", "", {}, "n"), row("c", "", {}, "m")];
    const copy = [...rows];
    expect(sort(rows)).toEqual(["c", "a", "b"]);
    expect(rows).toEqual(copy);
  });
  it("sorts text naturally and case-insensitively", () => {
    const rows = [row("a", "item10"), row("b", "Item2"), row("c", "apple")];
    expect(sort(rows, { propertyId: "title", direction: "asc" })).toEqual(["c", "b", "a"]);
    expect(sort(rows, { propertyId: "title", direction: "desc" })).toEqual(["a", "b", "c"]);
  });
  it("puts empty values last in both directions", () => {
    const rows = [row("a", "", { num: 2 }), row("b", ""), row("c", "", { num: 1 }), row("d", "", { num: "x" })];
    expect(sort(rows, { propertyId: "num", direction: "asc" })).toEqual(["c", "a", "b", "d"]);
    expect(sort(rows, { propertyId: "num", direction: "desc" })).toEqual(["a", "c", "b", "d"]);
    const titles = [row("a", "b"), row("b", ""), row("c", "a")];
    expect(sort(titles, { propertyId: "title", direction: "desc" })).toEqual(["a", "c", "b"]);
  });
  it("sorts select and status by option order", () => {
    const rows = [row("a", "", { stat: "done" }), row("b", "", { stat: "todo" }), row("c", "", { stat: "doing" }), row("d", "")];
    expect(sort(rows, { propertyId: "stat", direction: "asc" })).toEqual(["b", "c", "a", "d"]);
    expect(sort(rows, { propertyId: "stat", direction: "desc" })).toEqual(["a", "c", "b", "d"]);
  });
  it("sorts multiSelect by its lowest option, dates by string, checkbox false first, person by first id", () => {
    const multi = [row("a", "", { multi: ["m3", "m2"] }), row("b", "", { multi: ["m1", "m3"] })];
    expect(sort(multi, { propertyId: "multi", direction: "asc" })).toEqual(["b", "a"]);
    const dates = [row("a", "", { due: "2026-02-01" }), row("b", "", { due: "2026-01-01" })];
    expect(sort(dates, { propertyId: "due", direction: "asc" })).toEqual(["b", "a"]);
    const checks = [row("a", "", { chk: true }), row("b", "")];
    expect(sort(checks, { propertyId: "chk", direction: "asc" })).toEqual(["b", "a"]);
    expect(sort(checks, { propertyId: "chk", direction: "desc" })).toEqual(["a", "b"]);
    const people = [row("a", "", { who: ["9"] }), row("b", "", { who: ["10", "1"] })];
    expect(sort(people, { propertyId: "who", direction: "asc" })).toEqual(["a", "b"]);
  });
  it("applies several keys in order and skips missing properties", () => {
    const rows = [
      row("a", "", { sel: "s2", num: 1 }),
      row("b", "", { sel: "s1", num: 2 }),
      row("c", "", { sel: "s1", num: 1 }),
    ];
    expect(
      sort(rows, { propertyId: "gone", direction: "desc" }, { propertyId: "sel", direction: "asc" }, { propertyId: "num", direction: "desc" }),
    ).toEqual(["b", "c", "a"]);
  });
  it("sorts the filtered result", () => {
    const rows = [row("a", "", { num: 3 }), row("b", "", { num: 1 }), row("c", "", { num: 2 })];
    const result = queryRows(rows, properties, { filters: [f("num", "gt", 1)], sorts: [{ propertyId: "num", direction: "asc" }] }, ctx);
    expect(result.map((r) => r.id)).toEqual(["c", "a"]);
  });
});

describe("filterOps", () => {
  it("lists operators per type", () => {
    expect(filterOps("title").map((o) => o.op)).toEqual(["contains", "notContains", "is", "isNot", "isEmpty", "isNotEmpty"]);
    expect(filterOps("checkbox").every((o) => !o.needsValue)).toBe(true);
    expect(filterOps("date").find((o) => o.op === "onOrBefore")?.label).toBe("is on or before");
    expect(filterOps("select").find((o) => o.op === "isAnyOf")?.needsValue).toBe(true);
    expect(filterOps("number").find((o) => o.op === "isEmpty")?.needsValue).toBe(false);
  });
});
