use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{OnceLock, RwLock};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};

const MAX_PACK_BYTES: usize = 2 * 1024 * 1024;
const PACK_EXT: &str = "nuvoraospack";
pub const PACK_FORMAT_V1: &str = "nuvoraospack-v1";

static PACK_CACHE: OnceLock<RwLock<Option<HashMap<String, String>>>> = OnceLock::new();
static PACK_HTTP_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static PACK_SYNC_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
static TMP_COUNTER: AtomicU64 = AtomicU64::new(1);

fn pack_sync_lock() -> &'static tokio::sync::Mutex<()> {
    PACK_SYNC_LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

fn pack_cache() -> &'static RwLock<Option<HashMap<String, String>>> {
    PACK_CACHE.get_or_init(|| RwLock::new(None))
}

fn http_client() -> Result<&'static reqwest::Client, String> {
    if let Some(c) = PACK_HTTP_CLIENT.get() {
        return Ok(c);
    }
    let built = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("http_client_error: {e}"))?;
    let _ = PACK_HTTP_CLIENT.set(built);
    PACK_HTTP_CLIENT
        .get()
        .ok_or_else(|| "http_client_error".to_string())
}

fn is_windows_reserved_name(id: &str) -> bool {
    matches!(
        id,
        "con"
            | "prn"
            | "aux"
            | "nul"
            | "com1"
            | "com2"
            | "com3"
            | "com4"
            | "com5"
            | "com6"
            | "com7"
            | "com8"
            | "com9"
            | "lpt1"
            | "lpt2"
            | "lpt3"
            | "lpt4"
            | "lpt5"
            | "lpt6"
            | "lpt7"
            | "lpt8"
            | "lpt9"
    )
}

pub fn validate_pack_id(id: &str) -> Result<&str, String> {
    if id.is_empty() || id.len() > 48 || is_windows_reserved_name(id) {
        return Err("invalid_pack_id".to_string());
    }
    if !id
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
    {
        return Err("invalid_pack_id".to_string());
    }
    Ok(id)
}

pub fn validate_pack_json(raw: &str, expected_id: &str) -> Result<String, String> {
    if raw.len() > MAX_PACK_BYTES {
        return Err("pack_too_large".to_string());
    }
    let parsed: serde_json::Value =
        serde_json::from_str(raw).map_err(|e| format!("invalid_pack_json: {e}"))?;
    let format = parsed.get("format").and_then(|v| v.as_str());
    if format != Some(PACK_FORMAT_V1) {
        return Err("unsupported_pack_format".to_string());
    }
    let id = parsed.get("id").and_then(|v| v.as_str());
    if id != Some(expected_id) {
        return Err("pack_id_mismatch".to_string());
    }
    Ok(raw.to_string())
}

fn packs_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {e}"))?;
    let dir = base.join("packs");
    fs::create_dir_all(&dir).map_err(|e| format!("create_packs_dir: {e}"))?;
    Ok(dir)
}

fn read_all_from_disk(dir: &Path) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return map;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some(PACK_EXT) {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        let Ok(clean_id) = validate_pack_id(stem) else {
            continue;
        };
        let Ok(meta) = fs::metadata(&path) else {
            continue;
        };
        if meta.len() as usize > MAX_PACK_BYTES {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&path) else {
            continue;
        };
        if let Ok(validated) = validate_pack_json(&raw, clean_id) {
            map.insert(clean_id.to_string(), validated);
        }
    }
    map
}

fn ensure_cache_populated(app: &AppHandle) -> HashMap<String, String> {
    if let Ok(guard) = pack_cache().read() {
        if let Some(map) = guard.as_ref() {
            return map.clone();
        }
    }
    let loaded = packs_dir(app)
        .map(|d| read_all_from_disk(&d))
        .unwrap_or_default();
    if let Ok(mut guard) = pack_cache().write() {
        if let Some(existing) = guard.as_ref() {
            return existing.clone();
        }
        *guard = Some(loaded.clone());
    }
    loaded
}

