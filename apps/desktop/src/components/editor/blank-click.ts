import type { MouseEvent, RefObject } from "react";
import type { EditorHandle } from "../Editor";

/** Mouse-downs on these keep their own behavior: controls, the editor text and floating editor UI. */
const IGNORE_SELECTOR = [
  "a",
  "button",
  "input",
  "textarea",
  "select",
  "label",
  "[contenteditable]",
  "[tabindex]",
  "[role='button']",
  "[role='dialog']",
  "[role='menu']",
  "[role='listbox']",
  "[role='toolbar']",
  "[data-floating-ui-focusable]",
  "[class*='mantine-']",
].join(",");

/**
 * Focuses the editor, caret at the end, on a mouse-down in the blank space of a page body: the
 * area from the top of the editor downwards, including the side margins and below the last block.
 * Attach it to the element that covers that area.
 */
export function focusEditorOnBlankClick(
  event: MouseEvent<HTMLElement>,
  editorArea: HTMLElement | null,
  editorRef: RefObject<EditorHandle | null>,
) {
  const area = event.currentTarget;
  const target = event.target;
  if (event.button !== 0 || event.shiftKey || !editorArea || !editorRef.current) return;
  // Events from portals bubble through React but are not inside the area.
  if (!(target instanceof Element) || !area.contains(target)) return;
  const ignored = target.closest(IGNORE_SELECTOR);
  if (ignored && area.contains(ignored)) return;
  // A press on the area's own scrollbar.
  if (target === area && event.nativeEvent.offsetX >= area.clientWidth) return;
  if (event.clientY < editorArea.getBoundingClientRect().top) return;
  // Keep the browser from moving focus and selection after the editor has taken them.
  event.preventDefault();
  editorRef.current.focusEnd();
}
