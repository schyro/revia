//! Local full-text search index (SQLite FTS5).
//!
//! The index is a rebuildable cache derived from the Yjs docs; the TypeScript
//! side extracts page text and keeps it in sync through these commands.

use std::sync::Mutex;

use rusqlite::{Connection, params};
use serde::Serialize;

pub const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS search_pages (
    id INTEGER PRIMARY KEY,
    page_id TEXT NOT NULL UNIQUE,
    scope TEXT NOT NULL,
    body TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
    folded,
    tokenize = 'unicode61 remove_diacritics 2'
);
";

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub page_id: String,
    pub body: String,
    /// bm25 rank: lower (more negative) is more relevant.
    pub score: f64,
}

/// Inserts or updates a page and replaces its FTS row, atomically.
/// `folded` is the case/diacritic-folded copy of `body` computed by the caller.
pub fn put_page(
    conn: &mut Connection,
    scope: &str,
    page_id: &str,
    body: &str,
    folded: &str,
) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    let id: i64 = tx.query_row(
        "INSERT INTO search_pages (page_id, scope, body) VALUES (?1, ?2, ?3)
         ON CONFLICT(page_id) DO UPDATE SET scope = excluded.scope, body = excluded.body
         RETURNING id",
        params![page_id, scope, body],
        |row| row.get(0),
    )?;
    tx.execute("DELETE FROM search_fts WHERE rowid = ?1", params![id])?;
    tx.execute(
        "INSERT INTO search_fts (rowid, folded) VALUES (?1, ?2)",
        params![id, folded],
    )?;
    tx.commit()
}

/// Removes a page from both tables.
pub fn remove_page(conn: &mut Connection, page_id: &str) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    tx.execute(
        "DELETE FROM search_fts WHERE rowid IN (SELECT id FROM search_pages WHERE page_id = ?1)",
        params![page_id],
    )?;
    tx.execute("DELETE FROM search_pages WHERE page_id = ?1", params![page_id])?;
    tx.commit()
}

/// Builds an FTS5 MATCH expression: every token is a quoted prefix term, ANDed.
/// Returns `None` when there is nothing to search for.
fn match_expression(tokens: &[String]) -> Option<String> {
    let terms: Vec<String> = tokens
        .iter()
        .filter(|t| !t.is_empty())
        .map(|t| format!("\"{}\"*", t.replace('"', "\"\"")))
        .collect();
    if terms.is_empty() { None } else { Some(terms.join(" ")) }
}

/// Finds pages in `scope` matching all `tokens` as prefixes, best matches first.
pub fn search(
    conn: &Connection,
    scope: &str,
    tokens: &[String],
    limit: u32,
) -> rusqlite::Result<Vec<SearchHit>> {
    let Some(expr) = match_expression(tokens) else {
        return Ok(Vec::new());
    };
    let mut stmt = conn.prepare(
        "SELECT p.page_id, p.body, bm25(search_fts) AS score
         FROM search_fts
         JOIN search_pages p ON p.id = search_fts.rowid
         WHERE search_fts MATCH ?1 AND p.scope = ?2
         ORDER BY score
         LIMIT ?3",
    )?;
    stmt.query_map(params![expr, scope, limit], |row| {
        Ok(SearchHit {
            page_id: row.get(0)?,
            body: row.get(1)?,
            score: row.get(2)?,
        })
    })?
    .collect()
}

/// Ids of all indexed pages in `scope`.
pub fn page_ids(conn: &Connection, scope: &str) -> rusqlite::Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT page_id FROM search_pages WHERE scope = ?1")?;
    stmt.query_map(params![scope], |row| row.get(0))?.collect()
}

