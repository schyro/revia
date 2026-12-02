/**
 * The relay's /setup pages: create the relay's GitHub App from a manifest
 * (https://docs.github.com/apps/sharing-github-apps/registering-a-github-app-from-a-manifest)
 * and store its credentials. Pure functions plus `handleSetup`, which gets its
 * storage and `fetch` injected, so everything here runs in tests without Workers.
 *
 * Invariants:
 * 1. No SETUP_PASSWORD, no setup: every route answers with the "disabled" page.
 * 2. The password is compared in constant time (SHA-256 digests, no early exit).
 * 3. Once an app is configured (stored or env), only the "done" page is shown.
 * 4. The manifest `state` is random, stored with a 1 h TTL and consumed once.
 * 5. Saving is an atomic check-and-set in the RelayConfig object.
 * 6. Only id, slug, client_id, pem and owner are kept; secrets are dropped and
 *    the pem is never logged, returned or rendered.
 * 7. Every interpolated value is HTML-escaped.
 */

export type OwnerType = "User" | "Organization";

export interface AppConfig {
  appId: number;
  slug: string;
  clientId: string;
  privateKeyPem: string;
  ownerLogin: string;
  ownerType: OwnerType;
}

export type PublicAppConfig = Omit<AppConfig, "privateKeyPem">;

export interface AppCredentials {
  clientId: string;
  privateKeyPem: string;
}

/** What the pages and `/config` know about an app; env-configured apps may lack parts. */
export interface AppInfo {
  slug: string | null;
  ownerLogin: string | null;
  ownerType: OwnerType | null;
}

export interface ConfiguredApp extends AppInfo {
  clientId: string;
}

/** The RelayConfig methods setup needs; the Durable Object stub satisfies it. */
export interface SetupStore {
  createSetupState(): Promise<string>;
  consumeSetupState(state: string): Promise<boolean>;
  saveAppConfigIfUnset(config: AppConfig): Promise<boolean>;
}

export interface SetupDeps {
  /** The SETUP_PASSWORD secret; unset or empty disables setup. */
  setupPassword: string | undefined;
  /** The effective app config (env or stored), or null while the relay needs setup. */
  getConfiguredApp: () => Promise<ConfiguredApp | null>;
  store: SetupStore;
  fetchFn?: typeof fetch;
  log?: (message: string) => void;
}

export type AccountChoice = { type: "personal" } | { type: "organization"; org: string };

export const APP_NAME_MAX = 34;
const APP_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._-]*$/;
const ORG_PATTERN = /^[A-Za-z0-9-]{1,39}$/;
const STATE_PATTERN = /^[0-9a-f]{64}$/;
const CODE_PATTERN = /^[A-Za-z0-9_-]{1,200}$/;
const MAX_FORM_BYTES = 16 * 1024;

const encoder = new TextEncoder();

// ---------------------------------------------------------------------------
// Pure helpers

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Constant-time password check: both values are hashed with SHA-256 and the
 * digests compared without an early exit, so timing leaks neither content nor length.
 */
export async function checkSetupPassword(expected: string | undefined, provided: string): Promise<"disabled" | "ok" | "mismatch"> {
  if (!expected) return "disabled";
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i]! ^ right[i]!;
  return diff === 0 ? "ok" : "mismatch";
}

export function defaultAppName(): string {
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(16).padStart(2, "0")).join("");
  return `Revia relay ${suffix}`;
}

/** The GitHub App manifest. Device Flow and token expiry cannot be set here; the done page explains them. */
export function buildManifest(name: string, origin: string) {
  return {
    name,
    url: origin,
    hook_attributes: { url: origin, active: false },
    redirect_url: `${origin}/setup/callback`,
    public: false,
    default_permissions: { contents: "write" },
    request_oauth_on_install: false,
  };
}

/** Where the manifest form is posted: the personal or the organization "new GitHub App" page. */
export function newAppUrl(account: AccountChoice, state: string): string {
  const query = `?state=${encodeURIComponent(state)}`;
  return account.type === "organization"
    ? `https://github.com/organizations/${encodeURIComponent(account.org)}/settings/apps/new${query}`
    : `https://github.com/settings/apps/new${query}`;
}

