import type { Awareness } from "y-protocols/awareness";
import type { Vec } from "@revia/core";

/**
 * Live pointers of a whiteboard. They travel in the awareness state of the page doc's relay
 * connection (field `board`), so they are never stored and disappear with the connection.
 * Every window is its own participant, also two windows of the same user.
 */

/** Shortest time between two published positions; the receiver glides between them. */
export const PUBLISH_MS = 60;

export type BoardPeer = { clientId: number; userId: number; login: string; at: Vec | null };

/** The board state another window published, or null when it has none or it is malformed. */
export function parsePeer(clientId: number, state: unknown): BoardPeer | null {
  const board = (state as { board?: unknown } | null | undefined)?.board;
  if (typeof board !== "object" || board === null) return null;
  const { id, login, at } = board as { id?: unknown; login?: unknown; at?: unknown };
  if (typeof id !== "number" || !Number.isSafeInteger(id) || typeof login !== "string") return null;
  const point = Array.isArray(at) && Number.isFinite(at[0]) && Number.isFinite(at[1]) ? { x: at[0] as number, y: at[1] as number } : null;
  return { clientId, userId: id, login, at: point };
}

const round = (n: number) => Math.round(n * 10) / 10;

/**
 * Joins the board: announces this window and reports the others whenever they change.
 * Positions are sent only while somebody else has the board open.
 */
export function joinBoard(awareness: Awareness, me: { id: number; login: string }, onPeers: (peers: BoardPeer[]) => void) {
  let at: Vec | null = null;
  let hello = 0;
  let sentAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let known = new Set<number>();

  const publish = () => {
    clearTimeout(timer);
    timer = undefined;
    sentAt = Date.now();
    awareness.setLocalStateField("board", { id: me.id, login: me.login, at: at ? [round(at.x), round(at.y)] : null, hello });
  };

  const read = () => {
    const peers: BoardPeer[] = [];
    for (const [clientId, state] of awareness.getStates()) {
      const peer = clientId === awareness.clientID ? null : parsePeer(clientId, state);
      if (peer) peers.push(peer);
    }
    const isNew = peers.some((peer) => !known.has(peer.clientId));
    known = new Set(peers.map((peer) => peer.clientId));
    onPeers(peers);
    // The relay forgets awareness states while it hibernates, so a newcomer may not have been
    // told about this window. `hello` makes the state differ, or it would not be sent.
    if (isNew) {
      hello += 1;
      publish();
    }
  };

  const onChange = (_changes: unknown, origin: unknown) => {
    if (origin !== "local") read();
  };
  awareness.on("change", onChange);
  publish();
  read();

  return {
    /** Moves this window's pointer, in board units; null when it leaves the board. */
    move(next: Vec | null) {
      at = next;
      if (known.size === 0 || timer !== undefined) return;
      const wait = sentAt + PUBLISH_MS - Date.now();
      if (wait <= 0) publish();
      else timer = setTimeout(publish, wait);
    },
    leave() {
      clearTimeout(timer);
      awareness.off("change", onChange);
      awareness.setLocalStateField("board", null);
    },
  };
}
