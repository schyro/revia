import { DurableObject } from "cloudflare:workers";
import { version as relayVersion } from "../package.json";
import { routePartykitRequest } from "partyserver";
import { YServer } from "y-partyserver";
import * as Y from "yjs";
import { authorizeConnection, roomRepoId, signTicket, type AuthError } from "./auth";
import { imageReferences, imageRetentionDays } from "./assets";
import { backupBatch, type DirtyEntry } from "./backup";
import { relayConfig, resolveAppCredentials, resolveConfiguredApp, resolveTicketKey, secrets } from "./config";
import { createAppJwt, GitHubClient, importAppPrivateKey, listInstallationRepos, type InstallationRepo } from "./github-app";
import { handleSetup } from "./setup";
import { presenceIdentityHeader } from "./presence-room";
import { assetRequest, AssetStore } from "./asset-store";

export { AssetStore };

export { RelayConfig } from "./relay-config";
export { PresenceRoom } from "./presence-room";

const TICKET_TTL_MS = 15 * 60 * 1000;
const VERIFY_CACHE_TTL_MS = 5 * 60 * 1000;
const VERIFY_CACHE_MAX = 1000;
const GITHUB_HEADERS = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "revia-relay",
};

/** Successful GitHub verifications, keyed by SHA-256(token) + repo id. Never holds a raw token. */
const verifyCache = new Map<string, { userId: number; login: string; expires: number }>();

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function githubGet(path: string, token: string): Promise<Response> {
  return fetch(`https://api.github.com${path}`, { headers: { ...GITHUB_HEADERS, Authorization: `Bearer ${token}` } });
}

/** Maps a failed GitHub response to our status: 401 -> 401, everything else -> 403. */
function githubFailure(status: number): Response {
  return status === 401
    ? json({ error: "github_unauthorized", message: "GitHub rejected the token." }, 401)
    : json({ error: "repo_forbidden", message: "The token cannot access this repository." }, 403);
}

async function handleTicketRequest(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const match = /^Bearer\s+(\S+)$/i.exec(request.headers.get("Authorization") ?? "");
  if (!match) return json({ error: "missing_token", message: "Authorization: Bearer <GitHub token> is required." }, 401);
  const token = match[1]!;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_body", message: "Body must be JSON." }, 400);
  }
  const { repoId, fullName } = (body ?? {}) as { repoId?: unknown; fullName?: unknown };
  if (typeof repoId !== "number" || !Number.isSafeInteger(repoId) || repoId <= 0) {
    return json({ error: "invalid_body", message: "repoId must be a positive integer." }, 400);
  }
  if (typeof fullName !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(fullName)) {
    return json({ error: "invalid_body", message: 'fullName must look like "owner/name".' }, 400);
  }

  const now = Date.now();
  const cacheKey = `${await sha256Hex(token)}:${repoId}`;
  let identity = verifyCache.get(cacheKey);
  if (identity && identity.expires <= now) {
    verifyCache.delete(cacheKey);
    identity = undefined;
  }

  if (!identity) {
    const [repoResponse, userResponse] = await Promise.all([githubGet(`/repos/${fullName}`, token), githubGet("/user", token)]);
    if (!repoResponse.ok) return githubFailure(repoResponse.status);
    if (!userResponse.ok) return githubFailure(userResponse.status);
    const repo = (await repoResponse.json()) as { id?: number };
    const user = (await userResponse.json()) as { id?: number; login?: string };
    if (repo.id !== repoId) {
      return json({ error: "repo_mismatch", message: "fullName does not belong to repoId." }, 403);
    }
    if (typeof user.id !== "number" || typeof user.login !== "string") {
      return json({ error: "github_unexpected", message: "Unexpected response from GitHub." }, 502);
    }
    identity = { userId: user.id, login: user.login, expires: now + VERIFY_CACHE_TTL_MS };
    if (verifyCache.size >= VERIFY_CACHE_MAX) {
      for (const [key, value] of verifyCache) if (value.expires <= now) verifyCache.delete(key);
      if (verifyCache.size >= VERIFY_CACHE_MAX) verifyCache.clear();
    }
    verifyCache.set(cacheKey, identity);
  }

  const expiresAt = now + TICKET_TTL_MS;
  let ticketKey: string;
  try {
    ticketKey = await resolveTicketKey(env);
  } catch {
    return json({ error: "server_misconfigured", message: "The relay could not load its ticket key." }, 500);
  }
  const ticket = await signTicket(ticketKey, { repoId, userId: identity.userId, login: identity.login, exp: expiresAt });
  return json({ ticket, expiresAt, user: { id: identity.userId, login: identity.login } });
}

