use tauri::{AppHandle, Emitter, Manager, Monitor};
use std::collections::HashMap;
use std::sync::atomic::Ordering;

use crate::state::*;
use crate::types::{MonitorMode, MonitorInfo, WindowKind};
use crate::utils::get_setting_str;

pub fn monitor_stable_id(m: &Monitor, index: usize) -> String {
    m.name().cloned().unwrap_or_else(|| format!("idx-{index}"))
}

/// Monitor queries on Linux have to happen on the GTK thread.
///
/// `AppHandle::available_monitors`/`primary_monitor` call straight into the
/// windowing backend. On X11 that means touching GDK from whatever thread asked,
/// and NuvoraOS asks from async command handlers and from the monitor watcher. GDK
/// is not thread-safe, so those calls can fail or corrupt the display
/// connection, which showed up in the wild as "NuvoraOS starts and no window ever
/// appears": the placement code got an empty monitor list and returned before
/// showing the notch. These wrappers bounce the query to the main thread.
#[cfg(nuvoraos_windows)]
pub fn available_monitors(app: &AppHandle) -> Vec<Monitor> {
    app.available_monitors().unwrap_or_default()
}

#[cfg(not(nuvoraos_windows))]
pub fn available_monitors(app: &AppHandle) -> Vec<Monitor> {
    use std::sync::mpsc;
    if crate::state::on_main_thread() {
        return app.available_monitors().unwrap_or_default();
    }
    let (tx, rx) = mpsc::channel();
    let handle = app.clone();
    if app
        .run_on_main_thread(move || {
            let _ = tx.send(handle.available_monitors().unwrap_or_default());
        })
        .is_err()
    {
        return Vec::new();
    }
    // The timeout is only a guard for a shutdown in progress.
    rx.recv_timeout(std::time::Duration::from_secs(3))
        .unwrap_or_default()
}

#[cfg(nuvoraos_windows)]
pub fn primary_monitor(app: &AppHandle) -> Option<Monitor> {
    app.primary_monitor().ok().flatten()
}

#[cfg(not(nuvoraos_windows))]
pub fn primary_monitor(app: &AppHandle) -> Option<Monitor> {
    use std::sync::mpsc;
    if crate::state::on_main_thread() {
        return app.primary_monitor().ok().flatten();
    }
    let (tx, rx) = mpsc::channel();
    let handle = app.clone();
    if app
        .run_on_main_thread(move || {
            let _ = tx.send(handle.primary_monitor().ok().flatten());
        })
        .is_err()
    {
        return None;
    }
    rx.recv_timeout(std::time::Duration::from_secs(3)).ok().flatten()
}

fn sanitize_for_label(raw: &str) -> String {
    raw.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect()
}

fn same_monitor(a: &Monitor, b: &Monitor) -> bool {
    *a.position() == *b.position() && *a.size() == *b.size()
}

fn find_primary_index(app: &AppHandle, monitors: &[Monitor]) -> usize {
    if let Some(primary) = primary_monitor(app) {
        if let Some(i) = monitors.iter().position(|m| same_monitor(m, &primary)) {
            return i;
        }
    }
    0
}

fn mode_and_id_keys(kind: WindowKind) -> (&'static str, &'static str) {
    match kind {
        WindowKind::Dock => ("nuvoraos-dock-monitor-mode", "nuvoraos-dock-monitor-id"),
        WindowKind::Notch => ("nuvoraos-notch-monitor-mode", "nuvoraos-notch-monitor-id"),
    }
}

pub fn resolve_target_monitor(app: &AppHandle, kind: WindowKind) -> Option<Monitor> {
    let (mode_key, id_key) = mode_and_id_keys(kind);
    let mode = MonitorMode::from_setting(get_setting_str(app, mode_key).as_deref());

    if mode == MonitorMode::Specific {
        if let Some(chosen_id) = get_setting_str(app, id_key) {
            let monitors = available_monitors(app);
            if !monitors.is_empty() {
                if let Some(m) = monitors.iter().enumerate()
                    .find(|(i, m)| monitor_stable_id(m, *i) == chosen_id)
                    .map(|(_, m)| m.clone())
                {
                    return Some(m);
                }
            }
        }
    }

    primary_monitor(app)
}