#[tauri::command]
pub fn index_put(
    state: tauri::State<'_, Mutex<Connection>>,
    scope: String,
    page_id: String,
    body: String,
    folded: String,
) -> Result<(), String> {
    let mut conn = state.lock().map_err(|e| e.to_string())?;
    put_page(&mut conn, &scope, &page_id, &body, &folded).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn index_remove(state: tauri::State<'_, Mutex<Connection>>, page_id: String) -> Result<(), String> {
    let mut conn = state.lock().map_err(|e| e.to_string())?;
    remove_page(&mut conn, &page_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn index_search(
    state: tauri::State<'_, Mutex<Connection>>,
    scope: String,
    tokens: Vec<String>,
    limit: u32,
) -> Result<Vec<SearchHit>, String> {
    let conn = state.lock().map_err(|e| e.to_string())?;
    search(&conn, &scope, &tokens, limit).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn index_page_ids(state: tauri::State<'_, Mutex<Connection>>, scope: String) -> Result<Vec<String>, String> {
    let conn = state.lock().map_err(|e| e.to_string())?;
    page_ids(&conn, &scope).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(SCHEMA).unwrap();
        conn
    }

    fn toks(words: &[&str]) -> Vec<String> {
        words.iter().map(|w| w.to_string()).collect()
    }

    fn ids(hits: &[SearchHit]) -> Vec<&str> {
        hits.iter().map(|h| h.page_id.as_str()).collect()
    }

    fn row_counts(conn: &Connection) -> (i64, i64) {
        let pages = conn
            .query_row("SELECT COUNT(*) FROM search_pages", [], |r| r.get(0))
            .unwrap();
        let fts = conn
            .query_row("SELECT COUNT(*) FROM search_fts", [], |r| r.get(0))
            .unwrap();
        (pages, fts)
    }

    #[test]
    fn put_then_search_finds_the_page() {
        let mut conn = conn();
        put_page(&mut conn, "local", "p1", "Quarterly Roadmap", "quarterly roadmap").unwrap();
        let hits = search(&conn, "local", &toks(&["roadmap"]), 10).unwrap();
        assert_eq!(ids(&hits), vec!["p1"]);
        assert_eq!(hits[0].body, "Quarterly Roadmap");
    }

    #[test]
    fn reput_replaces_text_and_keeps_one_row() {
        let mut conn = conn();
        put_page(&mut conn, "local", "p1", "alpha", "alpha").unwrap();
        put_page(&mut conn, "local", "p1", "beta", "beta").unwrap();
        assert!(search(&conn, "local", &toks(&["alpha"]), 10).unwrap().is_empty());
        assert_eq!(ids(&search(&conn, "local", &toks(&["beta"]), 10).unwrap()), vec!["p1"]);
        assert_eq!(row_counts(&conn), (1, 1));
    }

    #[test]
    fn remove_deletes_both_rows() {
        let mut conn = conn();
        put_page(&mut conn, "local", "p1", "alpha", "alpha").unwrap();
        put_page(&mut conn, "local", "p2", "alpha", "alpha").unwrap();
        remove_page(&mut conn, "p1").unwrap();
        assert_eq!(ids(&search(&conn, "local", &toks(&["alpha"]), 10).unwrap()), vec!["p2"]);
        assert_eq!(row_counts(&conn), (1, 1));
        remove_page(&mut conn, "missing").unwrap();
    }

    #[test]
    fn scopes_are_isolated() {
        let mut conn = conn();
        put_page(&mut conn, "a", "p1", "shared word", "shared word").unwrap();
        put_page(&mut conn, "b", "p2", "shared word", "shared word").unwrap();
        assert_eq!(ids(&search(&conn, "a", &toks(&["shared"]), 10).unwrap()), vec!["p1"]);
        assert_eq!(ids(&search(&conn, "b", &toks(&["shared"]), 10).unwrap()), vec!["p2"]);
        assert_eq!(page_ids(&conn, "a").unwrap(), vec!["p1".to_string()]);
        assert!(page_ids(&conn, "c").unwrap().is_empty());
    }

    #[test]
    fn prefix_match() {
        let mut conn = conn();
        put_page(&mut conn, "local", "p1", "project plan", "project plan").unwrap();
        assert_eq!(ids(&search(&conn, "local", &toks(&["proj"]), 10).unwrap()), vec!["p1"]);
        assert!(search(&conn, "local", &toks(&["plans"]), 10).unwrap().is_empty());
    }

    #[test]
    fn all_tokens_must_match() {
        let mut conn = conn();
        put_page(&mut conn, "local", "p1", "red apple", "red apple").unwrap();
        put_page(&mut conn, "local", "p2", "green apple", "green apple").unwrap();
        assert_eq!(ids(&search(&conn, "local", &toks(&["red", "app"]), 10).unwrap()), vec!["p1"]);
    }

    #[test]
    fn remove_diacritics_matches_folded_text() {
        let mut conn = conn();
        put_page(&mut conn, "local", "p1", "Şirket", "şirket").unwrap();
        assert_eq!(ids(&search(&conn, "local", &toks(&["sirket"]), 10).unwrap()), vec!["p1"]);
    }

    #[test]
    fn special_characters_do_not_error() {
        let mut conn = conn();
        put_page(&mut conn, "local", "p1", "and near", "and near").unwrap();
        for t in ["\"", "a\"b", "-", "*", "(", ")", "NEAR", "AND", "OR", "NOT", "a:b", "^x", "NEAR(a b)"] {
            search(&conn, "local", &toks(&[t]), 10).unwrap_or_else(|e| panic!("token {t:?}: {e}"));
        }
        search(&conn, "local", &toks(&["AND", "NEAR", "-", "\"x"]), 10).unwrap();
    }

    #[test]
    fn empty_tokens_return_nothing() {
        let mut conn = conn();
        put_page(&mut conn, "local", "p1", "alpha", "alpha").unwrap();
        assert!(search(&conn, "local", &[], 10).unwrap().is_empty());
        assert!(search(&conn, "local", &toks(&["", ""]), 10).unwrap().is_empty());
    }

    #[test]
    fn limit_caps_results() {
        let mut conn = conn();
        for i in 0..5 {
            put_page(&mut conn, "local", &format!("p{i}"), "word", "word").unwrap();
        }
        assert_eq!(search(&conn, "local", &toks(&["word"]), 3).unwrap().len(), 3);
    }

    #[test]
    fn results_are_ordered_by_relevance() {
        let mut conn = conn();
        put_page(&mut conn, "local", "weak", "cat and a long tail of other unrelated words here", "cat and a long tail of other unrelated words here").unwrap();
        put_page(&mut conn, "local", "strong", "cat cat cat", "cat cat cat").unwrap();
        let hits = search(&conn, "local", &toks(&["cat"]), 10).unwrap();
        assert_eq!(ids(&hits), vec!["strong", "weak"]);
        assert!(hits[0].score <= hits[1].score);
    }
}
