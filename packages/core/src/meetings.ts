import * as Y from "yjs";
import { MeetingInfo, type PageMeta } from "./schema";
import { createPage } from "./workspace";
import { inactiveTreeIds, hiddenTreeIds } from "./trash";

// A meeting is an ordinary root page (its page doc holds the agenda and notes) whose
// workspace entry carries a nested `meeting` map: date, optional start and end times, a
// short description and the participants. The tree hides meetings (`childrenOf`); the
// Meetings calendar lists them. Participants are a nested map keyed by user id holding who
// invited them, so concurrent invitations merge and each one has its own writer for the
// inbox.

type PageMap = Y.Map<unknown>;

/** Minutes before the start time that a timed meeting's reminder fires. */
export const MEETING_REMINDER_LEAD_MINUTES = 10;
/** Local hour at which an all-day meeting's reminder fires. */
export const ALL_DAY_REMINDER_HOUR = 9;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Y.AbstractType);

/** A shared map holding the entries of a plain object; unknown fields are kept. */
function toYMap(record: Record<string, unknown>): Y.Map<unknown> {
  const map = new Y.Map<unknown>();
  for (const [key, value] of Object.entries(record)) {
    map.set(key, key === "participants" && isPlainObject(value) ? toYMap(value) : value);
  }
  return map;
}

/**
 * The nested `meeting` map of a page. Notes moved from the local workspace by an older
 * version stored it as a plain object; such a value that passes the schema is converted to
 * a `Y.Map` in place. Call inside a transaction.
 */
function meetingMap(doc: Y.Doc, id: string): Y.Map<unknown> {
  const page = doc.getMap<PageMap>("pages").get(id);
  const meeting = page?.get("meeting");
  if (meeting instanceof Y.Map) return meeting as Y.Map<unknown>;
  if (page && isPlainObject(meeting) && MeetingInfo.safeParse(meeting).success) {
    const converted = toYMap(meeting);
    page.set("meeting", converted);
    return converted;
  }
  throw new Error(`Meeting not found: ${id}`);
}

function participantsMap(meeting: Y.Map<unknown>): Y.Map<unknown> {
  const existing = meeting.get("participants");
  if (existing instanceof Y.Map) return existing as Y.Map<unknown>;
  const created = isPlainObject(existing) ? toYMap(existing) : new Y.Map<unknown>();
  meeting.set("participants", created);
  return created;
}

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const isTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** Drops an end time that is missing its start or does not come after it. */
function validEnd(start: string | undefined, end: string | undefined): string | undefined {
  return start && end && end > start ? end : undefined;
}

export function createMeeting(
  doc: Y.Doc,
  input: {
    title: string;
    date: string;
    start?: string;
    end?: string;
    description?: string;
    /** Invited by `createdBy`, who is always a participant too. */
    participants?: string[];
    createdBy: string;
    at: number;
  },
): string {
  if (!isDate(input.date)) throw new Error(`Invalid meeting date: ${input.date}`);
  const start = input.start && isTime(input.start) ? input.start : undefined;
  const end = validEnd(start, input.end && isTime(input.end) ? input.end : undefined);
  let id = "";
  doc.transact(() => {
    id = createPage(doc, { title: input.title, parentId: null, kind: "page", createdBy: input.createdBy });
    const meeting = new Y.Map<unknown>();
    doc.getMap<PageMap>("pages").get(id)!.set("meeting", meeting);
    meeting.set("date", input.date);
    if (start) meeting.set("start", start);
    if (end) meeting.set("end", end);
    const description = input.description?.trim();
    if (description) meeting.set("description", description);
    const participants = new Y.Map<unknown>();
    meeting.set("participants", participants);
    for (const userId of new Set([input.createdBy, ...(input.participants ?? [])])) {
      participants.set(userId, { by: input.createdBy, at: input.at });
    }
  });
  return id;
}

/**
 * Changes the date, times or description of a meeting. `null` clears a field; clearing the
 * start makes the meeting all-day and clears the end too. An end that does not come after
 * the start is dropped.
 */