export function appSettingsUrl(slug: string, ownerLogin: string | null, ownerType: OwnerType | null): string {
  return ownerType === "Organization" && ownerLogin
    ? `https://github.com/organizations/${encodeURIComponent(ownerLogin)}/settings/apps/${encodeURIComponent(slug)}`
    : `https://github.com/settings/apps/${encodeURIComponent(slug)}`;
}

export interface FormValues {
  name: string;
  accountType: "personal" | "organization";
  org: string;
}

/** Validates the non-password form fields. */
export function validateSetupForm(values: FormValues): { ok: true; name: string; account: AccountChoice } | { ok: false; error: string } {
  const name = values.name.trim();
  if (name.length === 0 || name.length > APP_NAME_MAX || !APP_NAME_PATTERN.test(name)) {
    return {
      ok: false,
      error: `The app name must be 1 to ${APP_NAME_MAX} characters: letters, digits, spaces, ".", "_" or "-", starting with a letter or digit.`,
    };
  }
  if (values.accountType === "organization") {
    const org = values.org.trim();
    if (!ORG_PATTERN.test(org)) return { ok: false, error: "The organization login must be 1 to 39 letters, digits or hyphens." };
    return { ok: true, name, account: { type: "organization", org } };
  }
  return { ok: true, name, account: { type: "personal" } };
}

/**
 * Picks the fields the relay keeps from GitHub's manifest conversion response.
 * `client_secret`, `webhook_secret` and everything else are dropped.
 */
export function pickAppConfig(data: unknown): AppConfig | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  const owner = (typeof d.owner === "object" && d.owner !== null ? d.owner : {}) as Record<string, unknown>;
  if (typeof d.id !== "number" || !Number.isSafeInteger(d.id) || d.id <= 0) return null;
  if (typeof d.slug !== "string" || d.slug.length === 0) return null;
  if (typeof d.client_id !== "string" || d.client_id.length === 0) return null;
  if (typeof d.pem !== "string" || !d.pem.includes("PRIVATE KEY")) return null;
  if (typeof owner.login !== "string" || owner.login.length === 0) return null;
  if (owner.type !== "User" && owner.type !== "Organization") return null;
  return {
    appId: d.id,
    slug: d.slug,
    clientId: d.client_id,
    privateKeyPem: d.pem,
    ownerLogin: owner.login,
    ownerType: owner.type,
  };
}

// ---------------------------------------------------------------------------
// Pages

const STYLE = `
:root { color-scheme: light dark; --fg: #1f2328; --muted: #59636e; --bg: #ffffff; --card: #f6f8fa; --border: #d1d9e0; --accent: #0969da; --error: #d1242f; }
@media (prefers-color-scheme: dark) { :root { --fg: #e6edf3; --muted: #9198a1; --bg: #0d1117; --card: #151b23; --border: #3d444d; --accent: #4493f8; --error: #f85149; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 32px 16px; font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--fg); background: var(--bg); }
main { max-width: 560px; margin: 0 auto; }
h1 { font-size: 22px; margin: 0 0 16px; }
p, li { color: var(--fg); }
.muted { color: var(--muted); }
.card { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 16px; margin: 16px 0; }
.error { border-color: var(--error); color: var(--error); }
label { display: block; font-weight: 600; margin: 12px 0 4px; }
label.inline { display: inline; font-weight: 400; margin: 0 16px 0 4px; }
input[type=text], input[type=password] { width: 100%; padding: 8px; font: inherit; color: var(--fg); background: var(--bg); border: 1px solid var(--border); border-radius: 6px; }
button { margin-top: 16px; padding: 8px 16px; font: inherit; font-weight: 600; color: #fff; background: var(--accent); border: 0; border-radius: 6px; cursor: pointer; }
a { color: var(--accent); }
code { font-family: ui-monospace, monospace; font-size: 13px; }
`;

function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body><main>
${body}
</main></body>
</html>`;
}

export function renderDisabledPage(): string {
  return layout(
    "Relay setup disabled",
    `<h1>Relay setup is disabled</h1>
<p>This relay has no setup password. Set the <code>SETUP_PASSWORD</code> secret on the Worker to enable this page.</p>`,
  );
}

export function renderFormPage(options: { values: FormValues; error?: string }): string {
  const { values, error } = options;
  const org = values.accountType === "organization";
  return layout(
    "Set up the relay",
    `<h1>Set up this relay</h1>
