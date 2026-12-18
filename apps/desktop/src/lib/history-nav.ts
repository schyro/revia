import { useSyncExternalStore } from "react";
import { useRouter, type RouterHistory } from "@tanstack/react-router";

/*
 * Back and forward through the app's history. The router knows whether it can go back but
 * not whether it can go forward, so the furthest entry reached is tracked here.
 */

const isMac = /mac/i.test(navigator.platform);

let tracked: RouterHistory | null = null;
let furthest = 0;

/** Starts tracking `history`; call it early, so that no navigation is missed. */
export function trackHistory(history: RouterHistory): void {
  if (tracked === history) return;
  tracked = history;
  furthest = history.location.state.__TSR_index;
  history.subscribe(({ action }) => {
    const index = history.location.state.__TSR_index;
    // A new entry drops everything that was ahead of it.
    furthest = action.type === "PUSH" ? index : Math.max(furthest, index);
  });
}

export function useHistoryNavigation() {
  const { history } = useRouter();
  trackHistory(history);
  const canGoBack = useSyncExternalStore(history.subscribe, () => history.canGoBack());
  const canGoForward = useSyncExternalStore(history.subscribe, () => history.location.state.__TSR_index < furthest);
  return { canGoBack, canGoForward, back: () => history.back(), forward: () => history.forward() };
}

/**
 * The history step a key press asks for: Alt+Left/Right or Mod+[ / Mod+]. Brackets are read
 * by physical key, because layouts such as Turkish only type them with AltGr.
 */
export function historyStepOf(event: KeyboardEvent): "back" | "forward" | null {
  if (event.isComposing || event.shiftKey) return null;
  if (event.altKey) {
    if (event.ctrlKey || event.metaKey) return null;
    // On macOS, Option+Arrow moves by word in text fields.
    if (isMac && event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]")) return null;
    return event.key === "ArrowLeft" ? "back" : event.key === "ArrowRight" ? "forward" : null;
  }
  // Something else, such as the whiteboard's layer order, may already have used the brackets.
  if (!(isMac ? event.metaKey : event.ctrlKey) || event.defaultPrevented) return null;
  return event.code === "BracketLeft" ? "back" : event.code === "BracketRight" ? "forward" : null;
}

/** The history step of a mouse's extra side buttons. */
export function historyStepOfButton(button: number): "back" | "forward" | null {
  return button === 3 ? "back" : button === 4 ? "forward" : null;
}