const AUTH_STATUS: Record<AuthError, number> = {
  wrong_party: 404,
  bad_room: 403,
  missing_ticket: 401,
  invalid_ticket: 401,
  wrong_repo: 403,
  server_misconfigured: 500,
};

/** Only public rooms with a valid ticket for the room's repo. */
async function guardParty(request: Request, lobby: { className: string; name: string }, env: Env): Promise<Response | Request | undefined> {
  const party = lobby.className === "PresenceRoom" ? "presence-room" : lobby.className === "DocRoom" ? "doc-room" : lobby.className;
  let room = lobby.name;
  try {
    room = decodeURIComponent(room);
  } catch {
    return json({ error: "bad_room" }, 403);
  }
  const params = new URL(request.url).searchParams;
  const ticket = params.get("ticket");
  const options = { getTicketKey: () => resolveTicketKey(env), DEV_AUTH_BYPASS: secrets(env).DEV_AUTH_BYPASS };
  const result = await authorizeConnection(options, { party, room }, ticket);
  if (!result.ok) return json({ error: result.error }, AUTH_STATUS[result.error]);
  if (party !== "presence-room") return;
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response(null, { status: 426 });

  const { userId, login } = result.payload;
  const identity = { id: userId, login };
  // Browser dev sessions share one bypass ticket, so let each use its generated identity.
  if (ticket?.startsWith("dev:")) {
    const id = Number(params.get("dev-id"));
    const devLogin = params.get("dev-login") ?? "";
    if (Number.isSafeInteger(id) && id > 0 && /^dev-[a-z0-9]{1,12}$/.test(devLogin)) {
      identity.id = id;
      identity.login = devLogin;
    }
  }
  const forwarded = new Request(request);
  forwarded.headers.set(presenceIdentityHeader, JSON.stringify(identity));
  return forwarded;
}

/**
 * One Durable Object per Yjs doc. Merges client updates, persists the doc in
 * its SQLite storage, and marks the doc dirty for the hourly backup.
 */
export class DocRoom extends YServer<Env> {
  // Hibernatable WebSockets: an idle room with open connections is not billed for
  // duration. partyserver defaults to false, which bills every connected second.
  // Pending save timers keep the object awake, so debounced saves still complete.
  static options = { hibernate: true };
  static callbackOptions = { debounceWait: 2000, debounceMaxWait: 10000, timeout: 5000 };

  async onLoad() {
    const state = readSnapshot(this.ctx.storage.sql);
    if (!state) return;
    Y.applyUpdate(this.document, state);
    // Backfill existing rooms as clients sync them, without forcing another GitHub backup.
    if (!this.ctx.storage.kv.get("backup_queued")) await this.queueBackup(state.byteLength);
    else if (!this.ctx.storage.kv.get("size_indexed")) {
      await registry(this.env).recordSize(this.name, state.byteLength);
      this.ctx.storage.kv.put("size_indexed", true);
    }
    await this.indexImages();
    await this.indexRetention();
  }

  async onSave() {
    const state = Y.encodeStateAsUpdate(this.document);
    writeSnapshot(this.ctx, state);
    await this.queueBackup(state.byteLength);
    await this.indexImages();
    await this.indexRetention();
  }

  private async queueBackup(bytes: number) {
    await registry(this.env).markDirty(this.name, bytes);
    if (!this.ctx.storage.kv.get("size_indexed")) {
      this.ctx.storage.kv.put("backup_queued", true);
      this.ctx.storage.kv.put("size_indexed", true);
    }
  }

  /**
   * Never fails: `onStart` awaits `onLoad` without a catch, so an image store error here
   * would keep the room from loading. A failed update leaves the stored list stale, and
   * the next load or save registers the references again.
   */
  private async indexImages() {
    const repo = roomRepoId(this.name);
    if (!repo || !this.name.startsWith(`${repo}~page:`)) return;
    const hashes = imageReferences(this.document);
    const value = hashes.join(",");
    if ((this.ctx.storage.kv.get<string>("images") ?? "") === value) return;
    try {
      await this.env.AssetStore.getByName("global").setReferences(repo, this.name, hashes);
      this.ctx.storage.kv.put("images", value);
    } catch (error) {
      console.error("Could not index the images of", this.name, error);
    }
  }

  /** Passes the workspace doc's image retention to the image store. Never fails, like `indexImages`. */
  private async indexRetention() {
    const repo = roomRepoId(this.name);
    if (!repo || !this.name.startsWith(`${repo}~workspace:`)) return;
    const days = imageRetentionDays(this.document);
    if (this.ctx.storage.kv.get<number>("image_retention") === days) return;
    try {
      await this.env.AssetStore.getByName("global").setRetention(repo, days);
      this.ctx.storage.kv.put("image_retention", days);
    } catch (error) {
      console.error("Could not set the image retention of", this.name, error);
    }
  }

