use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

pub const SETTINGS_KEY: &str = "nuvoraos-desktop-widgets";
pub const CHANGED_EVENT: &str = "desktop-widgets-changed";

pub const WIDGET_SPECS: &[(&str, f64, f64)] = &[
    ("clock", 232.0, 124.0),
    ("weather", 232.0, 126.0),
    ("system", 248.0, 146.0),
    ("media", 272.0, 114.0),
    ("note", 240.0, 182.0),
    ("water", 238.0, 134.0),
    ("calendar", 242.0, 204.0),
    ("pomodoro", 238.0, 138.0),
    ("prayer", 244.0, 154.0),
];

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct WidgetPlacement {
    pub x: f64,
    pub y: f64,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub locked: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DesktopWidgetsState {
    #[serde(default)]
    pub enabled: Vec<String>,
    #[serde(default)]
    pub positions: HashMap<String, WidgetPlacement>,
}

static STATE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static BUILDING: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
static MOVE_GEN: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();
static SPAWNED_AT: OnceLock<Mutex<HashMap<String, Instant>>> = OnceLock::new();
static MOVE_COUNTER: AtomicU64 = AtomicU64::new(1);

fn state_lock() -> &'static Mutex<()> {
    STATE_LOCK.get_or_init(|| Mutex::new(()))
}

fn building_set() -> &'static Mutex<HashSet<String>> {
    BUILDING.get_or_init(|| Mutex::new(HashSet::new()))
}

fn move_gen_map() -> &'static Mutex<HashMap<String, u64>> {
    MOVE_GEN.get_or_init(|| Mutex::new(HashMap::new()))
}

fn spawned_at_map() -> &'static Mutex<HashMap<String, Instant>> {
    SPAWNED_AT.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn widget_spec(id: &str) -> Option<(&'static str, f64, f64)> {
    WIDGET_SPECS.iter().copied().find(|(k, _, _)| *k == id)
}

pub fn label_for(id: &str) -> String {
    format!("widget-{id}")
}

pub fn load_state(app: &AppHandle) -> DesktopWidgetsState {
    let raw = crate::utils::get_setting_str(app, SETTINGS_KEY);
    let Some(text) = raw else {
        return DesktopWidgetsState::default();
    };
    let mut parsed: DesktopWidgetsState = serde_json::from_str(&text).unwrap_or_default();
    // Filter out unknown widget ids and duplicates
    let mut seen = HashSet::new();
    parsed.enabled.retain(|id| widget_spec(id).is_some() && seen.insert(id.clone()));
    parsed.positions.retain(|id, _| widget_spec(id).is_some());
    parsed
}

fn save_state(app: &AppHandle, state: &DesktopWidgetsState) -> Result<(), String> {
    let json = serde_json::to_string(state).map_err(|e| e.to_string())?;
    crate::commands::save_setting_sync(
        app.clone(),
        SETTINGS_KEY.to_string(),
        serde_json::Value::String(json),
    )?;
    let _ = app.emit(CHANGED_EVENT, state);
    Ok(())
}

fn default_position_for(app: &AppHandle, id: &str) -> WidgetPlacement {
    let (_, w, h) = widget_spec(id).unwrap_or(("clock", 224.0, 120.0));
    let slot = WIDGET_SPECS.iter().position(|(k, _, _)| *k == id).unwrap_or(0);

    let (scale, work_left, work_top, work_right, work_bottom) = crate::monitors::primary_monitor(app)
        .map(|m| {
            let s = m.scale_factor().max(0.5);
            let wa = m.work_area();
            let left = wa.position.x as f64;
            let top = wa.position.y as f64;
            let right = left + wa.size.width as f64;
            let bottom = top + wa.size.height as f64;
            (s, left, top, right, bottom)
        })
        .unwrap_or((1.0, 0.0, 0.0, 1920.0, 1040.0));

    let gap = 14.0 * scale;
    let margin_right = 28.0 * scale;
    let col_step = 286.0 * scale;
    let mut col = 0usize;
    let mut y = work_top + 64.0 * scale;

    for &(_, _, prev_h) in WIDGET_SPECS.iter().take(slot) {
        y += prev_h * scale + gap;
        if y + h * scale > work_bottom - 48.0 * scale {
            col += 1;
            y = work_top + 64.0 * scale;
        }
    }
    if y + h * scale > work_bottom - 48.0 * scale {
        col += 1;
        y = work_top + 64.0 * scale;
    }

    let x = (work_right - w * scale - margin_right - (col as f64) * col_step)
        .max(work_left + 16.0 * scale);

    WidgetPlacement {
        x: x.round(),
        y: y.round(),
        pinned: false,
        locked: false,
    }
}

