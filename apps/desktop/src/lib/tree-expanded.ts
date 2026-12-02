import { useSyncExternalStore } from "react";

/**
 * Which tree items (pages and folders) are expanded in the sidebar. A per-device
 * preference in localStorage, so folders stay open across restarts.
 */
const STORAGE_KEY = "revia-tree-expanded";

function load(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

let expanded = load();
const listeners = new Set<() => void>();

export function setExpanded(id: string, value: boolean): void {
  if (expanded.has(id) === value) return;
  expanded = new Set(expanded);
  if (value) expanded.add(id);
  else expanded.delete(id);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...expanded]));
  } catch {
    // Remembering expanded items is a convenience; ignore storage failures.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useExpanded(id: string): boolean {
  return useSyncExternalStore(subscribe, () => expanded.has(id));
}
