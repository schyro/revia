// @vitest-environment jsdom
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Tree, useTreeItemKeys } from "./Tree";

let root: Root;
const log = vi.fn();

function Item({ id, onMove }: { id: string; onMove?: (step: 1 | -1) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useTreeItemKeys(ref, { rename: () => log("rename", id), trash: () => log("trash", id), menu: () => log("menu", id), move: onMove });
  return (
    <li>
      <div ref={ref} role="treeitem" aria-label={id} />
    </li>
  );
}

function List({ movable }: { movable: boolean }) {
  const [ids, setIds] = useState(["a", "b", "c"]);
  const move = (id: string, step: 1 | -1) => {
    const next = ids.filter((other) => other !== id);
    next.splice(ids.indexOf(id) + step, 0, id);
    setIds(next);
  };
  return <Tree label="list">{ids.map((id) => <Item key={id} id={id} onMove={movable ? (step) => move(id, step) : undefined} />)}</Tree>;
}

const items = () => [...document.querySelectorAll<HTMLElement>("[role=treeitem]")];
const order = () => items().map((item) => item.getAttribute("aria-label")).join("");
async function press(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  await act(async () => void document.activeElement!.dispatchEvent(event));
  return event.defaultPrevented;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  log.mockClear();
  document.body.innerHTML = "<main></main>";
  root = createRoot(document.querySelector("main")!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

test("Alt+Up/Down move a row that can move, and it keeps the focus", async () => {
  await act(async () => root.render(<List movable />));
  items()[0]!.focus();
  expect(await press("ArrowDown", { altKey: true })).toBe(true);
  expect(order()).toBe("bac");
  expect(document.activeElement).toBe(items()[1]);
  await press("ArrowDown", { altKey: true });
  await press("ArrowUp", { altKey: true });
  expect(order()).toBe("bac");
  expect(document.activeElement).toBe(items()[1]);
});

test("Alt+Up/Down do nothing elsewhere", async () => {
  await act(async () => root.render(<List movable={false} />));
  items()[0]!.focus();
  expect(await press("ArrowDown", { altKey: true })).toBe(false);
  expect(order()).toBe("abc");
});

test("F2, Delete and the menu keys reach the focused row", async () => {
  await act(async () => root.render(<List movable={false} />));
  items()[1]!.focus();
  await press("F2");
  await press("F10", { shiftKey: true });
  await press("Delete");
  expect(log.mock.calls).toEqual([["rename", "b"], ["menu", "b"], ["trash", "b"]]);
  expect(document.activeElement).toBe(items()[2]);
});
