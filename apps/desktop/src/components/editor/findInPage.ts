import { createExtension, type BlockNoteEditor } from "@blocknote/core";
import { Plugin, PluginKey, TextSelection, type EditorState } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { findInDoc, matchAtOrAfter, type TextRange } from "./find-matches";

type FindState = { query: string; matches: TextRange[]; current: number; decorations: DecorationSet };
/** `anchor` is where a new query starts looking; `current` picks a match by index. */
type FindMeta = { query: string; anchor: number } | { current: number };

const key = new PluginKey<FindState>("findInPage");
const EMPTY: FindState = { query: "", matches: [], current: -1, decorations: DecorationSet.empty };

function stateOf(state: EditorState, query: string, matches: TextRange[], current: number): FindState {
  const decorations = matches.map(({ from, to }, index) =>
    Decoration.inline(from, to, { class: index === current ? "revia-find-match revia-find-current" : "revia-find-match" }),
  );
  return { query, matches, current, decorations: DecorationSet.create(state.doc, decorations) };
}

/**
 * Marks the matches of the find bar's query. Its transactions carry only meta, so they are
 * invisible to Yjs and to undo.
 */
export const findInPage = createExtension({
  key: "findInPage",
  prosemirrorPlugins: [
    new Plugin<FindState>({
      key,
      state: {
        init: () => EMPTY,
        apply(tr, value, _previous, state) {
          const meta = tr.getMeta(key) as FindMeta | undefined;
          if (meta && "query" in meta) {
            if (!meta.query) return EMPTY;
            const matches = findInDoc(state.doc, meta.query);
            return stateOf(state, meta.query, matches, matchAtOrAfter(matches, meta.anchor));
          }
          if (meta) return stateOf(state, value.query, value.matches, meta.current);
          if (!value.query || !tr.docChanged) return value;
          const matches = findInDoc(state.doc, value.query);
          // A remote change replaces the whole document in one step, so positions cannot be
          // mapped through it. The old position is close enough.
          const previous = value.matches[value.current];
          const current = matches.length === value.matches.length ? value.current : matchAtOrAfter(matches, previous?.from ?? 0);
          return stateOf(state, value.query, matches, current);
        },
      },
      props: {
        decorations: (state) => key.getState(state)?.decorations,
      },
    }),
  ],
});

/** Opens collapsed toggles around a match, which would otherwise be hidden. */
function expandAround(view: EditorView, element: Element) {
  const closed: HTMLElement[] = [];
  for (let group = element.closest(".bn-block-group"); group && view.dom.contains(group); group = group.parentElement?.closest(".bn-block-group") ?? null) {
    // A toggle's frame holds its button next to the slot with the title and the children.
    const button = group.parentElement?.parentElement?.querySelector<HTMLElement>(':scope > .bn-toggle-button[aria-expanded="false"]');
    if (button) closed.push(button);
  }
  // Outermost first.
  for (const button of closed.reverse()) button.click();
}

export type FindController = ReturnType<typeof createFindController>;

/** Drives the extension above for one mounted editor. */
export function createFindController(editor: BlockNoteEditor<any, any, any>) {
  const view = () => editor.prosemirrorView;
  const dispatch = (meta: FindMeta) => view().dispatch(view().state.tr.setMeta(key, meta));
  const read = () => key.getState(view().state) ?? EMPTY;
  const reveal = () => {
    const element = view().dom.querySelector(".revia-find-current");
    if (!element) return;
    expandAround(view(), element);
    element.scrollIntoView({ block: "center", inline: "nearest" });
  };

  return {
    /** The selected text, when it is something to search for. */
    selectedText(): string {
      // The selection outlives the focus; typing in the bar must not be replaced by it.
      if (!view().hasFocus()) return "";
      const { doc, selection } = view().state;
      const text = doc.textBetween(selection.from, selection.to, "\n");
      return text.includes("\n") ? "" : text;
    },
    /** Where a search starts: the start of the selection. */
    anchor: () => view().state.selection.from,
    search(query: string, anchor: number) {
      dispatch({ query, anchor });
      reveal();
    },
    step(delta: 1 | -1) {
      const { matches, current } = read();
      if (matches.length === 0) return;
      dispatch({ current: (current + delta + matches.length) % matches.length });
      reveal();
    },
    /** `count` matches, `current` counted from 1 (0 without matches). */
    status() {
      const { matches, current } = read();
      return { count: matches.length, current: current + 1 };
    },
    /** Calls `listener` after every editor transaction, including remote changes. */
    subscribe(listener: () => void): () => void {
      editor._tiptapEditor.on("transaction", listener);
      return () => {
        editor._tiptapEditor.off("transaction", listener);
      };
    },
    /** Removes the marks, leaves the caret after the current match and focuses the editor. */
    close() {
      const { matches, current } = read();
      const match = matches[current];
      const tr = view().state.tr.setMeta(key, { query: "", anchor: 0 } satisfies FindMeta);
      if (match) tr.setSelection(TextSelection.create(tr.doc, match.to));
      view().dispatch(tr);
      editor.focus();
    },
  };
}