fn clamp_placement(app: &AppHandle, id: &str, placement: WidgetPlacement) -> WidgetPlacement {
    let (_, w, h) = widget_spec(id).unwrap_or(("clock", 224.0, 120.0));
    let min_visible = 48.0;

    let mut monitors: Vec<(f64, f64, f64, f64, f64)> = crate::monitors::available_monitors(app)
        .into_iter()
        .map(|m| {
            let scale = m.scale_factor().max(0.5);
            let wa = m.work_area();
            let left = wa.position.x as f64;
            let top = wa.position.y as f64;
            let right = left + wa.size.width as f64;
            let bottom = top + wa.size.height as f64;
            (scale, left, top, right, bottom)
        })
        .collect();

    if monitors.is_empty() {
        if let Some(m) = crate::monitors::primary_monitor(app) {
            let scale = m.scale_factor().max(0.5);
            let wa = m.work_area();
            let left = wa.position.x as f64;
            let top = wa.position.y as f64;
            let right = left + wa.size.width as f64;
            let bottom = top + wa.size.height as f64;
            monitors.push((scale, left, top, right, bottom));
        }
    }

    if monitors.is_empty() {
        return placement;
    }

    let is_visible_on_any = monitors.iter().any(|&(scale, left, top, right, bottom)| {
        let overlap_x = (placement.x + w * scale).min(right) - placement.x.max(left);
        let overlap_y = (placement.y + h * scale).min(bottom) - placement.y.max(top);
        overlap_x >= min_visible * scale && overlap_y >= min_visible * scale
    });

    if is_visible_on_any {
        placement
    } else {
        let mut fallback = default_position_for(app, id);
        fallback.pinned = placement.pinned;
        fallback.locked = placement.locked;
        fallback
    }
}

#[cfg(nuvoraos_windows)]
unsafe fn apply_toolwindow_style(hwnd: windows::Win32::Foundation::HWND) {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
    };
    let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as usize;
    let next = (ex | (WS_EX_TOOLWINDOW.0 as usize)) & !(WS_EX_APPWINDOW.0 as usize);
    if ex != next {
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next as isize);
        let _ = SetWindowPos(
            hwnd,
            None,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
}

#[cfg(nuvoraos_windows)]
unsafe fn find_desktop_host_hwnd() -> Option<windows::Win32::Foundation::HWND> {
    use windows::core::w;
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowExW, FindWindowW};

    let progman = FindWindowW(w!("Progman"), None).ok();
    if let Some(pm) = progman {
        if !pm.is_invalid() {
            if let Ok(def_view) = FindWindowExW(Some(pm), None, w!("SHELLDLL_DefView"), None) {
                if !def_view.is_invalid() {
                    return Some(pm);
                }
            }
        }
    }

    let mut cur = FindWindowExW(None, None, w!("WorkerW"), None).ok();
    for _ in 0..64 {
        let Some(worker) = cur else { break };
        if worker.is_invalid() {
            break;
        }
        if let Ok(def_view) = FindWindowExW(Some(worker), None, w!("SHELLDLL_DefView"), None) {
            if !def_view.is_invalid() {
                return Some(worker);
            }
        }
        cur = FindWindowExW(None, Some(worker), w!("WorkerW"), None).ok();
    }

    progman.filter(|h| !h.is_invalid())
}

#[cfg(nuvoraos_windows)]
unsafe fn insert_after_for_desktop_layer(
    hwnd: windows::Win32::Foundation::HWND,
) -> windows::Win32::Foundation::HWND {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindow, GetWindowLongPtrW, GWL_EXSTYLE, GW_HWNDPREV, HWND_TOP, WS_EX_TOPMOST,
    };

    let Some(desktop_host) = find_desktop_host_hwnd() else {
        return HWND_TOP;
    };

    let mut cur = desktop_host;
    for _ in 0..64 {
        let Ok(prev) = GetWindow(cur, GW_HWNDPREV) else {
            return HWND_TOP;
        };
        if prev.is_invalid() {
            return HWND_TOP;
        }
        if prev == hwnd {
            cur = prev;
            continue;
        }
        let ex = GetWindowLongPtrW(prev, GWL_EXSTYLE) as usize;
        if ex & (WS_EX_TOPMOST.0 as usize) != 0 {
            return HWND_TOP;
        }
        return prev;
    }

    HWND_TOP
}

