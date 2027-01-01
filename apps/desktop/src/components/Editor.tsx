import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import type * as Y from "yjs";
import type YProvider from "y-partyserver/provider";
import { PlaceholderExtension } from "@blocknote/core/extensions";
import { CollaborationExtension, YCursorExtension } from "@blocknote/core/yjs";
import { BlockNoteContext, FilePanelController, useCreateBlockNote, type BlockNoteContextValue } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/mantine";
import "@blocknote/mantine/style.css";
import { syncTarget, waitForSync } from "../lib/docs";
import { resolveImageUrl, saveLocalImage } from "../lib/local-images";
import { cachePrefix, flushImages, imageResolver, saveTeamImage, useUploads } from "../lib/team-images";
import { supportsImages, useSession } from "../lib/session";
import { useThemeMode } from "../lib/appearance";
import { AgentEditNotice } from "./editor/AgentEditNotice";
import { capitalizeListItems } from "./editor/capitalizeListItems";
import { createFindController, findInPage, type FindController } from "./editor/findInPage";
import { EditorCaret } from "./editor/EditorCaret";
import { LocalImagePanel } from "./editor/LocalImagePanel";
import { MentionMenu } from "./editor/MentionMenu";
import { SlashMenu } from "./editor/SlashMenu";
import { spellCheck } from "./editor/spellCheck";
import { editorSchema } from "./editor/schema";
import { translate, useEditorDictionary, useTranslation } from "../lib/i18n";
import { showError } from "../lib/toast";

