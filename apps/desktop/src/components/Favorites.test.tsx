// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createPage, observePages, readPages } from "@revia/core";

const navigate = vi.hoisted(() => {
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
  return vi.fn();
});
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate, useParams: () => ({}), Link: () => null }));
// jsdom has no Web Animations; an exit then ends at once.
vi.mock("../lib/motion", async (original) => ({
  ...(await original<typeof import("../lib/motion")>()),
  exitItem: (_id: string, commit: () => void) => commit(),
}));
// The store behind usePages() follows an opened workspace, which needs disk; follow the plain doc instead.
vi.mock("../lib/workspace", async (original) => {
  const actual = await original<typeof import("../lib/workspace")>();
  const { useReducer, useEffect } = await import("react");
  return {
    ...actual,
    usePages: () => {
      const [, update] = useReducer((n: number) => n + 1, 0);
      useEffect(() => observePages(actual.workspaceDoc, update), []);
      return readPages(actual.workspaceDoc);
    },
  };
});

const { FavoritesSection } = await import("./Sidebar");
const workspace = await import("../lib/workspace");
const { toggleFavoritePage } = await import("../lib/favorites");
const { databaseScope, TREE_SCOPE, undoIn } = await import("../lib/undo");

let root: Root;
let ids: Record<string, string>;
const rows = () => [...document.querySelectorAll<HTMLElement>("[role=treeitem]")];
const labels = () => rows().map((row) => row.getAttribute("aria-label"));
const titleOf = (id: string) => readPages(workspace.workspaceDoc).find((page) => page.id === id)!.title;
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 60))));
const press = (key: string, init: KeyboardEventInit = {}) =>
  act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  localStorage.clear();
  const doc = workspace.workspaceDoc;
  const add = (title: string, parentId: string | null = null, kind: "page" | "database" = "page") =>
    createPage(doc, { title, parentId, kind, createdBy: "u" });
  const board = add("Board", null, "database");
  ids = { board, a: add("A"), b: add("B"), row: add("Row", board) };
  for (const id of [ids.a!, ids.b!, ids.row!]) toggleFavoritePage(id);
  document.body.innerHTML = "<main></main>";
  root = createRoot(document.querySelector("main")!);
  await act(async () => root.render(<FavoritesSection />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  workspace.workspaceDoc.getMap("pages").clear();
  vi.unstubAllGlobals();
});

test("Alt+Down and a drag reorder the favorites", async () => {
  expect(labels()).toEqual(["A", "B", "Row"]);
  rows()[0]!.focus();
  await press("ArrowDown", { altKey: true });
  expect(labels()).toEqual(["B", "A", "Row"]);
  expect(document.activeElement).toBe(rows()[1]);

  const data = new Map<string, string>();
  const dataTransfer = {
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
    get types() {
      return [...data.keys()];
    },
  };
  const drag = (type: string, row: HTMLElement, clientY = 0) =>
    act(async () => void row.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientY }), { dataTransfer })));
  await drag("dragstart", rows()[2]!);
  await drag("dragover", rows()[0]!, -1);
  expect(document.querySelectorAll(".m-drop-line")).toHaveLength(1);
  await drag("drop", rows()[0]!, -1);
  expect(labels()).toEqual(["Row", "B", "A"]);
  expect(document.querySelectorAll(".m-drop-line")).toHaveLength(0);

  // A page dragged from the tree is not taken.
  data.clear();
  data.set("application/x-revia-page", ids.a!);
  await drag("dragover", rows()[0]!);
  await drag("drop", rows()[0]!);
  expect(labels()).toEqual(["Row", "B", "A"]);
});

test("the menu opens from the keyboard and renames in place; a row's rename is in its database's history", async () => {
  rows()[2]!.focus();
  await press("F10", { shiftKey: true });
  await settle();
  expect(document.activeElement?.hasAttribute("data-menu-row")).toBe(true);
  await act(async () => (document.activeElement as HTMLElement).click());
  await settle();
  const input = document.activeElement as HTMLInputElement;
  expect([input.tagName, input.value]).toEqual(["INPUT", "Row"]);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Renamed");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("Enter");
  expect(titleOf(ids.row!)).toBe("Renamed");
  expect(undoIn([TREE_SCOPE], "undo")).toBe(false);
  expect(undoIn([databaseScope(ids.board!)], "undo")).toBe(true);
  expect(titleOf(ids.row!)).toBe("Row");
  expect(navigate).not.toHaveBeenCalled();
});

test("Delete moves the page to the Trash", async () => {
  rows()[0]!.focus();
  await press("Delete");
  expect(readPages(workspace.workspaceDoc).find((page) => page.id === ids.a)!.deletedAt).toBeTypeOf("number");
  expect(document.activeElement).toBe(rows().find((row) => row.getAttribute("aria-label") === "B"));
});