<p>This creates a private GitHub App for the relay on your GitHub account or organization. GitHub asks you to confirm it.</p>
${error ? `<div class="card error" role="alert">${escapeHtml(error)}</div>` : ""}
<form method="post" action="/setup">
<label for="password">Setup password</label>
<input type="password" id="password" name="password" required autocomplete="off">
<label for="name">App name</label>
<input type="text" id="name" name="name" required maxlength="${APP_NAME_MAX}" value="${escapeHtml(values.name)}">
<p class="muted">Must be unique on GitHub, at most ${APP_NAME_MAX} characters.</p>
<label>Create the app on</label>
<input type="radio" id="personal" name="account" value="personal"${org ? "" : " checked"}><label class="inline" for="personal">My personal account</label>
<input type="radio" id="organization" name="account" value="organization"${org ? " checked" : ""}><label class="inline" for="organization">An organization</label>
<label for="org">Organization login (organizations only)</label>
<input type="text" id="org" name="org" maxlength="39" value="${escapeHtml(values.org)}">
<button type="submit">Create GitHub App</button>
</form>`,
  );
}

/** Auto-submits the manifest to GitHub, with a visible button as fallback. */
export function renderRedirectPage(action: string, manifest: object): string {
  return layout(
    "Continue on GitHub",
    `<h1>Continue on GitHub</h1>
<form id="manifest-form" method="post" action="${escapeHtml(action)}">
<input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">
<p>Redirecting to GitHub to create the app. If nothing happens, press the button.</p>
<button type="submit">Continue to GitHub</button>
</form>
<script>document.getElementById("manifest-form").submit();</script>`,
  );
}

export function renderDonePage(app: AppInfo, origin: string): string {
  const slug = app.slug;
  const owner = app.ownerLogin
    ? ` owned by <strong>${escapeHtml(app.ownerLogin)}</strong>${app.ownerType === "Organization" ? " (organization)" : ""}`
    : "";
  const appLine = slug
    ? `<p>GitHub App: <strong>${escapeHtml(slug)}</strong>${owner}.</p>`
    : `<p class="muted">The GitHub App is configured in the Worker's environment.</p>`;
  const settings = slug
    ? `<a href="${escapeHtml(appSettingsUrl(slug, app.ownerLogin, app.ownerType))}">the app's settings</a>`
    : "the app's settings on GitHub";
  const install = slug
    ? `<a href="${escapeHtml(`https://github.com/apps/${encodeURIComponent(slug)}/installations/new`)}">install the app</a>`
    : "install the app";
  return layout(
    "Relay is set up",
    `<h1>This relay is set up</h1>
${appLine}
<h2>Next steps</h2>
<ol>
<li>Open ${settings} and tick <strong>Enable Device Flow</strong>, then save. Keep <strong>Expire user authorization tokens</strong> on.</li>
<li>Create a private repository for each teamspace and ${install} on it.</li>
<li>Give your teammates this relay's URL to enter in Revia when they sign in: <code>${escapeHtml(origin)}</code></li>
</ol>`,
  );
}

export function renderErrorPage(title: string, message: string): string {
  return layout(
    title,
    `<h1>${escapeHtml(title)}</h1>
<div class="card error" role="alert">${escapeHtml(message)}</div>
<p><a href="/setup">Back to setup</a></p>`,
  );
}

function html(body: string, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self' https://github.com; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

// ---------------------------------------------------------------------------
// Routes

const EMPTY_FORM: () => FormValues = () => ({ name: defaultAppName(), accountType: "personal", org: "" });

/** Handles `/setup`, `/setup/` and `/setup/callback`. */
export async function handleSetup(request: Request, deps: SetupDeps): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const isCallback = path === "/setup/callback";
  if (path !== "/setup" && !isCallback) return html(renderErrorPage("Not found", "There is no such setup page."), 404);
  const allowed = isCallback ? ["GET"] : ["GET", "POST"];
  if (!allowed.includes(request.method)) {
    return html(renderErrorPage("Method not allowed", "This page does not accept that request."), 405, { Allow: allowed.join(", ") });
  }

  // 1. Never open by default.
  if (!deps.setupPassword) return html(renderDisabledPage(), 403);

  // 3. A configured relay only shows the done page; POSTs are rejected.
  const configured = await deps.getConfiguredApp();
  if (configured) return html(renderDonePage(configured, url.origin), request.method === "POST" ? 409 : 200);

  if (isCallback) return handleCallback(url, deps);
  if (request.method === "GET") return html(renderFormPage({ values: EMPTY_FORM() }));
  return handleSubmit(request, url.origin, deps);
}