#[tauri::command]
pub fn pack_list_installed(app: AppHandle) -> Vec<String> {
    let mut ids: Vec<String> = ensure_cache_populated(&app).into_keys().collect();
    ids.sort();
    ids
}

#[tauri::command]
pub fn pack_read_all(app: AppHandle) -> HashMap<String, String> {
    ensure_cache_populated(&app)
}

#[tauri::command]
pub fn pack_read(app: AppHandle, id: String) -> Result<String, String> {
    let clean_id = validate_pack_id(&id)?;
    let map = ensure_cache_populated(&app);
    if let Some(cached) = map.get(clean_id) {
        return Ok(cached.clone());
    }
    // Fallback check on disk in case an external tool dropped a file after startup
    let path = packs_dir(&app)?.join(format!("{clean_id}.{PACK_EXT}"));
    let meta = fs::metadata(&path).map_err(|_| "pack_not_found".to_string())?;
    if meta.len() as usize > MAX_PACK_BYTES {
        return Err("pack_too_large".to_string());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("pack_read_failed: {e}"))?;
    let validated = validate_pack_json(&raw, clean_id)?;
    if let Ok(mut guard) = pack_cache().write() {
        if let Some(cache_map) = guard.as_mut() {
            cache_map.insert(clean_id.to_string(), validated.clone());
        }
    }
    Ok(validated)
}

#[tauri::command]
pub fn pack_remove(app: AppHandle, id: String) -> Result<(), String> {
    let clean_id = validate_pack_id(&id)?;
    let path = packs_dir(&app)?.join(format!("{clean_id}.{PACK_EXT}"));
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("pack_remove_failed: {e}"))?;
    }
    if let Ok(mut guard) = pack_cache().write() {
        if let Some(cache_map) = guard.as_mut() {
            cache_map.remove(clean_id);
        }
    }
    let installed = pack_list_installed(app.clone());
    let _ = app.emit("packs-updated", &installed);
    Ok(())
}

pub fn normalize_server_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let host_part = if let Some(rest) = trimmed.strip_prefix("https://") {
        rest
    } else if let Some(rest) = trimmed.strip_prefix("http://localhost:") {
        if rest.is_empty() || !rest.split('/').next().unwrap_or("").chars().all(|c| c.is_ascii_digit()) {
            return Err("invalid_pack_server_url".to_string());
        }
        return Ok(trimmed.to_string());
    } else if let Some(rest) = trimmed.strip_prefix("http://127.0.0.1:") {
        if rest.is_empty() || !rest.split('/').next().unwrap_or("").chars().all(|c| c.is_ascii_digit()) {
            return Err("invalid_pack_server_url".to_string());
        }
        return Ok(trimmed.to_string());
    } else if trimmed == "http://localhost" || trimmed == "http://127.0.0.1" {
        return Ok(trimmed.to_string());
    } else {
        return Err("invalid_pack_server_url".to_string());
    };
    let authority = host_part.split('/').next().unwrap_or("");
    if authority.is_empty() || !authority.contains('.') && !authority.starts_with("localhost") {
        return Err("invalid_pack_server_url".to_string());
    }
    Ok(trimmed.to_string())
}

fn write_pack_atomic(dir: &Path, clean_id: &str, bytes: &[u8]) -> Result<(), String> {
    let target = dir.join(format!("{clean_id}.{PACK_EXT}"));
    let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp = dir.join(format!("{clean_id}.{PACK_EXT}.{}.{seq}.tmp", std::process::id()));
    fs::write(&tmp, bytes).map_err(|e| format!("pack_write_failed: {e}"))?;

    for attempt in 0..3 {
        match fs::rename(&tmp, &target) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied && attempt < 2 => {
                std::thread::sleep(Duration::from_millis(30));
            }
            Err(e) => {
                let _ = fs::remove_file(&tmp);
                return Err(format!("pack_rename_failed: {e}"));
            }
        }
    }
    let _ = fs::remove_file(&tmp);
    Err("pack_rename_failed: permission denied".to_string())
}