#[cfg(nuvoraos_windows)]
fn apply_desktop_layer(win: &WebviewWindow, pinned: bool, bring_to_top: bool) {
    if let Ok(hwnd) = win.hwnd() {
        unsafe {
            use windows::Win32::UI::WindowsAndMessaging::{
                GetWindowLongPtrW, IsIconic, SetWindowPos, ShowWindow, GWL_EXSTYLE, HWND_NOTOPMOST,
                HWND_TOP, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
                SW_RESTORE, SW_SHOWNOACTIVATE, WS_EX_TOPMOST,
            };
            apply_toolwindow_style(hwnd);
            if IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            if pinned {
                let _ = SetWindowPos(
                    hwnd,
                    Some(HWND_TOPMOST),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
            } else {
                let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as usize;
                if ex & (WS_EX_TOPMOST.0 as usize) != 0 {
                    let _ = SetWindowPos(
                        hwnd,
                        Some(HWND_NOTOPMOST),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                }
                let z = if bring_to_top {
                    HWND_TOP
                } else {
                    insert_after_for_desktop_layer(hwnd)
                };
                let _ = SetWindowPos(
                    hwnd,
                    Some(z),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
            }
        }
        let _ = win.with_webview(|webview| unsafe {
            let _ = webview.controller().SetIsVisible(true);
            let _ = webview.controller().NotifyParentWindowPositionChanged();
        });
    }
}

#[cfg(not(nuvoraos_windows))]
fn apply_desktop_layer(_win: &WebviewWindow, _pinned: bool, _bring_to_top: bool) {}

fn present_widget(win: &WebviewWindow, placement: &WidgetPlacement, bring_to_top: bool) {
    #[cfg(nuvoraos_windows)]
    if let Ok(hwnd) = win.hwnd() {
        unsafe {
            apply_toolwindow_style(hwnd);
        }
    }
    let _ = win.set_always_on_top(placement.pinned);
    let _ = win.set_position(tauri::PhysicalPosition::new(
        placement.x.round() as i32,
        placement.y.round() as i32,
    ));
    let _ = win.show();
    apply_desktop_layer(win, placement.pinned, bring_to_top);
}

fn spawn_or_show_widget(
    app: &AppHandle,
    id: &str,
    placement: &WidgetPlacement,
    bring_to_top: bool,
) -> Result<(), String> {
    let Some((_, width, height)) = widget_spec(id) else {
        return Err(format!("Unknown widget: {id}"));
    };
    let placement = clamp_placement(app, id, placement.clone());
    if bring_to_top {
        if let Ok(mut map) = spawned_at_map().lock() {
            map.insert(id.to_string(), Instant::now());
        }
    }
    let label = label_for(id);

    if let Some(existing) = app.get_webview_window(&label) {
        let p = placement.clone();
        let _ = app.run_on_main_thread(move || {
            present_widget(&existing, &p, bring_to_top);
        });
        crate::diagnostics::log(&format!(
            "widget shown (existing): {id} @ ({},{})",
            placement.x, placement.y
        ));
        return Ok(());
    }

    {
        let mut guard = building_set().lock().map_err(|e| e.to_string())?;
        if !guard.insert(id.to_string()) {
            return Ok(());
        }
    }

    let url = WebviewUrl::App(format!("widget.html?id={id}").into());
    // Build on the calling background/async thread (never inside run_on_main_thread)
    // to match on_demand_windows.rs and avoid WebView2 creation deadlocks on Windows.
    let build_res = WebviewWindowBuilder::new(app, &label, url)
        .title(format!("NuvoraOS Widget - {id}"))
        .inner_size(width, height)
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .closable(true)
        .always_on_top(placement.pinned)
        .visible_on_all_workspaces(true)
        .focused(false)
        .skip_taskbar(true)
        .shadow(false)
        .visible(false)
        .build();

    if let Ok(mut guard) = building_set().lock() {
        guard.remove(id);
    }

    let win = match build_res {
        Ok(w) => w,
        Err(e) => {
            crate::diagnostics::log(&format!("widget build failed ({id}): {e}"));
            return Err(format!("Failed to create widget window {id}: {e}"));
        }
    };

    // Re-check enabled state and shutdown after async build so toggling off
    // mid-build cannot leave a ghost window visible.
    if crate::state::SHUTTING_DOWN.load(Ordering::Relaxed)
        || !load_state(app).enabled.iter().any(|e| e == id)
    {
        let _ = win.destroy();
        return Ok(());
    }

    let win_present = win.clone();
    let p_present = placement.clone();
    let _ = app.run_on_main_thread(move || {
        present_widget(&win_present, &p_present, bring_to_top);
    });
    crate::diagnostics::log(&format!(
        "widget created: {id} @ ({},{}) pinned={}",
        placement.x, placement.y, placement.pinned
    ));

    let win_for_events = win.clone();
    let app_for_events = app.clone();
    let id_owned = id.to_string();
    win.on_window_event(move |event| match event {
        WindowEvent::Moved(phys_pos) => {
            let px = phys_pos.x as f64;
            let py = phys_pos.y as f64;
            let gen = MOVE_COUNTER.fetch_add(1, Ordering::Relaxed);
            if let Ok(mut map) = move_gen_map().lock() {
                map.insert(id_owned.clone(), gen);
            }
            let ah = app_for_events.clone();
            let id_save = id_owned.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                let is_latest = move_gen_map()
                    .lock()
                    .ok()
                    .and_then(|m| m.get(&id_save).copied())
                    == Some(gen);
                if !is_latest {
                    return;
                }
                let Ok(_guard) = state_lock().lock() else {
                    return;
                };
                let mut state = load_state(&ah);
                if !state.enabled.iter().any(|e| e == &id_save) {
                    return;
                }
                let entry = state
                    .positions
                    .entry(id_save.clone())
                    .or_insert_with(|| default_position_for(&ah, &id_save));
                if (entry.x - px).abs() < 0.5 && (entry.y - py).abs() < 0.5 {
                    return;
                }
                entry.x = px;
                entry.y = py;
                let _ = save_state(&ah, &state);
            });
        }
        WindowEvent::Focused(false) => {
            let recently_spawned = spawned_at_map()
                .lock()
                .ok()
                .and_then(|m| m.get(&id_owned).copied())
                .is_some_and(|at| at.elapsed() < Duration::from_millis(900));
            if recently_spawned {
                return;
            }
            let state = load_state(&app_for_events);
            let pinned = state.positions.get(&id_owned).map(|p| p.pinned).unwrap_or(false);
            if !pinned {
                apply_desktop_layer(&win_for_events, false, false);
            }
        }
        WindowEvent::CloseRequested { .. } => {
            if let Ok(_guard) = state_lock().lock() {
                let mut state = load_state(&app_for_events);
                if state.enabled.iter().any(|e| e == &id_owned) {
                    state.enabled.retain(|e| e != &id_owned);
                    let _ = save_state(&app_for_events, &state);
                }
            }
        }
        _ => {}
    });

    Ok(())
}

#[tauri::command]
pub fn desktop_widgets_list(app: AppHandle) -> DesktopWidgetsState {
    load_state(&app)
}

#[tauri::command]
pub async fn desktop_widget_toggle(app: AppHandle, id: String) -> Result<DesktopWidgetsState, String> {
    if widget_spec(&id).is_none() {
        return Err(format!("Unknown widget: {id}"));
    }
    let (next_state, spawn_placement, should_destroy) = {
        let _guard = state_lock().lock().map_err(|e| e.to_string())?;
        let mut state = load_state(&app);
        if state.enabled.iter().any(|e| e == &id) {
            state.enabled.retain(|e| e != &id);
            save_state(&app, &state)?;
            (state, None, true)
        } else {
            let placement = state
                .positions
                .entry(id.clone())
                .or_insert_with(|| default_position_for(&app, &id))
                .clone();
            state.enabled.push(id.clone());
            save_state(&app, &state)?;
            (state, Some(placement), false)
        }
    };

    if should_destroy {
        if let Some(w) = app.get_webview_window(&label_for(&id)) {
            let _ = w.destroy();
            crate::diagnostics::log(&format!("widget closed: {id}"));
            crate::memory_saver::trim_soon();
        }
    } else if let Some(placement) = spawn_placement {
        let ah = app.clone();
        let id_c = id.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(err) = spawn_or_show_widget(&ah, &id_c, &placement, true) {
                crate::diagnostics::log(&format!("widget toggle spawn error ({id_c}): {err}"));
            }
        });
    }

    Ok(next_state)
}

