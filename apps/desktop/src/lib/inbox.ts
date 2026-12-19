import { useEffect, useState } from "react";
import type * as Y from "yjs";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  assignedOpenRows,
  assignedRows,
  readPages,
  hiddenTreeIds,
  inactiveTreeIds,
  meetingEndsAt,
  meetingInvitations,
  meetingReminderAt,
  meetingReminderKey,
  meetingsOf,
  templateTreeIds,
  type MeetingInfo,
  type MeetingInvitation,
  type AssignedOpenRow,
  type PageMention,
  type PageMeta,
  type RowAssignmentEntry,
} from "@revia/core";
import { observeLoadedDocs, syncTarget } from "./docs";
import { notify } from "./notify";
import { requestAttention } from "./taskbar";
import { indexScope, onPageMentions } from "./search-index";
import { usePages, workspaceDoc } from "./workspace";
import { translate, useTranslation } from "./i18n";

/**
 * Personal inbox: @mentions of the signed-in user, rows someone assigned to them (person
 * properties, ADR 0010), due-date reminders for rows assigned to them, and meetings they
 * were invited to or take part in today. Meetings live in the workspace doc, which is
 * always loaded, so they are read from it directly instead of being recorded. Everything here is derived on this device from docs it loads
 * (background sync plus the change signal in change-signal.ts); only read, dismissed and
 * notified marks are personal state, kept locally per teamspace and user.
 */

/** Reminders for the due day fire from this local hour on. */
const REMINDER_HOUR = 9;
const CLOCK_MS = 60_000;
const DUE_DEBOUNCE_MS = 1500;

export type MentionEntry = { mentionId: string; pageId: string; by: string; at: number };
/** An open row assigned to the user. `date` is null without a due date. */
export type TaskEntry = { rowId: string; databaseId: string; date: string | null };
export type DueEntry = TaskEntry & { date: string };
/** A person value of a row that lists the user, with who last added someone to it. */
export type AssignEntry = { rowId: string; databaseId: string; propertyId: string; by: string; at: number };

type Box = {
  /** When this inbox was first used; older mentions and due dates do not notify. */
  since: number;
  mentions: Record<string, MentionEntry[]>;
  /** Per database id: every open assigned row, also undated ones (for My tasks). */
  due: Record<string, TaskEntry[]>;
  /** Per database id. Missing in boxes persisted before assignments existed. */
  assigned: Record<string, AssignEntry[]>;
  read: Record<string, true>;
  dismissed: Record<string, true>;
  notified: Record<string, true>;
};

type InboxState = {
  boxes: Record<string, Box>;
  update: (key: string, fn: (box: Box) => Box) => void;
};

const emptyBox = (): Box => ({
  since: Date.now(),
  mentions: {},
  due: {},
  assigned: {},
  read: {},
  dismissed: {},
  notified: {},
});

/** Fills fields that boxes persisted by older versions lack. */
const normalizeBox = (box: Box): Box => (box.assigned ? box : { ...box, assigned: {} });

export const useInboxStore = create<InboxState>()(
  persist(
    (set) => ({
      boxes: {},
      update: (key, fn) =>
        set((s) => {
          const box = s.boxes[key];
          return { boxes: { ...s.boxes, [key]: fn(box ? normalizeBox(box) : emptyBox()) } };
        }),
    }),
    { name: "revia-inbox" },
  ),
);

/** Inbox key of the active teamspace and user; null outside a signed-in teamspace. */
function boxKey(): string | null {
  const me = syncTarget()?.user;
  return me ? `${indexScope()}:${me.id}` : null;
}

const dueKey = (entry: { rowId: string; date: string }) => `${entry.rowId}|${entry.date}`;
const assignKey = (entry: { rowId: string; propertyId: string; at: number }) =>
  `assign|${entry.rowId}|${entry.propertyId}|${entry.at}`;
const inviteKey = (invite: MeetingInvitation) => `invite|${invite.pageId}|${invite.at}`;

