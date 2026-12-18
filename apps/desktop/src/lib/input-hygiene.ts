/*
 * Turns off spellcheck and autofill on the app's inputs and textareas. They hold names,
 * values, filters and URLs, not prose, and WebView2 would underline them in red and offer
 * autofill dropdowns. Prose is written in the BlockNote editor, a contenteditable that
 * this leaves alone (see components/editor/spellCheck.ts).
 *
 * Attributes are set on focus, before the browser starts checking or suggesting. A field
 * that declares its own `spellCheck` or `autoComplete` keeps it.
 */

function onFocusIn(event: FocusEvent): void {
  const field = event.target;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
  if (!field.hasAttribute("spellcheck")) field.setAttribute("spellcheck", "false");
  if (!field.hasAttribute("autocomplete")) field.setAttribute("autocomplete", "off");
}

export function installInputHygiene(): void {
  document.addEventListener("focusin", onFocusIn, true);
}
