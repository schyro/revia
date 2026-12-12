use tauri::ipc::{InvokeBody, Request};
use tauri_plugin_dialog::DialogExt;

fn header<'a>(request: &'a Request<'_>, name: &str) -> Result<&'a str, String> {
    request
        .headers()
        .get(name)
        .ok_or_else(|| format!("missing {name} header"))?
        .to_str()
        .map_err(|e| e.to_string())
}

/// Asks where to save an export and writes the request body there. The webview never
/// names a path. Headers: `x-file-name` (suggested name, percent-encoded),
/// `x-filter-name` (percent-encoded) and `x-filter-ext` (file type filter). Returns false
/// when cancelled.
#[tauri::command]
pub async fn save_file(app: tauri::AppHandle, request: Request<'_>) -> Result<bool, String> {
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) => bytes,
        InvokeBody::Json(_) => return Err("expected a raw binary body".into()),
    };
    let file_name = percent_decode(header(&request, "x-file-name")?);
    let filter_name = percent_decode(header(&request, "x-filter-name")?);
    let filter_ext = header(&request, "x-filter-ext")?.to_string();
    let Some(path) = app
        .dialog()
        .file()
        .set_file_name(file_name)
        .add_filter(filter_name, &[filter_ext.as_str()])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| e.to_string())?;
    Ok(true)
}

/// Decodes `%XX` escapes in ASCII headers that carry display names.
fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(byte) = u8::from_str_radix(&value[i + 1..i + 3], 16) {
                out.push(byte);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::percent_decode;

    #[test]
    fn decodes_utf8_names() {
        assert_eq!(percent_decode("%C5%9Eirket%20plan%C4%B1.zip"), "Şirket planı.zip");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("a%2"), "a%2");
    }
}
