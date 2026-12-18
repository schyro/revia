import { createExtension } from "@blocknote/core";
import { Plugin } from "prosemirror-state";
import { getLocale } from "../../lib/i18n";

const LIST_BLOCKS = new Set(["bulletListItem", "numberedListItem", "checkListItem", "toggleListItem"]);

/**
 * Capitalizes the first letter typed into an empty list item. Only typed text
 * reaches `handleTextInput`, so pasted content is left as it is.
 *
 * Casing follows the app's UI language, not the OS language, so `i` becomes `İ` only
 * when the app is in Turkish.
 */
export const capitalizeListItems = createExtension({
  key: "capitalizeListItems",
  prosemirrorPlugins: [
    new Plugin({
      props: {
        handleTextInput(view, from, to, text) {
          // Rewriting text during an IME composition would break it.
          if (view.composing || from !== to || !/^\p{Ll}$/u.test(text)) return false;
          const { parent } = view.state.doc.resolve(from);
          if (!LIST_BLOCKS.has(parent.type.name) || parent.content.size > 0) return false;
          const upper = text.toLocaleUpperCase(getLocale());
          // Skip letters without a single-character capital (such as ß).
          if (upper === text || upper.length !== text.length) return false;
          view.dispatch(view.state.tr.insertText(upper, from, to).scrollIntoView());
          return true;
        },
      },
    }),
  ],
});
