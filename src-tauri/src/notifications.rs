//! Windows notification watcher, taskbar overlay badge reader, window unread monitor,
//! and Dynamic Island notification manager.
//!
//! 4-Layer Discord DM / WhatsApp / System Notification Pipeline:
//! 1. Fast sliding-window `wpndatabase.db` + `-wal` snapshot reader (`winsqlite3.dll`, 350ms,
//!    15s lookback window + `(Id, ArrivalTime)` deduplication) capturing rich DM sender & message text.
//! 2. Taskbar button overlay accessibility reader (`IUIAutomation` on `MSTaskListWClass`) catching
//!    Discord's `win.setOverlayIcon(..., "${N} notifications")` DM/mention badge even in DND / Streamer Mode.
//! 3. Top-level & hidden-to-tray (`Chrome_WidgetWin_1`) window title watcher for `(N)` badges and `•`/`●`
//!    unread indicators (100% UTF-8 char-boundary safe, parsed outside Win32 FFI callbacks).
//! 4. `HSHELL_FLASH` taskbar attention hook integration with automatic rich-toast upgrade.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NotchNotification {
    pub id: String,
    pub app: String,
    pub app_name: String,
    pub sender: String,
    pub title: String,
    pub body: String,
    pub timestamp: u64,
    pub unread_count: u32,
    pub hwnd: Option<u64>,
    pub app_id: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppNotificationStatus {
    pub app: String,
    pub app_name: String,
    pub registered_in_windows: bool,
    pub windows_enabled: bool,
    pub window_open: bool,
    pub unread_badge: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationHealth {
    pub watcher_running: bool,
    pub windows_toast_enabled: bool,
    pub windows_sound_enabled: bool,
    pub db_found: bool,
    pub db_readable: bool,
    pub total_system_toasts: u32,
    pub last_toast_app: Option<String>,
    pub last_toast_sender: Option<String>,
    pub last_toast_age_secs: Option<u64>,
    pub captured_session_count: u32,
    pub apps: Vec<AppNotificationStatus>,
}

static STARTED: AtomicBool = AtomicBool::new(false);
static CAPTURED_SESSION_COUNT: AtomicU32 = AtomicU32::new(0);
static NOTIFICATIONS: OnceLock<Mutex<Vec<NotchNotification>>> = OnceLock::new();
static LAST_TOAST_AT: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();
static PREV_COUNTS: OnceLock<Mutex<HashMap<u64, u32>>> = OnceLock::new();
static TEST_SEQ: AtomicU64 = AtomicU64::new(1);

const MAX_STORED_NOTIFICATIONS: usize = 15;
const DEDUP_WINDOW_MS: u64 = 3_500;
const ATTENTION_SUPPRESS_AFTER_TOAST_MS: u64 = 4_000;
/// Upgrade a synthetic window/flash/overlay alert within 2.5s if a rich OS toast arrives right after.
const SYNTHETIC_UPGRADE_WINDOW_MS: u64 = 2_500;
/// 15 seconds in 100ns Windows FileTime ticks to prevent out-of-order WpnUserService commits from slipping past.
const ARRIVAL_LOOKBACK_TICKS: i64 = 150_000_000;
/// Difference between 1601-01-01 (Windows FileTime epoch) and 1970-01-01 (Unix epoch) in 100ns ticks.
const FILETIME_UNIX_DIFF_TICKS: i64 = 116_444_736_000_000_000;

fn store() -> &'static Mutex<Vec<NotchNotification>> {
    NOTIFICATIONS.get_or_init(|| Mutex::new(Vec::new()))
}

fn last_toast_map() -> &'static Mutex<HashMap<String, u64>> {
    LAST_TOAST_AT.get_or_init(|| Mutex::new(HashMap::new()))
}

fn prev_counts_map() -> &'static Mutex<HashMap<u64, u32>> {
    PREV_COUNTS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn filetime_to_unix_secs(ticks: i64) -> Option<u64> {
    if ticks <= FILETIME_UNIX_DIFF_TICKS {
        return None;
    }
    Some(((ticks - FILETIME_UNIX_DIFF_TICKS) / 10_000_000) as u64)
}

/// UTF-8 char-boundary-safe case-insensitive suffix stripper.
/// Never slices inside multi-byte UTF-8 characters (such as Turkish `İ`, `Ş`, `Ğ`, `Ü`, `Ö`, `Ç`).
pub fn strip_suffix_nocase<'a>(s: &'a str, suffix: &str) -> Option<&'a str> {
    if s.len() <= suffix.len() {
        return None;
    }
    let split_at = s.len() - suffix.len();
    if !s.is_char_boundary(split_at) {
        return None;
    }
    if s[split_at..].eq_ignore_ascii_case(suffix) {
        Some(&s[..split_at])
    } else {
        None
    }
}

/// Strip Unicode directional formatting characters that Discord/WhatsApp embed around RTL/LTR segments.
fn clean_directional_marks(input: &str) -> String {
    input
        .chars()
        .filter(|&c| {
            !matches!(
                c,
                '\u{200B}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}'
            )
        })
        .collect::<String>()
        .trim()
        .to_string()
}

fn clean_xml_for_parser(raw: &str) -> String {
    raw.chars()
        .filter(|&c| c == '\t' || c == '\n' || c == '\r' || (c as u32) >= 0x20)
        .collect()
}

fn unescape_xml_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
}

/// Fallback regex-free `<text>` extractor if an exotic toast XML fails strict XML parsing.
fn extract_text_tags_fallback(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = raw;
    while let Some(start_tag) = rest.find("<text") {
        let after_tag = &rest[start_tag + 5..];
        let Some(close_angle) = after_tag.find('>') else {
            break;
        };
        let content_start = &after_tag[close_angle + 1..];
        let Some(end_tag) = content_start.find("</text>") else {
            break;
        };
        let cleaned = clean_directional_marks(&unescape_xml_entities(&content_start[..end_tag]));
        if !cleaned.is_empty() {
            out.push(cleaned);
        }
        rest = &content_start[end_tag + 7..];
    }
    out
}

/// Parses Windows toast notification XML into `(sender, body, launch_attr)`.
pub fn parse_toast_payload(payload: &str) -> (String, String, String) {
    let sanitized = clean_xml_for_parser(payload);
    let mut texts: Vec<String> = Vec::new();
    let mut launch = String::new();

    if let Ok(doc) = roxmltree::Document::parse(&sanitized) {
        if let Some(toast) = doc.descendants().find(|n| n.has_tag_name("toast")) {
            if let Some(attr) = toast.attribute("launch") {
                launch = attr.to_string();
            }
        }
        for node in doc.descendants().filter(|n| n.has_tag_name("text")) {
            let text: String = node
                .descendants()
                .filter(|c| c.is_text())
                .filter_map(|c| c.text())
                .collect::<String>();
            let cleaned = clean_directional_marks(&text);
            if !cleaned.is_empty() {
                texts.push(cleaned);
            }
        }
    } else {
        texts = extract_text_tags_fallback(&sanitized);
    }

    if texts.is_empty() {
        return (String::new(), String::new(), launch);
    }

    let sender = texts[0].clone();
    let body = if texts.len() == 1 {
        String::new()
    } else if texts.len() == 2 {
        texts[1].clone()
    } else {
        format!("{}: {}", texts[1], texts[2..].join(" "))
    };
    (sender, body, launch)
}

/// True when a Discord toast `<text>[0]` represents a Direct Message / Group DM rather than `User (#channel, Server)`.
pub fn is_discord_direct_toast(sender: &str) -> bool {
    let s = sender.trim();
    !s.is_empty() && !(s.contains("(#") && s.ends_with(')'))
}

/// Maps a Windows `NotificationHandler.PrimaryId` (and optional `<toast launch>` URL/payload)
/// to a normalized `(app_kind, display_name)` pair.
pub fn classify_app(primary_id: &str, launch: &str, payload: &str) -> Option<(&'static str, String)> {
    let id_lower = primary_id.to_ascii_lowercase();
    let launch_lower = launch.to_ascii_lowercase();
    let payload_lower = payload.to_ascii_lowercase();

    if id_lower.contains("nuvora") || id_lower.contains("nectar") {
        return None;
    }

    if id_lower.contains("discord")
        || launch_lower.contains("discord.com")
        || launch_lower.contains("discordapp.com")
        || payload_lower.contains("discord.com")
    {
        return Some(("discord", "Discord".into()));
    }
    if id_lower.contains("whatsapp")
        || launch_lower.contains("whatsapp.com")
        || payload_lower.contains("whatsapp")
    {
        return Some(("whatsapp", "WhatsApp".into()));
    }
    if id_lower.contains("telegram")
        || launch_lower.contains("telegram.org")
        || launch_lower.contains("t.me/")
    {
        return Some(("telegram", "Telegram".into()));
    }
    if id_lower.contains("slack") || launch_lower.contains("slack.com") {
        return Some(("slack", "Slack".into()));
    }
    if id_lower.contains("teams") || id_lower.contains("msteams") || launch_lower.contains("teams.microsoft") {
        return Some(("teams", "Teams".into()));
    }
    if id_lower.contains("outlook")
        || id_lower.contains("thunderbird")
        || id_lower.contains("windowslive.mail")
        || id_lower.contains("gmail")
        || launch_lower.contains("mail.google.com")
    {
        return Some(("mail", "Mail".into()));
    }
    if id_lower.contains("spotify") {
        return Some(("spotify", "Spotify".into()));
    }
    if id_lower.contains("chrome")
        || id_lower.contains("msedge")
        || id_lower.contains("firefox")
        || id_lower.contains("brave")
        || id_lower.contains("opera")
    {
        let name = if id_lower.contains("msedge") {
            "Edge"
        } else if id_lower.contains("firefox") {
            "Firefox"
        } else if id_lower.contains("brave") {
            "Brave"
        } else if id_lower.contains("opera") {
            "Opera"
        } else {
            "Chrome"
        };
        return Some(("browser", name.into()));
    }
    if id_lower.starts_with("windows.systemtoast")
        || id_lower.starts_with("microsoft.windows.")
        || payload_lower.contains("windows.systemtoast")
    {
        return Some(("system", "Windows".into()));
    }

    let friendly = derive_friendly_name(primary_id);
    Some(("other", friendly))
}

