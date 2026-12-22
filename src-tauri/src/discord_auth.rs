//! Discord sign-in for the account card.
//!
//! OAuth2 with PKCE and a loopback redirect: the app is a public client, so
//! neither the client secret nor any other secret ships with it. The browser
//! handles the consent screen and a one-shot listener on 127.0.0.1 catches the
//! redirect Discord sends back.
//!
//! The redirect `http://localhost:53104/discord-callback` has to be listed in
//! the Discord application's OAuth2 redirect URLs.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::time::{Duration, Instant};

use base64::Engine as _;
use sha2::{Digest, Sha256};

const CLIENT_ID: &str = "997540986739769416";
const REDIRECT_PORT: u16 = 53104;
const REDIRECT_URI: &str = "http://localhost:53104/discord-callback";
const REDIRECT_URI_ENCODED: &str = "http%3A%2F%2Flocalhost%3A53104%2Fdiscord-callback";
const AUTH_URL: &str = "https://discord.com/oauth2/authorize";
const TOKEN_URL: &str = "https://discord.com/api/oauth2/token";
const ME_URL: &str = "https://discord.com/api/users/@me";

#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub struct DiscordProfile {
    pub id: String,
    pub username: String,
    pub global_name: Option<String>,
    pub avatar_url: Option<String>,
    pub banner_url: Option<String>,
    pub accent_color: Option<String>,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Session {
    access_token: String,
    refresh_token: Option<String>,
    saved_at: u64,
    profile: DiscordProfile,
}

fn session_path(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    use tauri::Manager;
    app.path().app_config_dir().ok().map(|dir| dir.join("discord-session.json"))
}

fn read_session(app: &tauri::AppHandle) -> Option<Session> {
    let path = session_path(app)?;
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_session(app: &tauri::AppHandle, session: &Session) -> Result<(), String> {
    let path = session_path(app).ok_or_else(|| "no-config-dir".to_string())?;
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let raw = serde_json::to_string(session).map_err(|e| e.to_string())?;
    std::fs::write(path, raw).map_err(|e| e.to_string())
}

pub fn has_session(app: &tauri::AppHandle) -> bool {
    read_session(app).is_some()
}

/// The signed-in Discord user id, sent with licence calls so a key assigned to
/// an account only works for it.
pub fn current_discord_id(app: &tauri::AppHandle) -> Option<String> {
    read_session(app)
        .map(|session| session.profile.id)
        .filter(|id| !id.is_empty())
}

/// The signed-in profile, used by the Rich Presence text.
pub fn current_profile(app: &tauri::AppHandle) -> Option<DiscordProfile> {
    read_session(app).map(|session| session.profile)
}

fn url_base64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

fn random_verifier() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).map_err(|e| format!("random: {e}"))?;
    Ok(url_base64(&bytes))
}

fn challenge_for(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    url_base64(&digest)
}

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
        out.push(if bytes[i] == b'+' { b' ' } else { bytes[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn open_url(url: &str) -> Result<(), String> {
    #[cfg(nuvoraos_windows)]
    {
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let verb: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
        let target: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
        let result = unsafe {
            ShellExecuteW(
                None,
                windows::core::PCWSTR(verb.as_ptr()),
                windows::core::PCWSTR(target.as_ptr()),
                None,
                None,
                SW_SHOWNORMAL,
            )
        };
        if result.0 as usize <= 32 {
            return Err(format!("browser_failed_{}", result.0 as usize));
        }
        Ok(())
    }
    #[cfg(not(nuvoraos_windows))]
    {
        std::process::Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("browser_failed: {e}"))
    }
}

/// Blocks until the loopback redirect arrives, then returns the authorization code.
fn wait_for_code(listener: TcpListener) -> Result<String, String> {
    let started = Instant::now();
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("callback: {e}"))?;
    loop {
        if started.elapsed() > Duration::from_secs(180) {
            return Err("timeout".to_string());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                let mut buf = [0u8; 8192];
                let read = stream.read(&mut buf).unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..read]).into_owned();
                let path = request
                    .lines()
                    .next()
                    .and_then(|line| line.split_whitespace().nth(1))
                    .unwrap_or("/")
                    .to_string();
                let query = path.split('?').nth(1).unwrap_or("");
                let mut code: Option<String> = None;
                let mut error: Option<String> = None;
                for pair in query.split('&') {
                    if let Some((key, value)) = pair.split_once('=') {
                        match key {
                            "code" => code = Some(percent_decode(value)),
                            "error" => error = Some(percent_decode(value)),
                            _ => {}
                        }
                    }
                }
                let body = if code.is_some() {
                    "<!doctype html><meta charset=\"utf-8\"><title>NuvoraOS</title><body style=\"background:#0b0b12;color:#eee;font-family:Segoe UI,sans-serif;display:grid;place-items:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h2>Giriş tamamlandı</h2><p style=\"color:#9a9aa8\">NuvoraOS penceresine dönebilirsin.</p></div></body>"
                } else {
                    "<!doctype html><meta charset=\"utf-8\"><title>NuvoraOS</title><body style=\"background:#0b0b12;color:#eee;font-family:Segoe UI,sans-serif;display:grid;place-items:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h2>Giriş iptal edildi</h2><p style=\"color:#9a9aa8\">NuvoraOS penceresine dönebilirsin.</p></div></body>"
                };
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(response.as_bytes());
                let _ = stream.flush();
                if let Some(code) = code {
                    return Ok(code);
                }
                return Err(error.unwrap_or_else(|| "cancelled".to_string()));
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(120));
            }
            Err(e) => return Err(format!("callback: {e}")),
        }
    }
}

