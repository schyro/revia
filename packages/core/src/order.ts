import { generateKeyBetween } from "fractional-indexing";

/**
 * Returns a rank key that sorts between `before` and `after`.
 * Pass null for an open end (start or end of the list).
 */
export function rankBetween(before: string | null, after: string | null): string {
  // Concurrent inserts can give two neighbours the same key (ties are broken by id).
  // There is no key strictly between equal keys, so place the item after `before`.
  if (before !== null && after !== null && before >= after) {
    return generateKeyBetween(before, null);
  }
  return generateKeyBetween(before, after);
}

/** Compares rank keys by code unit, which is the order fractional-indexing defines. */
export function compareRank(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Returns a new array sorted by `rank`, ties broken by `id` so every client agrees. */
export function sortByRank<T extends { rank: string; id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => compareRank(a.rank, b.rank) || compareRank(a.id, b.id));
}
