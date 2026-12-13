import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { addParticipant, createMeeting, updateMeeting } from "./meetings";
import { readPages } from "./workspace";
import { copyMapInto } from "./yjs-copy";

function moveEntries(from: Y.Doc, to: Y.Doc) {
  const source = from.getMap<Y.Map<unknown>>("pages");
  const destination = to.getMap<Y.Map<unknown>>("pages");
  to.transact(() => {
    for (const [id, page] of source.entries()) {
      const copy = new Y.Map<unknown>();
      destination.set(id, copy);
      copyMapInto(page, copy);
    }
  });
}

describe("copyMapInto", () => {
  it("keeps a copied meeting editable in the target doc", () => {
    const local = new Y.Doc();
    const id = createMeeting(local, { title: "Sync", date: "2026-12-10", start: "10:00", createdBy: "u1", at: 1 });
    const target = new Y.Doc();
    moveEntries(local, target);

    expect(() => updateMeeting(target, id, { date: "2026-12-11" })).not.toThrow();
    expect(() => addParticipant(target, id, "u2", { by: "u1", at: 2 })).not.toThrow();
    const meeting = readPages(target).find((p) => p.id === id)?.meeting;
    expect(meeting?.date).toBe("2026-12-11");
    expect(Object.keys(meeting!.participants).sort()).toEqual(["u1", "u2"]);
    expect(target.getMap<Y.Map<unknown>>("pages").get(id)!.get("meeting")).toBeInstanceOf(Y.Map);
  });

  it("recreates nested arrays and keeps unknown fields", () => {
    const source = new Y.Map<unknown>();
    const doc = new Y.Doc();
    doc.getMap("root").set("entry", source);
    const list = new Y.Array<unknown>();
    const inner = new Y.Map<unknown>();
    source.set("list", list);
    list.push(["a", inner]);
    inner.set("k", 1);
    source.set("future", { x: [1, 2] });
    const copy = new Y.Map<unknown>();
    new Y.Doc().getMap("root").set("entry", copy);
    copyMapInto(source, copy);
    expect(copy.get("list")).toBeInstanceOf(Y.Array);
    expect((copy.get("list") as Y.Array<unknown>).get(1)).toBeInstanceOf(Y.Map);
    expect(copy.toJSON()).toEqual(source.toJSON());
  });
});
