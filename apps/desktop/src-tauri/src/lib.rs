mod export;
mod github;
mod search;
mod store;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be registered first. Two processes sharing revia.db could lose data
        // when one compacts, so a second launch focuses the running window instead.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        // Restores size, position and maximized state. The window is created hidden
        // (tauri.conf.json) and the plugin shows it once the state is applied.
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(github::AuthState::new())
        .setup(|app| {
            // Release builds get `plugins.updater` (public key, endpoint) from CI through
            // `tauri build --config`; local builds have none, so they skip the updater.
            #[cfg(desktop)]
            if app.config().plugins.0.contains_key("updater") {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            store::init(app)
        })
        .invoke_handler(tauri::generate_handler![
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
            github::relay_connect,
            github::relay_ticket,
            export::save_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
