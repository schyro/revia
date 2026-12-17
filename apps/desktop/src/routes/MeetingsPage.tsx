import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { meetingsByDay, type Meeting } from "@revia/core";
import { formatMeetingTime, NewMeetingDialog } from "../components/meetings/MeetingFields";
import { windowControlsInset } from "../components/WindowControls";
import { OnlineAvatars, SyncBadge } from "../components/SyncBadge";
import { dateKeyOf, formatDateKey, monthGrid, todayParts, weekdayLabelKeys } from "../lib/dates";
import { useGrowIn } from "../lib/motion";
import { currentUserId } from "../lib/session";
import { usePages } from "../lib/workspace";
import { useLocale, useTranslation } from "../lib/i18n";
import { useWindowTitle } from "../lib/window-title";

/** Chips a day cell shows before collapsing the rest into "+N more". */
const VISIBLE_PER_DAY = 3;

/** Month calendar of the teamspace's meetings; clicking a day creates one there. */
export function MeetingsPage() {
  const t = useTranslation();
  useWindowTitle(t("navigation.meetings"));
  const locale = useLocale();
  const pages = usePages();
  const [view, setView] = useState(() => {
    const t = todayParts();
    return { year: t.year, month: t.month };
  });
  const [creating, setCreating] = useState<string | null>(null);
  const [expandedDay, setExpandedDay] = useState<string | null>(null);

  const cells = monthGrid(view.year, view.month);
  const byDay = meetingsByDay(pages, cells[0]!.key, cells[cells.length - 1]!.key);
  const hasMeetings = [...byDay.values()].some((day) => day.length > 0);
  const todayKey = dateKeyOf(new Date());
  const me = currentUserId();
  const label = new Date(view.year, view.month, 1).toLocaleDateString(locale, { month: "long", year: "numeric" });

  const shift = (delta: number) => {
    const d = new Date(view.year, view.month + delta, 1);
    setView({ year: d.getFullYear(), month: d.getMonth() });
    setExpandedDay(null);
  };
  const goToday = () => {
    const t = todayParts();
    setView({ year: t.year, month: t.month });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header
        data-tauri-drag-region
        className={`flex h-12 shrink-0 items-center gap-2 border-b border-line px-8 text-[13px] ${windowControlsInset}`}
      >
        <span data-tauri-drag-region className="font-medium">{t("navigation.meetings")}</span>
        <span data-tauri-drag-region className="flex-1 self-stretch" />
        <OnlineAvatars />
        <SyncBadge />
      </header>

      <div className="flex min-h-0 flex-1 flex-col px-8 pt-5 pb-6">
        <div className="mb-3 flex items-center gap-2">
          <h1 className="min-w-44 text-xl font-semibold tracking-tight">{label}</h1>
          <button
            type="button"
            aria-label={t("dates.previousMonth")}
            onClick={() => shift(-1)}
            className="grid size-7 place-items-center rounded-control text-muted hover:bg-hover hover:text-fg"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            type="button"
            aria-label={t("dates.nextMonth")}
            onClick={() => shift(1)}
            className="grid size-7 place-items-center rounded-control text-muted hover:bg-hover hover:text-fg"
          >
            <ChevronRight className="size-4" />
          </button>
          <button
            type="button"
            onClick={goToday}
            className="rounded-control border border-line px-2.5 py-1 text-[12.5px] text-muted hover:bg-hover hover:text-fg"
          >
            {t("dates.today")}
          </button>
          <span className="flex-1" />
          {!hasMeetings && <span className="text-[12.5px] text-faint">{t("meetings.empty")}</span>}
          <button
            type="button"
            onClick={() => setCreating(todayKey)}
            className="flex items-center gap-1.5 rounded-control px-2.5 py-1 text-[13px] text-muted hover:bg-hover hover:text-fg"
          >
            <Plus className="size-4" /> {t("meetings.new")}
          </button>
        </div>

        <div className="grid grid-cols-7 border-b border-line">
          {weekdayLabelKeys.map((key) => (
            <div key={key} className="px-2 pb-1.5 text-[11px] font-semibold tracking-wider text-faint uppercase">
              {t(key)}
            </div>
          ))}
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6 overflow-hidden border-l border-line">
          {cells.map((cell) => {
            const meetings = byDay.get(cell.key) ?? [];
            const expanded = expandedDay === cell.key;
            const shown = expanded ? meetings : meetings.slice(0, VISIBLE_PER_DAY);
            const hiddenCount = meetings.length - shown.length;
            const isToday = cell.key === todayKey;
            return (
              <div
                key={cell.key}
                role="button"
                tabIndex={0}
                aria-label={t("meetings.newOnDate", {
                  date: formatDateKey(cell.key, locale, { dateStyle: "long" }),
                })}
                onClick={() => setCreating(cell.key)}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    setCreating(cell.key);
                  }
                }}
                className={`group relative flex min-h-0 cursor-pointer flex-col gap-0.5 overflow-y-auto border-r border-b border-line p-1 -outline-offset-2 hover:bg-hover/40 ${
                  cell.inMonth ? "" : "bg-panel-2/40"
                }`}
              >
                <div className="flex items-center justify-between px-1 pt-0.5">
                  <span
                    className={`grid h-5.5 min-w-5.5 place-items-center rounded-full px-1 text-[12px] tabular-nums ${
                      isToday ? "bg-accent font-semibold text-on-accent" : cell.inMonth ? "text-fg" : "text-faint"
                    }`}
                  >
                    {cell.day}
                  </span>
                  <Plus aria-hidden className="size-3.5 text-faint opacity-0 group-hover:opacity-100" />
                </div>
                {shown.map((entry) => (
                  <MeetingChip key={entry.page.id} entry={entry} mine={entry.meeting.participants[me] !== undefined} />
                ))}
                {hiddenCount > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedDay(cell.key);
                    }}
                    className="rounded-[6px] px-1.5 py-0.5 text-left text-[11.5px] text-muted hover:bg-hover hover:text-fg"
                  >
                    {t("meetings.moreCount", { count: hiddenCount })}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <NewMeetingDialog date={creating} onClose={() => setCreating(null)} />
    </div>
  );
}

/** One meeting in a day cell; `mine` highlights meetings the user takes part in. */
function MeetingChip({ entry, mine }: { entry: Meeting; mine: boolean }) {
  const t = useTranslation();
  const ref = useRef<HTMLAnchorElement>(null);
  useGrowIn(entry.page.id, ref);
  const { page, meeting } = entry;
  return (
    <Link
      ref={ref}
      to="/p/$pageId"
      params={{ pageId: page.id }}
      data-motion-item={page.id}
      onClick={(e) => e.stopPropagation()}
      title={`${page.title || t("common.untitled")} · ${formatMeetingTime(meeting)}${meeting.description ? `\n${meeting.description}` : ""}`}
      className={`flex min-w-0 shrink-0 items-center gap-1.5 rounded-[6px] px-1.5 py-0.5 text-[12px] ${
        mine ? "bg-accent/15 text-fg hover:bg-accent/25" : "bg-panel-2 text-muted hover:text-fg"
      }`}
    >
      <span className="shrink-0 tabular-nums text-faint">{meeting.start ?? t("meetings.allDay")}</span>
      <span className="min-w-0 flex-1 truncate font-medium">{page.title || t("common.untitled")}</span>
    </Link>
  );
}
