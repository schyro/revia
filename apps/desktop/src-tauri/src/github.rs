//! Relay choice, GitHub App sign-in (device flow), token storage and authenticated
//! GitHub/relay requests.
//!
//! The user access token lives only in Rust and in the OS keychain; JavaScript sees
//! the signed-in user and the results of proxied requests, never the token itself.
//!
//! No build carries deployment values: the user enters the relay URL, and the
//! GitHub App's Client ID comes from that relay (`GET <relay>/config`). The relay
//! receives the user's GitHub token, so the token only ever goes to the saved relay.

use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::{Method, RequestBuilder, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::watch;

/// File in the app config dir that holds the chosen relay.
const RELAY_FILE: &str = "relay.json";
const KEYCHAIN_SERVICE: &str = "io.github.schyro.revia";
const KEYCHAIN_USER: &str = "github";
const USER_AGENT: &str = "revia-desktop";
const DEVICE_CODE_URL: &str = "https://github.com/login/device/code";
const TOKEN_URL: &str = "https://github.com/login/oauth/access_token";
const API_BASE: &str = "https://api.github.com";
const DEVICE_GRANT: &str = "urn:ietf:params:oauth:grant-type:device_code";
/// Refresh when the access token has less than this many seconds left.
const REFRESH_MARGIN_SECS: u64 = 5 * 60;
/// Used when GitHub omits `expires_in` (token expiration disabled for the app).
const NO_EXPIRY_SECS: u64 = 10 * 365 * 24 * 3600;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GithubUser {
    pub id: u64,
    pub login: String,
    pub name: Option<String>,
    #[serde(alias = "avatar_url")]
    pub avatar_url: String,
}

/// What is kept in the keychain (as JSON) and in memory.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
struct StoredToken {
    access_token: String,
    /// Unix seconds.
    expires_at: u64,
    /// Empty when the app does not issue refresh tokens.
    refresh_token: String,
    /// Unix seconds.
    refresh_expires_at: u64,
    /// Cached after sign-in so the status works offline.
    #[serde(default)]
    user: Option<GithubUser>,
    /// Client ID of the GitHub App that issued the token; refreshes must use the
    /// same app. Missing in entries written by older builds (see `ensure_loaded`).
    #[serde(default)]
    client_id: Option<String>,
}

/// The chosen relay and what it reported at `GET /config`. Saved as JSON in the
/// app config dir.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RelayConfig {
    /// Normalized base URL (see `validate_relay_url`), no trailing slash.
    pub url: String,
    /// Client ID of the relay's GitHub App. Not a secret.
    pub client_id: String,
    /// The GitHub App's slug, for "install the app" links.
    #[serde(default)]
    pub app_slug: Option<String>,
    #[serde(default)]
    pub relay_version: Option<String>,
    /// Missing in old files on disk. A successful legacy response explicitly disables images.
    #[serde(default)]
    pub features: Option<RelayFeatures>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RelayFeatures {
    pub image_storage: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthStatus {
    signed_in: bool,
    user: Option<GithubUser>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCode {
    user_code: String,
    verification_uri: String,
    expires_in: u64,
    interval: u64,
}

#[derive(Debug, PartialEq)]
struct DeviceCodeResponse {
    device_code: String,
    user_code: String,
    verification_uri: String,
    expires_in: u64,
    interval: u64,
}

#[derive(Debug, PartialEq)]
struct TokenGrant {
    access_token: String,
    expires_at: u64,
    refresh_token: String,
    refresh_expires_at: u64,
}

#[derive(Debug, PartialEq)]
enum TokenError {
    Pending,
    SlowDown,
    Expired,
    Denied,
    DeviceFlowDisabled,
    BadRefreshToken,
    Other(String),
}

impl TokenError {
    fn message(&self) -> String {
        match self {
            Self::Pending => "Authorization is still pending".into(),
            Self::SlowDown => "Polling too fast".into(),
            Self::Expired => "The sign-in code expired. Start again.".into(),
            Self::Denied => "Sign-in was denied on GitHub".into(),
            Self::DeviceFlowDisabled => "Device Flow is turned off for this relay's GitHub App. Its owner has to tick \"Enable Device Flow\" in the app's settings on GitHub.".into(),
            Self::BadRefreshToken => "The saved session is no longer valid. Sign in again.".into(),
            Self::Other(message) => message.clone(),
        }
    }
}

struct DeviceSession {
    /// The Client ID the device code was requested with; the token is bound to it.
    client_id: String,
    device_code: String,
    interval: u64,
    /// Unix seconds.
    deadline: u64,
    cancel: watch::Sender<bool>,
}

#[derive(Default)]
struct Slot {
    loaded: bool,
    token: Option<StoredToken>,
}

#[derive(Default)]
struct RelaySlot {
    loaded: bool,
    config: Option<RelayConfig>,
}

/// Lock order: `relay` before `slot`, never the other way round.
pub struct AuthState {
    http: reqwest::Client,
    /// Memory copy of the saved relay config, loaded lazily from `relay.json`.
    relay: tokio::sync::Mutex<RelaySlot>,
    /// Memory copy of the token. Held across a refresh request, so only one
    /// refresh runs at a time.
    slot: tokio::sync::Mutex<Slot>,
    device: std::sync::Mutex<Option<DeviceSession>>,
}

impl AuthState {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(30))
            .build()
            .expect("failed to build HTTP client");
        Self {
            http,
            relay: tokio::sync::Mutex::new(RelaySlot::default()),
            slot: tokio::sync::Mutex::new(Slot::default()),
            device: std::sync::Mutex::new(None),
        }
    }
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// True when the access token is expired or about to expire.
fn needs_refresh(expires_at: u64, now: u64) -> bool {
    expires_at <= now.saturating_add(REFRESH_MARGIN_SECS)
}

/// A GitHub API path must be a plain absolute path: no scheme, no parent segments.
fn validate_path(path: &str) -> Result<(), String> {
    if !path.starts_with('/') || path.starts_with("//") {
        return Err("Path must start with a single \"/\"".into());
    }
    if path.contains("://") || path.contains("..") || path.contains('\\') {
        return Err("Path is not allowed".into());
    }
    Ok(())
}

/// Checks a relay address and returns it normalized, without a trailing slash.
///
/// The relay receives the user's GitHub token, so only `https` is accepted, plus
/// plain `http` to a loopback host for a relay running on this machine. No
/// credentials, query or fragment, and no path: the sync WebSocket connects to
/// the host's root, so a path prefix could not work.
fn validate_relay_url(input: &str) -> Result<String, String> {
    let url = Url::parse(input.trim())
        .map_err(|_| "Enter the relay's full address, starting with https://".to_string())?;
    let host = url.host_str().unwrap_or_default();
    match url.scheme() {
        "https" if !host.is_empty() => {}
        "http" if matches!(host, "localhost" | "127.0.0.1" | "[::1]") => {}
        "http" => {
            return Err(
                "The relay address must start with https://. Plain http:// is only allowed for a relay on this computer (localhost)."
                    .into(),
            );
        }
        _ => return Err("The relay address must start with https://".into()),
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("The relay address must not contain a user name or password".into());
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err("The relay address must not contain \"?\" or \"#\"".into());
    }
    if url.path().trim_end_matches('/') != "" {
        return Err("The relay address must not contain a path, only the host (and port)".into());
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

/// Interprets the answer to `GET <relay>/config`. `url` is the validated relay URL.
fn parse_relay_config(url: &str, status: StatusCode, body: &str) -> Result<RelayConfig, String> {
    let json = serde_json::from_str::<Value>(body).ok();
    if !status.is_success() {
        let not_configured = json
            .as_ref()
            .and_then(|v| v.get("error"))
            .and_then(Value::as_str)
            == Some("not_configured");
        if status == StatusCode::SERVICE_UNAVAILABLE && not_configured {
            return Err(format!(
                "This relay is not set up yet. Its owner has to open {url}/setup."
            ));
        }
        if status == StatusCode::NOT_FOUND {
            return Err(format!("No Revia relay answered at {url}. Check the address."));
        }
        return Err(api_error("Relay", status, body));
    }
    let not_a_relay = || format!("No Revia relay answered at {url}. Check the address.");
    let json = json.ok_or_else(not_a_relay)?;
    let client_id = json
        .get("clientId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .ok_or_else(not_a_relay)?;
    let app_slug = json
        .get("appSlug")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|slug| !slug.is_empty())
        .map(str::to_owned);
    Ok(RelayConfig {
        url: url.to_owned(),
        client_id: client_id.to_owned(),
        app_slug,
        relay_version: json.get("relayVersion").and_then(Value::as_str).map(str::to_owned),
        features: Some(RelayFeatures {
            image_storage: json.pointer("/features/imageStorage").and_then(Value::as_bool) == Some(true),
        }),
    })
}

async fn fetch_relay_config(http: &reqwest::Client, url: &str) -> Result<RelayConfig, String> {
    let response = http
        .get(format!("{url}/config"))
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("Could not reach the relay at {url}: {e}"))?;
    let status = response.status();
    let text = response.text().await.map_err(|e| e.to_string())?;
    parse_relay_config(url, status, &text)
}

fn error_from_body(body: &Value) -> Option<TokenError> {
    let code = body.get("error")?.as_str()?;
    Some(match code {
        "authorization_pending" => TokenError::Pending,
        "slow_down" => TokenError::SlowDown,
        "expired_token" => TokenError::Expired,
        "access_denied" => TokenError::Denied,
        "device_flow_disabled" => TokenError::DeviceFlowDisabled,
        "bad_refresh_token" => TokenError::BadRefreshToken,
        other => {
            let description = body
                .get("error_description")
                .and_then(Value::as_str)
                .unwrap_or(other);
            TokenError::Other(format!("GitHub sign-in error: {description}"))
        }
    })
}

/// Parses the body of a token request (device-code poll or refresh). GitHub
/// answers these with HTTP 200 and an `error` field on failure.
fn parse_token_response(body: &Value, now: u64) -> Result<TokenGrant, TokenError> {
    if let Some(error) = error_from_body(body) {
        return Err(error);
    }
    let access_token = body
        .get("access_token")
        .and_then(Value::as_str)
        .filter(|t| !t.is_empty())
        .ok_or_else(|| TokenError::Other("Unexpected response from GitHub".into()))?;
    let secs = |key: &str| body.get(key).and_then(Value::as_u64);
    Ok(TokenGrant {
        access_token: access_token.to_owned(),
        expires_at: now.saturating_add(secs("expires_in").unwrap_or(NO_EXPIRY_SECS)),
        refresh_token: body
            .get("refresh_token")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        refresh_expires_at: now
            .saturating_add(secs("refresh_token_expires_in").unwrap_or(NO_EXPIRY_SECS)),
    })
}

fn parse_device_code_response(body: &Value) -> Result<DeviceCodeResponse, String> {
    if let Some(error) = error_from_body(body) {
        return Err(error.message());
    }
    let text = |key: &str| body.get(key).and_then(Value::as_str).map(str::to_owned);
    let number = |key: &str| body.get(key).and_then(Value::as_u64);
    match (
        text("device_code"),
        text("user_code"),
        text("verification_uri"),
        number("expires_in"),
    ) {
        (Some(device_code), Some(user_code), Some(verification_uri), Some(expires_in)) => {
            Ok(DeviceCodeResponse {
                device_code,
                user_code,
                verification_uri,
                expires_in,
                interval: number("interval").unwrap_or(5).max(1),
            })
        }
        _ => Err("Unexpected response from GitHub".into()),
    }
}

/// Builds the `<label> <status>: <message>` error for a non-2xx response.
fn api_error(label: &str, status: StatusCode, body: &str) -> String {
    let message = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v.get("message").and_then(Value::as_str).map(str::to_owned))
        .filter(|m| !m.is_empty())
        .or_else(|| status.canonical_reason().map(str::to_owned))
        .unwrap_or_default();
    format!("{label} {}: {message}", status.as_u16())
}

// ---------------------------------------------------------------------------
// Keychain
// ---------------------------------------------------------------------------

fn keychain_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_USER).map_err(|e| format!("Keychain: {e}"))
}

