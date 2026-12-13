import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  addParticipant,
  createMeeting,
  liveMeetings,
  meetingEndsAt,
  meetingInvitations,
  meetingReminderAt,
  meetingReminderKey,
  meetingsByDay,
  meetingsOf,
  moveStart,
  removeParticipant,
  updateMeeting,
} from "./meetings";
import { childrenOf, createPage, readPages, updatePage } from "./workspace";
import { trashPage } from "./trash";

const meet = (doc: Y.Doc, title: string, date: string, extra: Partial<Parameters<typeof createMeeting>[1]> = {}) =>
  createMeeting(doc, { title, date, createdBy: "u1", at: 100, ...extra });

const meetingOf = (doc: Y.Doc, id: string) => readPages(doc).find((p) => p.id === id)?.meeting;

describe("createMeeting", () => {
  it("stores the meeting with the creator as a participant", () => {
    const doc = new Y.Doc();
    const id = meet(doc, "Planning", "2026-12-10", { start: "14:00", end: "15:00", description: " Q1 ", participants: ["u2"] });
    expect(meetingOf(doc, id)).toEqual({
      date: "2026-12-10",
      start: "14:00",
      end: "15:00",
      description: "Q1",
      participants: { u1: { by: "u1", at: 100 }, u2: { by: "u1", at: 100 } },
    });
  });

  it("drops an end without a start or before the start", () => {
    const doc = new Y.Doc();
    expect(meetingOf(doc, meet(doc, "a", "2026-12-10", { end: "15:00" }))?.end).toBeUndefined();
    expect(meetingOf(doc, meet(doc, "b", "2026-12-10", { start: "15:00", end: "14:00" }))?.end).toBeUndefined();
  });

  it("rejects an invalid date", () => {
    expect(() => meet(new Y.Doc(), "a", "10.12.2026")).toThrow();
  });

  it("keeps meetings out of the page tree", () => {
    const doc = new Y.Doc();
    createPage(doc, { title: "page", parentId: null, kind: "page", createdBy: "u1" });
    meet(doc, "meeting", "2026-12-10");
    expect(childrenOf(readPages(doc), null).map((p) => p.title)).toEqual(["page"]);
    expect(childrenOf(readPages(doc), null, { includeMeetings: true })).toHaveLength(2);
  });

  it("turns a malformed meeting back into a plain page instead of dropping it", () => {
    const doc = new Y.Doc();
    const id = meet(doc, "a", "2026-12-10");
    const meeting = doc.getMap<Y.Map<unknown>>("pages").get(id)!.get("meeting") as Y.Map<unknown>;
    meeting.set("date", 5);
    const page = readPages(doc).find((p) => p.id === id);
    expect(page).toBeDefined();
    expect(page?.meeting).toBeUndefined();
  });
});

describe("updateMeeting", () => {
  it("changes and clears fields", () => {
    const doc = new Y.Doc();
    const id = meet(doc, "a", "2026-12-10", { start: "09:00", end: "10:00", description: "x" });
    updateMeeting(doc, id, { date: "2026-12-11", start: "09:30", description: null });
    expect(meetingOf(doc, id)).toMatchObject({ date: "2026-12-11", start: "09:30", end: "10:00" });
    expect(meetingOf(doc, id)?.description).toBeUndefined();
  });

  it("clears the end when the start is cleared or moves past it", () => {
    const doc = new Y.Doc();
    const id = meet(doc, "a", "2026-12-10", { start: "09:00", end: "10:00" });
    updateMeeting(doc, id, { start: "11:00" });
    expect(meetingOf(doc, id)?.end).toBeUndefined();
    updateMeeting(doc, id, { end: "12:00" });
    updateMeeting(doc, id, { start: null });
    expect(meetingOf(doc, id)).toMatchObject({ date: "2026-12-10" });
    expect(meetingOf(doc, id)?.start).toBeUndefined();
    expect(meetingOf(doc, id)?.end).toBeUndefined();
  });

  it("merges concurrent edits of different fields", () => {
    const a = new Y.Doc();
    const id = meet(a, "a", "2026-12-10", { start: "09:00" });
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    updateMeeting(a, id, { start: "10:00" });
    updateMeeting(b, id, { description: "agenda" });
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    expect(meetingOf(a, id)).toMatchObject({ start: "10:00", description: "agenda" });
  });
});

describe("moveStart", () => {
  it("keeps the duration", () => {
    expect(moveStart({ start: "09:00", end: "10:30" }, "13:15")).toEqual({ start: "13:15", end: "14:45" });
  });

  it("stops at the end of the day and drops an end it cannot keep", () => {
    expect(moveStart({ start: "09:00", end: "11:00" }, "23:00")).toEqual({ start: "23:00", end: "23:59" });
    expect(moveStart({ start: "09:00", end: "10:00" }, "23:59")).toEqual({ start: "23:59", end: null });
    expect(moveStart({}, "09:00")).toEqual({ start: "09:00", end: null });
    expect(moveStart({ end: "10:00" }, "09:00")).toEqual({ start: "09:00", end: "10:00" });
  });
});

