import { useRef } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { docName, updatePage, type PageMeta } from "@revia/core";
import { PresenceAvatars, SyncBadge } from "../components/SyncBadge";
import { useDoc } from "../lib/docs";
import { DatabaseContent } from "../components/database/DatabaseContent";
import { PropertyList } from "../components/database/PropertyList";
import { Editor, type EditorHandle } from "../components/Editor";
import { useDatabaseDoc, useDatabaseState } from "../lib/database";
import { usePageDoc } from "../lib/page-doc";
import { windowControlsInset } from "../components/WindowControls";
import { databaseScope, TREE_SCOPE, undoable } from "../lib/undo";
import { ancestorsOf, usePage, usePages, workspaceDoc } from "../lib/workspace";

export function PagePage() {
  const { pageId } = useParams({ from: "/p/$pageId" });
  const pages = usePages();
  const page = usePage(pageId);

  if (!page || page.archived) {
    return (
      <div className="grid flex-1 place-items-center text-sm text-muted">
        <div className="text-center">
          <p>This page does not exist or was archived.</p>
          <Link to="/" className="mt-2 inline-block text-accent hover:underline">
            Back to Home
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
        {trail.map((ancestor) => (
          <span key={ancestor.id} className="flex items-center gap-1">
            <Link to="/p/$pageId" params={{ pageId: ancestor.id }} className="max-w-40 truncate text-muted hover:text-fg">
              {ancestor.title || "Untitled"}
            </Link>
            <ChevronRight className="size-3.5 text-faint" />
          </span>
        ))}
        <span data-tauri-drag-region className="max-w-60 truncate font-medium">{page.title || "Untitled"}</span>
        {page.isTemplate && (
          <>
            <span className="ml-2 rounded-full border border-line-strong px-2 py-0.5 text-[11px] text-faint">Template</span>
            {parent?.kind === "database" ? (
              <Link to="/p/$pageId" params={{ pageId: parent.id }} className="ml-2 max-w-48 truncate text-[12px] text-muted hover:text-fg">
                Back to {parent.title || "Untitled"}
              </Link>
            ) : (
              <Link to="/" className="ml-2 text-[12px] text-muted hover:text-fg">
                Back to Home
              </Link>
            )}
          </>
        )}
        <span data-tauri-drag-region className="flex-1 self-stretch" />
        <DocPresence name={isDatabase ? docName.database(page.id) : docName.page(page.id)} />
        <span className="ml-3">
          <SyncBadge />
        </span>
      </header>

      <div className="flex-1 overflow-y-auto">
        {isDatabase ? (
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
    </div>
  );
}

/** Avatars of the people who have this doc open (shares the open doc's provider). */
function DocPresence({ name }: { name: string }) {
  const handle = useDoc(name);
  return <PresenceAvatars provider={handle?.provider ?? null} />;
}

/** `databaseId` is set for a row, whose title edits belong to its database's undo history. */
function TitleInput({ page, databaseId, onEnter }: { page: PageMeta; databaseId?: string | null; onEnter?: () => void }) {
  const rename = (title: string) =>
    undoable(databaseId ? databaseScope(databaseId) : TREE_SCOPE, [workspaceDoc], () => updatePage(workspaceDoc, page.id, { title }), {
      mergeKey: `title:${page.id}`,
    });
  return (
    <>
      {page.icon && <div className="mb-3 text-5xl">{page.icon}</div>}
      <input
        key={page.id}
        data-app-undo
        autoFocus={page.title === ""}
        value={page.title}
        onChange={(event) => rename(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onEnter?.();
          }
        }}
        placeholder="Untitled"
        aria-label="Page title"
        className="w-full bg-transparent text-(length:--page-title) leading-tight font-bold tracking-tight outline-none placeholder:text-faint"
      />
    </>
  );
}

function DocumentBody({ page, databaseId }: { page: PageMeta; databaseId: string | null }) {
  const doc = usePageDoc(page.id);
  const editorRef = useRef<EditorHandle>(null);

  return (
    <div className="mx-auto max-w-(--page-width) px-12 pt-14 pb-32">
      <TitleInput page={page} databaseId={databaseId} onEnter={() => editorRef.current?.focus()} />
      {databaseId && <RowProperties databaseId={databaseId} rowId={page.id} />}
      <div className="mt-4">{doc ? <Editor key={page.id} ref={editorRef} doc={doc.doc} provider={doc.provider} /> : null}</div>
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
      <PropertyList doc={doc} properties={state.properties} rowId={rowId} values={state.rows.get(rowId)?.values ?? {}} />
    </div>
  );
}
