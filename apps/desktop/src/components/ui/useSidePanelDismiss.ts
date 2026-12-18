import { useEffect, type RefObject } from "react";
import { useClosablePanel } from "../../lib/panel-stack";

/**
 * Pointer-downs on these never close a side panel: floating menus, BlockNote UI, dialogs,
 * the title bar, window controls and toasts.
 */
const KEEP_OPEN_SELECTOR = [
  "[data-floating-ui-portal]",
  ".bn-container",
  "[class*='mantine-']",
  "[role='dialog']",
  "[role='menu']",
  "[role='listbox']",
  "[data-tauri-drag-region]",
  "[data-window-controls]",
  "[data-toaster]",
].join(",");

/**
 * Closes a side panel on Escape, Mod+W or a pointer-down outside it. `openerSelector` matches the
 * elements that open or toggle this panel; their own click handler decides what happens.
 */
export function useSidePanelDismiss(panelRef: RefObject<HTMLElement | null>, onClose: () => void, openerSelector: string) {
  useClosablePanel(true, onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Escape closes an open popover first; only close the panel when none is open.
      if (e.key === "Escape" && !document.querySelector("[data-floating-ui-portal] > *")) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Element) || !target.isConnected) return;
      if (panelRef.current?.contains(target)) return;
      // Popovers, pickers and BlockNote menus, toolbars and dialogs render in portals outside the panel.
      if (target.closest(`${KEEP_OPEN_SELECTOR},${openerSelector}`)) return;
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [panelRef, onClose, openerSelector]);
}
