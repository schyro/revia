import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  addElements,
  clearWhiteboard,
  connectorEnds,
  copyWhiteboard,
  deleteElements,
  elementBounds,
  hitTest,
  connectorPath,
  sidePoint,
  sideToward,
  readElements,
  reorderElements,
  updateElements,
  whiteboardMap,
  type WhiteboardElement,
} from "./whiteboard";
import { clearPageDoc } from "./trash";
import { copyContent } from "./templates";

const sync = (a: Y.Doc, b: Y.Doc) => {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
};
const byIdOf = (doc: Y.Doc) => new Map(readElements(doc).map((el) => [el.id, el]));

describe("whiteboard elements", () => {
  it("adds elements on top in order and fills defaults", () => {
    const doc = new Y.Doc();
    const [a, b] = addElements(doc, [
      { type: "sticky", x: 0, y: 0, w: 200, h: 200, text: "hi", color: "yellow" },
      { type: "rect", x: 10, y: 10, w: 50, h: 40 },
    ]);
    const [c] = addElements(doc, [{ type: "text", x: 5, y: 5, text: "t" }]);
    const els = readElements(doc);
    expect(els.map((el) => el.id)).toEqual([a, b, c]);
    expect(els[1]).toMatchObject({ fill: "none", color: "default", strokeWidth: 2, strokeStyle: "solid", text: "" });
    expect(els[1]).toMatchObject({ fontFamily: "sans", bold: false, highlight: "none", link: "", locked: false });
  });

  it("skips unknown types and keeps unknown fields", () => {
    const doc = new Y.Doc();
    const [id] = addElements(doc, [{ type: "rect", x: 0, y: 0, w: 10, h: 10 }]);
    whiteboardMap(doc).get(id!)!.set("futureField", 7);
    const odd = new Y.Map<unknown>();
    whiteboardMap(doc).set("odd", odd);
    odd.set("id", "odd");
    odd.set("type", "hologram");
    odd.set("rank", "a0");
    odd.set("x", 0);
    odd.set("y", 0);
    updateElements(doc, [{ id: id!, w: 20 }]);
    const els = readElements(doc);
    expect(els).toHaveLength(1);
    expect(els[0]).toMatchObject({ w: 20, futureField: 7 });
    expect(whiteboardMap(doc).has("odd")).toBe(true);
  });

  it("merges concurrent edits to different fields and elements", () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    const [id] = addElements(a, [{ type: "sticky", x: 0, y: 0, w: 100, h: 100 }]);
    sync(a, b);
    updateElements(a, [{ id: id!, x: 50 }]);
    updateElements(b, [{ id: id!, text: "note" }]);
    addElements(b, [{ type: "rect", x: 0, y: 0, w: 1, h: 1 }]);
    sync(a, b);
    expect(readElements(a)).toEqual(readElements(b));
    expect(readElements(a)[0]).toMatchObject({ x: 50, text: "note" });
    expect(readElements(a)).toHaveLength(2);
  });

  it("removes a field patched to undefined", () => {
    const doc = new Y.Doc();
    const [id] = addElements(doc, [{ type: "arrow", x: 0, y: 0, points: [[0, 0], [10, 0]], startId: "s" }]);
    updateElements(doc, [{ id: id!, startId: undefined }]);
    expect(readElements(doc)[0]!.startId).toBeUndefined();
  });

  it("reorders to front and back keeping relative order", () => {
    const doc = new Y.Doc();
    const ids = addElements(doc, ["a", "b", "c", "d"].map((text) => ({ type: "text" as const, x: 0, y: 0, text })));
    reorderElements(doc, [ids[0]!, ids[1]!], "front");
    expect(readElements(doc).map((el) => el.text)).toEqual(["c", "d", "a", "b"]);
    reorderElements(doc, [ids[1]!, ids[3]!], "back");
    expect(readElements(doc).map((el) => el.text)).toEqual(["d", "b", "c", "a"]);
  });

  it("detaches connectors from deleted elements at their current position", () => {
    const doc = new Y.Doc();
    const [box] = addElements(doc, [{ type: "rect", x: 100, y: 0, w: 100, h: 100 }]);
    const [arrow] = addElements(doc, [{ type: "arrow", x: 0, y: 50, points: [[0, 0], [10, 0]], endId: box }]);
    const before = connectorEnds(byIdOf(doc).get(arrow!)!, byIdOf(doc));
    deleteElements(doc, [box!]);
    const after = readElements(doc);
    expect(after).toHaveLength(1);
    expect(after[0]!.endId).toBeUndefined();
    const ends = connectorEnds(after[0]!, byIdOf(doc));
    expect(ends.end.x).toBeCloseTo(before.end.x);
    expect(ends.end.y).toBeCloseTo(before.end.y);
  });

  it("clears and copies whiteboards", () => {
    const from = new Y.Doc();
    addElements(from, [{ type: "sticky", x: 0, y: 0, text: "x" }]);
    const to = new Y.Doc();
    copyContent(from, to);
    expect(readElements(to)).toEqual(readElements(from));
    copyWhiteboard(from, to);
    expect(readElements(to)).toHaveLength(1);
    clearPageDoc(to);
    expect(readElements(to)).toEqual([]);
    clearWhiteboard(from);
    expect(whiteboardMap(from).size).toBe(0);
  });
});

