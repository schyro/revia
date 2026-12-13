import { DurableObject } from "cloudflare:workers";
import { authorizeRepo } from "./auth";
import { DEFAULT_LIMIT, IMAGE_LIMIT, imageType, MAX_LIMIT_MB, parseAssetPath, parseLimit, DAY_MS, DEFAULT_RETENTION_DAYS, RETENTION_DAYS } from "./assets";
import { resolveAppCredentials, resolveTicketKey, secrets } from "./config";
import { createAppJwt, GitHubClient, importAppPrivateKey } from "./github-app";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Image-Limit-MB",
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function status(code: number) {
  return new Response(null, { status: code, headers: cors });
}

let owner: { clientId: string; id: number | null; until: number } | undefined;

/** A repo collaborator cannot change another team's budget. Never authorize by a mutable login. */
async function canManage(env: Env, userId: number): Promise<boolean> {
  const { STORAGE_ADMIN_ID, DEV_AUTH_BYPASS } = secrets(env);
  if (userId === 0) return DEV_AUTH_BYPASS === "true";
  if (STORAGE_ADMIN_ID) return String(userId) === STORAGE_ADMIN_ID;
  try {
    const credentials = await resolveAppCredentials(env);
    if (!credentials) return false;
    const { clientId, privateKeyPem } = credentials;
    if (!owner || owner.clientId !== clientId || owner.until <= Date.now()) {
      const token = await createAppJwt(await importAppPrivateKey(privateKeyPem), clientId);
      const app = await new GitHubClient().request<{ owner?: { id: number; type: string } }>("GET", "/app", { token });
      owner = { clientId, id: app.owner?.type === "User" ? app.owner.id : null, until: Date.now() + 300_000 };
    }
    return userId === owner.id;
  } catch {
    return false;
  }
}

export async function assetRequest(request: Request, env: Env): Promise<Response> {
  const path = parseAssetPath(new URL(request.url).pathname);
  if (!path) return status(404);
  if (request.method === "OPTIONS") return status(204);
  if (request.method !== "GET" && request.method !== "PUT") return status(405);
  const { repo, key } = path;
  const ticket = /^Bearer (\S+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1] ?? null;
  const auth = await authorizeRepo({ getTicketKey: () => resolveTicketKey(env), DEV_AUTH_BYPASS: secrets(env).DEV_AUTH_BYPASS }, repo, ticket);
  if (!auth.ok) return status(auth.error === "wrong_repo" ? 403 : auth.error === "server_misconfigured" ? 503 : 401);
  const store = env.AssetStore.getByName("global");
  if (key === "usage") {
    const editable = await canManage(env, auth.payload.userId);
    if (request.method === "PUT") {
      if (!editable) return status(403);
      const limit = parseLimit(request.headers.get("X-Image-Limit-MB"));
      if (limit === null) return status(400);
      await store.setLimit(limit);
    }
    const [usage, documents] = await Promise.all([
      store.usage(repo), env.BackupRegistry.getByName("global").documentUsage(repo),
    ]);
    return Response.json({ ...usage, documents, editable, maxMB: MAX_LIMIT_MB }, { headers: cors });
  }
  // Buffer and hash in the object, outside the Worker's small CPU budget.
  if (request.method === "PUT") {
    const length = Number(request.headers.get("Content-Length"));
    if (!Number.isSafeInteger(length) || length <= 0 || length > IMAGE_LIMIT) return status(413);
  }
  return store.fetch(request);
}

