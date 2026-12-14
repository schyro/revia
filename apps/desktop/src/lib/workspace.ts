import { useEffect, useState, useSyncExternalStore } from "react";
import * as Y from "yjs";
import { createPage, docName, observePages, readPages, type PageMeta } from "@revia/core";
import { setSignalWorkspace } from "./change-signal";
import { acquireDoc, resetDocs, type DocHandle, type SyncTarget } from "./docs";
import { currentUserId } from "./session";
import { translate } from "./i18n";

/** Workspace doc used before sign-in, kept on this device only. */
export const LOCAL_WORKSPACE = docName.workspace("default");

/** The active workspace doc. A live binding: reassigned when the teamspace changes. */
export let workspaceDoc: Y.Doc = new Y.Doc();
let workspaceHandle: () => DocHandle = () => ({ doc: workspaceDoc, provider: null });
let workspaceReady: Promise<void> = Promise.resolve();
let unobserve: (() => void) | null = null;
let localActive = true;

/** Repo id of the workspace opened last (null: local), undefined before the first open. */
let openedRepoId: number | null | undefined;
const openedListeners = new Set<() => void>();

let pages: PageMeta[] = [];
const listeners = new Set<() => void>();

function publish() {
  pages = readPages(workspaceDoc);
  listeners.forEach((listener) => listener());
}

/**
 * Opens the workspace of a teamspace (`repoId`), or the local one when null.
 * `sync` is null when there is nothing to sync to (local workspace, or signed
 * out, in which case the teamspace's local copy opens offline). Every
 * previously open doc and provider is torn down first.
 */
export function openWorkspace(repoId: number | null, sync: SyncTarget | null): void {
  unobserve?.();
  resetDocs(sync);

  localActive = repoId === null;
  const name = repoId !== null ? docName.workspace(String(repoId)) : LOCAL_WORKSPACE;
  const acquired = acquireDoc(name);
  workspaceDoc = acquired.doc;
  workspaceHandle = acquired.handle;
  setSignalWorkspace(sync ? workspaceDoc : null);
  unobserve = observePages(workspaceDoc, publish);
  publish();

  workspaceReady = acquired.ready.then(() => {
    // Seed only the local workspace; a teamspace may not have synced yet.
    if (repoId === null && readPages(workspaceDoc).length === 0) {
      createPage(workspaceDoc, { title: translate("pages.gettingStarted"), icon: "👋", parentId: null, kind: "page", createdBy: currentUserId() });
    }
    publish();
  });
  openedRepoId = repoId;
  openedListeners.forEach((listener) => listener());
}

/** Resolves once the workspace of `repoId` (null: local) is the open one, or false after `timeoutMs`. */
export function whenWorkspaceOpened(repoId: number | null, timeoutMs: number): Promise<boolean> {
  if (openedRepoId === repoId) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      window.clearTimeout(timer);
      openedListeners.delete(check);
      resolve(ok);
    };
    const check = () => {
      if (openedRepoId === repoId) done(true);
    };
    const timer = window.setTimeout(() => done(false), timeoutMs);
    openedListeners.add(check);
  });
}

/** Whether the active workspace is the device-only one (not a teamspace, even an offline one). */
export function isLocalWorkspace(): boolean {
  return localActive;
}

export function workspaceProvider() {
  return workspaceHandle().provider;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePages(): PageMeta[] {
  return useSyncExternalStore(subscribe, () => pages);
}

export function usePage(id: string): PageMeta | undefined {
  return usePages().find((page) => page.id === id);
}

/** Resolves once the active workspace doc has loaded from disk. */
export function whenWorkspaceReady(): Promise<void> {
  return workspaceReady;
}

export function useWorkspaceReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    void workspaceReady.then(() => active && setReady(true));
    return () => {
      active = false;
    };
  }, []);
  return ready;
}

/** Ancestors of a page from the root down, excluding the page itself. */
export function ancestorsOf(all: PageMeta[], page: PageMeta): PageMeta[] {
  const byId = new Map(all.map((p) => [p.id, p]));
  const chain: PageMeta[] = [];
  let parentId = page.parentId;
  while (parentId) {
    const parent = byId.get(parentId);
    if (!parent || chain.includes(parent)) break;
    chain.unshift(parent);
    parentId = parent.parentId;
  }
  return chain;
}

// Module state (open docs, providers, session) cannot survive hot replacement; reload the page instead.
if (import.meta.hot) {
  if (import.meta.hot.data.loaded) window.location.reload();
  import.meta.hot.data.loaded = true;
}
