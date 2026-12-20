import { useEffect, useState } from "react";
import * as Y from "yjs";
import YProvider from "y-partyserver/provider";
import { attachChangeSignal } from "./change-signal";
import { attachLocalPersistence, persistenceOrigin } from "./persistence/attach";
import { attachIndexer } from "./search-index";

/** Where open docs sync to. Null while working in the local workspace. */
export type SyncTarget = {
  repoId: number;
  relayUrl: string;
  getTicket: () => Promise<string>;
  user: { id: number; login: string; name: string; avatar: string; color: string };
};

export type DocHandle = { doc: Y.Doc; provider: YProvider | null };

type Entry = {
  name: string;
  doc: Y.Doc;
  provider: YProvider | null;
  ready: Promise<void>;
  refs: number;
  destroyed: boolean;
  dispose?: () => void;
  closeTimer?: number;
};

/** Called for every doc once it has loaded from disk; may return a cleanup run when the doc closes. */
export type DocObserver = (name: string, doc: Y.Doc) => (() => void) | void;
const observers = new Set<DocObserver>();

/** Registers an observer for docs loaded from now on (e.g. derived local indexes). */
export function observeLoadedDocs(observer: DocObserver): () => void {
  observers.add(observer);
  return () => observers.delete(observer);
}

/** Transaction origin of updates applied from a backup. */
export const restoreOrigin = "restore";

const open = new Map<string, Entry>();
let target: SyncTarget | null = null;

/** Keep a released doc around briefly so quick re-opens (StrictMode, peek -> full page) reuse it. */
const CLOSE_DELAY_MS = 5000;

function destroyEntry(entry: Entry) {
  if (entry.destroyed) return;
  entry.destroyed = true;
  window.clearTimeout(entry.closeTimer);
  entry.provider?.destroy();
  void entry.ready.then(() => {
    entry.dispose?.();
    entry.doc.destroy();
  });
}

/**
 * Switches the sync target. Every open doc and provider is destroyed first, so a
 * doc never attaches to another teamspace's room. Components holding docs must
 * remount afterwards (the app layout is keyed by the active teamspace).
 */
export function resetDocs(next: SyncTarget | null) {
  for (const entry of open.values()) destroyEntry(entry);
  open.clear();
  target = next;
}

export function syncTarget(): SyncTarget | null {
  return target;
}

function connect(entry: Entry, sync: SyncTarget) {
  const url = new URL(sync.relayUrl);
  const provider = new YProvider(url.host, `${sync.repoId}~${entry.name}`, entry.doc, {
    party: "doc-room",
    protocol: url.protocol === "https:" ? "wss" : "ws",
    params: async () => ({ ticket: await sync.getTicket() }),
    // Other tabs/windows must sync through the relay, not a local channel.
    disableBc: true,
  });
  // The provider also sends back every awareness change it receives. The relay already passes
  // each one to everybody, and live whiteboard pointers would multiply the echoes.
  const send = provider._awarenessUpdateHandler;
  provider.awareness.off("change", send);
  provider._awarenessUpdateHandler = (update, origin) => {
    if (origin !== provider) send(update, origin);
  };
  provider.awareness.on("change", provider._awarenessUpdateHandler);
  return provider;
}

/**
 * Opens a persisted Yjs doc by name, shared between every user of the same name.
 * With a sync target, a relay provider is attached once local state has loaded.
 * Call the returned `release` when done.
 */
export function acquireDoc(
  name: string,
  opts: { sync?: boolean } = {},
): { doc: Y.Doc; ready: Promise<void>; handle: () => DocHandle; release: (immediate?: boolean) => void } {
  let entry = open.get(name);
  if (!entry) {
    const created: Entry = { name, doc: new Y.Doc(), provider: null, ready: Promise.resolve(), refs: 0, destroyed: false };
    const sync = opts.sync === false ? null : target;
    created.ready = attachLocalPersistence(created.doc, name).then((persistence) => {
      const detachIndexer = created.destroyed ? () => {} : attachIndexer(name, created.doc);
      // Only edits made here bump `updatedAt`; not updates from disk, the relay, or a restore.
      const isLocal = (origin: unknown) =>
        origin !== persistenceOrigin && origin !== restoreOrigin && (origin === null || origin !== created.provider);
      const detachSignal = sync && !created.destroyed ? attachChangeSignal(name, created.doc, isLocal) : () => {};
      const cleanups = created.destroyed ? [] : [...observers].map((observe) => observe(name, created.doc));
      created.dispose = () => {
        for (const cleanup of cleanups) cleanup?.();
        detachSignal();
        detachIndexer();
        persistence.destroy();
      };
      if (sync && !created.destroyed) created.provider = connect(created, sync);
    });
    open.set(name, created);
    entry = created;
  }
  const current = entry;
  window.clearTimeout(current.closeTimer);
  current.refs += 1;

  let released = false;
  const release = (immediate = false) => {
    if (released) return;
    released = true;
    current.refs -= 1;
    if (current.refs > 0 || current.destroyed) return;
    const close = () => {
      if (current.refs > 0 || open.get(name) !== current) return;
      open.delete(name);
      destroyEntry(current);
    };
    // A local-only migration read must not mask the next background sync.
    if (immediate && !current.provider) close();
    else current.closeTimer = window.setTimeout(close, CLOSE_DELAY_MS);
  };

  return { doc: current.doc, ready: current.ready, handle: () => ({ doc: current.doc, provider: current.provider }), release };
}

export function isOpen(name: string): boolean {
  return open.has(name);
}

/** React hook around `acquireDoc`. Returns null until the doc has loaded from disk. */
export function useDoc(name: string): DocHandle | null {
  const [state, setState] = useState<{ name: string; handle: DocHandle } | null>(null);

  useEffect(() => {
    const acquired = acquireDoc(name);
    let active = true;
    void acquired.ready.then(() => active && setState({ name, handle: acquired.handle() }));
    return () => {
      active = false;
      acquired.release();
    };
  }, [name]);

  return state?.name === name ? state.handle : null;
}

/** Resolves when the provider has synced with the relay, or after `timeoutMs`. */
export function waitForSync(provider: YProvider, timeoutMs: number): Promise<boolean> {
  if (provider.synced) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      provider.off("synced", onSynced);
      resolve(false);
    }, timeoutMs);
    const onSynced = (synced: boolean) => {
      if (!synced) return;
      window.clearTimeout(timer);
      provider.off("synced", onSynced);
      resolve(true);
    };
    provider.on("synced", onSynced);
  });
}

/**
 * Opens a doc and waits until it has loaded and, with a relay, synced (or `syncWaitMs`
 * passed, after which what is available locally is used). Call `release` when done.
 */
export async function openSyncedDoc(name: string, syncWaitMs: number): Promise<{ doc: Y.Doc; release: () => void }> {
  const { ready, handle, doc, release } = acquireDoc(name);
  try {
    await ready;
    const provider = handle().provider;
    if (provider) await waitForSync(provider, syncWaitMs);
  } catch (error) {
    release();
    throw error;
  }
  return { doc, release };
}

// Module state (open docs, providers, session) cannot survive hot replacement; reload the page instead.
if (import.meta.hot) {
  if (import.meta.hot.data.loaded) window.location.reload();
  import.meta.hot.data.loaded = true;
}