pub fn monitor_for_window_label(app: &AppHandle, kind: WindowKind, label: &str) -> Option<Monitor> {
    match monitor_suffix(label) {
        Some(sanitized_id) => {
            let monitors = available_monitors(app);
            if monitors.is_empty() { return None; }
            monitors.iter().enumerate()
                .find(|(i, m)| sanitize_for_label(&monitor_stable_id(m, *i)) == sanitized_id)
                .map(|(_, m)| m.clone())
        }
        None => resolve_target_monitor(app, kind),
    }
}

fn mode_setting_keys(kind: WindowKind) -> (&'static str, &'static str) {
    match kind {
        WindowKind::Dock => ("nuvoraos-dock-mode", "nuvoraos-dock-mode-by-monitor"),
        WindowKind::Notch => ("nuvoraos-notch-mode", "nuvoraos-notch-mode-by-monitor"),
    }
}

/// The mode is a closed set (`fixed`/`smart`/`peek`). A settings file written
/// by an older build, a hand edit, or a per-monitor entry that was cleared can
/// leave the key empty or hold an unknown string. That used to travel straight
/// into `init_notch_window`, where only the literal `"fixed"` registers the
/// appbar: an empty mode therefore unregistered the notch's appbar/topmost
/// treatment and the notch stopped responding, sitting behind every other
/// window. Normalise once, here, so every caller sees a real mode.
pub fn normalize_mode(kind: WindowKind, mode: &str) -> String {
    match mode.trim() {
        "smart" | "auto-hide" => "smart".to_string(),
        "peek" => "peek".to_string(),
        "fixed" => "fixed".to_string(),
        // Fresh installs: smart dock, fixed notch.
        _ => if matches!(kind, WindowKind::Dock) { "smart" } else { "fixed" }.to_string(),
    }
}

/// Resolves which mode (fixed/smart/peek) a specific dock or notch window
/// should use. Per-monitor overrides live in a JSON map keyed by the same
/// stable monitor id used elsewhere (`nuvoraos-dock-mode-by-monitor` etc.);
/// a monitor without an entry falls back to the plain global mode setting.
///
/// The per-monitor rows only exist in Settings when the machine has more than
/// one monitor. With a single monitor an override left behind by an older build
/// (or by a laptop docked to an external screen and then undocked) could not be
/// edited or cleared anywhere: the dropdown showed the global mode while the
/// notch silently ran the stale one. Such an entry is ignored here so what the
/// settings say is what the notch does.
pub fn resolve_mode_for_label(app: &AppHandle, kind: WindowKind, label: &str) -> String {
    let (default_key, map_key) = mode_setting_keys(kind);
    let default_mode = normalize_mode(kind, &get_setting_str(app, default_key).unwrap_or_default());

    if available_monitors(app).len() < 2 {
        return default_mode;
    }
    let Some(monitor) = monitor_for_window_label(app, kind, label) else { return default_mode };
    let Some(monitor_id) = monitor.name().cloned() else { return default_mode };
    let Some(map_json) = get_setting_str(app, map_key) else { return default_mode };
    let Ok(map) = serde_json::from_str::<HashMap<String, String>>(&map_json) else { return default_mode };
    map.get(&monitor_id)
        .map(|m| normalize_mode(kind, m))
        .unwrap_or(default_mode)
}

/// Sets the mode override for whichever monitor a window is currently on,
/// so an in-notch/in-dock mode switcher affects only that screen.
pub fn set_mode_for_label(app: &AppHandle, kind: WindowKind, label: &str, mode: &str) -> Result<(), String> {
    let (default_key, map_key) = mode_setting_keys(kind);
    let normalized = normalize_mode(kind, mode);
    // With a single monitor `resolve_mode_for_label` ignores the per-monitor
    // map on purpose (stale overrides from older builds must not win). Writing
    // only the map here therefore threw the switch away: the next resolve read
    // the unchanged global key and the notch toggle snapped back to the old
    // mode. Persist to the global key in that case so both the switcher and
    // the Settings dropdown use the same source of truth.
    if available_monitors(app).len() < 2 {
        return crate::commands::save_setting_sync(
            app.clone(),
            default_key.to_string(),
            serde_json::Value::String(normalized),
        );
    }

    let monitor = monitor_for_window_label(app, kind, label).ok_or("no monitor for this window")?;
    let monitor_id = monitor.name().cloned().ok_or("monitor has no stable id")?;

    let mut map: HashMap<String, String> = get_setting_str(app, map_key)
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    map.insert(monitor_id, normalized);
    let json = serde_json::to_string(&map).map_err(|e| e.to_string())?;
    crate::commands::save_setting_sync(app.clone(), map_key.to_string(), serde_json::Value::String(json))
}