fn keychain_load() -> Result<Option<StoredToken>, String> {
    match keychain_entry()?.get_password() {
        Ok(json) => Ok(serde_json::from_str(&json).ok()),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("Keychain: {e}")),
    }
}

fn keychain_save(token: &StoredToken) -> Result<(), String> {
    let json = serde_json::to_string(token).map_err(|e| e.to_string())?;
    keychain_entry()?
        .set_password(&json)
        .map_err(|e| format!("Keychain: {e}"))
}

fn keychain_clear() -> Result<(), String> {
    match keychain_entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Keychain: {e}")),
    }
}

// ---------------------------------------------------------------------------
// Relay config file
// ---------------------------------------------------------------------------

fn relay_file(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join(RELAY_FILE))
        .map_err(|e| format!("No config directory: {e}"))
}

/// Reads the saved relay. A missing, unreadable or invalid file counts as no relay.
fn relay_load(app: &AppHandle) -> Result<Option<RelayConfig>, String> {
    let path = relay_file(app)?;
    let text = match std::fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("Could not read {}: {e}", path.display())),
    };
    let Ok(config) = serde_json::from_str::<RelayConfig>(&text) else {
        return Ok(None);
    };
    // Re-check what is on disk; the token is sent to this URL.
    match validate_relay_url(&config.url) {
        Ok(url) if url == config.url && !config.client_id.is_empty() => Ok(Some(config)),
        _ => Ok(None),
    }
}

