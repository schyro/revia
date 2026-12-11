import { useState, type ReactNode } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import {
  archiveItems,
  purgeDueAt,
  trashItems,
  trashRetentionDays,
  type PageMeta,
} from "@revia/core";
import { relativeTime } from "../components/InboxPanel";
import { PageIcon } from "../components/PageIcon";
import { OnlineAvatars } from "../components/SyncBadge";
import { Dialog, PrimaryButton, SecondaryButton } from "../components/ui/Dialog";
import { openAppSettings } from "../components/settings/AppSettings";
import { windowControlsInset } from "../components/WindowControls";
import { memberAvatar, useMembers } from "../lib/members";
import { currentUserId } from "../lib/session";
import {
  deletePermanently,
  restoreArchived,
  restoreTrashed,
  retentionLabel,
  trashArchived,
  useWorkspaceSettings,
} from "../lib/trash";
import { ancestorsOf, isLocalWorkspace, usePages } from "../lib/workspace";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Where a page lived: its ancestors' titles, or "Top level". */
function locationOf(pages: PageMeta[], page: PageMeta): string {
  const chain = ancestorsOf(pages, page);
  if (chain.length === 0) return page.parentId ? "Missing parent" : "Top level";
  return chain.map((p) => p.title || "Untitled").join(" / ");
}

function kindLabel(pages: PageMeta[], page: PageMeta): string {
  if (page.folder) return "Folder";
  if (page.kind === "database") return "Board";
  const parent = pages.find((p) => p.id === page.parentId);
  return parent?.kind === "database" ? "Row" : "Page";
}

function BinLayout({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header
        data-tauri-drag-region
        className={`flex h-12 shrink-0 items-center gap-2 border-b border-line px-8 text-[13px] ${windowControlsInset}`}
      >
        <span className="font-medium">{title}</span>
        <span data-tauri-drag-region className="flex-1 self-stretch" />
        <OnlineAvatars />
        {actions}
      </header>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-180 px-8 py-6">{children}</div>
      </div>
    </div>
  );
}

function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="py-16 text-center">
      <p className="text-sm font-medium">{title}</p>
      <p className="mt-1 text-[12.5px] text-faint">{text}</p>
    </div>
  );
}

function ItemRow({ page, pages, detail, children }: { page: PageMeta; pages: PageMeta[]; detail: ReactNode; children: ReactNode }) {
  return (
    <li className="group flex items-center gap-3 rounded-control px-2.5 py-2 hover:bg-hover">
      <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-panel-2">
        <PageIcon page={page} size={16} className="text-muted" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] font-medium">{page.title || "Untitled"}</div>
        <div className="truncate text-[12px] text-faint">
          {kindLabel(pages, page)} · {locationOf(pages, page)}
          {detail}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">{children}</div>
    </li>
  );
}

function RowButton({ onClick, title, danger, children }: { onClick: () => void; title: string; danger?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`inline-flex items-center gap-1.5 rounded-control px-2 py-1 text-[12.5px] hover:bg-panel-2 ${
        danger ? "text-danger" : "text-muted hover:text-fg"
      }`}
    >
      {children}
    </button>
  );
}

export function ArchivePage() {
  const pages = usePages();
  const items = archiveItems(pages);

  return (
    <BinLayout title="Archive">
      {items.length === 0 ? (
        <Empty title="Nothing archived." text="Archived pages, boards and rows appear here until you restore them." />
      ) : (
        <ul className="flex flex-col gap-0.5">
          {items.map((page) => (
            <ItemRow key={page.id} page={page} pages={pages} detail={null}>
              <RowButton title="Restore" onClick={() => restoreArchived(page.id)}>
                <RotateCcw className="size-3.5" /> Restore
              </RowButton>
              <RowButton title="Move to Trash" onClick={() => trashArchived(page.id)}>
                <Trash2 className="size-3.5" /> Move to Trash
              </RowButton>
            </ItemRow>
          ))}
        </ul>
      )}
    </BinLayout>
  );
}

