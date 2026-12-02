import { DurableObject } from "cloudflare:workers";
import { routePartykitRequest } from "partyserver";
import { YServer } from "y-partyserver";
import * as Y from "yjs";
import { authorizeConnection, signTicket, type AuthError } from "./auth";
import { backupBatch, type DirtyEntry } from "./backup";
import { createAppJwt, GitHubClient, importAppPrivateKey, listInstallationRepos, type InstallationRepo } from "./github-app";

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
  if (!env.TICKET_SECRET) {
    return json({ error: "server_misconfigured", message: "TICKET_SECRET is not configured on the relay." }, 500);
  }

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
  const ticket = await signTicket(env.TICKET_SECRET, { repoId, userId: identity.userId, login: identity.login, exp: expiresAt });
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

/** Shared by onBeforeConnect and onBeforeRequest: only `doc-room` with a valid ticket for the room's repo. */
async function guardParty(request: Request, lobby: { className: string; name: string }, env: Env): Promise<Response | undefined> {
  const party = lobby.className === "DocRoom" ? "doc-room" : lobby.className;
  let room = lobby.name;
  try {
    room = decodeURIComponent(room);
  } catch {
    return json({ error: "bad_room" }, 403);
  }
  const ticket = new URL(request.url).searchParams.get("ticket");
  const result = await authorizeConnection(env, { party, room }, ticket);
  if (result.ok) return undefined;
  return json({ error: result.error }, AUTH_STATUS[result.error]);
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
    // Rooms that existed before backups (or whose marking was lost) are queued once
    // on their next load; background sync loads every doc at app start.
    if (!this.ctx.storage.kv.get("backup_queued")) await this.queueBackup();
  }

  async onSave() {
    writeSnapshot(this.ctx, Y.encodeStateAsUpdate(this.document));
    await this.queueBackup();
  }

  private async queueBackup() {
    await registry(this.env).markDirty(this.name);
    this.ctx.storage.kv.put("backup_queued", true);
  }

  /** Persisted state for the backup. Reads storage only, so it works without `onStart()`. */
  async backupState(): Promise<Uint8Array | null> {
    return readSnapshot(this.ctx.storage.sql);
  }
}

/** Durable Object SQLite rows are limited to 2 MB, so a doc's state is stored in chunks. */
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
  }

  markDirty(name: string): void {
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
    // The private key is a Worker secret (`wrangler secret put`), so generated types only know it when .dev.vars has it.
    const privateKey = (this.env as Env & { GITHUB_APP_PRIVATE_KEY?: string }).GITHUB_APP_PRIVATE_KEY;
    const clientId = this.env.GITHUB_APP_CLIENT_ID;
    if (!privateKey || !clientId) {
      console.log("backup: GITHUB_APP_PRIVATE_KEY or GITHUB_APP_CLIENT_ID is not configured; skipping");
      return;
    }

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

function registry(env: Env) {
  return env.BackupRegistry.get(env.BackupRegistry.idFromName("global"));
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === "/auth/ticket") return handleTicketRequest(request, env);
    const guard = (req: Request, lobby: { className: string; name: string }) => guardParty(req, lobby, env);
    return (
      (await routePartykitRequest(request, env, { onBeforeConnect: guard, onBeforeRequest: guard })) ??
      new Response("Not found", { status: 404 })
    );
  },

  async scheduled(_controller, env) {
    await registry(env).startBackup();
  },
} satisfies ExportedHandler<Env>;