fn relay_save(app: &AppHandle, config: &RelayConfig) -> Result<(), String> {
    let path = relay_file(app)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("Could not save the relay: {e}"))?;
    }
    let json = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    let temp = path.with_extension("json.tmp");
    std::fs::write(&temp, json)
        .and_then(|()| std::fs::rename(&temp, &path))
        .map_err(|e| format!("Could not save the relay: {e}"))
}

// ---------------------------------------------------------------------------
// Token access and refresh
// ---------------------------------------------------------------------------

impl AuthState {
    fn ensure_loaded(slot: &mut Slot) -> Result<(), String> {
        if !slot.loaded {
            let mut token = keychain_load()?;
            // Tokens saved by builds that compiled the Client ID in carry no
            // `client_id`, and which app (and relay) they belong to is unknown. Drop
            // such a token once, so the user signs in again through the chosen relay.
            if token.as_ref().is_some_and(|t| t.client_id.is_none()) {
                keychain_clear()?;
                token = None;
            }
            slot.token = token;
            slot.loaded = true;
        }
        Ok(())
    }

    fn ensure_relay_loaded(relay: &mut RelaySlot, app: &AppHandle) -> Result<(), String> {
        if !relay.loaded {
            relay.config = relay_load(app)?;
            relay.loaded = true;
        }
        Ok(())
    }

