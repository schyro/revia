import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { applyAwarenessUpdate, Awareness, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import * as Y from "yjs";
import { joinBoard, parsePeer, PUBLISH_MS, type BoardPeer } from "./presence";

const open: Awareness[] = [];

/** An awareness whose local changes are counted and passed on to `peers`. */
function client() {
  const awareness = new Awareness(new Y.Doc());
  open.push(awareness);
  const self = { awareness, sent: 0, peers: [] as Awareness[] };
  awareness.on("change", ({ added, updated, removed }: Record<"added" | "updated" | "removed", number[]>, origin: unknown) => {
    if (origin !== "local") return;
    self.sent += 1;
    const update = encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]);
    for (const peer of self.peers) applyAwarenessUpdate(peer, update, "remote");
  });
  return self;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  for (const awareness of open.splice(0)) awareness.destroy();
  vi.useRealTimers();
});

test("nothing is sent while nobody else has the board open", () => {
  const a = client();
  const board = joinBoard(a.awareness, { id: 1, login: "a" }, () => {});
  const before = a.sent;
  board.move({ x: 1, y: 1 });
  vi.advanceTimersByTime(1000);
  board.move({ x: 2, y: 2 });
  expect(a.sent).toBe(before);
});

test("a newcomer learns about a window the relay had forgotten, and where it points", () => {
  const a = client();
  const b = client();
  a.peers = [b.awareness];
  b.peers = [a.awareness];
  const boardA = joinBoard(a.awareness, { id: 1, login: "a" }, () => {});
  boardA.move({ x: 5, y: 6 });
  // As after the relay hibernated: B starts without A's state.
  removeAwarenessStates(b.awareness, [a.awareness.clientID], "remote");
  b.awareness.meta.delete(a.awareness.clientID);
  let seen: BoardPeer[] = [];
  joinBoard(b.awareness, { id: 2, login: "b" }, (peers) => (seen = peers));
  expect(seen).toEqual([{ clientId: a.awareness.clientID, userId: 1, login: "a", at: { x: 5, y: 6 } }]);
  // The greeting does not go back and forth.
  const total = a.sent + b.sent;
  vi.advanceTimersByTime(10_000);
  expect(a.sent + b.sent).toBe(total);
});

test("positions are throttled, the last one is always sent, and leaving removes the pointer", () => {
  const a = client();
  const b = client();
  a.peers = [b.awareness];
  b.peers = [a.awareness];
  let seen: BoardPeer[] = [];
  joinBoard(b.awareness, { id: 2, login: "b" }, (peers) => (seen = peers));
  const board = joinBoard(a.awareness, { id: 1, login: "a" }, () => {});
  vi.advanceTimersByTime(1000);
  const before = a.sent;
  for (let i = 0; i <= 20; i++) board.move({ x: i, y: 0 });
  expect(a.sent).toBe(before + 1);
  vi.advanceTimersByTime(PUBLISH_MS);
  expect(a.sent).toBe(before + 2);
  expect(seen[0]?.at).toEqual({ x: 20, y: 0 });
  board.leave();
  expect(seen).toEqual([]);
});

test("malformed states are ignored", () => {
  for (const state of [null, {}, { board: 1 }, { board: { id: "1", login: "a" } }, { board: { id: 1 } }]) expect(parsePeer(1, state)).toBeNull();
  expect(parsePeer(1, { board: { id: 1, login: "a", at: ["x", 2] } })).toMatchObject({ at: null });
});
