import { describe, expect, test } from "vitest";
import type { PropertyDefinition } from "@revia/core";
import { ToolError } from "./protocol";
import { findProperty, isDone, matchesCondition, toReadableValue, toStoredValue } from "./values";

const status: PropertyDefinition = {
  id: "p-status",
  name: "Status",
  type: "status",
  rank: "a",
  options: [
    { id: "o-todo", name: "Todo", color: "gray", rank: "a" },
    { id: "o-done", name: "Done", color: "green", rank: "b", complete: true },
  ],
};
const tags: PropertyDefinition = {
  id: "p-tags",
  name: "Tags",
  type: "multiSelect",
  rank: "b",
  options: [
    { id: "o-ui", name: "UI", color: "blue" },
    { id: "o-api", name: "API", color: "red" },
  ],
};
const assignee: PropertyDefinition = { id: "p-who", name: "Assignee", type: "person", rank: "c" };
const due: PropertyDefinition = { id: "p-due", name: "Due", type: "date", rank: "d" };
const people = [
  { id: "1", login: "ada" },
  { id: "2", login: "linus" },
];

describe("MCP values", () => {
  test("finds properties by id or name, case-insensitive", () => {
    expect(findProperty([status, tags], "status").id).toBe("p-status");
    expect(findProperty([status, tags], "p-tags").id).toBe("p-tags");
    expect(() => findProperty([status], "Priority")).toThrow(ToolError);
  });

  test("converts input to stored values", () => {
    expect(toStoredValue(status, "done", people, null)).toBe("o-done");
    expect(toStoredValue(tags, ["UI", "api", "UI"], people, null)).toEqual(["o-ui", "o-api"]);
    expect(toStoredValue(assignee, ["@ada", "me"], people, "2")).toEqual(["1", "2"]);
    expect(toStoredValue(due, "2026-12-31", people, null)).toBe("2026-12-31");
    expect(toStoredValue(status, null, people, null)).toBeUndefined();
    expect(() => toStoredValue(status, "Later", people, null)).toThrow(/Options: "Todo", "Done"/);
    expect(() => toStoredValue(due, "31.12.2026", people, null)).toThrow(ToolError);
    expect(() => toStoredValue(assignee, "me", people, null)).toThrow(ToolError);
  });

  test("reads values with names", () => {
    expect(toReadableValue(status, "o-todo", people)).toBe("Todo");
    expect(toReadableValue(tags, ["o-api"], people)).toEqual(["API"]);
    expect(toReadableValue(assignee, ["2", "9"], people)).toEqual(["linus", "9"]);
    expect(toReadableValue(status, "gone", people)).toBeNull();
  });

  test("done follows complete status options", () => {
    expect(isDone([status], { "p-status": "o-done" })).toBe(true);
    expect(isDone([status], { "p-status": "o-todo" })).toBe(false);
    expect(isDone([tags], {})).toBeNull();
    const unmarked = { ...status, options: status.options!.map(({ complete: _, ...o }) => o) };
    expect(isDone([unmarked], { "p-status": "o-done" })).toBeNull();
  });

  test("matches conditions", () => {
    expect(matchesCondition(status, "o-todo", ["Todo", "Done"], people, null)).toBe(true);
    expect(matchesCondition(status, "o-todo", "Done", people, null)).toBe(false);
    expect(matchesCondition(status, undefined, null, people, null)).toBe(true);
    expect(matchesCondition(tags, ["o-ui", "o-api"], "API", people, null)).toBe(true);
    expect(matchesCondition(assignee, ["1"], "me", people, "1")).toBe(true);
  });
});