    async fn saved_relay(&self, app: &AppHandle) -> Result<Option<RelayConfig>, String> {
        let mut relay = self.relay.lock().await;
        Self::ensure_relay_loaded(&mut relay, app)?;
        Ok(relay.config.clone())
    }

    /// Saves `next` as the relay. When the URL or the Client ID differs from the
    /// saved one, signs out first: the token belongs to the previous relay's app.
    /// The sign-out happens before the file is written, so a failure can never
    /// leave the old token paired with the new relay.
    async fn apply_relay(&self, app: &AppHandle, next: RelayConfig) -> Result<RelayConfig, String> {
        let mut relay = self.relay.lock().await;
        Self::ensure_relay_loaded(&mut relay, app)?;
        let same_app = relay
            .config
            .as_ref()
            .is_some_and(|c| c.url == next.url && c.client_id == next.client_id);
        if !same_app {
            self.sign_out().await?;
        }
        if relay.config.as_ref() != Some(&next) {
            relay_save(app, &next)?;
            relay.config = Some(next.clone());
        }
        Ok(next)
    }

    fn cancel_device_session(&self) {
        if let Some(session) = self.device.lock().unwrap().take() {
            let _ = session.cancel.send(true);
        }
    }

    async fn sign_out(&self) -> Result<(), String> {
        self.cancel_device_session();
        self.clear().await
    }

    async fn clear(&self) -> Result<(), String> {
        let mut slot = self.slot.lock().await;
        slot.token = None;
        slot.loaded = true;
        keychain_clear()
    }

    /// Returns a usable access token, refreshing it first when it is about to
    /// expire. `rejected` is the token that just got a 401: if the stored token
    /// already differs, another caller refreshed it and no new refresh is made.
    async fn access_token(&self, rejected: Option<&str>) -> Result<String, String> {
        let mut slot = self.slot.lock().await;
        Self::ensure_loaded(&mut slot)?;
        let current = slot.token.clone().ok_or("Not signed in to GitHub")?;
        let now = now_secs();
        match rejected {
            Some(old) if old != current.access_token => return Ok(current.access_token),
            None if !needs_refresh(current.expires_at, now) => return Ok(current.access_token),
            _ => {}
        }
        if current.refresh_token.is_empty() || current.refresh_expires_at <= now {
            slot.token = None;
            keychain_clear()?;
            return Err("The GitHub session expired. Sign in again.".into());
        }
        // `ensure_loaded` drops tokens without a Client ID, so this is always set.
        let client_id = current.client_id.clone().ok_or("Not signed in to GitHub")?;

        let body = self
            .http
            .post(TOKEN_URL)
            .header("Accept", "application/json")
            .form(&[
                ("client_id", client_id.as_str()),
                ("grant_type", "refresh_token"),
                ("refresh_token", current.refresh_token.as_str()),
            ])
            .send()
            .await
            .map_err(|e| format!("Network error: {e}"))?
            .json::<Value>()
            .await
            .map_err(|e| format!("Unexpected response from GitHub: {e}"))?;

        match parse_token_response(&body, now) {
            Ok(grant) => {
                let renewed = StoredToken {
                    access_token: grant.access_token,
                    expires_at: grant.expires_at,
                    refresh_token: grant.refresh_token,
                    refresh_expires_at: grant.refresh_expires_at,
                    user: current.user,
                    client_id: current.client_id,
                };
                // The refresh token rotates: persist it before the new access
                // token is used, or a crash would lose the session.
                keychain_save(&renewed)?;
                let access = renewed.access_token.clone();
                slot.token = Some(renewed);
                Ok(access)
            }
            Err(TokenError::BadRefreshToken) => {
                slot.token = None;
                keychain_clear()?;
                Err(TokenError::BadRefreshToken.message())
            }
            Err(e) => Err(e.message()),
        }
    }

