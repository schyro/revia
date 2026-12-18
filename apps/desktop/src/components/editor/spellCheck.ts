import { createExtension } from "@blocknote/core";
import { Plugin } from "prosemirror-state";
import { useAppearance } from "../../lib/appearance";

/**
 * Sets `spellcheck` on the editor's contenteditable from the "Spell check" setting.
 * It goes through ProseMirror so a change applies to open editors without recreating
 * them, which would lose their undo history.
 */
export const spellCheck = createExtension({
  key: "spellCheck",
  prosemirrorPlugins: [
    new Plugin({
      props: {
        attributes: (): Record<string, string> => ({ spellcheck: String(useAppearance.getState().spellCheck) }),
      },
      view(view) {
        const unsubscribe = useAppearance.subscribe((state, previous) => {
          // Re-reads `attributes` above.
          if (state.spellCheck !== previous.spellCheck) view.setProps({});
        });
        return { destroy: unsubscribe };
      },
    }),
  ],
});
