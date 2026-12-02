import { useEffect, useState } from "react";
import type * as Y from "yjs";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { assignedDueRows, readPages, templateTreeIds, type PageMention, type PageMeta } from "@revia/core";
import { observeLoadedDocs, syncTarget } from "./docs";
import { notify } from "./notify";
import { indexScope, onPageMentions } from "./search-index";
import { usePages, workspaceDoc } from "./workspace";

/**
 * Personal inbox: @mentions of the signed-in user and due-date reminders for rows
 * assigned to them. Everything here is derived on this device from docs it loads
 * (background sync plus the change signal in change-signal.ts); only read, dismissed and
 * notified marks are personal state, kept locally per teamspace and user.
 */

/** Reminders for the due day fire from this local hour on. */
const REMINDER_HOUR = 9;
const CLOCK_MS = 60_000;
const DUE_DEBOUNCE_MS = 1500;

export type MentionEntry = { mentionId: string; pageId: string; by: string; at: number };
export type DueEntry = { rowId: string; databaseId: string; date: string };

type Box = {
  /** When this inbox was first used; older mentions and due dates do not notify. */
  since: number;
  mentions: Record<string, MentionEntry[]>;
  due: Record<string, DueEntry[]>;
  read: Record<string, true>;
  dismissed: Record<string, true>;
  notified: Record<string, true>;
};

type InboxState = {
  boxes: Record<string, Box>;
  update: (key: string, fn: (box: Box) => Box) => void;
};

const emptyBox = (): Box => ({ since: Date.now(), mentions: {}, due: {}, read: {}, dismissed: {}, notified: {} });

export const useInboxStore = create<InboxState>()(
  persist(
    (set) => ({
      boxes: {},
      update: (key, fn) => set((s) => ({ boxes: { ...s.boxes, [key]: fn(s.boxes[key] ?? emptyBox()) } })),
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

export function localDate(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function pageTitle(pageId: string): string {
  return readPages(workspaceDoc).find((p) => p.id === pageId)?.title || "Untitled";
}

function personName(id: string): string {
  const entry = workspaceDoc.getMap<{ login?: string }>("members").get(id);
  return entry?.login ?? "Someone";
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
  for (const mention of fresh) {
    void notify(`${personName(mention.by)} mentioned you`, pageTitle(mention.pageId));
  }
}

function recordDue(databaseId: string, rows: { rowId: string; date: string }[]) {
  const key = boxKey();
  if (!key) return;
  useInboxStore.getState().update(key, (box) => {
    const previous = box.due[databaseId] ?? [];
    if (rows.length === 0 && previous.length === 0) return box;
    return { ...box, due: { ...box.due, [databaseId]: rows.map((r) => ({ ...r, databaseId })) } };
  });
  checkReminders();
}

/** Tracks rows assigned to the signed-in user in every loaded database doc. */
function attachDueTracker(name: string, doc: Y.Doc): (() => void) | void {
  const match = /^database:(.+)$/.exec(name);
  const me = syncTarget()?.user;
  if (!match?.[1] || !me) return;
  const databaseId = match[1];
  let timer: number | undefined;
  const run = () => {
    timer = undefined;
    recordDue(databaseId, assignedDueRows(doc, String(me.id)));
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
observeLoadedDocs(attachDueTracker);

// ---------------------------------------------------------------------------
// Reminders

/** Rows that still exist as live rows (not archived, not templates). */
function liveRowIds(): Set<string> {
  const pages = readPages(workspaceDoc);
  const hidden = templateTreeIds(pages);
  return new Set(pages.filter((p) => !p.archived && !hidden.has(p.id)).map((p) => p.id));
}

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
  for (const entry of Object.values(box.due).flat()) {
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
    void notify(entry.date === today ? "Due today" : "Overdue", pageTitle(entry.rowId));
  }
}

/** Runs the reminder check every minute and when the window comes back (timers stall in sleep). */
export function useReminderClock() {
  useEffect(() => {
    const check = () => checkReminders();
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
  | { type: "due"; key: string; page: PageMeta; databaseId: string; date: string; overdue: boolean };

/** Inbox items of the active teamspace: unread mentions first, then due and overdue rows by date. */
export function useInbox(): { items: InboxItem[]; unread: number } {
  const pages = usePages();
  const key = useBoxKey();
  const box = useInboxStore((s) => (key ? s.boxes[key] : undefined));
  const today = useToday();
  if (!box) return { items: [], unread: 0 };

  const hidden = templateTreeIds(pages);
  const byId = new Map(pages.filter((p) => !p.archived && !hidden.has(p.id)).map((p) => [p.id, p]));
  const mentions: InboxItem[] = Object.values(box.mentions)
    .flat()
    .flatMap((m) => {
      const page = byId.get(m.pageId);
      return page ? [{ type: "mention" as const, key: m.mentionId, page, by: m.by, at: m.at, read: !!box.read[m.mentionId] }] : [];
    })
    .sort((a, b) => Number(a.read) - Number(b.read) || b.at - a.at);
  const due: InboxItem[] = Object.values(box.due)
    .flat()
    .filter((d) => d.date <= today && !box.dismissed[dueKey(d)])
    .flatMap((d) => {
      const page = byId.get(d.rowId);
      return page ? [{ type: "due" as const, key: dueKey(d), page, databaseId: d.databaseId, date: d.date, overdue: d.date < today }] : [];
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const unread = mentions.filter((m) => m.type === "mention" && !m.read).length + due.length;
  return { items: [...mentions.filter((m) => m.type === "mention" && !m.read), ...due, ...mentions.filter((m) => m.type === "mention" && m.read)], unread };
}

function useBoxKey(): string | null {
  const [key, setKey] = useState(boxKey);
  useEffect(() => setKey(boxKey()), []);
  return key;
}

function useToday(): string {
  const [today, setToday] = useState(localDate);
  useEffect(() => {
    const timer = window.setInterval(() => setToday(localDate()), CLOCK_MS);
    return () => window.clearInterval(timer);
  }, []);
  return today;
}

export function markMentionRead(mentionId: string) {
  const key = boxKey();
  if (key) useInboxStore.getState().update(key, (box) => ({ ...box, read: { ...box.read, [mentionId]: true } }));
}

export function markAllMentionsRead() {
  const key = boxKey();
  if (!key) return;
  useInboxStore.getState().update(key, (box) => {
    const read = { ...box.read };
    for (const m of Object.values(box.mentions).flat()) read[m.mentionId] = true;
    return { ...box, read };
  });
}

export function dismissDue(itemKey: string) {
  const key = boxKey();
  if (key) useInboxStore.getState().update(key, (box) => ({ ...box, dismissed: { ...box.dismissed, [itemKey]: true } }));
}
