mod export;
mod github;
mod invite;
mod logging;
mod mcp;
mod raw_body;
mod search;
mod snap;
mod store;

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

#[cfg(desktop)]
use tauri::menu::{CheckMenuItem, MenuItem};
use tauri::{AppHandle, Manager};
use tauri_plugin_window_state::StateFlags;

/// The identifier in `tauri.conf.json`, used by release builds.
#[cfg(not(debug_assertions))]
pub(crate) const IDENTIFIER: &str = "io.github.schyro.revia";
/// Debug builds (`tauri dev`) run as a separate app, "Revia Dev", so they start next to an
/// installed Revia instead of handing over to it through the single-instance lock, and keep
/// their own data dir, keychain entry, start-at-login entry and MCP port.
#[cfg(debug_assertions)]
pub(crate) const IDENTIFIER: &str = "io.github.schyro.revia.dev";
#[cfg(debug_assertions)]
const DEV_NAME: &str = "Revia Dev";

/// Launch argument the autostart entry and the MCP bridge pass, so the app starts in the tray.
pub(crate) const HIDDEN_ARG: &str = "--hidden";

/// How long startup waits for `app_ready` before showing the window anyway, so a
/// frontend that fails to load still leaves the user a window to look at.
const READY_TIMEOUT: Duration = Duration::from_secs(3);

/// Set once the window has been shown at startup. Later `app_ready` calls (a dev reload)
/// must not bring back a window the user has since closed to the tray.
static STARTUP_SHOWN: AtomicBool = AtomicBool::new(false);

/// Event asking the frontend to save pending local writes before the tray's Quit exits.
/// The frontend answers with `quit_now`.
#[cfg(desktop)]
const QUIT_REQUESTED_EVENT: &str = "quit-requested";

/// How long the tray's Quit waits for `quit_now` before exiting anyway. A little longer
/// than the frontend's own flush limit (`EXIT_FLUSH_TIMEOUT_MS` in `desktop.ts`).
#[cfg(desktop)]
const QUIT_TIMEOUT: Duration = Duration::from_millis(2500);

/// Set once Quit has been requested, so a second click does not start another wait.
#[cfg(desktop)]
static QUIT_REQUESTED: AtomicBool = AtomicBool::new(false);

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

/// Brings the window back, for a click on a notification.
#[tauri::command]
fn show_window(app: AppHandle) {
    show_main(&app);
}

/// Called by the frontend once pending writes are saved after `quit-requested`.
#[tauri::command]
fn quit_now(app: AppHandle) {
    app.exit(0);
}

/// The tray's Quit: lets the frontend save pending local writes first, and exits after
/// `QUIT_TIMEOUT` even if it never answers. Does not block the menu's (main) thread.
#[cfg(desktop)]
fn request_quit(app: &AppHandle) {
    use tauri::Emitter;
    if QUIT_REQUESTED.swap(true, Ordering::SeqCst) {
        return;
    }
    if app.emit(QUIT_REQUESTED_EVENT, ()).is_err() {
        app.exit(0);
        return;
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(QUIT_TIMEOUT);
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || app.exit(0));
    });
}

/// Labels of the tray menu, sent by the frontend in the user's language.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrayLabels {
    open: String,
    new_page: String,
    search: String,
    launch_at_login: String,
    check_updates: String,
    quit: String,
}

#[cfg(desktop)]
struct TrayMenu {
    open: MenuItem<tauri::Wry>,
    new_page: MenuItem<tauri::Wry>,
    search: MenuItem<tauri::Wry>,
    launch_at_login: CheckMenuItem<tauri::Wry>,
    /// Only in builds that have the updater configured.
    check_updates: Option<MenuItem<tauri::Wry>>,
    quit: MenuItem<tauri::Wry>,
}

/// Event the frontend listens to for tray menu items it handles: "new-page", "search"
/// and "check-updates".
const TRAY_ACTION_EVENT: &str = "tray-action";

#[tauri::command]
fn set_tray_labels(app: AppHandle, labels: TrayLabels) -> Result<(), String> {
    #[cfg(desktop)]
    if let Some(menu) = app.try_state::<TrayMenu>() {
        let set = |item: &MenuItem<tauri::Wry>, text: &str| item.set_text(text).map_err(|error| error.to_string());
        set(&menu.open, &labels.open)?;
        set(&menu.new_page, &labels.new_page)?;
        set(&menu.search, &labels.search)?;
        menu.launch_at_login
            .set_text(&labels.launch_at_login)
            .map_err(|error| error.to_string())?;
        if let Some(item) = &menu.check_updates {
            set(item, &labels.check_updates)?;
        }
        set(&menu.quit, &labels.quit)?;
    }
    #[cfg(not(desktop))]
    let _ = (app, labels);
    Ok(())
}

/// Sets the tray icon's hover text, for example with the unread inbox count.
#[tauri::command]
fn set_tray_tooltip(app: AppHandle, text: String) -> Result<(), String> {
    // Tells the two tray icons apart while an installed Revia runs too.
    #[cfg(debug_assertions)]
    let text = text.replacen("Revia", DEV_NAME, 1);
    #[cfg(desktop)]
    if let Some(tray) = app.tray_by_id("main") {
        tray.set_tooltip(Some(text)).map_err(|error| error.to_string())?;
    }
    #[cfg(not(desktop))]
    let _ = (app, text);
    Ok(())
}

