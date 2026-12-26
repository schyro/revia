use std::borrow::Cow;

use serde::Deserialize;
use tauri::ipc::InvokeBody;

/// Reads the bytes of a command called with a binary payload.
///
/// They normally arrive raw. After one failed request to its custom protocol, Tauri sends
/// every later call of the session through `postMessage` instead, which turns the payload
/// into a JSON array of numbers. Both forms must work, or writes fail until a restart.
pub fn raw_body(body: &InvokeBody) -> Result<Cow<'_, [u8]>, String> {
    match body {
        InvokeBody::Raw(bytes) => Ok(Cow::Borrowed(bytes)),
        InvokeBody::Json(value) => Vec::<u8>::deserialize(value)
            .map(Cow::Owned)
            .map_err(|e| format!("expected a binary body: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_raw_and_post_message_bodies_alike() {
        let raw = InvokeBody::Raw(vec![0, 127, 255]);
        let fallback = InvokeBody::Json(json!([0, 127, 255]));
        assert_eq!(raw_body(&raw).unwrap(), raw_body(&fallback).unwrap());
        assert!(raw_body(&InvokeBody::Json(json!([]))).unwrap().is_empty());
    }

    #[test]
    fn rejects_json_that_is_not_bytes() {
        for value in [json!({ "doc": "a" }), json!([256]), json!([-1]), json!([1.5]), json!("text"), json!(null)] {
            assert!(raw_body(&InvokeBody::Json(value)).is_err());
        }
    }
}
