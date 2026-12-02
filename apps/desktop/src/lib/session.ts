import { isTauri } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { authStatus, relayTicket, type GithubUser } from "./auth-api";

/** A teamspace is a private data repo, identified by its numeric GitHub id. */
export type Teamspace = { repoId: number; fullName: string };

export const RELAY_URL = (import.meta.env.VITE_RELAY_URL ?? "http://localhost:8787").replace(/\/+$/, "");

const devRepoId = Number(import.meta.env.VITE_DEV_TEAMSPACE ?? 0);
/** Browser-only local relay testing with `dev:<id>` tickets (see vite-env.d.ts). */
export const devMode = devRepoId > 0 && !isTauri();

const devUser: GithubUser = {
  id: Math.floor(Math.random() * 1_000_000) + 1,
  login: `dev-${Math.random().toString(36).slice(2, 6)}`,
  name: null,
  avatarUrl: "",
};

type SessionState = {
  user: GithubUser | null;
  /** True once the stored sign-in state has been read. */
  userLoaded: boolean;
  teamspaces: Teamspace[];
  /** null = the local workspace on this device. */
  activeRepoId: number | null;
  /** Local notes were offered for moving once; do not ask again automatically. */
  localMoveOffered: boolean;
  setUser: (user: GithubUser | null) => void;
  addTeamspace: (teamspace: Teamspace) => void;
  removeTeamspace: (repoId: number) => void;
  setActive: (repoId: number | null) => void;
  setLocalMoveOffered: () => void;
};

export const useSession = create<SessionState>()(
  persist(
    (set) => ({
      user: devMode ? devUser : null,
      userLoaded: devMode,
      teamspaces: devMode ? [{ repoId: devRepoId, fullName: "dev/revia-data" }] : [],
      activeRepoId: null,
      localMoveOffered: false,
      setUser: (user) => set({ user, userLoaded: true }),
      addTeamspace: (teamspace) =>
        set((s) => ({
          teamspaces: s.teamspaces.some((t) => t.repoId === teamspace.repoId) ? s.teamspaces : [...s.teamspaces, teamspace],
        })),
      removeTeamspace: (repoId) =>
        set((s) => ({
          teamspaces: s.teamspaces.filter((t) => t.repoId !== repoId),
          activeRepoId: s.activeRepoId === repoId ? null : s.activeRepoId,
        })),
      setActive: (activeRepoId) => set({ activeRepoId }),
      setLocalMoveOffered: () => set({ localMoveOffered: true }),
    }),
    {
      name: devMode ? "revia-session-dev" : "revia-session",
      partialize: (s) => ({ teamspaces: s.teamspaces, activeRepoId: s.activeRepoId, localMoveOffered: s.localMoveOffered }),
      merge: (persisted, current) => {
        const saved = persisted as Partial<SessionState> | undefined;
        if (devMode) return { ...current, activeRepoId: saved?.activeRepoId ?? null };
        return { ...current, ...saved };
      },
    },
  ),
);

/** Reads the signed-in user from the Rust side once at startup. */
export async function loadUser(): Promise<void> {
  if (devMode || !isTauri()) {
    useSession.getState().setUser(useSession.getState().user);
    return;
  }
  try {
    const status = await authStatus();
    useSession.getState().setUser(status.signedIn ? (status.user ?? null) : null);
  } catch (error) {
    console.error("Could not read sign-in state", error);
    useSession.getState().setUser(null);
  }
}

/** Id written to `createdBy`: the GitHub user id when signed in, else "local". */
export function currentUserId(): string {
  const user = useSession.getState().user;
  return user ? String(user.id) : "local";
}

export function activeTeamspace(): Teamspace | null {
  const { teamspaces, activeRepoId } = useSession.getState();
  return teamspaces.find((t) => t.repoId === activeRepoId) ?? null;
}

const tickets = new Map<number, { ticket: string; expiresAt: number }>();
const pendingTickets = new Map<number, Promise<string>>();

/** A relay ticket for the teamspace, cached until a minute before it expires. */
export async function getTicket(teamspace: Teamspace): Promise<string> {
  if (devMode) return `dev:${teamspace.repoId}`;
  const cached = tickets.get(teamspace.repoId);
  if (cached && cached.expiresAt - Date.now() > 60_000) return cached.ticket;

  let pending = pendingTickets.get(teamspace.repoId);
  if (!pending) {
    pending = relayTicket(RELAY_URL, teamspace.repoId, teamspace.fullName)
      .then((result) => {
        tickets.set(teamspace.repoId, { ticket: result.ticket, expiresAt: result.expiresAt });
        return result.ticket;
      })
      .finally(() => pendingTickets.delete(teamspace.repoId));
    pendingTickets.set(teamspace.repoId, pending);
  }
  return pending;
}

export function clearTickets() {
  tickets.clear();
}

/** Stable, pleasant cursor color per user id. */
export function userColor(id: number): string {
  const colors = ["#5b7cff", "#9b6bff", "#22b07d", "#f08a3c", "#ec4899", "#0ea5e9", "#dba514", "#ef4444"];
  return colors[Math.abs(id) % colors.length] ?? "#5b7cff";
}

// Module state (open docs, providers, session) cannot survive hot replacement; reload the page instead.
if (import.meta.hot) {
  if (import.meta.hot.data.loaded) window.location.reload();
  import.meta.hot.data.loaded = true;
}