export type EditorHandle = {
  focus(): void;
  /** Focuses with the caret at the end of the content. */
  focusEnd(): void;
  /** Find in page for this editor; the same object for as long as the editor lives. */
  find(): FindController;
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
  const t = useTranslation();
  const inTeamspace = useSession((s) => s.activeRepoId !== null);
  const [force, setForce] = useState(false);
  const ready = useSafeToMount(doc, provider ?? null);
  const empty = doc.getXmlFragment("content").length === 0;

  // In a teamspace without a provider (signed out), an empty page may still have
  // content on the relay; editing it now could split it the same way.
  if (inTeamspace && !provider && empty && !force) {
    return (
      <div className="rounded-card border border-dashed border-line-strong p-4 text-[13px] text-muted">
        {t("editor.offline.pageNotLoaded")}
        <button type="button" onClick={() => setForce(true)} className="ml-2 text-accent hover:underline">
          {t("editor.offline.editAnyway")}
        </button>
      </div>
    );
  }
  if (!ready) return <p className="py-1 text-[15px] text-faint">{t("common.loading")}</p>;
  return (
    <>
      <AgentEditNotice doc={doc} />
      <BoundEditor doc={doc} provider={provider ?? null} local={!inTeamspace} ref={ref} />
    </>
  );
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

function BoundEditor({ doc, provider, local, ref }: { doc: Y.Doc; provider: YProvider | null; local: boolean; ref?: Ref<EditorHandle> }) {
  const dictionary = useEditorDictionary();
  const [editorContext, setEditorContext] = useState<BlockNoteContextValue>({});
  const theme = useThemeMode();
  const target = syncTarget();
  const me = target?.user;
  const uploads = useUploads();
  const images = useSession((s) => supportsImages(s.relay));
  // Fixed for the editor's lifetime: changing it would recreate the editor and lose its undo
  // history. The relay's image support is checked on upload instead, and it may only be
  // confirmed after the page opened (the first check after an upgrade, or back online).
  const canUpload = local || !!target;
  const [imageError, setImageError] = useState<string | null>(null);
  const resolver = useRef<ReturnType<typeof imageResolver> | null>(null);
  useEffect(() => () => {
    resolver.current?.dispose();
    resolver.current = null;
  }, [target]);
  const resolveFileUrl = useCallback(async (url: string) => {
    // BlockNote also calls this for empty upload placeholders and doesn't catch rejections.
    if (!url) return "";
    if (url.startsWith("revia-asset:")) {
      if (!target || local) return "";
      resolver.current ??= imageResolver(target);
      const current = resolver.current;
      try {
        return await current.resolve(url);
      } catch {
        if (resolver.current === current) setImageError(translate("editor.image.unavailable"));
        return "";
      }
    }
    return resolveImageUrl(url, local);
  }, [local, target]);
  const storeImage = useCallback(async (file: File) => {
    setImageError(null);
    try {
      if (local) return await saveLocalImage(file);
      if (!target) throw new Error(translate("editor.image.unavailable"));
      return { props: await saveTeamImage(target, file) };
    } catch (error) {
      console.error("Could not add the image", error);
      showError(error instanceof Error && !(error instanceof DOMException) ? error.message : translate("editor.image.saveFailed"));
      throw error;
    }
  }, [local, target]);
  const editor = useCreateBlockNote(
    {
      schema: editorSchema,
      dictionary: { ...dictionary },
      uploadFile: canUpload ? storeImage : undefined,
      resolveFileUrl,
      extensions: [
        capitalizeListItems,
        spellCheck,
        findInPage,
        CollaborationExtension({
          fragment: doc.getXmlFragment("content"),
          user: { name: me?.name ?? translate("common.you"), color: me?.color ?? "#5b7cff" },
          provider: provider ? { awareness: provider.awareness } : undefined,
          showCursorLabels: "activity",
        }),
      ],
    },
    [doc, provider, local, canUpload, storeImage, resolveFileUrl],
  );

  useLayoutEffect(() => {
    if (editor.dictionary.placeholders === dictionary.placeholders) return;
    // Keep the editor and its Yjs undo history. The placeholder extension reads its
    // strings at creation, while the React controls read from the editor's dictionary.
    Object.assign(editor.dictionary, dictionary);
    editor.replaceExtension(PlaceholderExtension, PlaceholderExtension({ placeholders: dictionary.placeholders }));
    if (provider && !me) {
      editor.getExtension(YCursorExtension)?.updateUser({ name: translate("common.you"), color: "#5b7cff" });
    }
    // Notify controls consuming BlockNote context without remounting the editor view.
    setEditorContext({});
  }, [editor, dictionary, me, provider]);

  const find = useMemo(() => createFindController(editor), [editor]);

  useImperativeHandle(
    ref,
    () => ({
      find: () => find,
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
    [editor, find],
  );

  const containerRef = useRef<HTMLDivElement>(null);
  useChecklistMotion(containerRef);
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
      <BlockNoteContext.Provider value={editorContext}>
        <BlockNoteView editor={editor} theme={theme} slashMenu={false} filePanel={false}>
          <FilePanelController filePanel={LocalImagePanel} />
          <MentionMenu editor={editor} />
          <SlashMenu editor={editor} />
        </BlockNoteView>
      </BlockNoteContext.Provider>
      {imageError && <p role="alert" className="px-2 py-1 text-[13px] text-red-500">{imageError}</p>}
      {target && images && uploads.prefix === cachePrefix(target) && uploads.pending > 0 && (
        <p role="status" className="px-2 py-1 text-[13px] text-muted">
          {translate(uploads.issue ?? "editor.image.pending")}{" "}
          <button type="button" className="text-accent hover:underline" onClick={() => void flushImages(target)}>
            {translate("editor.image.retry", { count: uploads.pending })}
          </button>
        </p>
      )}
    </div>
  );
}

/**
 * Marks a checklist box the user just checked, so app.css fades its fill and draws its tick.
 * BlockNote replaces the input when the block changes, so the mark goes on the new input,
 * before it first paints; boxes that render checked (page load, sync) stay still.
 */
function useChecklistMotion(containerRef: { current: HTMLDivElement | null }) {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onChange = (event: Event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || input.type !== "checkbox" || !input.checked) return;
      const blockId = input.closest<HTMLElement>("[data-id]")?.dataset.id;
      if (!blockId) return;
      const find = () =>
        container.querySelector<HTMLInputElement>(`[data-id="${CSS.escape(blockId)}"] input[type="checkbox"]`);
      const mark = (target: HTMLInputElement | null) => {
        if (!target?.checked) return;
        target.dataset.justChecked = "";
        window.setTimeout(() => delete target.dataset.justChecked, 400);
      };
      // Mutation callbacks run before the next paint.
      const observer = new MutationObserver(() => {
        const next = find();
        if (next && next !== input) {
          observer.disconnect();
          mark(next);
        }
      });
      observer.observe(container, { childList: true, subtree: true });
      window.setTimeout(() => {
        observer.disconnect();
        // The input was kept: mark it directly.
        if (find() === input) mark(input);
      }, 0);
    };
    container.addEventListener("change", onChange, true);
    return () => container.removeEventListener("change", onChange, true);
  }, [containerRef]);
}
