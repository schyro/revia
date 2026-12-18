import { useEffect, useRef } from "react";
import { matchesAction } from "./actions";

/*
 * The panels that are open (dialogs, the quick switcher, side panels such as the row preview),
 * in the order they opened, so Mod+W can close the topmost one.
 */

type Entry = { close: () => void };
const stack: Entry[] = [];

/** Registers an open panel; `close` is read when it is called, so it may change on every render. */
export function useClosablePanel(open: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const entry: Entry = { close: () => latest.current() };
    stack.push(entry);
    return () => {
      const index = stack.lastIndexOf(entry);
      if (index >= 0) stack.splice(index, 1);
    };
  }, [open]);
}

/** Closes the panel that opened last; false when none is open. */
export function closeTopPanel(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.close();
  return true;
}

/** Mod+W closes the topmost panel. Mount once, above everything that can open a panel. */
export function usePanelShortcuts(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!matchesAction(event, "panel.closeTop")) return;
      // Also when nothing is open: the webview must not close the window or tab instead.
      event.preventDefault();
      closeTopPanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
