import { useRef } from "react";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ChevronRight, Plus, SmilePlus } from "lucide-react";
import { childrenOf, createPage, inactiveTreeIds, updatePage, type PageMeta } from "@revia/core";
import { hasOwnIcon, PageIcon } from "../components/PageIcon";
import { IconPicker, type IconPatch } from "../components/IconPicker";
import { HistoryButtons } from "../components/HistoryButtons";
import { PageActions } from "../components/PageActions";
import { Popover } from "../components/ui/Popover";
import { currentUserId } from "../lib/session";
import { markCreated } from "../lib/motion";
import { OnlineAvatars, SyncBadge } from "../components/SyncBadge";
import { DatabaseContent } from "../components/database/DatabaseContent";
import { PropertyList } from "../components/database/PropertyList";
import { Backlinks } from "../components/Backlinks";
import { MeetingDetails } from "../components/meetings/MeetingFields";
import { PageSkeleton } from "../components/ui/PageSkeleton";
import { Whiteboard } from "../components/whiteboard/Whiteboard";
import { Editor, type EditorHandle } from "../components/Editor";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { ErrorCard } from "../components/ErrorScreen";
import { focusEditorOnBlankClick } from "../components/editor/blank-click";
import { FindBar } from "../components/editor/FindBar";
import { useDatabaseDoc, useDatabaseState } from "../lib/database";
import { usePageDoc } from "../lib/page-doc";
import { windowControlsInset } from "../components/WindowControls";
import { databaseScope, TREE_SCOPE, undoable, undoableTree } from "../lib/undo";
import { ancestorsOf, usePage, usePages, workspaceDoc } from "../lib/workspace";
import { useTranslation } from "../lib/i18n";
import { useWindowTitle } from "../lib/window-title";

export function PagePage() {
  const t = useTranslation();
  const { pageId } = useParams({ from: "/p/$pageId" });
  const pages = usePages();
  const page = usePage(pageId);
  useWindowTitle(page ? page.title || t("common.untitled") : null);

  if (!page || inactiveTreeIds(pages).has(page.id)) {
    return (
      <div className="grid flex-1 place-items-center text-sm text-muted">
        <div className="text-center">
          <p>{t("pages.unavailable")}</p>
          <Link to="/" className="mt-2 inline-block text-accent hover:underline">
            {t("navigation.backToHome")}
          </Link>
        </div>
      </div>
    );
  }

  const trail = ancestorsOf(pages, page);
  const parent = trail[trail.length - 1];
  const isDatabase = page.kind === "database";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header data-tauri-drag-region className={`flex h-12 shrink-0 items-center gap-1 border-b border-line px-8 text-[13px] ${windowControlsInset}`}>
        <HistoryButtons />
        {page.meeting && (
          <span className="flex items-center gap-1">
            <Link to="/meetings" className="text-muted hover:text-fg">
              {t("navigation.meetings")}
            </Link>
            <ChevronRight className="size-3.5 text-faint" />
          </span>
        )}
        {trail.map((ancestor) => (
          <span key={ancestor.id} className="flex items-center gap-1">
            <Link to="/p/$pageId" params={{ pageId: ancestor.id }} className="max-w-40 truncate text-muted hover:text-fg">
              {ancestor.title || t("common.untitled")}
            </Link>
            <ChevronRight className="size-3.5 text-faint" />
          </span>
        ))}
        <span data-tauri-drag-region className="max-w-60 truncate font-medium">{page.title || t("common.untitled")}</span>
        {page.isTemplate && (
          <>
            <span className="ml-2 rounded-full border border-line-strong px-2 py-0.5 text-[11px] text-faint">{t("templates.template")}</span>
            {parent?.kind === "database" ? (
              <Link to="/p/$pageId" params={{ pageId: parent.id }} className="ml-2 max-w-48 truncate text-[12px] text-muted hover:text-fg">
                {t("navigation.backToPage", { name: parent.title || t("common.untitled") })}
              </Link>
            ) : (
              <Link to="/" className="ml-2 text-[12px] text-muted hover:text-fg">
                {t("navigation.backToHome")}
              </Link>
            )}
          </>
        )}
        <span data-tauri-drag-region className="flex-1 self-stretch" />
        <OnlineAvatars />
        <span className="ml-3 flex items-center">
          <SyncBadge />
        </span>
        <PageActions key={page.id} page={page} pages={pages} />
      </header>

      {page.whiteboard ? (
        <WhiteboardBody page={page} />
      ) : (
      <div data-page-scroll className="flex-1 overflow-y-auto">
        {page.folder ? (
          <FolderBody page={page} pages={pages} />
        ) : isDatabase ? (
          <div className="px-12 pt-10 pb-24">
            <TitleInput page={page} />
            <div className="mt-6">
              <DatabaseContent key={page.id} page={page} />
            </div>
          </div>
        ) : (
          <DocumentBody page={page} databaseId={parent?.kind === "database" ? parent.id : null} />
        )}
      </div>
      )}
    </div>
  );
}

