// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { MenuItem, Popover, Submenu } from "./Popover";

let root: Root;
const clicked = vi.fn();
const behind = vi.fn();
const focused = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.firstChild?.textContent;
const row = (label: string) => [...document.querySelectorAll<HTMLElement>("[data-menu-row]")].find((r) => r.textContent!.startsWith(label))!;
const isOpen = () => document.querySelector("[data-menu][data-state=open]") !== null;

/** Presses a key on the focused element; returns whether its default action was prevented. */
async function press(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  await act(async () => void document.activeElement!.dispatchEvent(event));
  return event.defaultPrevented;
}

async function show(children: ReactNode) {
  await act(async () =>
    root.render(
      <div onKeyDown={behind}>
        <Popover trigger={(props) => <button {...props} id="trigger" />}>{() => children}</Popover>
      </div>,
    ),
  );
  await act(async () => document.getElementById("trigger")!.click());
  // floating-ui focuses the first control in the next frame.
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))));
}

const item = (label: string) => <MenuItem onClick={() => clicked(label)}>{label}</MenuItem>;
const submenu = (
  <>
    {item("Open")}
    <Submenu label="Status">
      {item("Todo")}
      {item("Done")}
    </Submenu>
    {item("Trash")}
  </>
);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  clicked.mockClear();
  behind.mockClear();
  document.body.innerHTML = "<main></main>";
  root = createRoot(document.querySelector("main")!);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

test("arrows, Home and End walk the rows and wrap, unseen by what is behind the menu", async () => {
  await show(<>{item("One")}{item("Two")}{item("Three")}</>);
  expect(focused()).toBe("One");
  await press("ArrowDown");
  expect(focused()).toBe("Two");
  await press("End");
  expect(focused()).toBe("Three");
  await press("ArrowDown");
  expect(focused()).toBe("One");
  await press("ArrowUp");
  expect(focused()).toBe("Three");
  await press("Home");
  expect(focused()).toBe("One");
  expect(behind).not.toHaveBeenCalled();
});

test("letters jump to a row, also Turkish ones", async () => {
  await show(<>{item("Kopyala")}{item("İçe aktar")}{item("Şablon")}{item("Sil")}</>);
  await press("i");
  expect(focused()).toBe("İçe aktar");
  await press("ç");
  expect(focused()).toBe("İçe aktar");
  await new Promise((resolve) => setTimeout(resolve, 520));
  await press("ş");
  expect(focused()).toBe("Şablon");
  await press("s");
  expect(focused()).toBe("Sil");
  expect(await press("a", { ctrlKey: true })).toBe(false);
});

test("Enter and Space stay with the row's own click, except while held down", async () => {
  await show(<>{item("One")}</>);
  expect(await press("Enter")).toBe(false);
  expect(await press(" ")).toBe(false);
  expect(await press("Enter", { repeat: true })).toBe(true);
  expect(behind.mock.calls.length).toBe(0);
});

test.each(["ArrowRight", "Enter", " "])("%j opens a submenu on its first row", async (key) => {
  await show(submenu);
  await press("ArrowDown");
  expect(focused()).toBe("Status");
  await press(key);
  expect(focused()).toBe("Todo");
  await press("ArrowDown");
  await press("ArrowDown");
  expect(focused()).toBe("Todo");
});

test.each(["ArrowLeft", "Escape"])("%s closes only the submenu", async (key) => {
  await show(submenu);
  await press("ArrowDown");
  await press("ArrowRight");
  await press(key);
  expect(focused()).toBe("Status");
  expect(row("Status").getAttribute("aria-expanded")).toBe("false");
  expect(isOpen()).toBe(true);
  await press("Escape");
  expect(isOpen()).toBe(false);
});

test("moving on in the parent menu closes a submenu", async () => {
  await show(submenu);
  await press("ArrowDown");
  await press("ArrowRight");
  await act(async () => row("Trash").focus());
  expect(row("Status").getAttribute("aria-expanded")).toBe("false");
  expect(focused()).toBe("Trash");
});

test("a text field hands Down to the rows after it and gets Up back", async () => {
  await show(
    <>
      <input aria-label="name" />
      {item("One")}
      {item("Two")}
    </>,
  );
  expect(focused()).toBe("name");
  for (const key of ["ArrowUp", "Home", "End", "o", "ArrowLeft"]) {
    expect(await press(key)).toBe(false);
    expect(focused()).toBe("name");
  }
  await press("ArrowDown");
  expect(focused()).toBe("One");
  await press("ArrowUp");
  expect(focused()).toBe("name");
});

test("other fields and handled keys are left alone", async () => {
  await show(
    <>
      <input aria-label="own" onKeyDown={(event) => event.preventDefault()} />
      <input aria-label="date" type="date" />
      <input aria-label="number" type="number" />
      <textarea aria-label="area" />
      <select aria-label="select" />
      {item("One")}
    </>,
  );
  for (const label of ["own", "date", "number", "area", "select"]) {
    await act(async () => document.querySelector<HTMLElement>(`[aria-label=${label}]`)!.focus());
    expect(await press("ArrowDown")).toBe(label === "own");
    expect(focused()).toBe(label);
  }
});

test("a popover without rows keeps every key, also inside a menu", async () => {
  await show(
    <>
      {item("One")}
      {item("Two")}
      <Popover trigger={(props) => <button {...props} id="inner" />}>{() => <button aria-label="swatch" />}</Popover>
    </>,
  );
  await act(async () => document.getElementById("inner")!.click());
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))));
  expect(focused()).toBe("swatch");
  expect(await press("ArrowDown")).toBe(false);
  expect(focused()).toBe("swatch");
});

test("the focus follows the pointer between rows, but never out of a field", async () => {
  await show(
    <>
      <input aria-label="name" />
      {item("One")}
      {item("Two")}
    </>,
  );
  const move = (label: string, clientX: number) =>
    act(async () => void row(label).dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX })));
  await move("Two", 1);
  await move("Two", 2);
  expect(focused()).toBe("name");
  await press("ArrowDown");
  expect(document.querySelector("[data-menu-keys]")).not.toBeNull();
  // The same place again is the browser's own event, not the user's.
  await move("Two", 2);
  expect(focused()).toBe("One");
  await move("Two", 3);
  expect(focused()).toBe("Two");
  expect(document.querySelector("[data-menu-keys]")).toBeNull();
});
