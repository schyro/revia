import { useState, type ReactNode } from "react";
import { RotateCcw, Settings, Trash2 } from "lucide-react";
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
import { DangerButton, Dialog, SecondaryButton } from "../components/ui/Dialog";
import { openAppSettings } from "../components/settings/AppSettings";
import { windowControlsInset } from "../components/WindowControls";
import { memberAvatar, useMembers } from "../lib/members";
import { currentUserId } from "../lib/session";
import { showError } from "../lib/toast";
import {
  deletePermanently,
  restoreArchived,
  restoreTrashed,
  retentionLabel,
  trashArchived,
  useWorkspaceSettings,
} from "../lib/trash";
import { ancestorsOf, isLocalWorkspace, usePages } from "../lib/workspace";
import { useLocale, useTranslation, type Translate } from "../lib/i18n";
import { useWindowTitle } from "../lib/window-title";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Where a page lived: its ancestors' titles, or "Top level". */
function locationOf(pages: PageMeta[], page: PageMeta, t: Translate): string {
  const chain = ancestorsOf(pages, page);
  if (chain.length === 0) return t(page.parentId ? "pages.missingParent" : "pages.topLevel");
  return chain.map((p) => p.title || t("common.untitled")).join(" / ");
}

function kindLabel(pages: PageMeta[], page: PageMeta, t: Translate): string {
  if (page.folder) return t("pages.folder");
  if (page.whiteboard) return t("whiteboard.title");
  if (page.kind === "database") return t("database.board.title");
  const parent = pages.find((p) => p.id === page.parentId);
  return t(parent?.kind === "database" ? "database.row.title" : "pages.page");
}

function BinLayout({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  useWindowTitle(title);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header
        data-tauri-drag-region
        className={`@container flex h-12 shrink-0 items-center gap-2 border-b border-line px-8 text-[13px] ${windowControlsInset}`}
      >
        <span className="truncate font-medium">{title}</span>
        <span data-tauri-drag-region className="flex-1 self-stretch" />
        <OnlineAvatars />
        {actions}
      </header>
      <div data-page-scroll className="flex-1 overflow-y-auto">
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
  const t = useTranslation();
  return (
    <li className="group flex items-center gap-3 rounded-control px-2.5 py-2 hover:bg-hover">
      <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-panel-2">
        <PageIcon page={page} size={16} className="text-muted" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px] font-medium">{page.title || t("common.untitled")}</div>
        <div className="truncate text-[12px] text-faint">
          {kindLabel(pages, page, t)} · {locationOf(pages, page, t)}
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
      data-tooltip={title}
      className={`inline-flex items-center gap-1.5 rounded-control px-2 py-1 text-[12.5px] hover:bg-panel-2 ${
        danger ? "text-danger" : "text-muted hover:text-fg"
      }`}
    >
      {children}
    </button>
  );
}

export function ArchivePage() {
  const t = useTranslation();
  const pages = usePages();
  const items = archiveItems(pages);

  return (
    <BinLayout title={t("navigation.archive")}>
      {items.length === 0 ? (
        <Empty title={t("archive.empty")} text={t("archive.emptyDescription")} />
      ) : (
        <ul className="flex flex-col gap-0.5">
          {items.map((page) => (
            <ItemRow key={page.id} page={page} pages={pages} detail={null}>
              <RowButton title={t("common.restore")} onClick={() => restoreArchived(page.id)}>
                <RotateCcw className="size-3.5" /> {t("common.restore")}
              </RowButton>
              <RowButton title={t("trash.move")} onClick={() => trashArchived(page.id)}>
                <Trash2 className="size-3.5" /> {t("trash.move")}
              </RowButton>
            </ItemRow>
          ))}
        </ul>
      )}
    </BinLayout>
  );
}

type Confirm = { ids: string[]; page?: PageMeta };

