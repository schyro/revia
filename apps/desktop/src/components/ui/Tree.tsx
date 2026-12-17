import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { setExpanded } from "../../lib/tree-expanded";

/*
 * Keyboard support for the sidebar's trees (WAI-ARIA tree view pattern). Rows are plain
 * `role="treeitem"` elements rendered by their owners; this component adds the root, a single
 * roving tab stop and the arrow-key navigation by reading the DOM, so rows need no shared state.
 * A row opts into expand/collapse by carrying `aria-expanded` and `data-tree-id`.
 */

/** Tree items that are on screen, in document order; rows of a collapsing group do not count. */
function visibleItems(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[role="treeitem"]')).filter((item) => {
    const closing = item.closest('[data-state="closing"]');
    return !(closing && root.contains(closing));
  });
}

/** Keeps exactly one visible item tabbable: the one last focused, else the selected one, else the first. */
function normalizeTabStop(root: HTMLElement, preferred?: HTMLElement) {
  const items = visibleItems(root);
  if (items.length === 0) return;
  const stop =
    (preferred && items.includes(preferred) ? preferred : undefined) ??
    items.find((item) => item.getAttribute("tabindex") === "0") ??
    items.find((item) => item.getAttribute("aria-selected") === "true") ??
    items[0]!;
  for (const item of items) {
    const value = item === stop ? "0" : "-1";
    if (item.getAttribute("tabindex") !== value) item.setAttribute("tabindex", value);
  }
}

function parentItem(item: HTMLElement, root: HTMLElement): HTMLElement | null {
  const parent = item.closest("li")?.parentElement?.closest("li");
  const row = parent?.querySelector<HTMLElement>(':scope > [role="treeitem"]');
  return row && root.contains(row) ? row : null;
}

/** Events a row can listen for on its `role="treeitem"` element; the tree dispatches them for F2, Delete and the menu keys. */
export const TREE_RENAME_EVENT = "tree-rename";
export const TREE_DELETE_EVENT = "tree-delete";
export const TREE_MENU_EVENT = "tree-menu";

const TYPEAHEAD_RESET_MS = 500;

function labelOf(item: HTMLElement): string {
  return (item.getAttribute("aria-label") ?? item.textContent ?? "").trim().toLowerCase();
}

function onKeyDown(event: KeyboardEvent<HTMLUListElement>, typeahead: { text: string; at: number }) {
  const item = event.target as HTMLElement;
  // Keys typed in a rename input or pressed on a button inside a row keep their own meaning.
  if (item.getAttribute("role") !== "treeitem" || event.ctrlKey || event.metaKey || event.altKey) return;
  const fire = (name: string) => {
    event.preventDefault();
    item.dispatchEvent(new CustomEvent(name));
  };
  if ((event.key === "F10" && event.shiftKey) || (event.key === "ContextMenu" && !event.shiftKey)) return fire(TREE_MENU_EVENT);
  if (event.shiftKey) {
    if (event.key !== "ContextMenu") typeaheadKey(event, typeahead);
    return;
  }
  const root = event.currentTarget;
  const items = visibleItems(root);
  const index = items.indexOf(item);
  if (index < 0) return;
  const id = item.dataset.treeId;
  const go = (target: HTMLElement | null | undefined) => {
    event.preventDefault();
    target?.focus();
  };

  switch (event.key) {
    case "F2":
      return fire(TREE_RENAME_EVENT);
    case "Delete": {
      // Focus moves to the nearest row outside this one (and its sub-pages) before the row goes away.
      const li = item.closest("li");
      const after = items.slice(index + 1).find((other) => !li?.contains(other));
      const neighbour = after ?? items[index - 1];
      fire(TREE_DELETE_EVENT);
      neighbour?.focus();
      return;
    }
    case "ArrowDown":
      return go(items[index + 1]);
    case "ArrowUp":
      return go(items[index - 1]);
    case "Home":
      return go(items[0]);
    case "End":
      return go(items[items.length - 1]);
    case "ArrowRight": {
      const expanded = item.getAttribute("aria-expanded");
      if (expanded === "false" && id) {
        event.preventDefault();
        setExpanded(id, true);
      } else if (expanded === "true") {
        const next = items[index + 1];
        go(next && item.closest("li")?.contains(next) ? next : undefined);
      }
      return;
    }
    case "ArrowLeft": {
      if (item.getAttribute("aria-expanded") === "true" && id) {
        event.preventDefault();
        setExpanded(id, false);
      } else {
        go(parentItem(item, root));
      }
      return;
    }
    case "Enter":
    case " ":
      // The row's click handler opens the page or toggles the folder.
      event.preventDefault();
      item.click();
      return;
    default:
      typeaheadKey(event, typeahead);
  }
}

/** Jumps to the next visible row whose label starts with the typed prefix, wrapping around. */
function typeaheadKey(event: KeyboardEvent<HTMLUListElement>, state: { text: string; at: number }) {
  const key = event.key;
  if (key.length !== 1 || (key === " " && state.text === "")) return;
  const root = event.currentTarget;
  const items = visibleItems(root);
  const current = items.indexOf(event.target as HTMLElement);
  if (current < 0) return;
  const now = Date.now();
  if (now - state.at > TYPEAHEAD_RESET_MS) state.text = "";
  state.at = now;
  state.text += key.toLowerCase();
  event.preventDefault();
  // A repeated single letter cycles through rows; a longer prefix may keep the current row.
  const start = state.text.length === 1 || [...state.text].every((c) => c === state.text[0]) ? current + 1 : current;
  const prefix = state.text.length > 1 && [...state.text].every((c) => c === state.text[0]) ? state.text[0]! : state.text;
  for (let step = 0; step < items.length; step++) {
    const candidate = items[(start + step) % items.length]!;
    if (labelOf(candidate).startsWith(prefix)) {
      candidate.focus();
      return;
    }
  }
}

/** The root of a tree of `role="treeitem"` rows; nested lists are `role="group"` lists. */
export function Tree({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  const typeahead = useRef({ text: "", at: 0 });

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    normalizeTabStop(root);
    const observer = new MutationObserver(() => normalizeTabStop(root));
    observer.observe(root, { childList: true, subtree: true });
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as HTMLElement;
      if (target.getAttribute("role") === "treeitem") normalizeTabStop(root, target);
    };
    root.addEventListener("focusin", onFocusIn);
    return () => {
      observer.disconnect();
      root.removeEventListener("focusin", onFocusIn);
    };
  }, []);

  return (
    <ul ref={ref} role="tree" aria-label={label} onKeyDown={(event) => onKeyDown(event, typeahead.current)} className={className}>
      {children}
    </ul>
  );
}
