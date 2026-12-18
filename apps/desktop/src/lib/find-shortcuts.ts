import { useEffect, useRef } from "react";

/**
 * Keys for find in page: Mod+F opens it; F3 and Mod+G go to the next match, with Shift to
 * the previous one (Mod is Ctrl, or Cmd on macOS). native-feel.ts cancels the webview's
 * own find for these keys.
 */

export type FindAction = "open" | "next" | "previous";

type KeyStroke = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "isComposing">;

export function findActionOf(event: KeyStroke, isMac: boolean): FindAction | null {
  if (event.isComposing || event.altKey) return null;
  const mod = isMac ? event.metaKey : event.ctrlKey;
  if (event.key === "F3") return mod ? null : event.shiftKey ? "previous" : "next";
  if (!mod) return null;
  // Layouts without Latin letters report another character; fall back to the physical key.
  const typed = event.key.toLowerCase();
  const key = /^[a-z]$/.test(typed) ? typed : /^Key([A-Z])$/.exec(event.code)?.[1]?.toLowerCase();
  if (key === "g") return event.shiftKey ? "previous" : "next";
  // Mod+Shift+F is the Favorites shortcut.
  return key === "f" && !event.shiftKey ? "open" : null;
}

/** Returns false to leave the action to a handler mounted earlier. */
type Handler = (action: FindAction) => boolean;

const handlers: Handler[] = [];

function onKey(event: KeyboardEvent) {
  const action = findActionOf(event, /mac/i.test(navigator.platform));
  // An open dialog is in front of everything that can be searched.
  if (!action || document.querySelector(".m-dialog")) return;
  for (let i = handlers.length - 1; i >= 0; i--) {
    if (handlers[i]!(action)) {
      event.preventDefault();
      return;
    }
  }
}

/** Registers a searchable surface while it is mounted; the latest one is asked first. */
export function useFindShortcuts(handler: Handler): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const own: Handler = (action) => latest.current(action);
    if (handlers.length === 0) window.addEventListener("keydown", onKey);
    handlers.push(own);
    return () => {
      handlers.splice(handlers.indexOf(own), 1);
      if (handlers.length === 0) window.removeEventListener("keydown", onKey);
    };
  }, []);
}
