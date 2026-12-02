import { describe, expect, it } from "vitest";
import {
  buildManifest,
  checkSetupPassword,
  defaultAppName,
  escapeHtml,
  handleSetup,
  newAppUrl,
  pickAppConfig,
  renderDonePage,
  renderFormPage,
  renderRedirectPage,
  validateSetupForm,
  type AppConfig,
  type ConfiguredApp,
  type SetupDeps,
  type SetupStore,
} from "./setup";

const ORIGIN = "https://relay.example.test";
const PASSWORD = "correct horse battery staple";
const STATE = "a".repeat(64);
const FAKE_PEM = "-----BEGIN RSA PRIVATE KEY-----\nTEST-ONLY-NOT-A-KEY\n-----END RSA PRIVATE KEY-----\n";

/** In-memory stand-in for the RelayConfig object, with the same semantics. */
class FakeStore implements SetupStore {
  states = new Map<string, number>();
  saved: AppConfig | null = null;
  now = 1_000_000;

  async createSetupState(): Promise<string> {
    const state = (this.states.size + 1).toString(16).padStart(64, "0");
    this.states.set(state, this.now + 60 * 60 * 1000);
    return state;
  }

  async consumeSetupState(state: string): Promise<boolean> {
    const expires = this.states.get(state);
    this.states.delete(state);
    return expires !== undefined && expires > this.now;
  }

  async saveAppConfigIfUnset(config: AppConfig): Promise<boolean> {
    if (this.saved) return false;
    this.saved = config;
    return true;
  }
}

function conversionResponse(overrides: Record<string, unknown> = {}) {
  return {
    id: 123,
    slug: "revia-relay-abc123",
    node_id: "X",
    owner: { login: "octo-org", type: "Organization", id: 9 },
    name: "Revia relay abc123",
    html_url: "https://github.com/apps/revia-relay-abc123",
    client_id: "Iv1.testclientid",
    client_secret: "test-client-secret",
    webhook_secret: "test-webhook-secret",
    pem: FAKE_PEM,
    ...overrides,
  };
}

function mockFetch(status = 201, body: unknown = conversionResponse()) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetchFn, calls };
}

function deps(overrides: Partial<SetupDeps> & { store?: FakeStore } = {}): SetupDeps & { store: FakeStore } {
  const store = overrides.store ?? new FakeStore();
  return {
    setupPassword: PASSWORD,
    getConfiguredApp: async () =>
      store.saved
        ? { clientId: store.saved.clientId, slug: store.saved.slug, ownerLogin: store.saved.ownerLogin, ownerType: store.saved.ownerType }
        : null,
    fetchFn: mockFetch().fetchFn,
    log: () => {},
    ...overrides,
    store,
  };
}

function post(form: Record<string, string>, path = "/setup") {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });
}

function callback(code: string, state: string) {
  return new Request(`${ORIGIN}/setup/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`);
}

function hiddenManifest(html: string): unknown {
  const match = /name="manifest" value="([^"]*)"/.exec(html);
  if (!match) throw new Error("no manifest input");
  const decoded = match[1]!.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  return JSON.parse(decoded);
}

describe("manifest", () => {
  it("contains exactly the expected fields", () => {
    expect(buildManifest("Revia relay x", ORIGIN)).toEqual({
      name: "Revia relay x",
      url: ORIGIN,
      hook_attributes: { url: ORIGIN, active: false },
      redirect_url: `${ORIGIN}/setup/callback`,
      public: false,
      default_permissions: { contents: "write" },
      request_oauth_on_install: false,
    });
  });

  it("default app names fit GitHub's limit", () => {
    const name = defaultAppName();
    expect(name).toMatch(/^Revia relay [0-9a-f]{6}$/);
    expect(validateSetupForm({ name, accountType: "personal", org: "" }).ok).toBe(true);
  });
});

describe("newAppUrl", () => {
  it("targets the personal settings page", () => {
    expect(newAppUrl({ type: "personal" }, STATE)).toBe(`https://github.com/settings/apps/new?state=${STATE}`);
  });

  it("targets the organization settings page", () => {
    expect(newAppUrl({ type: "organization", org: "octo-org" }, STATE)).toBe(
      `https://github.com/organizations/octo-org/settings/apps/new?state=${STATE}`,
    );
  });
});

describe("validateSetupForm", () => {
  it("accepts valid input and ignores the org for personal accounts", () => {
    expect(validateSetupForm({ name: " My relay ", accountType: "personal", org: "<x>" })).toEqual({
      ok: true,
      name: "My relay",
      account: { type: "personal" },
    });
    expect(validateSetupForm({ name: "My relay", accountType: "organization", org: "octo-org" })).toEqual({
      ok: true,
      name: "My relay",
      account: { type: "organization", org: "octo-org" },
    });
  });

  it("rejects bad names and org logins", () => {
    for (const name of ["", "   ", "x".repeat(35), "<script>", "-dash-first", 'quote"'])
      expect(validateSetupForm({ name, accountType: "personal", org: "" }).ok).toBe(false);
    for (const org of ["", "a".repeat(40), "octo_org", "octo/org", "octo org", "../x"])
      expect(validateSetupForm({ name: "ok", accountType: "organization", org }).ok).toBe(false);
  });
});