pub fn list_monitors(app: &AppHandle) -> Vec<MonitorInfo> {
    let monitors = available_monitors(app);
    let primary_index = find_primary_index(app, &monitors);
    monitors.iter().enumerate().map(|(i, m)| {
        let pos = m.position();
        let size = m.size();
        MonitorInfo {
            id: monitor_stable_id(m, i),
            label: format!("Monitor {} ({}\u{d7}{})", i + 1, size.width, size.height),
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            is_primary: i == primary_index,
        }
    }).collect()
}

fn desired_extra_windows(app: &AppHandle, kind: WindowKind, monitors: &[Monitor]) -> HashMap<String, Monitor> {
    let mut desired = HashMap::new();
    let (mode_key, _) = mode_and_id_keys(kind);
    let mode = MonitorMode::from_setting(get_setting_str(app, mode_key).as_deref());
    if mode != MonitorMode::All {
        return desired;
    }

    let primary_index = find_primary_index(app, monitors);
    for (i, m) in monitors.iter().enumerate() {
        if i == primary_index {
            continue;
        }
        let id = sanitize_for_label(&monitor_stable_id(m, i));
        let label = match kind {
            WindowKind::Dock => dock_label_for_monitor(&id),
            WindowKind::Notch => notch_label_for_monitor(&id),
        };
        desired.insert(label, m.clone());
    }
    desired
}

fn destroy_monitor_window(app: &AppHandle, label: &str) {
    if let Some(win) = app.get_webview_window(label) {
        #[cfg(nuvoraos_windows)]
        if let Ok(hwnd) = win.hwnd() {
            crate::services::unregister_appbar_native(hwnd);
        }
        let _ = win.destroy();
    }
    clear_window_state(label);
    crate::memory_saver::trim_soon();
}

fn sync_kind(app: &AppHandle, kind: WindowKind, monitors: &[Monitor]) {
    let desired = if kind == WindowKind::Dock {
        let dock_enabled = get_setting_str(app, "nuvoraos-dock-enabled").map(|v| v == "true").unwrap_or(true);
        if !dock_enabled { HashMap::new() } else { desired_extra_windows(app, kind, monitors) }
    } else {
        desired_extra_windows(app, kind, monitors)
    };

    let is_extra_label_of_kind = |label: &str| -> bool {
        monitor_suffix(label).is_some() && match kind {
            WindowKind::Dock => is_dock_label(label),
            WindowKind::Notch => is_notch_label(label),
        }
    };

    let existing: Vec<String> = app.webview_windows().keys()
        .filter(|l| is_extra_label_of_kind(l))
        .cloned()
        .collect();

    for label in &existing {
        if !desired.contains_key(label) {
            destroy_monitor_window(app, label);
        }
    }

    for (label, monitor) in &desired {
        if app.get_webview_window(label).is_none() && begin_monitor_spawn(label) {
            crate::services::create_monitor_window(app, kind, label, monitor);
        }
    }
}

fn in_flight_monitor_spawns() -> &'static std::sync::Mutex<std::collections::HashSet<String>> {
    static SET: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> =
        std::sync::OnceLock::new();
    SET.get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()))
}

fn begin_monitor_spawn(label: &str) -> bool {
    in_flight_monitor_spawns()
        .lock()
        .map(|mut set| set.insert(label.to_string()))
        .unwrap_or(false)
}

pub fn finish_monitor_spawn(label: &str) {
    if let Ok(mut set) = in_flight_monitor_spawns().lock() {
        set.remove(label);
    }
}

pub fn sync_monitor_windows(app: &AppHandle) {
    if MONITOR_SYNC_IN_PROGRESS.swap(true, Ordering::SeqCst) {
        return;
    }

    let monitors = available_monitors(app);
    if !monitors.is_empty() {
        sync_kind(app, WindowKind::Dock, &monitors);
        sync_kind(app, WindowKind::Notch, &monitors);
        let _ = app.emit("monitors-changed", ());
    }

    MONITOR_SYNC_IN_PROGRESS.store(false, Ordering::SeqCst);
}
