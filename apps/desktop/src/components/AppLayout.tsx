import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { readPages, trashedTreeIds } from "@revia/core";
import { databaseScope, TREE_SCOPE, useUndoShortcuts, whiteboardScope } from "../lib/undo";
import { createPageAndOpen, useAppShortcuts } from "../lib/app-shortcuts";
import { useLaunchPage } from "../lib/launch-page";
import { useScrollRestore } from "../lib/scroll-restore";
import { createBackgroundSync } from "../lib/background-sync";
import { startImageSync } from "../lib/team-images";
import { publishMember } from "../lib/members";
import { acquireDoc, syncTarget, type SyncTarget } from "../lib/docs";
import { useInbox, useReminderClock } from "../lib/inbox";
import { listenForLinks } from "../lib/invite";
import { listenForNotificationClicks } from "../lib/notify";
import { openPageLink, type PageLink } from "../lib/page-link";
import { useTrayActions, useUnreadBadge, type TrayAction } from "../lib/taskbar";
import { requestUpdateCheck, useUpdateChecks } from "../lib/updater";
import { PeekedCardContext, PresenceContext, useTeamPresence } from "../lib/presence";
import { backfillIndex } from "../lib/search-index";
import { startAutoPurge } from "../lib/trash";
import { openQuickSwitcher, QuickSwitcher } from "./QuickSwitcher";
import { activeTeamspace, checkRelay, getTicket, loadRelay, loadUser, supportsImages, userColor, useSession } from "../lib/session";
import { openWorkspace, usePages, useWorkspaceReady, workspaceDoc, workspaceProvider } from "../lib/workspace";
import { MoveLocalNotesPrompt } from "./MoveLocalNotesDialog";
import { AppSettings, openAppSettings } from "./settings/AppSettings";
import { ChangelogDialog } from "./ChangelogDialog";
import { ShortcutListDialog } from "./ShortcutList";
import { usePanelShortcuts } from "../lib/panel-stack";
import { JoinInviteDialog } from "./InviteDialogs";
import { PanelLeftOpen } from "lucide-react";
import { isSidebarToggleKey, sidebarToggleHint, useSidebarPrefs } from "../lib/sidebar-prefs";
import { Sidebar } from "./Sidebar";
import { TooltipLayer } from "./ui/TooltipLayer";
import { WindowControls } from "./WindowControls";
import { Toaster } from "./ui/Toaster";
import { dismissActionToasts } from "../lib/toast";
import { MOTION, reducedMotion, usePresence } from "../lib/motion";
import { useTranslation } from "../lib/i18n";

/**
 * Opens the workspace for the active teamspace, the signed-in user and the
 * chosen relay, and remounts everything below when any of them changes, so no
 * component keeps a doc from the previous teamspace or connection. Without a
 * relay or a user, a teamspace opens local-only from disk.
 */
export function AppLayout() {
  const activeRepoId = useSession((s) => s.activeRepoId);
  const user = useSession((s) => s.user);
  const userLoaded = useSession((s) => s.userLoaded);
  const relayUrl = useSession((s) => s.relay?.url ?? null);
  const relayClient = useSession((s) => s.relay?.clientId);
  const relayLoaded = useSession((s) => s.relayLoaded);
  const [openedKey, setOpenedKey] = useState<string | null>(null);
  usePanelShortcuts();
  // The local workspace depends on neither the user nor the relay, so signing in there keeps open dialogs.
  const key = activeRepoId === null ? "local" : `${activeRepoId}:${user?.id ?? "anon"}:${relayUrl ?? "no-relay"}`;

  useEffect(() => {
    void loadUser();
    void loadRelay();
  }, []);

  useEffect(() => {
    if (!relayUrl) return;
    void checkRelay();
    window.addEventListener("online", checkRelay);
    return () => window.removeEventListener("online", checkRelay);
  }, [relayUrl, relayClient]);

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
    // Their Undo buttons belong to the workspace that goes away.
    dismissActionToasts();
    openWorkspace(teamspace?.repoId ?? null, sync);
    setOpenedKey(key);
  }, [key, userLoaded, relayLoaded, user, relayUrl]);

  useUpdateChecks();

  return (
    <>
      {openedKey === key ? <Workspace key={key} /> : null}
      {/* Outside the workspace, so signing in or out from it keeps the settings state. */}
      <AppSettings />
      <ChangelogDialog />
      <ShortcutListDialog />
      <JoinInviteDialog />
      <LinkListener />
      <Toaster />
      <TooltipLayer />
    </>
  );
}