fn cdn(kind: &str, id: &str, hash: &str, size: u32) -> String {
    let ext = if hash.starts_with("a_") { "gif" } else { "png" };
    format!("https://cdn.discordapp.com/{kind}/{id}/{hash}.{ext}?size={size}")
}

fn profile_from_user(user: &serde_json::Value) -> DiscordProfile {
    let id = user.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let username = user.get("username").and_then(|v| v.as_str()).unwrap_or_default().to_string();
    let global_name = user
        .get("global_name")
        .and_then(|v| v.as_str())
        .filter(|v| !v.is_empty())
        .map(str::to_string);
    let avatar = user.get("avatar").and_then(|v| v.as_str()).unwrap_or("");
    let banner = user.get("banner").and_then(|v| v.as_str()).unwrap_or("");
    let accent_color = user
        .get("accent_color")
        .and_then(|v| v.as_u64())
        .map(|value| format!("#{:06x}", value & 0x00ff_ffff));
    DiscordProfile {
        avatar_url: (!avatar.is_empty() && !id.is_empty()).then(|| cdn("avatars", &id, avatar, 256)),
        banner_url: (!banner.is_empty() && !id.is_empty()).then(|| cdn("banners", &id, banner, 1024)),
        accent_color,
        global_name,
        username,
        id,
    }
}

async fn exchange_code(code: &str, verifier: &str) -> Result<Session, String> {
    let client = reqwest::Client::new();
    let response = client
        .post(TOKEN_URL)
        .form(&[
            ("client_id", CLIENT_ID),
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", REDIRECT_URI),
            ("code_verifier", verifier),
        ])
        .send()
        .await
        .map_err(|_| "network".to_string())?;
    if !response.status().is_success() {
        return Err(format!("token_error_{}", response.status().as_u16()));
    }
    let token: serde_json::Value = response.json().await.map_err(|_| "network".to_string())?;
    let access_token = token
        .get("access_token")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "token_missing".to_string())?
        .to_string();
    let refresh_token = token.get("refresh_token").and_then(|v| v.as_str()).map(str::to_string);

    let user: serde_json::Value = client
        .get(ME_URL)
        .bearer_auth(&access_token)
        .send()
        .await
        .map_err(|_| "network".to_string())?
        .json()
        .await
        .map_err(|_| "network".to_string())?;

    Ok(Session {
        access_token,
        refresh_token,
        saved_at: crate::utils::get_now_ms() as u64,
        profile: profile_from_user(&user),
    })
}

/// Opens Discord's consent page and waits for the redirect. The token exchange
/// happens without the client secret (S256 PKCE, public client).
#[tauri::command]
pub async fn discord_login(app: tauri::AppHandle) -> Result<DiscordProfile, String> {
    let verifier = random_verifier()?;
    let challenge = challenge_for(&verifier);
    let url = format!(
        "{AUTH_URL}?response_type=code&client_id={CLIENT_ID}&scope=identify&redirect_uri={REDIRECT_URI_ENCODED}&code_challenge={challenge}&code_challenge_method=S256&prompt=consent"
    );
    let listener = TcpListener::bind(("127.0.0.1", REDIRECT_PORT))
        .map_err(|e| format!("callback_port: {e}"))?;
    open_url(&url)?;
    let code = tauri::async_runtime::spawn_blocking(move || wait_for_code(listener))
        .await
        .map_err(|e| e.to_string())??;
    let session = exchange_code(&code, &verifier).await?;
    save_session(&app, &session)?;
    // The notch, dock and pet windows stay empty until this event, so the
    // whole app appears only after a successful sign-in.
    use tauri::Emitter;
    let _ = app.emit("discord-session-changed", &session.profile);
    Ok(session.profile)
}

/// The signed-in profile, or null when nobody is signed in.
#[tauri::command]
pub fn discord_profile(app: tauri::AppHandle) -> Option<DiscordProfile> {
    read_session(&app).map(|session| session.profile)
}

#[tauri::command]
pub fn discord_logout(app: tauri::AppHandle) {
    if let Some(path) = session_path(&app) {
        let _ = std::fs::remove_file(path);
    }
}

/// Testing hook: the CI smoke test has no Discord account, so it runs with
/// `NUVORAOS_SKIP_LOGIN=1` and the login gate steps aside.
#[tauri::command]
pub fn login_required() -> bool {
    std::env::var("NUVORAOS_SKIP_LOGIN").is_err()
}
