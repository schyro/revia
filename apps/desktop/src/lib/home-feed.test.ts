import { describe, expect, it } from "vitest";
import type { PageMeta } from "@revia/core";
import { dayLabel, groupByDay, recentPages, teamEdits } from "./home-feed";

const page = (id: string, extra: Partial<PageMeta> = {}): PageMeta => ({
  id,
  title: id,
  parentId: null,
  rank: "a",
  kind: "page",
  createdAt: 0,
  createdBy: "u",
  archived: false,
  ...extra,
});

describe("teamEdits", () => {
  it("lists other people's latest changes, newest first, with the parent", () => {
    const pages = [
      page("board", { kind: "database" }),
      page("mine", { updatedAt: 50, updatedBy: "me" }),
      page("old", { updatedAt: 60 }),
      page("a", { updatedAt: 10, updatedBy: "7" }),
      page("card", { parentId: "board", updatedAt: 30, updatedBy: "8" }),
      page("gone", { updatedAt: 40, updatedBy: "7", archived: true }),
      page("folder", { folder: true, updatedAt: 45, updatedBy: "7" }),
    ];
    const edits = teamEdits(pages, "me", 10);
    expect(edits.map((e) => [e.page.id, e.by, e.parent?.id ?? null])).toEqual([
      ["card", "8", "board"],
      ["a", "7", null],
    ]);
    expect(teamEdits(pages, "me", 1)).toHaveLength(1);
  });
});

describe("recentPages", () => {
  it("keeps visit order and drops pages that cannot be opened", () => {
    const pages = [page("a"), page("b", { archived: true }), page("c")];
    const visits = [
      { id: "c", at: 3 },
      { id: "b", at: 2 },
      { id: "missing", at: 1 },
      { id: "a", at: null },
    ];
    expect(recentPages(pages, visits, 5).map((r) => [r.page.id, r.at])).toEqual([
      ["c", 3],
      ["a", null],
    ]);
  });
});

describe("dayLabel and groupByDay", () => {
  const now = new Date(2026, 11, 3, 15, 0).getTime();
  const at = (day: number, hour = 10) => new Date(2026, 11, day, hour).getTime();

  it("names recent days", () => {
    expect(dayLabel(at(3, 1), now)).toBe("Today");
    expect(dayLabel(at(2, 23), now)).toBe("Yesterday");
    expect(dayLabel(new Date(2026, 10, 28, 10).getTime(), now)).toBe("Saturday");
    expect(dayLabel(new Date(2026, 10, 20).getTime(), now)).toBe("Nov 20");
  });

  it("groups consecutive items by day", () => {
    const groups = groupByDay([{ at: at(3, 12) }, { at: at(3, 9) }, { at: at(2) }], now);
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([
      ["Today", 2],
      ["Yesterday", 1],
    ]);
  });
});