fn derive_friendly_name(primary_id: &str) -> String {
    let base = primary_id
        .split('!')
        .next()
        .unwrap_or(primary_id)
        .split('_')
        .next()
        .unwrap_or(primary_id);
    let tail = base.rsplit('.').find(|s| !s.is_empty()).unwrap_or(base).trim();
    if tail.is_empty() {
        "App".into()
    } else {
        tail.to_string()
    }
}

fn is_browser_exe(exe_lower: &str) -> bool {
    exe_lower.contains("chrome")
        || exe_lower.contains("msedge")
        || exe_lower.contains("firefox")
        || exe_lower.contains("brave")
        || exe_lower.contains("opera")
}

fn is_known_messaging_exe(exe_lower: &str) -> bool {
    exe_lower.contains("discord")
        || exe_lower.contains("whatsapp")
        || exe_lower.contains("telegram")
        || exe_lower.contains("slack")
        || exe_lower.contains("teams")
}

fn is_ignored_helper_window(title_lower: &str, class_lower: &str) -> bool {
    title_lower.is_empty()
        || title_lower == "default ime"
        || title_lower == "msctfime ui"
        || title_lower.contains("updater")
        || title_lower == "gdi+ window"
        || class_lower == "ime"
        || class_lower == "msctfime ui"
}

fn app_title_matches(kind: &str, title_lower: &str, exe_lower: &str) -> bool {
    match kind {
        "discord" => {
            exe_lower.contains("discord")
                || title_lower.ends_with("discord")
                || title_lower.contains("- discord")
        }
        "whatsapp" => exe_lower.contains("whatsapp") || title_lower.contains("whatsapp"),
        "telegram" => exe_lower.contains("telegram") || title_lower.contains("telegram"),
        "slack" => exe_lower.contains("slack") || title_lower.contains("slack"),
        "teams" => exe_lower.contains("teams") || title_lower.contains("microsoft teams"),
        "mail" => exe_lower.contains("outlook") || exe_lower.contains("thunderbird") || title_lower.contains("mail"),
        "spotify" => exe_lower.contains("spotify"),
        "browser" => is_browser_exe(exe_lower),
        _ => false,
    }
}

// ---------------------------------------------------------------------------
// Window Title & Taskbar Overlay Badge Parsers (100% UTF-8 Safe)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WindowBadgeState {
    pub kind: &'static str,
    pub app_name: &'static str,
    pub unread_count: u32,
    pub has_bullet: bool,
    pub is_dm: bool,
    pub context: String,
}

fn parse_paren_number(s: &str) -> Option<(u32, &str)> {
    let rest = s.trim_start().strip_prefix('(')?;
    let (inside, after) = rest.split_once(')')?;
    let digits = inside.trim().trim_end_matches('+');
    if digits.is_empty() || digits.len() > 4 || !digits.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let n: u32 = digits.parse().ok()?;
    if n == 0 {
        return None;
    }
    Some((n, after.trim_start()))
}

fn parse_trailing_paren_number(s: &str) -> Option<u32> {
    let before_close = s.trim_end().strip_suffix(')')?;
    let (_, inside) = before_close.rsplit_once('(')?;
    let digits = inside.trim().trim_end_matches('+');
    if digits.is_empty() || digits.len() > 4 || !digits.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let n: u32 = digits.parse().ok()?;
    if n == 0 { None } else { Some(n) }
}

/// Parses Discord/messaging taskbar overlay accessibility descriptions such as:
/// `"DiscordCanary - 1 notifications"`, `"3 notifications"`, `"2 bildirim"`, `"5 unread"`.
pub fn parse_overlay_badge_count(text: &str) -> Option<u32> {
    if text.is_empty() {
        return None;
    }
    let lower = text.to_lowercase();
    let tokens: Vec<&str> = lower
        .split(|c: char| !c.is_alphanumeric() && c != '+')
        .filter(|t| !t.is_empty())
        .collect();
    let is_notif_word = |w: &str| {
        w.starts_with("notif")
            || w.starts_with("bildirim")
            || w.starts_with("unread")
            || w.starts_with("okunmam")
            || w.starts_with("mention")
            || w.starts_with("mesaj")
    };
    for i in 0..tokens.len() {
        let num_str = tokens[i].trim_end_matches('+');
        if num_str.is_empty() || num_str.len() > 4 || !num_str.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let next_matches = tokens.get(i + 1).is_some_and(|w| is_notif_word(w))
            || (tokens
                .get(i + 1)
                .is_some_and(|&adj| adj == "yeni" || adj == "new" || adj == "okunmamış" || adj == "unread")
                && tokens.get(i + 2).is_some_and(|w| is_notif_word(w)));
        if next_matches {
            if let Ok(n) = num_str.parse::<u32>() {
                if n > 0 {
                    return Some(n);
                }
            }
        }
    }
    None
}

/// Parses a desktop or browser window title + executable name into normalized messaging unread state.
pub fn parse_window_unread_state(raw_title: &str, exe_lower: &str) -> Option<WindowBadgeState> {
    let clean = clean_directional_marks(raw_title);
    if clean.is_empty() {
        return None;
    }
    let lower = clean.to_lowercase();

    let (kind, app_name): (&'static str, &'static str) = if exe_lower.contains("discord")
        || (is_browser_exe(exe_lower) && (lower.contains("- discord") || lower.ends_with("discord")))
    {
        ("discord", "Discord")
    } else if exe_lower.contains("whatsapp")
        || (is_browser_exe(exe_lower) && lower.contains("whatsapp"))
    {
        ("whatsapp", "WhatsApp")
    } else if exe_lower.contains("telegram")
        || (is_browser_exe(exe_lower) && lower.contains("telegram"))
    {
        ("telegram", "Telegram")
    } else if exe_lower.contains("slack")
        || (is_browser_exe(exe_lower) && lower.contains("- slack"))
    {
        ("slack", "Slack")
    } else if exe_lower.contains("teams")
        || (is_browser_exe(exe_lower) && lower.contains("microsoft teams"))
    {
        ("teams", "Teams")
    } else if exe_lower.contains("outlook")
        || exe_lower.contains("thunderbird")
        || (is_browser_exe(exe_lower) && (lower.contains("- gmail") || lower.contains("outlook")))
    {
        ("mail", "Mail")
    } else {
        return None;
    };

    let mut rest = clean.as_str();
    let mut has_bullet = false;
    let mut unread_count = 0u32;

    for prefix in ["•", "●", "▪"] {
        if let Some(stripped) = rest.strip_prefix(prefix) {
            has_bullet = true;
            rest = stripped.trim_start();
            break;
        }
    }
    if !has_bullet && (kind == "discord" || kind == "slack") {
        if let Some(stripped) = rest.strip_prefix("* ") {
            has_bullet = true;
            rest = stripped.trim_start();
        }
    }

    if let Some((n, after)) = parse_paren_number(rest) {
        unread_count = n;
        rest = after;
        for prefix in ["•", "●", "▪"] {
            if let Some(stripped) = rest.strip_prefix(prefix) {
                has_bullet = true;
                rest = stripped.trim_start();
                break;
            }
        }
    } else if let Some(n) = parse_trailing_paren_number(rest) {
        unread_count = n;
    }

    let mut context = rest.to_string();
    // Order longer suffixes before shorter ones (`- Discord Canary` before `- Discord`),
    // using UTF-8 char-boundary-safe `strip_suffix_nocase`.
    for suffix in [
        " - Google Chrome",
        " - Microsoft Edge",
        " - Microsoft\u{200b} Edge",
        " - Brave",
        " - Mozilla Firefox",
        " - Opera",
        " - Discord Canary",
        " - Discord PTB",
        " - Discord",
        " — Discord",
        " - WhatsApp",
        " - Telegram",
        " - Slack",
        " | Microsoft Teams",
        " - Microsoft Teams",
    ] {
        if let Some(stripped) = strip_suffix_nocase(&context, suffix) {
            context = stripped.trim().to_string();
        }
    }

    let is_dm = kind == "discord" && context.starts_with('@');

    if context.is_empty()
        || context.eq_ignore_ascii_case(app_name)
        || context.eq_ignore_ascii_case("discord canary")
        || context.eq_ignore_ascii_case("discord ptb")
    {
        context = if is_browser_exe(exe_lower) && kind == "whatsapp" {
            "WhatsApp Web".into()
        } else {
            app_name.into()
        };
    }

    Some(WindowBadgeState {
        kind,
        app_name,
        unread_count,
        has_bullet,
        is_dm,
        context,
    })
}