describe("escaping", () => {
  it("escapes HTML special characters", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });

  it("escapes form values and errors", () => {
    const html = renderFormPage({ values: { name: '"><script>x</script>', accountType: "organization", org: "'><b>" }, error: "<i>bad</i>" });
    expect(html).not.toContain("<script>x");
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("<i>bad");
    expect(html).toContain("&quot;&gt;&lt;script&gt;x&lt;/script&gt;");
  });

  it("escapes the manifest in the hidden input and the action", () => {
    const manifest = buildManifest(`a"b<c>'d&e`, `${ORIGIN}`);
    const html = renderRedirectPage(`https://github.com/settings/apps/new?state=${STATE}&x="y"`, manifest);
    expect(html).not.toContain(`a"b`);
    expect(html).toContain('action="https://github.com/settings/apps/new?state=' + STATE + "&amp;x=&quot;y&quot;\"");
    expect(hiddenManifest(html)).toEqual(manifest);
  });

  it("escapes done page values", () => {
    const html = renderDonePage({ slug: "<s>", ownerLogin: "<o>", ownerType: "Organization" }, `${ORIGIN}/"<x>`);
    expect(html).not.toMatch(/<s>|<o>|<x>/);
  });
});

describe("checkSetupPassword", () => {
  it("matches, mismatches and is disabled without a password", async () => {
    expect(await checkSetupPassword(PASSWORD, PASSWORD)).toBe("ok");
    expect(await checkSetupPassword(PASSWORD, "wrong")).toBe("mismatch");
    expect(await checkSetupPassword(PASSWORD, `${PASSWORD} `)).toBe("mismatch");
    expect(await checkSetupPassword(PASSWORD, "")).toBe("mismatch");
    expect(await checkSetupPassword(undefined, "")).toBe("disabled");
    expect(await checkSetupPassword("", "")).toBe("disabled");
    expect(await checkSetupPassword(undefined, PASSWORD)).toBe("disabled");
  });
});

describe("pickAppConfig", () => {
  it("keeps only the needed fields", () => {
    expect(pickAppConfig(conversionResponse())).toEqual({
      appId: 123,
      slug: "revia-relay-abc123",
      clientId: "Iv1.testclientid",
      privateKeyPem: FAKE_PEM,
      ownerLogin: "octo-org",
      ownerType: "Organization",
    });
  });

  it("rejects incomplete responses", () => {
    expect(pickAppConfig(null)).toBeNull();
    expect(pickAppConfig(conversionResponse({ pem: undefined }))).toBeNull();
    expect(pickAppConfig(conversionResponse({ client_id: 5 }))).toBeNull();
    expect(pickAppConfig(conversionResponse({ owner: { login: "x", type: "Bot" } }))).toBeNull();
  });
});