export function TrashPage() {
  const t = useTranslation();
  const locale = useLocale();
  const pages = usePages();
  const members = useMembers();
  const retention = trashRetentionDays(useWorkspaceSettings());
  const items = trashItems(pages);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const me = currentUserId();
  const scope = isLocalWorkspace() ? "" : ` ${t("trash.teamspaceScope")}`;

  const deletedByName = (id: string | undefined) =>
    id === undefined ? t("common.someone").toLocaleLowerCase(locale)
      : id === me ? t("common.you").toLocaleLowerCase(locale)
        : id === "local" ? t("common.thisDevice") : memberAvatar(members, id).login;

  const purgeIn = (page: PageMeta) => {
    const due = purgeDueAt(page, retention);
    if (due === null) return null;
    const days = Math.max(0, Math.ceil((due - Date.now()) / DAY_MS));
    return days === 0 ? t("trash.purge.today") : t("trash.purge.inDays", { count: days });
  };

  const confirmationText = confirm?.page
    ? t("trash.deletePageConfirm", { name: confirm.page.title || t("common.untitled"), scope })
    : confirm && t("trash.emptyConfirm", { count: confirm.ids.length, scope });

  const retentionText = retention === null ? t("trash.retention.untilDeleted") : t("trash.retention.duration", { duration: retentionLabel(retention, t) });

  // Below 36rem of header width the retention note moves into the tooltip of an icon-only settings button.
  const actions = (
    <>
      <span className="truncate text-faint @max-xl:hidden">{retentionText}</span>
      <button
        type="button"
        onClick={() => openAppSettings("teamspace")}
        data-tooltip={`${retentionText} · ${t("trash.changeInSettings")}`}
        aria-label={t("trash.changeInSettings")}
        className="shrink-0 rounded-control px-2.5 py-1 text-muted hover:bg-hover hover:text-fg @max-xl:px-1.5"
      >
        <span className="@max-xl:hidden">{t("trash.changeInSettings")}</span>
        <Settings className="hidden size-4 @max-xl:block" />
      </button>
      <button
        type="button"
        disabled={items.length === 0}
        onClick={() => setConfirm({ ids: items.map((p) => p.id) })}
        className="shrink-0 rounded-control px-2.5 py-1 text-danger hover:bg-hover disabled:pointer-events-none disabled:opacity-40"
      >
        {t("trash.emptyAction")}
      </button>
    </>
  );

  return (
    <BinLayout title={t("navigation.trash")} actions={actions}>
      {items.length === 0 ? (
        <Empty
          title={t("trash.empty")}
          text={
            retention === null
              ? t("trash.emptyManualDescription")
              : t("trash.emptyRetentionDescription", { duration: retentionLabel(retention, t) })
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
                    {" · "}{t("trash.deletedBy", {
                      name: deletedByName(page.deletedBy),
                      time: relativeTime(page.deletedAt ?? Date.now()).toLocaleLowerCase(locale),
                    })}
                    {due && ` · ${due}`}
                  </>
                }
              >
                <RowButton title={t("common.restore")} onClick={() => restoreTrashed(page.id)}>
                  <RotateCcw className="size-3.5" /> {t("common.restore")}
                </RowButton>
                <RowButton
                  title={t("trash.deletePermanently")}
                  danger
                  onClick={() => setConfirm({ ids: [page.id], page })}
                >
                  <Trash2 className="size-3.5" /> {t("common.delete")}
                </RowButton>
              </ItemRow>
            );
          })}
        </ul>
      )}
      <Dialog open={confirm !== null} onClose={() => setConfirm(null)} title={t(confirm?.page ? "trash.deletePermanentlyTitle" : "trash.emptyConfirmTitle")}>
        <p className="text-[13px] leading-relaxed text-muted">{confirmationText}</p>
        <div className="mt-5 flex justify-end gap-2">
          <SecondaryButton onClick={() => setConfirm(null)}>{t("common.cancel")}</SecondaryButton>
          <DangerButton
            onClick={() => {
              const ids = confirm?.ids ?? [];
              setConfirm(null);
              deletePermanently(ids).catch((error: unknown) => {
                console.error("Could not delete pages permanently", error);
                showError(t("toast.deleteFailed"));
              });
            }}
          >
            {t("trash.deletePermanently")}
          </DangerButton>
        </div>
      </Dialog>
    </BinLayout>
  );
}
