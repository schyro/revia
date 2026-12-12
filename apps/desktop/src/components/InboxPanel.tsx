import { useNavigate } from "@tanstack/react-router";
import { CalendarClock, CalendarDays, X } from "lucide-react";
import type { PageMeta } from "@revia/core";
import { dismissDue, markAllRead, markInboxItemRead, useInbox, type InboxItem } from "../lib/inbox";
import { memberAvatar, useMembers } from "../lib/members";
import { useSession } from "../lib/session";
import { usePages } from "../lib/workspace";
import { formatDate } from "./database/meta";
import { formatMeetingTime } from "./meetings/MeetingFields";
import { PageIcon } from "./PageIcon";
import { Avatar } from "./SyncBadge";
import { Trans } from "./ui/Trans";
import { getLocale, translate, useLocale, useTranslation } from "../lib/i18n";

type MentionItem = Extract<InboxItem, { type: "mention" }>;
type DueItem = Extract<InboxItem, { type: "due" }>;
type AssignedItem = Extract<InboxItem, { type: "assigned" }>;
type InvitedItem = Extract<InboxItem, { type: "invited" }>;
type MeetingItem = Extract<InboxItem, { type: "meeting" }>;

/** "5 min ago", "Yesterday", or a date for anything older. */
export function relativeTime(at: number, now = Date.now(), locale = getLocale()): string {
  const diff = now - at;
  const minute = 60_000;
  if (diff < minute) return translate("dates.relative.justNow");
  if (diff < 60 * minute) return translate("dates.relative.minutesAgo", { count: Math.floor(diff / minute) });
  if (diff < 24 * 60 * minute) {
    const hours = Math.floor(diff / (60 * minute));
    return translate(hours === 1 ? "dates.relative.hoursAgo.one" : "dates.relative.hoursAgo.other", { count: hours });
  }
  const date = new Date(at);
  const today = new Date(now);
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return translate("dates.yesterday");
  const sameYear = date.getFullYear() === today.getFullYear();
  return date.toLocaleDateString(locale, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/** Inbox content for the sidebar popover. `onNavigate` runs after a row opens a page. */
export function InboxPanel({ onNavigate }: { onNavigate: () => void }) {
  const t = useTranslation();
  const signedIn = useSession((s) => s.activeRepoId !== null && s.user !== null);
  const { items, unread } = useInbox();
  const due = items.filter((i): i is DueItem => i.type === "due");
  const mentions = items.filter((i): i is MentionItem => i.type === "mention");
  const assigned = items.filter((i): i is AssignedItem => i.type === "assigned");
  const invited = items.filter((i): i is InvitedItem => i.type === "invited");
  const meetings = items.filter((i): i is MeetingItem => i.type === "meeting");

  return (
    <div className="flex max-h-[min(560px,70vh)] w-[min(30rem,calc(100vw-1rem))] flex-col">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3 text-[13px]">
        <span className="font-medium">{t("navigation.inbox")}</span>
        <span className="flex-1" />
        {signedIn && (
          <button
            type="button"
            onClick={() => markAllRead(items)}
            disabled={unread === 0}
            className="rounded-control px-2 py-1 text-[12.5px] text-muted hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-40"
          >
            {t("inbox.markAllRead")}
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {!signedIn ? (
          <p className="px-3 py-8 text-center text-sm text-muted">{t("inbox.teamspaceRequired")}</p>
        ) : items.length === 0 && unread === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-sm font-medium">{t("inbox.empty")}</p>
            <p className="mt-1 text-[12.5px] text-faint">{t("inbox.emptyDescription")}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            {meetings.length > 0 && (
              <Section title={t("inbox.meetingsToday")}>
                {meetings.map((item) => (
                  <MeetingRow key={item.key} item={item} onNavigate={onNavigate} />
                ))}
              </Section>
            )}
            {invited.length > 0 && (
              <Section title={t("inbox.invitations")}>
                {invited.map((item) => (
                  <InvitedRow key={item.key} item={item} onNavigate={onNavigate} />
                ))}
              </Section>
            )}
            {due.length > 0 && (
              <Section title={t("inbox.dueSection")}>
                {due.map((item) => (
                  <DueRow key={item.key} item={item} onNavigate={onNavigate} />
                ))}
              </Section>
            )}
            {assigned.length > 0 && (
              <Section title={t("inbox.assignedSection")}>
                {assigned.map((item) => (
                  <AssignedRow key={item.key} item={item} onNavigate={onNavigate} />
                ))}
              </Section>
            )}
            {mentions.length > 0 && (
              <Section title={t("inbox.mentions")}>
                {mentions.map((item) => (
                  <MentionRow key={item.key} item={item} onNavigate={onNavigate} />
                ))}
              </Section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-1.5 px-2.5 text-[11px] font-semibold tracking-wider text-faint uppercase">{title}</h2>
      <div className="flex flex-col gap-0.5">{children}</div>
    </section>
  );
}

const rowClass = "flex min-w-0 flex-1 items-center gap-3 rounded-control px-2.5 py-1.5 text-left text-[13px] hover:bg-hover";

function PageLabel({ page }: { page: PageMeta }) {
  const t = useTranslation();
  return (
    <span className="inline-flex min-w-0 items-center gap-1 align-middle">
      <PageIcon page={page} size={14} className="text-muted" />
      <span className="truncate font-medium">{page.title || t("common.untitled")}</span>
    </span>
  );
}

function MentionRow({ item, onNavigate }: { item: MentionItem; onNavigate: () => void }) {
  const locale = useLocale();
  const navigate = useNavigate();
  const members = useMembers();
  const person = memberAvatar(members, item.by);

  const open = () => {
    markInboxItemRead(item.key);
    void navigate({ to: "/p/$pageId", params: { pageId: item.page.id } });
    onNavigate();
  };

  return (
    <div className="group flex items-center">
      <button type="button" onClick={open} className={rowClass}>
        <span className={`size-1.5 shrink-0 rounded-full ${item.read ? "bg-transparent" : "bg-accent"}`} />
        <Avatar user={person} size={22} />
        <span className={`min-w-0 flex-1 truncate ${item.read ? "text-muted" : "font-medium"}`}>
          <Trans messageKey="inbox.mentionActivity" values={{ name: person.login, page: <PageLabel page={item.page} /> }} />
        </span>
        <span className="shrink-0 text-[12px] text-faint">{relativeTime(item.at, undefined, locale)}</span>
      </button>
    </div>
  );
}

function AssignedRow({ item, onNavigate }: { item: AssignedItem; onNavigate: () => void }) {
  const locale = useLocale();
  const navigate = useNavigate();
  const members = useMembers();
  const person = memberAvatar(members, item.by);

  const open = () => {
    markInboxItemRead(item.key);
    void navigate({ to: "/p/$pageId", params: { pageId: item.page.id } });
    onNavigate();
  };

  return (
    <div className="group flex items-center">
      <button type="button" onClick={open} className={rowClass}>
        <span className={`size-1.5 shrink-0 rounded-full ${item.read ? "bg-transparent" : "bg-accent"}`} />
        <Avatar user={person} size={22} />
        <span className={`min-w-0 flex-1 truncate ${item.read ? "text-muted" : "font-medium"}`}>
          <Trans messageKey="inbox.assignmentActivity" values={{ name: person.login, page: <PageLabel page={item.page} /> }} />
        </span>
        <span className="shrink-0 text-[12px] text-faint">{relativeTime(item.at, undefined, locale)}</span>
      </button>
      <DismissButton onClick={() => dismissDue(item.key)} />
    </div>
  );
}

function InvitedRow({ item, onNavigate }: { item: InvitedItem; onNavigate: () => void }) {
  const locale = useLocale();
  const navigate = useNavigate();
  const members = useMembers();
  const person = memberAvatar(members, item.by);
  const meeting = item.page.meeting;

  const open = () => {
    markInboxItemRead(item.key);
    void navigate({ to: "/p/$pageId", params: { pageId: item.page.id } });
    onNavigate();
  };

  return (
    <div className="group flex items-center">
      <button type="button" onClick={open} className={rowClass}>
        <span className={`size-1.5 shrink-0 rounded-full ${item.read ? "bg-transparent" : "bg-accent"}`} />
        <Avatar user={person} size={22} />
        <span className={`min-w-0 flex-1 truncate ${item.read ? "text-muted" : "font-medium"}`}>
          <Trans messageKey="inbox.invitationActivity" values={{ name: person.login, page: <PageLabel page={item.page} /> }} />
        </span>
        {meeting && <span className="shrink-0 text-[12px] text-faint">{formatDate(meeting.date, locale)}</span>}
      </button>
      <DismissButton onClick={() => dismissDue(item.key)} />
    </div>
  );
}

function MeetingRow({ item, onNavigate }: { item: MeetingItem; onNavigate: () => void }) {
  const navigate = useNavigate();

  const open = () => {
    markInboxItemRead(item.key);
    void navigate({ to: "/p/$pageId", params: { pageId: item.page.id } });
    onNavigate();
  };

  return (
    <div className="group flex items-center">
      <button type="button" onClick={open} className={rowClass}>
        <CalendarDays className={`size-4 shrink-0 ${item.read ? "text-muted" : "text-accent"}`} />
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <PageLabel page={item.page} />
        </span>
        <span className="shrink-0 text-[12px] text-faint tabular-nums">{formatMeetingTime(item.meeting)}</span>
      </button>
      <DismissButton onClick={() => dismissDue(item.key)} />
    </div>
  );
}

function DismissButton({ onClick }: { onClick: () => void }) {
  const t = useTranslation();
  return (
    <button
      type="button"
      title={t("common.dismiss")}
      aria-label={t("common.dismiss")}
      onClick={onClick}
      className="ml-1 grid size-7 shrink-0 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
    >
      <X className="size-4" />
    </button>
  );
}

function DueRow({ item, onNavigate }: { item: DueItem; onNavigate: () => void }) {
  const t = useTranslation();
  const navigate = useNavigate();
  const database = usePages().find((p) => p.id === item.databaseId);

  const open = () => {
    markInboxItemRead(item.key);
    void navigate({ to: "/p/$pageId", params: { pageId: item.page.id } });
    onNavigate();
  };

  return (
    <div className="group flex items-center">
      <button type="button" onClick={open} className={rowClass}>
        <CalendarClock className={`size-4 shrink-0 ${item.read ? "text-muted" : item.overdue ? "text-red-500" : "text-accent"}`} />
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <PageLabel page={item.page} />
          {database && <span className="truncate text-muted">{t("inbox.inDatabase", { name: database.title || t("common.untitled") })}</span>}
        </span>
        <span className={`shrink-0 text-[12px] ${item.overdue ? "text-red-500" : "text-faint"}`}>
          {item.overdue ? t("tasks.bucket.overdue") : t("tasks.dueToday")} · {formatDate(item.date)}
        </span>
      </button>
      <DismissButton onClick={() => dismissDue(item.key)} />
    </div>
  );
}