function Workspace() {
  const t = useTranslation();
  const ready = useWorkspaceReady();
  useBackgroundSync();
  const images = useSession((s) => supportsImages(s.relay));
  useEffect(() => {
    const target = syncTarget();
    if (target && images) return startImageSync(target);
  }, [images]);
  useReminderClock();

  // List the signed-in user in the teamspace's people directory (for Person values).
  useEffect(() => {
    const me = syncTarget()?.user;
    if (ready && me) publishMember({ id: me.id, login: me.login, avatarUrl: me.avatar });
  }, [ready]);

  // Purge Trash items past the retention period, now and hourly.
  useEffect(() => (ready ? startAutoPurge() : undefined), [ready]);

  const pages = usePages();
  const [peekedCardId, setPeekedCardId] = useState<string | null>(null);
  const pageId = useRouterState({ select: (state) => state.matches.find((match) => match.routeId === "/p/$pageId")?.params.pageId });
  const viewedPage = pages.find((page) => page.id === pageId);
  const fullCardId = viewedPage && !viewedPage.archived && !viewedPage.isTemplate &&
    pages.some((page) => page.id === viewedPage.parentId && page.kind === "database") && !trashedTreeIds(pages).has(viewedPage.id)
    ? viewedPage.id
    : null;
  const presence = useTeamPresence(peekedCardId ?? fullCardId);

  // Without a sync target nothing loads every doc in the background, so index them here.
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

  useAppUndo();
  useAppShortcuts();
  const navigate = useNavigate();
  const onTrayAction = useCallback(
    (action: TrayAction) => {
      if (action === "new-page") createPageAndOpen(navigate);
      else if (action === "search") openQuickSwitcher();
      else {
        requestUpdateCheck();
        openAppSettings("about");
      }
    },
    [navigate],
  );
  useTrayActions(onTrayAction);

  const sidebarHidden = useSidebarPrefs((s) => s.hidden);
  const sidebarState = usePresence(!sidebarHidden, reducedMotion() ? 0 : MOTION.slow);
  const sidebarSlot = useRef<HTMLDivElement>(null);
  useSidebarSlide(sidebarSlot, sidebarHidden);
  const pageArea = useRef<HTMLDivElement>(null);
  usePageEnter(pageArea);
  useScrollRestore(pageArea);
  const launched = useLaunchPage(ready);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isSidebarToggleKey(event)) return;
      event.preventDefault();
      useSidebarPrefs.getState().toggleHidden();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <PresenceContext value={presence}>
      <div className="flex h-full">
        {sidebarState && (
          // Slides its width to and from zero on hide and show; the sidebar keeps its own width.
          <div ref={sidebarSlot} className="flex shrink-0" inert={sidebarState === "closing" || undefined}>
            <Sidebar />
          </div>
        )}
        <main className="relative flex min-w-0 flex-1 flex-col">
          {sidebarHidden && (
            // Left of the page headers' 32px side padding; the window drag region stays around it.
            <button
              type="button"
              onClick={() => useSidebarPrefs.getState().setHidden(false)}
              data-tooltip={t("navigation.showSidebar")}
              data-tooltip-keys={sidebarToggleHint}
              aria-label={t("navigation.showSidebar")}
              className="absolute top-2.5 left-1 z-20 grid size-7 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg"
            >
              <PanelLeftOpen className="size-4" />
            </button>
          )}
          <div ref={pageArea} data-page-area className="flex min-h-0 flex-1 flex-col">
            {ready && launched && <PeekedCardContext value={setPeekedCardId}><Outlet /></PeekedCardContext>}
          </div>
          <WindowControls />
        </main>
        <MoveLocalNotesPrompt />
        {ready && <QuickSwitcher />}
        {ready && <UnreadBadge />}
      </div>
    </PresenceContext>
  );
}

