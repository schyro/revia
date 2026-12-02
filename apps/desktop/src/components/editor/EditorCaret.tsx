import { useEffect, useRef, type RefObject } from "react";
import type { BlockNoteEditor } from "@blocknote/core";

type EditorView = BlockNoteEditor["prosemirrorView"];

/** Gap between the end of the previous glyph and the caret, in CSS pixels. */
const CARET_GAP_PX = 1;

type Props = {
  /** Returns the editor's ProseMirror view, or undefined before it mounts. */
  getView: () => EditorView | undefined;
  /** The positioned element the caret is drawn in. */
  containerRef: RefObject<HTMLElement | null>;
};

/**
 * Draws the editor caret instead of the browser.
 *
 * The native caret sits flush against the right edge of the previous glyph and
 * cannot be offset, so with Inter it touches letters like "t". The native caret
 * is hidden in CSS and this bar is drawn a little to the right of the caret
 * position. It shows only for a collapsed text selection in a focused editor.
 */
export function EditorCaret({ getView, containerRef }: Props) {
  const caretRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;

    const update = () => {
      frame = 0;
      const caret = caretRef.current;
      const container = containerRef.current;
      const view = getView();
      if (!caret || !container) return;
      const sel = view?.state.selection;
      if (
        !view ||
        !sel ||
        !view.hasFocus() ||
        !sel.empty ||
        !("$cursor" in sel) ||
        !sel.$cursor
      ) {
        caret.style.display = "none";
        return;
      }
      let coords: { left: number; top: number; bottom: number };
      try {
        coords = view.coordsAtPos(sel.head);
      } catch {
        caret.style.display = "none";
        return;
      }
      const box = container.getBoundingClientRect();
      caret.style.display = "block";
      // Snap to a device pixel so the 1px bar stays crisp.
      const dpr = window.devicePixelRatio || 1;
      const x = Math.round((coords.left + CARET_GAP_PX) * dpr) / dpr - box.left;
      caret.style.transform = `translate(${x}px, ${coords.top - box.top}px)`;
      caret.style.height = `${coords.bottom - coords.top}px`;
      // Restart the blink so the caret stays solid while it moves.
      caret.style.animation = "none";
      void caret.offsetWidth;
      caret.style.animation = "";
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    const root = containerRef.current;
    document.addEventListener("selectionchange", schedule);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    root?.addEventListener("focusin", schedule);
    root?.addEventListener("focusout", schedule);
    root?.addEventListener("input", schedule);
    root?.addEventListener("keyup", schedule);
    // Remote edits and layout changes above the caret move it without a selection change.
    const observer = new MutationObserver(schedule);
    if (root)
      observer.observe(root, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    schedule();

    return () => {
      if (frame) cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      root?.removeEventListener("focusin", schedule);
      root?.removeEventListener("focusout", schedule);
      root?.removeEventListener("input", schedule);
      root?.removeEventListener("keyup", schedule);
      observer.disconnect();
    };
  }, [getView, containerRef]);

  return <div ref={caretRef} className="revia-caret" aria-hidden="true" />;
}
