import { invoke } from "@tauri-apps/api/core";
import type { MessageKey, Translate } from "./i18n";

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

/** A data repo the signed-in user can reach through the relay's GitHub App. */
export type AppRepo = { id: number; full_name: string; private: boolean };

/** Every repo the GitHub App is installed on that the signed-in user can access. */
export async function listAppRepos(): Promise<AppRepo[]> {
  const { installations } = await githubGet<{ installations: { id: number }[] }>("/user/installations");
  const lists = await Promise.all(
    installations.map((i) => githubGet<{ repositories: AppRepo[] }>(`/user/installations/${i.id}/repositories?per_page=100`)),
  );
  return lists.flatMap((l) => l.repositories);
}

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
  relayVersion?: string | null;
  features?: { imageStorage: boolean } | null;
};

/** The saved relay, or null when none has been chosen yet. */
export const relayConfig = () => invoke<RelayConfig | null>("relay_config");

/** Re-read the saved relay without changing sign-in state. Older relays lack browser CORS headers. */
export const relayCheck = () => invoke<RelayConfig>("relay_check");

/**
 * Validates `url`, reads the relay's config and saves it. Signs out on the Rust
 * side when the relay or its GitHub App changes.
 */
export const relayConnect = (url: string) => invoke<RelayConfig>("relay_connect", { url });

// Match the native error strings at the IPC boundary so UI copy can change independently.
const nativeAuthErrors = new Map<string, MessageKey>([
  ["Enter the relay's full address, starting with https://", "auth.error.relayAddressInvalid"],
  ["The relay address must start with https://", "auth.error.relayRequiresHttps"],
  ["The relay address must start with https://. Plain http:// is only allowed for a relay on this computer (localhost).", "auth.error.relayHttpLocalOnly"],
  ["The relay address must not contain a user name or password", "auth.error.relayAddressHasCredentials"],
  ['The relay address must not contain "?" or "#"', "auth.error.relayAddressHasQueryOrFragment"],
  ["The relay address must not contain a path, only the host (and port)", "auth.error.relayAddressHasPath"],
  ["The sign-in code expired. Start again.", "auth.error.codeExpired"],
  ["Sign-in was denied on GitHub", "auth.error.signInDenied"],
  ["Sign-in cancelled", "auth.error.signInCancelled"],
  ["The GitHub session expired. Sign in again.", "auth.error.sessionExpired"],
  ["The saved session is no longer valid. Sign in again.", "auth.error.sessionInvalid"],
  ['Device Flow is turned off for this relay\'s GitHub App. Its owner has to tick "Enable Device Flow" in the app\'s settings on GitHub.', "auth.error.deviceFlowDisabled"],
  ["Unexpected response from GitHub", "auth.error.gitHubUnexpected"],
]);

const diagnosticMessages = {
  "Could not save the relay": "auth.error.relaySaveFailed",
  "Unexpected response from relay": "auth.error.relayUnexpectedResponse",
  "Network error": "auth.error.network",
  "Unexpected response from GitHub": "auth.error.gitHubUnexpectedDetails",
  "Could not open the browser": "auth.error.browserOpenFailed",
} as const satisfies Record<string, MessageKey>;

/** Translates app-owned errors from the native sign-in flow and preserves service details. */
export function authErrorText(message: string, t: Translate): string {
  const key = nativeAuthErrors.get(message);
  if (key) return t(key);
  const setup = /^This relay is not set up yet\. Its owner has to open (.+)\/setup\.$/.exec(message);
  if (setup) return t("auth.error.relayNotConfigured", { url: setup[1]! });
  const notFound = /^No Revia relay answered at (.+)\. Check the address\.$/.exec(message);
  if (notFound) return t("auth.error.relayNotFound", { url: notFound[1]! });
  const unreachable = /^Could not reach the relay at (\S+): (.*)$/s.exec(message);
  if (unreachable) return t("auth.error.relayUnreachable", { url: unreachable[1]!, details: unreachable[2]! });
  const relayStatus = /^Relay (\d{3}): (.*)$/s.exec(message);
  if (relayStatus) return t("auth.error.relayStatus", { status: relayStatus[1]!, details: relayStatus[2]! });
  for (const [label, key] of Object.entries(diagnosticMessages)) {
    const prefix = `${label}: `;
    if (message.startsWith(prefix)) return t(key, { details: message.slice(prefix.length) });
  }
  return message;
}
