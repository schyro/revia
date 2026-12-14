// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `revia --mcp` is the MCP stdio bridge: it must not start a second app instance,
    // which the single-instance plugin would turn into focusing the running window.
    if revia_lib::run_mcp_bridge_if_requested() {
        return;
    }
    revia_lib::run()
}