export function localDate(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function pageTitle(pageId: string): string {
  return readPages(workspaceDoc).find((p) => p.id === pageId)?.title || translate("common.untitled");
}

function personName(id: string): string {
  const entry = workspaceDoc.getMap<{ login?: string }>("members").get(id);
  return entry?.login ?? translate("common.someone");
}

// ---------------------------------------------------------------------------
// Recording

function recordMentions(pageId: string, mentions: PageMention[]) {
  const key = boxKey();
  const me = syncTarget()?.user;
  if (!key || !me) return;
  const mine: MentionEntry[] = mentions
    .filter((m) => m.kind === "person" && m.id === String(me.id) && m.mentionId && m.by !== String(me.id))
    .map((m) => ({ mentionId: m.mentionId!, pageId, by: m.by ?? "", at: m.at ?? 0 }));

  const fresh: MentionEntry[] = [];
  useInboxStore.getState().update(key, (box) => {
    const previous = box.mentions[pageId] ?? [];
    if (mine.length === 0 && previous.length === 0) return box;
    const read = { ...box.read };
    const notified = { ...box.notified };
    for (const mention of mine) {
      if (read[mention.mentionId] || notified[mention.mentionId]) continue;
      if (mention.at < box.since) {
        // Baseline: mentions from before this inbox existed start out read.
        read[mention.mentionId] = true;
      } else {
        notified[mention.mentionId] = true;
        fresh.push(mention);
      }
    }
    return { ...box, mentions: { ...box.mentions, [pageId]: mine }, read, notified };
  });
  if (fresh.length > 0) requestAttention();
  for (const mention of fresh) {
    void notify(translate("inbox.notification.mention", { name: personName(mention.by) }), pageTitle(mention.pageId), mention.pageId);
  }
}

function recordTasks(databaseId: string, rows: AssignedOpenRow[]) {
  const key = boxKey();
  if (!key) return;
  useInboxStore.getState().update(key, (box) => {
    const previous = box.due[databaseId] ?? [];
    if (rows.length === 0 && previous.length === 0) return box;
    return { ...box, due: { ...box.due, [databaseId]: rows.map((r) => ({ ...r, databaseId })) } };
  });
  checkReminders();
}

/**
 * Records the person values that list the user. While the user stays in a value, the entry
 * first seen is kept: someone else joining the same value rewrites its `assignedBy` (new
 * writer and time), which must not read as a new assignment of this user. Entries the user
 * wrote themselves are kept too (for that continuity) but never shown or notified.
 */
function recordAssigned(databaseId: string, current: RowAssignmentEntry[]) {
  const key = boxKey();
  if (!key) return;
  useInboxStore.getState().update(key, (box) => {
    const previous = box.assigned[databaseId] ?? [];
    if (current.length === 0 && previous.length === 0) return box;
    const known = new Map(previous.map((e) => [`${e.rowId}|${e.propertyId}`, e]));
    const next = current.map((e) => known.get(`${e.rowId}|${e.propertyId}`) ?? { ...e, databaseId });
    return { ...box, assigned: { ...box.assigned, [databaseId]: next } };
  });
  checkAssignments();
}

/** Tracks rows assigned to the signed-in user in every loaded database doc. */
function attachDatabaseTracker(name: string, doc: Y.Doc): (() => void) | void {
  const match = /^database:(.+)$/.exec(name);
  const me = syncTarget()?.user;
  if (!match?.[1] || !me) return;
  const databaseId = match[1];
  let timer: number | undefined;
  const run = () => {
    timer = undefined;
    recordAssigned(databaseId, assignedRows(doc, String(me.id)));
    recordTasks(databaseId, assignedOpenRows(doc, String(me.id)));
  };
  const onUpdate = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(run, DUE_DEBOUNCE_MS);
  };
  run();
  doc.on("update", onUpdate);
  return () => {
    doc.off("update", onUpdate);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      run();
    }
  };
}

onPageMentions(recordMentions);
observeLoadedDocs(attachDatabaseTracker);

// ---------------------------------------------------------------------------
// Reminders

