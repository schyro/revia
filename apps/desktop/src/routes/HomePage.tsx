import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { CalendarCheck, ChevronDown, FileText, Folder, History, LayoutTemplate, Presentation, Search, SquareKanban, Users } from "lucide-react";
import { groupByDue, type DueBucket, type PageMeta } from "@revia/core";
import { formatDate } from "../components/database/meta";
import { relativeTime } from "../components/InboxPanel";
import { hasOwnIcon, PageIcon } from "../components/PageIcon";
import { openQuickSwitcher, quickSwitcherHint } from "../components/QuickSwitcher";
import { Avatar, OnlineAvatars, SyncBadge } from "../components/SyncBadge";
import { MenuItem, Popover } from "../components/ui/Popover";
import { Trans } from "../components/ui/Trans";
import { windowControlsInset } from "../components/WindowControls";
import { useCreateActions } from "../lib/create-actions";
import { useFavoritePages } from "../lib/favorites";
import { groupByDay, loadLastHomeVisit, recentPages, saveLastHomeVisit, teamEdits, type TeamEdit } from "../lib/home-feed";
import { useMyTasks, type Task } from "../lib/inbox";
import { memberAvatar, useMembers, type Member } from "../lib/members";
import { loadRecentVisits } from "../lib/recent-pages";
import { indexScope } from "../lib/search-index";
import { currentUserId, useSession } from "../lib/session";
import { pageTemplatesOf } from "../lib/templates";
import { isLocalWorkspace, usePages } from "../lib/workspace";
import { useLocale, useTranslation, type MessageKey } from "../lib/i18n";
import { useWindowTitle } from "../lib/window-title";

const RECENT_SHOWN = 6;
const TASKS_SHOWN = 6;
const EDITS_SHOWN = 8;
const EDITS_MORE = 30;

const BUCKET_LABEL_KEYS: Record<DueBucket, MessageKey> = {
  overdue: "tasks.bucket.overdue",
  today: "dates.today",
  thisWeek: "tasks.bucket.thisWeek",
  later: "tasks.bucket.later",
  noDate: "tasks.bucket.noDate",
};

function greeting(hour: number): MessageKey {
  if (hour < 5) return "home.greeting.night";
  if (hour < 12) return "home.greeting.morning";
  if (hour < 18) return "home.greeting.afternoon";
  return "home.greeting.evening";
}

