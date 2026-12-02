//! Local SQLite persistence for Yjs document updates.

use std::sync::Mutex;

use rusqlite::{Connection, params};
use tauri::{
    Manager,
    ipc::{InvokeBody, Request, Response},
};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS updates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc TEXT NOT NULL,
    data BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS updates_doc ON updates(doc);
";

/// Opens (or creates) `<app_data_dir>/revia.db` and registers it as managed state.
pub fn init(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let dir = app.path().app_data_dir()?;
    std::fs::create_dir_all(&dir)?;
    let conn = Connection::open(dir.join("revia.db"))?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.execute_batch(SCHEMA)?;
    conn.execute_batch(crate::search::SCHEMA)?;
    app.manage(Mutex::new(conn));
    Ok(())
}

/// Creates the schema on a fresh connection (used by tests).
#[cfg(test)]
fn init_schema(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(SCHEMA)
}

pub fn load_updates(conn: &Connection, doc: &str) -> rusqlite::Result<Vec<Vec<u8>>> {
    let mut stmt = conn.prepare("SELECT data FROM updates WHERE doc = ?1 ORDER BY id")?;
    stmt.query_map(params![doc], |row| row.get(0))?.collect()
}

pub fn append_update(conn: &Connection, doc: &str, data: &[u8]) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO updates (doc, data) VALUES (?1, ?2)",
        params![doc, data],
    )?;
    Ok(())
}

/// Replaces all updates of `doc` with the single `state`, atomically.
pub fn replace_updates(conn: &mut Connection, doc: &str, state: &[u8]) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM updates WHERE doc = ?1", params![doc])?;
    tx.execute(
        "INSERT INTO updates (doc, data) VALUES (?1, ?2)",
        params![doc, state],
    )?;
    tx.commit()
}

pub fn count_updates(conn: &Connection, doc: &str) -> rusqlite::Result<usize> {
    let count: i64 = conn.query_row(
        "SELECT COUNT(*) FROM updates WHERE doc = ?1",
        params![doc],
        |row| row.get(0),
    )?;
    Ok(count as usize)
}

/// Frames blobs as repeated `[u32 little-endian length][bytes]`.
pub fn frame(blobs: &[Vec<u8>]) -> Vec<u8> {
    let mut out = Vec::with_capacity(blobs.iter().map(|b| b.len() + 4).sum());
    for blob in blobs {
        out.extend_from_slice(&(blob.len() as u32).to_le_bytes());
        out.extend_from_slice(blob);
    }
    out
}

/// Extracts the doc name (header `x-doc`) and the raw body of a request.
fn doc_and_body<'a>(request: &'a Request<'_>) -> Result<(&'a str, &'a [u8]), String> {
    let doc = request
        .headers()
        .get("x-doc")
        .ok_or("missing x-doc header")?
        .to_str()
        .map_err(|e| e.to_string())?;
    match request.body() {
        InvokeBody::Raw(bytes) => Ok((doc, bytes)),
        InvokeBody::Json(_) => Err("expected a raw binary body".into()),
    }
}

#[tauri::command]
pub fn store_load(state: tauri::State<'_, Mutex<Connection>>, doc: String) -> Result<Response, String> {
    let conn = state.lock().map_err(|e| e.to_string())?;
    let updates = load_updates(&conn, &doc).map_err(|e| e.to_string())?;
    Ok(Response::new(frame(&updates)))
}

#[tauri::command]
pub fn store_append(state: tauri::State<'_, Mutex<Connection>>, request: Request<'_>) -> Result<usize, String> {
    let (doc, data) = doc_and_body(&request)?;
    let conn = state.lock().map_err(|e| e.to_string())?;
    append_update(&conn, doc, data).map_err(|e| e.to_string())?;
    count_updates(&conn, doc).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn store_replace(state: tauri::State<'_, Mutex<Connection>>, request: Request<'_>) -> Result<(), String> {
    let (doc, data) = doc_and_body(&request)?;
    let mut conn = state.lock().map_err(|e| e.to_string())?;
    replace_updates(&mut conn, doc, data).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        conn
    }

    #[test]
    fn append_and_load_keep_order_per_doc() {
        let conn = conn();
        append_update(&conn, "a", &[1]).unwrap();
        append_update(&conn, "b", &[9]).unwrap();
        append_update(&conn, "a", &[2, 3]).unwrap();
        assert_eq!(load_updates(&conn, "a").unwrap(), vec![vec![1], vec![2, 3]]);
        assert_eq!(load_updates(&conn, "b").unwrap(), vec![vec![9]]);
        assert!(load_updates(&conn, "c").unwrap().is_empty());
        assert_eq!(count_updates(&conn, "a").unwrap(), 2);
    }

    #[test]
    fn replace_swaps_only_the_given_doc() {
        let mut conn = conn();
        append_update(&conn, "a", &[1]).unwrap();
        append_update(&conn, "a", &[2]).unwrap();
        append_update(&conn, "b", &[9]).unwrap();
        replace_updates(&mut conn, "a", &[7, 7]).unwrap();
        assert_eq!(load_updates(&conn, "a").unwrap(), vec![vec![7, 7]]);
        assert_eq!(count_updates(&conn, "a").unwrap(), 1);
        assert_eq!(load_updates(&conn, "b").unwrap(), vec![vec![9]]);
    }

    #[test]
    fn frame_prefixes_each_blob_with_le_length() {
        assert!(frame(&[]).is_empty());
        let framed = frame(&[vec![1, 2, 3], vec![], vec![4]]);
        assert_eq!(framed, vec![3, 0, 0, 0, 1, 2, 3, 0, 0, 0, 0, 1, 0, 0, 0, 4]);
    }
}