type Confirm = { ids: string[]; title: string; text: string };

export function TrashPage() {
  const pages = usePages();
  const members = useMembers();
  const retention = trashRetentionDays(useWorkspaceSettings());
  const items = trashItems(pages);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const me = currentUserId();
  const forWhom = isLocalWorkspace() ? "" : " for everyone in this teamspace";

  const deletedByName = (id: string | undefined) =>
    id === undefined ? "someone" : id === me ? "you" : id === "local" ? "this device" : memberAvatar(members, id).login;

  const purgeIn = (page: PageMeta) => {
    const due = purgeDueAt(page, retention);
    if (due === null) return null;
    const days = Math.max(0, Math.ceil((due - Date.now()) / DAY_MS));
    return days === 0 ? "deleted today" : `deleted in ${days} ${days === 1 ? "day" : "days"}`;
  };

  const actions = (
    <>
      <span className="text-faint">{retention === null ? "Kept until deleted" : `Kept for ${retentionLabel(retention)}`}</span>
      <button
        type="button"
        onClick={() => openAppSettings("teamspace")}
        className="rounded-control px-2.5 py-1 text-muted hover:bg-hover hover:text-fg"
      >
        Change in Settings
      </button>
      <button
        type="button"
        disabled={items.length === 0}
        onClick={() =>
          setConfirm({
            ids: items.map((p) => p.id),
            title: "Empty the Trash?",
            text: `${items.length} ${items.length === 1 ? "item" : "items"} and everything inside them will be deleted${forWhom}. This cannot be undone.`,
          })
        }
        className="rounded-control px-2.5 py-1 text-danger hover:bg-hover disabled:pointer-events-none disabled:opacity-40"
      >
        Empty Trash
      </button>
    </>
  );

  return (
    <BinLayout title="Trash" actions={actions}>
      {items.length === 0 ? (
        <Empty
          title="The Trash is empty."
          text={
            retention === null
              ? "Deleted pages, boards and rows stay here until you delete them permanently."
              : `Deleted pages, boards and rows stay here for ${retentionLabel(retention)}, then are deleted for good.`
          }
        />
      ) : (
        <ul className="flex flex-col gap-0.5">
          {items.map((page) => {
            const due = purgeIn(page);
            return (
              <ItemRow
                key={page.id}
                page={page}
                pages={pages}
                detail={
                  <>
                    {" · "}Deleted by {deletedByName(page.deletedBy)} {relativeTime(page.deletedAt ?? Date.now()).toLowerCase()}
                    {due && ` · ${due}`}
                  </>
                }
              >
                <RowButton title="Restore" onClick={() => restoreTrashed(page.id)}>
                  <RotateCcw className="size-3.5" /> Restore
                </RowButton>
                <RowButton
                  title="Delete permanently"
                  danger
                  onClick={() =>
                    setConfirm({
                      ids: [page.id],
                      title: "Delete permanently?",
                      text: `"${page.title || "Untitled"}" and everything inside it will be deleted${forWhom}. This cannot be undone.`,
                    })
                  }
                >
                  <Trash2 className="size-3.5" /> Delete
                </RowButton>
              </ItemRow>
            );
          })}
        </ul>
      )}
      <Dialog open={confirm !== null} onClose={() => setConfirm(null)} title={confirm?.title ?? ""}>
        <p className="text-[13px] leading-relaxed text-muted">{confirm?.text}</p>
        <div className="mt-5 flex justify-end gap-2">
          <SecondaryButton onClick={() => setConfirm(null)}>Cancel</SecondaryButton>
          <PrimaryButton
            onClick={() => {
              const ids = confirm?.ids ?? [];
              setConfirm(null);
              deletePermanently(ids).catch((error: unknown) => console.error("Could not delete pages permanently", error));
            }}
          >
            Delete permanently
          </PrimaryButton>
        </div>
      </Dialog>
    </BinLayout>
  );
}
