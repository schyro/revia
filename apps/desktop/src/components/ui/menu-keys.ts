import type { KeyboardEvent, PointerEvent } from "react";
import { isTypeaheadKey, typeaheadMatch, type Typeahead } from "./typeahead";

/*
 * Keyboard support for the rows of a Popover (`data-menu-row`), read from the DOM like the tree
 * in Tree.tsx, so rows need no shared state. Popovers also hold text fields, pickers and colour
 * grids: without rows nothing here acts, and keys that belong to another control are left alone.
 */

const ROW = "[data-menu-row]";
const MENU = "[data-menu]";
/** On a popover while the keyboard moves through it; its rows then ignore the resting pointer. */
const KEYS_ATTRIBUTE = "data-menu-keys";
const MOVE_KEYS = new Set(["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"]);

/** Rows of `menu` itself, in document order, without those of an open submenu. */
export function menuRows(menu: Element): HTMLElement[] {
  return Array.from(menu.querySelectorAll<HTMLElement>(ROW)).filter(
    (row) => row.closest(MENU) === menu && !(row as HTMLButtonElement).disabled,
  );
}

/** A one-line text field without a list of its own, where Up and Down do nothing useful. */
export function isPlainTextInput(target: EventTarget | null): target is HTMLInputElement {
  return (
    target instanceof HTMLInputElement &&
    (target.type === "text" || target.type === "search") &&
    !target.hasAttribute("list") &&
    !target.hasAttribute("aria-haspopup") &&
    !target.hasAttribute("aria-expanded") &&
    (target.getAttribute("role") ?? "searchbox") === "searchbox"
  );
}

const isAfter = (a: Node, b: Node) => (b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

/**
 * The row above (-1) or below (1) `current`, wrapping around. Rows laid out side by side (the
 * grid of property types) count as one line, and the move keeps the column.
 */
function verticalNeighbour(rows: HTMLElement[], current: HTMLElement, step: 1 | -1): HTMLElement {
  const index = rows.indexOf(current);
  const wrapped = rows[(index + step + rows.length) % rows.length]!;
  const from = current.getBoundingClientRect();
  if (from.height === 0) return wrapped;
  const others = (step === 1 ? rows.slice(index + 1) : rows.slice(0, index).reverse())
    .map((row) => ({ row, rect: row.getBoundingClientRect() }))
    .filter(({ rect }) => Math.abs(rect.top - from.top) > from.height / 2);
  const line = others[0];
  if (!line) return step === 1 ? rows[0]! : rows[rows.length - 1]!;
  const distance = (rect: DOMRect) => Math.abs(rect.left - from.left);
  return others
    .filter(({ rect }) => Math.abs(rect.top - line.rect.top) <= from.height / 2)
    .reduce((best, other) => (distance(other.rect) < distance(best.rect) ? other : best)).row;
}

/** The row next to `current` on the same line, if rows are laid out side by side. */
function sideNeighbour(rows: HTMLElement[], current: HTMLElement, step: 1 | -1): HTMLElement | null {
  const next = rows[rows.indexOf(current) + step];
  if (!next) return null;
  const from = current.getBoundingClientRect();
  const rect = next.getBoundingClientRect();
  return from.height > 0 && Math.abs(rect.top - from.top) <= from.height / 2 && rect.left !== from.left ? next : null;
}

/** The row's own words, without the key hint at its end. */
function labelOf(row: HTMLElement): string {
  const label = row.getAttribute("aria-label");
  if (label !== null) return label;
  return Array.from(row.childNodes)
    .filter((node) => node.nodeName !== "KBD")
    .map((node) => node.textContent ?? "")
    .join("");
}

/** Moves the focus for a key pressed on a row or in another control of the same popover. */
export function onMenuKeyDown(event: KeyboardEvent<HTMLElement>, typeahead: Typeahead): void {
  const target = event.target;
  // React also bubbles keys here from popovers opened inside this one; those handle their own.
  if (!(target instanceof HTMLElement) || !event.currentTarget.contains(target)) return;
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
  const menu = target.closest(MENU) ?? event.currentTarget.querySelector(MENU);
  const rows = menu ? menuRows(menu) : [];
  if (!menu || rows.length === 0) return;

  // What is behind the menu (a whiteboard, a table) must not act on the same key.
  const used = () => {
    event.preventDefault();
    event.stopPropagation();
  };
  const go = (next: HTMLElement) => {
    used();
    if (MOVE_KEYS.has(event.key)) event.currentTarget.toggleAttribute(KEYS_ATTRIBUTE, true);
    next.focus();
  };

  if (!rows.includes(target)) {
    if (event.shiftKey || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    const down = event.key === "ArrowDown";
    const field = isPlainTextInput(target);
    // Fields, selects and pickers keep their keys; a button beside the rows has no use for them.
    if (field ? !down : !(target instanceof HTMLButtonElement || target === event.currentTarget)) return;
    const near = down ? rows.find((row) => isAfter(row, target)) : rows.filter((row) => isAfter(target, row)).pop();
    return go(near ?? (down ? rows[0]! : rows[rows.length - 1]!));
  }

  if (isTypeaheadKey(typeahead, event.key)) {
    const match = typeaheadMatch(typeahead, event.key, rows.map(labelOf), rows.indexOf(target));
    return match < 0 ? used() : go(rows[match]!);
  }
  if (event.shiftKey) return;
  switch (event.key) {
    case "ArrowDown":
      return go(verticalNeighbour(rows, target, 1));
    case "ArrowUp": {
      if (target === rows[0]) {
        const field = Array.from(menu.querySelectorAll("input"))
          .filter((input) => input.closest(MENU) === menu && isPlainTextInput(input) && !input.disabled && isAfter(target, input))
          .pop();
        if (field) return go(field);
      }
      return go(verticalNeighbour(rows, target, -1));
    }
    case "Home":
      return go(rows[0]!);
    case "End":
      return go(rows[rows.length - 1]!);
    case "ArrowLeft":
    case "ArrowRight": {
      const side = sideNeighbour(rows, target, event.key === "ArrowRight" ? 1 : -1);
      if (side) go(side);
      return;
    }
    case "Enter":
    case " ":
      // The button's own click does the work. A key still held from opening the menu must not press it.
      if (event.repeat) event.preventDefault();
      event.stopPropagation();
  }
}

/**
 * Lets the focus follow the pointer while it is on a row, so the keyboard continues from the row
 * under the pointer and only one row is highlighted. A focus anywhere else stays where it is.
 * `last` remembers the pointer's place between calls.
 */
export function onMenuPointerMove(event: PointerEvent<HTMLElement>, last: { x?: number; y?: number }): void {
  const root = event.currentTarget;
  const target = event.target;
  if (!(target instanceof Element) || !root.contains(target) || event.pointerType === "touch") return;
  // Browsers also send a move when something scrolls or opens under a resting pointer.
  const moved = last.x !== undefined && (last.x !== event.clientX || last.y !== event.clientY);
  last.x = event.clientX;
  last.y = event.clientY;
  if (!moved) return;
  root.removeAttribute(KEYS_ATTRIBUTE);
  const row = target.closest<HTMLElement>(ROW);
  const focused = document.activeElement;
  if (!row || !root.contains(row) || row === focused || !focused?.matches(ROW) || !root.contains(focused)) return;
  const menu = row.closest(MENU);
  // On its way to a submenu opened by hover the pointer may cross other rows (see safePolygon).
  const submenuOpen = menu && menuRows(menu).some((other) => other !== row && other.getAttribute("aria-expanded") === "true");
  if (submenuOpen && focused.closest(MENU) === menu) return;
  row.focus({ preventScroll: true });
}
