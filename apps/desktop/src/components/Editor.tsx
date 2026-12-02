import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type * as Y from "yjs";
import type YProvider from "y-partyserver/provider";
import { CollaborationExtension } from "@blocknote/core/yjs";
import { useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import "@blocknote/mantine/style.css";
import { syncTarget, waitForSync } from "../lib/docs";
import { useSession } from "../lib/session";
import { useThemeMode } from "../lib/appearance";
import { capitalizeListItems } from "./editor/capitalizeListItems";
import { EditorCaret } from "./editor/EditorCaret";
import { MentionMenu } from "./editor/MentionMenu";
import { SlashMenu } from "./editor/SlashMenu";
import { editorSchema } from "./editor/schema";

export type EditorHandle = {
  focus(): void;
  /** Focuses with the caret at the end of the content. */
  focusEnd(): void;
};

type Props = { doc: Y.Doc; provider?: YProvider | null; ref?: Ref<EditorHandle> };

/** How long to wait for the relay before editing an empty page offline. */
const OFFLINE_WAIT_MS = 4000;

/**
 * BlockNote editor bound to the `content` fragment of a page's Yjs doc.
 *
 * An editor mounted on an empty fragment writes its own initial empty block. If
 * the relay already holds content for the page, the two merge into a document
 * with two root block groups and the editor shows only one of them. So with a
 * provider and an empty local fragment, mount only after the first sync (or
 * after a short wait when offline).
 */
export function Editor({ doc, provider, ref }: Props) {
  const inTeamspace = useSession((s) => s.activeRepoId !== null);
  const [force, setForce] = useState(false);
  const ready = useSafeToMount(doc, provider ?? null);
  const empty = doc.getXmlFragment("content").length === 0;

  // In a teamspace without a provider (signed out), an empty page may still have
  // content on the relay; editing it now could split it the same way.
  if (inTeamspace && !provider && empty && !force) {
    return (
      <div className="rounded-card border border-dashed border-line-strong p-4 text-[13px] text-muted">
        This page has not been loaded from the teamspace on this device yet. Sign in to load it.
        <button type="button" onClick={() => setForce(true)} className="ml-2 text-accent hover:underline">
          Edit anyway
        </button>
      </div>
    );
  }
  if (!ready) return <p className="py-1 text-[15px] text-faint">Loading…</p>;
  return <BoundEditor doc={doc} provider={provider ?? null} ref={ref} />;
}

function useSafeToMount(doc: Y.Doc, provider: YProvider | null): boolean {
  const empty = doc.getXmlFragment("content").length === 0;
  const [ready, setReady] = useState(() => !provider || !empty || provider.synced);

  useEffect(() => {
    if (ready || !provider) return;
    let active = true;
    void waitForSync(provider, OFFLINE_WAIT_MS).then(() => active && setReady(true));
    return () => {
      active = false;
    };
  }, [ready, provider]);

  return ready;
}

function BoundEditor({ doc, provider, ref }: { doc: Y.Doc; provider: YProvider | null; ref?: Ref<EditorHandle> }) {
  const theme = useThemeMode();
  const me = syncTarget()?.user;
  const editor = useCreateBlockNote(
    {
      schema: editorSchema,
      extensions: [
        capitalizeListItems,
        CollaborationExtension({
          fragment: doc.getXmlFragment("content"),
          user: { name: me?.name ?? "You", color: me?.color ?? "#5b7cff" },
          provider: provider ? { awareness: provider.awareness } : undefined,
          showCursorLabels: "activity",
        }),
      ],
    },
    [doc, provider],
  );

  useImperativeHandle(
    ref,
    () => ({
      focus: () => editor.focus(),
      focusEnd: () => {
        let last = editor.document[editor.document.length - 1];
        if (!last) return editor.focus();
        // A toggle's children may be collapsed, so the caret stays on the toggle's own line.
        while (last.children.length > 0 && last.type !== "toggleListItem" && !("isToggleable" in last.props && last.props.isToggleable)) {
          last = last.children[last.children.length - 1]!;
        }
        // Blocks without a text line (image, divider, table) get a new paragraph after them.
        if (!Array.isArray(last.content)) {
          const topLevel = editor.document[editor.document.length - 1]!;
          last = editor.insertBlocks([{ type: "paragraph" }], topLevel, "after")[0]!;
        }
        editor.setTextCursorPosition(last, "end");
        editor.focus();
      },
    }),
    [editor],
  );

  const containerRef = useRef<HTMLDivElement>(null);
  const getView = useCallback(() => {
    try {
      return editor.prosemirrorView;
    } catch {
      return undefined;
    }
  }, [editor]);

  return (
    <div className="revia-editor" ref={containerRef}>
      <EditorCaret getView={getView} containerRef={containerRef} />
      <BlockNoteView editor={editor} theme={theme} slashMenu={false}>
        <MentionMenu editor={editor} />
        <SlashMenu editor={editor} />
      </BlockNoteView>
    </div>
  );
}