#[tauri::command]
pub fn desktop_widget_set_pinned(
    app: AppHandle,
    id: String,
    pinned: bool,
) -> Result<DesktopWidgetsState, String> {
    if widget_spec(&id).is_none() {
        return Err(format!("Unknown widget: {id}"));
    }
    let state = {
        let _guard = state_lock().lock().map_err(|e| e.to_string())?;
        let mut state = load_state(&app);
        let entry = state
            .positions
            .entry(id.clone())
            .or_insert_with(|| default_position_for(&app, &id));
        entry.pinned = pinned;
        save_state(&app, &state)?;
        state
    };
    if let Some(win) = app.get_webview_window(&label_for(&id)) {
        let _ = win.set_always_on_top(pinned);
        apply_desktop_layer(&win, pinned, pinned);
    }
    Ok(state)
}

#[tauri::command]
pub fn desktop_widget_set_locked(
    app: AppHandle,
    id: String,
    locked: bool,
) -> Result<DesktopWidgetsState, String> {
    if widget_spec(&id).is_none() {
        return Err(format!("Unknown widget: {id}"));
    }
    let state = {
        let _guard = state_lock().lock().map_err(|e| e.to_string())?;
        let mut state = load_state(&app);
        let entry = state
            .positions
            .entry(id.clone())
            .or_insert_with(|| default_position_for(&app, &id));
        entry.locked = locked;
        save_state(&app, &state)?;
        state
    };
    Ok(state)
}