export function updateMeeting(
  doc: Y.Doc,
  id: string,
  patch: { date?: string; start?: string | null; end?: string | null; description?: string | null },
): void {
  if (patch.date !== undefined && !isDate(patch.date)) throw new Error(`Invalid meeting date: ${patch.date}`);
  for (const time of [patch.start, patch.end]) {
    if (typeof time === "string" && !isTime(time)) throw new Error(`Invalid meeting time: ${time}`);
  }
  doc.transact(() => {
    const meeting = meetingMap(doc, id);
    if (patch.date !== undefined) meeting.set("date", patch.date);
    if (patch.start !== undefined) {
      if (patch.start === null) meeting.delete("start");
      else meeting.set("start", patch.start);
    }
    if (patch.end !== undefined) {
      if (patch.end === null) meeting.delete("end");
      else meeting.set("end", patch.end);
    }
    if (patch.description !== undefined) {
      if (patch.description === null || patch.description === "") meeting.delete("description");
      else meeting.set("description", patch.description);
    }
    const start = meeting.get("start");
    const end = meeting.get("end");
    if (end !== undefined && validEnd(typeof start === "string" ? start : undefined, String(end)) === undefined) {
      meeting.delete("end");
    }
  });
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const timeOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/**
 * The times after moving the start: the end moves with it and keeps the duration, as far
 * as the end of the day allows (an end that would not come after the start is dropped).
 */
export function moveStart(
  current: { start?: string; end?: string },
  start: string,
): { start: string; end: string | null } {
  if (!current.start || !current.end || current.end <= current.start) return { start, end: current.end && current.end > start ? current.end : null };
  const end = Math.min(minutesOf(start) + minutesOf(current.end) - minutesOf(current.start), 23 * 60 + 59);
  return { start, end: end > minutesOf(start) ? timeOf(end) : null };
}

/** Invites `userId`; keeps the original invitation when they are already a participant. */
export function addParticipant(doc: Y.Doc, id: string, userId: string, invite: { by: string; at: number }): void {
  doc.transact(() => {
    const participants = participantsMap(meetingMap(doc, id));
    if (!participants.has(userId)) participants.set(userId, { by: invite.by, at: invite.at });
  });
}

export function removeParticipant(doc: Y.Doc, id: string, userId: string): void {
  doc.transact(() => {
    participantsMap(meetingMap(doc, id)).delete(userId);
  });
}

// ---------------------------------------------------------------------------
// Reading

export type Meeting = { page: PageMeta; meeting: MeetingInfo };

/** All-day meetings first, then by start time, then by title. */
function compareMeetings(a: Meeting, b: Meeting): number {
  if (a.meeting.date !== b.meeting.date) return a.meeting.date < b.meeting.date ? -1 : 1;
  const sa = a.meeting.start ?? "";
  const sb = b.meeting.start ?? "";
  if (sa !== sb) return sa < sb ? -1 : 1;
  return a.page.title.localeCompare(b.page.title, undefined, { numeric: true }) || (a.page.id < b.page.id ? -1 : 1);
}

/** Meetings that are not archived, trashed or templates, sorted by date and time. */
export function liveMeetings(pages: readonly PageMeta[]): Meeting[] {
  const hidden = hiddenTreeIds(pages);
  for (const id of inactiveTreeIds(pages)) hidden.add(id);
  const result: Meeting[] = [];
  for (const page of pages) {
    if (page.meeting && !hidden.has(page.id)) result.push({ page, meeting: page.meeting });
  }
  return result.sort(compareMeetings);
}

/** Live meetings from `from` to `to` (inclusive, "YYYY-MM-DD"), grouped by date. */
export function meetingsByDay(pages: readonly PageMeta[], from: string, to: string): Map<string, Meeting[]> {
  const result = new Map<string, Meeting[]>();
  for (const entry of liveMeetings(pages)) {
    const date = entry.meeting.date;
    if (date < from || date > to) continue;
    result.set(date, [...(result.get(date) ?? []), entry]);
  }
  return result;
}

export function participantIds(meeting: MeetingInfo): string[] {
  return Object.keys(meeting.participants);
}

/** A live meeting someone else invited `userId` to. */
export type MeetingInvitation = { pageId: string; by: string; at: number };

export function meetingInvitations(pages: readonly PageMeta[], userId: string): MeetingInvitation[] {
  const result: MeetingInvitation[] = [];
  for (const { page, meeting } of liveMeetings(pages)) {
    const invite = meeting.participants[userId];
    if (invite && invite.by !== userId) result.push({ pageId: page.id, by: invite.by, at: invite.at });
  }
  return result;
}

/** Live meetings `userId` takes part in. */
export function meetingsOf(pages: readonly PageMeta[], userId: string): Meeting[] {
  return liveMeetings(pages).filter((entry) => entry.meeting.participants[userId] !== undefined);
}

function localTime(date: string, time: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [h, min] = time.split(":").map(Number) as [number, number];
  return new Date(y, m - 1, d, h, min);
}

/**
 * When the meeting's reminder fires (local time): some minutes before a timed meeting
 * starts, or in the morning of an all-day one.
 */
export function meetingReminderAt(meeting: MeetingInfo): Date {
  if (!meeting.start) return localTime(meeting.date, `${String(ALL_DAY_REMINDER_HOUR).padStart(2, "0")}:00`);
  const at = localTime(meeting.date, meeting.start);
  at.setMinutes(at.getMinutes() - MEETING_REMINDER_LEAD_MINUTES);
  return at;
}

/** When the meeting is over: its end, else its start, else the end of its day (local time). */
export function meetingEndsAt(meeting: MeetingInfo): Date {
  if (meeting.end) return localTime(meeting.date, meeting.end);
  if (meeting.start) return localTime(meeting.date, meeting.start);
  const [y, m, d] = meeting.date.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d + 1);
}

/**
 * Identifies one scheduled occurrence for reminders: moving the meeting to another day or
 * time gives a new key, so the reminder fires again.
 */
export function meetingReminderKey(pageId: string, meeting: MeetingInfo): string {
  return `meeting|${pageId}|${meeting.date}|${meeting.start ?? ""}`;
}
