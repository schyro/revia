//! The app log: a rotating file in the app log folder, and what the diagnostics in
//! Settings → About read from it. The frontend writes to it through the log plugin.

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use log::LevelFilter;
use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Manager, Wry};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy};
use tauri_plugin_opener::OpenerExt;

const MAX_FILE_BYTES: u128 = 1_000_000;
/// Rotated files kept next to the current one.
const KEPT_FILES: usize = 3;
/// How much of the end of the log is read for diagnostics.
const TAIL_BYTES: u64 = 64 * 1024;

/// The log plugin. Also makes panics reach the log: release builds abort on panic and
/// have no console, so the file is the only place the message can go.
pub fn plugin() -> TauriPlugin<Wry> {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log::error!("panic: {info}");
        log::logger().flush();
        previous(info);
    }));
    tauri_plugin_log::Builder::new()
        .targets([
            Target::new(TargetKind::Stdout),
            Target::new(TargetKind::LogDir { file_name: None }),
        ])
        .level(LevelFilter::Info)
        .max_file_size(MAX_FILE_BYTES)
        .rotation_strategy(RotationStrategy::KeepSome(KEPT_FILES))
        .timezone_strategy(TimezoneStrategy::UseLocal)
        .build()
}

#[derive(serde::Serialize)]
pub struct Diagnostics {
    os: &'static str,
    arch: &'static str,
    webview: Option<String>,
    /// The last lines of the current log file, oldest first.
    log: Vec<String>,
}

#[tauri::command]
pub fn diagnostics(app: AppHandle, lines: usize) -> Diagnostics {
    // The log plugin names the file after the app.
    let log = app
        .path()
        .app_log_dir()
        .map(|dir| dir.join(format!("{}.log", app.package_info().name)))
        .ok()
        .and_then(|file| tail(&file, lines).ok())
        .unwrap_or_default();
    Diagnostics {
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        webview: tauri::webview_version().ok(),
        log,
    }
}

#[tauri::command]
pub fn open_log_folder(app: AppHandle) -> Result<(), String> {
    let dir = app.path().app_log_dir().map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|error| error.to_string())
}

/// The last `lines` lines of a file, reading at most `TAIL_BYTES` from its end.
fn tail(path: &Path, lines: usize) -> std::io::Result<Vec<String>> {
    let mut file = std::fs::File::open(path)?;
    let start = file.metadata()?.len().saturating_sub(TAIL_BYTES);
    file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    let text = String::from_utf8_lossy(&bytes);
    let mut all: Vec<&str> = text.lines().collect();
    // Starting mid-file usually cuts the first line in half.
    if start > 0 && !all.is_empty() {
        all.remove(0);
    }
    let skip = all.len().saturating_sub(lines);
    Ok(all[skip..].iter().map(|line| (*line).to_owned()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tail_returns_the_last_whole_lines() {
        let path = std::env::temp_dir().join(format!("revia-tail-{}.log", std::process::id()));
        let text: String = (0..20_000).map(|n| format!("line {n}\n")).collect();
        std::fs::write(&path, text).unwrap();
        assert_eq!(tail(&path, 2).unwrap(), ["line 19998", "line 19999"]);
        assert!(tail(&path, 100_000).unwrap().iter().all(|line| line.starts_with("line ")));
        std::fs::remove_file(&path).unwrap();
    }
}
