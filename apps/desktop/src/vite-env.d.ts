/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Relay base URL, e.g. https://revia-relay.example.workers.dev. Defaults to the local wrangler dev server. */
  readonly VITE_RELAY_URL?: string;
  /**
   * Local relay testing in a plain browser (no Tauri): a fake teamspace with this
   * repo id that uses `dev:<id>` tickets. Only works against a relay running with
   * DEV_AUTH_BYPASS=true. Set it in apps/desktop/.env.local, never in a committed file.
   */
  readonly VITE_DEV_TEAMSPACE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
