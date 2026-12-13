/**
 * Effective relay config. Secrets in the Worker's environment always win over
 * values stored in the RelayConfig object: that keeps relays configured by
 * hand working and is the recovery path, since stored config cannot be reset.
 */
import { createAppJwt, GitHubClient, importAppPrivateKey } from "./github-app";
import type { AppCredentials, ConfiguredApp, OwnerType } from "./setup";

type SecretName = "TICKET_SECRET" | "GITHUB_APP_CLIENT_ID" | "GITHUB_APP_PRIVATE_KEY" | "SETUP_PASSWORD" | "DEV_AUTH_BYPASS" | "STORAGE_ADMIN_ID";
/** Generated types only know the secrets present in the local `.dev.vars`, so treat all of them as optional. */
export type Secrets = Partial<Record<SecretName, string>>;

export function secrets(env: Env): Secrets {
  const all = env as Env & Secrets;
  return {
    TICKET_SECRET: all.TICKET_SECRET || undefined,
    GITHUB_APP_CLIENT_ID: all.GITHUB_APP_CLIENT_ID || undefined,
    GITHUB_APP_PRIVATE_KEY: all.GITHUB_APP_PRIVATE_KEY || undefined,
    SETUP_PASSWORD: all.SETUP_PASSWORD || undefined,
    DEV_AUTH_BYPASS: all.DEV_AUTH_BYPASS || undefined,
    STORAGE_ADMIN_ID: all.STORAGE_ADMIN_ID || undefined,
  };
}

export function relayConfig(env: Env) {
  return env.RelayConfig.get(env.RelayConfig.idFromName("global"));
}

// Module-scope caches: every Durable Object request counts on the free plan, and
// WebSocket connects must not each spend one. Stored values never change once set.
let storedTicketKey: Promise<string> | null = null;
let storedApp: ConfiguredApp | null = null;
const envAppInfo = new Map<string, { slug: string; ownerLogin: string | null; ownerType: OwnerType | null }>();
let envAppInfoRetryAt = 0;
const APP_INFO_RETRY_MS = 10 * 60 * 1000;

/** The ticket HMAC key: TICKET_SECRET if set, else the key generated once by the RelayConfig object. */
export function resolveTicketKey(env: Env): Promise<string> {
  const fromEnv = secrets(env).TICKET_SECRET;
  if (fromEnv) return Promise.resolve(fromEnv);
  if (!storedTicketKey) {
    const pending = (async () => relayConfig(env).getOrCreateTicketKey())();
    pending.catch(() => {
      if (storedTicketKey === pending) storedTicketKey = null;
    });
    storedTicketKey = pending;
  }
  return storedTicketKey;
}

/** Client ID and private key for the backup: env if both are set, else the stored app. */
export async function resolveAppCredentials(env: Env): Promise<AppCredentials | null> {
  const s = secrets(env);
  if (s.GITHUB_APP_CLIENT_ID && s.GITHUB_APP_PRIVATE_KEY) {
    return { clientId: s.GITHUB_APP_CLIENT_ID, privateKeyPem: s.GITHUB_APP_PRIVATE_KEY };
  }
  return relayConfig(env).getAppCredentials();
}

/**
 * The effective app, or null while the relay needs setup. Order: the env pair,
 * then the stored app, then an env Client ID alone (no backup without a key,
 * but sign-in works). Any env Client ID therefore also keeps /setup closed.
 */
export async function resolveConfiguredApp(env: Env): Promise<ConfiguredApp | null> {
  const s = secrets(env);
  if (s.GITHUB_APP_CLIENT_ID && s.GITHUB_APP_PRIVATE_KEY) return envApp(env, s.GITHUB_APP_CLIENT_ID, s.GITHUB_APP_PRIVATE_KEY);
  if (!storedApp) {
    const stored = await relayConfig(env).getAppConfig();
    if (stored) {
      storedApp = { clientId: stored.clientId, slug: stored.slug, ownerLogin: stored.ownerLogin, ownerType: stored.ownerType };
    }
  }
  if (storedApp) return storedApp;
  if (s.GITHUB_APP_CLIENT_ID) return envApp(env, s.GITHUB_APP_CLIENT_ID, undefined);
  return null;
}

/** An env-configured app; slug and owner come from `GET /app` once, cached in the RelayConfig object. */
async function envApp(env: Env, clientId: string, privateKeyPem: string | undefined): Promise<ConfiguredApp> {
  const cached = envAppInfo.get(clientId);
  if (cached) return { clientId, ...cached };
  const unknown: ConfiguredApp = { clientId, slug: null, ownerLogin: null, ownerType: null };
  if (Date.now() < envAppInfoRetryAt) return unknown;
  try {
    const stub = relayConfig(env);
    const stored = await stub.getCachedAppInfo(clientId);
    if (stored?.slug) {
      envAppInfo.set(clientId, { slug: stored.slug, ownerLogin: stored.ownerLogin, ownerType: stored.ownerType });
      return { clientId, ...stored };
    }
    if (!privateKeyPem) return unknown;
    const jwt = await createAppJwt(await importAppPrivateKey(privateKeyPem), clientId);
    const app = await new GitHubClient().request<{ slug?: unknown; owner?: { login?: unknown; type?: unknown } | null }>("GET", "/app", {
      token: jwt,
    });
    if (typeof app.slug !== "string" || app.slug.length === 0) throw new Error("GET /app returned no slug");
    const info = {
      slug: app.slug,
      ownerLogin: typeof app.owner?.login === "string" ? app.owner.login : null,
      ownerType: app.owner?.type === "Organization" || app.owner?.type === "User" ? (app.owner.type as OwnerType) : null,
    };
    await stub.setCachedAppInfo(clientId, info);
    envAppInfo.set(clientId, info);
    return { clientId, ...info };
  } catch (error) {
    // Never fails /config; retry later. Only the message: it never contains the key.
    console.log(`config: could not look up the GitHub App: ${error instanceof Error ? error.message : "unknown error"}`);
    envAppInfoRetryAt = Date.now() + APP_INFO_RETRY_MS;
    return unknown;
  }
}