#[tauri::command]
pub async fn pack_sync_from_server(
    app: AppHandle,
    server_url: String,
    key: String,
    activation_id: String,
    pack_ids: Vec<String>,
) -> Result<Vec<String>, String> {
    let _sync_guard = pack_sync_lock().lock().await;
    let base_url = normalize_server_url(&server_url)?;
    let trimmed_key = key.trim().to_string();
    let trimmed_act = activation_id.trim().to_string();
    if trimmed_key.is_empty() {
        return Err("empty_license_key".to_string());
    }

    let app_for_dir = app.clone();
    let dir = tauri::async_runtime::spawn_blocking(move || packs_dir(&app_for_dir))
        .await
        .map_err(|e| format!("pack_dir_task: {e}"))??;
    let client = http_client()?;
    let payload = serde_json::json!({
        "key": trimmed_key,
        "activation_id": trimmed_act,
        "conditions": crate::commands::device_conditions(),
    });

    let mut seen = HashSet::new();
    let mut synced: Vec<(String, String)> = Vec::new();
    let mut failed: Vec<String> = Vec::new();
    let mut last_err: Option<String> = None;

    let app_for_cache = app.clone();
    let already_installed: HashSet<String> =
        tauri::async_runtime::spawn_blocking(move || {
            ensure_cache_populated(&app_for_cache).into_keys().collect()
        })
        .await
        .unwrap_or_default();

    for raw_id in pack_ids {
        let Ok(clean_id) = validate_pack_id(&raw_id) else {
            continue;
        };
        if !seen.insert(clean_id.to_string()) {
            continue;
        }
        if already_installed.contains(clean_id) {
            continue;
        }
        let url = format!("{base_url}/v1/pack/{clean_id}");

        let mut resp_opt: Option<reqwest::Response> = None;
        let mut pack_err: Option<String> = None;
        for attempt in 0..2 {
            if attempt > 0 {
                tokio::time::sleep(Duration::from_millis(700)).await;
            }
            match client.post(&url).json(&payload).send().await {
                Ok(r) if r.status().is_success() => {
                    resp_opt = Some(r);
                    pack_err = None;
                    break;
                }
                Ok(r) => {
                    let code = r.status().as_u16();
                    let err_msg = format!("pack_http_{code}");
                    pack_err = Some(err_msg);
                    if code == 429 || code >= 500 {
                        continue;
                    }
                    break;
                }
                Err(e) => {
                    pack_err = Some(format!("pack_network_error: {e}"));
                }
            }
        }

        let Some(mut resp) = resp_opt else {
            let reason = pack_err.unwrap_or_else(|| "pack_unknown_error".to_string());
            crate::diagnostics::log(&format!("pack_sync: {clean_id} failed ({reason})"));
            failed.push(clean_id.to_string());
            last_err = Some(reason);
            continue;
        };

        if let Some(len) = resp.content_length() {
            if len as usize > MAX_PACK_BYTES {
                let reason = "pack_too_large".to_string();
                crate::diagnostics::log(&format!("pack_sync: {clean_id} failed ({reason})"));
                failed.push(clean_id.to_string());
                last_err = Some(reason);
                continue;
            }
        }

        let mut buf: Vec<u8> = Vec::with_capacity(16 * 1024);
        let mut too_large = false;
        while let Some(chunk) = match resp.chunk().await {
            Ok(c) => c,
            Err(e) => {
                let reason = format!("pack_body_error: {e}");
                crate::diagnostics::log(&format!("pack_sync: {clean_id} failed ({reason})"));
                last_err = Some(reason);
                too_large = true;
                None
            }
        } {
            if buf.len() + chunk.len() > MAX_PACK_BYTES {
                let reason = "pack_too_large".to_string();
                crate::diagnostics::log(&format!("pack_sync: {clean_id} failed ({reason})"));
                last_err = Some(reason);
                too_large = true;
                break;
            }
            buf.extend_from_slice(&chunk);
        }
        if too_large {
            failed.push(clean_id.to_string());
            continue;
        }

        let text = match String::from_utf8(buf) {
            Ok(t) => t,
            Err(e) => {
                let reason = format!("pack_utf8_error: {e}");
                crate::diagnostics::log(&format!("pack_sync: {clean_id} failed ({reason})"));
                failed.push(clean_id.to_string());
                last_err = Some(reason);
                continue;
            }
        };

        let validated = match validate_pack_json(&text, clean_id) {
            Ok(v) => v,
            Err(e) => {
                crate::diagnostics::log(&format!("pack_sync: {clean_id} failed ({e})"));
                failed.push(clean_id.to_string());
                last_err = Some(e);
                continue;
            }
        };

        let dir_clone = dir.clone();
        let id_owned = clean_id.to_string();
        let bytes = validated.as_bytes().to_vec();
        match tauri::async_runtime::spawn_blocking(move || {
            write_pack_atomic(&dir_clone, &id_owned, &bytes)
        })
        .await
        {
            Ok(Ok(())) => synced.push((clean_id.to_string(), validated)),
            Ok(Err(e)) => {
                crate::diagnostics::log(&format!("pack_sync: {clean_id} failed ({e})"));
                failed.push(clean_id.to_string());
                last_err = Some(e);
            }
            Err(e) => {
                let reason = format!("pack_write_task: {e}");
                crate::diagnostics::log(&format!("pack_sync: {clean_id} failed ({reason})"));
                failed.push(clean_id.to_string());
                last_err = Some(reason);
            }
        }
    }

    if !synced.is_empty() {
        if let Ok(mut guard) = pack_cache().write() {
            let map = guard.get_or_insert_with(|| read_all_from_disk(&dir));
            for (id, body) in synced {
                map.insert(id, body);
            }
        }
        let installed = pack_list_installed(app.clone());
        let _ = app.emit("packs-updated", &installed);
    }

    if !failed.is_empty() {
        Err(format!(
            "packs_failed:{}:{}",
            failed.join(","),
            last_err.unwrap_or_default()
        ))
    } else {
        Ok(pack_list_installed(app))
    }
}

