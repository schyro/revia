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

function onKeyDown(event: KeyboardEvent<HTMLUListElement>) {
  const item = event.target as HTMLElement;
  // Keys typed in a rename input or pressed on a button inside a row keep their own meaning.
  if (item.getAttribute("role") !== "treeitem" || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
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
  }
}

/** The root of a tree of `role="treeitem"` rows; nested lists are `role="group"` lists. */
export function Tree({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);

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
    <ul ref={ref} role="tree" aria-label={label} onKeyDown={onKeyDown} className={className}>
      {children}
    </ul>
  );
}