async function handleSubmit(request: Request, origin: string, deps: SetupDeps): Promise<Response> {
  const contentType = request.headers.get("Content-Type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    return html(renderErrorPage("Unsupported request", "Submit the setup form from this page."), 415);
  }
  const text = await request.text();
  if (encoder.encode(text).length > MAX_FORM_BYTES) return html(renderErrorPage("Request too large", "The form data is too large."), 413);
  const form = new URLSearchParams(text);
  const values: FormValues = {
    name: form.get("name") ?? "",
    accountType: form.get("account") === "organization" ? "organization" : "personal",
    org: form.get("org") ?? "",
  };

  // 2. Constant-time comparison; the password is never echoed back.
  const check = await checkSetupPassword(deps.setupPassword, form.get("password") ?? "");
  if (check === "disabled") return html(renderDisabledPage(), 403);
  if (check === "mismatch") return html(renderFormPage({ values, error: "The setup password is wrong." }), 403);

  const valid = validateSetupForm(values);
  if (!valid.ok) return html(renderFormPage({ values, error: valid.error }), 400);

  // 4. Random single-use state with a 1 h TTL, kept in the RelayConfig object.
  const state = await deps.store.createSetupState();
  return html(renderRedirectPage(newAppUrl(valid.account, state), buildManifest(valid.name, origin)));
}

async function handleCallback(url: URL, deps: SetupDeps): Promise<Response> {
  const log = deps.log ?? (() => {});
  const code = url.searchParams.get("code") ?? "";
  const state = url.searchParams.get("state") ?? "";
  const restart = "Start the setup again from this relay's /setup page.";

  // 4. The state must be one we issued, unexpired and unused; otherwise GitHub is never called.
  if (!STATE_PATTERN.test(state) || !(await deps.store.consumeSetupState(state))) {
    return html(renderErrorPage("Setup link expired", `This setup link is invalid, expired or already used. ${restart}`), 400);
  }
  if (!CODE_PATTERN.test(code)) return html(renderErrorPage("Setup failed", `GitHub did not return a valid code. ${restart}`), 400);

  const fetchFn = deps.fetchFn ?? ((input, init) => fetch(input, init));
  let config: AppConfig | null = null;
  try {
    const response = await fetchFn(`https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`, {
      method: "POST",
      headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "revia-relay" },
    });
    if (response.status !== 201) {
      // Only the status: the body is not needed and is never logged.
      log(`setup: manifest conversion failed with status ${response.status}`);
      return html(renderErrorPage("Setup failed", `GitHub did not accept the setup code (status ${response.status}). ${restart}`), 502);
    }
    // 6. Keep only the fields the relay needs.
    config = pickAppConfig(await response.json());
  } catch {
    log("setup: manifest conversion request failed");
    return html(renderErrorPage("Setup failed", `Could not reach GitHub. ${restart}`), 502);
  }
  if (!config) {
    log("setup: unexpected manifest conversion response");
    return html(renderErrorPage("Setup failed", `GitHub returned an unexpected response. ${restart}`), 502);
  }

  // 5. Atomic check-and-set; a concurrent setup that saved first wins.
  if (!(await deps.store.saveAppConfigIfUnset(config))) {
    const orphan = appSettingsUrl(config.slug, config.ownerLogin, config.ownerType);
    return html(
      renderErrorPage(
        "Relay already set up",
        `Another setup finished first, so the GitHub App "${config.slug}" just created is not used. You can delete it from its settings page: ${orphan}`,
      ),
      409,
    );
  }
  // Redirect so the one-time code does not stay in the address bar or history.
  return new Response(null, { status: 303, headers: { Location: "/setup", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
