import { invoke } from "@tauri-apps/api/core";

// The GitHub token never reaches JavaScript: Rust owns sign-in, refresh and
// proxied requests.

export type GithubUser = {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
};

export type DeviceCode = {
  userCode: string;
  verificationUri: string;
  /** Seconds until the code expires. */
  expiresIn: number;
  /** Seconds between polls (handled in Rust). */
  interval: number;
};

export type AuthStatus = {
  signedIn: boolean;
  user: GithubUser | null;
};

export type RelayTicket = {
  ticket: string;
  /** Unix time of expiry, as returned by the relay. */
  expiresAt: number;
  user: { id: number; login: string };
};

export const authStatus = () => invoke<AuthStatus>("auth_status");

/** Requests a device code and opens the verification page in the browser. */
export const authStart = () => invoke<DeviceCode>("auth_start");

/** Resolves when the user has authorized the app; rejects on denial, expiry or cancel. */
export const authWait = () => invoke<GithubUser>("auth_wait");

export const authCancel = () => invoke<void>("auth_cancel");

export const authSignOut = () => invoke<void>("auth_sign_out");

/** GET `https://api.github.com{path}`; `path` must start with "/". */
export const githubGet = <T = unknown>(path: string) => invoke<T>("github_get", { path });

/** A ticket from the saved relay; Rust sends the token to that relay only. */
export const relayTicket = (repoId: number, fullName: string) => invoke<RelayTicket>("relay_ticket", { repoId, fullName });

/** The relay chosen at sign-in and what it reported at `GET /config`. */
export type RelayConfig = {
  /** Normalized base URL without a trailing slash. */
  url: string;
  /** Client ID of the relay's GitHub App. */
  clientId: string;
  /** The GitHub App's slug, for "install the app" links. */
  appSlug: string | null;
};

/** The saved relay, or null when none has been chosen yet. */
export const relayConfig = () => invoke<RelayConfig | null>("relay_config");

/**
 * Validates `url`, reads the relay's config and saves it. Signs out on the Rust
 * side when the relay or its GitHub App changes.
 */
export const relayConnect = (url: string) => invoke<RelayConfig>("relay_connect", { url });