// ---------------------------------------------------------------------------
// FFI-Safe Window Scanner (Zero Rust Parsing Inside `extern "system"` Callback)
// ---------------------------------------------------------------------------

struct RawWindowEntry {
    hwnd: u64,
    pid: u32,
    visible: bool,
    title: String,
    class_name: String,
}

struct ScannedWindow {
    hwnd: u64,
    visible: bool,
    exe_lower: String,
    badge: Option<WindowBadgeState>,
}

fn collect_raw_windows() -> Vec<RawWindowEntry> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowLongW, GetWindowTextW, GetWindowThreadProcessId,
        IsWindowVisible, GWL_EXSTYLE, WS_EX_TOOLWINDOW,
    };

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let out = &mut *(lparam.0 as *mut Vec<RawWindowEntry>);
        let visible = IsWindowVisible(hwnd).as_bool();
        let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if visible && (ex & WS_EX_TOOLWINDOW.0) != 0 {
            return BOOL(1);
        }

        let mut cbuf = [0u16; 128];
        let clen = GetClassNameW(hwnd, &mut cbuf);
        if clen <= 0 {
            return BOOL(1);
        }
        let class_name = String::from_utf16_lossy(&cbuf[..clen as usize]);

        // Only inspect hidden windows if they are Chromium/Electron (`Chrome_WidgetWin_1`) or Qt/UWP main windows
        // (e.g. Discord / WhatsApp / Telegram minimized to the System Tray!).
        if !visible
            && !class_name.starts_with("Chrome_WidgetWin_")
            && !class_name.starts_with("Qt")
            && class_name != "ApplicationFrameWindow"
        {
            return BOOL(1);
        }

        let mut tbuf = [0u16; 320];
        let tlen = GetWindowTextW(hwnd, &mut tbuf);
        if tlen <= 0 {
            return BOOL(1);
        }
        let title = String::from_utf16_lossy(&tbuf[..tlen as usize]);

        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return BOOL(1);
        }

        out.push(RawWindowEntry {
            hwnd: hwnd.0 as usize as u64,
            pid,
            visible,
            title,
            class_name,
        });
        BOOL(1)
    }

    let mut raw = Vec::with_capacity(64);
    unsafe {
        let _ = EnumWindows(Some(enum_proc), LPARAM(&mut raw as *mut Vec<RawWindowEntry> as isize));
    }
    raw
}

fn exe_name_for_pid(pid: u32) -> String {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    if pid == 0 {
        return String::new();
    }
    unsafe {
        let Ok(proc_handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return String::new();
        };
        let mut pbuf = [0u16; 512];
        let mut plen = pbuf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            proc_handle,
            PROCESS_NAME_WIN32,
            windows::core::PWSTR(pbuf.as_mut_ptr()),
            &mut plen,
        );
        let _ = CloseHandle(proc_handle);
        if ok.is_ok() {
            let full = String::from_utf16_lossy(&pbuf[..plen as usize]);
            return Path::new(&full)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
        }
        String::new()
    }
}

fn scan_top_level_windows() -> Vec<ScannedWindow> {
    let raw_list = collect_raw_windows();
    let mut pid_cache: HashMap<u32, String> = HashMap::new();
    let mut out = Vec::new();

    for entry in raw_list {
        let exe_lower = pid_cache
            .entry(entry.pid)
            .or_insert_with(|| exe_name_for_pid(entry.pid))
            .clone();
        if exe_lower.is_empty() {
            continue;
        }
        let title_lower = entry.title.to_lowercase();
        let class_lower = entry.class_name.to_ascii_lowercase();
        if is_ignored_helper_window(&title_lower, &class_lower) {
            continue;
        }
        // Hidden windows are only valid for dedicated desktop messaging apps (e.g. Discord minimized to tray)
        if !entry.visible && !is_known_messaging_exe(&exe_lower) {
            continue;
        }

        let badge = parse_window_unread_state(&entry.title, &exe_lower);
        if badge.is_some() || (entry.visible && is_browser_exe(&exe_lower)) {
            out.push(ScannedWindow {
                hwnd: entry.hwnd,
                visible: entry.visible,
                exe_lower,
                badge,
            });
        }
    }
    out
}

fn foreground_hwnd() -> u64 {
    unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow().0 as usize as u64 }
}

/// Searches visible (and hidden-to-tray!) app windows matching `kind` so Dynamic Island click focuses them.
fn find_matching_window(kind: &str) -> Option<u64> {
    let mut hidden_fallback = None;
    let raw_list = collect_raw_windows();
    let mut pid_cache: HashMap<u32, String> = HashMap::new();

    for entry in raw_list {
        let exe_lower = pid_cache
            .entry(entry.pid)
            .or_insert_with(|| exe_name_for_pid(entry.pid))
            .clone();
        let title_lower = entry.title.to_lowercase();
        let class_lower = entry.class_name.to_ascii_lowercase();
        if is_ignored_helper_window(&title_lower, &class_lower) {
            continue;
        }
        if app_title_matches(kind, &title_lower, &exe_lower) {
            if entry.visible {
                return Some(entry.hwnd);
            } else if hidden_fallback.is_none() {
                hidden_fallback = Some(entry.hwnd);
            }
        }
    }
    hidden_fallback
}

// ---------------------------------------------------------------------------
// Taskbar Overlay Badge Reader (`ITaskbarList3::SetOverlayIcon` via `IUIAutomation`)
// ---------------------------------------------------------------------------

fn read_taskbar_overlay_badges() -> HashMap<&'static str, u32> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
    use windows::Win32::UI::Accessibility::{CUIAutomation, IUIAutomation, TreeScope_Children};
    use windows::Win32::UI::WindowsAndMessaging::FindWindowExA;

    let mut result = HashMap::new();

    unsafe {
        let Ok(tray) = FindWindowExA(
            Some(HWND(std::ptr::null_mut())),
            Some(HWND(std::ptr::null_mut())),
            windows::core::PCSTR(c"Shell_TrayWnd".as_ptr() as *const u8),
            windows::core::PCSTR::null(),
        ) else {
            return result;
        };
        if tray.0.is_null() {
            return result;
        }

        // Navigate Shell_TrayWnd -> ReBarWindow32 -> MSTaskSwWClass -> MSTaskListWClass (Win10 & Win11)
        let rebar = FindWindowExA(
            Some(tray),
            Some(HWND(std::ptr::null_mut())),
            windows::core::PCSTR(c"ReBarWindow32".as_ptr() as *const u8),
            windows::core::PCSTR::null(),
        )
        .unwrap_or_default();
        let parent_for_sw = if !rebar.0.is_null() { rebar } else { tray };
        let task_sw = FindWindowExA(
            Some(parent_for_sw),
            Some(HWND(std::ptr::null_mut())),
            windows::core::PCSTR(c"MSTaskSwWClass".as_ptr() as *const u8),
            windows::core::PCSTR::null(),
        )
        .unwrap_or_default();
        let parent_for_list = if !task_sw.0.is_null() { task_sw } else { parent_for_sw };
        let task_list = FindWindowExA(
            Some(parent_for_list),
            Some(HWND(std::ptr::null_mut())),
            windows::core::PCSTR(c"MSTaskListWClass".as_ptr() as *const u8),
            windows::core::PCSTR::null(),
        )
        .unwrap_or_default();

        let target_hwnd = if !task_list.0.is_null() { task_list } else { tray };
        let Ok(uia): windows::core::Result<IUIAutomation> =
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
        else {
            return result;
        };
        let Ok(root) = uia.ElementFromHandle(target_hwnd) else {
            return result;
        };
        let Ok(cond) = uia.CreateTrueCondition() else {
            return result;
        };
        let Ok(children) = root.FindAll(TreeScope_Children, &cond) else {
            return result;
        };
        let count = children.Length().unwrap_or(0).min(64);
        for i in 0..count {
            let Ok(el) = children.GetElement(i) else { continue };
            let name = el.CurrentName().map(|s| s.to_string()).unwrap_or_default();
            if name.is_empty() {
                continue;
            }
            let status = el.CurrentItemStatus().map(|s| s.to_string()).unwrap_or_default();
            let help = el.CurrentHelpText().map(|s| s.to_string()).unwrap_or_default();
            let combined = format!("{name} | {status} | {help}");
            let lower = combined.to_lowercase();

            let kind = if lower.contains("discord") {
                Some("discord")
            } else if lower.contains("whatsapp") {
                Some("whatsapp")
            } else if lower.contains("telegram") {
                Some("telegram")
            } else if lower.contains("slack") {
                Some("slack")
            } else if lower.contains("teams") {
                Some("teams")
            } else {
                None
            };
            let Some(app_kind) = kind else { continue };

            if let Some(badge_num) = parse_overlay_badge_count(&combined) {
                let entry = result.entry(app_kind).or_insert(0);
                *entry = (*entry).max(badge_num);
            }
        }
    }

    result
}

// ---------------------------------------------------------------------------
// Notification Store & Dispatcher
// ---------------------------------------------------------------------------