describe("handleSetup", () => {
  it("is disabled without a setup password, on every route", async () => {
    for (const password of [undefined, ""]) {
      const { fetchFn, calls } = mockFetch();
      const d = deps({ setupPassword: password, fetchFn });
      for (const request of [new Request(`${ORIGIN}/setup`), post({ password: "" }), callback("abc", STATE)]) {
        const response = await handleSetup(request, d);
        expect(response.status).toBe(403);
        expect(await response.text()).toContain("Relay setup is disabled");
      }
      expect(calls).toHaveLength(0);
      expect(d.store.states.size).toBe(0);
    }
  });

  it("shows the form while unconfigured", async () => {
    const response = await handleSetup(new Request(`${ORIGIN}/setup`), deps());
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('name="password"');
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("re-renders the form on a wrong password without echoing it and without a state", async () => {
    const d = deps();
    const response = await handleSetup(post({ password: "guess-123", name: "My relay", account: "personal", org: "" }), d);
    expect(response.status).toBe(403);
    const html = await response.text();
    expect(html).toContain("The setup password is wrong.");
    expect(html).not.toContain("guess-123");
    expect(html).toContain('value="My relay"');
    expect(d.store.states.size).toBe(0);
  });

  it("re-renders the form on invalid input", async () => {
    const d = deps();
    const response = await handleSetup(post({ password: PASSWORD, name: "ok", account: "organization", org: "bad/org" }), d);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("organization login");
    expect(d.store.states.size).toBe(0);
  });

  it("returns the auto-submit page for the personal account", async () => {
    const d = deps();
    const response = await handleSetup(post({ password: PASSWORD, name: "My relay", account: "personal" }), d);
    expect(response.status).toBe(200);
    const html = await response.text();
    const [state] = [...d.store.states.keys()];
    expect(html).toContain(`action="https://github.com/settings/apps/new?state=${state}"`);
    expect(hiddenManifest(html)).toEqual(buildManifest("My relay", ORIGIN));
    expect(html).toContain("submit()");
    expect(html).toContain("Continue to GitHub</button>");
  });

  it("returns the auto-submit page for an organization", async () => {
    const d = deps();
    const response = await handleSetup(post({ password: PASSWORD, name: "My relay", account: "organization", org: "octo-org" }), d);
    const [state] = [...d.store.states.keys()];
    expect(await response.text()).toContain(`action="https://github.com/organizations/octo-org/settings/apps/new?state=${state}"`);
  });

  it("exchanges the code once and stores only the kept fields", async () => {
    const { fetchFn, calls } = mockFetch();
    const d = deps({ fetchFn });
    const state = await d.store.createSetupState();
    const response = await handleSetup(callback("code-123", state), d);
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/setup");
    expect(await response.text()).not.toContain("PRIVATE KEY");

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.github.com/app-manifests/code-123/conversions");
    expect(calls[0]!.init?.method).toBe("POST");
    expect(calls[0]!.init?.body).toBeUndefined();
    expect(new Headers(calls[0]!.init?.headers).get("Authorization")).toBeNull();

    expect(d.store.saved).toEqual({
      appId: 123,
      slug: "revia-relay-abc123",
      clientId: "Iv1.testclientid",
      privateKeyPem: FAKE_PEM,
      ownerLogin: "octo-org",
      ownerType: "Organization",
    });
    const stored = JSON.stringify(d.store.saved);
    expect(stored).not.toContain("client_secret");
    expect(stored).not.toContain("test-client-secret");
    expect(stored).not.toContain("webhook_secret");
    expect(stored).not.toContain("test-webhook-secret");

    // The done page never shows the key.
    const done = await handleSetup(new Request(`${ORIGIN}/setup`), d);
    const html = await done.text();
    expect(html).toContain("This relay is set up");
    expect(html).toContain("https://github.com/organizations/octo-org/settings/apps/revia-relay-abc123");
    expect(html).toContain("https://github.com/apps/revia-relay-abc123/installations/new");
    expect(html).toContain(ORIGIN);
    expect(html).not.toContain("PRIVATE KEY");
    expect(html).not.toContain("Iv1.testclientid");
  });

  it("never calls GitHub for a reused, expired, unknown or malformed state", async () => {
    const { fetchFn, calls } = mockFetch();
    const store = new FakeStore();
    // Reused: consumed once by a failing exchange, then replayed.
    const reused = await store.createSetupState();
    const failing = mockFetch(422, { message: "bad code" });
    expect((await handleSetup(callback("code", reused), deps({ store, fetchFn: failing.fetchFn }))).status).toBe(502);
    expect(failing.calls).toHaveLength(1);

    const expired = await store.createSetupState();
    store.now += 60 * 60 * 1000;
    const d = deps({ store, fetchFn });
    for (const state of [reused, expired, "f".repeat(64), "not-a-state", ""]) {
      const response = await handleSetup(callback("code", state), d);
      expect(response.status).toBe(400);
      expect(await response.text()).toContain("invalid, expired or already used");
    }
    expect(calls).toHaveLength(0);
    expect(store.saved).toBeNull();
  });

  it("fails cleanly when another setup saved first", async () => {
    const store = new FakeStore();
    const first = await store.createSetupState();
    const second = await store.createSetupState();
    // Both callbacks pass the "configured?" check before either saves.
    const unconfigured = async (): Promise<ConfiguredApp | null> => null;
    const a = await handleSetup(callback("code-a", first), deps({ store, getConfiguredApp: unconfigured }));
    const other = mockFetch(201, conversionResponse({ id: 456, slug: "other-app", client_id: "Iv1.other" }));
    const b = await handleSetup(callback("code-b", second), deps({ store, getConfiguredApp: unconfigured, fetchFn: other.fetchFn }));
    expect(a.status).toBe(303);
    expect(b.status).toBe(409);
    const html = await b.text();
    expect(html).toContain("other-app");
    expect(html).not.toContain("PRIVATE KEY");
    expect(store.saved?.clientId).toBe("Iv1.testclientid");
  });

  it("shows only the done page once configured and rejects POSTs", async () => {
    const { fetchFn, calls } = mockFetch();
    const configured: ConfiguredApp = { clientId: "Iv1.env", slug: null, ownerLogin: null, ownerType: null };
    const d = deps({ fetchFn, getConfiguredApp: async () => configured });
    const state = await d.store.createSetupState();

    const get = await handleSetup(new Request(`${ORIGIN}/setup`), d);
    expect(get.status).toBe(200);
    const html = await get.text();
    expect(html).toContain("This relay is set up");
    expect(html).not.toContain("<form");

    const submit = await handleSetup(post({ password: PASSWORD, name: "x", account: "personal" }), d);
    expect(submit.status).toBe(409);
    expect(await submit.text()).not.toContain("<form");

    const cb = await handleSetup(callback("code", state), d);
    expect(await cb.text()).toContain("This relay is set up");
    expect(calls).toHaveLength(0);
    expect(d.store.states.has(state)).toBe(true);
  });

  it("rejects other methods and paths", async () => {
    expect((await handleSetup(new Request(`${ORIGIN}/setup`, { method: "PUT" }), deps())).status).toBe(405);
    expect((await handleSetup(post({}, "/setup/callback"), deps())).status).toBe(405);
    expect((await handleSetup(new Request(`${ORIGIN}/setup/other`), deps())).status).toBe(404);
  });
});