/** One SQLite object for this relay. The quota check and chunk writes share a transaction. */
export class AssetStore extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS images (
        repo INTEGER, hash TEXT, bytes INTEGER, type TEXT, touched INTEGER, PRIMARY KEY (repo, hash)
      );
      CREATE TABLE IF NOT EXISTS chunks (
        repo INTEGER, hash TEXT, part INTEGER, data BLOB, PRIMARY KEY (repo, hash, part)
      );
      CREATE TABLE IF NOT EXISTS refs (
        repo INTEGER, page TEXT, hash TEXT, PRIMARY KEY (repo, page, hash)
      );
      CREATE TABLE IF NOT EXISTS retention (repo INTEGER PRIMARY KEY, days INTEGER);
      CREATE INDEX IF NOT EXISTS pinned ON refs(repo, hash);
      CREATE INDEX IF NOT EXISTS age ON images(touched);
    `);
  }

  private get limit() {
    return this.ctx.storage.kv.get<number>("limit") ?? DEFAULT_LIMIT;
  }

  private get used() {
    return this.ctx.storage.kv.get<number>("used") ?? 0;
  }

  setLimit(bytes: number) {
    this.ctx.storage.kv.put("limit", bytes);
  }

  usage(repo: number) {
    const images = this.ctx.storage.sql.exec<{ count: number; bytes: number }>(
      "SELECT COUNT(*) AS count, COALESCE(SUM(bytes), 0) AS bytes FROM images WHERE repo = ?", repo,
    ).one();
    return { images, used: this.used, limit: this.limit };
  }

  async fetch(request: Request) {
    const path = parseAssetPath(new URL(request.url).pathname);
    if (!path || path.key === "usage") return status(404);
    const { repo, key } = path;
    const { sql } = this.ctx.storage;
    if (request.method === "GET") {
      const image = sql.exec<{ type: string }>("SELECT type FROM images WHERE repo=? AND hash=?", repo, key).toArray()[0];
      if (!image) return status(404);
      const parts = sql.exec<{ data: ArrayBuffer }>(
        "SELECT data FROM chunks WHERE repo=? AND hash=? ORDER BY part", repo, key,
      ).toArray();
      return new Response(new Blob(parts.map((part) => part.data)), { headers: { ...cors, "Content-Type": image.type } });
    }
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (!bytes.length || bytes.length > IMAGE_LIMIT) return status(413);
    const type = imageType(bytes);
    if (!type || type !== request.headers.get("Content-Type")) return status(415);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if (Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join("") !== key) return status(422);

    return this.ctx.storage.transactionSync(() => {
      // A NULL timestamp keeps referenced images out of the hourly expiration scan.
      const pinned = sql.exec("SELECT 1 FROM refs WHERE repo=? AND hash=? LIMIT 1", repo, key).toArray().length;
      const touched = pinned ? null : Date.now();
      if (sql.exec("UPDATE images SET touched=? WHERE repo=? AND hash=?", touched, repo, key).rowsWritten) return status(204);
      const next = this.used + bytes.length;
      if (next > this.limit) return status(507);
      sql.exec("INSERT INTO images VALUES (?, ?, ?, ?, ?)", repo, key, bytes.length, type, touched);
      const chunk = 1024 * 1024;
      for (let i = 0; i < bytes.length; i += chunk) {
        sql.exec("INSERT INTO chunks VALUES (?, ?, ?, ?)", repo, key, i / chunk, bytes.slice(i, i + chunk));
      }
      this.ctx.storage.kv.put("used", next);
      return status(201);
    });
  }

  /** References can arrive before the file when a client comes back online. */
  setReferences(repo: number, page: string, hashes: string[]) {
    const { sql } = this.ctx.storage;
    this.ctx.storage.transactionSync(() => {
      const removed = new Set(sql.exec<{ hash: string }>(
        "SELECT hash FROM refs WHERE repo=? AND page=?", repo, page,
      ).toArray().map((row) => row.hash));
      for (const hash of new Set(hashes)) {
        if (removed.delete(hash)) continue;
        sql.exec("INSERT INTO refs VALUES (?, ?, ?)", repo, page, hash);
        sql.exec("UPDATE images SET touched=NULL WHERE repo=? AND hash=? AND touched IS NOT NULL", repo, hash);
      }
      for (const hash of removed) {
        sql.exec("DELETE FROM refs WHERE repo=? AND page=? AND hash=?", repo, page, hash);
        sql.exec(`UPDATE images SET touched=? WHERE repo=? AND hash=?
          AND NOT EXISTS (SELECT 1 FROM refs WHERE repo=? AND hash=?)`, Date.now(), repo, hash, repo, hash);
      }
    });
  }

  /** Days an unreferenced image of `repo` is kept, from the teamspace's workspace doc. */
  setRetention(repo: number, days: number) {
    if (!(RETENTION_DAYS as readonly number[]).includes(days)) days = DEFAULT_RETENTION_DAYS;
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO retention VALUES (?, ?)", repo, days);
  }

  /**
   * Bounded hourly cleanup. A single remaining reference in any page keeps an image live.
   * Each repo uses its own retention period; repos that never reported one use the default.
   */
  sweep() {
    const { sql } = this.ctx.storage;
    this.ctx.storage.transactionSync(() => {
      const expired = sql.exec<{ repo: number; hash: string; bytes: number }>(
        `SELECT repo, hash, bytes FROM images i
          WHERE touched < ? - COALESCE((SELECT days FROM retention d WHERE d.repo=i.repo), ?) * ?
          AND NOT EXISTS (SELECT 1 FROM refs r WHERE r.repo=i.repo AND r.hash=i.hash) LIMIT 50`,
        Date.now(), DEFAULT_RETENTION_DAYS, DAY_MS,
      ).toArray();
      let freed = 0;
      for (const { repo, hash, bytes } of expired) {
        sql.exec("DELETE FROM chunks WHERE repo=? AND hash=?", repo, hash);
        sql.exec("DELETE FROM images WHERE repo=? AND hash=?", repo, hash);
        freed += bytes;
      }
      if (freed) this.ctx.storage.kv.put("used", this.used - freed);
    });
  }
}