describe("whiteboard geometry", () => {
  const el = (fields: Partial<WhiteboardElement> & Pick<WhiteboardElement, "type">): WhiteboardElement => ({
    id: "e",
    rank: "a0",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    text: "",
    color: "default",
    fill: "none",
    strokeWidth: 2,
    strokeStyle: "solid",
    fontSize: 20,
    points: [],
    src: "",
    fontFamily: "sans",
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    highlight: "none",
    link: "",
    locked: false,
    ...fields,
  });

  it("attaches connector ends to the middle of the facing side", () => {
    const box = { x: 0, y: 0, w: 100, h: 50 };
    expect(sideToward(box, { x: 300, y: 40 })).toBe("e");
    expect(sideToward(box, { x: 60, y: -300 })).toBe("n");
    expect(sidePoint(box, "w", 0)).toEqual({ x: 0, y: 25 });
    expect(sidePoint(box, "s", 6)).toEqual({ x: 50, y: 56 });
  });

  it("curves attached connectors out of their sides and keeps free ones straight", () => {
    const a = el({ id: "a", type: "rect" });
    const b = el({ id: "b", type: "rect", x: 300, y: 200 });
    const byId = new Map([[a.id, a], [b.id, b]]);
    const arrow = el({ id: "c", type: "arrow", startId: "a", endId: "b" });
    const path = connectorPath(arrow, byId);
    expect(path.start).toEqual({ x: 106, y: 50 });
    expect(path.c1.y).toBe(path.start.y);
    expect(path.c1.x).toBeGreaterThan(path.start.x);
    // A fixed side wins over the facing one.
    expect(connectorPath({ ...arrow, startSide: "s" }, byId).start).toEqual({ x: 50, y: 106 });
    const free = connectorPath(el({ type: "line", x: 0, y: 0, points: [[0, 0], [40, 30]] }), byId);
    expect(free).toEqual({ start: { x: 0, y: 0 }, c1: { x: 0, y: 0 }, c2: { x: 40, y: 30 }, end: { x: 40, y: 30 } });
  });

  it("hits unfilled shapes on the outline only", () => {
    const shape = el({ type: "rect" });
    const none = new Map();
    expect(hitTest(shape, { x: 50, y: 50 }, 4, none)).toBe(false);
    expect(hitTest(shape, { x: 1, y: 50 }, 4, none)).toBe(true);
    expect(hitTest({ ...shape, fill: "blue" }, { x: 50, y: 50 }, 4, none)).toBe(true);
    expect(hitTest(el({ type: "sticky" }), { x: 50, y: 50 }, 4, none)).toBe(true);
  });

  it("measures drawings and connectors", () => {
    const draw = el({ type: "draw", x: 10, y: 10, points: [[0, 0], [20, -5], [5, 30]] });
    expect(elementBounds(draw, new Map())).toEqual({ x: 10, y: 5, w: 20, h: 35 });
    const line = el({ type: "line", x: 0, y: 0, points: [[0, 0], [10, 10]] });
    expect(hitTest(line, { x: 5, y: 5 }, 2, new Map())).toBe(true);
    expect(hitTest(line, { x: 9, y: 0 }, 2, new Map())).toBe(false);
  });
});
