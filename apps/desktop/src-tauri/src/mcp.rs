//! Local MCP server (ADR 0015).
//!
//! Rust only carries bytes: it listens on `127.0.0.1`, checks the request, hands the
//! JSON-RPC body to the webview (`mcp-request` event) and returns whatever the webview
//! answers through `mcp_respond`. The protocol and every tool live in TypeScript
//! (`src/lib/mcp/`). `GET /mcp` opens an SSE stream on which Rust itself pushes
//! `notifications/tools/list_changed` when the settings change the tool set.
//!
//! `revia --mcp` runs [`run_stdio_bridge`] instead of the app: it forwards
//! newline-delimited JSON-RPC from stdin to the running app's endpoint, for MCP clients
//! that can only launch a command, and relays the app's notification stream to stdout.
//! It outlives the app: while the app is closed it answers `initialize` and `tools/list`
//! from the last answers it saw, and starts the app (in the tray) when a tool is called.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

/// Launch argument that runs the stdio bridge instead of the app.
pub const BRIDGE_ARG: &str = "--mcp";
/// The app's identifier: the bridge finds `mcp.json` without Tauri.
use crate::IDENTIFIER;
const CONFIG_FILE: &str = "mcp.json";
/// The app's last `initialize` and `tools/list` results, for the bridge while the app is closed.
const CACHE_FILE: &str = "mcp-cache.json";
/// Written right before an update is installed: the bridge must not start the app meanwhile.
const HOLD_FILE: &str = "mcp-hold";
/// How long the hold file counts. The app removes it when it starts.
const HOLD: Duration = Duration::from_secs(90);
/// Debug builds default to another port, so agents set up for an installed Revia never
/// reach a dev build that happens to run alone.
#[cfg(not(debug_assertions))]
pub const DEFAULT_PORT: u16 = 41730;
#[cfg(debug_assertions)]
pub const DEFAULT_PORT: u16 = 41731;
const PATH: &str = "/mcp";
const MAX_BODY: u64 = 4 * 1024 * 1024;
/// A tool may wait for a doc to sync from the relay; give up well after that.
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(90);
/// How long a request waits for the webview to finish starting.
const READY_WAIT: Duration = Duration::from_secs(30);
/// Body of the 503 a request gets when it was not handed to the webview, so it is safe to send again.
const STARTING: &str = "Revia is still starting";
/// How long the bridge waits for the app it started before it gives up on a tool call.
const LAUNCH_WAIT: Duration = Duration::from_secs(45);
/// The bridge starts the app again at the earliest after this long, and only when the one it
/// started has ended or never answered for `LAUNCH_STUCK`.
const LAUNCH_AGAIN: Duration = Duration::from_secs(5);
const LAUNCH_STUCK: Duration = Duration::from_secs(60);
/// Windows retries a refused local connection for two seconds; the bridge does not wait for that.
const CONNECT_TIMEOUT: Duration = Duration::from_millis(500);
/// Largest image `mcp_read_image` reads (the app's own limit for picked images).
const MAX_IMAGE: u64 = 10 * 1024 * 1024;
/// An idle notification stream sends a comment this often, so either side notices a dead peer.
const KEEPALIVE: Duration = Duration::from_secs(30);
/// How long the bridge waits before reopening a notification stream that dropped.
const RECONNECT_DELAY: Duration = Duration::from_secs(3);
const LIST_CHANGED: &str = r#"{"jsonrpc":"2.0","method":"notifications/tools/list_changed"}"#;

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

/// The tool set agents get: read only, plus changes, plus removal. `tools/list` changes
/// only when this does (removal means nothing while changes are off).
fn tool_tier(config: &McpConfig) -> u8 {
    match (config.allow_writes, config.allow_removal) {
        (false, _) => 0,
        (true, false) => 1,
        (true, true) => 2,
    }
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
    /// One sender per open `GET /mcp` stream; each carries JSON-RPC notifications.
    streams: Arc<Mutex<Vec<mpsc::Sender<String>>>>,
}