fn push_notification(app: &AppHandle, mut notif: NotchNotification, emit_pulse: bool) -> bool {
    let now = notif.timestamp;
    if notif.hwnd.is_none() {
        notif.hwnd = find_matching_window(&notif.app);
    }

    if notif.source == "toast" {
        if let Ok(mut map) = last_toast_map().lock() {
            map.insert(notif.app.clone(), now);
        }
    }
    if notif.source != "test" {
        CAPTURED_SESSION_COUNT.fetch_add(1, Ordering::Relaxed);
    }

    let snapshot = {
        let Ok(mut list) = store().lock() else {
            return false;
        };
        // Deduplicate identical IDs or near-identical messages
        let is_dup = list.iter().any(|existing| {
            existing.id == notif.id
                || (existing.app == notif.app
                    && existing.sender == notif.sender
                    && existing.body == notif.body
                    && now.saturating_sub(existing.timestamp) < DEDUP_WINDOW_MS)
        });
        if is_dup {
            return false;
        }

        // If a rich OS toast arrives right after a synthetic flash/overlay/window fallback for the
        // same app, upgrade/replace that synthetic item so the user sees the real DM sender & text!
        if notif.source == "toast" {
            list.retain(|existing| {
                !(existing.app == notif.app
                    && existing.source != "toast"
                    && existing.source != "test"
                    && now.saturating_sub(existing.timestamp) < SYNTHETIC_UPGRADE_WINDOW_MS)
            });
        }

        list.insert(0, notif.clone());
        if list.len() > MAX_STORED_NOTIFICATIONS {
            list.truncate(MAX_STORED_NOTIFICATIONS);
        }
        list.clone()
    };

    if emit_pulse {
        let _ = app.emit("notch-notification", &notif);
    }
    let _ = app.emit("notch-notifications-updated", &snapshot);
    true
}

fn get_exe_name_for_hwnd(raw: isize) -> String {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;
    if raw == 0 {
        return String::new();
    }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(HWND(raw as *mut _), Some(&mut pid)) };
    exe_name_for_pid(pid)
}

fn get_app_kind_from_exe(hwnd: isize) -> Option<(&'static str, &'static str)> {
    let exe = get_exe_name_for_hwnd(hwnd);
    if exe.contains("discord") {
        return Some(("discord", "Discord"));
    }
    if exe.contains("whatsapp") {
        return Some(("whatsapp", "WhatsApp"));
    }
    if exe.contains("telegram") {
        return Some(("telegram", "Telegram"));
    }
    if exe.contains("slack") {
        return Some(("slack", "Slack"));
    }
    if exe.contains("teams") {
        return Some(("teams", "Teams"));
    }
    None
}

fn get_exe_display_name(hwnd: isize) -> String {
    let exe = get_exe_name_for_hwnd(hwnd);
    if exe.is_empty() {
        return String::new();
    }
    let stem = exe.trim_end_matches(".exe");
    let mut chars = stem.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

/// Called from `attention.rs` when a messaging window flashes (`HSHELL_FLASH`) or increments its unread title badge.
pub fn on_window_attention(app: &AppHandle, hwnd: u64, title: &str, count: Option<u32>, flashing: bool) {
    let lower = title.to_lowercase();

    let kind_name = if lower.contains("discord") {
        Some(("discord", "Discord"))
    } else if lower.contains("whatsapp") {
        Some(("whatsapp", "WhatsApp"))
    } else if lower.contains("telegram") {
        Some(("telegram", "Telegram"))
    } else if lower.contains("slack") {
        Some(("slack", "Slack"))
    } else if lower.contains("teams") || lower.contains("microsoft teams") {
        Some(("teams", "Teams"))
    } else {
        get_app_kind_from_exe(hwnd as isize)
    };

    let Some((kind, app_name)) = kind_name else {
        if flashing && hwnd != 0 {
            let name = get_exe_display_name(hwnd as isize);
            if !name.is_empty() && !lower.is_empty() {
                let now = now_ms();
                push_notification(
                    app,
                    NotchNotification {
                        id: format!("attn:{hwnd}:{}", now / 1000),
                        app: "other".into(),
                        app_name: name.clone(),
                        sender: if title.is_empty() { name.clone() } else { clean_directional_marks(title) },
                        title: name,
                        body: "Yeni bildirim".into(),
                        timestamp: now,
                        unread_count: 1,
                        hwnd: Some(hwnd),
                        app_id: "other".into(),
                        source: "attention".into(),
                    },
                    true,
                );
            }
        }
        return;
    };

    let prev = prev_counts_map()
        .lock()
        .ok()
        .and_then(|mut map| map.insert(hwnd, count.unwrap_or(0)))
        .unwrap_or(0);
    let count_increased = matches!(count, Some(n) if n > prev && n > 0);
    if !flashing && !count_increased {
        return;
    }

    let now = now_ms();
    let toast_recent = last_toast_map()
        .lock()
        .ok()
        .and_then(|map| map.get(kind).copied())
        .map(|ts| now.saturating_sub(ts) < ATTENTION_SUPPRESS_AFTER_TOAST_MS)
        .unwrap_or(false);
    if toast_recent {
        return;
    }

    let exe_lower = get_exe_name_for_hwnd(hwnd as isize);
    let parsed = parse_window_unread_state(title, &exe_lower);
    let sender = if kind == "discord" && flashing && !parsed.as_ref().is_some_and(|b| b.is_dm) {
        // When Discord flashes on an incoming DM while parked on an old server channel,
        // don't mislead with the parked server channel name — label it clearly as a new DM / Mention!
        "Discord · Yeni Mesaj / DM".into()
    } else {
        parsed.map(|b| b.context).unwrap_or_else(|| {
            let c = clean_directional_marks(title);
            if c.is_empty() { app_name.into() } else { c }
        })
    };
    let body = match count {
        Some(n) if n > 0 => format!("{n} okunmamış mesaj"),
        _ if kind == "discord" => "Yeni direkt mesaj veya etiket bildirimi".into(),
        _ => "Yeni mesaj / bildirim".into(),
    };

    push_notification(
        app,
        NotchNotification {
            id: format!("attn:{hwnd}:{}", now / 1000),
            app: kind.into(),
            app_name: app_name.into(),
            sender,
            title: app_name.into(),
            body,
            timestamp: now,
            unread_count: count.unwrap_or(1).max(1),
            hwnd: Some(hwnd),
            app_id: kind.into(),
            source: "attention".into(),
        },
        true,
    );
}

// ---------------------------------------------------------------------------
// Dynamic FFI loader for C:\Windows\System32\winsqlite3.dll
// ---------------------------------------------------------------------------

const SQLITE_OK: c_int = 0;
const SQLITE_ROW: c_int = 100;
const SQLITE_OPEN_READONLY: c_int = 1;

type SqliteOpenV2 = unsafe extern "C" fn(*const c_char, *mut *mut c_void, c_int, *const c_char) -> c_int;
type SqliteBusyTimeout = unsafe extern "C" fn(*mut c_void, c_int) -> c_int;
type SqlitePrepareV2 = unsafe extern "C" fn(*mut c_void, *const c_char, c_int, *mut *mut c_void, *mut *const c_char) -> c_int;
type SqliteStep = unsafe extern "C" fn(*mut c_void) -> c_int;
type SqliteBindInt64 = unsafe extern "C" fn(*mut c_void, c_int, i64) -> c_int;
type SqliteColumnInt64 = unsafe extern "C" fn(*mut c_void, c_int) -> i64;
type SqliteColumnText = unsafe extern "C" fn(*mut c_void, c_int) -> *const c_char;
type SqliteColumnBlob = unsafe extern "C" fn(*mut c_void, c_int) -> *const c_void;
type SqliteColumnBytes = unsafe extern "C" fn(*mut c_void, c_int) -> c_int;
type SqliteFinalize = unsafe extern "C" fn(*mut c_void) -> c_int;
type SqliteCloseV2 = unsafe extern "C" fn(*mut c_void) -> c_int;

struct SqliteApi {
    open_v2: SqliteOpenV2,
    busy_timeout: SqliteBusyTimeout,
    prepare_v2: SqlitePrepareV2,
    step: SqliteStep,
    bind_int64: SqliteBindInt64,
    column_int64: SqliteColumnInt64,
    column_text: SqliteColumnText,
    column_blob: SqliteColumnBlob,
    column_bytes: SqliteColumnBytes,
    finalize: SqliteFinalize,
    close_v2: SqliteCloseV2,
}

unsafe impl Send for SqliteApi {}
unsafe impl Sync for SqliteApi {}

static SQLITE_API: OnceLock<Option<SqliteApi>> = OnceLock::new();

fn sqlite_api() -> Option<&'static SqliteApi> {
    SQLITE_API
        .get_or_init(|| unsafe {
            use windows::core::w;
            use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};

            let Ok(module) = LoadLibraryW(w!("winsqlite3.dll")) else {
                return None;
            };
            macro_rules! load {
                ($name:literal, $ty:ty) => {
                    std::mem::transmute::<_, $ty>(GetProcAddress(module, windows::core::PCSTR($name.as_ptr()))?)
                };
            }
            Some(SqliteApi {
                open_v2: load!(b"sqlite3_open_v2\0", SqliteOpenV2),
                busy_timeout: load!(b"sqlite3_busy_timeout\0", SqliteBusyTimeout),
                prepare_v2: load!(b"sqlite3_prepare_v2\0", SqlitePrepareV2),
                step: load!(b"sqlite3_step\0", SqliteStep),
                bind_int64: load!(b"sqlite3_bind_int64\0", SqliteBindInt64),
                column_int64: load!(b"sqlite3_column_int64\0", SqliteColumnInt64),
                column_text: load!(b"sqlite3_column_text\0", SqliteColumnText),
                column_blob: load!(b"sqlite3_column_blob\0", SqliteColumnBlob),
                column_bytes: load!(b"sqlite3_column_bytes\0", SqliteColumnBytes),
                finalize: load!(b"sqlite3_finalize\0", SqliteFinalize),
                close_v2: load!(b"sqlite3_close_v2\0", SqliteCloseV2),
            })
        })
        .as_ref()
}

