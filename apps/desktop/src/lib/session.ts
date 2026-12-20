import { isTauri } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { authSignOut, authStatus, relayCheck, relayConfig, relayTicket, type GithubUser, type RelayConfig } from "./auth-api";

/** A teamspace is a private data repo, identified by its numeric GitHub id. */
export type Teamspace = { repoId: number; fullName: string };

const devRepoId = Number(import.meta.env.VITE_DEV_TEAMSPACE ?? 0);
/** Browser-only local relay testing with `dev:<id>` tickets (see vite-env.d.ts). */
export const devMode = devRepoId > 0 && !isTauri();

/** The relay of the browser sync-test mode. The desktop app asks the user for its relay instead. */
const devRelay: RelayConfig = {
  url: (import.meta.env.VITE_RELAY_URL ?? "http://localhost:8787").replace(/\/+$/, ""),
  clientId: "",
  appSlug: null,
};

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
  /** The relay chosen at sign-in. Rust owns it, so it is not persisted here. null = local only. */
  relay: RelayConfig | null;
  /** True once the saved relay has been read. */
  relayLoaded: boolean;
  relayStatus: "idle" | "checking" | "checked" | "unreachable";
  teamspaces: Teamspace[];
  /** null = the local workspace on this device. */
  activeRepoId: number | null;
  /** Local notes were offered for moving once; do not ask again automatically. */
  localMoveOffered: boolean;
  setUser: (user: GithubUser | null) => void;
  setRelay: (relay: RelayConfig | null) => void;
  addTeamspace: (teamspace: Teamspace) => void;
  removeTeamspace: (repoId: number) => void;
  setActive: (repoId: number | null) => void;
  setLocalMoveOffered: () => void;
};

export const useSession = create<SessionState>()(
  persist(
    (set, get) => ({
      user: devMode ? devUser : null,
      userLoaded: devMode,
      relay: devMode ? devRelay : null,
      relayLoaded: devMode,
      relayStatus: "idle",
      teamspaces: devMode ? [{ repoId: devRepoId, fullName: "dev/revia-data" }] : [],
      activeRepoId: null,
      localMoveOffered: false,
      setUser: (user) => set({ user, userLoaded: true }),
      setRelay: (relay) => {
        const previous = get().relay;
        // Tickets are only valid at the relay that issued them.
        if (previous?.url !== relay?.url || previous?.clientId !== relay?.clientId) clearTickets();
        set({ relay, relayLoaded: true, relayStatus: "idle" });
      },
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

/** Reads the saved relay from the Rust side once at startup. */
export async function loadRelay(): Promise<void> {
  const { setRelay } = useSession.getState();
  if (devMode) return setRelay(devRelay);
  if (!isTauri()) return setRelay(null);
  try {
    setRelay(await relayConfig());
  } catch (error) {
    console.error("Could not read the saved relay", error);
    setRelay(null);
  }
}

export const MIN_IMAGE_RELAY = "0.2.0";
/** First relay that applies the teamspace's image retention setting. */
export const MIN_IMAGE_RETENTION_RELAY = "0.3.0";
/** First relay that counts whiteboard images as used; older ones would delete them as unused. */
export const MIN_WHITEBOARD_IMAGE_RELAY = "0.4.0";

/**
 * Whether the relay stores images and is at least `min`. Old files on disk have no feature
 * info. A successful legacy response explicitly reports false.
 */
export function supportsImages(relay: RelayConfig | null, min = MIN_IMAGE_RELAY): boolean | undefined {
  if (!relay?.features) return undefined;
  if (!relay.features.imageStorage || !relay.relayVersion) return false;
  const version = /^(\d+)\.(\d+)\.(\d+)(?:\+[-.\w]+)?$/.exec(relay.relayVersion);
  if (!version) return false;
  const minimum = min.split(".").map(Number);
  for (const [i, part] of minimum.entries()) {
    const current = Number(version[i + 1]);
    if (current !== part) return current > part;
  }
  return true;
}

async function browserRelayCheck(relay: RelayConfig): Promise<RelayConfig> {
  const response = await fetch(new URL("/config", relay.url), {
    credentials: "omit", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("Relay unavailable");
  const config = await response.json();
  if (typeof config?.clientId !== "string" || !config.clientId.trim()) throw new Error("Invalid relay response");
  return {
    ...relay,
    relayVersion: typeof config.relayVersion === "string" ? config.relayVersion : null,
    features: { imageStorage: config.features?.imageStorage === true },
  };
}

/** Refresh the active relay only. A connectivity failure preserves previously confirmed offline capabilities. */
export async function checkRelay() {
  const { relay, relayStatus } = useSession.getState();
  if (!relay || relayStatus === "checking") return;
  useSession.setState({ relayStatus: "checking" });
  try {
    const fresh = await (devMode ? browserRelayCheck(relay) : relayCheck());
    if (useSession.getState().relay !== relay) return;
    if (fresh.url !== relay.url || fresh.clientId !== relay.clientId) throw new Error("Relay changed");
    useSession.setState({ relay: fresh, relayStatus: "checked" });
  } catch {
    if (useSession.getState().relay === relay) useSession.setState({ relayStatus: "unreachable" });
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
/** Bumped by `clearTickets`, so a request started before it cannot cache its result. */
let ticketGeneration = 0;

/** A relay ticket for the teamspace, cached until a minute before it expires. */
export async function getTicket(teamspace: Teamspace): Promise<string> {
  if (devMode) return `dev:${teamspace.repoId}`;
  const cached = tickets.get(teamspace.repoId);
  if (cached && cached.expiresAt - Date.now() > 60_000) return cached.ticket;

  let pending = pendingTickets.get(teamspace.repoId);
  if (!pending) {
    const generation = ticketGeneration;
    const request = relayTicket(teamspace.repoId, teamspace.fullName)
      .then((result) => {
        if (generation === ticketGeneration) tickets.set(teamspace.repoId, { ticket: result.ticket, expiresAt: result.expiresAt });
        return result.ticket;
      })
      .finally(() => {
        if (pendingTickets.get(teamspace.repoId) === request) pendingTickets.delete(teamspace.repoId);
      });
    pending = request;
    pendingTickets.set(teamspace.repoId, request);
  }
  return pending;
}

/** Forgets cached tickets. Call it when the relay changes or the user signs out. */
export function clearTickets() {
  ticketGeneration++;
  tickets.clear();
  pendingTickets.clear();
}

/** Signs out of GitHub on this device. The browser sync-test user cannot sign out. */
export async function signOut(): Promise<void> {
  if (devMode) return;
  await authSignOut();
  clearTickets();
  useSession.getState().setUser(null);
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
