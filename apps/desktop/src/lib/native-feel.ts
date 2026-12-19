/**
 * Removes browser-only behaviors (context menu, reload/print/zoom shortcuts,
 * file-drop navigation, middle-click new windows) so the webview feels like a
 * native desktop app. Handlers only call preventDefault, never stopPropagation,
 * so app-level shortcuts keep working.
 * Release builds also turn the shortcuts off in WebView2 (browserAcceleratorKeys in
 * tauri.conf.json); the list here covers dev builds and the browser.
 */

const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

function elementOf(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target;
  if (target instanceof Node) return target.parentElement;
  return null;
}

function isEditable(target: EventTarget | null): boolean {
  return elementOf(target)?.closest(EDITABLE) != null;
}

function isInsideEditor(target: EventTarget | null): boolean {
  return elementOf(target)?.closest(".revia-editor") != null;
}

function isBlockedShortcut(event: KeyboardEvent): boolean {
  const key = event.key.toLowerCase();
  const mod = event.ctrlKey || event.metaKey;

  // Reload, caret browsing, find-next.
  if (event.key === "F5" || event.key === "F3" || event.key === "F7") return true;

  // DevTools stay available in dev builds only.
  if (!import.meta.env.DEV) {
    if (event.key === "F12") return true;
    if (mod && event.shiftKey && (key === "i" || key === "j" || key === "c")) return true;
  }

  // History navigation.
  if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) return true;

  if (!mod || event.altKey) return false;

  // Reload (R), print (P), view source (U), save page (S), find (F, G),
  // downloads (J), history (H).
  if (["r", "p", "u", "s", "f", "g", "j", "h"].includes(key)) return true;

  // Browser zoom: Ctrl +, -, 0, =. In the desktop app these keys change the app scale
  // instead (app-scale.ts).
  return ["+", "-", "=", "0", "_"].includes(event.key);
}

export function installNativeFeel(): void {
  window.addEventListener("contextmenu", (event) => {
    if (!isEditable(event.target)) event.preventDefault();
  });

  // Bubble phase: the editor sees Ctrl+U (underline), Ctrl+Shift+S (strike) and the like
  // first. Blocking them while capturing made ProseMirror skip them, because it ignores
  // default-prevented keys. The browser's own action still runs only after dispatch ends.
  window.addEventListener("keydown", (event) => {
    if (isBlockedShortcut(event)) event.preventDefault();
  });

  window.addEventListener(
    "wheel",
    (event) => {
      if (event.ctrlKey) event.preventDefault();
    },
    { passive: false },
  );

  // Dropping a file or link on the window would navigate away. Only handle
  // external drops; page-tree, dnd-kit and editor drags carry other types.
  const isExternalDrop = (event: DragEvent): boolean => {
    const types = event.dataTransfer?.types;
    if (!types) return false;
    if (!Array.from(types).some((t) => t === "Files" || t === "text/uri-list")) return false;
    return !isInsideEditor(event.target);
  };
  window.addEventListener("dragover", (event) => {
    if (isExternalDrop(event)) event.preventDefault();
  });
  window.addEventListener("drop", (event) => {
    if (isExternalDrop(event)) event.preventDefault();
  });

  // Middle-click on a link would open a new window.
  window.addEventListener("auxclick", (event) => {
    if (event.button === 1 && elementOf(event.target)?.closest("a") != null) event.preventDefault();
  });
}
