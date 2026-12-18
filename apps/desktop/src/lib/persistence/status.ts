import { create } from "zustand";

/**
 * Local save health: the names of docs whose last write to this device's store failed
 * and is being retried. A doc leaves the set on its next successful write.
 */
type PersistenceStatusState = {
  failing: ReadonlySet<string>;
  markFailing: (doc: string) => void;
  markHealthy: (doc: string) => void;
};

export const usePersistenceStatus = create<PersistenceStatusState>()((set, get) => ({
  failing: new Set(),
  markFailing: (doc) => {
    if (get().failing.has(doc)) return;
    set({ failing: new Set([...get().failing, doc]) });
  },
  markHealthy: (doc) => {
    if (!get().failing.has(doc)) return;
    const failing = new Set(get().failing);
    failing.delete(doc);
    set({ failing });
  },
}));

/** Whether any local write is failing right now. */
export function useLocalSaveFailing(): boolean {
  return usePersistenceStatus((s) => s.failing.size > 0);
}
