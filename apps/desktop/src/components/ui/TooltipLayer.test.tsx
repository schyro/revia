// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TooltipLayer } from "./TooltipLayer";

let root: Root;
const shown = () => document.querySelector("[role=tooltip]")?.textContent ?? null;
const element = (id: string) => document.getElementById(id)!;

function pointer(type: string, target: Element, init: PointerEventInit = {}) {
  act(() => void target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: "mouse", relatedTarget: document.body, ...init })));
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.useFakeTimers();
  document.body.innerHTML = `<main></main>
    <button id="a" data-tooltip="Back" data-tooltip-keys="Alt+Left"><svg id="icon"></svg></button>
    <button id="b" data-tooltip="Forward"></button>
    <button id="same" data-tooltip="Restore">Restore</button>`;
  root = createRoot(document.querySelector("main")!);
  await act(async () => root.render(<TooltipLayer />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("opens after a delay, with the key hint", async () => {
  pointer("pointerover", element("icon"));
  await wait(400);
  expect(shown()).toBeNull();
  await wait(200);
  expect(shown()).toBe("BackAlt+Left");
});

test("moves to a neighbour at once", async () => {
  pointer("pointerover", element("a"));
  await wait(600);
  pointer("pointerover", element("b"));
  await wait(0);
  expect(shown()).toBe("Forward");
});

test("a press closes it until the pointer comes back", async () => {
  pointer("pointerover", element("a"));
  await wait(600);
  pointer("pointerdown", element("a"));
  pointer("pointerover", element("icon"));
  await wait(1000);
  expect(shown()).toBeNull();
  pointer("pointerover", document.body);
  pointer("pointerover", element("a"));
  await wait(600);
  expect(shown()).not.toBeNull();
});

test("stays away for touch, drags and text that is already visible", async () => {
  pointer("pointerover", element("a"), { pointerType: "touch" });
  await wait(600);
  expect(shown()).toBeNull();
  pointer("pointerover", element("a"), { buttons: 1 });
  await wait(600);
  expect(shown()).toBeNull();
  pointer("pointerover", element("same"));
  await wait(600);
  expect(shown()).toBeNull();
});

test("follows a changed text and closes when its element goes away", async () => {
  pointer("pointerover", element("b"));
  await wait(600);
  await act(async () => void (element("b").dataset.tooltip = "Next"));
  expect(shown()).toBe("Next");
  await act(async () => element("b").remove());
  expect(shown()).toBeNull();
});
