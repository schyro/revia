//! Local MCP server (ADR 0015).
//!
//! Rust only carries bytes: it listens on `127.0.0.1`, checks the request, hands the
//! JSON-RPC body to the webview (`mcp-request` event) and returns whatever the webview
//! answers through `mcp_respond`. The protocol and every tool live in TypeScript
//! (`src/lib/mcp/`).
//!
//! `revia --mcp` runs [`run_stdio_bridge`] instead of the app: it forwards
//! newline-delimited JSON-RPC from stdin to the running app's endpoint, for MCP clients
//! that can only launch a command.

use std::collections::HashMap;
use std::io::{BufRead, Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

/// Launch argument that runs the stdio bridge instead of the app.
pub const BRIDGE_ARG: &str = "--mcp";
/// Must match `identifier` in `tauri.conf.json`: the bridge finds `mcp.json` without Tauri.
const IDENTIFIER: &str = "io.github.schyro.revia";
const CONFIG_FILE: &str = "mcp.json";
pub const DEFAULT_PORT: u16 = 41730;
const PATH: &str = "/mcp";
const MAX_BODY: u64 = 4 * 1024 * 1024;
/// A tool may wait for a doc to sync from the relay; give up well after that.
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(90);

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct McpConfig {
    #[serde(default)]
    enabled: bool,
    #[serde(default = "default_port")]
    port: u16,
    #[serde(default)]
    token: String,
    /// Off: agents get only the read tools.
    #[serde(default = "default_allow_writes")]
    allow_writes: bool,
    /// On (with `allow_writes`): agents may also archive, trash and restore.
    #[serde(default)]
    allow_removal: bool,
}

fn default_allow_writes() -> bool {
    true
}

fn default_port() -> u16 {
    DEFAULT_PORT
}

impl Default for McpConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            port: DEFAULT_PORT,
            token: String::new(),
            allow_writes: true,
            allow_removal: false,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    enabled: bool,
    port: u16,
    token: String,
    allow_writes: bool,
    allow_removal: bool,
    running: bool,
    /// Why the server is not running although enabled (for example, the port is taken).
    error: Option<String>,
    /// This executable, for the stdio command clients launch.
    executable: Option<String>,
}

#[derive(Serialize, Clone)]
struct RequestEvent {
    id: u64,
    body: String,
}

#[derive(Default)]
struct Runtime {
    server: Option<Arc<tiny_http::Server>>,
    error: Option<String>,
}

pub struct McpState {
    config: Mutex<Option<McpConfig>>,
    runtime: Mutex<Runtime>,
    pending: Arc<Mutex<HashMap<u64, mpsc::Sender<String>>>>,
    next_id: Arc<AtomicU64>,
    /// Set once the webview has registered its handler; requests before that get 503.
    frontend_ready: Arc<AtomicBool>,
}

impl McpState {
    pub fn new() -> Self {
        Self {
            config: Mutex::new(None),
            runtime: Mutex::new(Runtime::default()),
            pending: Arc::new(Mutex::new(HashMap::new())),
            next_id: Arc::new(AtomicU64::new(1)),
            frontend_ready: Arc::new(AtomicBool::new(false)),
        }
    }
}

// ---------------------------------------------------------------------------
// Config file
// ---------------------------------------------------------------------------

/// The app config dir as Tauri computes it, without an `AppHandle` (for the bridge).
fn config_dir_without_app() -> Option<PathBuf> {
    #[cfg(windows)]
    let base = std::env::var_os("APPDATA").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    let base = std::env::var_os("HOME").map(|home| PathBuf::from(home).join("Library/Application Support"));
    #[cfg(all(unix, not(target_os = "macos")))]
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")));
    base.map(|dir| dir.join(IDENTIFIER))
}

fn config_file(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join(CONFIG_FILE))
        .map_err(|e| format!("No config directory: {e}"))
}