export function HomePage() {
  const t = useTranslation();
  useWindowTitle(t("navigation.home"));
  const locale = useLocale();
  const pages = usePages();
  const user = useSession((s) => s.user);
  const inTeamspace = useSession((s) => s.activeRepoId !== null && s.user !== null);
  const { newPage, newBoard, newWhiteboard, newFolder, newFromTemplate } = useCreateActions();
  const templates = pageTemplatesOf(pages);
  const favorites = useFavoritePages();
  const { tasks, today } = useMyTasks();
  const members = useMembers();

  // Read once per visit; the time is written when Home is left.
  const [scope] = useState(indexScope);
  const [lastVisit] = useState(() => loadLastHomeVisit(scope));
  const [visits] = useState(() => loadRecentVisits(scope));
  useEffect(() => () => saveLastHomeVisit(scope), [scope]);

  const [showMore, setShowMore] = useState(false);
  const recent = recentPages(pages, visits, RECENT_SHOWN);
  const allEdits = inTeamspace ? teamEdits(pages, currentUserId(), EDITS_MORE) : [];
  const edits = showMore ? allEdits : allEdits.slice(0, EDITS_SHOWN);
  const dueGroups = groupByDue(tasks, today).filter((group) => group.bucket !== "noDate");

  const summary: string[] = [new Date().toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric" })];
  const overdue = dueGroups.find((g) => g.bucket === "overdue")?.tasks.length ?? 0;
  const dueToday = dueGroups.find((g) => g.bucket === "today")?.tasks.length ?? 0;
  if (overdue > 0) summary.push(t("home.overdueCount", { count: overdue }));
  if (dueToday > 0) summary.push(t("home.dueToday", { count: dueToday }));
  if (inTeamspace && lastVisit !== null) {
    const changed = allEdits.filter((edit) => edit.at > lastVisit).length;
    if (changed > 0) {
      summary.push(t("home.changesSinceLastVisit", { count: changed }));
    }
  }

  const name = user ? (user.name?.split(" ")[0] ?? user.login) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header data-tauri-drag-region className={`flex h-12 shrink-0 items-center border-b border-line px-8 text-[13px] font-medium ${windowControlsInset}`}>
        <span data-tauri-drag-region>{t("navigation.home")}</span>
        <span data-tauri-drag-region className="flex-1 self-stretch" />
        <div className="flex items-center gap-3">
          <OnlineAvatars />
          <SyncBadge />
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-5xl flex-col gap-6 px-8 pt-10 pb-12">
          <section className="flex flex-col items-center text-center">
            <h1 className="text-[26px] font-bold tracking-tight">
              {t(greeting(new Date().getHours()))}
              {name && (
                <>
                  , <span className="text-gradient">{name}</span>
                </>
              )}
            </h1>
            <p className="mt-1 text-[13px] text-muted">{summary.join(" · ")}</p>

            <button
              type="button"
              onClick={openQuickSwitcher}
              className="mt-5 flex w-full max-w-xl items-center gap-2.5 rounded-card border border-line-strong bg-panel px-4 py-2.5 text-left text-[13.5px] text-faint shadow-card transition-colors hover:border-accent/50"
            >
              <Search className="size-4" />
              <span className="flex-1">{t("home.searchPlaceholder")}</span>
              <kbd className="rounded-md border border-line-strong px-1.5 py-0.5 font-sans text-[11px]">{quickSwitcherHint}</kbd>
            </button>

            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <ActionButton icon={<FileText className="size-3.5" />} onClick={newPage}>
                {t("pages.newPage")}
              </ActionButton>
              <ActionButton icon={<SquareKanban className="size-3.5" />} onClick={newBoard}>
                {t("database.board.new")}
              </ActionButton>
              {isLocalWorkspace() && (
                <ActionButton icon={<Presentation className="size-3.5" />} onClick={newWhiteboard}>
                  {t("whiteboard.new")}
                </ActionButton>
              )}
              <ActionButton icon={<Folder className="size-3.5" />} onClick={newFolder}>
                {t("pages.newFolder")}
              </ActionButton>
              {templates.length > 0 && (
                <Popover
                  placement="bottom-start"
                  trigger={(props) => (
                    <button type="button" {...props} className={actionButtonClass}>
                      <LayoutTemplate className="size-3.5 text-muted" />
                      {t("templates.fromTemplate")}
                      <ChevronDown className="size-3 text-faint" />
                    </button>
                  )}
                >
                  {(close) =>
                    templates.map((template) => (
                      <MenuItem
                        key={template.id}
                        onClick={() => {
                          close();
                          newFromTemplate(template.id);
                        }}
                      >
                        {hasOwnIcon(template) ? <PageIcon page={template} size={14} /> : <LayoutTemplate className="size-3.5 text-muted" />}
                        <span className="min-w-0 flex-1 truncate">{template.title || t("common.untitled")}</span>
                      </MenuItem>
                    ))
                  }
                </Popover>
              )}
            </div>
          </section>

          {favorites.length > 0 && (
            <section aria-label={t("navigation.favorites")} className="flex flex-wrap justify-center gap-2">
              {favorites.map((page) => (
                <Link
                  key={page.id}
                  to="/p/$pageId"
                  params={{ pageId: page.id }}
                  className="flex items-center gap-2 rounded-[10px] border border-line bg-panel py-1.5 pr-3 pl-1.5 text-[13px] font-medium transition-colors hover:border-line-strong"
                >
                  <PageIconBox page={page} small />
                  <span className="max-w-48 truncate">{page.title || t("common.untitled")}</span>
                </Link>
              ))}
            </section>
          )}

          <div className={`grid grid-cols-1 gap-4 ${inTeamspace ? "md:grid-cols-2" : ""}`}>
            <Card icon={<History className="size-4 text-muted" />} title={t("home.recentPages")}>
              {recent.length === 0 ? (
                <EmptyText>{t("home.recentPagesEmpty")}</EmptyText>
              ) : (
                recent.map(({ page, at }) => (
                  <PageRow key={page.id} page={page} trailing={at !== null ? relativeTime(at) : null} />
                ))
              )}
            </Card>

            {inTeamspace && (
              <Card
                icon={<CalendarCheck className="size-4 text-muted" />}
                title={t("home.dueSoon")}
                link={
                  <Link to="/tasks" className="text-[12px] text-muted hover:text-fg">
                    {t("navigation.myTasks")}
                  </Link>
                }
              >
                {dueGroups.length === 0 ? <EmptyText>{t("home.dueSoonEmpty")}</EmptyText> : <DueList groups={dueGroups} />}
              </Card>
            )}
          </div>

          {inTeamspace && (
            <section>
              <h2 className="mb-1 flex items-center gap-2 text-[14px] font-semibold">
                <Users className="size-4 text-muted" />
                {t("home.teamActivity")}
              </h2>
              {edits.length === 0 ? (
                <EmptyText>{t("home.teamActivityEmpty")}</EmptyText>
              ) : (
                <>
                  {groupByDay(edits).map((group) => (
                    <div key={group.label}>
                      <h3 className="mt-3 mb-1 text-[12px] font-semibold text-faint">{group.label}</h3>
                      <ol className="relative pl-4 before:absolute before:top-2 before:bottom-2 before:left-[9px] before:w-px before:bg-line-strong">
                        {group.items.map((edit) => (
                          <EditRow key={edit.page.id} edit={edit} members={members} />
                        ))}
                      </ol>
                    </div>
                  ))}
                  {!showMore && allEdits.length > EDITS_SHOWN && (
                    <button type="button" onClick={() => setShowMore(true)} className="mt-2 ml-4 text-[12.5px] text-muted hover:text-fg">
                      {t("common.showMore")}
                    </button>
                  )}
                </>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

const actionButtonClass =
  "inline-flex items-center gap-1.5 rounded-control border border-line-strong bg-panel px-3 py-1.5 text-[13px] transition-colors hover:bg-panel-2";

function ActionButton({ icon, onClick, children }: { icon: ReactNode; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={actionButtonClass}>
      <span className="text-muted">{icon}</span>
      {children}
    </button>
  );
}

function Card({ icon, title, link, children }: { icon: ReactNode; title: string; link?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-panel p-3 shadow-card">
      <h2 className="mb-1 flex items-center gap-2 px-1.5 text-[14px] font-semibold">
        {icon}
        <span className="flex-1">{title}</span>
        {link}
      </h2>
      <div className="flex flex-col gap-px">{children}</div>
    </section>
  );
}

function EmptyText({ children }: { children: ReactNode }) {
  return <p className="px-1.5 py-3 text-[12.5px] text-faint">{children}</p>;
}

function PageIconBox({ page, small }: { page: PageMeta; small?: boolean }) {
  return (
    <span className={`grid shrink-0 place-items-center bg-panel-2 ${small ? "size-5.5 rounded-md" : "size-7 rounded-lg"}`}>
      <PageIcon page={page} size={small ? 13 : 15} className="text-muted" />
    </span>
  );
}

function PageRow({ page, sub, trailing }: { page: PageMeta; sub?: string; trailing: ReactNode }) {
  const t = useTranslation();
  return (
    <Link to="/p/$pageId" params={{ pageId: page.id }} className="flex items-center gap-2.5 rounded-control px-1.5 py-1.5 hover:bg-hover">
      <PageIconBox page={page} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium">{page.title || t("common.untitled")}</span>
        {sub && <span className="block truncate text-[11.5px] text-faint">{sub}</span>}
      </span>
      {trailing && <span className="shrink-0 text-[12px] text-faint">{trailing}</span>}
    </Link>
  );
}

function DueList({ groups }: { groups: { bucket: DueBucket; tasks: Task[] }[] }) {
  const t = useTranslation();
  const pages = usePages();
  let left = TASKS_SHOWN;
  return groups.map((group) => {
    if (left <= 0) return null;
    const shown = group.tasks.slice(0, left);
    left -= shown.length;
    return (
      <div key={group.bucket}>
        <h3 className={`mt-2 mb-0.5 px-1.5 text-[11px] font-semibold tracking-wider uppercase ${group.bucket === "overdue" ? "text-danger" : "text-faint"}`}>
          {t(BUCKET_LABEL_KEYS[group.bucket])}
        </h3>
        {shown.map((task) => (
          <PageRow
            key={task.page.id}
            page={task.page}
            sub={pages.find((p) => p.id === task.databaseId)?.title || t("common.untitled")}
            trailing={task.date && <DueDate date={task.date} bucket={group.bucket} />}
          />
        ))}
      </div>
    );
  });
}

function DueDate({ date, bucket }: { date: string; bucket: DueBucket }) {
  const t = useTranslation();
  const tone =
    bucket === "overdue"
      ? "border-danger/40 bg-danger/10 text-danger"
      : bucket === "today"
        ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400"
        : "border-line-strong text-muted";
  return <span className={`rounded-full border px-2 py-0.5 text-[11px] ${tone}`}>{bucket === "today" ? t("dates.today") : formatDate(date)}</span>;
}

function EditRow({ edit, members }: { edit: TeamEdit; members: Member[] }) {
  const t = useTranslation();
  const locale = useLocale();
  const person = memberAvatar(members, edit.by);
  const sameDay = new Date(edit.at).toDateString() === new Date().toDateString();
  const when = sameDay ? relativeTime(edit.at) : new Date(edit.at).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  return (
    <li className="relative">
      <span className="absolute top-2.5 -left-[17px]">
        <Avatar user={person} size={18} />
      </span>
      <Link
        to="/p/$pageId"
        params={{ pageId: edit.page.id }}
        className="flex items-center gap-3 rounded-control py-2 pr-2.5 pl-3.5 text-[13px] hover:bg-hover"
      >
        <span className="min-w-0 flex-1 truncate">
          <Trans
            messageKey={edit.parent ? "home.activity.editedPageInParent" : "home.activity.editedPage"}
            values={{
              name: <span className="font-semibold">{person.login}</span>,
              page: (
                <span className="inline-flex items-center gap-1 align-bottom font-semibold">
                  <PageIcon page={edit.page} size={14} className="text-muted" />
                  {edit.page.title || t("common.untitled")}
                </span>
              ),
              parent: edit.parent && <span className="text-faint">{edit.parent.title || t("common.untitled")}</span>,
            }}
          />
        </span>
        <span className="shrink-0 text-[12px] text-faint">{when}</span>
      </Link>
    </li>
  );
}
