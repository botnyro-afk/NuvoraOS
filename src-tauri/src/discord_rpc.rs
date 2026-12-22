//! Discord Rich Presence over the local IPC pipe.
//!
//! Discord listens on a named pipe per client (`\\.\pipe\discord-ipc-0..9`).
//! The protocol is tiny: an 8-byte header (op, payload length, little endian)
//! followed by a JSON payload. After a handshake we keep sending SET_ACTIVITY,
//! which is what makes NuvoraOS appear on the profile with its name, the
//! signed-in Discord user and the app logo asset.
//!
//! The large image is an asset key uploaded to the Discord application
//! ("nuvoraos" in the Rich Presence assets); Discord does not accept a picture
//! from the machine itself.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

const CLIENT_ID: &str = "997540986739769416";
const LARGE_IMAGE: &str = "nuvoraos";

static ENABLED: AtomicBool = AtomicBool::new(true);
static REFRESH: AtomicBool = AtomicBool::new(false);
static STARTED: AtomicBool = AtomicBool::new(false);
static START_MS: std::sync::OnceLock<i64> = std::sync::OnceLock::new();

fn start_ms() -> i64 {
    *START_MS.get_or_init(|| crate::utils::get_now_ms())
}

/// Called from setup: reads the saved preference once and starts the worker.
pub fn init(app: tauri::AppHandle) {
    let enabled = crate::utils::get_setting_str(&app, "nuvoraos-discord-rpc")
        .map(|value| value != "false")
        .unwrap_or(true);
    ENABLED.store(enabled, Ordering::Relaxed);
    start(app);
}

#[tauri::command]
pub fn discord_rpc_set_enabled(enabled: bool) {
    ENABLED.store(enabled, Ordering::Relaxed);
    REFRESH.store(true, Ordering::Relaxed);
}

pub fn activity_state(app: &tauri::AppHandle) -> String {
    match crate::discord_auth::current_profile(app) {
        Some(profile) if !profile.username.is_empty() => format!("@{}", profile.username),
        _ => "Vice City".to_string(),
    }
}

#[cfg(nuvoraos_windows)]
mod platform {
    use super::*;
    use std::io::Write;

    pub type Conn = std::fs::File;

    pub fn connect() -> Option<Conn> {
        for i in 0..10 {
            let path = format!(r"\\.\pipe\discord-ipc-{i}");
            if let Ok(file) = std::fs::OpenOptions::new().read(true).write(true).open(&path) {
                return Some(file);
            }
        }
        None
    }

    pub fn send(conn: &mut Conn, op: u32, payload: &serde_json::Value) -> std::io::Result<()> {
        let text = payload.to_string();
        let mut frame = Vec::with_capacity(8 + text.len());
        frame.extend_from_slice(&op.to_le_bytes());
        frame.extend_from_slice(&(text.len() as u32).to_le_bytes());
        frame.extend_from_slice(text.as_bytes());
        conn.write_all(&frame)?;
        conn.flush()
    }
}

#[cfg(not(nuvoraos_windows))]
mod platform {
    use super::*;

    pub struct Conn;

    pub fn connect() -> Option<Conn> {
        None
    }

    pub fn send(_conn: &mut Conn, _op: u32, _payload: &serde_json::Value) -> std::io::Result<()> {
        Ok(())
    }
}

fn set_activity(app: &tauri::AppHandle, conn: &mut platform::Conn, activity: Option<serde_json::Value>) -> std::io::Result<()> {
    let nonce = format!("{}-{}", std::process::id(), crate::utils::get_now_ms());
    let payload = serde_json::json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "pid": std::process::id(),
            "activity": activity,
        },
        "nonce": nonce,
    });
    platform::send(conn, 1, &payload)
}

fn presence(app: &tauri::AppHandle) -> serde_json::Value {
    serde_json::json!({
        "details": "Windows ve Linux icin notch + dock",
        "state": activity_state(app),
        "assets": {
            "large_image": LARGE_IMAGE,
            "large_text": "NuvoraOS",
        },
        "timestamps": { "start": start_ms() },
        "buttons": [
            { "label": "Indir", "url": "https://github.com/botnyro-afk/NuvoraOS/releases/latest" }
        ],
        "instance": true,
    })
}

pub fn start(app: tauri::AppHandle) {
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::Builder::new()
        .name("nuvoraos-rpc".into())
        .spawn(move || {
            let mut conn: Option<platform::Conn> = None;
            let mut cleared = false;
            while !crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
                REFRESH.store(false, Ordering::Relaxed);
                if ENABLED.load(Ordering::Relaxed) {
                    if conn.is_none() {
                        conn = platform::connect();
                        if let Some(active) = conn.as_mut() {
                            let handshake = serde_json::json!({ "v": 1, "client_id": CLIENT_ID });
                            let _ = platform::send(active, 0, &handshake);
                        }
                    }
                    if let Some(active) = conn.as_mut() {
                        if set_activity(&app, active, Some(presence(&app))).is_err() {
                            conn = None;
                        }
                    }
                    cleared = false;
                } else if !cleared {
                    if let Some(active) = conn.as_mut() {
                        let _ = set_activity(&app, active, None);
                    }
                    conn = None;
                    cleared = true;
                }
                // Wake up early when the toggle changes, but re-assert the
                // presence every 20s so a Discord restart reconnects.
                for _ in 0..20 {
                    if REFRESH.load(Ordering::Relaxed) || crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(500));
                }
            }
            if let Some(active) = conn.as_mut() {
                let _ = set_activity(&app, active, None);
            }
        })
        .ok();
}