fn read_config(path: &PathBuf) -> McpConfig {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn load_config(app: &AppHandle, state: &McpState) -> Result<McpConfig, String> {
    let mut slot = state.config.lock().map_err(|e| e.to_string())?;
    if slot.is_none() {
        *slot = Some(read_config(&config_file(app)?));
    }
    Ok(slot.clone().unwrap_or_default())
}

fn save_config(app: &AppHandle, state: &McpState, config: &McpConfig) -> Result<(), String> {
    let path = config_file(app)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    }
    let text = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| format!("Could not write {}: {e}", path.display()))?;
    *state.config.lock().map_err(|e| e.to_string())? = Some(config.clone());
    Ok(())
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

fn stop(state: &McpState) {
    if let Ok(mut runtime) = state.runtime.lock() {
        if let Some(server) = runtime.server.take() {
            server.unblock();
        }
        runtime.error = None;
    }
    // Wake every request still waiting; they answer 503.
    if let Ok(mut pending) = state.pending.lock() {
        pending.clear();
    }
}

/// Starts or stops the listener to match the config.
fn apply(app: &AppHandle, state: &McpState, config: &McpConfig) {
    stop(state);
    if !config.enabled || config.token.is_empty() {
        return;
    }
    let Ok(mut runtime) = state.runtime.lock() else { return };
    match tiny_http::Server::http(("127.0.0.1", config.port)) {
        Ok(server) => {
            let server = Arc::new(server);
            runtime.server = Some(server.clone());
            let ctx = Ctx {
                app: app.clone(),
                token: config.token.clone(),
                pending: state.pending.clone(),
                next_id: state.next_id.clone(),
                frontend_ready: state.frontend_ready.clone(),
            };
            std::thread::spawn(move || {
                for request in server.incoming_requests() {
                    let ctx = ctx.clone();
                    std::thread::spawn(move || handle(&ctx, request));
                }
            });
        }
        Err(e) => runtime.error = Some(format!("Could not listen on 127.0.0.1:{}: {e}", config.port)),
    }
}

/// Called from `setup`: starts the server when it was left enabled.
pub fn init(app: &tauri::App) {
    let handle = app.handle();
    let state = handle.state::<McpState>();
    if let Ok(config) = load_config(handle, &state) {
        apply(handle, &state, &config);
    }
}

#[derive(Clone)]
struct Ctx {
    app: AppHandle,
    token: String,
    pending: Arc<Mutex<HashMap<u64, mpsc::Sender<String>>>>,
    next_id: Arc<AtomicU64>,
    frontend_ready: Arc<AtomicBool>,
}

fn header(request: &tiny_http::Request, name: &'static str) -> Option<String> {
    request
        .headers()
        .iter()
        .find(|h| h.field.equiv(name))
        .map(|h| h.value.as_str().to_owned())
}

fn text_response(status: u16, text: &str) -> tiny_http::Response<std::io::Cursor<Vec<u8>>> {
    tiny_http::Response::from_string(text).with_status_code(status)
}