  /** Persisted state for the backup. Reads storage only, so it works without `onStart()`. */
  async backupState(): Promise<Uint8Array | null> {
    return readSnapshot(this.ctx.storage.sql);
  }
}

/** Keep snapshot chunks comfortably below SQLite row limits. */
const SNAPSHOT_CHUNK_BYTES = 1024 * 1024;

function ensureSnapshotTables(sql: SqlStorage) {
  sql.exec("CREATE TABLE IF NOT EXISTS snapshot_chunk (idx INTEGER PRIMARY KEY, data BLOB NOT NULL)");
}

function readSnapshot(sql: SqlStorage): Uint8Array | null {
  ensureSnapshotTables(sql);
  const chunks = sql.exec<{ data: ArrayBuffer }>("SELECT data FROM snapshot_chunk ORDER BY idx").toArray();
  if (chunks.length > 0) {
    const total = chunks.reduce((sum, row) => sum + row.data.byteLength, 0);
    const state = new Uint8Array(total);
    let offset = 0;
    for (const row of chunks) {
      state.set(new Uint8Array(row.data), offset);
      offset += row.data.byteLength;
    }
    return state;
  }
  // Rooms saved before chunking kept their state in a single-row `snapshot` table.
  const legacy = sql.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'snapshot'").toArray();
  if (legacy.length === 0) return null;
  const row = sql.exec<{ data: ArrayBuffer }>("SELECT data FROM snapshot WHERE id = 1").toArray()[0];
  return row ? new Uint8Array(row.data) : null;
}

function writeSnapshot(ctx: DurableObjectState, state: Uint8Array) {
  const sql = ctx.storage.sql;
  ensureSnapshotTables(sql);
  ctx.storage.transactionSync(() => {
    sql.exec("DELETE FROM snapshot_chunk");
    for (let offset = 0, idx = 0; offset < state.byteLength; offset += SNAPSHOT_CHUNK_BYTES, idx += 1) {
      sql.exec("INSERT INTO snapshot_chunk (idx, data) VALUES (?, ?)", idx, state.slice(offset, offset + SNAPSHOT_CHUNK_BYTES));
    }
    sql.exec("DROP TABLE IF EXISTS snapshot");
  });
}

/** Upper bound on alarms per backup run, in case a batch keeps asking for more without progress. */
const MAX_ALARMS_PER_RUN = 200;
const NEXT_BATCH_DELAY_MS = 1000;

/**
 * Tracks which docs changed since the last successful backup and runs the
 * backup. The hourly cron only starts a run; the work happens in alarms, because
 * a cron invocation gets 10 ms of CPU on the free plan and an alarm gets 30 s.
 */
