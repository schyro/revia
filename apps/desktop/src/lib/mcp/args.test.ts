import { describe, expect, test } from "vitest";
import { checkArgs, type JsonSchema } from "./args";

const schema: JsonSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    limit: { type: "number" },
    done: { type: "boolean" },
    values: { type: "object" },
    kind: { type: "string", enum: ["a", "b"] },
    parent: { type: ["string", "null"] },
    rows: {
      type: "array",
      items: { type: "object", properties: { title: { type: "string" } }, required: ["title"], additionalProperties: false },
    },
  },
  required: ["id"],
  additionalProperties: false,
};
const check = (input: Record<string, unknown>) => checkArgs("tool", schema, input);

describe("MCP arguments", () => {
  test("converts what agents commonly send in the wrong form", () => {
    expect(check({ id: 7, limit: "20", done: "true", values: '{"Status":"Done"}', rows: '[{"title":"One"}]' })).toEqual({
      id: "7",
      limit: 20,
      done: true,
      values: { Status: "Done" },
      rows: [{ title: "One" }],
    });
    expect(check({ id: "x", rows: { title: "One" } }).rows).toEqual([{ title: "One" }]);
  });

  test("null leaves an argument out, unless null means something", () => {
    expect(check({ id: "x", limit: null, parent: null })).toEqual({ id: "x", parent: null });
  });

  test("refuses unknown, missing and unfitting arguments with a helpful message", () => {
    expect(() => check({ id: "x", titel: "y" })).toThrow(/Unknown argument "titel" in tool\. It takes: id \(required\), limit/);
    expect(() => check({})).toThrow(/"id" missing/);
    expect(() => check({ id: "x", limit: "many" })).toThrow(/"limit" must be a number/);
    expect(() => check({ id: "x", kind: "c" })).toThrow(/one of: a, b/);
    expect(() => check({ id: "x", rows: [{ title: "One" }, { name: "Two" }] })).toThrow(/Unknown argument "name" in rows\[1\]/);
  });
});