/// Equal-time comparison, so the token cannot be guessed byte by byte from timing.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn handle(ctx: &Ctx, mut request: tiny_http::Request) {
    let respond = |request: tiny_http::Request, status: u16, text: &str| {
        let _ = request.respond(text_response(status, text));
    };
    let path = request.url().split('?').next().unwrap_or("").to_owned();
    if path != PATH {
        return respond(request, 404, "Not found");
    }
    // Browsers always send Origin; MCP clients do not. Refusing it blocks web pages
    // (including DNS rebinding) from reaching the server.
    if header(&request, "Origin").is_some() {
        return respond(request, 403, "Forbidden");
    }
    let authorized = header(&request, "Authorization")
        .and_then(|value| value.strip_prefix("Bearer ").map(str::to_owned))
        .is_some_and(|token| same(token.trim(), &ctx.token));
    if !authorized {
        return respond(request, 401, "Unauthorized");
    }
    // No server-to-client stream: GET (SSE) and DELETE (session end) are not offered.
    if *request.method() != tiny_http::Method::Post {
        return respond(request, 405, "Method not allowed");
    }
    if !ctx.frontend_ready.load(Ordering::SeqCst) {
        return respond(request, 503, "Revia is still starting");
    }
    if request.body_length().is_some_and(|len| len as u64 > MAX_BODY) {
        return respond(request, 413, "Request too large");
    }
    let mut body = String::new();
    if request
        .as_reader()
        .take(MAX_BODY + 1)
        .read_to_string(&mut body)
        .is_err()
        || body.len() as u64 > MAX_BODY
    {
        return respond(request, 400, "Unreadable request body");
    }

    let id = ctx.next_id.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = mpsc::channel();
    if let Ok(mut pending) = ctx.pending.lock() {
        pending.insert(id, tx);
    }
    if ctx.app.emit_to("main", "mcp-request", RequestEvent { id, body }).is_err() {
        ctx.pending.lock().ok().map(|mut p| p.remove(&id));
        return respond(request, 503, "Revia window is not available");
    }
    let answer = rx.recv_timeout(RESPONSE_TIMEOUT);
    ctx.pending.lock().ok().map(|mut p| p.remove(&id));
    match answer {
        // Notifications and responses get no JSON-RPC answer.
        Ok(text) if text.is_empty() => {
            let _ = request.respond(tiny_http::Response::empty(202));
        }
        Ok(text) => {
            let content_type = tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..])
                .expect("static header");
            let _ = request.respond(tiny_http::Response::from_string(text).with_header(content_type));
        }
        Err(_) => respond(request, 503, "Revia did not answer in time"),
    }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

fn status(app: &AppHandle, state: &McpState) -> Result<McpStatus, String> {
    let config = load_config(app, state)?;
    let runtime = state.runtime.lock().map_err(|e| e.to_string())?;
    Ok(McpStatus {
        enabled: config.enabled,
        port: config.port,
        token: config.token,
        allow_writes: config.allow_writes,
        allow_removal: config.allow_removal,
        running: runtime.server.is_some(),
        error: runtime.error.clone(),
        executable: std::env::current_exe().ok().map(|p| p.display().to_string()),
    })
}

#[tauri::command]
pub fn mcp_status(app: AppHandle, state: tauri::State<'_, McpState>) -> Result<McpStatus, String> {
    status(&app, &state)
}

/// Changes the saved config (fields left out stay) and restarts the listener to match.
/// The token comes from the webview's `crypto.getRandomValues`.
#[tauri::command]
pub fn mcp_update(
    app: AppHandle,
    state: tauri::State<'_, McpState>,
    enabled: Option<bool>,
    port: Option<u16>,
    token: Option<String>,
    allow_writes: Option<bool>,
    allow_removal: Option<bool>,
) -> Result<McpStatus, String> {
    let mut config = load_config(&app, &state)?;
    let restart = enabled.is_some() || port.is_some() || token.is_some();
    if let Some(enabled) = enabled {
        config.enabled = enabled;
    }
    if let Some(port) = port {
        if port < 1024 {
            return Err("Use a port from 1024 to 65535.".into());
        }
        config.port = port;
    }
    if let Some(token) = token {
        if token.len() < 32 || !token.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err("Invalid token.".into());
        }
        config.token = token;
    }
    if let Some(allow_writes) = allow_writes {
        config.allow_writes = allow_writes;
    }
    if let Some(allow_removal) = allow_removal {
        config.allow_removal = allow_removal;
    }
    save_config(&app, &state, &config)?;
    // Write and removal access are read per request; only listener settings need a restart.
    if restart {
        apply(&app, &state, &config);
    }
    status(&app, &state)
}

/// The webview's MCP handler is listening for `mcp-request`.
#[tauri::command]
pub fn mcp_frontend_ready(state: tauri::State<'_, McpState>) {
    state.frontend_ready.store(true, Ordering::SeqCst);
}

/// The webview's answer to request `id`; an empty body means "no response" (202).
#[tauri::command]
pub fn mcp_respond(state: tauri::State<'_, McpState>, id: u64, body: String) {
    if let Some(tx) = state.pending.lock().ok().and_then(|mut p| p.remove(&id)) {
        let _ = tx.send(body);
    }
}

