// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from "vitest";
import type { PageMeta } from "@revia/core";

const KEY = "revia:page-previews:s";
const page = (id: string, title = "", more: Partial<PageMeta> = {}) => ({ id, title, kind: "page", ...more }) as PageMeta;
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "null") as { lines: Record<string, string>; backfilled: boolean } | null;

/** The module as after an app start. */
async function load() {
  vi.resetModules();
  return import("./page-previews");
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  return () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  };
});

test("takes the first line with text and shortens it", async () => {
  const { firstLine } = await load();
  expect(firstLine("\n  \n Hello   world \nmore")).toBe("Hello world");
  expect(firstLine("  \n ")).toBe("");
  expect([...firstLine("😀".repeat(500))]).toHaveLength(120);
});

test("stores lines of untitled pages only, and reads them back", async () => {
  const first = await load();
  first.prunePreviews("s", [page("a"), page("b", "Titled"), page("w", "", { whiteboard: true }), page("d", "", { kind: "database" })]);
  for (const id of ["a", "b", "w", "d"]) first.notePageText("s", id, `text ${id}`);
  vi.runAllTimers();
  expect(stored()?.lines).toEqual({ a: "text a" });
  const second = await load();
  expect(second.pagePreview("s", "a")).toBe("text a");
  expect(second.pagePreview("other", "a")).toBeUndefined();
});

test("drops a line when the page gets a title or loses its text", async () => {
  const previews = await load();
  previews.prunePreviews("s", [page("a"), page("b")]);
  previews.notePageText("s", "a", "one");
  previews.notePageText("s", "b", "two");
  vi.runAllTimers();
  previews.prunePreviews("s", [page("a", "Title"), page("b")]);
  previews.notePageText("s", "b", "");
  vi.runAllTimers();
  expect(stored()?.lines).toEqual({});
  expect(previews.pagePreview("s", "b")).toBeUndefined();
  // Without its title the page shows its line again at once.
  expect(previews.pagePreview("s", "a")).toBe("one");
});

test("keeps stored lines while the pages have not loaded, and caps them", async () => {
  localStorage.setItem(KEY, JSON.stringify({ lines: { a: "one", bad: 5 }, backfilled: true }));
  const previews = await load();
  previews.prunePreviews("s", []);
  vi.runAllTimers();
  expect(stored()?.lines).toEqual({ a: "one" });
  const many = Array.from({ length: 400 }, (_, i) => page(`p${i}`));
  previews.prunePreviews("s", many);
  for (const { id } of many) previews.notePageText("s", id, id);
  vi.runAllTimers();
  expect(Object.keys(stored()!.lines)).toHaveLength(300);
  expect(stored()!.lines.p399).toBe("p399");
});

test("asks once for untitled pages that were indexed earlier", async () => {
  const previews = await load();
  const pages = [page("a"), page("b", "Titled")];
  expect(previews.previewBackfill("s", pages).map((p) => p.id)).toEqual(["a"]);
  previews.previewsBackfilled("s");
  vi.runAllTimers();
  expect((await load()).previewBackfill("s", pages)).toEqual([]);
});

test("never throws when storage is blocked or broken", async () => {
  localStorage.setItem(KEY, "{broken");
  const previews = await load();
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  previews.prunePreviews("s", [page("a")]);
  previews.notePageText("s", "a", "one");
  expect(() => vi.runAllTimers()).not.toThrow();
  expect(previews.pagePreview("s", "a")).toBe("one");
});
