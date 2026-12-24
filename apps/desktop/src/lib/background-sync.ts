import { docName, hasContent, type PageMeta } from "@revia/core";
import { isOwnTouch } from "./change-signal";
import { acquireDoc, isOpen, syncTarget, waitForSync } from "./docs";

const CONCURRENCY = 3;
const SYNC_TIMEOUT_MS = 20_000;

type Restartable = { restart(pages: PageMeta[]): void; isSynced(name: string): boolean };

/** The running instance of the active teamspace, so other code can ask it to resync. */
let active: Restartable | null = null;

/** Re-uploads every doc of the active teamspace, e.g. after a restore from backup. No-op without a running instance. */
export function restartBackgroundSync(pages: PageMeta[]) {
  active?.restart(pages);
}

/** Whether the local copy of a closed doc is known to hold everything its page's `updatedAt` announces. */
export function isSyncedLocally(name: string): boolean {
  return active?.isSynced(name) ?? false;
}

/**
 * Syncs every page and database doc of the active teamspace in the background,
 * so offline edits to closed pages upload, moved notes reach teammates, and
 * unopened pages are readable offline. Call `schedule` whenever the page list
 * changes; `restart` after reconnecting. A synced doc is synced again when its
 * page's `updatedAt` moves (another client changed it; see change-signal.ts).
 */
export function createBackgroundSync() {
  const done = new Set<string>();
  const queue: string[] = [];
  /** Latest known `updatedAt` per doc name, and the value each doc was last synced at. */
  const latest = new Map<string, number>();
  const syncedAt = new Map<string, number>();
  let running = 0;
  let stopped = false;

  const pump = () => {
    while (!stopped && running < CONCURRENCY && queue.length > 0) {
      const name = queue.shift()!;
      const version = latest.get(name) ?? 0;
      if (done.has(name) || isOpen(name) || !syncTarget()) {
        // Open docs already have a live provider.
        if (isOpen(name)) {
          done.add(name);
          syncedAt.set(name, version);
        }
        continue;
      }
      running += 1;
      const acquired = acquireDoc(name);
      void acquired.ready
        .then(async () => {
          const provider = acquired.handle().provider;
          if (provider && (await waitForSync(provider, SYNC_TIMEOUT_MS))) {
            done.add(name);
            syncedAt.set(name, version);
          }
        })
        .finally(() => {
          acquired.release();
          running -= 1;
          pump();
        });
    }
  };

  const api = {
    schedule(pages: PageMeta[]) {
      for (const page of pages) {
        if (!hasContent(page)) continue;
        const names = [docName.page(page.id), ...(page.kind === "database" ? [docName.database(page.id)] : [])];
        const version = page.updatedAt ?? 0;
        for (const name of names) {
          latest.set(name, version);
          const changed = done.has(name) && version > (syncedAt.get(name) ?? 0);
          if (changed && isOwnTouch(page.id, version)) {
            syncedAt.set(name, version);
          } else if (changed) {
            done.delete(name);
          }
          if (!done.has(name) && !queue.includes(name)) queue.push(name);
        }
      }
      pump();
    },
    /** Forget what was synced, e.g. after coming back online. */
    restart(pages: PageMeta[]) {
      done.clear();
      this.schedule(pages);
    },
    isSynced(name: string) {
      return done.has(name) && (syncedAt.get(name) ?? 0) >= (latest.get(name) ?? 0);
    },
    stop() {
      stopped = true;
      queue.length = 0;
      if (active === this) active = null;
    },
  };
  active = api;
  return api;
}