/** Rows that still exist as live rows (not archived, not templates). */
function liveRowIds(): Set<string> {
  const pages = readPages(workspaceDoc);
  const hidden = hiddenTreeIds(pages);
  return new Set(pages.filter((p) => !p.archived && !hidden.has(p.id)).map((p) => p.id));
}

const isDated = (entry: TaskEntry): entry is DueEntry => entry.date !== null;

/** Sends one OS notification per assigned row on its due day (from 09:00), once. */
export function checkReminders(now = new Date()) {
  const key = boxKey();
  if (!key) return;
  const box = useInboxStore.getState().boxes[key];
  if (!box) return;
  const today = localDate(now);
  const afterHour = now.getHours() >= REMINDER_HOUR;
  const sinceDay = localDate(new Date(box.since));
  const live = liveRowIds();
  const due: DueEntry[] = [];
  for (const entry of Object.values(box.due).flat().filter(isDated)) {
    const k = dueKey(entry);
    if (box.notified[k] || box.dismissed[k] || !live.has(entry.rowId)) continue;
    // Do not notify for due dates that passed before the inbox existed.
    if (entry.date < sinceDay) continue;
    if (entry.date < today || (entry.date === today && afterHour)) due.push(entry);
  }
  if (due.length === 0) return;
  useInboxStore.getState().update(key, (b) => {
    const notified = { ...b.notified };
    for (const entry of due) notified[dueKey(entry)] = true;
    return { ...b, notified };
  });
  for (const entry of due) {
    void notify(entry.date === today ? translate("tasks.dueToday") : translate("tasks.bucket.overdue"), pageTitle(entry.rowId), entry.rowId);
  }
}

/**
 * Sends one OS notification per new assignment by someone else, once. Assignments from
 * before this inbox existed start out read. Rows that are not live yet (or not known yet,
 * while the workspace loads) stay eligible for a later check.
 */
export function checkAssignments() {
  const key = boxKey();
  const me = syncTarget()?.user;
  if (!key || !me) return;
  const stored = useInboxStore.getState().boxes[key];
  if (!stored) return;
  const box = normalizeBox(stored);
  const live = liveRowIds();
  const baseline: string[] = [];
  const fresh: AssignEntry[] = [];
  for (const entry of Object.values(box.assigned).flat()) {
    const k = assignKey(entry);
    if (entry.by === String(me.id) || box.read[k] || box.notified[k] || box.dismissed[k]) continue;
    if (entry.at < box.since) baseline.push(k);
    else if (live.has(entry.rowId)) fresh.push(entry);
  }
  if (baseline.length === 0 && fresh.length === 0) return;
  useInboxStore.getState().update(key, (b) => {
    const read = { ...b.read };
    const notified = { ...b.notified };
    for (const k of baseline) read[k] = true;
    for (const entry of fresh) notified[assignKey(entry)] = true;
    return { ...b, read, notified };
  });
  for (const entry of fresh) {
    void notify(translate("inbox.notification.assignment", { name: personName(entry.by) }), pageTitle(entry.rowId), entry.rowId);
  }
}

/**
 * Notifies about meeting invitations by someone else, once (invitations from before this
 * inbox existed start out read), and reminds the user of their meetings shortly before
 * they start (see `meetingReminderAt`), once per date and start time. Reminders whose time
 * passed before this inbox existed, or whose meeting is already over, never fire.
 */
