import { describe, expect, it, vi } from "vitest";
import type { PageMeta } from "@revia/core";

vi.mock("./search-index", () => ({ indexScope: () => "scope" }));
vi.mock("./search-store", () => ({ indexSearch: async () => [] }));

import { searchPages } from "./search";

const page = (id: string, extra: Partial<PageMeta> = {}): PageMeta => ({
  id,
  title: `Report ${id}`,
  parentId: null,
  rank: "a",
  kind: "page",
  createdAt: 0,
  createdBy: "u",
  archived: false,
  ...extra,
});

const pages = [
  page("live"),
  page("folder", { folder: true, archived: true }),
  page("child", { parentId: "folder" }),
  page("grandchild", { parentId: "child" }),
  page("trashed", { archived: true, deletedAt: 5 }),
  page("trashedChild", { parentId: "trashed" }),
];

describe("searchPages and the Archive", () => {
  it("hides the whole archived subtree by default", async () => {
    const found = await searchPages("report", pages);
    expect(found.map((r) => r.page.id)).toEqual(["live"]);
  });

  it("includes the archived subtree, but never the Trash, when asked", async () => {
    const found = await searchPages("report", pages, { includeArchived: true });
    expect(found.map((r) => r.page.id).sort()).toEqual(["child", "folder", "grandchild", "live"]);
  });
});