    /// Sends an authenticated request, refreshing the token and retrying once on 401.
    async fn send_authed(
        &self,
        build: impl Fn(&reqwest::Client, &str) -> RequestBuilder,
    ) -> Result<reqwest::Response, String> {
        let mut token = self.access_token(None).await?;
        for attempt in 0..2 {
            let response = build(&self.http, &token)
                .send()
                .await
                .map_err(|e| format!("Network error: {e}"))?;
            if response.status() != StatusCode::UNAUTHORIZED || attempt == 1 {
                return Ok(response);
            }
            token = self.access_token(Some(&token)).await?;
        }
        unreachable!("the loop returns on its last attempt")
    }
}

fn github_request(
    http: &reqwest::Client,
    method: Method,
    url: &str,
    token: &str,
) -> RequestBuilder {
    http.request(method, url)
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28")
}

async fn fetch_user(http: &reqwest::Client, token: &str) -> Result<GithubUser, String> {
    let response = github_request(http, Method::GET, &format!("{API_BASE}/user"), token)
        .send()
        .await
        .map_err(|e| format!("Network error: {e}"))?;
    let status = response.status();
    let text = response.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(api_error("GitHub", status, &text));
    }
    serde_json::from_str(&text).map_err(|e| format!("Unexpected response from GitHub: {e}"))
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn auth_status(state: State<'_, AuthState>) -> Result<AuthStatus, String> {
    let mut slot = state.slot.lock().await;
    AuthState::ensure_loaded(&mut slot)?;
    Ok(AuthStatus {
        signed_in: slot.token.is_some(),
        user: slot.token.as_ref().and_then(|t| t.user.clone()),
    })
}

#[tauri::command]
pub async fn relay_config(
    app: AppHandle,
    state: State<'_, AuthState>,
) -> Result<Option<RelayConfig>, String> {
    state.saved_relay(&app).await
}

/// Refresh capabilities without a GitHub token, changing the relay or signing the user out.
#[tauri::command]
pub async fn relay_check(app: AppHandle, state: State<'_, AuthState>) -> Result<RelayConfig, String> {
    let saved = state.saved_relay(&app).await?.ok_or("No relay is configured")?;
    let fresh = fetch_relay_config(&state.http, &saved.url).await?;
    let mut slot = state.relay.lock().await;
    if fresh.client_id != saved.client_id || slot.config.as_ref() != Some(&saved) {
        return Err("Relay configuration changed during the check".into());
    }
    // Cache the latest confirmed features for offline starts, including upgrades in place.
    if fresh != saved {
        relay_save(&app, &fresh)?;
        slot.config = Some(fresh.clone());
    }
    Ok(fresh)
}

/// Checks the relay at `url`, reads its config and saves it as the relay. Signs
/// out when this changes the relay or its GitHub App.
#[tauri::command]
pub async fn relay_connect(
    url: String,
    app: AppHandle,
    state: State<'_, AuthState>,
) -> Result<RelayConfig, String> {
    let url = validate_relay_url(&url)?;
    let config = fetch_relay_config(&state.http, &url).await?;
    state.apply_relay(&app, config).await
}

