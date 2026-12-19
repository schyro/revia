//! Receives `revia://` links (team invites and page links) from the OS and hands them to
//! the frontend.
//!
//! Rust only queues the raw link and tells the webview one arrived; the frontend parses
//! and validates it. It asks the user before joining anything, and a page link only opens
//! pages that are already on this device. Nothing here touches the network or the sign-in
//! state.

use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_deep_link::DeepLinkExt;

/// Event telling the frontend that `invite_take` has links waiting.
const INVITE_EVENT: &str = "invite-link";
/// Longer links are not invites this app makes; drop them instead of passing them on.
const MAX_LINK_LEN: usize = 2048;
/// A burst of links (a script opening many) keeps only the latest few.
const MAX_PENDING: usize = 4;

#[derive(Default)]
pub struct InviteState(Mutex<Vec<String>>);

fn queue(app: &AppHandle, links: impl IntoIterator<Item = String>) {
    let state = app.state::<InviteState>();
    let mut pending = state.0.lock().unwrap();
    let before = pending.len();
    for link in links {
        if link.len() <= MAX_LINK_LEN && link.starts_with("revia://") {
            pending.push(link);
        }
    }
    let excess = pending.len().saturating_sub(MAX_PENDING);
    pending.drain(..excess);
    let added = pending.len() > before || excess > 0;
    drop(pending);
    if added {
        let _ = app.emit(INVITE_EVENT, ());
    }
}

/// Registers the handlers. Links that started the app are queued for the frontend's
/// first `invite_take`; later ones (forwarded by the single-instance plugin) emit an event.
pub fn init(app: &tauri::App) {
    app.manage(InviteState::default());
    let handle = app.handle().clone();
    // Installers register the scheme. A dev build registers it for its own executable only
    // when REVIA_DEV_DEEP_LINK=1, since that takes `revia://` links away from an installed
    // Revia until it is reinstalled.
    #[cfg(all(debug_assertions, any(windows, target_os = "linux")))]
    if std::env::var_os("REVIA_DEV_DEEP_LINK").is_some_and(|value| value == "1") {
        let _ = app.deep_link().register_all();
    }
    if let Ok(Some(urls)) = app.deep_link().get_current() {
        queue(&handle, urls.into_iter().map(|url| url.to_string()));
    }
    app.deep_link().on_open_url(move |event| {
        queue(&handle, event.urls().into_iter().map(|url| url.to_string()));
    });
}

/// Returns and clears the links received so far.
#[tauri::command]
pub fn invite_take(state: State<'_, InviteState>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}
