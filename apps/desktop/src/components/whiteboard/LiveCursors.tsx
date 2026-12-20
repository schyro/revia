import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref, type RefObject } from "react";
import type YProvider from "y-partyserver/provider";
import type { Vec } from "@revia/core";
import { syncTarget } from "../../lib/docs";
import { reducedMotion } from "../../lib/motion";
import { devMode, userColor } from "../../lib/session";
import { Avatar } from "../SyncBadge";
import { joinBoard, type BoardPeer } from "./presence";
import type { Viewport } from "./render";

/** A pointer that has not moved for this long is hidden; its window may also be gone without a goodbye. */
const IDLE_MS = 30_000;
/** Time constant of the glide toward the latest received position. */
const GLIDE_MS = 45;

export type LiveCursorsApi = {
  /** Publishes this window's pointer in board units; null when it left the board. */
  move: (at: Vec | null) => void;
  /** Puts the pointers where the current viewport shows them. */
  place: () => void;
};

type Glide = { x: number; y: number; target: Vec; idleTimer: number };

/** Teammates' pointers over a whiteboard, each with its owner's avatar. */
export function LiveCursors({ provider, viewRef, apiRef }: { provider: YProvider; viewRef: RefObject<Viewport>; apiRef: Ref<LiveCursorsApi> }) {
  const [peers, setPeers] = useState<BoardPeer[]>([]);
  const [visible, setVisible] = useState<ReadonlySet<number>>(new Set());
  const glides = useRef(new Map<number, Glide>());
  const nodes = useRef(new Map<number, HTMLDivElement>());
  const board = useRef<ReturnType<typeof joinBoard> | null>(null);
  const frame = useRef(0);

  const place = useCallback(() => {
    const view = viewRef.current;
    for (const [id, glide] of glides.current) {
      const node = nodes.current.get(id);
      if (node) node.style.transform = `translate(${glide.x * view.zoom + view.x}px, ${glide.y * view.zoom + view.y}px)`;
    }
  }, [viewRef]);

  useEffect(() => {
    const me = syncTarget()?.user;
    if (!me) return;
    const moving = glides.current;
    let last = 0;

    const tick = (now: number) => {
      frame.current = 0;
      const share = reducedMotion() ? 1 : 1 - Math.exp(-Math.min(now - last, 100) / GLIDE_MS);
      last = now;
      let pending = false;
      for (const glide of moving.values()) {
        const dx = glide.target.x - glide.x;
        const dy = glide.target.y - glide.y;
        const done = Math.hypot(dx, dy) * viewRef.current.zoom < 0.3;
        glide.x = done ? glide.target.x : glide.x + dx * share;
        glide.y = done ? glide.target.y : glide.y + dy * share;
        if (!done) pending = true;
      }
      place();
      if (pending) frame.current = requestAnimationFrame(tick);
    };

    const hide = (id: number) => {
      window.clearTimeout(moving.get(id)?.idleTimer);
      if (moving.delete(id)) setVisible(new Set(moving.keys()));
    };

    const joined = joinBoard(provider.awareness, me, (next) => {
      setPeers(next);
      const ids = new Set(next.map((peer) => peer.clientId));
      for (const id of [...moving.keys()]) if (!ids.has(id)) hide(id);
      for (const { clientId, at } of next) {
        const glide = moving.get(clientId);
        if (!at) {
          hide(clientId);
          continue;
        }
        if (glide && glide.target.x === at.x && glide.target.y === at.y) continue;
        window.clearTimeout(glide?.idleTimer);
        const idleTimer = window.setTimeout(() => hide(clientId), IDLE_MS);
        // A pointer that (re)appears starts where it is instead of flying in.
        moving.set(clientId, { x: glide?.x ?? at.x, y: glide?.y ?? at.y, target: at, idleTimer });
        if (!glide) setVisible(new Set(moving.keys()));
      }
      if (!frame.current) {
        last = performance.now();
        frame.current = requestAnimationFrame(tick);
      }
    });
    board.current = joined;

    return () => {
      board.current = null;
      joined.leave();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      for (const glide of moving.values()) window.clearTimeout(glide.idleTimer);
      moving.clear();
    };
  }, [place, provider, viewRef]);

  useImperativeHandle(apiRef, () => ({ move: (at) => board.current?.move(at), place }), [place]);

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden data-live-cursors>
      {peers.map((peer) => {
        const color = userColor(peer.userId);
        return (
          <div
            key={peer.clientId}
            ref={(node) => {
              if (node) nodes.current.set(peer.clientId, node);
              else nodes.current.delete(peer.clientId);
              place();
            }}
            className="absolute top-0 left-0 transition-opacity duration-200 will-change-transform"
            style={{ opacity: visible.has(peer.clientId) ? 1 : 0 }}
          >
            {/* The arrow's tip is at (2, 2) of the drawing, so shift it onto the point. */}
            <svg width="20" height="20" viewBox="0 0 20 20" className="absolute -top-0.5 -left-0.5 drop-shadow-sm">
              <path d="M2 2 L7 16.5 L9.7 10.2 L16.2 7.6 Z" fill={color} stroke="white" strokeWidth="1.5" strokeLinejoin="round" />
            </svg>
            <div className="absolute top-3.5 left-3.5">
              <Avatar user={{ login: peer.login, avatar: devMode ? "" : `https://avatars.githubusercontent.com/u/${peer.userId}`, color }} size={22} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
