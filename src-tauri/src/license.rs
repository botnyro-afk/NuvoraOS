use std::path::PathBuf;
use std::sync::Mutex;

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

const ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const HMAC_SECRET: &[u8] = b"NuvoraOS-Pro-License-HMAC-2026-v1::botnyro-afk";
const KEYRING_SERVICE: &str = "NuvoraOS License";
const KEYRING_ACCOUNT: &str = "pro-key";
const LICENSE_FILE: &str = "license.key";

static LICENSE_CACHE: Mutex<Option<LicenseStatus>> = Mutex::new(None);

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseStatus {
    pub is_pro: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tier: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub masked_key: Option<String>,
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut k_block = [0u8; 64];
    if key.len() > 64 {
        let mut h = Sha256::new();
        h.update(key);
        let d = h.finalize();
        k_block[..32].copy_from_slice(&d);
    } else {
        k_block[..key.len()].copy_from_slice(key);
    }

    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5cu8; 64];
    for i in 0..64 {
        ipad[i] ^= k_block[i];
        opad[i] ^= k_block[i];
    }

    let mut inner = Sha256::new();
    inner.update(ipad);
    inner.update(data);
    let inner_digest = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(opad);
    outer.update(inner_digest);
    let out = outer.finalize();

    let mut res = [0u8; 32];
    res.copy_from_slice(&out);
    res
}

fn compute_signature(payload: &str) -> String {
    let message = format!("NUVORAOS_PRO_V1:{payload}");
    let digest = hmac_sha256(HMAC_SECRET, message.as_bytes());
    let mut sig = String::with_capacity(12);
    for byte in digest.iter().take(12) {
        sig.push(ALPHABET[(byte & 0x1F) as usize] as char);
    }
    sig
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Normalizes and cryptographically validates a license key.
/// Returns the canonical `NUVORA-XXXX-XXXX-XXXX-XXXX-XXXX` key on success.
pub fn verify_license_key(raw: &str) -> Option<String> {
    let cleaned: String = raw
        .trim()
        .to_ascii_uppercase()
        .chars()
        .filter(|c| *c != '-' && !c.is_whitespace())
        .collect();

    let body = cleaned.strip_prefix("NUVORA").unwrap_or(&cleaned);
    if body.len() != 20 {
        return None;
    }
    if !body.bytes().all(|b| ALPHABET.contains(&b)) {
        return None;
    }
    if !body.starts_with("PR") {
        return None;
    }

    let (payload, sig) = body.split_at(8);
    let expected = compute_signature(payload);
    if !constant_time_eq(sig.as_bytes(), expected.as_bytes()) {
        return None;
    }

    Some(format!(
        "NUVORA-{}-{}-{}-{}-{}",
        &body[0..4],
        &body[4..8],
        &body[8..12],
        &body[12..16],
        &body[16..20]
    ))
}

/// Generates a signed Pro license key from an 8-char payload (or 6-char serial after `PR`).
#[cfg(test)]
pub fn sign_payload_for_test(serial_6: &str) -> String {
    let payload = format!("PR{serial_6}");
    let sig = compute_signature(&payload);
    let body = format!("{payload}{sig}");
    format!(
        "NUVORA-{}-{}-{}-{}-{}",
        &body[0..4],
        &body[4..8],
        &body[8..12],
        &body[12..16],
        &body[16..20]
    )
}

fn mask_key(canonical: &str) -> String {
    let tail = canonical.rsplit('-').next().unwrap_or("****");
    format!("NUVORA-PR**-****-****-****-{tail}")
}

fn status_from_canonical(canonical: &str) -> LicenseStatus {
    LicenseStatus {
        is_pro: true,
        tier: Some("Pro".to_string()),
        masked_key: Some(mask_key(canonical)),
    }
}

fn license_file_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join(LICENSE_FILE))
}

fn read_stored_key(app: &AppHandle) -> Option<String> {
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT) {
        if let Ok(secret) = entry.get_password() {
            if !secret.trim().is_empty() {
                return Some(secret);
            }
        }
    }
    license_file_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .filter(|s| !s.trim().is_empty())
}