#[tauri::command]
pub async fn auth_start(app: AppHandle, state: State<'_, AuthState>) -> Result<DeviceCode, String> {
    let saved = state.saved_relay(&app).await?.ok_or("Choose a relay first")?;
    // Ask again: the relay's owner may have switched to another GitHub App. A new
    // Client ID signs out (in `apply_relay`), before the new session is created.
    let fresh = fetch_relay_config(&state.http, &saved.url).await?;
    let config = state.apply_relay(&app, fresh).await?;
    let client_id = config.client_id;

    let response = state
        .http
        .post(DEVICE_CODE_URL)
        .header("Accept", "application/json")
        .query(&[("client_id", client_id.as_str())])
        .send()
        .await
        .map_err(|e| format!("Network error: {e}"))?;
    let status = response.status();
    let text = response.text().await.map_err(|e| e.to_string())?;
    // GitHub reports errors such as `device_flow_disabled` as JSON with an
    // `error` field; anything that is not JSON is reported by status.
    let body = serde_json::from_str::<Value>(&text).map_err(|_| api_error("GitHub", status, &text))?;
    let code = parse_device_code_response(&body)?;

    let (cancel, _) = watch::channel(false);
    let session = DeviceSession {
        client_id,
        device_code: code.device_code,
        interval: code.interval,
        deadline: now_secs().saturating_add(code.expires_in),
        cancel,
    };
    if let Some(previous) = state.device.lock().unwrap().replace(session) {
        let _ = previous.cancel.send(true);
    }

    app.opener()
        .open_url(&code.verification_uri, None::<&str>)
        .map_err(|e| format!("Could not open the browser: {e}"))?;

    Ok(DeviceCode {
        user_code: code.user_code,
        verification_uri: code.verification_uri,
        expires_in: code.expires_in,
        interval: code.interval,
    })
}

#[tauri::command]
pub async fn auth_wait(state: State<'_, AuthState>) -> Result<GithubUser, String> {
    let (client_id, device_code, mut interval, deadline, mut cancelled) = {
        let guard = state.device.lock().unwrap();
        let session = guard.as_ref().ok_or("No sign-in in progress")?;
        (
            session.client_id.clone(),
            session.device_code.clone(),
            session.interval,
            session.deadline,
            session.cancel.subscribe(),
        )
    };

    let result = poll_for_token(
        &state,
        &client_id,
        &device_code,
        &mut interval,
        deadline,
        &mut cancelled,
    )
    .await;

    // Forget the session unless a newer one replaced it.
    {
        let mut guard = state.device.lock().unwrap();
        if guard.as_ref().is_some_and(|s| s.device_code == device_code) {
            *guard = None;
        }
    }

    let grant = result?;
    let user = fetch_user(&state.http, &grant.access_token).await?;
    let token = StoredToken {
        access_token: grant.access_token,
        expires_at: grant.expires_at,
        refresh_token: grant.refresh_token,
        refresh_expires_at: grant.refresh_expires_at,
        user: Some(user.clone()),
        client_id: Some(client_id),
    };
    let mut slot = state.slot.lock().await;
    keychain_save(&token)?;
    slot.token = Some(token);
    slot.loaded = true;
    Ok(user)
}

async fn poll_for_token(
    state: &AuthState,
    client_id: &str,
    device_code: &str,
    interval: &mut u64,
    deadline: u64,
    cancelled: &mut watch::Receiver<bool>,
) -> Result<TokenGrant, String> {
    loop {
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(*interval)) => {}
            _ = cancelled.changed() => return Err("Sign-in cancelled".into()),
        }
        let now = now_secs();
        if now >= deadline {
            return Err(TokenError::Expired.message());
        }
        let body = state
            .http
            .post(TOKEN_URL)
            .header("Accept", "application/json")
            .form(&[
                ("client_id", client_id),
                ("device_code", device_code),
                ("grant_type", DEVICE_GRANT),
            ])
            .send()
            .await
            .map_err(|e| format!("Network error: {e}"))?
            .json::<Value>()
            .await
            .map_err(|e| format!("Unexpected response from GitHub: {e}"))?;
        match parse_token_response(&body, now) {
            Ok(grant) => return Ok(grant),
            Err(TokenError::Pending) => {}
            Err(TokenError::SlowDown) => *interval += 5,
            Err(e) => return Err(e.message()),
        }
    }
}

#[tauri::command]
pub async fn auth_cancel(state: State<'_, AuthState>) -> Result<(), String> {
    state.cancel_device_session();
    Ok(())
}

#[tauri::command]
pub async fn auth_sign_out(state: State<'_, AuthState>) -> Result<(), String> {
    state.sign_out().await
}

#[tauri::command]
pub async fn github_get(path: String, state: State<'_, AuthState>) -> Result<Value, String> {
    validate_path(&path)?;
    let url = format!("{API_BASE}{path}");
    let response = state
        .send_authed(|http, token| github_request(http, Method::GET, &url, token))
        .await?;
    let status = response.status();
    let text = response.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(api_error("GitHub", status, &text));
    }
    if text.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&text).map_err(|e| format!("Unexpected response from GitHub: {e}"))
}

