//! GitHub App sign-in (device flow), token storage and authenticated GitHub/relay requests.
//!
//! The user access token lives only in Rust and in the OS keychain; JavaScript sees
//! the signed-in user and the results of proxied requests, never the token itself.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::{Method, RequestBuilder, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::watch;

/// Client ID of the GitHub App, set at build time through `REVIA_GITHUB_CLIENT_ID`
/// (the environment, or `apps/desktop/.env.local`; see build.rs). Not a secret:
/// device-flow tokens refresh without the client secret. Each deployment uses its
/// own app, so the ID is not in the source.
const GITHUB_CLIENT_ID: &str = match option_env!("REVIA_GITHUB_CLIENT_ID") {
    Some(id) => id,
    None => "",
};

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
            Self::DeviceFlowDisabled => "Device flow is not enabled for this GitHub App".into(),
            Self::BadRefreshToken => "The saved session is no longer valid. Sign in again.".into(),
            Self::Other(message) => message.clone(),
        }
    }
}

struct DeviceSession {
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

pub struct AuthState {
    http: reqwest::Client,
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

fn client_id() -> Result<&'static str, String> {
    if GITHUB_CLIENT_ID.is_empty() {
        Err("This build has no GitHub App Client ID; set REVIA_GITHUB_CLIENT_ID when building".into())
    } else {
        Ok(GITHUB_CLIENT_ID)
    }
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

fn validate_relay_url(url: &str) -> Result<&str, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Relay URL must start with http:// or https://".into());
    }
    Ok(url.trim_end_matches('/'))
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
// Token access and refresh
// ---------------------------------------------------------------------------

impl AuthState {
    fn ensure_loaded(slot: &mut Slot) -> Result<(), String> {
        if !slot.loaded {
            slot.token = keychain_load()?;
            slot.loaded = true;
        }
        Ok(())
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

        let body = self
            .http
            .post(TOKEN_URL)
            .header("Accept", "application/json")
            .form(&[
                ("client_id", client_id()?),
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
pub async fn auth_start(app: AppHandle, state: State<'_, AuthState>) -> Result<DeviceCode, String> {
    let client_id = client_id()?;
    let body = state
        .http
        .post(DEVICE_CODE_URL)
        .header("Accept", "application/json")
        .query(&[("client_id", client_id)])
        .send()
        .await
        .map_err(|e| format!("Network error: {e}"))?
        .json::<Value>()
        .await
        .map_err(|e| format!("Unexpected response from GitHub: {e}"))?;
    let code = parse_device_code_response(&body)?;

    let (cancel, _) = watch::channel(false);
    let session = DeviceSession {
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
    let client_id = client_id()?;
    let (device_code, mut interval, deadline, mut cancelled) = {
        let guard = state.device.lock().unwrap();
        let session = guard.as_ref().ok_or("No sign-in in progress")?;
        (
            session.device_code.clone(),
            session.interval,
            session.deadline,
            session.cancel.subscribe(),
        )
    };

    let result = poll_for_token(
        &state,
        client_id,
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
    if let Some(session) = state.device.lock().unwrap().take() {
        let _ = session.cancel.send(true);
    }
    Ok(())
}

#[tauri::command]
pub async fn auth_sign_out(state: State<'_, AuthState>) -> Result<(), String> {
    if let Some(session) = state.device.lock().unwrap().take() {
        let _ = session.cancel.send(true);
    }
    state.clear().await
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

#[tauri::command]
pub async fn relay_ticket(
    relay_url: String,
    repo_id: u64,
    full_name: String,
    state: State<'_, AuthState>,
) -> Result<Value, String> {
    let base = validate_relay_url(&relay_url)?;
    let url = format!("{base}/auth/ticket");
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
        assert_eq!(validate_relay_url("https://r.dev/").unwrap(), "https://r.dev");
        assert_eq!(
            validate_relay_url("http://localhost:8787").unwrap(),
            "http://localhost:8787"
        );
        assert!(validate_relay_url("ftp://r.dev").is_err());
        assert!(validate_relay_url("r.dev").is_err());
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

        let err =
            parse_device_code_response(&json!({ "error": "device_flow_disabled" })).unwrap_err();
        assert!(err.contains("Device flow"));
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
        };
        let json = serde_json::to_string(&token).unwrap();
        assert_eq!(serde_json::from_str::<StoredToken>(&json).unwrap(), token);
        // Entries written without a cached user still load.
        let old =
            r#"{"access_token":"a","expires_at":1,"refresh_token":"r","refresh_expires_at":2}"#;
        assert!(serde_json::from_str::<StoredToken>(old).is_ok());
    }
}