/** A whiteboard fills the page area; its title sits in the board's top bar. */
function WhiteboardBody({ page }: { page: PageMeta }) {
  const doc = usePageDoc(page.id);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <ErrorBoundary resetKey={page.id} fallback={(error, reset) => <div className="grid flex-1 place-items-center px-8"><ErrorCard error={error} onRetry={reset} /></div>}>
        {doc ? <Whiteboard key={page.id} page={page} doc={doc.doc} provider={doc.provider} title={<WhiteboardTitle page={page} />} /> : <div className="flex-1 bg-bg"><PageSkeleton /></div>}
      </ErrorBoundary>
    </div>
  );
}

function WhiteboardTitle({ page }: { page: PageMeta }) {
  const t = useTranslation();
  const rename = (title: string) => undoableTree(() => updatePage(workspaceDoc, page.id, { title }), { mergeKey: `title:${page.id}` });
  return (
    <input
      data-app-undo
      data-board-ui
      value={page.title}
      onChange={(event) => rename(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur();
      }}
      placeholder={t("whiteboard.title")}
      aria-label={t("pages.pageTitle")}
      className="h-10 w-44 rounded-card border border-line bg-panel px-3 text-[14px] font-semibold shadow-card outline-none placeholder:text-faint focus:border-accent/60"
    />
  );
}

/** `databaseId` is set for a row, whose title edits belong to its database's undo history. */
function TitleInput({ page, databaseId, onEnter }: { page: PageMeta; databaseId?: string | null; onEnter?: () => void }) {
  const t = useTranslation();
  const rename = (title: string) =>
    undoable(databaseId ? databaseScope(databaseId) : TREE_SCOPE, [workspaceDoc], () => updatePage(workspaceDoc, page.id, { title }), {
      mergeKey: `title:${page.id}`,
    });
  const setIcon = (patch: IconPatch) =>
    undoable(databaseId ? databaseScope(databaseId) : TREE_SCOPE, [workspaceDoc], () => updatePage(workspaceDoc, page.id, patch));
  const picker = (close: () => void) => <IconPicker page={page} onChange={setIcon} onClose={close} />;
  return (
    <div className="group/title">
      {!hasOwnIcon(page) && (
        <div className="mb-1 h-7">
          <Popover
            className="p-0"
            trigger={(props, open) => (
              <button
                type="button"
                {...props}
                className={`flex items-center gap-1.5 rounded-control px-2 py-1 -ml-2 text-[13px] text-faint hover:bg-hover hover:text-fg group-hover/title:opacity-100 focus-visible:opacity-100 ${open ? "opacity-100" : "opacity-0"}`}
              >
                <SmilePlus className="size-4" /> {t("icons.add")}
              </button>
            )}
          >
            {picker}
          </Popover>
        </div>
      )}
      <div className="flex items-start gap-2">
        {hasOwnIcon(page) && (
          <Popover
            className="p-0"
            trigger={(props) => (
              <button type="button" {...props} aria-label={t("icons.change")} className="-ml-1 shrink-0 rounded-control p-1 hover:bg-hover">
                <PageIcon page={page} size={36} />
              </button>
            )}
          >
            {picker}
          </Popover>
        )}
        <textarea
          key={page.id}
          data-app-undo
          rows={1}
          autoFocus={page.title === ""}
          value={page.title}
          onChange={(event) => {
            // A title is one line that only wraps: pasted or dropped line breaks become spaces.
            const field = event.currentTarget;
            const title = field.value.replace(/[\r\n]/g, " ");
            if (title !== field.value) {
              // Same length, so the caret stays where the paste left it.
              const { selectionStart, selectionEnd } = field;
              field.value = title;
              field.setSelectionRange(selectionStart, selectionEnd);
            }
            rename(title);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              onEnter?.();
            }
          }}
          placeholder={t("common.untitled")}
          aria-label={t("pages.pageTitle")}
          className="field-sizing-content block w-full min-w-0 flex-1 resize-none overflow-hidden bg-transparent text-(length:--page-title) leading-tight font-bold tracking-tight wrap-break-word outline-none placeholder:text-faint"
        />
      </div>
    </div>
  );
}

