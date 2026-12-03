import type * as Y from "yjs";
import { touchPage } from "@revia/core";
import { currentUserId } from "./session";

/**
 * Change signal: when the user edits a page doc or a database doc, the
 * page's `updatedAt` (and `updatedBy`) in the always-synced workspace doc is bumped, at most once per
 * THROTTLE_MS and once more after the last edit. Other clients' background sync
 * re-syncs only pages whose `updatedAt` moved, so mentions, assignments and due
 * dates on pages they do not have open arrive within seconds.
 */

const THROTTLE_MS = 10_000;

let workspace: Y.Doc | null = null;

/** Values this client wrote, so its own background sync does not re-sync them. */
const ownTouches = new Map<string, number>();

/** Points the signal at the active teamspace's workspace doc (null: no signal). */
export function setSignalWorkspace(doc: Y.Doc | null) {
  workspace = doc;
  ownTouches.clear();
}

/** True when `updatedAt` of the page was written by this client. */
export function isOwnTouch(pageId: string, updatedAt: number): boolean {
  return ownTouches.get(pageId) === updatedAt;
}

/** The page whose `updatedAt` reflects changes to this doc, or null. */
function pageOf(name: string): string | null {
  const match = /^(?:page|database):(.+)$/.exec(name);
  return match?.[1] ?? null;
}

/**
 * Bumps the page's `updatedAt` after local edits to `doc`. `isLocal` decides from
 * a transaction origin whether an update was made here (not loaded from disk,
 * received from the relay, or restored from a backup). Returns a detach function
 * that writes any pending bump.
 */
export function attachChangeSignal(name: string, doc: Y.Doc, isLocal: (origin: unknown) => boolean): () => void {
  const pageId = pageOf(name);
  if (!pageId) return () => {};
  let last = 0;
  let timer: number | undefined;

  const touch = () => {
    timer = undefined;
    if (!workspace) return;
    last = Date.now();
    if (touchPage(workspace, pageId, last, currentUserId())) ownTouches.set(pageId, last);
  };
  const onUpdate = (_update: Uint8Array, origin: unknown) => {
    if (!isLocal(origin) || timer !== undefined) return;
    const wait = last + THROTTLE_MS - Date.now();
    if (wait <= 0) touch();
    else timer = window.setTimeout(touch, wait);
  };

  doc.on("update", onUpdate);
  return () => {
    doc.off("update", onUpdate);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      touch();
    }
  };
}