#[tauri::command]
pub fn desktop_widget_reset_pos(app: AppHandle, id: String) -> Result<DesktopWidgetsState, String> {
    if widget_spec(&id).is_none() {
        return Err(format!("Unknown widget: {id}"));
    }
    let (state, placement) = {
        let _guard = state_lock().lock().map_err(|e| e.to_string())?;
        let mut state = load_state(&app);
        let (pinned, locked) = state
            .positions
            .get(&id)
            .map(|p| (p.pinned, p.locked))
            .unwrap_or((false, false));
        let mut fresh = default_position_for(&app, &id);
        fresh.pinned = pinned;
        fresh.locked = locked;
        state.positions.insert(id.clone(), fresh.clone());
        save_state(&app, &state)?;
        (state, fresh)
    };
    if let Some(win) = app.get_webview_window(&label_for(&id)) {
        let _ = win.set_position(tauri::LogicalPosition::new(placement.x, placement.y));
    }
    Ok(state)
}

#[tauri::command]
pub fn desktop_widgets_close_all(app: AppHandle) -> Result<DesktopWidgetsState, String> {
    let state = {
        let _guard = state_lock().lock().map_err(|e| e.to_string())?;
        let mut state = load_state(&app);
        state.enabled.clear();
        save_state(&app, &state)?;
        state
    };
    destroy_all_windows(&app);
    crate::memory_saver::trim_soon();
    Ok(state)
}

pub fn destroy_all_windows(app: &AppHandle) {
    for (label, win) in app.webview_windows() {
        if label.starts_with("widget-") {
            let _ = win.destroy();
        }
    }
}

pub fn restore_visible(app: &AppHandle) {
    let state = load_state(app);
    if state.enabled.is_empty() {
        return;
    }
    for id in state.enabled {
        let label = label_for(&id);
        let Some(win) = app.get_webview_window(&label) else { continue };
        let pinned = state.positions.get(&id).map(|p| p.pinned).unwrap_or(false);
        let win_c = win.clone();
        let _ = app.run_on_main_thread(move || {
            let _ = win_c.show();
            apply_desktop_layer(&win_c, pinned, false);
        });
    }
}

pub fn restore_on_startup(app: &AppHandle) {
    let ah = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(1200));
        if crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
            return;
        }
        let state = load_state(&ah);
        if state.enabled.is_empty() {
            return;
        }
        for id in state.enabled {
            let placement = state
                .positions
                .get(&id)
                .cloned()
                .unwrap_or_else(|| default_position_for(&ah, &id));
            let placement = clamp_placement(&ah, &id, placement);
            if let Err(err) = spawn_or_show_widget(&ah, &id, &placement, false) {
                crate::diagnostics::log(&format!("desktop widget restore failed: {err}"));
            }
            std::thread::sleep(std::time::Duration::from_millis(120));
        }
    });
}