export class BackupRegistry extends DurableObject<Env> {
  /** Installation tokens last for an hour; reuse them across alarms while this object stays in memory. */
  private repos: { map: Map<number, InstallationRepo>; expiresAt: number } | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS dirty (name TEXT PRIMARY KEY, changed_at INTEGER NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS backup_run (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS doc_sizes (name TEXT PRIMARY KEY, bytes INTEGER NOT NULL)");
  }

  recordSize(name: string, bytes: number): void {
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO doc_sizes VALUES (?, ?)", name, bytes);
  }

  documentUsage(repo: number) {
    const result = { pages: 0, databases: 0, workspace: 0 };
    const prefix = `${repo}~`;
    for (const row of this.ctx.storage.sql.exec<{ name: string; bytes: number }>(
      "SELECT name, bytes FROM doc_sizes WHERE name GLOB ?", prefix + "*",
    )) {
      const doc = row.name.slice(prefix.length);
      if (doc.startsWith("page:")) result.pages += row.bytes;
      else if (doc.startsWith("database:")) result.databases += row.bytes;
      else result.workspace += row.bytes;
    }
    return result;
  }

  markDirty(name: string, bytes: number): void {
    this.recordSize(name, bytes);
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO dirty (name, changed_at) VALUES (?, ?)", name, Date.now());
  }

  listDirty(limit: number): DirtyEntry[] {
    return this.ctx.storage.sql
      .exec<{ name: string; changed_at: number }>("SELECT name, changed_at FROM dirty ORDER BY changed_at LIMIT ?", limit)
      .toArray()
      .map((row) => ({ name: row.name, changedAt: row.changed_at }));
  }

  /** Clears entries only if they have not changed again since they were listed. */
  clear(entries: DirtyEntry[]): void {
    for (const entry of entries) {
      this.ctx.storage.sql.exec("DELETE FROM dirty WHERE name = ? AND changed_at = ?", entry.name, entry.changedAt);
    }
  }

  /** Starts a backup run unless one is already scheduled. */
  async startBackup(): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) !== null) return;
    this.writeRun({ skip: [], alarms: 0 });
    await this.ctx.storage.setAlarm(Date.now());
  }

  async alarm(): Promise<void> {
    const run = this.readRun();
    run.alarms += 1;
    // Env secrets if both are set, else the app stored by /setup.
    const credentials = await resolveAppCredentials(this.env);
    if (!credentials) {
      console.log("backup: no GitHub App is configured (run /setup or set the env secrets); skipping");
      return;
    }
    const { clientId, privateKeyPem: privateKey } = credentials;

    const client = new GitHubClient();
    const skip = new Set(run.skip);
    const { more } = await backupBatch({
      client,
      skip,
      listDirty: (limit) => this.listDirty(limit),
      clear: (entries) => this.clear(entries),
      readState: (room) => this.env.DocRoom.getByName(room).backupState(),
      getRepos: async () => {
        if (this.repos && this.repos.expiresAt > Date.now()) return this.repos.map;
        const jwt = await createAppJwt(await importAppPrivateKey(privateKey), clientId);
        const map = await listInstallationRepos(client, jwt);
        // Refresh well before the earliest installation token expires.
        const earliest = Math.min(...[...map.values()].map((repo) => repo.tokenExpiresAt), Date.now() + 60 * 60 * 1000);
        this.repos = { map, expiresAt: earliest - 5 * 60 * 1000 };
        return map;
      },
      log: (message) => console.log(message),
    });

    run.skip = [...skip];
    this.writeRun(run);
    if (more && run.alarms < MAX_ALARMS_PER_RUN) await this.ctx.storage.setAlarm(Date.now() + NEXT_BATCH_DELAY_MS);
    else if (more) console.log(`backup: stopped after ${run.alarms} batches; the next run continues`);
  }

  private readRun(): { skip: number[]; alarms: number } {
    const row = this.ctx.storage.sql
      .exec<{ value: string }>("SELECT value FROM backup_run WHERE key = 'run'")
      .toArray()[0];
    return row ? (JSON.parse(row.value) as { skip: number[]; alarms: number }) : { skip: [], alarms: 0 };
  }

  private writeRun(run: { skip: number[]; alarms: number }): void {
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO backup_run (key, value) VALUES ('run', ?)", JSON.stringify(run));
  }
}

/** Public metadata. Browser sync tests also read it without credentials. */
async function handleConfigRequest(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET") {
    return Response.json({ error: "method_not_allowed" }, { status: 405, headers: { Allow: "GET", "Cache-Control": "no-store" } });
  }
  let app: Awaited<ReturnType<typeof resolveConfiguredApp>>;
  try {
    app = await resolveConfiguredApp(env);
  } catch {
    return json({ error: "server_error", message: "The relay could not load its config." }, 500);
  }
  const info = { relayVersion, features: { imageStorage: true } };
  const headers = { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" };
  if (!app && secrets(env).DEV_AUTH_BYPASS === "true") {
    return Response.json({ clientId: "dev", appSlug: null, ...info }, { headers });
  }
  if (!app) {
    const origin = new URL(request.url).origin;
    return json({ error: "not_configured", message: `This relay is not set up yet. Open ${origin}/setup.` }, 503);
  }
  return Response.json({ clientId: app.clientId, appSlug: app.slug, ...info }, { headers });
}

function registry(env: Env) {
  return env.BackupRegistry.get(env.BackupRegistry.idFromName("global"));
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/assets/")) return assetRequest(request, env);
    if (pathname === "/auth/ticket") return handleTicketRequest(request, env);
    if (pathname === "/config") return handleConfigRequest(request, env);
    if (pathname === "/setup" || pathname.startsWith("/setup/")) {
      return handleSetup(request, {
        setupPassword: secrets(env).SETUP_PASSWORD,
        getConfiguredApp: () => resolveConfiguredApp(env),
        store: relayConfig(env),
        log: (message) => console.log(message),
      });
    }
    const guard = (req: Request, lobby: { className: string; name: string }) => guardParty(req, lobby, env);
    return (
      (await routePartykitRequest(request, env, { onBeforeConnect: guard, onBeforeRequest: guard })) ??
      new Response("Not found", { status: 404 })
    );
  },

  async scheduled(_controller, env) {
    await Promise.all([registry(env).startBackup(), env.AssetStore.getByName("global").sweep()]);
  },
} satisfies ExportedHandler<Env>;