/// Exchanges the GitHub token for a relay ticket. The token only ever goes to the
/// saved relay; the caller cannot choose the URL.
#[tauri::command]
pub async fn relay_ticket(
    repo_id: u64,
    full_name: String,
    app: AppHandle,
    state: State<'_, AuthState>,
) -> Result<Value, String> {
    let relay = state.saved_relay(&app).await?.ok_or("No relay is configured")?;
    let url = format!("{}/auth/ticket", relay.url);
    let payload = json!({ "repoId": repo_id, "fullName": full_name });
    let response = state
        .send_authed(|http, token| http.post(&url).bearer_auth(token).json(&payload))
        .await?;
    let status = response.status();
    let text = response.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(api_error("Relay", status, &text));
    }
    serde_json::from_str(&text).map_err(|e| format!("Unexpected response from relay: {e}"))
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_validation() {
        assert!(validate_path("/user").is_ok());
        assert!(validate_path("/user/installations?per_page=100").is_ok());
        assert!(validate_path("user").is_err());
        assert!(validate_path("").is_err());
        assert!(validate_path("//evil.com/x").is_err());
        assert!(validate_path("/https://evil.com").is_err());
        assert!(validate_path("/repos/../admin").is_err());
        assert!(validate_path("/a\\b").is_err());
    }

    #[test]
    fn relay_url_validation() {
        let ok = |url: &str| validate_relay_url(url).unwrap();
        assert_eq!(ok("https://r.dev/"), "https://r.dev");
        assert_eq!(ok("https://r.dev///"), "https://r.dev");
        assert_eq!(ok("  https://R.Example.dev:8443 "), "https://r.example.dev:8443");
        assert_eq!(ok("https://r.dev:443"), "https://r.dev");
        assert_eq!(ok("http://localhost:8787"), "http://localhost:8787");
        assert_eq!(ok("http://127.0.0.1:8787/"), "http://127.0.0.1:8787");
        assert_eq!(ok("http://[::1]:8787"), "http://[::1]:8787");

        for bad in [
            "",
            "r.dev",
            "ftp://r.dev",
            "file:///etc/passwd",
            "ws://localhost:8787",
            "http://r.dev",
            "http://localhost.evil.com",
            "http://192.168.1.5:8787",
            "https://u:p@r.dev",
            "https://u@r.dev",
            "https://r.dev/?",
            "https://r.dev/?a=1",
            "https://r.dev/#x",
            "https://r.dev/relay",
        ] {
            assert!(validate_relay_url(bad).is_err(), "{bad} should be rejected");
        }
    }

    #[test]
    fn relay_config_parsing() {
        let url = "https://r.dev";
        let ok = |body: &str| parse_relay_config(url, StatusCode::OK, body);

        let config = ok(r#"{"clientId":"Iv1.abc","appSlug":"revia-team"}"#).unwrap();
        assert_eq!(
            config,
            RelayConfig {
                url: url.into(),
                client_id: "Iv1.abc".into(),
                app_slug: Some("revia-team".into()),
                relay_version: None,
                features: Some(RelayFeatures { image_storage: false }),
            }
        );
        let upgraded = ok(r#"{"clientId":"Iv1.abc","relayVersion":"0.2.0","features":{"imageStorage":true}}"#).unwrap();
        assert_eq!(upgraded.relay_version.as_deref(), Some("0.2.0"));
        assert!(upgraded.features.unwrap().image_storage);
        let disk: RelayConfig = serde_json::from_str(r#"{"url":"https://r.dev","clientId":"old"}"#).unwrap();
        assert_eq!(disk.features, None);
        assert_eq!(ok(r#"{"clientId":"Iv1.abc","appSlug":null}"#).unwrap().app_slug, None);
        assert_eq!(ok(r#"{"clientId":"Iv1.abc"}"#).unwrap().app_slug, None);
        assert!(ok(r#"{"clientId":""}"#).is_err());
        assert!(ok(r#"{"clientId":42}"#).is_err());
        assert!(ok(r#"{}"#).is_err());
        assert!(ok("<html>").is_err());

        let err = parse_relay_config(
            url,
            StatusCode::SERVICE_UNAVAILABLE,
            r#"{"error":"not_configured","message":"Open /setup"}"#,
        )
        .unwrap_err();
        assert_eq!(
            err,
            "This relay is not set up yet. Its owner has to open https://r.dev/setup."
        );
        let err = parse_relay_config(url, StatusCode::SERVICE_UNAVAILABLE, "busy").unwrap_err();
        assert_eq!(err, "Relay 503: Service Unavailable");
        assert!(parse_relay_config(url, StatusCode::NOT_FOUND, "").unwrap_err().contains("No Revia relay"));
    }

    #[test]
    fn relay_config_serializes_camel_case() {
        let config = RelayConfig {
            url: "https://r.dev".into(),
            client_id: "id".into(),
            app_slug: None,
            relay_version: Some("0.2.0".into()),
            features: Some(RelayFeatures { image_storage: true }),
        };
        assert_eq!(
            serde_json::to_value(&config).unwrap(),
            json!({ "url": "https://r.dev", "clientId": "id", "appSlug": null,
              "relayVersion": "0.2.0", "features": { "imageStorage": true } })
        );
    }

    #[test]
    fn refresh_decision() {
        let now = 1_000_000;
        assert!(needs_refresh(now - 1, now));
        assert!(needs_refresh(now, now));
        assert!(needs_refresh(now + 299, now));
        assert!(needs_refresh(now + 300, now));
        assert!(!needs_refresh(now + 301, now));
    }

    #[test]
    fn device_flow_errors() {
        let now = 100;
        let err = |code: &str| parse_token_response(&json!({ "error": code }), now).unwrap_err();
        assert_eq!(err("authorization_pending"), TokenError::Pending);
        assert_eq!(err("slow_down"), TokenError::SlowDown);
        assert_eq!(err("expired_token"), TokenError::Expired);
        assert_eq!(err("access_denied"), TokenError::Denied);
        assert_eq!(err("device_flow_disabled"), TokenError::DeviceFlowDisabled);
        assert_eq!(err("bad_refresh_token"), TokenError::BadRefreshToken);
        match parse_token_response(
            &json!({ "error": "incorrect_client_credentials", "error_description": "Bad id" }),
            now,
        ) {
            Err(TokenError::Other(m)) => assert!(m.contains("Bad id")),
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn token_grant_parsing() {
        let body = json!({
            "access_token": "ghu_a", "expires_in": 28800,
            "refresh_token": "ghr_b", "refresh_token_expires_in": 15811200,
            "token_type": "bearer"
        });
        let grant = parse_token_response(&body, 1000).unwrap();
        assert_eq!(grant.access_token, "ghu_a");
        assert_eq!(grant.expires_at, 1000 + 28800);
        assert_eq!(grant.refresh_token, "ghr_b");
        assert_eq!(grant.refresh_expires_at, 1000 + 15811200);

        assert!(matches!(
            parse_token_response(&json!({ "token_type": "bearer" }), 0),
            Err(TokenError::Other(_))
        ));
    }

    #[test]
    fn device_code_parsing() {
        let ok = parse_device_code_response(&json!({
            "device_code": "d", "user_code": "ABCD-1234",
            "verification_uri": "https://github.com/login/device",
            "expires_in": 900, "interval": 5
        }))
        .unwrap();
        assert_eq!(ok.user_code, "ABCD-1234");
        assert_eq!(ok.interval, 5);

        let err = parse_device_code_response(&json!({
            "error": "device_flow_disabled",
            "error_description": "Device Flow must be explicitly enabled for this App"
        }))
        .unwrap_err();
        assert_eq!(
            err,
            "Device Flow is turned off for this relay's GitHub App. Its owner has to tick \"Enable Device Flow\" in the app's settings on GitHub."
        );
        assert!(parse_device_code_response(&json!({})).is_err());
    }

    #[test]
    fn api_error_formatting() {
        let msg = api_error("GitHub", StatusCode::NOT_FOUND, r#"{"message":"Not Found"}"#);
        assert_eq!(msg, "GitHub 404: Not Found");
        let msg = api_error("GitHub", StatusCode::BAD_GATEWAY, "<html>");
        assert_eq!(msg, "GitHub 502: Bad Gateway");
    }

    #[test]
    fn stored_token_round_trip() {
        let token = StoredToken {
            access_token: "a".into(),
            expires_at: 1,
            refresh_token: "r".into(),
            refresh_expires_at: 2,
            user: None,
            client_id: Some("Iv1.abc".into()),
        };
        let json = serde_json::to_string(&token).unwrap();
        assert_eq!(serde_json::from_str::<StoredToken>(&json).unwrap(), token);
        // Entries from older builds (no cached user, no Client ID) still parse;
        // `ensure_loaded` then drops them because `client_id` is missing.
        let old =
            r#"{"access_token":"a","expires_at":1,"refresh_token":"r","refresh_expires_at":2}"#;
        let old = serde_json::from_str::<StoredToken>(old).unwrap();
        assert_eq!(old.client_id, None);
    }
}
