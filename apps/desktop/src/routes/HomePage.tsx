import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { CalendarCheck, ChevronDown, FileText, Folder, History, LayoutTemplate, Search, SquareKanban, Users } from "lucide-react";
import { groupByDue, type DueBucket, type PageMeta } from "@revia/core";
import { formatDate } from "../components/database/meta";
import { relativeTime } from "../components/InboxPanel";
import { hasOwnIcon, PageIcon } from "../components/PageIcon";
import { openQuickSwitcher, quickSwitcherHint } from "../components/QuickSwitcher";
import { Avatar, OnlineAvatars, SyncBadge } from "../components/SyncBadge";
import { MenuItem, Popover } from "../components/ui/Popover";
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
import { usePages } from "../lib/workspace";

const RECENT_SHOWN = 6;
const TASKS_SHOWN = 6;
const EDITS_SHOWN = 8;
const EDITS_MORE = 30;

const BUCKET_LABELS: Record<DueBucket, string> = {
  overdue: "Overdue",
  today: "Today",
  thisWeek: "This week",
  later: "Later",
  noDate: "No date",
};

function greeting(hour: number): string {
  if (hour < 5) return "Good night";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function HomePage() {
  const pages = usePages();
  const user = useSession((s) => s.user);
  const inTeamspace = useSession((s) => s.activeRepoId !== null && s.user !== null);
  const { newPage, newBoard, newFolder, newFromTemplate } = useCreateActions();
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

  const summary: string[] = [new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })];
  const overdue = dueGroups.find((g) => g.bucket === "overdue")?.tasks.length ?? 0;
  const dueToday = dueGroups.find((g) => g.bucket === "today")?.tasks.length ?? 0;
  if (overdue > 0) summary.push(`${overdue} overdue`);
  if (dueToday > 0) summary.push(`${plural(dueToday, "task")} due today`);
  if (inTeamspace && lastVisit !== null) {
    const changed = allEdits.filter((edit) => edit.at > lastVisit).length;
    if (changed > 0) summary.push(`${plural(changed, "page")} changed since your last visit`);
  }

  const name = user ? (user.name?.split(" ")[0] ?? user.login) : null;

  return (
    <div className="flex-1 overflow-y-auto">
      <header data-tauri-drag-region className={`sticky top-0 z-10 flex h-12 items-center border-b border-line bg-bg px-8 text-[13px] font-medium ${windowControlsInset}`}>
        <span data-tauri-drag-region>Home</span>
        <span data-tauri-drag-region className="flex-1 self-stretch" />
        <div className="flex items-center gap-3">
          <OnlineAvatars />
          <SyncBadge />
        </div>
      </header>

      <div className="mx-auto flex max-w-5xl flex-col gap-6 px-8 pt-10 pb-12">
        <section className="flex flex-col items-center text-center">
          <h1 className="text-[26px] font-bold tracking-tight">
            {greeting(new Date().getHours())}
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
            <span className="flex-1">Search pages and boards…</span>
            <kbd className="rounded-md border border-line-strong px-1.5 py-0.5 font-sans text-[11px]">{quickSwitcherHint}</kbd>
          </button>

          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <ActionButton icon={<FileText className="size-3.5" />} onClick={newPage}>
              New page
            </ActionButton>
            <ActionButton icon={<SquareKanban className="size-3.5" />} onClick={newBoard}>
              New board
            </ActionButton>
            <ActionButton icon={<Folder className="size-3.5" />} onClick={newFolder}>
              New folder
            </ActionButton>
            {templates.length > 0 && (
              <Popover
                placement="bottom-start"
                trigger={(props) => (
                  <button type="button" {...props} className={actionButtonClass}>
                    <LayoutTemplate className="size-3.5 text-muted" />
                    From template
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
                      <span className="min-w-0 flex-1 truncate">{template.title || "Untitled"}</span>
                    </MenuItem>
                  ))
                }
              </Popover>
            )}
          </div>
        </section>

        {favorites.length > 0 && (
          <section aria-label="Favorites" className="flex flex-wrap justify-center gap-2">
            {favorites.map((page) => (
              <Link
                key={page.id}
                to="/p/$pageId"
                params={{ pageId: page.id }}
                className="flex items-center gap-2 rounded-[10px] border border-line bg-panel py-1.5 pr-3 pl-1.5 text-[13px] font-medium transition-colors hover:border-line-strong"
              >
                <PageIconBox page={page} small />
                <span className="max-w-48 truncate">{page.title || "Untitled"}</span>
              </Link>
            ))}
          </section>
        )}

        <div className={`grid grid-cols-1 gap-4 ${inTeamspace ? "md:grid-cols-2" : ""}`}>
          <Card icon={<History className="size-4 text-muted" />} title="Jump back in">
            {recent.length === 0 ? (
              <EmptyText>Pages you open appear here.</EmptyText>
            ) : (
              recent.map(({ page, at }) => (
                <PageRow key={page.id} page={page} trailing={at !== null ? relativeTime(at) : null} />
              ))
            )}
          </Card>

          {inTeamspace && (
            <Card
              icon={<CalendarCheck className="size-4 text-muted" />}
              title="Due soon"
              link={
                <Link to="/tasks" className="text-[12px] text-muted hover:text-fg">
                  My tasks
                </Link>
              }
            >
              {dueGroups.length === 0 ? <EmptyText>Nothing due. Cards assigned to you appear here.</EmptyText> : <DueList groups={dueGroups} />}
            </Card>
          )}
        </div>

        {inTeamspace && (
          <section>
            <h2 className="mb-1 flex items-center gap-2 text-[14px] font-semibold">
              <Users className="size-4 text-muted" />
              Team activity
            </h2>
            {edits.length === 0 ? (
              <EmptyText>Pages your teammates edit appear here.</EmptyText>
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
                    Show more
                  </button>
                )}
              </>
            )}
          </section>
        )}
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
  return (
    <Link to="/p/$pageId" params={{ pageId: page.id }} className="flex items-center gap-2.5 rounded-control px-1.5 py-1.5 hover:bg-hover">
      <PageIconBox page={page} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium">{page.title || "Untitled"}</span>
        {sub && <span className="block truncate text-[11.5px] text-faint">{sub}</span>}
      </span>
      {trailing && <span className="shrink-0 text-[12px] text-faint">{trailing}</span>}
    </Link>
  );
}