/**
 * Fades the page area in (160ms) when another page opens; the first load does not animate.
 * This animates the live page rather than using a view transition, which would send every
 * click made during it to <html>.
 */
function usePageEnter(area: RefObject<HTMLDivElement | null>) {
  // The rendered match, not the location, so the fade starts in the frame that shows the new page.
  const pathname = useRouterState({ select: (s) => s.matches[s.matches.length - 1]?.pathname });
  const shown = useRef(pathname);
  useLayoutEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    const rise = reducedMotion() ? 0 : 4;
    area.current?.animate([{ opacity: 0, transform: `translateY(${rise}px)` }, { opacity: 1, transform: "translateY(0)" }], {
      duration: MOTION.base,
      easing: MOTION.easeOut,
    });
  }, [pathname, area]);
}

/**
 * Slides the sidebar's slot between zero and the sidebar's width (200ms) when the user hides
 * or shows it. The resize drag changes the sidebar's own width and stays instant.
 */
function useSidebarSlide(slot: RefObject<HTMLDivElement | null>, hidden: boolean) {
  const first = useRef(true);
  const running = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const element = slot.current;
    if (!element || reducedMotion()) return;
    // Starts from where a running slide is, so a quick second toggle turns it around.
    const from = running.current ? element.getBoundingClientRect().width : hidden ? element.scrollWidth : 0;
    running.current?.cancel();
    const to = hidden ? 0 : element.scrollWidth;
    element.style.overflow = "hidden";
    const animation = element.animate([{ width: `${from}px` }, { width: `${to}px` }], {
      duration: MOTION.slow,
      easing: MOTION.easeOut,
      fill: "forwards",
    });
    running.current = animation;
    animation.finished.then(
      () => {
        if (running.current !== animation) return;
        running.current = null;
        // A hidden sidebar unmounts at zero width.
        if (hidden) return;
        // Hand the width back to the layout, so the resize drag follows the sidebar again.
        animation.cancel();
        element.style.overflow = "";
      },
      () => {},
    );
  }, [hidden, slot]);
}

/**
 * Ctrl+Z / Ctrl+Y for the page tree and for the board or table on screen (also from a
 * row opened as a page). When an undo removes the open page, go Home.
 */
function useAppUndo() {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const pages = usePages();
  const current = useRef({ pathname, pages });
  current.current = { pathname, pages };

  const openPage = () => {
    const match = /^\/p\/([^/]+)/.exec(current.current.pathname);
    if (!match) return null;
    const id = decodeURIComponent(match[1]!);
    return { id, page: current.current.pages.find((p) => p.id === id) };
  };

  useUndoShortcuts(
    () => {
      const scopes = [TREE_SCOPE];
      const page = openPage()?.page;
      if (!page) return scopes;
      if (page.kind === "database") scopes.push(databaseScope(page.id));
      if (page.whiteboard) scopes.push(whiteboardScope(page.id));
      const parent = current.current.pages.find((p) => p.id === page.parentId);
      if (parent?.kind === "database") scopes.push(databaseScope(parent.id));
      return scopes;
    },
    () => {
      // Pages update synchronously from the workspace doc, so read them fresh.
      const open = openPage();
      if (!open) return;
      const all = readPages(workspaceDoc);
      const page = all.find((p) => p.id === open.id);
      if (!page || page.archived || trashedTreeIds(all).has(page.id)) void navigate({ to: "/" });
    },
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

/** Opens pages from `revia://` links and clicked notifications; renders nothing. */
function LinkListener() {
  const navigate = useNavigate();
  useEffect(() => {
    const open = (link: PageLink) => openPageLink(link, navigate);
    const stopLinks = listenForLinks(open);
    const stopClicks = listenForNotificationClicks(open);
    return () => {
      stopLinks();
      stopClicks();
    };
  }, [navigate]);
  return null;
}

/** Mirrors the inbox's unread count on the taskbar and tray; renders nothing. */
function UnreadBadge() {
  useUnreadBadge(useInbox().unread);
  return null;
}
