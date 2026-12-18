import { describe, expect, it } from "vitest";
import { findInDoc, findInText, matchAtOrAfter } from "./find-matches";

/** A doc of text blocks; a string is a text node, a number an inline node of that size. */
function docOf(...blocks: (string | number)[][]) {
  return {
    descendants(callback: Parameters<Parameters<typeof findInDoc>[0]["descendants"]>[0]) {
      let pos = 0;
      for (const parts of blocks) {
        const children = parts.map((part) =>
          typeof part === "string"
            ? { isText: true, text: part, nodeSize: part.length }
            : { isText: false, nodeSize: part },
        );
        const nodeSize = 2 + children.reduce((sum, child) => sum + child.nodeSize, 0);
        const leaf = (child: (typeof children)[number]) => ({ ...child, isTextblock: false, forEach: () => {} });
        callback(
          {
            isTextblock: true,
            isText: false,
            nodeSize,
            forEach: (visit) => children.forEach((child) => visit(leaf(child), 0)),
          },
          pos,
        );
        pos += nodeSize;
      }
    },
  };
}

describe("findInText", () => {
  it("ignores case", () => {
    expect(findInText("Plan the PLAN", "plan")).toEqual([
      { from: 0, to: 4 },
      { from: 9, to: 13 },
    ]);
  });

  it("finds nothing for an empty query", () => {
    expect(findInText("abc", "")).toEqual([]);
  });

  it("treats the query as plain text", () => {
    expect(findInText("a.b (c) axb", "a.b (")).toEqual([{ from: 0, to: 5 }]);
  });

  it("does not overlap matches", () => {
    expect(findInText("aaaa", "aa")).toEqual([
      { from: 0, to: 2 },
      { from: 2, to: 4 },
    ]);
  });

  it("keeps offsets around the dotted capital I", () => {
    expect(findInText("İİ istanbul", "istanbul")).toEqual([{ from: 3, to: 11 }]);
    expect(findInText("İstanbul", "istan")).toEqual([{ from: 0, to: 5 }]);
  });
});

describe("findInDoc", () => {
  it("returns document positions across blocks", () => {
    expect(findInDoc(docOf(["one two"], ["two"]), "two")).toEqual([
      { from: 5, to: 8 },
      { from: 10, to: 13 },
    ]);
  });

  it("matches across marked text nodes", () => {
    expect(findInDoc(docOf(["hel", "lo"]), "hello")).toEqual([{ from: 1, to: 6 }]);
  });

  it("does not match across blocks or inline nodes, and counts their size", () => {
    expect(findInDoc(docOf(["ab"], ["cd"]), "bc")).toEqual([]);
    expect(findInDoc(docOf(["ab", 1, "cd"]), "bc")).toEqual([]);
    expect(findInDoc(docOf(["ab", 1, "cd"]), "cd")).toEqual([{ from: 4, to: 6 }]);
  });
});

describe("matchAtOrAfter", () => {
  const matches = [
    { from: 2, to: 3 },
    { from: 8, to: 9 },
  ];

  it("picks the next match and wraps", () => {
    expect(matchAtOrAfter(matches, 0)).toBe(0);
    expect(matchAtOrAfter(matches, 3)).toBe(1);
    expect(matchAtOrAfter(matches, 9)).toBe(0);
    expect(matchAtOrAfter([], 0)).toBe(-1);
  });
});