struct DbGuard {
    api: &'static SqliteApi,
    handle: *mut c_void,
}

impl Drop for DbGuard {
    fn drop(&mut self) {
        if !self.handle.is_null() {
            unsafe { (self.api.close_v2)(self.handle) };
        }
    }
}

struct StmtGuard {
    api: &'static SqliteApi,
    stmt: *mut c_void,
}

impl Drop for StmtGuard {
    fn drop(&mut self) {
        if !self.stmt.is_null() {
            unsafe { (self.api.finalize)(self.stmt) };
        }
    }
}

fn open_wpndb_readonly(db_path: &Path) -> Option<DbGuard> {
    let api = sqlite_api()?;
    let c_path = CString::new(db_path.to_str()?).ok()?;
    let mut handle: *mut c_void = std::ptr::null_mut();
    let rc = unsafe { (api.open_v2)(c_path.as_ptr(), &mut handle, SQLITE_OPEN_READONLY, std::ptr::null()) };
    if rc != SQLITE_OK || handle.is_null() {
        return None;
    }
    unsafe { (api.busy_timeout)(handle, 120) };
    Some(DbGuard { api, handle })
}

struct RawToastRow {
    id: i64,
    arrival_time: i64,
    primary_id: String,
    payload: String,
}

fn snapshot_wpndb(db_path: &Path) -> Option<PathBuf> {
    let snap_dir = std::env::temp_dir().join("nuvora_wpn_snap");
    let _ = std::fs::create_dir_all(&snap_dir);
    let snap_db = snap_dir.join("wpndatabase.db");
    std::fs::copy(db_path, &snap_db).ok()?;
    for ext in ["db-wal", "db-shm"] {
        let src = db_path.with_extension(ext);
        let dst = snap_db.with_extension(ext);
        if src.exists() {
            let _ = std::fs::copy(&src, &dst);
        } else {
            let _ = std::fs::remove_file(&dst);
        }
    }
    Some(snap_db)
}

fn query_toasts_since(db_path: &Path, min_arrival: i64, desc_limit: Option<i64>) -> Option<Vec<RawToastRow>> {
    let db = open_wpndb_readonly(db_path)?;
    let sql_str = if let Some(limit) = desc_limit {
        format!(
            "SELECT n.Id, n.ArrivalTime, COALESCE(h.PrimaryId, ''), n.Payload \
             FROM Notification n \
             LEFT JOIN NotificationHandler h ON n.HandlerId = h.RecordId \
             WHERE n.ArrivalTime >= ?1 \
               AND n.Payload IS NOT NULL \
               AND LOWER(COALESCE(n.Type, '')) IN ('toast', 'actioncenter') \
             ORDER BY n.ArrivalTime DESC, n.Id DESC LIMIT {limit}"
        )
    } else {
        "SELECT n.Id, n.ArrivalTime, COALESCE(h.PrimaryId, ''), n.Payload \
         FROM Notification n \
         LEFT JOIN NotificationHandler h ON n.HandlerId = h.RecordId \
         WHERE n.ArrivalTime >= ?1 \
           AND n.Payload IS NOT NULL \
           AND LOWER(COALESCE(n.Type, '')) IN ('toast', 'actioncenter') \
         ORDER BY n.ArrivalTime ASC, n.Id ASC LIMIT 48"
            .to_string()
    };
    let sql = CString::new(sql_str).ok()?;
    let mut stmt: *mut c_void = std::ptr::null_mut();
    let rc = unsafe {
        (db.api.prepare_v2)(db.handle, sql.as_ptr(), -1, &mut stmt, std::ptr::null_mut())
    };
    if rc != SQLITE_OK || stmt.is_null() {
        return None;
    }
    let guard = StmtGuard { api: db.api, stmt };
    unsafe {
        (guard.api.bind_int64)(guard.stmt, 1, min_arrival);
    }

    let mut rows = Vec::new();
    loop {
        let step_rc = unsafe { (guard.api.step)(guard.stmt) };
        if step_rc != SQLITE_ROW {
            break;
        }
        let id = unsafe { (guard.api.column_int64)(guard.stmt, 0) };
        let arrival_time = unsafe { (guard.api.column_int64)(guard.stmt, 1) };
        let primary_ptr = unsafe { (guard.api.column_text)(guard.stmt, 2) };
        let primary_id = if primary_ptr.is_null() {
            String::new()
        } else {
            unsafe { CStr::from_ptr(primary_ptr) }
                .to_string_lossy()
                .into_owned()
        };
        let blob_ptr = unsafe { (guard.api.column_blob)(guard.stmt, 3) };
        let blob_len = unsafe { (guard.api.column_bytes)(guard.stmt, 3) };
        let payload = if blob_ptr.is_null() || blob_len <= 0 {
            String::new()
        } else {
            let bytes = unsafe { std::slice::from_raw_parts(blob_ptr as *const u8, blob_len as usize) };
            String::from_utf8_lossy(bytes).into_owned()
        };
        rows.push(RawToastRow {
            id,
            arrival_time,
            primary_id,
            payload,
        });
    }
    Some(rows)
}

fn query_toasts_via_snapshot(db_path: &Path, min_arrival: i64, desc_limit: Option<i64>) -> Option<Vec<RawToastRow>> {
    let snap_db = snapshot_wpndb(db_path)?;
    query_toasts_since(&snap_db, min_arrival, desc_limit)
}

fn count_total_toasts(db_path: &Path) -> Option<u32> {
    let query = |p: &Path| -> Option<u32> {
        let db = open_wpndb_readonly(p)?;
        let sql = CString::new(
            "SELECT COUNT(*) FROM Notification WHERE n.Payload IS NOT NULL AND LOWER(COALESCE(Type, '')) IN ('toast', 'actioncenter')"
                .replace("n.Payload", "Payload"),
        )
        .ok()?;
        let mut stmt: *mut c_void = std::ptr::null_mut();
        if unsafe { (db.api.prepare_v2)(db.handle, sql.as_ptr(), -1, &mut stmt, std::ptr::null_mut()) } != SQLITE_OK
            || stmt.is_null()
        {
            return None;
        }
        let guard = StmtGuard { api: db.api, stmt };
        if unsafe { (guard.api.step)(guard.stmt) } == SQLITE_ROW {
            Some(unsafe { (guard.api.column_int64)(guard.stmt, 0) }.max(0) as u32)
        } else {
            None
        }
    };
    query(db_path).or_else(|| snapshot_wpndb(db_path).and_then(|s| query(&s)))
}

fn wpndb_path() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .map(|p| p.join("Microsoft").join("Windows").join("Notifications").join("wpndatabase.db"))
}

// ---------------------------------------------------------------------------
// Watcher Polling Engines (Window Badges + Taskbar Overlay + wpndatabase.db)
// ---------------------------------------------------------------------------

fn poll_window_badges(
    app: &AppHandle,
    prev_badges: &mut HashMap<u64, WindowBadgeState>,
    seeded: &mut bool,
) {
    let scanned = scan_top_level_windows();
    let fg = foreground_hwnd();
    let now = now_ms();
    let mut active_hwnds = HashSet::with_capacity(scanned.len());

    for win in scanned {
        let Some(badge) = win.badge else { continue };
        active_hwnds.insert(win.hwnd);

        if !*seeded {
            prev_badges.insert(win.hwnd, badge);
            continue;
        }

        let prev = prev_badges.get(&win.hwnd);
        let count_increased = badge.unread_count > prev.map(|p| p.unread_count).unwrap_or(0);
        let bullet_triggered = badge.has_bullet
            && (!win.visible || win.hwnd != fg)
            && (!prev.map(|p| p.has_bullet).unwrap_or(false)
                || prev.map(|p| p.context.as_str()) != Some(badge.context.as_str()));

        prev_badges.insert(win.hwnd, badge.clone());
        if let Ok(mut map) = prev_counts_map().lock() {
            map.insert(win.hwnd, badge.unread_count);
        }

        if !count_increased && !bullet_triggered {
            continue;
        }

        let toast_recent = last_toast_map()
            .lock()
            .ok()
            .and_then(|map| map.get(badge.kind).copied())
            .map(|ts| now.saturating_sub(ts) < ATTENTION_SUPPRESS_AFTER_TOAST_MS)
            .unwrap_or(false);
        if toast_recent {
            continue;
        }

        let display_app = if badge.is_dm {
            "Discord DM"
        } else {
            badge.app_name
        };
        let body = if badge.unread_count > 0 {
            format!("{} okunmamış mesaj", badge.unread_count)
        } else if badge.is_dm {
            "Yeni direkt mesaj".into()
        } else {
            "Yeni mesaj / kanal aktivitesi".into()
        };

        crate::diagnostics::log(&format!(
            "notifications: window badge app={} sender={} count={} dm={}",
            badge.kind, badge.context, badge.unread_count, badge.is_dm
        ));

        push_notification(
            app,
            NotchNotification {
                id: format!("win:{}:{}:{}", win.hwnd, badge.unread_count, now / 1500),
                app: badge.kind.into(),
                app_name: display_app.into(),
                sender: badge.context,
                title: display_app.into(),
                body,
                timestamp: now,
                unread_count: badge.unread_count.max(1),
                hwnd: Some(win.hwnd),
                app_id: badge.kind.into(),
                source: "window".into(),
            },
            true,
        );
    }

    prev_badges.retain(|hwnd, _| active_hwnds.contains(hwnd));
    *seeded = true;
}