export function checkMeetings(now = new Date()) {
  const key = boxKey();
  const me = syncTarget()?.user;
  if (!key || !me) return;
  const stored = useInboxStore.getState().boxes[key];
  if (!stored) return;
  const box = normalizeBox(stored);
  const pages = readPages(workspaceDoc);
  const userId = String(me.id);

  const baseline: string[] = [];
  const invited: MeetingInvitation[] = [];
  for (const invite of meetingInvitations(pages, userId)) {
    const k = inviteKey(invite);
    if (box.read[k] || box.notified[k] || box.dismissed[k]) continue;
    if (invite.at < box.since) baseline.push(k);
    else invited.push(invite);
  }
  const reminders: { pageId: string; meeting: MeetingInfo }[] = [];
  for (const { page, meeting } of meetingsOf(pages, userId)) {
    const k = meetingReminderKey(page.id, meeting);
    if (box.notified[k] || box.dismissed[k]) continue;
    const at = meetingReminderAt(meeting).getTime();
    if (at < box.since || now.getTime() < at || now.getTime() >= meetingEndsAt(meeting).getTime()) continue;
    reminders.push({ pageId: page.id, meeting });
  }
  if (baseline.length === 0 && invited.length === 0 && reminders.length === 0) return;

  useInboxStore.getState().update(key, (b) => {
    const read = { ...b.read };
    const notified = { ...b.notified };
    for (const k of baseline) read[k] = true;
    for (const invite of invited) notified[inviteKey(invite)] = true;
    for (const r of reminders) notified[meetingReminderKey(r.pageId, r.meeting)] = true;
    return { ...b, read, notified };
  });
  for (const invite of invited) {
    void notify(translate("inbox.notification.invitation", { name: personName(invite.by) }), pageTitle(invite.pageId), invite.pageId);
  }
  for (const { pageId, meeting } of reminders) {
    void notify(meeting.start ? translate("inbox.notification.meetingAt", { time: meeting.start }) : translate("inbox.notification.meetingToday"), pageTitle(pageId), pageId);
  }
}

