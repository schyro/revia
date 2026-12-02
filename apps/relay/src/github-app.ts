/**
 * GitHub App helpers for the backup job: a small REST client, App JWT signing,
 * and installation/repository discovery. Web APIs only (no Node, no Buffer).
 */

const API_ROOT = "https://api.github.com";

export class GitHubError extends Error {
  readonly status: number;
  readonly method: string;
  readonly path: string;

  constructor(status: number, method: string, path: string, message: string) {
    super(`GitHub ${method} ${path} failed (${status}): ${message}`);
    this.name = "GitHubError";
    this.status = status;
    this.method = method;
    this.path = path;
  }
}

export interface RequestOptions {
  token?: string;
  body?: unknown;
}

export class GitHubClient {
  /** Number of external requests made so far; callers budget against the subrequest limit. */
  requestCount = 0;

  // The default wraps the global: Workers throw "Illegal invocation" when `fetch` is called as a method of another object.
  constructor(private readonly fetchFn: typeof fetch = (input, init) => fetch(input, init)) {}

  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "revia-relay",
    };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    const init: RequestInit = { method, headers };
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }

    this.requestCount += 1;
    const response = await this.fetchFn(`${API_ROOT}${path}`, init);
    if (!response.ok) {
      let message = response.statusText || "request failed";
      try {
        const data = (await response.json()) as { message?: unknown };
        if (typeof data.message === "string") message = data.message;
      } catch {
        // Non-JSON error body; keep the status text.
      }
      throw new GitHubError(response.status, method, path, message);
    }
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }
}

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function derLength(length: number): number[] {
  if (length < 0x80) return [length];
  const bytes: number[] = [];
  for (let n = length; n > 0; n = Math.floor(n / 256)) bytes.unshift(n & 0xff);
  return [0x80 | bytes.length, ...bytes];
}

function derWrap(tag: number, content: Uint8Array): Uint8Array<ArrayBuffer> {
  const header = [tag, ...derLength(content.length)];
  const out = new Uint8Array(header.length + content.length);
  out.set(header);
  out.set(content, header.length);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Wraps a PKCS#1 RSAPrivateKey DER into a PKCS#8 PrivateKeyInfo DER. */
function pkcs1ToPkcs8(pkcs1: Uint8Array): Uint8Array<ArrayBuffer> {
  const version = Uint8Array.of(0x02, 0x01, 0x00);
  // AlgorithmIdentifier { rsaEncryption (1.2.840.113549.1.1.1), NULL }
  const algorithm = Uint8Array.of(0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00);
  return derWrap(0x30, concat(version, algorithm, derWrap(0x04, pkcs1)));
}

/**
 * Imports a GitHub App private key (PKCS#1 `RSA PRIVATE KEY` or PKCS#8
 * `PRIVATE KEY` PEM) for RS256 signing. Tolerates CRLF and literal `\n`
 * escapes from secrets pasted on one line.
 */
export async function importAppPrivateKey(pem: string): Promise<CryptoKey> {
  const text = pem.replace(/\\n/g, "\n");
  const match = /-----BEGIN ((?:RSA )?PRIVATE KEY)-----([\s\S]*?)-----END (?:RSA )?PRIVATE KEY-----/.exec(text);
  if (!match) throw new Error("Unsupported private key format: expected a PKCS#1 or PKCS#8 PEM");
  const binary = atob((match[2] ?? "").replace(/\s+/g, ""));
  let der: Uint8Array<ArrayBuffer> = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  if (match[1] === "RSA PRIVATE KEY") der = pkcs1ToPkcs8(der);
  return crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
}

/** Creates a 9-minute RS256 App JWT. `issuer` is the App's Client ID. */
export async function createAppJwt(key: CryptoKey, issuer: string, nowMs = Date.now()): Promise<string> {
  const iat = Math.floor(nowMs / 1000) - 60;
  const header = toBase64Url(encoder.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = toBase64Url(encoder.encode(JSON.stringify({ iat, exp: iat + 60 + 540, iss: issuer })));
  const signingInput = `${header}.${claims}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(signingInput));
  return `${signingInput}.${toBase64Url(new Uint8Array(signature))}`;
}

export interface InstallationRepo {
  installationId: number;
  token: string;
  /** Installation token expiry as a millisecond epoch. */
  tokenExpiresAt: number;
  fullName: string;
  defaultBranch: string;
}

type InstallationsResponse = { id: number }[];
interface AccessTokenResponse {
  token: string;
  expires_at: string;
}
interface RepositoriesResponse {
  repositories: { id: number; full_name: string; default_branch: string }[];
}

/**
 * Lists every repository the App is installed on, keyed by numeric repo id.
 * Single page only: at most 100 installations and 100 repositories per
 * installation are returned (no pagination).
 */
export async function listInstallationRepos(client: GitHubClient, jwt: string): Promise<Map<number, InstallationRepo>> {
  const result = new Map<number, InstallationRepo>();
  const installations = await client.request<InstallationsResponse>("GET", "/app/installations?per_page=100", { token: jwt });
  for (const installation of installations) {
    const access = await client.request<AccessTokenResponse>("POST", `/app/installations/${installation.id}/access_tokens`, {
      token: jwt,
    });
    const repos = await client.request<RepositoriesResponse>("GET", "/installation/repositories?per_page=100", {
      token: access.token,
    });
    for (const repo of repos.repositories) {
      result.set(repo.id, {
        installationId: installation.id,
        token: access.token,
        tokenExpiresAt: Date.parse(access.expires_at),
        fullName: repo.full_name,
        defaultBranch: repo.default_branch,
      });
    }
  }
  return result;
}
