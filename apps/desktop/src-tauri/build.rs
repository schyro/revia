//! Passes `REVIA_GITHUB_CLIENT_ID` to the compiler. It comes from the environment
//! (CI) or from the gitignored `apps/desktop/.env.local` (local builds), so the
//! GitHub App's Client ID is not part of the source.

const KEY: &str = "REVIA_GITHUB_CLIENT_ID";

fn main() {
    println!("cargo:rerun-if-env-changed={KEY}");
    println!("cargo:rerun-if-changed=../.env.local");
    if std::env::var(KEY).is_err() {
        if let Some(value) = read_env_file("../.env.local", KEY) {
            println!("cargo:rustc-env={KEY}={value}");
        }
    }
    tauri_build::build()
}

/// Reads `KEY=value` from a dotenv-style file (no interpolation; quotes trimmed).
fn read_env_file(path: &str, key: &str) -> Option<String> {
    let text = std::fs::read_to_string(path).ok()?;
    text.lines().find_map(|line| {
        let (name, value) = line.trim().split_once('=')?;
        (name.trim() == key).then(|| value.trim().trim_matches(|c| c == '"' || c == '\'').to_string())
    })
}