#[cfg(test)]
mod tests {
    use super::{normalize_server_url, validate_pack_id, validate_pack_json, PACK_FORMAT_V1};

    #[test]
    fn pack_id_validation_blocks_traversal_and_bad_chars() {
        assert!(validate_pack_id("arcane").is_ok());
        assert!(validate_pack_id("christmas").is_ok());
        assert!(validate_pack_id("my_pack-2").is_ok());

        assert!(validate_pack_id("").is_err());
        assert!(validate_pack_id("../foo").is_err());
        assert!(validate_pack_id("foo/bar").is_err());
        assert!(validate_pack_id("foo\\bar").is_err());
        assert!(validate_pack_id("Arcane").is_err());
        assert!(validate_pack_id("has space").is_err());
        assert!(validate_pack_id("con").is_err());
        assert!(validate_pack_id("nul").is_err());
        assert!(validate_pack_id("com1").is_err());
        assert!(validate_pack_id(&"a".repeat(49)).is_err());
    }

    #[test]
    fn server_url_validation_requires_host() {
        assert!(normalize_server_url("https://packs.nuvoraos.app/").is_ok());
        assert!(normalize_server_url("http://localhost:8787").is_ok());
        assert!(normalize_server_url("https://").is_err());
        assert!(normalize_server_url("http://example.com").is_err());
    }

    #[test]
    fn pack_json_validation_checks_format_and_matching_id() {
        let valid = serde_json::json!({
            "format": PACK_FORMAT_V1,
            "id": "arcane",
            "version": 1,
            "kind": "theme"
        })
        .to_string();
        assert!(validate_pack_json(&valid, "arcane").is_ok());
        assert!(validate_pack_json(&valid, "christmas").is_err());

        let bad_fmt = serde_json::json!({
            "format": "wrong-v0",
            "id": "arcane"
        })
        .to_string();
        assert!(validate_pack_json(&bad_fmt, "arcane").is_err());
    }
}
