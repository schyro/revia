import { Link } from "@tanstack/react-router";
import { groupByDue, type DueBucket } from "@revia/core";
import { formatDate } from "../components/database/meta";
import { PageIcon } from "../components/PageIcon";
import { OnlineAvatars } from "../components/SyncBadge";
import { windowControlsInset } from "../components/WindowControls";
import { useMyTasks, type Task } from "../lib/inbox";
import { useSession } from "../lib/session";
import { usePages } from "../lib/workspace";
import { useLocale, useTranslation, type MessageKey } from "../lib/i18n";
import { useWindowTitle } from "../lib/window-title";

const BUCKET_LABEL_KEYS: Record<DueBucket, MessageKey> = {
  overdue: "tasks.bucket.overdue",
  today: "dates.today",
  thisWeek: "tasks.bucket.thisWeek",
  later: "tasks.bucket.later",
  noDate: "tasks.bucket.noDate",
};

/** Every open card assigned to the signed-in user, across the teamspace, grouped by due date. */
export function MyTasksPage() {
  const t = useTranslation();
  useWindowTitle(t("navigation.myTasks"));
  const signedIn = useSession((s) => s.activeRepoId !== null && s.user !== null);
  const { tasks, today } = useMyTasks();
  const pages = usePages();
  const groups = groupByDue(tasks, today);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header
        data-tauri-drag-region
        className={`flex h-12 shrink-0 items-center gap-2 border-b border-line px-8 text-[13px] ${windowControlsInset}`}
      >
        <span data-tauri-drag-region className="font-medium">{t("navigation.myTasks")}</span>
        <span data-tauri-drag-region className="flex-1 self-stretch" />
        <OnlineAvatars />
      </header>
      <div data-page-scroll className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-180 px-8 py-6">
          {!signedIn ? (
            <Empty title={t("tasks.teamspaceRequiredTitle")} text={t("tasks.teamspaceRequiredDescription")} />
          ) : groups.length === 0 ? (
            <Empty title={t("tasks.empty")} text={t("tasks.emptyDescription")} />
          ) : (
            <div className="flex flex-col gap-6">
              {groups.map((group) => (
                <section key={group.bucket}>
                  <h2
                    className={`mb-1.5 px-2.5 text-[11px] font-semibold tracking-wider uppercase ${
                      group.bucket === "overdue" ? "text-danger" : "text-faint"
                    }`}
                  >
                    {t(BUCKET_LABEL_KEYS[group.bucket])} · {group.tasks.length}
                  </h2>
                  <ul className="flex flex-col gap-0.5">
                    {group.tasks.map((task) => (
                      <TaskRow
                        key={task.page.id}
                        task={task}
                        board={pages.find((p) => p.id === task.databaseId)?.title || t("common.untitled")}
                        overdue={group.bucket === "overdue"}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function TaskRow({ task, board, overdue }: { task: Task; board: string; overdue: boolean }) {
  const locale = useLocale();
  return (
    <li>
      <Link
        to="/p/$pageId"
        params={{ pageId: task.page.id }}
        className="flex items-center gap-2.5 rounded-control px-2.5 py-2 text-[13.5px] hover:bg-hover"
      >
        <PageIcon page={task.page} size={16} className="text-muted" />
        <span className="min-w-0 flex-1 truncate font-medium">{task.title}</span>
        <span className="max-w-48 shrink-0 truncate text-[12px] text-faint">{board}</span>
        {task.date && (
          <span className={`w-24 shrink-0 text-right text-[12px] ${overdue ? "text-danger" : "text-muted"}`}>
            {formatDate(task.date, locale)}
          </span>
        )}
      </Link>
    </li>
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