fn save_stored_key(app: &AppHandle, canonical: &str) {
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT) {
        let _ = entry.set_password(canonical);
    }
    if let Some(path) = license_file_path(app) {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let tmp = path.with_extension("key.tmp");
        if std::fs::write(&tmp, canonical).is_ok() {
            if std::fs::rename(&tmp, &path).is_err() {
                let _ = std::fs::write(&path, canonical);
                let _ = std::fs::remove_file(&tmp);
            }
        } else {
            let _ = std::fs::write(&path, canonical);
        }
    }
}

fn clear_stored_key(app: &AppHandle) {
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT) {
        let _ = entry.delete_credential();
    }
    if let Some(path) = license_file_path(app) {
        let _ = std::fs::remove_file(path);
    }
}

pub fn current_status(app: &AppHandle) -> LicenseStatus {
    if let Ok(guard) = LICENSE_CACHE.lock() {
        if let Some(status) = guard.as_ref() {
            return status.clone();
        }
    }
    let resolved = read_stored_key(app)
        .and_then(|raw| verify_license_key(&raw))
        .map(|canonical| status_from_canonical(&canonical))
        .unwrap_or_default();

    if let Ok(mut guard) = LICENSE_CACHE.lock() {
        *guard = Some(resolved.clone());
    }
    resolved
}

pub fn is_pro(app: &AppHandle) -> bool {
    current_status(app).is_pro
}

#[tauri::command]
pub fn get_license_state(app: AppHandle) -> LicenseStatus {
    current_status(&app)
}

#[tauri::command]
pub fn activate_license(app: AppHandle, key: String) -> Result<LicenseStatus, String> {
    let canonical = verify_license_key(&key)
        .ok_or_else(|| "Invalid license key. Check the key and try again.".to_string())?;
    save_stored_key(&app, &canonical);
    let status = status_from_canonical(&canonical);
    if let Ok(mut guard) = LICENSE_CACHE.lock() {
        *guard = Some(status.clone());
    }
    let _ = app.emit("license-changed", &status);
    Ok(status)
}

#[tauri::command]
pub fn deactivate_license(app: AppHandle) -> Result<LicenseStatus, String> {
    clear_stored_key(&app);
    let status = LicenseStatus::default();
    if let Ok(mut guard) = LICENSE_CACHE.lock() {
        *guard = Some(status.clone());
    }
    let _ = app.emit("license-changed", &status);
    Ok(status)
}

#[cfg(test)]
mod tests {
    use super::{mask_key, sign_payload_for_test, verify_license_key};

    #[test]
    fn generates_and_verifies_valid_key() {
        let key = sign_payload_for_test("A7K9M2");
        assert!(key.starts_with("NUVORA-PR"));
        assert_eq!(verify_license_key(&key), Some(key.clone()));
        assert_eq!(mask_key(&key).len(), key.len());
    }

    #[test]
    fn normalizes_lowercase_and_missing_dashes() {
        let key = sign_payload_for_test("B3C4D5");
        let compact = key.replace('-', "").to_ascii_lowercase();
        let without_prefix = compact.strip_prefix("nuvora").unwrap().to_string();
        assert_eq!(verify_license_key(&compact), Some(key.clone()));
        assert_eq!(verify_license_key(&without_prefix), Some(key));
    }

    #[test]
    fn rejects_tampered_and_malformed_keys() {
        let key = sign_payload_for_test("Z9X8W7");
        let mut chars: Vec<char> = key.chars().collect();
        let last = chars.len() - 1;
        chars[last] = if chars[last] == 'A' { 'B' } else { 'A' };
        let tampered: String = chars.into_iter().collect();
        assert_eq!(verify_license_key(&tampered), None);
        assert_eq!(verify_license_key("NUVORA-PRO1-FAKE-KEY0-0000"), None);
        assert_eq!(verify_license_key(""), None);
    }
}
