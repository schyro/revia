import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Outlet } from "@tanstack/react-router";
import { createBackgroundSync } from "../lib/background-sync";
import { publishMember } from "../lib/members";
import { acquireDoc, syncTarget, type SyncTarget } from "../lib/docs";
import { useReminderClock } from "../lib/inbox";
import { backfillIndex } from "../lib/search-index";
import { QuickSwitcher } from "./QuickSwitcher";
import { activeTeamspace, getTicket, loadRelay, loadUser, userColor, useSession } from "../lib/session";
import { useApplyTheme } from "../lib/theme";
import { openWorkspace, usePages, useWorkspaceReady, workspaceProvider } from "../lib/workspace";
import { MoveLocalNotesPrompt } from "./MoveLocalNotesDialog";
import { Sidebar } from "./Sidebar";

/**
 * Opens the workspace for the active teamspace, the signed-in user and the
 * chosen relay, and remounts everything below when any of them changes, so no
 * component keeps a doc from the previous teamspace or connection. Without a
 * relay or a user, a teamspace opens local-only from disk.
 */
export function AppLayout() {
  useApplyTheme();
  const activeRepoId = useSession((s) => s.activeRepoId);
  const user = useSession((s) => s.user);
  const userLoaded = useSession((s) => s.userLoaded);
  const relayUrl = useSession((s) => s.relay?.url ?? null);
  const relayLoaded = useSession((s) => s.relayLoaded);
  const [openedKey, setOpenedKey] = useState<string | null>(null);
  // The local workspace depends on neither the user nor the relay, so signing in there keeps open dialogs.
  const key = activeRepoId === null ? "local" : `${activeRepoId}:${user?.id ?? "anon"}:${relayUrl ?? "no-relay"}`;

  useEffect(() => {
    void loadUser();
    void loadRelay();
  }, []);

  useLayoutEffect(() => {
    if (!userLoaded || !relayLoaded) return;
    const teamspace = activeTeamspace();
    const sync: SyncTarget | null =
      teamspace && user && relayUrl
        ? {
            repoId: teamspace.repoId,
            relayUrl,
            getTicket: () => getTicket(teamspace),
            user: { id: user.id, login: user.login, name: user.name ?? user.login, avatar: user.avatarUrl, color: userColor(user.id) },
          }
        : null;
    openWorkspace(teamspace?.repoId ?? null, sync);
    setOpenedKey(key);
  }, [key, userLoaded, relayLoaded, user, relayUrl]);

  return openedKey === key ? <Workspace key={key} /> : null;
}

function Workspace() {
  const ready = useWorkspaceReady();
  useBackgroundSync();
  useReminderClock();

  // List the signed-in user in the teamspace's people directory (for Person values).
  useEffect(() => {
    const me = syncTarget()?.user;
    if (ready && me) publishMember({ id: me.id, login: me.login, avatarUrl: me.avatar });
  }, [ready]);

  // Without a sync target nothing loads every doc in the background, so index them here.
  const pages = usePages();
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  useEffect(() => {
    if (!ready || syncTarget()) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      backfillIndex(pagesRef.current, acquireDoc, () => cancelled).catch((error) => console.error("Search backfill failed", error));
    }, 3000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [ready]);

  return (
    <div className="flex h-full">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col">{ready ? <Outlet /> : null}</main>
      <MoveLocalNotesPrompt />
      {ready && <QuickSwitcher />}
    </div>
  );
}

/** Keeps every doc of the active teamspace synced while it is open. */
function useBackgroundSync() {
  const pages = usePages();
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const syncRef = useRef<ReturnType<typeof createBackgroundSync> | null>(null);

  // The effect owns the instance, so StrictMode's mount -> cleanup -> mount ends with a
  // live one instead of reusing an instance its cleanup already stopped.
  useEffect(() => {
    if (!syncTarget()) return;
    const sync = createBackgroundSync();
    syncRef.current = sync;
    sync.schedule(pagesRef.current);
    let provider = workspaceProvider();
    let wasConnected = false;
    const onStatus = ({ status }: { status: string }) => {
      if (status === "connected" && !wasConnected) sync.restart(pagesRef.current);
      wasConnected = status === "connected";
    };
    // The provider appears once the workspace has loaded from disk.
    const timer = window.setInterval(() => {
      if (provider) return;
      provider = workspaceProvider();
      provider?.on("status", onStatus);
    }, 300);
    provider?.on("status", onStatus);
    return () => {
      sync.stop();
      if (syncRef.current === sync) syncRef.current = null;
      window.clearInterval(timer);
      provider?.off("status", onStatus);
    };
  }, []);

  useEffect(() => syncRef.current?.schedule(pages), [pages]);
}
