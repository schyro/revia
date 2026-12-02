import { describe, expect, it } from "vitest";
import { rankBetween, sortByRank } from "./order";

describe("rankBetween", () => {
  it("produces keys that sort between their neighbours", () => {
    const first = rankBetween(null, null);
    const last = rankBetween(first, null);
    const middle = rankBetween(first, last);
    expect(first < middle && middle < last).toBe(true);
  });

  it("does not throw when neighbours share a key", () => {
    const key = rankBetween(null, null);
    expect(rankBetween(key, key) > key).toBe(true);
  });
});

describe("sortByRank", () => {
  it("orders by rank, then by id for equal ranks", () => {
    const sorted = sortByRank([
      { id: "b", rank: "a1" },
      { id: "c", rank: "a0" },
      { id: "a", rank: "a1" },
    ]);
    expect(sorted.map((item) => item.id)).toEqual(["c", "a", "b"]);
  });
});
