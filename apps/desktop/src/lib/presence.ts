import { createContext, useContext, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { SyncTarget } from "./docs";
import { syncTarget } from "./docs";
import { useMembersStore } from "./members";
import { devMode, userColor } from "./session";
import { workspaceProvider } from "./workspace";

type OnlineMember = { id: number; login: string; cardIds?: string[] };
export type PresenceUser = OnlineMember & { avatar: string; color: string; cardIds: string[] };
export const PresenceContext = createContext<PresenceUser[] | null>(null);
export const PeekedCardContext = createContext<Dispatch<SetStateAction<string | null>> | null>(null);
const HEARTBEAT_MS = 30_000;
const RESPONSE_TIMEOUT_MS = 15_000;

function openPresence(target: SyncTarget, publish: (users: PresenceUser[] | null) => void) {
  const url = new URL(`/parties/presence-room/${target.repoId}~presence`, target.relayUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  if (devMode) {
    url.searchParams.set("dev-id", String(target.user.id));
    url.searchParams.set("dev-login", target.user.login);
  }

  let socket: WebSocket | null = null;
  let cardId: string | null = null;
  let lastSnapshot: string | undefined;
  let retryDelay = 1000;
  let waitingForTicket = false;
  let stopped = false;
  let retryTimer: number | undefined;
  let responseTimer: number | undefined;

  function clearResponseTimer() {
    window.clearTimeout(responseTimer);
    responseTimer = undefined;
  }

  function disconnect() {
    const previous = socket;
    socket = null;
    clearResponseTimer();
    lastSnapshot = undefined;
    if (!stopped) publish(null);
    previous?.close();
  }

  function retry() {
    disconnect();
    if (stopped || !navigator.onLine) return;
    window.clearTimeout(retryTimer);
    retryTimer = window.setTimeout(() => void connect(), retryDelay);
    retryDelay = Math.min(retryDelay * 2, HEARTBEAT_MS);
  }

  function sendPresence() {
    if (socket?.readyState !== WebSocket.OPEN) return;
    socket.send("ping");
    responseTimer ??= window.setTimeout(retry, RESPONSE_TIMEOUT_MS);
  }

  function sendViewedCard() {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ cardId }));
  }

  async function connect() {
    if (socket || waitingForTicket || stopped || !navigator.onLine) return;
    waitingForTicket = true;
    try {
      const ticket = await target.getTicket();
      if (stopped || !navigator.onLine) return;
      url.searchParams.set("ticket", ticket);
      const connection = new WebSocket(url);
      socket = connection;
      responseTimer = window.setTimeout(retry, RESPONSE_TIMEOUT_MS);
      connection.onopen = () => {
        if (socket !== connection) return;
        sendPresence();
        if (cardId !== null) sendViewedCard();
      };
      connection.onclose = () => {
        if (socket === connection) retry();
      };
      connection.onmessage = ({ data }) => {
        if (socket !== connection || typeof data !== "string") return;
        if (data === lastSnapshot) {
          clearResponseTimer();
          return;
        }
        let members: OnlineMember[];
        try {
          members = JSON.parse(data);
          if (!Array.isArray(members)) return;
        } catch {
          return;
        }
        clearResponseTimer();
        retryDelay = 1000;
        lastSnapshot = data;
        const users = members
          .filter((member) => member.id !== target.user.id)
          .map((member) => ({
            ...member,
            cardIds: member.cardIds ?? [],
            avatar: devMode ? "" : `https://avatars.githubusercontent.com/u/${member.id}`,
            color: userColor(member.id),
          }));
        const { remember } = useMembersStore.getState();
        for (const user of users) remember(target.repoId, { id: user.id, login: user.login, avatarUrl: user.avatar });
        publish(users);
      };
    } catch {
      retry();
    } finally {
      waitingForTicket = false;
    }
  }

  function wake() {
    window.clearTimeout(retryTimer);
    sendPresence();
    void connect();
  }

  function onVisibilityChange() {
    if (document.visibilityState === "visible") wake();
  }

  const heartbeat = window.setInterval(sendPresence, HEARTBEAT_MS);
  window.addEventListener("online", wake);
  window.addEventListener("offline", disconnect);
  document.addEventListener("visibilitychange", onVisibilityChange);
  wake();

  return {
    setCard(nextCardId: string | null) {
      if (nextCardId === cardId) return;
      cardId = nextCardId;
      sendViewedCard();
    },
    close() {
      stopped = true;
      window.clearTimeout(retryTimer);
      window.clearInterval(heartbeat);
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", disconnect);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      disconnect();
    },
  };
}

/** One live presence connection for the active teamspace. */
export function useTeamPresence(cardId: string | null): PresenceUser[] | null {
  const target = syncTarget();
  const current = useRef<ReturnType<typeof openPresence> | null>(null);
  const [users, setUsers] = useState<PresenceUser[] | null>(null);
  useEffect(() => {
    setUsers(null);
    if (!target) return;
    const connection = openPresence(target, setUsers);
    current.current = connection;
    return () => {
      current.current = null;
      connection.close();
    };
  }, [target]);
  useEffect(() => current.current?.setCard(cardId), [cardId, target]);
  return users;
}

export function usePresenceUsers(): PresenceUser[] | null {
  return useContext(PresenceContext);
}

export type SyncStatus = "local" | "signed-out" | "offline" | "syncing" | "synced";

/** Sync state of the active workspace, for the status indicator. */
export function useSyncStatus(hasTeamspace: boolean): SyncStatus {
  const provider = hasTeamspace ? workspaceProvider() : null;
  const [, rerender] = useState(0);

  useEffect(() => {
    const bump = () => rerender((n) => n + 1);
    window.addEventListener("online", bump);
    window.addEventListener("offline", bump);
    provider?.on("status", bump);
    provider?.on("synced", bump);
    // The workspace provider is created after local state loads; poll briefly until it exists.
    const timer = hasTeamspace && !provider ? window.setInterval(bump, 500) : undefined;
    return () => {
      window.removeEventListener("online", bump);
      window.removeEventListener("offline", bump);
      provider?.off("status", bump);
      provider?.off("synced", bump);
      window.clearInterval(timer);
    };
  }, [provider, hasTeamspace]);

  if (!hasTeamspace) return "local";
  if (!syncTarget()) return "signed-out";
  if (!navigator.onLine || !provider || !provider.wsconnected) return provider?.wsconnecting ? "syncing" : "offline";
  return provider.synced ? "synced" : "syncing";
}
