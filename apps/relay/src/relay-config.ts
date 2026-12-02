import { DurableObject } from "cloudflare:workers";
import type { AppConfig, AppCredentials, AppInfo, PublicAppConfig } from "./setup";

/** Setup states are valid for as long as GitHub's manifest code: one hour. */
export const SETUP_STATE_TTL_MS = 60 * 60 * 1000;

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Single instance (`idFromName("global")`) holding the relay's own config: the
 * GitHub App created through /setup, the generated ticket key, pending setup
 * states, and app info looked up for env-configured relays. Every method runs
 * synchronously against SQLite, so each one is atomic within the object.
 * Stored config is never reset; env secrets override it (see `config.ts`).
 */
export class RelayConfig extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec(
      `CREATE TABLE IF NOT EXISTS app_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        app_id INTEGER NOT NULL,
        slug TEXT NOT NULL,
        client_id TEXT NOT NULL,
        private_key_pem TEXT NOT NULL,
        owner_login TEXT NOT NULL,
        owner_type TEXT NOT NULL
      )`,
    );
    sql.exec("CREATE TABLE IF NOT EXISTS ticket_key (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS setup_state (state TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS app_info (client_id TEXT PRIMARY KEY, value TEXT NOT NULL)");
  }

  /** The stored app config without its private key, or null before setup. */
  getAppConfig(): PublicAppConfig | null {
    const row = this.ctx.storage.sql
      .exec<{ app_id: number; slug: string; client_id: string; owner_login: string; owner_type: string }>(
        "SELECT app_id, slug, client_id, owner_login, owner_type FROM app_config WHERE id = 1",
      )
      .toArray()[0];
    if (!row) return null;
    return {
      appId: row.app_id,
      slug: row.slug,
      clientId: row.client_id,
      ownerLogin: row.owner_login,
      ownerType: row.owner_type === "Organization" ? "Organization" : "User",
    };
  }

  /** Client ID and private key for the backup's App JWT. Only the backup may call this. */
  getAppCredentials(): AppCredentials | null {
    const row = this.ctx.storage.sql
      .exec<{ client_id: string; private_key_pem: string }>("SELECT client_id, private_key_pem FROM app_config WHERE id = 1")
      .toArray()[0];
    return row ? { clientId: row.client_id, privateKeyPem: row.private_key_pem } : null;
  }

  /** Atomic check-and-set: stores `config` only if no app is configured yet. */
  saveAppConfigIfUnset(config: AppConfig): boolean {
    const inserted = this.ctx.storage.sql.exec(
      `INSERT OR IGNORE INTO app_config (id, app_id, slug, client_id, private_key_pem, owner_login, owner_type)
       VALUES (1, ?, ?, ?, ?, ?, ?) RETURNING id`,
      config.appId,
      config.slug,
      config.clientId,
      config.privateKeyPem,
      config.ownerLogin,
      config.ownerType,
    );
    return inserted.toArray().length === 1;
  }

  /** HMAC key for tickets: 32 random bytes as hex, generated on first use and kept. */
  getOrCreateTicketKey(): string {
    const sql = this.ctx.storage.sql;
    sql.exec("INSERT OR IGNORE INTO ticket_key (id, value) VALUES (1, ?)", randomHex(32));
    return sql.exec<{ value: string }>("SELECT value FROM ticket_key WHERE id = 1").one().value;
  }

  /** Creates a single-use setup state valid for one hour. */
  createSetupState(): string {
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    sql.exec("DELETE FROM setup_state WHERE expires_at <= ?", now);
    const state = randomHex(32);
    sql.exec("INSERT INTO setup_state (state, expires_at) VALUES (?, ?)", state, now + SETUP_STATE_TTL_MS);
    return state;
  }

  /** True only once per state, and only before it expires. The state is deleted either way. */
  consumeSetupState(state: string): boolean {
    const sql = this.ctx.storage.sql;
    const deleted = sql.exec("DELETE FROM setup_state WHERE state = ? AND expires_at > ? RETURNING state", state, Date.now());
    const valid = deleted.toArray().length === 1;
    if (!valid) sql.exec("DELETE FROM setup_state WHERE state = ?", state);
    return valid;
  }

  /** App info looked up for an env-configured Client ID, or null if not cached yet. */
  getCachedAppInfo(clientId: string): AppInfo | null {
    const row = this.ctx.storage.sql
      .exec<{ value: string }>("SELECT value FROM app_info WHERE client_id = ?", clientId)
      .toArray()[0];
    return row ? (JSON.parse(row.value) as AppInfo) : null;
  }

  setCachedAppInfo(clientId: string, info: AppInfo): void {
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO app_info (client_id, value) VALUES (?, ?)",
      clientId,
      JSON.stringify({ slug: info.slug, ownerLogin: info.ownerLogin, ownerType: info.ownerType }),
    );
  }
}
