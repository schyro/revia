import { useEffect, useState } from "react";
import type YProvider from "y-partyserver/provider";
import type { SyncTarget } from "./docs";
import { syncTarget } from "./docs";
import { useMembersStore } from "./members";
import { workspaceProvider } from "./workspace";

export type PresenceUser = SyncTarget["user"];

/** Other people with this doc open, one entry per user. */
export function usePresence(provider: YProvider | null): PresenceUser[] {
  const [users, setUsers] = useState<PresenceUser[]>([]);

  useEffect(() => {
    if (!provider) {
      setUsers([]);
      return;
    }
    const awareness = provider.awareness;
    type Changes = { added: number[]; updated: number[]; removed: number[] };
    const update = (changes?: Changes) => {
      // Our own state (cursor, BlockNote's "user" field, which it writes while the editor
      // is created during render) never changes the list of other people.
      if (changes && [...changes.added, ...changes.updated, ...changes.removed].every((id) => id === awareness.clientID)) {
        return;
      }
      const seen = new Map<number, PresenceUser>();
      awareness.getStates().forEach((state, clientId) => {
        const user = (state as { member?: PresenceUser }).member;
        if (clientId === awareness.clientID || typeof user?.login !== "string" || user.id === syncTarget()?.user.id) return;
        seen.set(user.id, user);
        useMembersStore.getState().remember({ id: user.id, login: user.login, avatarUrl: user.avatar });
      });
      const next = [...seen.values()];
      setUsers((prev) => (samePeople(prev, next) ? prev : next));
    };
    update();
    awareness.on("change", update);
    return () => awareness.off("change", update);
  }, [provider]);

  return users;
}

function samePeople(a: PresenceUser[], b: PresenceUser[]): boolean {
  return (
    a.length === b.length &&
    a.every((user, i) => {
      const other = b[i];
      return user.id === other.id && user.login === other.login && user.name === other.name && user.avatar === other.avatar && user.color === other.color;
    })
  );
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
