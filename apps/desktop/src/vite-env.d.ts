/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Relay base URL for the browser sync-test mode only (with VITE_DEV_TEAMSPACE).
   * Defaults to the local wrangler dev server. The desktop app never reads it:
   * the user enters the relay when signing in.
   */
  readonly VITE_RELAY_URL?: string;
  /**
   * Local relay testing in a plain browser (no Tauri): a fake teamspace with this
   * repo id that uses `dev:<id>` tickets. Only works against a relay running with
   * DEV_AUTH_BYPASS=true. Set it in apps/desktop/.env.synctest.local, never in a
   * committed file.
   */
  readonly VITE_DEV_TEAMSPACE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface Window {
  /** Set by the desktop shell before the webview loads the app. */
  readonly __REVIA_SYSTEM_LOCALE__?: string | null;
}