fn poll_overlay_badges(
    app: &AppHandle,
    prev_overlays: &mut HashMap<&'static str, u32>,
    seeded: &mut bool,
) {
    let current = read_taskbar_overlay_badges();
    if !*seeded {
        *prev_overlays = current;
        *seeded = true;
        return;
    }

    let now = now_ms();
    for (&kind, &count) in &current {
        let prev = prev_overlays.get(kind).copied().unwrap_or(0);
        if count > prev {
            let toast_recent = last_toast_map()
                .lock()
                .ok()
                .and_then(|map| map.get(kind).copied())
                .map(|ts| now.saturating_sub(ts) < ATTENTION_SUPPRESS_AFTER_TOAST_MS)
                .unwrap_or(false);
            if !toast_recent {
                let (app_name, sender, body) = match kind {
                    "discord" => (
                        "Discord DM",
                        "Discord · Direkt Mesaj".to_string(),
                        format!("{count} okunmamış direkt mesaj / etiket"),
                    ),
                    "whatsapp" => (
                        "WhatsApp",
                        "WhatsApp".to_string(),
                        format!("{count} okunmamış mesaj"),
                    ),
                    "telegram" => (
                        "Telegram",
                        "Telegram".to_string(),
                        format!("{count} okunmamış mesaj"),
                    ),
                    "slack" => (
                        "Slack",
                        "Slack".to_string(),
                        format!("{count} okunmamış mesaj"),
                    ),
                    _ => (
                        "Teams",
                        "Teams".to_string(),
                        format!("{count} okunmamış mesaj"),
                    ),
                };

                crate::diagnostics::log(&format!(
                    "notifications: taskbar overlay badge app={} count={} (prev={})",
                    kind, count, prev
                ));

                push_notification(
                    app,
                    NotchNotification {
                        id: format!("ovl:{kind}:{count}:{}", now / 1500),
                        app: kind.into(),
                        app_name: app_name.into(),
                        sender,
                        title: app_name.into(),
                        body,
                        timestamp: now,
                        unread_count: count,
                        hwnd: find_matching_window(kind),
                        app_id: kind.into(),
                        source: "overlay".into(),
                    },
                    true,
                );
            }
        }
    }

    *prev_overlays = current;
}

/// Starts the background Windows notification, overlay badge, and window watcher thread (idempotent).
pub fn start(app: AppHandle) {
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }

    std::thread::Builder::new()
        .name("notifications-watcher".into())
        .spawn(move || {
            unsafe {
                use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            }

            let db_path = wpndb_path();
            let has_sqlite = sqlite_api().is_some();
            if !has_sqlite {
                crate::diagnostics::log("notifications: failed to load winsqlite3.dll; running window/overlay watchers");
            }

            let mut max_arrival: i64 = 0;
            let mut seen_keys: HashSet<(i64, i64)> = HashSet::new();

            if has_sqlite {
                if let Some(ref path) = db_path {
                    if let Some(initial_rows) = query_toasts_via_snapshot(path, 0, Some(60))
                        .or_else(|| query_toasts_since(path, 0, Some(60)))
                    {
                        for r in initial_rows {
                            if r.arrival_time > max_arrival {
                                max_arrival = r.arrival_time;
                            }
                            seen_keys.insert((r.id, r.arrival_time));
                        }
                    }
                }
            }

            crate::diagnostics::log(&format!(
                "notifications: watcher started (max_arrival={}, seeded_rows={})",
                max_arrival,
                seen_keys.len()
            ));

            let mut prev_badges: HashMap<u64, WindowBadgeState> = HashMap::new();
            let mut badges_seeded = false;
            let mut prev_overlays: HashMap<&'static str, u32> = HashMap::new();
            let mut overlays_seeded = false;
            let mut tick = 0u32;

            loop {
                std::thread::sleep(Duration::from_millis(350));
                tick = tick.wrapping_add(1);

                // Supervisor guard: never allow any unexpected panic to kill the watcher thread or abort NuvoraOS.
                let step_res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    if tick % 2 == 1 {
                        poll_window_badges(&app, &mut prev_badges, &mut badges_seeded);
                    }
                    if tick % 3 == 0 {
                        poll_overlay_badges(&app, &mut prev_overlays, &mut overlays_seeded);
                    }

                    if !has_sqlite {
                        return;
                    }
                    let Some(ref path) = db_path else {
                        return;
                    };
                    if !path.exists() {
                        return;
                    }

                    let query_floor = max_arrival.saturating_sub(ARRIVAL_LOOKBACK_TICKS);
                    let mut rows = query_toasts_since(path, query_floor, None).unwrap_or_default();
                    let has_unseen_direct = rows.iter().any(|r| !seen_keys.contains(&(r.id, r.arrival_time)));

                    // Always check WAL snapshot immediately if direct read didn't see new uncheckpointed WAL frames
                    // (critical for Discord Web Notification API which auto-closes ephemeral toasts after ~5s!).
                    if !has_unseen_direct {
                        if let Some(snap_rows) = query_toasts_via_snapshot(path, query_floor, None) {
                            rows = snap_rows;
                        }
                    }

                    for row in rows {
                        let key = (row.id, row.arrival_time);
                        if !seen_keys.insert(key) {
                            continue;
                        }
                        if row.arrival_time > max_arrival {
                            max_arrival = row.arrival_time;
                        }

                        let (sender, body, launch) = parse_toast_payload(&row.payload);
                        if sender.is_empty() && body.is_empty() {
                            continue;
                        }
                        let Some((kind, mut app_name)) = classify_app(&row.primary_id, &launch, &row.payload) else {
                            continue;
                        };

                        if kind == "discord" && is_discord_direct_toast(&sender) {
                            app_name = "Discord DM".into();
                        }

                        crate::diagnostics::log(&format!(
                            "notifications: toast id={} arrival={} app={} label={} sender={}",
                            row.id, row.arrival_time, kind, app_name, sender
                        ));

                        let notif = NotchNotification {
                            id: format!("wpn:{}:{}", row.id, row.arrival_time),
                            app: kind.into(),
                            app_name: app_name.clone(),
                            sender: if sender.is_empty() { app_name.clone() } else { sender },
                            title: app_name,
                            body,
                            timestamp: now_ms(),
                            unread_count: 1,
                            hwnd: None,
                            app_id: row.primary_id,
                            source: "toast".into(),
                        };
                        push_notification(&app, notif, true);
                    }

                    if seen_keys.len() > 512 {
                        let cutoff = max_arrival.saturating_sub(600_000_000);
                        seen_keys.retain(|&(_, arr)| arr >= cutoff);
                    }
                }));

                if let Err(err) = step_res {
                    crate::diagnostics::log(&format!("notifications: recovered from watcher error: {:?}", err));
                }
            }
        })
        .ok();
}

// ---------------------------------------------------------------------------
// Registry & System Health Diagnostics
// ---------------------------------------------------------------------------

fn read_hkcu_dword(subkey: &str, value_name: &str) -> Option<u32> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, REG_VALUE_TYPE,
    };

    let subkey_w: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();
    let val_w: Vec<u16> = value_name.encode_utf16().chain(std::iter::once(0)).collect();

    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(subkey_w.as_ptr()), Some(0), KEY_READ, &mut hkey).is_err() {
            return None;
        }
        let mut data = 0u32;
        let mut size = std::mem::size_of::<u32>() as u32;
        let mut kind = REG_VALUE_TYPE::default();
        let ok = RegQueryValueExW(
            hkey,
            PCWSTR(val_w.as_ptr()),
            None,
            Some(&mut kind),
            Some(&mut data as *mut u32 as *mut u8),
            Some(&mut size),
        )
        .is_ok();
        let _ = RegCloseKey(hkey);
        if ok { Some(data) } else { None }
    }
}

fn inspect_registry_app_settings() -> HashMap<&'static str, (bool, bool)> {
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegEnumKeyExW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
    };

    let mut out: HashMap<&'static str, (bool, bool)> = HashMap::new();
    for k in ["discord", "whatsapp", "telegram", "browser"] {
        out.insert(k, (false, false));
    }

    let base_path = r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings";
    let base_w: Vec<u16> = base_path.encode_utf16().chain(std::iter::once(0)).collect();

    unsafe {
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(base_w.as_ptr()), Some(0), KEY_READ, &mut hkey).is_err() {
            return out;
        }

        let mut index = 0u32;
        loop {
            let mut name_buf = [0u16; 260];
            let mut name_len = name_buf.len() as u32;
            let res = RegEnumKeyExW(
                hkey,
                index,
                Some(PWSTR(name_buf.as_mut_ptr())),
                &mut name_len,
                None,
                None,
                None,
                None,
            );
            if res.is_err() {
                break;
            }
            index += 1;

            let sub_name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
            let lower = sub_name.to_ascii_lowercase();
            let matched = if lower.contains("discord") {
                Some("discord")
            } else if lower.contains("whatsapp") {
                Some("whatsapp")
            } else if lower.contains("telegram") {
                Some("telegram")
            } else if lower.contains("chrome")
                || lower.contains("msedge")
                || lower.contains("brave")
                || lower.contains("firefox")
                || lower.contains("opera")
            {
                Some("browser")
            } else {
                None
            };

            if let Some(app_key) = matched {
                let full_sub = format!(r"{base_path}\{sub_name}");
                let enabled = read_hkcu_dword(&full_sub, "Enabled").unwrap_or(1) != 0;
                let entry = out.entry(app_key).or_insert((false, false));
                entry.0 = true;
                entry.1 = entry.1 || enabled;
            }
        }

        let _ = RegCloseKey(hkey);
    }

    out
}

