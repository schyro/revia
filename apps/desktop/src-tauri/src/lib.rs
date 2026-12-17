mod export;
mod github;
mod invite;
mod mcp;
mod search;
mod store;

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

#[cfg(desktop)]
use tauri::menu::MenuItem;
use tauri::{AppHandle, Manager};
use tauri_plugin_window_state::StateFlags;

/// Launch argument the autostart entry passes, so a login start stays in the tray.
const HIDDEN_ARG: &str = "--hidden";

/// How long startup waits for `app_ready` before showing the window anyway, so a
/// frontend that fails to load still leaves the user a window to look at.
const READY_TIMEOUT: Duration = Duration::from_secs(3);

/// Set once the window has been shown at startup. Later `app_ready` calls (a dev reload)
/// must not bring back a window the user has since closed to the tray.
static STARTUP_SHOWN: AtomicBool = AtomicBool::new(false);

/// Brings the main window back from the tray, the taskbar or behind other windows.
fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Shows the window for the first time, unless this is a start at login (which stays in
/// the tray). Runs once per process.
fn show_at_startup(app: &AppHandle) {
    if STARTUP_SHOWN.swap(true, Ordering::SeqCst) {
        return;
    }
    if !std::env::args().any(|arg| arg == HIDDEN_ARG) {
        show_main(app);
    }
}

/// Called by the frontend once its first frame is painted. The window is created hidden
/// and shown only now: showing it earlier lets WebView2's default white background
/// through before the page has drawn the theme.
#[tauri::command]
fn app_ready(app: AppHandle) {
    show_at_startup(&app);
}

#[cfg(desktop)]
struct TrayMenu {
    open: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
}

#[tauri::command]
fn set_tray_labels(app: AppHandle, open_label: String, quit_label: String) -> Result<(), String> {
    #[cfg(desktop)]
    if let Some(menu) = app.try_state::<TrayMenu>() {
        menu.open
            .set_text(open_label)
            .map_err(|error| error.to_string())?;
        menu.quit
            .set_text(quit_label)
            .map_err(|error| error.to_string())?;
    }
    #[cfg(not(desktop))]
    let _ = (app, open_label, quit_label);
    Ok(())
}

/// The tray icon: a left click opens the window, the menu offers Open and Quit. Closing
/// the window can hide it here (a per-device setting), so Quit is the way out.
#[cfg(desktop)]
fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::Menu;
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let open = MenuItem::with_id(app, "open", "Open Revia", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Revia")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    app.manage(TrayMenu { open, quit });
    Ok(())
}

/// Runs `revia --mcp` (the MCP stdio bridge) instead of the app. Returns false when the
/// process was not started for the bridge.
pub fn run_mcp_bridge_if_requested() -> bool {
    if !std::env::args().any(|arg| arg == mcp::BRIDGE_ARG) {
        return false;
    }
    mcp::run_stdio_bridge();
    true
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let system_locale = serde_json::to_string(&sys_locale::get_locale())
        .unwrap_or_else(|_| "null".to_owned());
    tauri::Builder::default()
        // Must be registered first. Two processes sharing revia.db could lose data
        // when one compacts, so a second launch focuses the running window instead.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        // After single-instance: a second launch with a `revia://` link reaches this one.
        .plugin(tauri_plugin_deep_link::init())
        .append_invoke_initialization_script(format!(
            "\nwindow.__REVIA_SYSTEM_LOCALE__ = {system_locale};"
        ))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        // Restores size, position and maximized state. The window is created hidden
        // (tauri.conf.json) and `setup` shows it once the state is applied. Visibility
        // is not restored: quitting from the tray would save it as hidden for good.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() - StateFlags::VISIBLE)
                .build(),
        )
        .manage(github::AuthState::new())
        .manage(mcp::McpState::new())
        .setup(|app| {
            // Release builds get `plugins.updater` (public key, endpoint) from CI through
            // `tauri build --config`; local builds have none, so they skip the updater.
            #[cfg(desktop)]
            if app.config().plugins.0.contains_key("updater") {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            #[cfg(desktop)]
            {
                app.handle().plugin(tauri_plugin_autostart::init(
                    tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                    Some(vec![HIDDEN_ARG]),
                ))?;
                build_tray(app)?;
            }
            store::init(app)?;
            invite::init(app);
            mcp::init(app);
            // The frontend shows the window through `app_ready` after its first paint.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(READY_TIMEOUT);
                let app = handle.clone();
                let _ = handle.run_on_main_thread(move || show_at_startup(&app));
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_ready,
            set_tray_labels,
            store::store_load,
            store::store_append,
            store::store_replace,
            search::index_put,
            search::index_remove,
            search::index_search,
            search::index_page_ids,
            github::auth_status,
            github::auth_start,
            github::auth_wait,
            github::auth_cancel,
            github::auth_sign_out,
            github::github_get,
            github::relay_config,
            github::relay_check,
            github::relay_connect,
            github::relay_ticket,
            export::save_file,
            invite::invite_take,
            mcp::mcp_status,
            mcp::mcp_update,
            mcp::mcp_frontend_ready,
            mcp::mcp_respond
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