impl McpState {
    pub fn new() -> Self {
        Self {
            config: Mutex::new(None),
            runtime: Mutex::new(Runtime::default()),
            pending: Arc::new(Mutex::new(HashMap::new())),
            next_id: Arc::new(AtomicU64::new(1)),
            frontend_ready: Arc::new(AtomicBool::new(false)),
            streams: Arc::new(Mutex::new(Vec::new())),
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
    // Dropping the senders ends every notification stream.
    if let Ok(mut streams) = state.streams.lock() {
        streams.clear();
    }
}

/// Sends a JSON-RPC notification to every open stream and forgets the closed ones.
fn broadcast(state: &McpState, message: &str) {
    if let Ok(mut streams) = state.streams.lock() {
        streams.retain(|tx| tx.send(message.to_owned()).is_ok());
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
                streams: state.streams.clone(),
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
    if let Ok(path) = config_file(handle) {
        let _ = std::fs::remove_file(path.with_file_name(HOLD_FILE));
    }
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
    streams: Arc<Mutex<Vec<mpsc::Sender<String>>>>,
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
    if *request.method() == tiny_http::Method::Get {
        return open_stream(&ctx.streams, request);
    }
    // No sessions: DELETE (session end) is not offered.
    if *request.method() != tiny_http::Method::Post {
        return respond(request, 405, "Method not allowed");
    }
    let waiting_since = Instant::now();
    while !ctx.frontend_ready.load(Ordering::SeqCst) {
        if waiting_since.elapsed() > READY_WAIT {
            return respond(request, 503, STARTING);
        }
        std::thread::sleep(Duration::from_millis(100));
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
    if ctx.app.emit_to("main", "mcp-request", RequestEvent { id, body: body.clone() }).is_err() {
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
        Ok(text) => respond_json(request, text),
        // The webview may have done the work already, so the agent must check before retrying.
        Err(e) => {
            let message = match e {
                RecvTimeoutError::Timeout => format!("Revia did not answer in time. {UNCERTAIN}"),
                RecvTimeoutError::Disconnected => format!("Revia was reloaded or its MCP server restarted. {UNCERTAIN}"),
            };
            match failure_answer(&body, &message) {
                Some(answer) => respond_json(request, answer),
                None => respond(request, 503, &message),
            }
        }
    }
}

fn respond_json(request: tiny_http::Request, text: String) {
    let content_type =
        tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).expect("static header");
    let _ = request.respond(tiny_http::Response::from_string(text).with_header(content_type));
}

/// Ends a message about a tool call that may have reached the app.
const UNCERTAIN: &str = "A change may or may not have been made: read the page or rows again before retrying.";

/// The JSON-RPC answer for a request that could not be completed; None for notifications.
/// A tool call gets a tool result, which agents read, instead of a protocol error, which
/// many clients report as a broken server.
fn failure_answer(body: &str, message: &str) -> Option<String> {
    let request: serde_json::Value = serde_json::from_str(body).ok()?;
    let id = request.get("id")?.clone();
    let answer = if method_of(&request) == Some("tools/call") {
        serde_json::json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": { "content": [{ "type": "text", "text": message }], "isError": true },
        })
    } else {
        serde_json::json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": message } })
    };
    Some(answer.to_string())
}

fn method_of(message: &serde_json::Value) -> Option<&str> {
    message.get("method").and_then(|m| m.as_str())
}

/// `GET /mcp`: holds the connection open as an SSE stream of server-to-client
/// notifications until the client leaves or the listener stops. Written by hand with
/// chunked encoding, because `tiny_http` buffers streamed response bodies.
fn open_stream(streams: &Mutex<Vec<mpsc::Sender<String>>>, request: tiny_http::Request) {
    if !header(&request, "Accept").is_some_and(|accept| accept.contains("text/event-stream")) {
        let _ = request.respond(text_response(406, "Accept text/event-stream"));
        return;
    }
    let (tx, rx) = mpsc::channel::<String>();
    if let Ok(mut streams) = streams.lock() {
        streams.push(tx);
    }
    let mut writer = request.into_writer();
    let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nTransfer-Encoding: chunked\r\n\r\n";
    if writer.write_all(head.as_bytes()).and_then(|()| writer.flush()).is_err() {
        return;
    }
    loop {
        let event = match rx.recv_timeout(KEEPALIVE) {
            Ok(message) => format!("event: message\ndata: {message}\n\n"),
            Err(RecvTimeoutError::Timeout) => ": keepalive\n\n".to_owned(),
            Err(RecvTimeoutError::Disconnected) => break,
        };
        // The client left; its sender goes at the next broadcast.
        if write_chunk(&mut writer, event.as_bytes()).is_err() {
            return;
        }
    }
    let _ = writer.write_all(b"0\r\n\r\n").and_then(|()| writer.flush());
}

fn write_chunk(writer: &mut impl Write, data: &[u8]) -> std::io::Result<()> {
    write!(writer, "{:x}\r\n", data.len())?;
    writer.write_all(data)?;
    writer.write_all(b"\r\n")?;
    writer.flush()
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
    let tier_before = tool_tier(&config);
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
    // Write and removal access are read per request; connected agents only need to hear
    // that their tool list changed. Only listener settings need a restart.
    if tool_tier(&config) != tier_before {
        broadcast(&state, LIST_CHANGED);
    }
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

/// The webview started loading a page: its handler is gone and will not answer what it was
/// still working on, so those requests fail now instead of at the timeout.
pub fn frontend_gone(app: &AppHandle) {
    if let Some(state) = app.try_state::<McpState>() {
        state.frontend_ready.store(false, Ordering::SeqCst);
        if let Ok(mut pending) = state.pending.lock() {
            pending.clear();
        }
    }
}

/// An update is about to be installed: bridges must not start the app until it is done.
#[tauri::command]
pub fn mcp_hold(app: AppHandle) -> Result<(), String> {
    let path = config_file(&app)?.with_file_name(HOLD_FILE);
    std::fs::write(&path, "").map_err(|e| format!("Could not write {}: {e}", path.display()))
}

/// Whether the bytes start like one of the image types pages accept.
fn is_image(bytes: &[u8]) -> bool {
    bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        || bytes.starts_with(b"\xff\xd8\xff")
        || bytes.starts_with(b"GIF8")
        || bytes.starts_with(b"BM")
        || (bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"))
        || (bytes.get(4..8) == Some(b"ftyp") && matches!(bytes.get(8..12), Some(b"avif" | b"avis")))
}

fn read_image(path: &str) -> Result<Vec<u8>, String> {
    // Network and device paths are refused: opening one can send the user's Windows
    // credentials to another computer.
    if path.starts_with("\\\\") || path.starts_with("//") {
        return Err("Network paths are not supported. Copy the image to this computer first.".into());
    }
    let path = std::path::Path::new(path);
    if !path.is_absolute() {
        return Err("Use the full path of an image file on this computer.".into());
    }
    let meta = std::fs::metadata(path).map_err(|e| format!("Could not open {}: {e}", path.display()))?;
    if !meta.is_file() {
        return Err(format!("{} is not a file.", path.display()));
    }
    if meta.len() > MAX_IMAGE {
        return Err("The image is larger than 10 MB.".into());
    }
    let bytes = std::fs::read(path).map_err(|e| format!("Could not read {}: {e}", path.display()))?;
    if !is_image(&bytes) {
        return Err("Not a supported image. Use PNG, JPEG, GIF, WebP, AVIF or BMP.".into());
    }
    Ok(bytes)
}

/// Reads an image file an agent wants on a page. Anything that is not an image is refused,
/// so this never hands over other files.
#[tauri::command(async)]
pub fn mcp_read_image(path: String) -> Result<tauri::ipc::Response, String> {
    read_image(&path).map(tauri::ipc::Response::new)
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

/// Protocol versions the bridge may agree to while the app is closed; the same list as
/// `PROTOCOL_VERSIONS` in `src/lib/mcp/protocol.ts`.
const PROTOCOL_VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

/// Why the bridge got no answer from the app.
#[derive(Debug)]
enum Failure {
    /// The MCP server is turned off in the settings.
    Off,
    /// The request was not handled: nothing listens, or the app is still starting.
    NotRunning,
    /// The connection broke after the request was sent, so it may have been handled.
    Lost(String),
    /// The app refused the request.
    Refused(String),
}

impl Failure {
    fn message(&self) -> String {
        match self {
            Failure::Off => "The Revia MCP server is turned off. Ask the user to turn it on in Revia: Settings > AI agents.".into(),
            Failure::NotRunning => "Revia is not running and could not be started. Ask the user to open Revia, then try again.".into(),
            Failure::Lost(e) => format!("The connection to Revia broke ({e}). {UNCERTAIN}"),
            Failure::Refused(e) => format!("Revia refused the request: {e}"),
        }
    }
}

/// The app's MCP config as the bridge reads it, or `Off`.
fn bridge_config() -> Result<McpConfig, Failure> {
    let config = config_dir_without_app()
        .map(|dir| read_config(&dir.join(CONFIG_FILE)))
        .unwrap_or_default();
    if !config.enabled || config.token.is_empty() {
        return Err(Failure::Off);
    }
    Ok(config)
}

fn connect(port: u16) -> std::io::Result<TcpStream> {
    TcpStream::connect_timeout(&std::net::SocketAddr::from(([127, 0, 0, 1], port)), CONNECT_TIMEOUT)
}

/// Sends one JSON-RPC message to the app. Ok(None) for an accepted notification.
fn forward(config: &McpConfig, line: &str) -> Result<Option<String>, Failure> {
    let lost = |e: std::io::Error| Failure::Lost(e.to_string());
    let mut stream = connect(config.port).map_err(|_| Failure::NotRunning)?;
    stream.set_read_timeout(Some(READY_WAIT + RESPONSE_TIMEOUT + Duration::from_secs(5))).ok();
    let head = format!(
        "POST {PATH} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        config.port,
        config.token,
        line.len()
    );
    stream.write_all(head.as_bytes()).map_err(lost)?;
    stream.write_all(line.as_bytes()).map_err(lost)?;
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).map_err(lost)?;
    let Some((status, body)) = parse_response(&raw) else {
        return Err(Failure::Lost("no complete answer".into()));
    };
    match status {
        200 => Ok(Some(body)),
        202 => Ok(None),
        503 if body.trim() == STARTING => Err(Failure::NotRunning),
        401 => Err(Failure::Refused("the access token does not match. Restart Revia.".into())),
        _ => Err(Failure::Refused(format!("{status} {}", body.trim()))),
    }
}

/// Status and body of a complete HTTP response. None when it was cut short.
fn parse_response(raw: &[u8]) -> Option<(u16, String)> {
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n")?;
    let head = String::from_utf8_lossy(&raw[..split]).to_ascii_lowercase();
    let body = &raw[split + 4..];
    let status = head.split_whitespace().nth(1)?.parse().ok()?;
    let field = |name: &str| head.lines().find_map(|line| line.strip_prefix(name).map(str::trim).map(str::to_owned));
    let body = if field("transfer-encoding:").is_some_and(|value| value.contains("chunked")) {
        dechunk(body)?
    } else {
        match field("content-length:").and_then(|value| value.parse::<usize>().ok()) {
            Some(length) => body.get(..length)?.to_vec(),
            None => body.to_vec(),
        }
    };
    Some((status, String::from_utf8_lossy(&body).into_owned()))
}

/// Joins a chunked body. Works on bytes: a chunk may end in the middle of a character.
/// None when the last chunk is missing.
fn dechunk(mut rest: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let end = rest.windows(2).position(|w| w == b"\r\n")?;
        let size = usize::from_str_radix(std::str::from_utf8(&rest[..end]).ok()?.trim(), 16).ok()?;
        if size == 0 {
            return Some(out);
        }
        let start = end + 2;
        out.extend_from_slice(rest.get(start..start.checked_add(size)?)?);
        rest = rest.get(start + size + 2..)?;
    }
}

/// The app's last answers, kept so agents see Revia's tools while it is closed.
#[derive(Serialize, Deserialize, Default)]
struct BridgeCache {
    #[serde(default)]
    initialize: Option<serde_json::Value>,
    #[serde(default)]
    tools: Option<serde_json::Value>,
}

fn read_cache() -> BridgeCache {
    config_dir_without_app()
        .and_then(|dir| std::fs::read_to_string(dir.join(CACHE_FILE)).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Remembers the result of an `initialize` or `tools/list` the app answered.
fn remember(method: &str, answer: &str) {
    if method != "initialize" && method != "tools/list" {
        return;
    }
    let Some(result) = serde_json::from_str::<serde_json::Value>(answer)
        .ok()
        .and_then(|mut value| value.get_mut("result").map(serde_json::Value::take))
    else {
        return;
    };
    let mut cache = read_cache();
    let slot = if method == "initialize" { &mut cache.initialize } else { &mut cache.tools };
    if slot.as_ref() == Some(&result) {
        return;
    }
    *slot = Some(result);
    if let (Some(dir), Ok(text)) = (config_dir_without_app(), serde_json::to_string(&cache)) {
        // Several bridges may write at once; a rename keeps every version readable.
        let temporary = dir.join(format!("{CACHE_FILE}.{}", std::process::id()));
        if std::fs::write(&temporary, text).is_ok() && std::fs::rename(&temporary, dir.join(CACHE_FILE)).is_err() {
            let _ = std::fs::remove_file(&temporary);
        }
    }
}

/// The answer to a request the bridge can handle while the app is closed or its server is
/// off, so the client keeps the connection. None when only the app can answer.
fn offline_answer(request: &serde_json::Value, cache: &BridgeCache, off: bool) -> Option<String> {
    let id = request.get("id")?;
    let result = match method_of(request)? {
        "initialize" => {
            let requested = request.pointer("/params/protocolVersion").and_then(|v| v.as_str());
            let version = PROTOCOL_VERSIONS
                .into_iter()
                .find(|version| Some(*version) == requested)
                .unwrap_or(PROTOCOL_VERSIONS[0]);
            let mut result = cache.initialize.clone().filter(serde_json::Value::is_object).unwrap_or_else(|| {
                serde_json::json!({
                    "capabilities": { "tools": { "listChanged": true } },
                    "serverInfo": { "name": "revia", "version": env!("CARGO_PKG_VERSION") },
                })
            });
            result["protocolVersion"] = version.into();
            result
        }
        "ping" => serde_json::json!({}),
        "tools/list" if off => serde_json::json!({ "tools": [] }),
        "tools/list" => cache.tools.clone()?,
        _ => return None,
    };
    Some(serde_json::json!({ "jsonrpc": "2.0", "id": id, "result": result }).to_string())
}

/// Whether an update is being installed right now.
fn on_hold() -> bool {
    config_dir_without_app()
        .and_then(|dir| std::fs::metadata(dir.join(HOLD_FILE)).ok())
        .and_then(|meta| meta.modified().ok())
        .is_some_and(|at| at.elapsed().map_or(true, |age| age < HOLD))
}

/// The app process a bridge started, and when.
type Launch = (Instant, std::process::Child);

/// Starts the app in the tray unless one is on its way, and never during an update.
/// Starting it twice is harmless: the second instance hands over to the first.
fn launch_app(last: &Mutex<Option<Launch>>) {
    let Ok(mut last) = last.lock() else { return };
    if let Some((at, child)) = last.as_mut() {
        let ended = !matches!(child.try_wait(), Ok(None));
        if at.elapsed() < if ended { LAUNCH_AGAIN } else { LAUNCH_STUCK } {
            return;
        }
    }
    if on_hold() {
        return;
    }
    match spawn_app() {
        Ok(child) => *last = Some((Instant::now(), child)),
        Err(e) => eprintln!("Could not start Revia: {e}"),
    }
}

fn spawn_app() -> std::io::Result<std::process::Child> {
    use std::process::{Command, Stdio};
    let executable = std::env::current_exe()?;
    let command = || {
        let mut command = Command::new(&executable);
        command.arg(crate::HIDDEN_ARG).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        if let Some(dir) = executable.parent() {
            command.current_dir(dir);
        }
        command
    };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
        keep_stdio_private();
        let flags = DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP;
        // Outside the client's job object if it allows that, so the app outlives the client.
        command()
            .creation_flags(flags | CREATE_BREAKAWAY_FROM_JOB)
            .spawn()
            .or_else(|_| command().creation_flags(flags).spawn())
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::process::CommandExt;
        command().process_group(0).spawn()
    }
}

/// Keeps the app from inheriting the bridge's pipes: the client would otherwise wait for
/// the app to close them after the bridge has ended.
#[cfg(windows)]
fn keep_stdio_private() {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Foundation::{HANDLE, HANDLE_FLAG_INHERIT, HANDLE_FLAGS, SetHandleInformation};
    for handle in [
        std::io::stdin().as_raw_handle(),
        std::io::stdout().as_raw_handle(),
        std::io::stderr().as_raw_handle(),
    ] {
        // SAFETY: only changes a flag on this process's own standard handles.
        unsafe {
            let _ = SetHandleInformation(HANDLE(handle), HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0));
        }
    }
}

/// What the threads of one bridge process share.
#[derive(Default)]
struct Bridge {
    last_launch: Mutex<Option<Launch>>,
    /// The client has answers from the cache, so it must hear about the real tools later.
    served_offline: AtomicBool,
}

impl Bridge {
    /// Answers one message from the client. None for notifications.
    fn answer(&self, line: &str) -> Option<String> {
        let message = serde_json::from_str::<serde_json::Value>(line).unwrap_or_default();
        let method = method_of(&message).unwrap_or("");
        let since = Instant::now();
        loop {
            let failure = match bridge_config().and_then(|config| forward(&config, line)) {
                Ok(answer) => {
                    if let Some(answer) = &answer {
                        remember(method, answer);
                    }
                    return answer;
                }
                Err(failure) => failure,
            };
            if matches!(failure, Failure::Off | Failure::NotRunning) {
                if let Some(answer) = offline_answer(&message, &read_cache(), matches!(failure, Failure::Off)) {
                    self.served_offline.store(true, Ordering::SeqCst);
                    return Some(answer);
                }
            }
            let is_request = message.get("id").is_some();
            if !matches!(failure, Failure::NotRunning) || !is_request || since.elapsed() > LAUNCH_WAIT {
                return failure_answer(line, &failure.message());
            }
            launch_app(&self.last_launch);
            std::thread::sleep(Duration::from_millis(300));
        }
    }
}

/// Removes every complete SSE event from `pending` and returns their data fields;
/// comments and events without data yield nothing.
fn take_events(pending: &mut String) -> Vec<String> {
    let mut events = Vec::new();
    while let Some(end) = pending.find("\n\n") {
        let event: String = pending.drain(..end + 2).collect();
        let data: Vec<&str> = event
            .lines()
            .filter_map(|line| line.strip_prefix("data:"))
            .map(|data| data.strip_prefix(' ').unwrap_or(data))
            .collect();
        if !data.is_empty() {
            events.push(data.join("\n"));
        }
    }
    events
}

/// Opens the app's notification stream and passes each event's data to `on_event` until
/// the stream ends or fails.
fn follow_stream(config: &McpConfig, on_open: &mut dyn FnMut(), on_event: &mut dyn FnMut(&str)) -> Result<(), String> {
    let io = |e: std::io::Error| e.to_string();
    let mut stream = connect(config.port).map_err(io)?;
    // Keepalives arrive every KEEPALIVE; a longer silence means the app is gone.
    stream.set_read_timeout(Some(KEEPALIVE * 2 + Duration::from_secs(10))).ok();
    let head = format!(
        "GET {PATH} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\nAccept: text/event-stream\r\n\r\n",
        config.port, config.token
    );
    stream.write_all(head.as_bytes()).map_err(io)?;
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).map_err(io)?;
    let status = line.split_whitespace().nth(1).unwrap_or("").to_owned();
    let mut chunked = false;
    loop {
        line.clear();
        if reader.read_line(&mut line).map_err(io)? == 0 {
            return Err("Stream closed".into());
        }
        let header = line.trim().to_ascii_lowercase();
        if header.is_empty() {
            break;
        }
        chunked |= header.starts_with("transfer-encoding:") && header.contains("chunked");
    }
    if status != "200" || !chunked {
        return Err(format!("Revia answered {status} to the notification stream"));
    }
    on_open();
    let mut pending = String::new();
    loop {
        line.clear();
        if reader.read_line(&mut line).map_err(io)? == 0 {
            return Err("Stream closed".into());
        }
        let size = usize::from_str_radix(line.trim(), 16).map_err(|e| e.to_string())?;
        if size == 0 {
            return Ok(());
        }
        let mut chunk = vec![0; size + 2];
        reader.read_exact(&mut chunk).map_err(io)?;
        pending.push_str(&String::from_utf8_lossy(&chunk[..size]));
        for data in take_events(&mut pending) {
            on_event(&data);
        }
    }
}

fn write_line(stdout: &Mutex<std::io::Stdout>, text: &str) {
    if let Ok(mut out) = stdout.lock() {
        let _ = writeln!(out, "{}", text.trim());
        let _ = out.flush();
    }
}

/// Relays the app's notifications to stdout for as long as the bridge runs, reopening
/// the stream when it drops (the app restarted, or the server was turned off and on).
/// A notification may have been missed meanwhile, so every reopen announces a change.
/// So does the first one when the client was answered from the cache before.
fn relay_notifications(stdout: &Mutex<std::io::Stdout>, bridge: &Bridge) {
    let mut opened_before = false;
    loop {
        if let Ok(config) = bridge_config() {
            let _ = follow_stream(
                &config,
                &mut || {
                    if bridge.served_offline.swap(false, Ordering::SeqCst) || opened_before {
                        write_line(stdout, LIST_CHANGED);
                    }
                    opened_before = true;
                },
                &mut |data| write_line(stdout, data),
            );
        }
        std::thread::sleep(RECONNECT_DELAY);
    }
}

fn is_notification(line: &str, method: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(line)
        .ok()
        .is_some_and(|message| message.get("id").is_none() && message.get("method").and_then(|m| m.as_str()) == Some(method))
}

/// `revia --mcp`: newline-delimited JSON-RPC on stdin/stdout, each message forwarded to
/// the running app. Requests run in parallel, so a slow tool call does not hold up a ping.
pub fn run_stdio_bridge() {
    let stdout = Arc::new(Mutex::new(std::io::stdout()));
    let stdin = std::io::stdin();
    let bridge = Arc::new(Bridge::default());
    let mut workers: Vec<std::thread::JoinHandle<()>> = Vec::new();
    let mut relaying = false;
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let line = line.trim().to_owned();
        if line.is_empty() {
            continue;
        }
        // Notifications may flow once the client has finished initializing. The relay
        // thread is not joined: it ends with the process when stdin closes.
        if !relaying && is_notification(&line, "notifications/initialized") {
            relaying = true;
            let (stdout, bridge) = (stdout.clone(), bridge.clone());
            std::thread::spawn(move || relay_notifications(&stdout, &bridge));
        }
        let (stdout, bridge) = (stdout.clone(), bridge.clone());
        workers.retain(|worker| !worker.is_finished());
        workers.push(std::thread::spawn(move || {
            if let Some(answer) = bridge.answer(&line) {
                write_line(&stdout, &answer);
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
        assert_eq!(dechunk(b"5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n").unwrap(), b"hello world");
        assert!(dechunk(b"5\r\nhel").is_none());
        // A chunk may end inside a character ("\u{15f}" is two bytes).
        let raw = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n1\r\n\xc5\r\n1\r\n\x9f\r\n0\r\n\r\n";
        assert_eq!(parse_response(raw), Some((200, "\u{15f}".to_owned())));
    }

    /// `tiny_http` switches to chunked encoding for long bodies.
    #[test]
    fn forwards_long_answers_unharmed() {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let long = format!("x{}", "\u{15f}\u{131}\u{11f}".repeat(40_000));
        let body = long.clone();
        std::thread::spawn(move || respond_json(server.recv().unwrap(), body));
        let config = McpConfig { enabled: true, port, token: "t".into(), ..McpConfig::default() };
        assert_eq!(forward(&config, "{}").unwrap(), Some(long));
        assert!(matches!(forward(&McpConfig { port: 1, ..config }, "{}"), Err(Failure::NotRunning)));
    }

    #[test]
    fn answers_while_the_app_is_closed() {
        let request = |text: &str| serde_json::from_str::<serde_json::Value>(text).unwrap();
        let answer = |text: &str, cache: &BridgeCache, off| {
            offline_answer(&request(text), cache, off).map(|answer| request(&answer))
        };
        let empty = BridgeCache::default();
        let init = r#"{"id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}"#;
        let result = answer(init, &empty, false).unwrap();
        assert_eq!(result["result"]["protocolVersion"], "2025-06-18");
        assert_eq!(result["result"]["capabilities"]["tools"]["listChanged"], true);
        // Without a cache only the app knows the tools; with the server off there are none.
        let list = r#"{"id":2,"method":"tools/list"}"#;
        assert!(answer(list, &empty, false).is_none());
        assert_eq!(answer(list, &empty, true).unwrap()["result"]["tools"], serde_json::json!([]));
        let cache = BridgeCache { tools: Some(serde_json::json!({ "tools": [{ "name": "a" }] })), ..empty };
        assert_eq!(answer(list, &cache, false).unwrap()["result"]["tools"][0]["name"], "a");
        assert!(answer(r#"{"id":3,"method":"tools/call"}"#, &cache, false).is_none());
        assert!(answer(r#"{"method":"ping"}"#, &cache, false).is_none());
    }

    #[test]
    fn reads_only_images() {
        let dir = std::env::temp_dir().join(format!("revia-mcp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let write = |name: &str, bytes: &[u8]| {
            let path = dir.join(name);
            std::fs::write(&path, bytes).unwrap();
            path.display().to_string()
        };
        assert!(read_image(&write("a.png", b"\x89PNG\r\n\x1a\nrest")).is_ok());
        assert!(read_image(&write("b.png", b"secret text")).is_err());
        assert!(read_image("a.png").is_err());
        assert!(read_image("\\\\server\\share\\a.png").is_err());
        assert!(read_image("//server/share/a.png").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn splits_sse_events() {
        let mut pending = ": keepalive\n\nevent: message\ndata: {\"a\":1}\n\ndata: par".to_owned();
        assert_eq!(take_events(&mut pending), vec![r#"{"a":1}"#.to_owned()]);
        assert_eq!(pending, "data: par");
        pending.push_str("tial\n\n");
        assert_eq!(take_events(&mut pending), vec!["partial".to_owned()]);
        assert!(pending.is_empty());
    }

    #[test]
    fn tiers_follow_effective_access() {
        let tier = |allow_writes, allow_removal| {
            tool_tier(&McpConfig { allow_writes, allow_removal, ..McpConfig::default() })
        };
        assert_eq!(tier(false, false), tier(false, true));
        assert_ne!(tier(true, false), tier(true, true));
        assert_ne!(tier(false, false), tier(true, false));
    }

    #[test]
    fn spots_the_initialized_notification() {
        assert!(is_notification(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#, "notifications/initialized"));
        assert!(!is_notification(r#"{"jsonrpc":"2.0","id":1,"method":"notifications/initialized"}"#, "notifications/initialized"));
        assert!(!is_notification("not json", "notifications/initialized"));
    }

    #[test]
    fn streams_notifications_over_sse() {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let streams: Arc<Mutex<Vec<mpsc::Sender<String>>>> = Arc::default();
        let server_streams = streams.clone();
        std::thread::spawn(move || {
            for request in server.incoming_requests() {
                let streams = server_streams.clone();
                std::thread::spawn(move || open_stream(&streams, request));
            }
        });
        let config = McpConfig { enabled: true, port, token: "t".into(), ..McpConfig::default() };
        let (opened_tx, opened_rx) = mpsc::channel();
        let (event_tx, event_rx) = mpsc::channel();
        let client = std::thread::spawn(move || {
            follow_stream(&config, &mut || opened_tx.send(()).unwrap(), &mut |data| {
                event_tx.send(data.to_owned()).unwrap()
            })
        });
        opened_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        let state = McpState::new();
        *state.streams.lock().unwrap() = std::mem::take(&mut *streams.lock().unwrap());
        broadcast(&state, LIST_CHANGED);
        assert_eq!(event_rx.recv_timeout(Duration::from_secs(5)).unwrap(), LIST_CHANGED);
        // Stopping the listener ends the stream cleanly.
        state.streams.lock().unwrap().clear();
        assert_eq!(client.join().unwrap(), Ok(()));
    }

    #[test]
    fn failures_answer_only_requests() {
        let error = failure_answer(r#"{"jsonrpc":"2.0","id":7,"method":"ping"}"#, "down").unwrap();
        assert!(error.contains("\"id\":7") && error.contains("\"error\"") && error.contains("down"));
        let tool = failure_answer(r#"{"jsonrpc":"2.0","id":8,"method":"tools/call"}"#, "down").unwrap();
        assert!(tool.contains("\"isError\":true") && tool.contains("down"));
        assert!(failure_answer(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#, "down").is_none());
    }
}