function DocumentBody({ page, databaseId }: { page: PageMeta; databaseId: string | null }) {
  const doc = usePageDoc(page.id);
  const editorRef = useRef<EditorHandle>(null);
  const editorAreaRef = useRef<HTMLDivElement>(null);

  return (
    // Fills the scroll area so that blank clicks below and beside the content reach the editor.
    <div className="min-h-full" onMouseDown={(e) => focusEditorOnBlankClick(e, editorAreaRef.current, editorRef)}>
      <FindBar key={page.id} editorRef={editorRef} />
      <div className="mx-auto max-w-(--page-width) px-12 pt-14 pb-32">
        <TitleInput page={page} databaseId={databaseId} onEnter={() => editorRef.current?.focus()} />
        {databaseId && <RowProperties databaseId={databaseId} rowId={page.id} />}
        {page.meeting && <MeetingDetails page={page} meeting={page.meeting} />}
        <div ref={editorAreaRef} className="mt-4">
          <ErrorBoundary resetKey={page.id} fallback={(error, reset) => <ErrorCard error={error} onRetry={reset} />}>
            {doc ? <Editor key={page.id} ref={editorRef} doc={doc.doc} provider={doc.provider} /> : <PageSkeleton inline />}
          </ErrorBoundary>
        </div>
        <Backlinks pageId={page.id} />
      </div>
    </div>
  );
}

/** Properties shown above the content when a database row is opened as a full page. */
function RowProperties({ databaseId, rowId }: { databaseId: string; rowId: string }) {
  const doc = useDatabaseDoc(databaseId);
  const state = useDatabaseState(doc);
  if (!doc || !state) return null;
  return (
    <div className="mt-5 border-b border-line pb-4">
      <PropertyList databaseId={databaseId} doc={doc} properties={state.properties} rowId={rowId} values={state.rows.get(rowId)?.values ?? {}} />
    </div>
  );
}

/** A folder has no content of its own; its page lists what it holds. */
function FolderBody({ page, pages }: { page: PageMeta; pages: PageMeta[] }) {
  const t = useTranslation();
  const navigate = useNavigate();
  const children = childrenOf(pages, page.id);

  const addPage = () => {
    const id = markCreated(undoableTree(() => createPage(workspaceDoc, { parentId: page.id, kind: "page", createdBy: currentUserId() })));
    void navigate({ to: "/p/$pageId", params: { pageId: id } });
  };

  return (
    <div className="mx-auto max-w-(--page-width) px-12 pt-14 pb-32">
      <TitleInput page={page} />
      <ul className="mt-6 flex flex-col gap-px">
        {children.map((child) => (
          <li key={child.id}>
            <Link
              to="/p/$pageId"
              params={{ pageId: child.id }}
              className="flex items-center gap-2.5 rounded-control px-2.5 py-1.5 text-[14px] text-muted hover:bg-hover hover:text-fg"
            >
              <PageIcon page={child} className="text-muted" />
              <span className="min-w-0 flex-1 truncate">{child.title || t("common.untitled")}</span>
            </Link>
          </li>
        ))}
      </ul>
      {children.length === 0 && <p className="px-2.5 py-1.5 text-[14px] text-faint">{t("pages.emptyFolderDescription")}</p>}
      <button
        type="button"
        onClick={addPage}
        className="mt-2 flex items-center gap-2 rounded-control px-2.5 py-1.5 text-[13.5px] text-faint hover:bg-hover hover:text-fg"
      >
        <Plus className="size-4" /> {t("pages.newPage")}
      </button>
    </div>
  );
}
