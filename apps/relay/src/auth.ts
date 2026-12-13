/**
 * Relay authentication helpers. Pure functions on WebCrypto only, so
 * they run unchanged in Workers and in Node.
 */

export interface TicketPayload {
  repoId: number;
  userId: number;
  login: string;
  /** Expiry as a millisecond epoch. */
  exp: number;
}

export interface AuthOptions {
  /** Resolves the ticket HMAC key; called only for non-dev tickets. Null or empty fails closed. */
  getTicketKey: () => Promise<string | null | undefined>;
  DEV_AUTH_BYPASS?: string | undefined;
}

export type AuthError = "missing_ticket" | "invalid_ticket" | "server_misconfigured" | "wrong_repo" | "wrong_party" | "bad_room";

export type AuthResult = { ok: true; payload: TicketPayload } | { ok: false; error: AuthError };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function hmacKey(secret: string, usage: "sign" | "verify"): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [usage]);
}

/** Returns `base64url(JSON payload) + "." + base64url(HMAC-SHA256)`. */
export async function signTicket(secret: string, payload: TicketPayload): Promise<string> {
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const mac = await crypto.subtle.sign("HMAC", await hmacKey(secret, "sign"), encoder.encode(body));
  return `${body}.${toBase64Url(new Uint8Array(mac))}`;
}

function isPayload(value: unknown): value is TicketPayload {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.repoId === "number" &&
    Number.isSafeInteger(v.repoId) &&
    v.repoId > 0 &&
    typeof v.userId === "number" &&
    Number.isSafeInteger(v.userId) &&
    typeof v.login === "string" &&
    typeof v.exp === "number" &&
    Number.isFinite(v.exp)
  );
}

/** Verifies signature (constant time) and expiry. Returns null on any failure. */
export async function verifyTicket(secret: string, ticket: string, now: number): Promise<TicketPayload | null> {
  const parts = ticket.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts as [string, string];
  const mac = fromBase64Url(signature);
  const payloadBytes = fromBase64Url(body);
  if (!mac || !payloadBytes) return null;
  const valid = await crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), mac, encoder.encode(body));
  if (!valid) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoder.decode(payloadBytes));
  } catch {
    return null;
  }
  if (!isPayload(parsed) || parsed.exp <= now) return null;
  return { repoId: parsed.repoId, userId: parsed.userId, login: parsed.login, exp: parsed.exp };
}

/** Parses `/parties/<party>/<room>`; the room is URI-decoded. */
export function parseRoomPath(pathname: string): { party: string; room: string } | null {
  const match = /^\/parties\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  try {
    return { party: match[1]!, room: decodeURIComponent(match[2]!) };
  } catch {
    return null;
  }
}

/** Extracts the repo id from a room named `<repoId>~<docName>`. */
export function roomRepoId(room: string): number | null {
  const match = /^([1-9]\d{0,14})~/.exec(room);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) ? id : null;
}

/** Ticket string the dev bypass accepts for a repo id. */
export function devTicket(repoId: number): string {
  return `dev:${repoId}`;
}

function parseDevTicket(ticket: string): TicketPayload | null {
  const match = /^dev:([1-9]\d{0,14})$/.exec(ticket);
  if (!match) return null;
  return { repoId: Number(match[1]), userId: 0, login: "dev", exp: Infinity };
}

/**
 * Decides whether a connection to `party`/`room` may proceed, given the
 * `ticket` query parameter value. Dev tickets are honoured only when
 * `options.DEV_AUTH_BYPASS === "true"`.
 */
export async function authorizeConnection(
  options: AuthOptions,
  target: { party: string; room: string },
  ticket: string | null,
  now: number = Date.now(),
): Promise<AuthResult> {
  if (target.party !== "doc-room" && target.party !== "presence-room") return { ok: false, error: "wrong_party" };
  const repoId = roomRepoId(target.room);
  if (repoId === null || (target.party === "presence-room" && target.room !== `${repoId}~presence`)) {
    return { ok: false, error: "bad_room" };
  }
  return authorizeRepo(options, repoId, ticket, now);
}

/** The same repo-scoped ticket authorizes WebSockets and private asset HTTP requests. */
export async function authorizeRepo(options: AuthOptions, repoId: number, ticket: string | null, now = Date.now()): Promise<AuthResult> {
  if (!ticket) return { ok: false, error: "missing_ticket" };
  let payload: TicketPayload | null = null;
  if (ticket.startsWith("dev:")) {
    if (options.DEV_AUTH_BYPASS === "true") payload = parseDevTicket(ticket);
  } else {
    let key: string | null | undefined;
    try {
      key = await options.getTicketKey();
    } catch {
      key = null;
    }
    if (!key) return { ok: false, error: "server_misconfigured" };
    payload = await verifyTicket(key, ticket, now);
  }
  if (!payload) return { ok: false, error: "invalid_ticket" };
  if (payload.repoId !== repoId) return { ok: false, error: "wrong_repo" };
  return { ok: true, payload };
}