/** Runs the reminder check every minute and when the window comes back (timers stall in sleep). */
export function useReminderClock() {
  const pages = usePages();
  // Invitations arrive with workspace changes; check them without waiting for the clock.
  useEffect(() => checkMeetings(), [pages]);
  useEffect(() => {
    const check = () => {
      checkReminders();
      checkAssignments();
      checkMeetings();
    };
    check();
    const timer = window.setInterval(check, CLOCK_MS);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
}

// ---------------------------------------------------------------------------
// Reading

export type InboxItem =
  | { type: "mention"; key: string; page: PageMeta; by: string; at: number; read: boolean }
  | {
      type: "assigned";
      key: string;
      page: PageMeta;
      databaseId: string;
      propertyId: string;
      by: string;
      at: number;
      read: boolean;
    }
  | { type: "due"; key: string; page: PageMeta; databaseId: string; date: string; overdue: boolean; read: boolean }
  | { type: "invited"; key: string; page: PageMeta; by: string; at: number; read: boolean }
  /** A meeting of the user today that is not over yet. */
  | { type: "meeting"; key: string; page: PageMeta; meeting: MeetingInfo; read: boolean };

/**
 * Inbox items of the active teamspace: unread mentions, assignments and invitations first
 * (newest first), then today's meetings and due and overdue rows, then read ones.
 */
export function useInbox(): { items: InboxItem[]; unread: number } {
  const pages = usePages();
  const key = useBoxKey();
  const stored = useInboxStore((s) => (key ? s.boxes[key] : undefined));
  const today = useToday();
  if (!stored) return { items: [], unread: 0 };
  const box = normalizeBox(stored);
  const me = syncTarget()?.user;

  const hidden = hiddenTreeIds(pages);
  const byId = new Map(pages.filter((p) => !p.archived && !hidden.has(p.id)).map((p) => [p.id, p]));
  const mentions: InboxItem[] = Object.values(box.mentions)
    .flat()
    .flatMap((m) => {
      const page = byId.get(m.pageId);
      return page ? [{ type: "mention" as const, key: m.mentionId, page, by: m.by, at: m.at, read: !!box.read[m.mentionId] }] : [];
    });
  const assigned: InboxItem[] = Object.values(box.assigned)
    .flat()
    .filter((a) => a.by !== String(me?.id) && !box.dismissed[assignKey(a)])
    .flatMap((a) => {
      const page = byId.get(a.rowId);
      const k = assignKey(a);
      return page
        ? [{ type: "assigned" as const, key: k, page, databaseId: a.databaseId, propertyId: a.propertyId, by: a.by, at: a.at, read: !!box.read[k] }]
        : [];
    });
  const userId = String(me?.id);
  const invited: InboxItem[] = meetingInvitations(pages, userId)
    .filter((i) => !box.dismissed[inviteKey(i)])
    .flatMap((i) => {
      const page = byId.get(i.pageId);
      const k = inviteKey(i);
      return page ? [{ type: "invited" as const, key: k, page, by: i.by, at: i.at, read: !!box.read[k] }] : [];
    });
  const now = Date.now();
  const meetings: InboxItem[] = meetingsOf(pages, userId)
    .filter(({ page, meeting }) => meeting.date === today && meetingEndsAt(meeting).getTime() > now && !box.dismissed[meetingReminderKey(page.id, meeting)])
    .map(({ page, meeting }) => {
      const k = meetingReminderKey(page.id, meeting);
      return { type: "meeting" as const, key: k, page, meeting, read: !!box.read[k] };
    });
  const news = [...mentions, ...assigned, ...invited].sort(
    (a, b) => Number(a.read) - Number(b.read) || timeOf(b) - timeOf(a),
  );
  const due: InboxItem[] = Object.values(box.due)
    .flat()
    .filter(isDated)
    .filter((d) => d.date <= today && !box.dismissed[dueKey(d)])
    .flatMap((d) => {
      const page = byId.get(d.rowId);
      const k = dueKey(d);
      return page ? [{ type: "due" as const, key: k, page, databaseId: d.databaseId, date: d.date, overdue: d.date < today, read: !!box.read[k] }] : [];
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const items = [...news.filter((item) => !item.read), ...meetings, ...due, ...news.filter((item) => item.read)];
  return { items, unread: items.filter((item) => !item.read).length };
}

const timeOf = (item: InboxItem): number => (item.type === "due" || item.type === "meeting" ? 0 : item.at);

function useBoxKey(): string | null {
  const [key, setKey] = useState(boxKey);
  useEffect(() => setKey(boxKey()), []);
  return key;
}

export type Task = { page: PageMeta; databaseId: string; title: string; date: string | null };

/**
 * Open rows assigned to the signed-in user across the teamspace's databases, as last seen
 * in each loaded database doc. Rows that are archived, trashed or templates (themselves or
 * through a parent) are left out.
 */
export function useMyTasks(): { tasks: Task[]; today: string } {
  const t = useTranslation();
  const pages = usePages();
  const key = useBoxKey();
  const stored = useInboxStore((s) => (key ? s.boxes[key] : undefined));
  const today = useToday();
  if (!stored) return { tasks: [], today };

  const hidden = new Set([...inactiveTreeIds(pages), ...templateTreeIds(pages)]);
  const byId = new Map(pages.map((p) => [p.id, p]));
  const tasks = Object.values(stored.due)
    .flat()
    .flatMap(({ rowId, databaseId, date }) => {
      const page = byId.get(rowId);
      return page && !hidden.has(rowId) ? [{ page, databaseId, title: page.title || t("common.untitled"), date }] : [];
    });
  return { tasks, today };
}

function useToday(): string {
  const [today, setToday] = useState(localDate);
  useEffect(() => {
    const timer = window.setInterval(() => setToday(localDate()), CLOCK_MS);
    return () => window.clearInterval(timer);
  }, []);
  return today;
}

export function markInboxItemRead(itemKey: string) {
  markInboxItemsRead([itemKey]);
}

/** Marks the items shown at the time of the click read, including due dates and meetings. */
export function markAllRead(items: readonly InboxItem[]) {
  markInboxItemsRead(items.filter((item) => !item.read).map((item) => item.key));
}

function markInboxItemsRead(itemKeys: readonly string[]) {
  const key = boxKey();
  if (!key || itemKeys.length === 0) return;
  useInboxStore.getState().update(key, (box) => {
    const read = { ...box.read };
    for (const itemKey of itemKeys) read[itemKey] = true;
    return { ...box, read };
  });
}

/** Hides a due, assignment, invitation or meeting item (its inbox item key). */
export function dismissDue(itemKey: string) {
  const key = boxKey();
  if (key) useInboxStore.getState().update(key, (box) => ({ ...box, dismissed: { ...box.dismissed, [itemKey]: true } }));
}