// ---------------------------------------------------------------------------
// Tauri Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn check_notification_health() -> NotificationHealth {
    let push_enabled = read_hkcu_dword(
        r"Software\Microsoft\Windows\CurrentVersion\PushNotifications",
        "ToastEnabled",
    )
    .unwrap_or(1)
        != 0;
    let noc_toasts_enabled = read_hkcu_dword(
        r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings",
        "NOC_GLOBAL_SETTING_TOASTS_ENABLED",
    )
    .unwrap_or(1)
        != 0;
    let windows_toast_enabled = push_enabled && noc_toasts_enabled;

    let windows_sound_enabled = read_hkcu_dword(
        r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings",
        "NOC_GLOBAL_SETTING_ALLOW_NOTIFICATION_SOUND",
    )
    .unwrap_or(1)
        != 0;

    let db_path = wpndb_path();
    let db_found = db_path.as_ref().is_some_and(|p| p.exists());
    let mut db_readable = false;
    let mut total_system_toasts = 0u32;
    let mut last_toast_app = None;
    let mut last_toast_sender = None;
    let mut last_toast_age_secs = None;

    if db_found {
        if let Some(ref path) = db_path {
            if let Some(cnt) = count_total_toasts(path) {
                db_readable = true;
                total_system_toasts = cnt;
            }
            if let Some(rows) = query_toasts_via_snapshot(path, 0, Some(5))
                .or_else(|| query_toasts_since(path, 0, Some(5)))
            {
                db_readable = true;
                for row in rows {
                    let (sender, body, launch) = parse_toast_payload(&row.payload);
                    if sender.is_empty() && body.is_empty() {
                        continue;
                    }
                    if let Some((kind, mut app_name)) = classify_app(&row.primary_id, &launch, &row.payload) {
                        if kind == "discord" && is_discord_direct_toast(&sender) {
                            app_name = "Discord DM".into();
                        }
                        last_toast_app = Some(app_name);
                        last_toast_sender = Some(if !sender.is_empty() { sender } else { body });
                        if let Some(ts) = filetime_to_unix_secs(row.arrival_time) {
                            last_toast_age_secs = Some(now_secs().saturating_sub(ts));
                        }
                        break;
                    }
                }
            }
        }
    }

    let reg_apps = inspect_registry_app_settings();
    let scanned = scan_top_level_windows();
    let overlays = read_taskbar_overlay_badges();

    let build_status = |key: &'static str, label: &'static str| -> AppNotificationStatus {
        let (reg, enabled) = reg_apps.get(key).copied().unwrap_or((false, false));
        let mut window_open = false;
        let mut unread_badge = overlays.get(key).copied().unwrap_or(0);
        for w in &scanned {
            if key == "browser" && is_browser_exe(&w.exe_lower) {
                window_open = true;
            }
            if let Some(ref b) = w.badge {
                if b.kind == key {
                    window_open = true;
                    unread_badge = unread_badge.max(b.unread_count.max(u32::from(b.has_bullet)));
                }
            }
        }
        AppNotificationStatus {
            app: key.into(),
            app_name: label.into(),
            registered_in_windows: reg,
            windows_enabled: enabled,
            window_open,
            unread_badge,
        }
    };

    NotificationHealth {
        watcher_running: STARTED.load(Ordering::Relaxed),
        windows_toast_enabled,
        windows_sound_enabled,
        db_found,
        db_readable,
        total_system_toasts,
        last_toast_app,
        last_toast_sender,
        last_toast_age_secs,
        captured_session_count: CAPTURED_SESSION_COUNT.load(Ordering::Relaxed),
        apps: vec![
            build_status("discord", "Discord"),
            build_status("whatsapp", "WhatsApp"),
            build_status("telegram", "Telegram"),
            build_status("browser", "Chrome / Edge"),
        ],
    }
}

#[tauri::command]
pub fn sync_recent_notifications(app: AppHandle) -> u32 {
    let mut added = 0u32;
    let mut newest_synced: Option<NotchNotification> = None;

    // 1. Pull taskbar overlay unread badges (catches Discord DMs even in DND!)
    let overlays = read_taskbar_overlay_badges();
    for (kind, count) in overlays {
        if count == 0 {
            continue;
        }
        let now = now_ms();
        let app_name = if kind == "discord" { "Discord DM" } else { "Mesaj" };
        let notif = NotchNotification {
            id: format!("sync-ovl:{kind}:{count}"),
            app: kind.into(),
            app_name: app_name.into(),
            sender: if kind == "discord" {
                "Discord · Direkt Mesaj".into()
            } else {
                kind.into()
            },
            title: app_name.into(),
            body: format!("{count} okunmamış bildirim"),
            timestamp: now,
            unread_count: count,
            hwnd: find_matching_window(kind),
            app_id: kind.into(),
            source: "overlay".into(),
        };
        if push_notification(&app, notif.clone(), false) {
            newest_synced = Some(notif);
            added += 1;
        }
    }

    // 2. Pull currently unread open/tray messaging windows
    for win in scan_top_level_windows() {
        let Some(badge) = win.badge else { continue };
        if badge.unread_count == 0 && !badge.has_bullet {
            continue;
        }
        let now = now_ms();
        let app_label = if badge.is_dm { "Discord DM" } else { badge.app_name };
        let notif = NotchNotification {
            id: format!("sync-win:{}:{}", win.hwnd, badge.unread_count),
            app: badge.kind.into(),
            app_name: app_label.into(),
            sender: badge.context,
            title: app_label.into(),
            body: if badge.unread_count > 0 {
                format!("{} okunmamış mesaj", badge.unread_count)
            } else {
                "Okunmamış mesaj / kanal".into()
            },
            timestamp: now,
            unread_count: badge.unread_count.max(1),
            hwnd: Some(win.hwnd),
            app_id: badge.kind.into(),
            source: "window".into(),
        };
        if push_notification(&app, notif.clone(), false) {
            if newest_synced.is_none() {
                newest_synced = Some(notif);
            }
            added += 1;
        }
    }

    // 3. Pull up to 6 latest Windows system toasts from wpndatabase.db
    if let Some(path) = wpndb_path() {
        if path.exists() {
            if let Some(mut rows) = query_toasts_via_snapshot(&path, 0, Some(6))
                .or_else(|| query_toasts_since(&path, 0, Some(6)))
            {
                rows.reverse();
                for row in rows {
                    let (sender, body, launch) = parse_toast_payload(&row.payload);
                    if sender.is_empty() && body.is_empty() {
                        continue;
                    }
                    let Some((kind, mut app_name)) = classify_app(&row.primary_id, &launch, &row.payload) else {
                        continue;
                    };
                    if kind == "discord" && is_discord_direct_toast(&sender) {
                        app_name = "Discord DM".into();
                    }
                    let ts_ms = filetime_to_unix_secs(row.arrival_time)
                        .map(|s| s * 1000)
                        .unwrap_or_else(now_ms);
                    let notif = NotchNotification {
                        id: format!("wpn:{}:{}", row.id, row.arrival_time),
                        app: kind.into(),
                        app_name: app_name.clone(),
                        sender: if sender.is_empty() { app_name.clone() } else { sender },
                        title: app_name,
                        body,
                        timestamp: ts_ms,
                        unread_count: 1,
                        hwnd: None,
                        app_id: row.primary_id,
                        source: "toast".into(),
                    };
                    if push_notification(&app, notif.clone(), false) {
                        newest_synced = Some(notif);
                        added += 1;
                    }
                }
            }
        }
    }

    if let Some(latest) = newest_synced {
        let _ = app.emit("notch-notification", &latest);
    }

    added
}

#[tauri::command]
pub fn open_windows_notification_settings() {
    unsafe {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::Shell::ShellExecuteA;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let _ = ShellExecuteA(
            Some(HWND(std::ptr::null_mut())),
            windows::core::PCSTR(c"open".as_ptr() as *const u8),
            windows::core::PCSTR(c"ms-settings:notifications".as_ptr() as *const u8),
            windows::core::PCSTR::null(),
            windows::core::PCSTR::null(),
            SW_SHOWNORMAL,
        );
    }
}

#[tauri::command]
pub fn get_notifications() -> Vec<NotchNotification> {
    store().lock().map(|g| g.clone()).unwrap_or_default()
}

#[tauri::command]
pub fn dismiss_notification(app: AppHandle, id: String) {
    let snapshot = {
        let Ok(mut list) = store().lock() else {
            return;
        };
        let before = list.len();
        list.retain(|n| n.id != id);
        if list.len() == before {
            return;
        }
        list.clone()
    };
    let _ = app.emit("notch-notifications-updated", &snapshot);
}

#[tauri::command]
pub fn clear_notifications(app: AppHandle) {
    {
        let Ok(mut list) = store().lock() else {
            return;
        };
        if list.is_empty() {
            return;
        }
        list.clear();
    }
    let empty: Vec<NotchNotification> = Vec::new();
    let _ = app.emit("notch-notifications-updated", &empty);
}