describe("participants", () => {
  it("keeps concurrent invitations of different people", () => {
    const a = new Y.Doc();
    const id = meet(a, "a", "2026-12-10");
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    addParticipant(a, id, "u2", { by: "u1", at: 200 });
    addParticipant(b, id, "u3", { by: "u4", at: 300 });
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    expect(Object.keys(meetingOf(a, id)!.participants).sort()).toEqual(["u1", "u2", "u3"]);
  });

  it("keeps the first invitation and removes participants", () => {
    const doc = new Y.Doc();
    const id = meet(doc, "a", "2026-12-10", { participants: ["u2"] });
    addParticipant(doc, id, "u2", { by: "u3", at: 999 });
    expect(meetingOf(doc, id)!.participants.u2).toEqual({ by: "u1", at: 100 });
    removeParticipant(doc, id, "u2");
    expect(meetingOf(doc, id)!.participants.u2).toBeUndefined();
  });
});

describe("reading", () => {
  it("lists live meetings by day, all-day first then by time", () => {
    const doc = new Y.Doc();
    meet(doc, "late", "2026-12-10", { start: "16:00" });
    meet(doc, "early", "2026-12-10", { start: "08:00" });
    meet(doc, "all day", "2026-12-10");
    meet(doc, "other month", "2027-01-02");
    const archived = meet(doc, "archived", "2026-12-10");
    updatePage(doc, archived, { archived: true });
    const trashed = meet(doc, "trashed", "2026-12-10");
    trashPage(doc, trashed, { by: "u1", at: 1 });

    const days = meetingsByDay(readPages(doc), "2026-12-01", "2026-12-31");
    expect([...days.keys()]).toEqual(["2026-12-10"]);
    expect(days.get("2026-12-10")!.map((m) => m.page.title)).toEqual(["all day", "early", "late"]);
    expect(liveMeetings(readPages(doc))).toHaveLength(4);
  });

  it("lists invitations by others and the user's meetings", () => {
    const doc = new Y.Doc();
    const mine = meet(doc, "mine", "2026-12-10", { participants: ["u2"] });
    meet(doc, "theirs", "2026-12-10", { createdBy: "u3" });
    const pages = readPages(doc);
    expect(meetingInvitations(pages, "u2")).toEqual([{ pageId: mine, by: "u1", at: 100 }]);
    expect(meetingInvitations(pages, "u1")).toEqual([]);
    expect(meetingsOf(pages, "u1").map((m) => m.page.title)).toEqual(["mine"]);
  });
});

describe("reminders", () => {
  it("fires before a timed meeting and in the morning of an all-day one", () => {
    expect(meetingReminderAt({ date: "2026-12-10", start: "14:05", participants: {} })).toEqual(new Date(2026, 11, 10, 13, 55));
    expect(meetingReminderAt({ date: "2026-12-10", start: "00:05", participants: {} })).toEqual(new Date(2026, 11, 9, 23, 55));
    expect(meetingReminderAt({ date: "2026-12-10", participants: {} })).toEqual(new Date(2026, 11, 10, 9, 0));
  });

  it("knows when a meeting is over", () => {
    expect(meetingEndsAt({ date: "2026-12-10", start: "14:00", end: "15:00", participants: {} })).toEqual(new Date(2026, 11, 10, 15));
    expect(meetingEndsAt({ date: "2026-12-10", start: "14:00", participants: {} })).toEqual(new Date(2026, 11, 10, 14));
    expect(meetingEndsAt({ date: "2026-12-31", participants: {} })).toEqual(new Date(2027, 0, 1));
  });

  it("re-arms when the meeting moves", () => {
    const a = meetingReminderKey("p", { date: "2026-12-10", start: "14:00", participants: {} });
    const b = meetingReminderKey("p", { date: "2026-12-10", start: "15:00", participants: {} });
    expect(a).not.toBe(b);
  });
});

describe("meetings stored as plain objects (moved by an older version)", () => {
  function legacy() {
    const doc = new Y.Doc();
    const id = createPage(doc, { title: "Old", parentId: null, kind: "page", createdBy: "u1" });
    doc.getMap<Y.Map<unknown>>("pages").get(id)!.set("meeting", {
      date: "2026-12-10",
      start: "10:00",
      futureField: 5,
      participants: { u1: { by: "u1", at: 1 } },
    });
    return { doc, id };
  }

  it("converts the plain object to a Y.Map on update and keeps its data", () => {
    const { doc, id } = legacy();
    updateMeeting(doc, id, { date: "2026-12-12" });
    const page = doc.getMap<Y.Map<unknown>>("pages").get(id)!;
    expect(page.get("meeting")).toBeInstanceOf(Y.Map);
    expect(meetingOf(doc, id)).toMatchObject({ date: "2026-12-12", start: "10:00", futureField: 5, participants: { u1: { by: "u1", at: 1 } } });
  });

  it("adds and removes participants without losing the existing ones", () => {
    const { doc, id } = legacy();
    addParticipant(doc, id, "u2", { by: "u1", at: 2 });
    expect(Object.keys(meetingOf(doc, id)!.participants).sort()).toEqual(["u1", "u2"]);
    removeParticipant(doc, id, "u1");
    expect(Object.keys(meetingOf(doc, id)!.participants)).toEqual(["u2"]);
  });

  it("still rejects an invalid plain object", () => {
    const { doc, id } = legacy();
    doc.getMap<Y.Map<unknown>>("pages").get(id)!.set("meeting", { date: "nope" });
    expect(() => updateMeeting(doc, id, { start: "09:00" })).toThrow("Meeting not found");
  });
});