/// Reads the start-at-login state from the OS into the tray's check item. The frontend
/// calls this after changing the setting in its own settings page.
#[tauri::command]
fn refresh_tray(app: AppHandle) {
    #[cfg(desktop)]
    sync_launch_at_login(&app);
    #[cfg(not(desktop))]
    let _ = app;
}

#[cfg(desktop)]
fn sync_launch_at_login(app: &AppHandle) {
    use tauri_plugin_autostart::ManagerExt;
    if let (Some(menu), Ok(enabled)) = (app.try_state::<TrayMenu>(), app.autolaunch().is_enabled()) {
        let _ = menu.launch_at_login.set_checked(enabled);
    }
}

/// Flips start at login from the tray. The menu has already toggled the check mark, so
/// it is set again from the OS state afterwards, also when the change failed.
#[cfg(desktop)]
fn toggle_launch_at_login(app: &AppHandle) {
    use tauri_plugin_autostart::ManagerExt;
    let launcher = app.autolaunch();
    let result = match launcher.is_enabled() {
        Ok(true) => launcher.disable(),
        Ok(false) => launcher.enable(),
        Err(error) => Err(error),
    };
    if let Err(error) = result {
        eprintln!("Could not change the start at login setting: {error}");
    }
    sync_launch_at_login(app);
}

/// Shows the window and hands a menu action to the frontend.
#[cfg(desktop)]
fn tray_action(app: &AppHandle, action: &str) {
    use tauri::Emitter;
    show_main(app);
    let _ = app.emit(TRAY_ACTION_EVENT, action);
}

/// The tray icon: a left click opens the window; the menu offers Open, New page, Search,
/// start at login, an update check and Quit. Closing the window can hide it here (a
/// per-device setting), so the tray is where the app rests and Quit is the way out.
#[cfg(desktop)]
fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use tauri_plugin_autostart::ManagerExt;

    let open = MenuItem::with_id(app, "open", "Open Revia", true, None::<&str>)?;
    let new_page = MenuItem::with_id(app, "new-page", "New page", true, None::<&str>)?;
    let search = MenuItem::with_id(app, "search", "Search…", true, None::<&str>)?;
    let launch_at_login = CheckMenuItem::with_id(
        app,
        "launch-at-login",
        "Launch Revia at startup",
        true,
        app.autolaunch().is_enabled().unwrap_or(false),
        None::<&str>,
    )?;
    let check_updates = if app.config().plugins.0.contains_key("updater") {
        Some(MenuItem::with_id(app, "check-updates", "Check for updates", true, None::<&str>)?)
    } else {
        None
    };
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let first_separator = PredefinedMenuItem::separator(app)?;
    let second_separator = PredefinedMenuItem::separator(app)?;

    let mut items: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> =
        vec![&open, &new_page, &search, &first_separator, &launch_at_login];
    if let Some(item) = &check_updates {
        items.push(item);
    }
    items.push(&second_separator);
    items.push(&quit);
    let menu = Menu::with_items(app, &items)?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip(app.package_info().name.clone())
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "new-page" => tray_action(app, "new-page"),
            "search" => tray_action(app, "search"),
            "check-updates" => tray_action(app, "check-updates"),
            "launch-at-login" => toggle_launch_at_login(app),
            "quit" => request_quit(app),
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
    app.manage(TrayMenu {
        open,
        new_page,
        search,
        launch_at_login,
        check_updates,
        quit,
    });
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
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    #[cfg(debug_assertions)]
    {
        // Plugins and paths read these at runtime: the single-instance lock and the data
        // dirs use the identifier, the start-at-login entry uses the name.
        context.config_mut().identifier = IDENTIFIER.to_owned();
        context.config_mut().product_name = Some(DEV_NAME.to_owned());
        context.package_info_mut().name = DEV_NAME.to_owned();
        // tauri.conf.json turns off the browser shortcuts; DevTools needs them in dev builds.
        for window in &mut context.config_mut().app.windows {
            window.browser_accelerator_keys = true;
        }
    }
    tauri::Builder::default()
        // Must be registered first. Two processes sharing revia.db could lose data
        // when one compacts, so a second launch focuses the running window instead.
        // A hidden start (an MCP bridge, or login) must not bring the window up.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if !args.iter().any(|arg| arg == HIDDEN_ARG) {
                show_main(app);
            }
        }))
        .on_page_load(|webview, payload| {
            if webview.label() == "main" && payload.event() == tauri::webview::PageLoadEvent::Started {
                mcp::frontend_gone(webview.app_handle());
            }
        })
        // After single-instance, so only the instance that stays writes the log file.
        .plugin(logging::plugin())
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
            show_window,
            snap::set_maximize_button,
            quit_now,
            set_tray_labels,
            set_tray_tooltip,
            refresh_tray,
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
            mcp::mcp_respond,
            mcp::mcp_hold,
            mcp::mcp_read_image,
            logging::diagnostics,
            logging::open_log_folder
        ])
        .run(context)
        .expect("error while running tauri application");
}