function DueList({ groups }: { groups: { bucket: DueBucket; tasks: Task[] }[] }) {
  const pages = usePages();
  let left = TASKS_SHOWN;
  return groups.map((group) => {
    if (left <= 0) return null;
    const shown = group.tasks.slice(0, left);
    left -= shown.length;
    return (
      <div key={group.bucket}>
        <h3 className={`mt-2 mb-0.5 px-1.5 text-[11px] font-semibold tracking-wider uppercase ${group.bucket === "overdue" ? "text-danger" : "text-faint"}`}>
          {BUCKET_LABELS[group.bucket]}
        </h3>
        {shown.map((task) => (
          <PageRow
            key={task.page.id}
            page={task.page}
            sub={pages.find((p) => p.id === task.databaseId)?.title || "Untitled"}
            trailing={task.date && <DueDate date={task.date} bucket={group.bucket} />}
          />
        ))}
      </div>
    );
  });
}

function DueDate({ date, bucket }: { date: string; bucket: DueBucket }) {
  const tone =
    bucket === "overdue"
      ? "border-danger/40 bg-danger/10 text-danger"
      : bucket === "today"
        ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400"
        : "border-line-strong text-muted";
  return <span className={`rounded-full border px-2 py-0.5 text-[11px] ${tone}`}>{bucket === "today" ? "Today" : formatDate(date)}</span>;
}

function EditRow({ edit, members }: { edit: TeamEdit; members: Member[] }) {
  const person = memberAvatar(members, edit.by);
  const sameDay = new Date(edit.at).toDateString() === new Date().toDateString();
  const when = sameDay ? relativeTime(edit.at) : new Date(edit.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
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
          <span className="font-semibold">{person.login}</span>
          <span className="text-muted"> edited </span>
          <span className="inline-flex items-center gap-1 align-bottom font-semibold">
            <PageIcon page={edit.page} size={14} className="text-muted" />
            {edit.page.title || "Untitled"}
          </span>
          {edit.parent && <span className="text-faint"> in {edit.parent.title || "Untitled"}</span>}
        </span>
        <span className="shrink-0 text-[12px] text-faint">{when}</span>
      </Link>
    </li>
  );
}
