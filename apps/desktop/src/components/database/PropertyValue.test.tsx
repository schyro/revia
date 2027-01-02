// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as Y from "yjs";
import { addOption, addProperty, readProperties, readRows, setValue, type PropertyType } from "@revia/core";

const workspace = vi.hoisted(() => ({ doc: null as unknown as import("yjs").Doc }));
vi.mock("../../lib/docs", () => ({ acquireDoc: vi.fn(), syncTarget: () => null, useDoc: vi.fn() }));
vi.mock("../../lib/workspace", () => ({
  get workspaceDoc() {
    return workspace.doc;
  },
  usePages: vi.fn(),
}));
vi.mock("../../lib/session", () => ({ currentUserId: () => "local", useSession: () => null }));
vi.mock("../../lib/members", () => ({ useMembers: () => [], memberAvatar: vi.fn(), publishMember: vi.fn() }));
vi.mock("../SyncBadge", () => ({ Avatar: () => null }));

const { databaseScope, undoIn, useUndoShortcuts } = await import("../../lib/undo");
const { useDatabaseState } = await import("../../lib/database");
const { ValueEditor } = await import("./PropertyValue");

let root: Root;
let doc: Y.Doc;
let property: string;
const value = () => readRows(doc).get("row")?.values[property];
const options = () => readProperties(doc)[0]!.options!.map((o) => o.name);
const undo = () => act(async () => void undoIn([databaseScope("db")], "undo"));

function Cell() {
  const state = useDatabaseState(doc);
  const current = state?.properties[0];
  useUndoShortcuts(() => [databaseScope("db")]);
  return current ? <ValueEditor databaseId="db" doc={doc} property={current} rowId="row" raw={state.rows.get("row")?.values[current.id]} /> : null;
}

async function show(type: PropertyType, names: string[] = []) {
  property = addProperty(doc, { name: "P", type });
  const ids = names.map((name) => addOption(doc, property, { name }));
  await act(async () => root.render(<Cell />));
  return ids;
}

const input = () => document.querySelector<HTMLInputElement>("input")!;
async function type(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), text);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function press(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  await act(async () => void input().dispatchEvent(event));
  return event.defaultPrevented;
}
const open = () => act(async () => document.querySelector<HTMLElement>("main button")!.click());
const active = () => document.getElementById(input().getAttribute("aria-activedescendant") ?? "")?.textContent ?? null;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  document.body.innerHTML = "<main></main>";
  root = createRoot(document.querySelector("main")!);
  workspace.doc = new Y.Doc();
  doc = new Y.Doc();
});

afterEach(async () => {
  await act(async () => root.unmount());
  // Also ends the undo history.
  doc.destroy();
  vi.unstubAllGlobals();
});

test("typing in a text field is one undo step", async () => {
  await show("text");
  expect(input().hasAttribute("data-app-undo")).toBe(true);
  await type("a");
  await type("ab");
  expect(value()).toBe("ab");
  await undo();
  expect(value()).toBeUndefined();
});

test("creating an option and picking it is one undo step", async () => {
  await show("multiSelect", ["Red"]);
  await open();
  await type("Blue");
  await press("Enter");
  expect(options()).toEqual(["Red", "Blue"]);
  expect(value()).toHaveLength(1);
  await undo();
  expect(options()).toEqual(["Red"]);
  expect(value()).toBeUndefined();
});

test("arrow keys move through the options and the create row, wrapping", async () => {
  const [, green] = await show("select", ["Red", "Green", "Blue"]);
  setValue(doc, "row", property, green);
  await open();
  expect(active()).toBe("Green");
  await press("ArrowDown");
  expect(active()).toBe("Blue");
  await press("ArrowDown");
  expect(active()).toBe("Red");
  expect(await press("ArrowUp")).toBe(true);
  expect(active()).toBe("Blue");
  await type("re");
  expect(active()).toBe("Red");
  await press("ArrowUp");
  expect(active()).toContain("Create");
  await press("ArrowUp");
  expect(active()).toBe("Green");
  await type("green");
  expect(active()).toBe("Green");
  await type("");
  expect(active()).toBe("Green");
  await press("ArrowUp");
  await press("Enter");
  expect(value()).toBe(readProperties(doc)[0]!.options![0]!.id);
});

test("Backspace in the empty search removes the last option of a multi-select only", async () => {
  const [red, green] = await show("multiSelect", ["Red", "Green"]);
  setValue(doc, "row", property, [red, green]);
  await open();
  await type("x");
  expect(await press("Backspace")).toBe(false);
  await type("");
  await press("Backspace", { repeat: true });
  expect(value()).toEqual([red, green]);
  await press("Backspace");
  expect(value()).toEqual([red]);
});

test("Backspace leaves a single select alone", async () => {
  const [red] = await show("select", ["Red"]);
  setValue(doc, "row", property, red);
  await open();
  await press("Backspace");
  expect(value()).toBe(red);
});

test("Enter on the selected option of a single select keeps it and closes", async () => {
  const [red] = await show("select", ["Red", "Green"]);
  setValue(doc, "row", property, red);
  await open();
  await press("Enter");
  expect(value()).toBe(red);
  expect(document.querySelector("main button")!.getAttribute("aria-expanded")).toBe("false");
});

test("Ctrl+Z in the open list takes back a created option, and a deleted one", async () => {
  await show("multiSelect", ["Red"]);
  await open();
  await type("Blue");
  // The field's own undo while it holds search text.
  expect(await press("z", { ctrlKey: true })).toBe(false);
  await press("Enter");
  expect(options()).toEqual(["Red", "Blue"]);
  expect(await press("z", { ctrlKey: true })).toBe(true);
  expect(options()).toEqual(["Red"]);
  expect(value()).toBeUndefined();

  await act(async () => document.querySelector<HTMLElement>("[role=option] button")!.click());
  expect(options()).toEqual([]);
  await press("z", { ctrlKey: true });
  expect(options()).toEqual(["Red"]);
});

test("Ctrl+Z works while a tooltip shows, but not behind another menu", async () => {
  const [red] = await show("select", ["Red"]);
  await open();
  await press("Enter");
  expect(value()).toBe(red);
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 200))));
  const portal = document.body.appendChild(document.createElement("div"));
  portal.setAttribute("data-floating-ui-portal", "");
  const key = () => act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true })));
  portal.innerHTML = "<div><div data-menu></div></div>";
  await key();
  expect(value()).toBe(red);
  portal.innerHTML = '<div><div role="tooltip"></div></div>';
  await key();
  expect(value()).toBeUndefined();
});