#[tauri::command]
pub async fn open_notification_app(app: AppHandle, id: String, app_kind: String, hwnd: Option<u64>) {
    dismiss_notification(app, id);

    let target_hwnd = hwnd.or_else(|| find_matching_window(&app_kind));
    if let Some(handle) = target_hwnd {
        let visible = unsafe {
            use windows::Win32::Foundation::HWND;
            use windows::Win32::UI::WindowsAndMessaging::{IsWindowVisible, ShowWindow, SW_RESTORE, SW_SHOW};
            let h = HWND(handle as usize as *mut _);
            let was_vis = IsWindowVisible(h).as_bool();
            if !was_vis {
                let _ = ShowWindow(h, SW_SHOW);
                let _ = ShowWindow(h, SW_RESTORE);
            }
            was_vis
        };
        crate::commands::focus_agent_window(handle).await;
        if visible {
            return;
        }
    }

    let uri: Option<&std::ffi::CStr> = match app_kind.as_str() {
        "discord" => Some(c"discord://"),
        "whatsapp" => Some(c"whatsapp://"),
        "telegram" => Some(c"tg://"),
        "slack" => Some(c"slack://"),
        "teams" => Some(c"msteams://"),
        "spotify" => Some(c"spotify://"),
        _ => None,
    };
    if let Some(scheme) = uri {
        unsafe {
            use windows::Win32::Foundation::HWND;
            use windows::Win32::UI::Shell::ShellExecuteA;
            use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
            let _ = ShellExecuteA(
                Some(HWND(std::ptr::null_mut())),
                windows::core::PCSTR(c"open".as_ptr() as *const u8),
                windows::core::PCSTR(scheme.as_ptr() as *const u8),
                windows::core::PCSTR::null(),
                windows::core::PCSTR::null(),
                SW_SHOWNORMAL,
            );
        }
    }
}

#[tauri::command]
pub fn send_test_notification(app: AppHandle, kind: Option<String>) {
    let seq = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
    let chosen = kind.unwrap_or_else(|| {
        if seq % 2 == 1 {
            "discord".into()
        } else {
            "whatsapp".into()
        }
    });

    let notif = match chosen.as_str() {
        "whatsapp" => NotchNotification {
            id: format!("test:{seq}"),
            app: "whatsapp".into(),
            app_name: "WhatsApp".into(),
            sender: "Ahmet Yılmaz".into(),
            title: "WhatsApp".into(),
            body: "Selam, yeni NuvoraOS Dinamik Ada bildirimi aktif!".into(),
            timestamp: now_ms(),
            unread_count: 1,
            hwnd: None,
            app_id: "5319275A.WhatsAppDesktop".into(),
            source: "test".into(),
        },
        "telegram" => NotchNotification {
            id: format!("test:{seq}"),
            app: "telegram".into(),
            app_name: "Telegram".into(),
            sender: "Nuvora Dev Channel".into(),
            title: "Telegram".into(),
            body: "Release v1.15.1 Dynamic Island notifications live preview.".into(),
            timestamp: now_ms(),
            unread_count: 1,
            hwnd: None,
            app_id: "Telegram.TelegramDesktop".into(),
            source: "test".into(),
        },
        _ => NotchNotification {
            id: format!("test:{seq}"),
            app: "discord".into(),
            app_name: "Discord DM".into(),
            sender: "motion".into(),
            title: "Discord DM".into(),
            body: "Selam! Direkt mesaj bildirimi sorunsuz çalışıyor.".into(),
            timestamp: now_ms(),
            unread_count: 1,
            hwnd: None,
            app_id: "com.squirrel.Discord.Discord".into(),
            source: "test".into(),
        },
    };

    push_notification(&app, notif, true);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_discord_toast_xml_and_strips_directional_marks() {
        let xml = "<toast><visual><binding template=\"ToastGeneric\"><text>\u{2068}! SORUNU OLAN @\u{2069} (\u{2068}#jb\u{2069}, \u{2068}Hesap/Event\u{2069})</text><text>Yeni mesaj geldi!</text></binding></visual></toast>";
        let (sender, body, _) = parse_toast_payload(xml);
        assert_eq!(sender, "! SORUNU OLAN @ (#jb, Hesap/Event)");
        assert_eq!(body, "Yeni mesaj geldi!");
        assert!(!is_discord_direct_toast(&sender));
    }

    #[test]
    fn detects_discord_direct_message_toast_vs_server_channel() {
        let dm_xml = "<toast><visual><binding template=\"ToastGeneric\"><text>motion</text><text>ama ssd ms yüksek kullanıyo</text></binding></visual><audio silent=\"true\"/></toast>";
        let (sender, body, _) = parse_toast_payload(dm_xml);
        assert_eq!(sender, "motion");
        assert_eq!(body, "ama ssd ms yüksek kullanıyo");
        assert!(is_discord_direct_toast(&sender));
    }

    #[test]
    fn never_panics_on_turkish_multibyte_utf8_window_titles() {
        // Reproduces exact byte offsets (14..16 'İ', 19..21 'Ş') that previously panicked on byte slicing!
        let cases = [
            "#şablon-İlanları",
            "İ",
            "Ş",
            "############İ",
            "##############İ",
            "###################Ş",
            "• @ÇağrıŞahinİğde - Discord",
            "• #duyuru-İşlemleri | ĞÜŞİÖÇ Sunucu - Discord Canary",
            "ŞİğüöçıİĞÜŞÖÇ",
            "12345678901234İ",
            "1234567890123456789Ş",
        ];
        for title in cases {
            for len_pad in 0..25 {
                let padded = format!("{}{title}", "a".repeat(len_pad));
                let _ = parse_window_unread_state(&padded, "discordcanary.exe");
                let _ = parse_window_unread_state(&padded, "chrome.exe");
            }
        }
    }

    #[test]
    fn parses_taskbar_overlay_badge_descriptions() {
        assert_eq!(parse_overlay_badge_count("DiscordCanary - 1 notifications"), Some(1));
        assert_eq!(parse_overlay_badge_count("3 notifications"), Some(3));
        assert_eq!(parse_overlay_badge_count("Discord | 10+ notifications | "), Some(10));
        assert_eq!(parse_overlay_badge_count("WhatsApp - 2 yeni bildirim"), Some(2));
        assert_eq!(parse_overlay_badge_count("DiscordCanary"), None);
    }

    #[test]
    fn parses_whatsapp_three_line_group_toast() {
        let xml = "<toast><visual><binding template=\"ToastGeneric\"><text>Nuvora Ekip</text><text>Mehmet</text><text>Toplantı başlıyor</text></binding></visual></toast>";
        let (sender, body, _) = parse_toast_payload(xml);
        assert_eq!(sender, "Nuvora Ekip");
        assert_eq!(body, "Mehmet: Toplantı başlıyor");
    }

    #[test]
    fn classifies_discord_canary_whatsapp_uwp_and_web_toasts() {
        assert_eq!(
            classify_app("com.squirrel.DiscordCanary.DiscordCanary", "", ""),
            Some(("discord", "Discord".into()))
        );
        assert_eq!(
            classify_app("5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App", "", ""),
            Some(("whatsapp", "WhatsApp".into()))
        );
        assert_eq!(
            classify_app("Chrome", "0|0|Default|https://discord.com/channels/1/2", ""),
            Some(("discord", "Discord".into()))
        );
        assert_eq!(
            classify_app("msedge", "https://web.whatsapp.com/", ""),
            Some(("whatsapp", "WhatsApp".into()))
        );
        assert_eq!(classify_app("NuvoraOS.Desktop", "", ""), None);
    }

    #[test]
    fn fallback_handles_unclosed_or_control_bytes_in_xml() {
        let bad = "<toast>\x07<visual><binding><text>Ali &amp; Veli</text><text>Merhaba</text></binding></visual>";
        let (sender, body, _) = parse_toast_payload(bad);
        assert_eq!(sender, "Ali & Veli");
        assert_eq!(body, "Merhaba");
    }

    #[test]
    fn parses_discord_bullet_dm_and_unread_window_titles() {
        let b1 = parse_window_unread_state("• #genel | Nuvora Sunucu - Discord", "discordcanary.exe").unwrap();
        assert_eq!(b1.kind, "discord");
        assert!(b1.has_bullet);
        assert!(!b1.is_dm);
        assert_eq!(b1.unread_count, 0);
        assert_eq!(b1.context, "#genel | Nuvora Sunucu");

        let b2 = parse_window_unread_state("(4) • @Ahmet - Discord", "discord.exe").unwrap();
        assert_eq!(b2.kind, "discord");
        assert!(b2.has_bullet);
        assert!(b2.is_dm);
        assert_eq!(b2.unread_count, 4);
        assert_eq!(b2.context, "@Ahmet");
    }

    #[test]
    fn parses_whatsapp_web_and_desktop_window_badges() {
        let w1 = parse_window_unread_state("(3) WhatsApp - Google Chrome", "chrome.exe").unwrap();
        assert_eq!(w1.kind, "whatsapp");
        assert_eq!(w1.unread_count, 3);
        assert_eq!(w1.context, "WhatsApp Web");

        let w2 = parse_window_unread_state("(1) WhatsApp", "whatsapp.exe").unwrap();
        assert_eq!(w2.kind, "whatsapp");
        assert_eq!(w2.unread_count, 1);
        assert_eq!(w2.context, "WhatsApp");
    }
}
