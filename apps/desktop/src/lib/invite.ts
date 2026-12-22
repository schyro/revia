import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";
import { parsePageLink, type PageLink } from "./page-link";
import { toAppLink } from "./web-link";

/**
 * A team invite: where the team's relay is and which teamspace to open. It holds no
 * secret. Access still comes only from GitHub (the person must be able to read the
 * data repo), so a forwarded invite gives nobody access, and the app always asks
 * before acting on one.
 *
 * Link form: `revia://join?relay=<https url>&repo=<numeric repo id>&name=<owner/repo>`,
 * shared as an https link (`web-link.ts`).
 */
export type Invite = {
  /** The relay's base URL, normalized without a trailing slash. */
  relay: string;
  repoId: number;
  /** `owner/repo` as the inviter saw it; only a label until GitHub confirms the id. */
  fullName: string;
};

const SCHEME = "revia:";
const FULL_NAME = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The relay address an invite may carry: https, or http to this computer, with no
 * credentials, path, query or fragment. Mirrors the Rust check that guards sign-in,
 * so a link cannot steer the app anywhere sign-in would refuse.
 */
function normalizeRelay(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const secure = url.protocol === "https:" || (url.protocol === "http:" && LOOPBACK.has(url.hostname));
  if (!secure || !url.hostname || url.username || url.password || url.search || url.hash) return null;
  if (url.pathname.replace(/\/+$/, "") !== "") return null;
  return url.origin;
}

export function buildInvite(invite: Invite): string {
  const params = new URLSearchParams({ relay: invite.relay, repo: String(invite.repoId), name: invite.fullName });
  return `revia://join?${params.toString()}`;
}

/** Reads an invite link in its app or web form, or returns null for anything that is not a valid one. */
export function parseInvite(text: string): Invite | null {
  const raw = toAppLink(text);
  if (raw.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  // `revia://join?...` parses with host "join"; tolerate `revia:join?...` too.
  const target = url.host || url.pathname.replace(/^\/+/, "");
  if (url.protocol !== SCHEME || target.replace(/\/+$/, "") !== "join") return null;
  const relay = normalizeRelay(url.searchParams.get("relay") ?? "");
  const repoText = url.searchParams.get("repo") ?? "";
  const repoId = /^\d{1,15}$/.test(repoText) ? Number(repoText) : NaN;
  const fullName = url.searchParams.get("name") ?? "";
  if (!relay || !Number.isSafeInteger(repoId) || repoId <= 0 || !FULL_NAME.test(fullName)) return null;
  return { relay, repoId, fullName };
}

type InviteState = {
  /** The invite waiting for the user's answer, if any. */
  pending: Invite | null;
  /** True when the last link received could not be read. */
  invalid: boolean;
  open: (invite: Invite | null) => void;
  /** Hands over a link from the OS or the clipboard. */
  receive: (text: string) => void;
  dismiss: () => void;
};

export const useInvites = create<InviteState>()((set) => ({
  pending: null,
  invalid: false,
  open: (pending) => set({ pending, invalid: false }),
  receive: (text) => {
    const invite = parseInvite(text);
    set(invite ? { pending: invite, invalid: false } : { pending: null, invalid: true });
  },
  dismiss: () => set({ pending: null, invalid: false }),
}));

/**
 * Picks up `revia://` links the OS hands the app, now and whenever one arrives. Page links go
 * to `openPage`; everything else is treated as an invite.
 */
export function listenForLinks(openPage: (link: PageLink) => void): () => void {
  if (!isTauri()) return () => undefined;
  const take = () => {
    void invoke<string[]>("invite_take")
      .then((links) => {
        const latest = links[links.length - 1];
        if (!latest) return;
        const page = parsePageLink(latest);
        if (page) openPage(page);
        else useInvites.getState().receive(latest);
      })
      .catch((error: unknown) => console.error("Could not read links", error));
  };
  let stop: (() => void) | null = null;
  let stopped = false;
  void listen("invite-link", take).then((unlisten) => {
    if (stopped) unlisten();
    else stop = unlisten;
  });
  take();
  return () => {
    stopped = true;
    stop?.();
  };
}