// ---------------------------------------------------------------------------
// stdio bridge
// ---------------------------------------------------------------------------

/// JSON-RPC error for a request the bridge could not deliver; None for notifications.
fn bridge_error(line: &str, message: &str) -> Option<String> {
    let request: serde_json::Value = serde_json::from_str(line).ok()?;
    let id = request.get("id")?.clone();
    Some(
        serde_json::json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32000, "message": message },
        })
        .to_string(),
    )
}

/// Sends one JSON-RPC message to the app. Ok(None) for an accepted notification.
fn forward(line: &str) -> Result<Option<String>, String> {
    let config = config_dir_without_app()
        .map(|dir| read_config(&dir.join(CONFIG_FILE)))
        .unwrap_or_default();
    if !config.enabled || config.token.is_empty() {
        return Err("The Revia MCP server is turned off. Turn it on in Revia: Settings > MCP server.".into());
    }
    let unreachable = |e: std::io::Error| format!("Revia is not running or not reachable on port {}: {e}", config.port);
    let mut stream = TcpStream::connect(("127.0.0.1", config.port)).map_err(unreachable)?;
    stream.set_read_timeout(Some(RESPONSE_TIMEOUT + Duration::from_secs(5))).ok();
    let head = format!(
        "POST {PATH} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        config.port,
        config.token,
        line.len()
    );
    stream.write_all(head.as_bytes()).map_err(unreachable)?;
    stream.write_all(line.as_bytes()).map_err(unreachable)?;
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).map_err(unreachable)?;
    let text = String::from_utf8_lossy(&raw);
    let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
    let status: u16 = head
        .split_whitespace()
        .nth(1)
        .and_then(|code| code.parse().ok())
        .unwrap_or(0);
    let chunked = head
        .lines()
        .any(|l| l.to_ascii_lowercase().starts_with("transfer-encoding:") && l.to_ascii_lowercase().contains("chunked"));
    let body = if chunked { dechunk(body) } else { body.to_owned() };
    match status {
        200 => Ok(Some(body)),
        202 => Ok(None),
        _ => Err(format!("Revia answered {status}: {}", body.trim())),
    }
}

fn dechunk(body: &str) -> String {
    let mut out = String::new();
    let mut rest = body;
    while let Some((size, after)) = rest.split_once("\r\n") {
        let Ok(size) = usize::from_str_radix(size.trim(), 16) else { break };
        if size == 0 || after.len() < size {
            break;
        }
        out.push_str(&after[..size]);
        rest = after[size..].trim_start_matches("\r\n");
    }
    out
}

/// `revia --mcp`: newline-delimited JSON-RPC on stdin/stdout, each message forwarded to
/// the running app. Requests run in parallel, so a slow tool call does not hold up a ping.
pub fn run_stdio_bridge() {
    let stdout = Arc::new(Mutex::new(std::io::stdout()));
    let stdin = std::io::stdin();
    let mut workers = Vec::new();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let line = line.trim().to_owned();
        if line.is_empty() {
            continue;
        }
        let stdout = stdout.clone();
        workers.push(std::thread::spawn(move || {
            let answer = match forward(&line) {
                Ok(answer) => answer,
                Err(message) => bridge_error(&line, &message),
            };
            if let Some(answer) = answer {
                if let Ok(mut out) = stdout.lock() {
                    let _ = writeln!(out, "{}", answer.trim());
                    let _ = out.flush();
                }
            }
        }));
    }
    for worker in workers {
        let _ = worker.join();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_tokens() {
        assert!(same("abc", "abc"));
        assert!(!same("abc", "abd"));
        assert!(!same("abc", "abcd"));
    }

    #[test]
    fn dechunks_bodies() {
        assert_eq!(dechunk("5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n"), "hello world");
    }

    #[test]
    fn errors_only_for_requests() {
        let error = bridge_error(r#"{"jsonrpc":"2.0","id":7,"method":"ping"}"#, "down").unwrap();
        assert!(error.contains("\"id\":7") && error.contains("down"));
        assert!(bridge_error(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#, "down").is_none());
    }
}
