use tauri::{AppHandle, Emitter, Manager, Window};
use tauri_plugin_dialog::DialogExt;
#[cfg(nuvoraos_windows)]
use windows::core::Interface;
#[cfg(nuvoraos_windows)]
use windows::Win32::Foundation::{HWND, LPARAM};
#[cfg(nuvoraos_windows)]
use windows::Win32::UI::WindowsAndMessaging::EnumWindows;
// `AtomicBool` is used across both Windows and Linux (e.g. `KEEP_AWAKE_ACTIVE`).
use std::sync::atomic::AtomicBool;
use std::sync::atomic::Ordering;

use crate::types::{MediaInfo, IntRect, AppInfo, BrightnessChangeEvent};
#[cfg(nuvoraos_windows)]
use crate::types::{WifiStatus, AudioSessionInfo, VolumeChangeEvent};
use crate::state::*;
use crate::utils::*;
#[cfg(nuvoraos_windows)]
use crate::services::{register_appbar, register_dock_appbar, sync_overlays, unregister_appbar_native, enum_windows_proc};
use std::collections::HashMap;

// Linux (and every non-Windows target) fills in the commands that are pure
// Win32/WebView2 integration with real desktop equivalents or honest no-ops.
#[cfg(not(nuvoraos_windows))]
pub use crate::commands_unix::*;

#[tauri::command]
pub async fn set_menu_open(open: bool, rect: Option<IntRect>) {
    MENU_IS_OPEN.store(open, Ordering::Relaxed);
    // Keeping a timestamp makes the flag self-healing: the watchdog clears it
    // when the UI stops refreshing it, so a dead menu can never leave the dock
    // window swallowing every click over the taskbar. The dock re-sends this
    // while a menu is on screen.
    MENU_LAST_SET_MS.store(crate::services::now_ms(), Ordering::Relaxed);
    if let Ok(mut r) = MENU_RECT.lock() {
        *r = rect;
    }
}

/// Shows the app's own Windows menu (the one Explorer and the taskbar use)
/// instead of NuvoraOS's menu. Blocks until the menu closes, so the dock keeps its
/// "menu is open" flag up while the promise is pending.
#[tauri::command]
pub async fn show_native_app_menu(path: String, name: Option<String>) -> Result<(), String> {
    crate::diagnostics::log(&format!("menu: native menu requested for {path} ({name:?})"));
    let result = tauri::async_runtime::spawn_blocking(move || {
        crate::shell_menu::show_app_menu(&path, name.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Err(err) = &result {
        crate::diagnostics::log(&format!("menu: native menu failed: {err}"));
    }
    result
}

#[cfg(nuvoraos_windows)]
/// The window the user was typing in before NuvoraOS borrowed the keyboard for an
/// inline input (launcher, timer field, ...). Handed back when the input closes
/// so focus never gets parked on an always-on-top NuvoraOS surface.
static PREV_FOREGROUND: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn set_window_keyboard_focus(window: Window, enabled: bool, restore_previous: Option<bool>) {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowLongPtrW, GetWindowThreadProcessId, IsWindow,
        SetForegroundWindow, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_NOACTIVATE,
    };
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd_val = hwnd.0 as isize;
    if let Ok(mut label) = crate::state::KEYBOARD_FOCUS_LABEL.lock() {
        if enabled {
            *label = Some(window.label().to_string());
            crate::state::KEYBOARD_FOCUS_HWND.store(hwnd_val, Ordering::Relaxed);
        } else if label.as_deref() == Some(window.label()) {
            *label = None;
            let _ = crate::state::KEYBOARD_FOCUS_HWND.compare_exchange(
                hwnd_val,
                0,
                Ordering::Relaxed,
                Ordering::Relaxed,
            );
        }
    }
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as usize;
        let noactivate = WS_EX_NOACTIVATE.0 as usize;
        if enabled {
            // Remember the app the user is coming from, but never remember one
            // of our own windows: that would restore focus onto the dock.
            let fg = GetForegroundWindow();
            let mut pid = 0u32;
            GetWindowThreadProcessId(fg, Some(&mut pid));
            if !fg.0.is_null() && pid != std::process::id() {
                PREV_FOREGROUND.store(fg.0 as isize, Ordering::Relaxed);
            }
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (ex & !noactivate) as isize);
            let _ = SetForegroundWindow(hwnd);
        } else {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (ex | noactivate) as isize);
            let prev = PREV_FOREGROUND.swap(0, Ordering::Relaxed);
            // Only hand activation back to the previous app when dismissing without
            // launching/Alt-Tabbing, AND only while our window still actually holds focus.
            if restore_previous.unwrap_or(true) && prev != 0 {
                let current = GetForegroundWindow();
                if current == hwnd {
                    let target = HWND(prev as *mut _);
                    if IsWindow(Some(target)).as_bool() {
                        let _ = SetForegroundWindow(target);
                    }
                }
            }
        }
    }
}

#[tauri::command]
pub async fn set_dock_hovered(window: Window, hovered: bool) {
    crate::state::set_flag(crate::state::dock_hovered(), window.label(), hovered);
    crate::memory_saver::set_busy(hovered);
    if hovered {
        crate::idle_freeze::wake_now(window.app_handle());
    }
}

#[tauri::command]
pub async fn set_notch_hovered(window: Window, hovered: bool) {
    crate::state::set_flag(crate::state::notch_hovered(), window.label(), hovered);
    crate::memory_saver::set_busy(hovered);
    if hovered {
        crate::idle_freeze::wake_now(window.app_handle());
    }
}

#[tauri::command]
pub async fn set_notch_hidden(window: Window, hidden: bool) {
    crate::state::set_flag(crate::state::notch_hidden(), window.label(), hidden);
}

#[tauri::command]
pub async fn set_dock_dragging(dragging: bool) {
    crate::state::DOCK_IS_DRAGGING.store(dragging, Ordering::Relaxed);
}

/// The overlay windows are far bigger than what they draw: the dock window
/// spans the screen and is ~600 CSS px tall while the pill is a ~54 px strip
/// pinned to its bottom, and the notch window is a 900x525 sheet around a small
/// panel. The webview reports which part of that sheet is real content; every
/// other pixel must stay click-through.
///
/// That report is in CSS pixels and can be stale, scaled or plain wrong (while
/// the dock slides in/out it lands outside the window). Clamp it to the window
/// instead of trusting it: a rect outside the window can never receive a click
/// anyway, and a bogus one used to leave the whole surface click-through, which
/// is exactly "I click the dock and nothing happens".
fn clamp_region(window: &Window, rect: IntRect) -> IntRect {
    if rect.width <= 0 || rect.height <= 0 {
        return rect;
    }
    let (Ok(size), scale) = (window.outer_size(), window.scale_factor().unwrap_or(1.0)) else {
        return rect;
    };
    if scale <= 0.0 {
        return rect;
    }
    let css_w = (size.width as f64 / scale).round() as i32;
    let css_h = (size.height as f64 / scale).round() as i32;
    let x0 = rect.x.clamp(0, css_w);
    let y0 = rect.y.clamp(0, css_h);
    let x1 = (rect.x + rect.width).clamp(0, css_w);
    let y1 = (rect.y + rect.height).clamp(0, css_h);
    if x1 <= x0 || y1 <= y0 {
        // None of the reported content is inside the window (the pill slid out
        // of view). An empty rect keeps the surface click-through on purpose.
        return IntRect { x: rect.x, y: rect.y, width: 0, height: 0 };
    }
    IntRect { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

#[tauri::command]
pub async fn update_dock_rect(window: Window, rect: IntRect) {
    let rect = clamp_region(&window, rect);
    if let Ok(mut m) = crate::state::dock_rects().lock() {
        m.insert(window.label().to_string(), rect);
    }
}

#[tauri::command]
pub async fn update_notch_rect(window: Window, rect: IntRect) {
    let rect = clamp_region(&window, rect);
    if let Ok(mut m) = crate::state::notch_rects().lock() {
        m.insert(window.label().to_string(), rect);
    }
}

#[tauri::command]
pub fn set_window_height(window: Window, height: f64) {
    if let Ok(scale_factor) = window.scale_factor() {
        if let Ok(physical_size) = window.inner_size() {
            let logical_width = physical_size.width as f64 / scale_factor;
            let _ = window.set_size(tauri::LogicalSize::new(logical_width, height));
        }
    }
}

#[tauri::command]
pub fn resize_settings_window(app: AppHandle, width: f64, height: f64) {
    if let Some(win) = app.get_webview_window("settings") {
        // The window is sized in logical pixels but the request scales with the
        // UI scale, so at 150%/175% on a 1080p panel "860 x 660 x scale" is
        // taller than the screen and the bottom of every tab (and its controls)
        // ends up off-screen with no way to scroll to it. Clamp to the monitor
        // work area, then re-centre so the smaller window is not left hanging
        // off an edge.
        let mut w = width;
        let mut h = height;
        if let Ok(Some(monitor)) = win.current_monitor() {
            let logical = monitor.size().to_logical::<f64>(monitor.scale_factor());
            // ~48 px keeps the title bar and the taskbar/panel clear.
            w = w.min((logical.width - 16.0).max(480.0));
            h = h.min((logical.height - 48.0).max(360.0));
        }
        let _ = win.set_size(tauri::LogicalSize::new(w, h));
        let _ = win.center();
    }
}

#[tauri::command]
pub fn set_ignore_cursor_events(window: Window, ignore: bool) {
    let _ = window.set_ignore_cursor_events(ignore);
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn init_dock(app: AppHandle, mode: String) {
    // Backend guard: bail if dock is disabled in settings.
    let enabled = get_setting_str(&app, "nuvoraos-dock-enabled")
        .unwrap_or_else(|| "true".to_string());
    if enabled != "true" {
        if let Some(dock_win) = app.get_webview_window("dock") {
            let _ = dock_win.hide();
            crate::state::set_flag(crate::state::dock_appbar_registered(), "dock", false);
        }
        return;
    }

    if let Some(dock_win) = app.get_webview_window("dock") {
        init_dock_window(&app, dock_win, &mode).await;
    }
}

#[cfg(nuvoraos_windows)]
pub async fn init_dock_window(app: &AppHandle, dock_win: tauri::WebviewWindow, mode: &str) {
    let label = dock_win.label().to_string();
    let mode = crate::monitors::normalize_mode(crate::types::WindowKind::Dock, mode);
    let mode = mode.as_str();
    let was_visible = dock_win.is_visible().unwrap_or(false);

    // 1. Only park off-screen and pre-show when the window is unmeasured; if it
    // already has a valid outer_size, position it BEFORE showing so it never
    // starts its opening animation off-screen or jumps after appearing.
    if !was_visible {
        let ph = dock_win.outer_size().map(|s| s.height as i32).unwrap_or(0);
        if ph <= 10 {
            let _ = dock_win.set_position(tauri::PhysicalPosition::new(-32000, -32000));
            let _ = dock_win.show();
        }
    }
    if let Ok(hwnd) = dock_win.hwnd() { re_assert_topmost(hwnd); }

    // 2. Register as appbar (fixed) or manually position (auto-hide)
    if mode == "fixed" {
        // register_dock_appbar positions, shows, and emits "dock-positioned"
        register_dock_appbar(dock_win.clone());
    } else {
        let dock_clone = dock_win.clone();
        let app_clone = app.clone();
        let label_clone = label.clone();
        tauri::async_runtime::spawn(async move {
            for attempt in 0..20 {
                // Wait for monitor and window dimensions to be available.
                let hwnd_val = dock_clone.hwnd().map(|h| h.0 as isize).unwrap_or(0);
                let ph = dock_clone.outer_size().map(|s| s.height as i32).unwrap_or(0);
                let monitor_info = crate::monitors::monitor_for_window_label(dock_clone.app_handle(), crate::types::WindowKind::Dock, dock_clone.label()).map(|m| {
                    let s = m.size();
                    let p = m.position();
                    (tauri::PhysicalSize::new(s.width, s.height), tauri::PhysicalPosition::new(p.x, p.y))
                });

                if hwnd_val != 0 {
                    if let Some((m_size, m_pos)) = monitor_info {
                        if ph <= 10 {
                            if !dock_clone.is_visible().unwrap_or(false) {
                                let _ = dock_clone.set_position(tauri::PhysicalPosition::new(-32000, -32000));
                                let _ = dock_clone.show();
                            }
                            if attempt < 19 {
                                tokio::time::sleep(tokio::time::Duration::from_millis(120)).await;
                            }
                            continue;
                        }
                        let final_y = m_pos.y + m_size.height as i32 - ph;
                        unsafe {
                            use windows::Win32::UI::WindowsAndMessaging::{
                                SetWindowPos, SWP_NOZORDER, SWP_NOACTIVATE, SWP_FRAMECHANGED
                            };
                            use windows::Win32::Foundation::HWND;
                            let _ = SetWindowPos(
                                HWND(hwnd_val as *mut _), None,
                                m_pos.x, final_y,
                                m_size.width as i32, ph,
                                SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED
                            );
                        }
                        if let Ok(hwnd) = dock_clone.hwnd() { re_assert_topmost(hwnd); }
                        if !dock_clone.is_visible().unwrap_or(false) {
                            let _ = dock_clone.show();
                        }
                        let _ = app_clone.emit_to(label_clone.as_str(), "dock-positioned", true);
                        break;
                    }
                }
                if attempt < 19 {
                    tokio::time::sleep(tokio::time::Duration::from_millis(120)).await;
                }
            }
        });
    }

    // 3. Hide taskbar after showing dock (not before, so user always has something)
    set_taskbar_visibility(false, false);
    NATIVE_TASKBAR_HIDDEN.store(true, Ordering::Relaxed);
    crate::tray_icons::schedule_taskbar_layout_refresh();

    // 4. Only reset overlap state on initial reveal; re-running init on an
    // already-visible dock must not flash dock-overlap:false then true again.
    if !was_visible {
        crate::state::set_overlap(crate::state::dock_overlap(), &label, 0);
        let _ = app.emit_to(label.as_str(), "dock-overlap", false);
    }
    // Sync the maximized state so the adaptive dock expands right away.
    if label == "dock" {
        let _ = app.emit_to(label.as_str(), "dock-maximized", CURRENT_FOREGROUND_MAXIMIZED.load(Ordering::Relaxed));
    }
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn toggle_dock(app: AppHandle, enable: bool) {
    if let Some(dock_win) = app.get_webview_window("dock") {
        if enable {
            // Saved dock mode, smart on a fresh install.
            let saved_mode = crate::utils::get_setting_str(&app, "nuvoraos-dock-mode")
                .unwrap_or_else(|| "smart".to_string());
            init_dock(app.clone(), saved_mode).await;
        } else {
            let _ = dock_win.hide();
            if let Ok(hwnd) = dock_win.hwnd() {
                let hwnd_val = hwnd.0 as isize;
                tauri::async_runtime::spawn_blocking(move || {
                    unregister_appbar_native(HWND(hwnd_val as *mut _));
                });
            }
            crate::state::set_flag(crate::state::dock_appbar_registered(), "dock", false);
            set_taskbar_visibility(true, true);
            NATIVE_TASKBAR_HIDDEN.store(false, Ordering::Relaxed);

            // Re-sync other appbars
            if let Some(main_win) = app.get_webview_window("main") {
                if crate::state::get_flag(crate::state::main_appbar_registered(), "main") {
                    register_appbar(main_win);
                }
            }
        }
    }
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn sync_appbar(app: AppHandle) {
    let dock_enabled = get_setting_str(&app, "nuvoraos-dock-enabled")
        .unwrap_or_else(|| "true".to_string());
    for (label, win) in app.webview_windows() {
        if crate::state::is_notch_label(&label) {
            // Re-applies both the mode (fixed registers the appbar, smart/peek
            // unregisters it) and the geometry, which changed if the notch
            // position setting was just switched.
            let mode = crate::monitors::resolve_mode_for_label(&app, crate::types::WindowKind::Notch, &label);
            init_notch_window(&app, win, &mode).await;
        } else if crate::state::is_dock_label(&label) {
            if dock_enabled == "true" && crate::state::get_flag(crate::state::dock_appbar_registered(), &label) {
                register_dock_appbar(win);
            } else if let Ok(hwnd) = win.hwnd() {
                re_assert_topmost(hwnd);
            }
        }
    }
    sync_overlays(&app);
}

#[tauri::command]
pub async fn change_dock_mode(app: AppHandle, mode: String) {
    // A disabled dock keeps the mode in settings (init_dock applies it on re-enable),
    // just don't show it now.
    let enabled = get_setting_str(&app, "nuvoraos-dock-enabled").unwrap_or_else(|| "true".to_string());
    if enabled != "true" {
        return;
    }
    let labels: Vec<String> = app.webview_windows().keys()
        .filter(|l| crate::state::is_dock_label(l))
        .cloned()
        .collect();
    for label in labels {
        if let Some(dock_win) = app.get_webview_window(&label) {
            change_dock_mode_for_window(&app, dock_win, &mode).await;
        }
    }
}

#[cfg(nuvoraos_windows)]
async fn change_dock_mode_for_window(app: &AppHandle, dock_win: tauri::WebviewWindow, mode: &str) {
    let label = dock_win.label().to_string();
    if mode == "fixed" {
        register_dock_appbar(dock_win.clone());
    } else {
        let _ = dock_win.show();
        if let Ok(hwnd) = dock_win.hwnd() {
            let hwnd_val = hwnd.0 as isize;
            tauri::async_runtime::spawn_blocking(move || {
                unregister_appbar_native(HWND(hwnd_val as *mut _));
            });
            crate::state::set_flag(crate::state::dock_appbar_registered(), &label, false);

            let dock_clone = dock_win.clone();
            tauri::async_runtime::spawn(async move {
                for attempt in 0..10 {
                    // Never fall back to a hardcoded pixel height.
                    // Extract HWND as isize before any await (raw pointer is not Send).
                    let hwnd_val = dock_clone.hwnd().map(|h| h.0 as isize).unwrap_or(0);
                    let ph = dock_clone.outer_size().map(|s| s.height as i32).unwrap_or(0);
                    let monitor_info = crate::monitors::monitor_for_window_label(dock_clone.app_handle(), crate::types::WindowKind::Dock, dock_clone.label()).map(|m| {
                        let s = m.size();
                        let p = m.position();
                        (tauri::PhysicalSize::new(s.width, s.height), tauri::PhysicalPosition::new(p.x, p.y))
                    });

                    if hwnd_val != 0 {
                        if let Some((m_size, m_pos)) = monitor_info {
                            if ph <= 10 {
                                if attempt < 9 {
                                    tokio::time::sleep(tokio::time::Duration::from_millis(300)).await;
                                }
                                continue;
                            }
                            let final_y = m_pos.y + m_size.height as i32 - ph;
                            unsafe {
                                use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOZORDER, SWP_NOACTIVATE, SWP_FRAMECHANGED};
                                use windows::Win32::Foundation::HWND;
                                let _ = SetWindowPos(HWND(hwnd_val as *mut _), None, m_pos.x, final_y, m_size.width as i32, ph, SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
                            }
                            if let Ok(hwnd) = dock_clone.hwnd() { re_assert_topmost(hwnd); }
                            break;
                        }
                    }
                    if attempt < 9 {
                        tokio::time::sleep(tokio::time::Duration::from_millis(300)).await;
                    }
                }
            });
        }
    }

    // Ensure always on top and native taskbar stays hidden
    if let Ok(hwnd) = dock_win.hwnd() { re_assert_topmost(hwnd); }
    set_taskbar_visibility(false, false);
    NATIVE_TASKBAR_HIDDEN.store(true, Ordering::Relaxed);

    // Sync the current overlap state immediately to the frontend
    let current = crate::state::get_overlap(crate::state::dock_overlap(), &label);
    if current != -1 {
        let _ = app.emit_to(label.as_str(), "dock-overlap", current == 1);
    }
    if label == "dock" {
        let _ = app.emit_to(label.as_str(), "dock-maximized", CURRENT_FOREGROUND_MAXIMIZED.load(Ordering::Relaxed));
    }

    // Double sync after a short delay to catch any layout changes
    let dock_clone = dock_win.clone();
    let label_clone = label.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;
        if crate::state::get_flag(crate::state::dock_appbar_registered(), &label_clone) {
            register_dock_appbar(dock_clone);
        }
    });
}

#[tauri::command]
pub async fn change_notch_mode(app: AppHandle, mode: String) {
    let labels: Vec<String> = app.webview_windows().keys()
        .filter(|l| crate::state::is_notch_label(l))
        .cloned()
        .collect();
    for label in labels {
        if let Some(main_win) = app.get_webview_window(&label) {
            init_notch_window(&app, main_win, &mode).await;
        }
    }
}

#[cfg(nuvoraos_windows)]
pub async fn init_notch_window(app: &AppHandle, main_win: tauri::WebviewWindow, mode: &str) {
    let label = main_win.label().to_string();
    // A stale/empty `nuvoraos-notch-mode` must not reach the appbar branch below:
    // only `"fixed"` registers it, so an empty string silently unregistered
    // the notch and it stopped responding behind other windows.
    let mode = crate::monitors::normalize_mode(crate::types::WindowKind::Notch, mode);
    let mode = mode.as_str();
    // The native renderer owns the notch while it is running; keep the WebView
    // notch parked instead of re-showing it on top of the native one.
    if crate::native_notch::parks(&label) {
        let _ = main_win.hide();
        return;
    }
    crate::services::sync_notch_position_flag(app);
    let bottom_right = crate::services::notch_bottom_right(app);
    // The bottom-right pill is a small floating window, so it always needs the
    // appbar treatment (fixed size + anchored to the monitor corner) even when
    // the notch mode itself is smart/peek.
    if mode == "fixed" || bottom_right {
        register_appbar(main_win.clone());
    } else {
        let _ = main_win.show();
        if let Ok(hwnd) = main_win.hwnd() {
            let hwnd_val = hwnd.0 as isize;
            tauri::async_runtime::spawn_blocking(move || {
                unregister_appbar_native(HWND(hwnd_val as *mut _));
            });
            crate::state::set_flag(crate::state::main_appbar_registered(), &label, false);

            let main_clone = main_win.clone();
            let label_clone = label.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(tokio::time::Duration::from_millis(100)).await;
                if !crate::state::get_flag(crate::state::main_appbar_registered(), &label_clone) {
                    if let Ok(hwnd) = main_clone.hwnd() { re_assert_topmost(hwnd); }
                }
            });
        }
    }
    if let Some(monitor) = crate::monitors::monitor_for_window_label(app, crate::types::WindowKind::Notch, &label) {
        let m_pos = monitor.position();
        let m_size = monitor.size();
        let scale = monitor.scale_factor();
        let nuvoraos_scale = crate::utils::get_nuvoraos_scale(app);
        let target_height = (420.0 * nuvoraos_scale * scale) as u32;
        if bottom_right {
            let target_width = (crate::services::NOTCH_BR_WINDOW_W * nuvoraos_scale * scale) as u32;
            let _ = main_win.set_position(tauri::PhysicalPosition::new(
                m_pos.x + m_size.width as i32 - target_width as i32,
                m_pos.y + m_size.height as i32 - target_height as i32,
            ));
            let _ = main_win.set_size(tauri::PhysicalSize::new(target_width, target_height));
        } else if crate::services::notch_corners_enabled(app) {
            // Rounded screen corners live at left:0 / right:0 of the notch window,
            // so the window must span the full monitor width while corners are on.
            let _ = main_win.set_position(tauri::PhysicalPosition::new(m_pos.x, m_pos.y));
            let _ = main_win.set_size(tauri::PhysicalSize::new(m_size.width, target_height));
        } else {
            let target_width = ((760.0 * nuvoraos_scale * scale).round() as u32).min(m_size.width);
            let target_x = m_pos.x + (m_size.width as i32 - target_width as i32) / 2;
            let _ = main_win.set_position(tauri::PhysicalPosition::new(target_x, m_pos.y));
            let _ = main_win.set_size(tauri::PhysicalSize::new(target_width, target_height));
        }
    }

    let current = crate::state::get_overlap(crate::state::notch_overlap(), &label);
    if current != -1 {
        let _ = app.emit_to(label.as_str(), "notch-overlap", current == 1);
    }
}

#[cfg(nuvoraos_windows)]
/// Runs `f` with COM ready on this thread. Shell enumeration (the AppsFolder walk)
/// fails with CO_E_NOTINITIALIZED on a thread that never joined an apartment, and
/// the dock's click handlers run on blocking-pool threads that are not guaranteed
/// to have one.
fn with_com<T>(f: impl FnOnce() -> T) -> T {
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
    unsafe {
        let initialized = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
        let out = f();
        if initialized {
            CoUninitialize();
        }
        out
    }
}

#[cfg(nuvoraos_windows)]
fn get_uwp_launch_cmd(exe_path: &str) -> Option<String> {
    let path = std::path::Path::new(exe_path);
    let mut is_windows_apps = false;
    let mut package_folder = String::new();
    
    for component in path.components() {
        if let std::path::Component::Normal(s) = component {
            let s_str = s.to_string_lossy();
            if is_windows_apps {
                package_folder = s_str.to_string();
                break;
            }
            if s_str.eq_ignore_ascii_case("WindowsApps") {
                is_windows_apps = true;
            }
        }
    }
    
    if !package_folder.is_empty() {
        // package_folder format: PackageName_Version_Architecture__PublisherId
        // We want: PackageFamilyName!ApplicationId
        if let Some(publisher_idx) = package_folder.rfind("__") {
            let publisher_id = &package_folder[publisher_idx + 2..];
            if let Some(first_underscore) = package_folder.find('_') {
                let package_name = &package_folder[..first_underscore];
                let family = format!("{}_{}", package_name, publisher_id);
                // The application id is not always "App". Desktop-bridge packages
                // ship their own (Claude publishes "!Claude"), so a hardcoded guess
                // pointed at an id that does not exist and the click did nothing.
                if let Some(aumid) = with_com(|| find_aumid_by_family(&family)) {
                    return Some(format!("shell:AppsFolder\\{}", aumid));
                }
                return Some(format!("shell:AppsFolder\\{}!App", family));
            }
        }
    }
    None
}

#[cfg(nuvoraos_windows)]
/// Coalesces duplicate events, has to stay below the double-click interval.
const START_TOGGLE_DEBOUNCE_MS: i64 = 80;
#[cfg(nuvoraos_windows)]
/// How long Win is held so the shell registers the tap.
const START_WIN_KEY_HOLD_MS: u64 = 40;

#[cfg(nuvoraos_windows)]
fn send_key_tap(vk: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY, hold_ms: u64) {
    // Never inject synthetic keys while a fullscreen game is running.
    if crate::game_compat::active() {
        return;
    }
    use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, KEYBDINPUT, KEYEVENTF_KEYUP};
    let down = [INPUT {
        r#type: windows::Win32::UI::Input::KeyboardAndMouse::INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: Default::default(), time: 0, dwExtraInfo: 0 },
        },
    }];
    let up = [INPUT {
        r#type: windows::Win32::UI::Input::KeyboardAndMouse::INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: KEYEVENTF_KEYUP, time: 0, dwExtraInfo: 0 },
        },
    }];
    unsafe {
        SendInput(&down, std::mem::size_of::<INPUT>() as i32);
        if hold_ms > 0 {
            std::thread::sleep(std::time::Duration::from_millis(hold_ms));
        }
        SendInput(&up, std::mem::size_of::<INPUT>() as i32);
    }
}

#[cfg(nuvoraos_windows)]
/// True while the native Start menu has focus (StartMenuExperienceHost, or SearchHost on 24H2+).
fn is_start_menu_open() -> bool {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() {
            return false;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(fg, Some(&mut pid));
        if pid == 0 {
            return false;
        }
        if let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
            let mut buf = [0u16; 260];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, windows::core::PWSTR(buf.as_mut_ptr()), &mut len);
            let _ = CloseHandle(process);
            if ok.is_ok() {
                let path = String::from_utf16_lossy(&buf[..len as usize]);
                let file = path.rsplit('\\').next().unwrap_or("").to_lowercase();
                return file == "startmenuexperiencehost.exe"
                    || file == "searchhost.exe"
                    || file == "searchapp.exe"
                    || file == "searchui.exe";
            }
        }
        false
    }
}

#[cfg(nuvoraos_windows)]
/// Toggles the native Start menu. If it's open, Escape closes it, otherwise tap Win.
/// Tapping Win blindly replayed the open animation on a quick second click.
fn toggle_start_menu() {
    let now = get_now_ms();
    if now - LAST_START_TOGGLE_MS.load(Ordering::Relaxed) < START_TOGGLE_DEBOUNCE_MS {
        return;
    }
    LAST_START_TOGGLE_MS.store(now, Ordering::Relaxed);

    tauri::async_runtime::spawn_blocking(move || {
        use windows::Win32::UI::Input::KeyboardAndMouse::{VK_ESCAPE, VK_LWIN};
        if is_start_menu_open() {
            send_key_tap(VK_ESCAPE, 0);
        } else {
            send_key_tap(VK_LWIN, START_WIN_KEY_HOLD_MS);
        }
    });
}

#[cfg(nuvoraos_windows)]
static LAST_SHOW_DESKTOP_MS: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);

/// Toggles "Show desktop" exactly like the taskbar button does.
///
/// The history here matters, because every previous attempt looked right and
/// failed on a real machine:
///
/// * A synthetic Win+D chord was the first try. It can arrive twice for one
///   press (dock strip + corner gesture) and, when the dock then auto-hid
///   behind the empty desktop, there was nothing left to click a second time -
///   "I click and can't get back out".
/// * Posting `WM_COMMAND 419` to `Shell_TrayWnd` (the id the taskbar's Show
///   Desktop button uses) fixed the double-fire, but on Windows 10 that command
///   only ever *shows* the desktop. Pressing it again is a no-op, so the user
///   stayed stuck on an empty desktop. Verified on the target machine: 419
///   minimises every window, a second 419 does nothing, Win+D toggles both ways.
///
/// The shell's own automation object is the real toggle: the very method
/// Explorer's taskbar button calls. `Shell.Application.ToggleDesktop` restores
/// the windows on the second call, so the strip and the corner both work as
/// toggles. If COM is unavailable (a trimmed session, an unusual shell) fall
/// back to Win+D, which is at least bidirectional.
///
/// The debounce stops the dock strip and the corner gesture from toggling twice
/// for a single click.
#[cfg(nuvoraos_windows)]
pub fn toggle_show_desktop() {
    let now = crate::utils::get_now_ms();
    if now - LAST_SHOW_DESKTOP_MS.load(Ordering::Relaxed) < 350 {
        return;
    }
    LAST_SHOW_DESKTOP_MS.store(now, Ordering::Relaxed);
    std::thread::spawn(|| {
        if !shell_toggle_desktop() {
            send_win_chord(windows::Win32::UI::Input::KeyboardAndMouse::VK_D);
        }
    });
}

/// Calls `Shell.Application.ToggleDesktop`, the method the taskbar's Show
/// Desktop button runs. Returns false when COM or the dispatch call fails.
#[cfg(nuvoraos_windows)]
fn shell_toggle_desktop() -> bool {
    use windows::core::{GUID, HSTRING, PCWSTR};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, IDispatch, CLSCTX_ALL,
        COINIT_APARTMENTTHREADED, DISPATCH_METHOD, DISPPARAMS,
    };
    use windows::Win32::System::Variant::VARIANT;

    // Shell.Application: {13709620-C279-11CE-A49E-444553540000}
    const CLSID_SHELL_APPLICATION: GUID = GUID::from_u128(0x13709620_c279_11ce_a49e_444553540000);

    unsafe {
        // The spawned thread has no apartment yet. RPC_E_CHANGED_MODE means
        // somebody already initialised it as MTA, which is fine for a dispatch
        // call; only call CoUninitialize when this call actually balanced.
        let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let should_uninit = hr.is_ok();

        let mut toggled = false;
        if let Ok(shell) = CoCreateInstance::<_, IDispatch>(&CLSID_SHELL_APPLICATION, None, CLSCTX_ALL) {
            let name = HSTRING::from("ToggleDesktop");
            let names = [PCWSTR(name.as_ptr())];
            let iid_null = GUID::zeroed();
            let mut dispid = 0i32;
            if shell
                .GetIDsOfNames(&iid_null, names.as_ptr(), 1, 0, &mut dispid)
                .is_ok()
            {
                let params = DISPPARAMS::default();
                let mut result = VARIANT::default();
                toggled = shell
                    .Invoke(
                        dispid,
                        &iid_null,
                        0,
                        DISPATCH_METHOD,
                        &params,
                        Some(&mut result),
                        None,
                        None,
                    )
                    .is_ok();
            }
        }

        if should_uninit {
            CoUninitialize();
        }
        toggled
    }
}

#[cfg(nuvoraos_windows)]
pub fn send_win_chord(key: windows::Win32::UI::Input::KeyboardAndMouse::VIRTUAL_KEY) {
    if crate::game_compat::active() {
        return;
    }
    use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_LWIN};
    let input = |vk: VIRTUAL_KEY, up: bool| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: if up { KEYEVENTF_KEYUP } else { Default::default() }, time: 0, dwExtraInfo: 0 },
        },
    };
    let inputs = [input(VK_LWIN, false), input(key, false), input(key, true), input(VK_LWIN, true)];
    unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
}

#[derive(serde::Serialize)]
pub struct DockDrive {
    pub letter: String,
    pub label: String,
    pub removable: bool,
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn get_drives() -> Vec<DockDrive> {
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW};
    const DRIVE_REMOVABLE: u32 = 2;
    const DRIVE_FIXED: u32 = 3;
    let mask = unsafe { GetLogicalDrives() };
    let mut drives = Vec::new();
    for i in 0..26u32 {
        if mask & (1 << i) == 0 { continue; }
        let letter = (b'A' + i as u8) as char;
        let root: Vec<u16> = format!("{letter}:\\").encode_utf16().chain(std::iter::once(0)).collect();
        let kind = unsafe { GetDriveTypeW(PCWSTR(root.as_ptr())) };
        if kind != DRIVE_FIXED && kind != DRIVE_REMOVABLE { continue; }
        let mut name = [0u16; 64];
        let label = unsafe {
            GetVolumeInformationW(PCWSTR(root.as_ptr()), Some(&mut name), None, None, None, None)
                .map(|_| String::from_utf16_lossy(&name[..name.iter().position(|&c| c == 0).unwrap_or(name.len())]))
                .unwrap_or_default()
        };
        drives.push(DockDrive { letter: letter.to_string(), label, removable: kind == DRIVE_REMOVABLE });
    }
    drives
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn open_dock_extra(target: String) -> Result<(), String> {
    let path = if target == "recycle" {
        "shell:RecycleBinFolder".to_string()
    } else if target.len() == 1 && target.as_bytes()[0].is_ascii_uppercase() {
        format!("{target}:\\")
    } else {
        return Err(format!("unknown dock extra: {target}"));
    };
    std::process::Command::new("explorer.exe").arg(path).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn open_app(app: AppHandle, window: Window, app_name: String, args: Option<String>) {
    if app_name == "start" {
        toggle_start_menu();
        return;
    }

    if app_name == "search" {
        let legacy = get_setting_str(&app, "nuvoraos-legacy-mode").is_some_and(|v| v == "true");
        let provider = if legacy { String::new() } else { get_setting_str(&app, "nuvoraos-dock-search-provider").unwrap_or_default() };
        let shortcut = get_setting_str(&app, "nuvoraos-dock-search-shortcut");
        let label = window.label().to_string();
        tauri::async_runtime::spawn_blocking(move || {
            if let Some(note) = crate::launchers::open_search(&provider, shortcut.as_deref()) {
                let _ = app.emit_to(label.as_str(), "dock-search-note", note);
            }
        });
        return;
    }

    if app_name == "taskview" {
        tauri::async_runtime::spawn_blocking(|| send_win_chord(windows::Win32::UI::Input::KeyboardAndMouse::VK_TAB));
        return;
    }

    if app_name == "taskmgr" {
        tauri::async_runtime::spawn_blocking(|| {
            let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
            let exe = format!("{root}\\System32\\Taskmgr.exe");
            let wide_exe: Vec<u16> = exe.encode_utf16().chain(std::iter::once(0)).collect();
            let wide_open: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
            let res = unsafe {
                windows::Win32::UI::Shell::ShellExecuteW(
                    None,
                    windows::core::PCWSTR(wide_open.as_ptr()),
                    windows::core::PCWSTR(wide_exe.as_ptr()),
                    None,
                    None,
                    windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL,
                )
            };
            if res.0 as usize <= 32 {
                crate::diagnostics::log(&format!("task manager failed to start: error {}", res.0 as usize));
            }
        });
        return;
    }

    if app_name == "nuvoraos-settings" {
        open_settings_window(app);
        return;
    }

    tauri::async_runtime::spawn_blocking(move || launch_path(&app_name, args.as_deref()));
}

#[cfg(nuvoraos_windows)]
/// Starts another instance of an app. Running PWAs go through their Start Menu
/// shortcut so the new window belongs to the web app.
#[tauri::command]
pub async fn launch_new_instance(app_path: String, app_name: Option<String>, args: Option<String>) {
    tauri::async_runtime::spawn_blocking(move || {
        if app_path == "start" {
            return;
        }
        let target = pwa_launch_target(&app_path, app_name.as_deref()).unwrap_or(app_path);
        launch_path(&target, args.as_deref());
    });
}

#[cfg(nuvoraos_windows)]
/// Finds the Start Menu shortcut for a running PWA (same title, same browser).
fn pwa_launch_target(path: &str, name: Option<&str>) -> Option<String> {
    let name = name?.trim();
    if name.is_empty() || !is_browser_host_process(path) {
        return None;
    }
    let host_exe = std::path::Path::new(path).file_name()?.to_str()?.to_lowercase();
    let apps = INSTALLED_APPS_CACHE.get()?.lock().ok()?;
    apps.iter()
        .find(|app| is_pwa_shortcut_for(app, name, &host_exe))
        .map(|app| app.path.clone())
}

#[cfg(nuvoraos_windows)]
fn is_pwa_shortcut_for(app: &AppInfo, name: &str, host_exe: &str) -> bool {
    app.name.eq_ignore_ascii_case(name)
        && app.executable.as_deref().is_some_and(|exe| exe.eq_ignore_ascii_case(host_exe))
}

#[cfg(nuvoraos_windows)]
fn pe_subsystem(path: &str) -> Option<u16> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = std::fs::File::open(path).ok()?;
    let mut dos = [0u8; 64];
    file.read_exact(&mut dos).ok()?;
    let pe_offset = u32::from_le_bytes(dos[60..64].try_into().ok()?) as u64;
    file.seek(SeekFrom::Start(pe_offset)).ok()?;
    let mut header = [0u8; 24 + 70];
    file.read_exact(&mut header).ok()?;
    if &header[..4] != b"PE\0\0" {
        return None;
    }
    Some(u16::from_le_bytes([header[24 + 68], header[24 + 69]]))
}

#[cfg(nuvoraos_windows)]
fn gui_launcher_for(path: &str) -> Option<String> {
    let exe = std::path::Path::new(path);
    if pe_subsystem(path)? != 3 {
        return None;
    }
    let stem = exe.file_stem()?.to_str()?;
    let twin = exe.parent()?.join(format!("run{}.exe", stem));
    let twin_str = twin.to_str()?;
    (twin.exists() && pe_subsystem(twin_str) == Some(2)).then(|| twin_str.to_string())
}

#[cfg(nuvoraos_windows)]
/// Some apps expose a helper process as their window owner. Pinning such a
/// window stores the helper executable, and launching that helper on its own
/// does nothing at all (Steam's `steamwebhelper.exe` is the common case: the
/// Steam window belongs to the CEF helper, but only `steam.exe` starts Steam).
/// Map those helpers back to the real launcher.
fn resolve_helper_target(path: &str) -> Option<String> {
    let exe = std::path::Path::new(path);
    let name = exe.file_name()?.to_str()?.to_ascii_lowercase();
    match name.as_str() {
        "steamwebhelper.exe" => {
            // Walk up from bin/cef/cef.win64/steamwebhelper.exe to the Steam root.
            let mut dir = exe.parent()?;
            for _ in 0..6 {
                let candidate = dir.join("steam.exe");
                if candidate.is_file() {
                    return Some(candidate.to_string_lossy().into_owned());
                }
                dir = dir.parent()?;
            }
            None
        }
        _ => None,
    }
}

#[cfg(nuvoraos_windows)]
/// Opens a path, shortcut or shell app id through the shell.
fn launch_path(path: &str, args: Option<&str>) {
    // Shell ids can carry a known-folder prefix ({6D809377-...}\App\app.exe).
    let path = crate::utils::expand_known_folder_prefix(path);
    let resolved = resolve_helper_target(&path);
    let path = resolved.as_deref().unwrap_or(path.as_str());
    unsafe {
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let wide_open: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();

        // Shortcuts and shell app ids go through the shell so args and package identity survive.
        let shell_target = if path.to_lowercase().ends_with(".lnk") {
            Some(path.to_string())
        } else if is_aumid_path(path) {
            let id = path.trim().trim_start_matches("shell:AppsFolder\\");
            Some(format!("shell:AppsFolder\\{}", id))
        } else {
            None
        };

        if let Some(target) = shell_target {
            let wide_target: Vec<u16> = target.encode_utf16().chain(std::iter::once(0)).collect();
            let res = ShellExecuteW(
                None,
                windows::core::PCWSTR(wide_open.as_ptr()),
                windows::core::PCWSTR(wide_target.as_ptr()),
                None,
                None,
                SW_SHOWNORMAL,
            );
            if res.0 as usize <= 32 {
                eprintln!("Failed to open {}: error code {}", target, res.0 as usize);
            }
            return;
        }

        if let Some(uwp_cmd) = crate::commands::get_uwp_launch_cmd(path) {
            let wide_cmd: Vec<u16> = uwp_cmd.encode_utf16().chain(std::iter::once(0)).collect();
            
            let res = ShellExecuteW(
                None,
                windows::core::PCWSTR(wide_open.as_ptr()),
                windows::core::PCWSTR(wide_cmd.as_ptr()),
                None,
                None,
                SW_SHOWNORMAL,
            );
            
            if res.0 as usize <= 32 {
                eprintln!("Failed to open UWP app {}: error code {}", uwp_cmd, res.0 as usize);
            }
            return;
        }

        use std::path::Path;
        let mut final_path = path.to_string();
        
        if !Path::new(&final_path).exists() {
            if let Some(exe_name) = Path::new(&final_path).file_name() {
                if let Some(parent) = Path::new(&final_path).parent().and_then(|p| p.parent()) {
                    if parent.exists() {
                        if let Ok(entries) = std::fs::read_dir(parent) {
                            let mut app_dirs = Vec::new();
                            for entry in entries.flatten() {
                                let name = entry.file_name().to_string_lossy().to_string();
                                if (name.starts_with("app-") || name.starts_with("current")) && entry.path().is_dir() {
                                    app_dirs.push(entry.path());
                                }
                            }
                            app_dirs.sort();
                            if let Some(latest) = app_dirs.last() {
                                let exe = latest.join(exe_name);
                                if exe.exists() {
                                    final_path = exe.to_string_lossy().to_string();
                                }
                            }
                        }
                    }
                }
            }
        }

        if let Some(twin) = gui_launcher_for(&final_path) {
            final_path = twin;
        }

        let wide_path: Vec<u16> = final_path.encode_utf16().chain(std::iter::once(0)).collect();
        let wide_open: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
        let wide_args: Option<Vec<u16>> = args
            .filter(|a| !a.trim().is_empty())
            .map(|a| a.encode_utf16().chain(std::iter::once(0)).collect());
        let wide_dir: Option<Vec<u16>> = Path::new(&final_path)
            .parent()
            .filter(|d| d.is_dir())
            .map(|d| d.to_string_lossy().encode_utf16().chain(std::iter::once(0)).collect());

        let res = ShellExecuteW(
            None,
            windows::core::PCWSTR(wide_open.as_ptr()),
            windows::core::PCWSTR(wide_path.as_ptr()),
            wide_args.as_ref().map_or(windows::core::PCWSTR::null(), |a| windows::core::PCWSTR(a.as_ptr())),
            wide_dir.as_ref().map_or(windows::core::PCWSTR::null(), |d| windows::core::PCWSTR(d.as_ptr())),
            SW_SHOWNORMAL,
        );
        
        if res.0 as usize <= 32 {
            eprintln!("Failed to open app {}: error code {}", final_path, res.0 as usize);
        }
    }
}

#[cfg(nuvoraos_windows)]
/// Opens a file with a specific application: what a file dropped onto a dock
/// icon does. The path is quoted so a space in the file name survives.
#[tauri::command]
pub fn open_file_with(app_path: String, file_path: String) -> Result<(), String> {
    let file = std::path::Path::new(&file_path);
    if !file.exists() {
        return Err(format!("File not found: {file_path}"));
    }
    let quoted = format!("\"{}\"", file_path.trim_matches('"'));
    launch_path(&app_path, Some(&quoted));
    Ok(())
}

#[cfg(nuvoraos_windows)]
/// Some apps draw their main window from a helper process that lives inside the
/// app's own install folder: Steam uses `steamwebhelper.exe`, Epic uses
/// `EpicWebHelper.exe`. The window still carries the app's display name, so the
/// dock listed the app twice - once for the pinned launcher and once for the
/// helper. Rewriting the helper to the real exe lets the normal grouping (and
/// the pinned matching in the frontend) collapse them into a single item.
fn app_root_exe(path: &str) -> Option<String> {
    use std::path::Path;

    const HELPERS: &[(&str, &str)] = &[
        ("steamwebhelper.exe", "steam.exe"),
        ("epicwebhelper.exe", "epicgameslauncher.exe"),
        ("epicwebhelper-win64-shipping.exe", "epicgameslauncher.exe"),
    ];

    let stem = Path::new(path).file_name()?.to_str()?.to_lowercase();
    let target = HELPERS.iter().find(|(helper, _)| *helper == stem)?.1;
    let mut dir = Path::new(path).parent();
    // Helper windows sit a few folders deep (Steam: bin\cef\cef.win64\), so
    // walk up until the launcher exe shows up.
    for _ in 0..4 {
        let current = dir?;
        let candidate = current.join(target);
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().into_owned());
        }
        dir = current.parent();
    }
    None
}

#[cfg(nuvoraos_windows)]
/// Two windows from the same install tree that show the same display name are
/// one app (a launcher plus its helper), so keep a single dock item. Browsers
/// and packaged apps are skipped on purpose: every PWA shares chrome.exe and
/// only the AUMID tells two of them apart.
fn merge_install_family(apps: Vec<AppInfo>) -> Vec<AppInfo> {
    use std::path::Path;

    let is_file_path = |p: &str| p.contains('\\') || p.contains('/');
    let is_host = |p: &str| {
        let p = p.to_lowercase();
        p.contains("msedge.exe")
            || p.contains("chrome.exe")
            || p.contains("brave.exe")
            || p.contains("applicationframehost.exe")
    };
    let dir_of = |p: &str| {
        Path::new(p)
            .parent()
            .map(|d| d.to_string_lossy().to_lowercase().replace('/', "\\"))
            .unwrap_or_default()
    };

    let mut out: Vec<AppInfo> = Vec::new();
    'apps: for app in apps {
        if is_file_path(&app.path) && !is_host(&app.path) {
            let dir = dir_of(&app.path);
            for kept in out.iter_mut() {
                if !kept.name.eq_ignore_ascii_case(&app.name)
                    || !is_file_path(&kept.path)
                    || is_host(&kept.path)
                {
                    continue;
                }
                let kept_dir = dir_of(&kept.path);
                let same_tree = dir == kept_dir
                    || dir.starts_with(&format!("{kept_dir}\\"))
                    || kept_dir.starts_with(&format!("{dir}\\"));
                if !same_tree {
                    continue;
                }
                let incoming = app
                    .all_hwnds
                    .clone()
                    .or_else(|| app.hwnd.map(|h| vec![(h, app.name.clone())]))
                    .unwrap_or_default();
                let hwnds = kept.all_hwnds.get_or_insert_with(Vec::new);
                for hwnd in incoming {
                    if !hwnds.iter().any(|existing| existing.0 == hwnd.0) {
                        hwnds.push(hwnd);
                    }
                }
                // Keep the shallower path: that is the real launcher the pin uses.
                if app.path.len() < kept.path.len() {
                    kept.path = app.path.clone();
                    kept.executable = app.executable.clone();
                    kept.hwnd = app.hwnd.or(kept.hwnd);
                }
                continue 'apps;
            }
        }
        out.push(app);
    }
    out
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn get_active_windows() -> Vec<AppInfo> {
    tauri::async_runtime::spawn_blocking(move || {
        use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
        // COM is needed here, each window's AppUserModelID comes from the shell property store.
        let com_initialized = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() };

        let mut apps: Vec<AppInfo> = Vec::new();
        unsafe {
            let _ = EnumWindows(Some(enum_windows_proc), LPARAM(&mut apps as *mut Vec<AppInfo> as isize));
        }

        let mut grouped: HashMap<String, AppInfo> = HashMap::new();
        
        for mut app in apps {
            // Collapse helper-process windows onto the app they belong to before
            // grouping, so Steam and friends never show up twice.
            if let Some(root) = app_root_exe(&app.path) {
                app.executable = std::path::Path::new(&root)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned());
                app.path = root;
            }
            let path = app.path.to_lowercase();
            let name = app.name.to_lowercase();
            
            // For host processes (Edge, Chrome, Brave, ApplicationFrameHost), use path + name 
            // so that different PWAs/UWP apps are separate dock items.
            let key = if path.contains("msedge.exe") || path.contains("chrome.exe") || path.contains("brave.exe") || path.contains("applicationframehost.exe") {
                format!("{}:{}", path, name)
            } else if let Some(ref exe) = app.executable {
                format!("{}:{}", path, exe.to_lowercase())
            } else {
                path.clone()
            };

            if let Some(existing) = grouped.get_mut(&key) {
                if let Some(ref mut hwnds) = existing.all_hwnds {
                    hwnds.push((app.hwnd.unwrap_or(0), app.name.clone()));
                } else {
                    existing.all_hwnds = Some(vec![
                        (existing.hwnd.unwrap_or(0), existing.name.clone()),
                        (app.hwnd.unwrap_or(0), app.name.clone())
                    ]);
                }
            } else {
                let mut new_app = app.clone();
                new_app.all_hwnds = Some(vec![(app.hwnd.unwrap_or(0), app.name.clone())]);
                grouped.insert(key, new_app);
            }
        }

        let focus_guard = if let Some(map) = crate::state::FOCUS_TIMESTAMPS.get() {
            map.lock().ok()
        } else {
            None
        };

        let mut result_apps: Vec<AppInfo> = grouped.into_values().collect();

        result_apps = merge_install_family(result_apps);

        for app in &mut result_apps {
            if let Some(ref mut hwnds) = app.all_hwnds {
                hwnds.sort_by(|a, b| {
                    let ts_a = focus_guard.as_ref()
                        .and_then(|g| g.get(&a.0))
                        .copied()
                        .unwrap_or(0);
                    let ts_b = focus_guard.as_ref()
                        .and_then(|g| g.get(&b.0))
                        .copied()
                        .unwrap_or(0);
                    ts_b.cmp(&ts_a)
                });
            }
        }

        if com_initialized {
            unsafe { CoUninitialize(); }
        }

        result_apps
    }).await.unwrap_or_default()
}

#[cfg(nuvoraos_windows)]
unsafe fn is_window_cloaked(hwnd: HWND) -> bool {
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    let mut cloaked = 0u32;
    DwmGetWindowAttribute(
        hwnd,
        DWMWA_CLOAKED,
        &mut cloaked as *mut _ as *mut _,
        std::mem::size_of::<u32>() as u32,
    )
    .is_ok()
        && cloaked != 0
}

#[cfg(nuvoraos_windows)]
unsafe fn force_set_foreground(hwnd: HWND) {
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::Input::KeyboardAndMouse::{keybd_event, KEYEVENTF_KEYUP, VK_MENU};
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId, IsIconic,
        SetForegroundWindow, ShowWindow, SwitchToThisWindow, SW_RESTORE,
    };

    if IsIconic(hwnd).as_bool() {
        let _ = ShowWindow(hwnd, SW_RESTORE);
    }

    let _ = BringWindowToTop(hwnd);
    let _ = SetForegroundWindow(hwnd);

    if GetForegroundWindow() != hwnd {
        let fg = GetForegroundWindow();
        let fg_tid = if !fg.is_invalid() {
            GetWindowThreadProcessId(fg, None)
        } else {
            0
        };
        let target_tid = GetWindowThreadProcessId(hwnd, None);
        let current_tid = GetCurrentThreadId();
        let attached_fg =
            fg_tid != 0 && fg_tid != current_tid && AttachThreadInput(current_tid, fg_tid, true).as_bool();
        let attached_target = target_tid != 0
            && target_tid != current_tid
            && target_tid != fg_tid
            && AttachThreadInput(current_tid, target_tid, true).as_bool();

        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);

        if attached_target {
            let _ = AttachThreadInput(current_tid, target_tid, false);
        }
        if attached_fg {
            let _ = AttachThreadInput(current_tid, fg_tid, false);
        }
    }

    if GetForegroundWindow() != hwnd || IsIconic(hwnd).as_bool() {
        if !crate::game_compat::active() {
            keybd_event(VK_MENU.0 as u8, 0, Default::default(), 0);
            keybd_event(VK_MENU.0 as u8, 0, KEYEVENTF_KEYUP, 0);
        }
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
    }

    if GetForegroundWindow() != hwnd || IsIconic(hwnd).as_bool() {
        SwitchToThisWindow(hwnd, true);
    }
}

#[cfg(nuvoraos_windows)]
static PREVIOUS_FOREGROUND: std::sync::Mutex<Option<(isize, isize)>> = std::sync::Mutex::new(None);
#[cfg(nuvoraos_windows)]
static LAST_FOCUS_CLICK: std::sync::Mutex<Option<(isize, i64)>> = std::sync::Mutex::new(None);

#[cfg(nuvoraos_windows)]
fn is_repeat_click(hwnd: isize) -> bool {
    let now = crate::utils::get_now_ms();
    let Ok(mut guard) = LAST_FOCUS_CLICK.lock() else { return false };
    let repeat = matches!(*guard, Some((last_hwnd, at)) if last_hwnd == hwnd && now - at < 350);
    if !repeat {
        *guard = Some((hwnd, now));
    }
    repeat
}

#[cfg(nuvoraos_windows)]
unsafe fn send_behind(hwnd: HWND) {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindow, GetWindowLongW, GetWindowTextLengthW, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible,
        GWL_EXSTYLE, GW_HWNDNEXT, WS_EX_TOOLWINDOW,
    };
    let my_pid = std::process::id();
    let usable = |h: HWND| {
        if h == hwnd || !IsWindow(Some(h)).as_bool() || !IsWindowVisible(h).as_bool() || IsIconic(h).as_bool() {
            return false;
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(h, Some(&mut pid));
        pid != my_pid
    };

    let previous = PREVIOUS_FOREGROUND.lock().ok().and_then(|g| *g).filter(|(target, _)| *target == hwnd.0 as isize);
    if let Some((_, prev)) = previous {
        let prev = HWND(prev as *mut _);
        if usable(prev) {
            force_set_foreground(prev);
            crate::diagnostics::log(&format!("focus: sent {:?} behind by activating the previous window {:?}", hwnd.0, prev.0));
            return;
        }
    }

    let mut next = GetWindow(hwnd, GW_HWNDNEXT);
    while let Ok(candidate) = next {
        let is_tool = (GetWindowLongW(candidate, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0) != 0;
        if usable(candidate) && !is_tool && GetWindowTextLengthW(candidate) > 0 {
            force_set_foreground(candidate);
            crate::diagnostics::log(&format!("focus: sent {:?} behind by activating the next window {:?}", hwnd.0, candidate.0));
            return;
        }
        next = GetWindow(candidate, GW_HWNDNEXT);
    }
    crate::diagnostics::log(&format!("focus: found no window to activate behind {:?}", hwnd.0));
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn focus_window(hwnd: isize) {
    if is_repeat_click(hwnd) {
        return;
    }
    tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_RESTORE, SW_SHOW, SW_MINIMIZE, IsIconic, IsWindowVisible, GetForegroundWindow, GetWindowThreadProcessId};
        let hwnd = HWND(hwnd as *mut _);
        let my_pid = std::process::id();

        let foreground_before = GetForegroundWindow();
        if !foreground_before.is_invalid() && foreground_before != hwnd {
            let mut before_pid = 0u32;
            GetWindowThreadProcessId(foreground_before, Some(&mut before_pid));
            if before_pid != my_pid {
                if let Ok(mut guard) = PREVIOUS_FOREGROUND.lock() {
                    *guard = Some((hwnd.0 as isize, foreground_before.0 as isize));
                }
            }
        }

        if !IsWindowVisible(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_SHOW);
            let _ = ShowWindow(hwnd, SW_RESTORE);
            force_set_foreground(hwnd);
        } else if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
            force_set_foreground(hwnd);
        } else {
            use windows::Win32::UI::WindowsAndMessaging::{GetWindow, GW_OWNER};
            let fg = GetForegroundWindow();
            // Only minimize when the exact target window (or an owned popup/dialog of it)
            // already owns focus; never false-minimize another window after Alt-Tab.
            let should_minimize = !fg.is_invalid()
                && (fg == hwnd || GetWindow(fg, GW_OWNER).ok() == Some(hwnd));

            if should_minimize {
                let _ = ShowWindow(hwnd, SW_MINIMIZE);
                if !IsIconic(hwnd).as_bool() {
                    use windows::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, SC_MINIMIZE, SMTO_ABORTIFHUNG, WM_SYSCOMMAND};
                    let _ = SendMessageTimeoutW(
                        hwnd,
                        WM_SYSCOMMAND,
                        windows::Win32::Foundation::WPARAM(SC_MINIMIZE as usize),
                        windows::Win32::Foundation::LPARAM(0),
                        SMTO_ABORTIFHUNG,
                        300,
                        None,
                    );
                }
                let minimized = IsIconic(hwnd).as_bool();
                crate::diagnostics::log(&format!("focus: minimize of {:?} worked: {minimized}", hwnd.0));
                if !minimized {
                    send_behind(hwnd);
                }
            } else {
                force_set_foreground(hwnd);
            }
        }
    }).await.unwrap_or_default();
}

#[cfg(nuvoraos_windows)]
/// Clicking a dock icon has to do something even when the stored window handle
/// is stale. Chrome keeps background processes whose windows are hidden or
/// already destroyed: `focus_window` then restored an invisible window and the
/// icon looked dead. This resolves the click in one place: a live window is
/// focused, anything else is launched from its path.
#[tauri::command]
pub async fn activate_app(app: AppInfo) -> Result<(), String> {
    if app.path == "start" {
        toggle_start_menu();
        return Ok(());
    }

    // Pins saved before the window existed carry no hwnd of their own, while the
    // dock still knows the handles it polled (all_hwnds). Falling straight through
    // to a launch made an already-running app look dead: packaged apps only honour
    // their exact AUMID, so a guessed one opened nothing at all.
    let mut candidates: Vec<isize> = Vec::new();
    if let Some(h) = app.hwnd.filter(|value| *value != 0) {
        candidates.push(h);
    }
    if let Some(ref all) = app.all_hwnds {
        for (h, _) in all {
            if *h != 0 && !candidates.contains(h) {
                candidates.push(*h);
            }
        }
    }

    let live_hwnd = candidates.into_iter().find(|&hwnd| unsafe {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{IsWindow, IsWindowVisible};
        let handle = HWND(hwnd as *mut _);
        IsWindow(Some(handle)).as_bool()
            && IsWindowVisible(handle).as_bool()
            && !is_window_cloaked(handle)
    });

    if let Some(hwnd) = live_hwnd {
        focus_window(hwnd).await;
        return Ok(());
    }
    if app.hwnd.is_some_and(|v| v != 0) {
        crate::diagnostics::log(&format!(
            "activate: stale/cloaked hwnd {:?} for {} -> launching by path",
            app.hwnd, app.name
        ));
    }

    let path = app.path.trim().to_string();
    if path.is_empty() {
        return Err(format!("{} için bir yol yok", app.name));
    }
    let args = app.args.clone();
    let name = app.name.clone();
    tauri::async_runtime::spawn_blocking(move || launch_path(&path, args.as_deref()))
        .await
        .map_err(|e| e.to_string())?;
    crate::diagnostics::log(&format!("activate: launched {name}"));
    Ok(())
}

#[cfg(nuvoraos_windows)]
/// Focuses one window of a multi-window item. hwnds are most recent first: if none is
/// in front take the first, otherwise go to the next one so clicks cycle through all of them.
#[tauri::command]
pub async fn focus_app_windows(hwnds: Vec<isize>) {
    if let Some(&first) = hwnds.first() {
        if is_repeat_click(first) {
            return;
        }
    }
    tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{
            GetForegroundWindow, IsIconic, IsWindow, IsWindowVisible, ShowWindow, SW_RESTORE, SW_SHOW,
        };
        // Keep incoming recency order and drop dead/cloaked handles so Alt-Tab + cycling works cleanly.
        let live: Vec<isize> = hwnds
            .into_iter()
            .filter(|&h| {
                if h == 0 {
                    return false;
                }
                let hwnd = HWND(h as *mut _);
                IsWindow(Some(hwnd)).as_bool()
                    && IsWindowVisible(hwnd).as_bool()
                    && !is_window_cloaked(hwnd)
            })
            .collect();
        let Some(&most_recent) = live.first() else {
            return;
        };
        let foreground = GetForegroundWindow().0 as isize;
        let target = match live.iter().position(|&h| h == foreground) {
            Some(i) => live[(i + 1) % live.len()],
            None => most_recent,
        };

        let hwnd = HWND(target as *mut _);
        if !IsWindowVisible(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_SHOW);
        }
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        force_set_foreground(hwnd);
    })
    .await
    .unwrap_or_default();
}

fn get_cache_key(path: &str, name: Option<&str>) -> String {
    let path_lc = path.to_lowercase();
    let name_lc = name.map(|n| n.to_lowercase()).unwrap_or_default();
    if path_lc.contains("msedge.exe") || path_lc.contains("chrome.exe") || path_lc.contains("brave.exe") || path_lc.contains("applicationframehost.exe") {
        format!("{}:{}", path, name_lc)
    } else {
        path.to_string()
    }
}

fn get_custom_icons_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?.join("custom_icons");
    let _ = std::fs::create_dir_all(&dir);
    Ok(dir)
}

fn sanitize_filename(key: &str) -> String {
    key.replace([':', '\\', '/', '*', '?', '"', '<', '>', '|'], "_")
}

#[cfg(nuvoraos_windows)]
/// Reads a --flag=value argument from a command line, handles quotes.
fn extract_arg(args: &str, key: &str) -> Option<String> {
    let idx = args.find(key)?;
    let rest = &args[idx + key.len()..];
    let value = if let Some(stripped) = rest.strip_prefix('"') {
        stripped.split('"').next().unwrap_or("")
    } else {
        rest.split_whitespace().next().unwrap_or("")
    };
    let value = value.trim().trim_matches('"');
    if value.is_empty() { None } else { Some(value.to_string()) }
}

#[cfg(nuvoraos_windows)]
/// True for shell app ids (PackageFamily!App etc.), not file paths.
pub fn is_aumid_path(path: &str) -> bool {
    let p = path.trim().trim_matches('"');
    if p.is_empty() || p.len() < 3 { return false; }
    if p.to_lowercase().starts_with("shell:appsfolder\\") { return true; }
    if p.contains('\\') || p.contains('/') || p.contains(':') { return false; }
    if p.to_lowercase().ends_with(".exe") { return false; }
    if std::path::Path::new(p).exists() { return false; }
    true
}

#[cfg(nuvoraos_windows)]
fn is_browser_host_process(path: &str) -> bool {
    let p = path.to_lowercase();
    p.contains("msedge.exe") || p.contains("chrome.exe") || p.contains("brave.exe") || p.contains("vivaldi.exe") || p.contains("firefox.exe")
}

#[cfg(nuvoraos_windows)]
/// Install directory of an MSIX/Store package from its family name
/// (`Name_PublisherId`). Uses the packaging API so it works without listing
/// `C:\Program Files\WindowsApps`, which is locked down for normal users.
fn package_install_dir(family: &str) -> Option<std::path::PathBuf> {
    use windows::core::PCWSTR;
    use windows::Win32::Storage::Packaging::Appx::{GetPackagePathByFullName, GetPackagesByPackageFamily};

    unsafe {
        let family_w: Vec<u16> = family.encode_utf16().chain(std::iter::once(0)).collect();

        let (mut count, mut buf_len) = (0u32, 0u32);
        let _ = GetPackagesByPackageFamily(PCWSTR(family_w.as_ptr()), &mut count, None, &mut buf_len, None);
        if count == 0 || buf_len == 0 {
            return None;
        }

        let mut names: Vec<windows::core::PWSTR> = vec![windows::core::PWSTR::null(); count as usize];
        let mut buffer: Vec<u16> = vec![0; buf_len as usize];
        if GetPackagesByPackageFamily(
            PCWSTR(family_w.as_ptr()),
            &mut count,
            Some(names.as_mut_ptr()),
            &mut buf_len,
            Some(windows::core::PWSTR(buffer.as_mut_ptr())),
        )
        .is_err()
        {
            return None;
        }

        let full_name = names.first()?.to_string().ok()?;
        let full_w: Vec<u16> = full_name.encode_utf16().chain(std::iter::once(0)).collect();

        let mut path_len = 0u32;
        let _ = GetPackagePathByFullName(PCWSTR(full_w.as_ptr()), &mut path_len, None);
        if path_len == 0 {
            return None;
        }
        let mut path_buf: Vec<u16> = vec![0; path_len as usize];
        let _ = GetPackagePathByFullName(
            PCWSTR(full_w.as_ptr()),
            &mut path_len,
            Some(windows::core::PWSTR(path_buf.as_mut_ptr())),
        );

        let len = path_buf.iter().position(|&c| c == 0).unwrap_or(path_buf.len());
        Some(std::path::PathBuf::from(String::from_utf16_lossy(&path_buf[..len])))
    }
}

#[cfg(nuvoraos_windows)]
/// The logo a Store app actually shows in the Start menu and taskbar.
///
/// Shell icon extraction returns the *plated* variant for MSIX apps: a big
/// coloured tile with a tiny logo in the middle (that is why a freshly pinned
/// WhatsApp looked like a purple rectangle). The package ships the good
/// "unplated" artwork as a PNG, so prefer those files.
fn package_logo_icon(install_dir: &std::path::Path) -> Option<String> {
    fn score(name: &str) -> i32 {
        let n = name.to_ascii_lowercase();
        if !n.ends_with(".png") {
            return -1;
        }
        let mut s = 0;
        // Unplated artwork has no baked-in tile and looks right on our plate.
        if n.contains("altform-unplated") {
            s += 60;
        } else if n.contains("altform-lightunplated") {
            s += 40;
        }
        if n.contains("targetsize-256") {
            s += 30;
        } else if n.contains("targetsize-150") || n.contains("targetsize-128") {
            s += 18;
        } else if n.contains("targetsize-48") {
            s += 8;
        }
        if n.contains("scale-400") {
            s += 14;
        } else if n.contains("scale-200") {
            s += 10;
        } else if n.contains("scale-150") {
            s += 7;
        }
        if n.contains("applist") {
            s += 26;
        }
        if n.contains("square44x44") {
            s += 20;
        }
        if n.contains("square150x150") {
            s += 12;
        }
        if n.contains("logo") {
            s += 4;
        }
        s
    }

    fn collect(dir: &std::path::Path, depth: u32, out: &mut Vec<(i32, std::path::PathBuf)>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                if depth > 0 {
                    collect(&path, depth - 1, out);
                }
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let s = score(&name);
            if s > 0 {
                out.push((s, path));
            }
        }
    }

    let mut found = Vec::new();
    collect(install_dir, 2, &mut found);
    found.sort_by_key(|entry| std::cmp::Reverse(entry.0));
    found
        .into_iter()
        .take(6)
        .find_map(|(_, path)| crate::utils::image_file_to_base64(&path.to_string_lossy()))
}

#[cfg(nuvoraos_windows)]
fn family_from_aumid(aumid: &str) -> Option<&str> {
    let id = aumid.trim().trim_start_matches("shell:AppsFolder\\");
    let before_bang = id.split('!').next()?;
    if before_bang.contains('_') {
        Some(before_bang)
    } else {
        None
    }
}

#[cfg(nuvoraos_windows)]
/// Icon for a shell app id via shell:AppsFolder (SHGetFileInfoW can't do these).
fn icon_from_aumid(aumid: &str) -> Option<String> {
    // Best case: the package's own unplated logo asset.
    if let Some(family) = family_from_aumid(aumid) {
        if let Some(dir) = package_install_dir(family) {
            if let Some(icon) = package_logo_icon(&dir) {
                return Some(icon);
            }
        }
    }

    unsafe {
        use windows::Win32::Foundation::SIZE;
        use windows::Win32::UI::Shell::{IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF, SIIGBF_BIGGERSIZEOK, SIIGBF_ICONONLY};

        let id = aumid.trim().trim_start_matches("shell:AppsFolder\\");
        if id.is_empty() { return None; }

        let parsing_name = format!("shell:AppsFolder\\{}", id);
        let wide: Vec<u16> = parsing_name.encode_utf16().chain(std::iter::once(0)).collect();
        let factory: IShellItemImageFactory = SHCreateItemFromParsingName(windows::core::PCWSTR(wide.as_ptr()), None).ok()?;

        let size = SIZE { cx: 256, cy: 256 };
        let hbitmap = factory.GetImage(size, SIIGBF(SIIGBF_ICONONLY.0 | SIIGBF_BIGGERSIZEOK.0))
            .or_else(|_| factory.GetImage(size, SIIGBF_BIGGERSIZEOK))
            .ok()?;
        if hbitmap.0.is_null() { return None; }

        let result = crate::utils::hbitmap_to_base64(hbitmap);
        let _ = windows::Win32::Graphics::Gdi::DeleteObject(hbitmap.into());
        result
    }
}

/// RAII guard that balances `CoInitializeEx` without uninitializing an apartment
/// that was already initialized with a different mode (`RPC_E_CHANGED_MODE`).
#[cfg(nuvoraos_windows)]
struct ComGuard(bool);

#[cfg(nuvoraos_windows)]
impl ComGuard {
    unsafe fn init_mta() -> Self {
        let hr = windows::Win32::System::Com::CoInitializeEx(
            None,
            windows::Win32::System::Com::COINIT_MULTITHREADED,
        );
        Self(hr.is_ok())
    }
}

#[cfg(nuvoraos_windows)]
impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.0 {
            unsafe { windows::Win32::System::Com::CoUninitialize(); }
        }
    }
}

#[cfg(nuvoraos_windows)]
/// Package family name (Name_PublisherId) from a WindowsApps exe path.
fn package_family_from_windows_apps_path(path: &str) -> Option<String> {
    let lower = path.to_ascii_lowercase();
    let idx = lower.find("\\windowsapps\\")?;
    let rest = &path[idx + "\\windowsapps\\".len()..];
    let folder = rest.split(['\\', '/']).next()?;
    let (before_publisher, publisher) = folder.rsplit_once("__")?;
    let name = before_publisher.split('_').next()?;
    if name.is_empty() || publisher.is_empty() { return None; }
    Some(format!("{}_{}", name, publisher))
}

#[cfg(nuvoraos_windows)]
/// Looks up the exact AUMID of a package family by walking shell:AppsFolder.
fn find_aumid_by_family(family: &str) -> Option<String> {
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::UI::Shell::{SHGetKnownFolderIDList, FOLDERID_AppsFolder, SHGetDesktopFolder, IShellFolder, IEnumIDList, SHGetNameFromIDList, ILCombine, ILFree, SIGDN_DESKTOPABSOLUTEPARSING, SHCONTF_FOLDERS, SHCONTF_NONFOLDERS};

    unsafe {
        let pidl_apps = SHGetKnownFolderIDList(&FOLDERID_AppsFolder, 0, None).ok()?;
        let result = (|| -> Option<String> {
            let desktop = SHGetDesktopFolder().ok()?;
            let apps_folder: IShellFolder = desktop.BindToObject(pidl_apps, None).ok()?;
            let mut enum_id: Option<IEnumIDList> = None;
            if apps_folder.EnumObjects(HWND(std::ptr::null_mut()), (SHCONTF_FOLDERS.0 | SHCONTF_NONFOLDERS.0) as u32, &mut enum_id).is_err() { return None; }
            let enum_id = enum_id?;

            let prefix = format!("{}!", family);
            let mut pidl_buf: [*mut windows::Win32::UI::Shell::Common::ITEMIDLIST; 1] = [std::ptr::null_mut()];
            let mut fetched = 0;
            while enum_id.Next(&mut pidl_buf, Some(&mut fetched)).is_ok() && fetched > 0 {
                let pidl_item = pidl_buf[0];
                pidl_buf[0] = std::ptr::null_mut();
                if pidl_item.is_null() { continue; }

                let absolute_pidl = ILCombine(Some(pidl_apps as *const _), Some(pidl_item as *const _));
                if absolute_pidl.is_null() {
                    CoTaskMemFree(Some(pidl_item as *const _));
                    continue;
                }

                let mut found = None;
                if let Ok(p_ptr) = SHGetNameFromIDList(absolute_pidl, SIGDN_DESKTOPABSOLUTEPARSING) {
                    let s = String::from_utf16_lossy(windows::core::PCWSTR(p_ptr.0).as_wide());
                    CoTaskMemFree(Some(p_ptr.0 as *const _));
                    if s.starts_with(&prefix) { found = Some(s); }
                }
                ILFree(Some(absolute_pidl as *const _));
                CoTaskMemFree(Some(pidl_item as *const _));
                if found.is_some() { return found; }
            }
            None
        })();
        CoTaskMemFree(Some(pidl_apps as *const _));
        result
    }
}

#[cfg(nuvoraos_windows)]
/// Package root (the `Name_version__publisher` folder) of an exe inside
/// WindowsApps, derived straight from the path.
fn package_root_from_path(path: &str) -> Option<std::path::PathBuf> {
    let lower = path.to_ascii_lowercase();
    let idx = lower.find("\\windowsapps\\")?;
    let rest = &path[idx + "\\windowsapps\\".len()..];
    let folder = rest.split(['\\', '/']).next()?;
    if !folder.contains("__") {
        return None;
    }
    Some(std::path::Path::new(&path[..idx]).join("WindowsApps").join(folder))
}

#[cfg(nuvoraos_windows)]
/// Icon for exes inside an MSIX package. The exe has none, so use the manifest logo.
fn packaged_exe_icon(path: &str) -> Option<String> {
    // Prefer the package's own unplated logo asset: the shell only hands out the
    // plated tile for these, which looks like a stamp on a coloured square.
    if let Some(root) = package_root_from_path(path) {
        if let Some(icon) = package_logo_icon(&root) {
            return Some(icon);
        }
    }
    let family = package_family_from_windows_apps_path(path)?;
    if let Some(dir) = package_install_dir(&family) {
        if let Some(icon) = package_logo_icon(&dir) {
            return Some(icon);
        }
    }
    let aumid = find_aumid_by_family(&family)?;
    icon_from_aumid(&aumid)
}

#[cfg(nuvoraos_windows)]
/// Process command line via WMI, used to spot PWAs inside browser processes.
fn process_command_line(pid: u32) -> Option<String> {
    use serde::Deserialize;
    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Win32Process {
        command_line: Option<String>,
    }

    let com = wmi::COMLibrary::new().ok()?;
    let connection = wmi::WMIConnection::new(com).ok()?;
    let results: Vec<Win32Process> = connection
        .raw_query(format!("SELECT CommandLine FROM Win32_Process WHERE ProcessId = {}", pid))
        .ok()?;
    results.into_iter().next().and_then(|p| p.command_line)
}

#[cfg(nuvoraos_windows)]
fn pwa_icon_from_command_line(process_path: &str, command_line: &str) -> Option<String> {
    // Store PWAs from Edge carry their package id here.
    if let Some(aumid) = extract_arg(command_line, "--ip-aumid=") {
        if let Some(icon) = icon_from_aumid(&aumid) { return Some(icon); }
    }
    // Installed web app windows carry the web app id.
    if command_line.contains("--app-id=") {
        if let Some(icon_path) = find_browser_pwa_icon(process_path, command_line) {
            if let Some(icon) = crate::utils::image_file_to_base64(&icon_path) { return Some(icon); }
        }
    }
    None
}

#[cfg(nuvoraos_windows)]
/// Web app ids are 32 chars, a-p.
pub(crate) fn browser_web_app_id_from_aumid(id: &str) -> Option<String> {
    let is_web_app_id = |s: &str| s.len() == 32 && s.bytes().all(|b| (b'a'..=b'p').contains(&b));
    if let Some(segment) = id.rsplit('.').next() {
        if is_web_app_id(segment) { return Some(segment.to_string()); }
    }
    if let Some(idx) = id.find("_crx_") {
        if let Some(segment) = id[idx + 5..].split('.').next() {
            if is_web_app_id(segment) { return Some(segment.to_string()); }
        }
    }
    None
}

#[cfg(nuvoraos_windows)]
/// True if an AUMID belongs to a browser-hosted app (PWA) and not the browser itself.
/// Brave uses a shortened id, so the _crx_ marker is checked directly.
pub(crate) fn is_browser_pwa_aumid(id: &str) -> bool {
    id.contains('!') || id.contains("_crx_") || browser_web_app_id_from_aumid(id).is_some()
}

#[cfg(nuvoraos_windows)]
unsafe fn pwa_icon_for_window(hwnd: HWND, process_path: &str) -> Option<String> {
    // The window's own AUMID is the most reliable, the command line isn't (Edge reuses its browser process).
    match crate::utils::get_window_app_user_model_id(hwnd) {
        Some(id) if id.contains('!') => {
            if let Some(icon) = icon_from_aumid(&id) { return Some(icon); }
        }
        Some(id) if is_browser_pwa_aumid(&id) => {
            // PWA window: app id from the AUMID, else from the command line.
            let mut pid = 0u32;
            windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 { return None; }
            if let Some(app_id) = browser_web_app_id_from_aumid(&id) {
                if let Some(icon_path) = find_browser_pwa_icon(process_path, &format!("--app-id={}", app_id)) {
                    if let Some(icon) = crate::utils::image_file_to_base64(&icon_path) { return Some(icon); }
                }
            }
            if let Some(command_line) = process_command_line(pid) {
                if let Some(icon) = pwa_icon_from_command_line(process_path, &command_line) { return Some(icon); }
            }
            return None;
        }
        // Plain browser window. Its process command line can carry an --app-id from another
        // window, so skip it and let the caller use the window icon.
        Some(_) => return None,
        None => {}
    }
    // Fall back to the command line when the window has no id.
    let mut pid = 0u32;
    windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == 0 { return None; }
    let command_line = process_command_line(pid)?;
    pwa_icon_from_command_line(process_path, &command_line)
}

#[cfg(nuvoraos_windows)]
/// Finds a web app's icon in the browser profile (Manifest Resources/<id>/Icons,
/// or the old _crx_ layout).
fn find_browser_pwa_icon(executable_path: &str, args: &str) -> Option<String> {
    let app_id = extract_arg(args, "--app-id=")?;
    let local = std::env::var("LOCALAPPDATA").ok()?;

    let chrome_base = format!("{}\\Google\\Chrome\\User Data", local);
    let edge_base = format!("{}\\Microsoft\\Edge\\User Data", local);
    let brave_base = format!("{}\\BraveSoftware\\Brave-Browser\\User Data", local);
    let vivaldi_base = format!("{}\\Vivaldi\\User Data", local);
    let browser_path = executable_path.to_lowercase();
    let bases = if browser_path.contains("msedge") {
        vec![edge_base, chrome_base]
    } else if browser_path.contains("brave") {
        vec![brave_base, chrome_base]
    } else if browser_path.contains("vivaldi") {
        vec![vivaldi_base, chrome_base]
    } else {
        vec![chrome_base, edge_base]
    };

    let profile = extract_arg(args, "--profile-directory=").unwrap_or_else(|| "Default".to_string());

    for base in bases {
        if !std::path::Path::new(&base).is_dir() { continue; }

        let mut profiles = vec![profile.clone()];
        if let Ok(entries) = std::fs::read_dir(&base) {
            for entry in entries.flatten() {
                if entry.path().is_dir() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if !profiles.iter().any(|p| p.eq_ignore_ascii_case(&name)) { profiles.push(name); }
                }
            }
        }

        for prof in profiles {
            let web_apps = std::path::Path::new(&base).join(&prof).join("Web Applications");
            if !web_apps.is_dir() { continue; }

            let candidates = [
                web_apps.join("Manifest Resources").join(&app_id),
                web_apps.join(&app_id),
                web_apps.join(format!("_crx_{}", app_id)),
            ];
            for dir in candidates {
                if let Some(icon) = find_largest_image_in_dir(&dir) { return Some(icon); }
            }
        }
    }
    None
}

#[cfg(nuvoraos_windows)]
fn find_largest_image_in_dir(dir: &std::path::Path) -> Option<String> {
    if !dir.is_dir() { return None; }
    let mut best: Option<(u64, String)> = None;
    collect_images(dir, 0, &mut best);
    best.map(|(_, path)| path)
}

#[cfg(nuvoraos_windows)]
fn collect_images(dir: &std::path::Path, depth: u32, best: &mut Option<(u64, String)>) {
    if depth > 3 { return; }
    let Ok(entries) = std::fs::read_dir(dir) else { return; };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_images(&path, depth + 1, best);
            continue;
        }
        let Some(ext) = path.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()) else { continue; };
        if !matches!(ext.as_str(), "png" | "ico" | "jpg" | "jpeg" | "bmp" | "webp") { continue; }
        let score = image_size_score(&path);
        let is_better = match best.as_ref() {
            Some((best_score, _)) => score > *best_score,
            None => true,
        };
        if is_better {
            *best = Some((score, path.to_string_lossy().to_string()));
        }
    }
}

#[cfg(nuvoraos_windows)]
/// Scores an icon by the size in its file name (256.png, 192x192.png).
fn image_size_score(path: &std::path::Path) -> u64 {
    let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_lowercase();
    let mut score: u64 = 0;
    for token in name.split(|c: char| !c.is_ascii_digit() && c != 'x') {
        if token.is_empty() { continue; }
        if let Some(idx) = token.find('x') {
            let (w, h) = token.split_at(idx);
            let h = &h[1..];
            if let (Ok(w), Ok(h)) = (w.parse::<u64>(), h.parse::<u64>()) {
                if w <= 4096 && h <= 4096 {
                    score = score.max(w.saturating_mul(h));
                }
            }
        } else if let Ok(n) = token.parse::<u64>() {
            if n <= 4096 {
                score = score.max(n.saturating_mul(n));
            }
        }
    }
    score
}

static LAST_ICON_SAVE_REQUEST: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);

pub fn schedule_icon_cache_save(app: AppHandle) {
    let now = crate::utils::get_now_ms();
    LAST_ICON_SAVE_REQUEST.store(now, Ordering::Relaxed);

    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(tokio::time::Duration::from_millis(1000)).await;
        let last = LAST_ICON_SAVE_REQUEST.load(Ordering::Relaxed);
        if now == last || crate::utils::get_now_ms() - last >= 950 {
            if let Ok(dir) = app.path().app_config_dir() {
                let cache_path = dir.join("icons_cache.json");
                if let Some(c) = crate::state::ICON_CACHE.get() {
                    let snapshot = if let Ok(lock) = c.lock() {
                        serde_json::to_string(&*lock).unwrap_or_default()
                    } else {
                        String::new()
                    };
                    if !snapshot.is_empty() {
                        let _ = tauri::async_runtime::spawn_blocking(move || {
                            let _ = std::fs::write(&cache_path, snapshot);
                        }).await;
                    }
                }
            }
        }
    });
}

#[cfg(nuvoraos_windows)]
fn generic_exe_icon() -> Option<&'static str> {
    use std::sync::OnceLock;
    static GENERIC: OnceLock<Option<String>> = OnceLock::new();
    GENERIC
        .get_or_init(|| unsafe {
            use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_NORMAL;
            use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
            use windows::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON, SHGFI_USEFILEATTRIBUTES};
            use windows::Win32::UI::WindowsAndMessaging::DestroyIcon;

            let com = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let mut shfi: SHFILEINFOW = std::mem::zeroed();
            let name: Vec<u16> = "placeholder.exe".encode_utf16().chain(std::iter::once(0)).collect();
            let res = SHGetFileInfoW(
                windows::core::PCWSTR(name.as_ptr()),
                FILE_ATTRIBUTE_NORMAL,
                Some(&mut shfi),
                std::mem::size_of::<SHFILEINFOW>() as u32,
                SHGFI_ICON | SHGFI_LARGEICON | SHGFI_USEFILEATTRIBUTES,
            );
            let icon = if res != 0 && !shfi.hIcon.is_invalid() {
                let icon = icon_to_base64(shfi.hIcon);
                let _ = DestroyIcon(shfi.hIcon);
                icon
            } else {
                None
            };
            if com { CoUninitialize(); }
            icon
        })
        .as_deref()
}

#[cfg(nuvoraos_windows)]
fn is_generic_icon(icon: &str) -> bool {
    generic_exe_icon().is_some_and(|g| g == icon)
}

#[cfg(nuvoraos_windows)]
fn icon_from_exe_neighbourhood(exe: &str) -> Option<String> {
    use windows::Win32::UI::Shell::ExtractIconExW;
    use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, HICON};

    let wide: Vec<u16> = exe.encode_utf16().chain(std::iter::once(0)).collect();
    let mut large = HICON::default();
    let extracted = unsafe { ExtractIconExW(windows::core::PCWSTR(wide.as_ptr()), 0, Some(&mut large), None, 1) };
    if extracted > 0 && !large.is_invalid() {
        let icon = unsafe { icon_to_base64(large) };
        let _ = unsafe { DestroyIcon(large) };
        if let Some(icon) = icon.filter(|i| !is_generic_icon(i)) {
            return Some(icon);
        }
    }

    let dir = std::path::Path::new(exe).parent()?;
    let stem = std::path::Path::new(exe).file_stem()?.to_string_lossy().to_string();
    let candidates = [
        dir.join(format!("{}.ico", stem)),
        dir.join("icon.ico"),
        dir.join("app.ico"),
        dir.parent()?.join(format!("{}.ico", stem)),
        dir.parent()?.join("icon.ico"),
    ];
    candidates
        .iter()
        .filter(|p| p.is_file())
        .find_map(|p| image_file_to_base64(&p.to_string_lossy()))
        .filter(|i| !is_generic_icon(i))
}

/// Disk cache of icon data URIs, read once per process. Parsing the ~1.5 MB
/// JSON file used to run inside the first `get_app_icon` call on the async
/// runtime; `preload_icon_cache` warms it on a worker thread instead.
#[cfg(nuvoraos_windows)]
fn icon_cache(app: &AppHandle) -> &'static std::sync::Mutex<std::collections::HashMap<String, String>> {
    let cache_dir = app.path().app_config_dir().unwrap_or_default();
    crate::state::ICON_CACHE.get_or_init(|| {
        let cache_path = cache_dir.join("icons_cache.json");
        let version_marker = cache_dir.join("icons_cache_v3");
        if !version_marker.exists() {
            let _ = std::fs::remove_file(&cache_path);
            let _ = std::fs::create_dir_all(&cache_dir);
            let _ = std::fs::write(&version_marker, b"1");
        }
        let mut map = std::collections::HashMap::new();
        if let Ok(content) = std::fs::read_to_string(&cache_path) {
            if let Ok(existing) = serde_json::from_str::<std::collections::HashMap<String, String>>(&content) {
                map = existing;
            }
        }
        std::sync::Mutex::new(map)
    })
}

/// Loads the icon cache shortly after startup, off the command hot path.
#[cfg(nuvoraos_windows)]
pub fn preload_icon_cache(app: AppHandle) {
    std::thread::Builder::new()
        .name("nuvoraos-icon-cache".into())
        .spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(350));
            let _ = icon_cache(&app);
        })
        .ok();
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn get_app_icon(app: AppHandle, path: String, name: Option<String>, hwnd: Option<isize>) -> Result<Option<String>, String> {
    let cache_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let cache_key = get_cache_key(&path, name.as_deref());

    if path == "nuvoraos-settings" {
        if let Some(icon) = app.default_window_icon() {
            if let Some(rgba) = image::RgbaImage::from_raw(icon.width(), icon.height(), icon.rgba().to_vec()) {
                let mut out = Vec::new();
                if image::DynamicImage::ImageRgba8(rgba).write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png).is_ok() {
                    use base64::Engine;
                    let b64 = base64::engine::general_purpose::STANDARD.encode(&out);
                    return Ok(Some(format!("data:image/png;base64,{}", b64)));
                }
            }
        }
    }

    // Strategy 0: Check for custom icon first
    let custom_icons_dir = cache_dir.join("custom_icons");
    let custom_file = custom_icons_dir.join(format!("{}.png", sanitize_filename(&cache_key)));
    if custom_file.exists() {
        if let Ok(data) = std::fs::read(&custom_file) {
            use base64::Engine;
            let b64 = base64::engine::general_purpose::STANDARD.encode(&data);
            return Ok(Some(format!("data:image/png;base64,{}", b64)));
        }
    }

    let cache = icon_cache(&app);

    let is_uwp_host = path.to_lowercase().contains("applicationframehost.exe");
    let stale_store_path = path.to_lowercase().contains("\\windowsapps\\") && !std::path::Path::new(&path).exists();
    let match_by_name = is_uwp_host || stale_store_path;
    let lookup_name: Option<String> = name.clone().or_else(|| {
        if stale_store_path {
            std::path::Path::new(&path).file_stem().map(|s| s.to_string_lossy().to_string())
        } else {
            None
        }
    });

    if match_by_name {
        let apps_cache = INSTALLED_APPS_CACHE.get_or_init(|| std::sync::Mutex::new(Vec::new()));
        let empty = apps_cache.lock().map(|a| a.is_empty()).unwrap_or(true);
        if empty && !IS_SCANNING.load(Ordering::Relaxed) { crate::services::trigger_app_scan(); }
        let start = std::time::Instant::now();
        while IS_SCANNING.load(Ordering::Relaxed) && start.elapsed() < std::time::Duration::from_secs(10) {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        }
    }

    if let Some(apps_cache) = INSTALLED_APPS_CACHE.get() {
        if let Ok(apps) = apps_cache.lock() {
            let scanned = apps.iter().find(|a| {
                a.icon.is_some()
                    && (a.path == path
                        || (match_by_name && lookup_name.as_deref().is_some_and(|n| a.name.eq_ignore_ascii_case(n))))
            });
            if let Some(scanned) = scanned {
                // `find` already required `icon.is_some()`, but cloning through
                // the Option keeps this panic-free if that filter ever changes.
                if let Some(icon) = scanned.icon.clone() {
                    if let Ok(mut c) = cache.lock() {
                        c.insert(cache_key.clone(), icon.clone());
                    }
                    schedule_icon_cache_save(app.clone());
                    return Ok(Some(icon));
                }
            }
        }
    }

    {
        let path_for_pin = path.clone();
        let pin_icon = tauri::async_runtime::spawn_blocking(move || unsafe {
            use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED, CoUninitialize};
            let com = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            let icon = crate::taskbar_pins::icon_for_target(&path_for_pin);
            if com { CoUninitialize(); }
            icon
        }).await.unwrap_or(None);

        if let Some(icon) = pin_icon {
            if let Ok(mut c) = cache.lock() { c.insert(cache_key.clone(), icon.clone()); }
            schedule_icon_cache_save(app.clone());
            return Ok(Some(icon));
        }
    }

    let cached = cache.lock().ok().and_then(|c| c.get(&cache_key).cloned());
    if let Some(icon) = cached {
        let stale = tauri::async_runtime::spawn_blocking({
            let icon = icon.clone();
            move || is_generic_icon(&icon)
        })
        .await
        .unwrap_or(false);
        if !stale {
            return Ok(Some(icon));
        }
        if let Ok(mut c) = cache.lock() { c.remove(&cache_key); }
    }

    // Resolve bare names (notepad.exe) first so Store packages get their own logo, not the System32 stub.
    let mut path = path;
    if !path.contains('\\') && !path.contains('/') {
        if let Some(resolved) = resolve_executable_path(&path) {
            path = resolved;
        }
    }

    // A running window can report a shell app id instead of a file: a PWA keeps
    // its web app id, a browser window or an unpackaged app can put anything in
    // the window's AUMID. When that id doesn't resolve to a shell item, nothing
    // below can read an icon from it and the dock fell back to the app's first
    // letter. The window's process executable always has the real icon.
    let window_exe = if is_aumid_path(&path) || !std::path::Path::new(&path).exists() {
        hwnd
            .and_then(|h| unsafe { window_process_path(HWND(h as *mut _)) })
            // ApplicationFrameHost only draws the frame; its own icon is a blank
            // window and would be no better than the letter tile.
            .filter(|exe| !exe.to_lowercase().ends_with("\\applicationframehost.exe"))
    } else {
        None
    };

    // Strategy 2: shell-resolved icons for Store/UWP/PWA ids and exes inside MSIX packages.
    let aumid_opt = if is_aumid_path(&path) {
        Some(path.trim().trim_start_matches("shell:AppsFolder\\").to_string())
    } else {
        None
    };
    let packaged_exe = path.to_lowercase().contains("\\windowsapps\\");
    if aumid_opt.is_some() || packaged_exe {
        let path_owned = path.clone();
        let result = tauri::async_runtime::spawn_blocking(move || {
            let _com = unsafe { ComGuard::init_mta() };
            match aumid_opt {
                Some(aumid) => icon_from_aumid(&aumid),
                None => packaged_exe_icon(&path_owned),
            }
        }).await.unwrap_or(None);

        if let Some(base64) = result {
            if let Ok(mut c) = cache.lock() { c.insert(cache_key.clone(), base64.clone()); }
            schedule_icon_cache_save(app);
            return Ok(Some(base64));
        }
    }

    // Strategy 3: Extract icon from live window HWND
    if let Some(h) = hwnd {
        // A window whose path is a shell id still belongs to a real executable;
        // use it so browser-host detection (PWA logos) works for those too.
        let path_owned = window_exe.clone().unwrap_or_else(|| path.clone());
        let result = tauri::async_runtime::spawn_blocking(move || unsafe {
            use windows::Win32::UI::WindowsAndMessaging::{GetClassLongPtrW, GCLP_HICON, WM_GETICON, ICON_BIG, SendMessageTimeoutW, SMTO_ABORTIFHUNG};

            let _com = ComGuard::init_mta();

            // Browser-hosted PWAs only show the browser icon on the window, so go by the
            // window's AUMID (command line as fallback).
            if is_browser_host_process(&path_owned) {
                if let Some(icon) = pwa_icon_for_window(HWND(h as *mut _), &path_owned) {
                    return Some(icon);
                }
            }

            let h_hwnd = HWND(h as *mut _);

            let mut h_icon = windows::Win32::UI::WindowsAndMessaging::HICON(GetClassLongPtrW(h_hwnd, GCLP_HICON) as *mut _);
            if h_icon.is_invalid() {
                h_icon = windows::Win32::UI::WindowsAndMessaging::HICON(GetClassLongPtrW(h_hwnd, windows::Win32::UI::WindowsAndMessaging::GCL_HICON) as *mut _);
            }

            if h_icon.is_invalid() {
                let mut res = 0usize;
                let _ = SendMessageTimeoutW(h_hwnd, WM_GETICON, windows::Win32::Foundation::WPARAM(ICON_BIG as usize), windows::Win32::Foundation::LPARAM(0), SMTO_ABORTIFHUNG, 250, Some(&mut res));
                if res != 0 { h_icon = windows::Win32::UI::WindowsAndMessaging::HICON(res as *mut _); }
            }

            if !h_icon.is_invalid() { icon_to_base64(h_icon) } else { None }
        }).await.unwrap_or(None);

        if let Some(base64) = result {
            if let Ok(mut c) = cache.lock() {
                c.insert(cache_key.clone(), base64.clone());
            }
            schedule_icon_cache_save(app);
            return Ok(Some(base64));
        }
    }

    // Strategy 4: Extract icon from file path
    // Read the icon from a path that is really a file; a bare shell id has no
    // icon of its own, so the window's executable stands in for it.
    let path_clone = if std::path::Path::new(&path).exists() {
        path.clone()
    } else {
        window_exe.clone().unwrap_or_else(|| path.clone())
    };
    let ck_clone = cache_key.clone();
    let file_icon = tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON};
        use windows::Win32::UI::WindowsAndMessaging::DestroyIcon;

        let _com = ComGuard::init_mta();
        let result = {
            let (mut actual_path, args) = if path_clone.to_lowercase().ends_with(".lnk") {
                resolve_shortcut(&path_clone).unwrap_or((path_clone.clone(), String::new()))
            } else {
                (path_clone.clone(), String::new())
            };

            // Shortcuts can have their own icon file (Firefox web apps).
            let mut icon_data = if path_clone.to_lowercase().ends_with(".lnk") {
                get_shortcut_icon_location(&path_clone).and_then(|p| image_file_to_base64(&p))
            } else {
                None
            };

            // Web apps keep their icon in the browser profile.
            if icon_data.is_none() {
                if let Some(pwa_icon_path) = find_browser_pwa_icon(&actual_path, &args) {
                    icon_data = image_file_to_base64(&pwa_icon_path);
                }
            }

            // UWP shortcuts launch `explorer.exe shell:AppsFolder\<AUMID>`.
            if icon_data.is_none() {
                if let Some(aumid) = extract_arg(&args, "shell:AppsFolder\\") {
                    icon_data = icon_from_aumid(&aumid);
                }
            }

            if let Some(icon) = icon_data {
                if let Some(cache) = ICON_CACHE.get() { if let Ok(mut lock) = cache.lock() { lock.insert(ck_clone, icon.clone()); } }
                return Some(icon);
            }

            // Robust path resolution for common apps
            if !std::path::Path::new(&actual_path).is_absolute() {
                let lower = actual_path.to_lowercase();
                if lower == "code" || lower == "code.exe" {
                    if let Ok(home) = std::env::var("USERPROFILE") {
                        let p = format!("{}\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe", home);
                        if std::path::Path::new(&p).exists() { actual_path = p; }
                    }
                } else if lower == "msedge" || lower == "msedge.exe" {
                    let candidates = [
                        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                    ];
                    for c in &candidates {
                        if std::path::Path::new(c).exists() { actual_path = c.to_string(); break; }
                    }
                } else if lower == "notepad" || lower == "notepad.exe" {
                    let candidates = [
                        r"C:\Windows\System32\notepad.exe",
                        r"C:\Windows\notepad.exe",
                    ];
                    for c in &candidates {
                        if std::path::Path::new(c).exists() { actual_path = c.to_string(); break; }
                    }
                } else if lower == "explorer" || lower == "explorer.exe" {
                    let p = r"C:\Windows\explorer.exe";
                    if std::path::Path::new(p).exists() { actual_path = p.to_string(); }
                }
            }

            if actual_path.to_lowercase().starts_with("shell:") {
                if let Some(icon) = crate::utils::icon_from_parsing_name(&actual_path) {
                    if let Some(cache) = ICON_CACHE.get() { if let Ok(mut lock) = cache.lock() { lock.insert(ck_clone, icon.clone()); } }
                    return Some(icon);
                }
            }

            let mut shfi: SHFILEINFOW = std::mem::zeroed();
            let icon_path = &actual_path;
            let path_u16: Vec<u16> = icon_path.encode_utf16().chain(std::iter::once(0)).collect();
            let res = SHGetFileInfoW(windows::core::PCWSTR(path_u16.as_ptr()), Default::default(), Some(&mut shfi), std::mem::size_of::<SHFILEINFOW>() as u32, SHGFI_ICON | SHGFI_LARGEICON);

            if res != 0 && !shfi.hIcon.is_invalid() {
                let mut base64_icon = icon_to_base64(shfi.hIcon);
                let _ = DestroyIcon(shfi.hIcon);
                if base64_icon.as_deref().is_some_and(is_generic_icon) {
                    base64_icon = icon_from_exe_neighbourhood(&actual_path);
                }
                if let Some(ref base64) = base64_icon {
                    if let Some(cache) = ICON_CACHE.get() { if let Ok(mut lock) = cache.lock() { lock.insert(ck_clone, base64.clone()); } }
                }
                Some(base64_icon)
            } else { None }
        };
        result.flatten()
    }).await.map_err(|e| e.to_string())?;

    if file_icon.is_some() {
        schedule_icon_cache_save(app);
    } else {
        // Worth a line in the log when it happens: a missing icon shows up as a
        // letter tile, and the path/name here is what a report needs.
        crate::diagnostics::log(&format!(
            "icon: no source for path={path} name={name:?} hwnd={hwnd:?} exe={window_exe:?}"
        ));
    }
    Ok(file_icon)
}

/// Windows accepts `\\` as a separator, so a path that was serialized twice
/// (`C:\\Program Files\\Google\\Chrome\\...`) still launches, but every lookup
/// that compares it as a string misses: the icon came back empty and the dock
/// fell back to the app's first letter. Collapse the runs, keeping a leading
/// UNC prefix (`\\server\share`) intact.
fn normalize_pinned_path(path: &str) -> String {
    if !path.contains("\\\\") {
        return path.to_string();
    }
    let (head, rest) = match path.strip_prefix("\\\\") {
        Some(rest) => ("\\\\", rest),
        None => ("", path),
    };
    let mut out = String::with_capacity(path.len());
    out.push_str(head);
    let mut prev_sep = false;
    for ch in rest.chars() {
        if ch == '\\' {
            if prev_sep {
                continue;
            }
            prev_sep = true;
        } else {
            prev_sep = false;
        }
        out.push(ch);
    }
    out
}

/// Rewrites doubled separators in place. Returns true when anything changed.
fn normalize_pinned_paths(apps: &mut [AppInfo]) -> bool {
    let mut changed = false;
    for app in apps.iter_mut() {
        let fixed = normalize_pinned_path(&app.path);
        if fixed != app.path {
            app.path = fixed;
            changed = true;
        }
    }
    changed
}

#[tauri::command]
pub fn save_pinned_apps(app: AppHandle, apps: Vec<AppInfo>) -> Result<(), String> {
    let path = app.path().app_config_dir().map_err(|e| e.to_string())?.join("pinned_apps.json");
    if let Some(parent) = path.parent() { let _ = std::fs::create_dir_all(parent); }
    let mut apps = apps;
    normalize_pinned_paths(&mut apps);
    let content = serde_json::to_string(&apps).map_err(|e| e.to_string())?;
    std::fs::write(path, content).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(nuvoraos_windows)]
/// Drop pins whose executable is gone (app uninstalled or moved). Without this
/// an uninstalled app kept sitting in the dock forever: launching it failed and
/// "Dock'tan Kaldır" had no visible effect when the stored path shape differed
/// from the running window. Only absolute file paths are checked; AUMIDs
/// (no separator), shell targets and environment-variable paths are kept.
fn prune_missing_pins(apps: &mut Vec<AppInfo>) -> bool {
    let before = apps.len();
    apps.retain(|app| {
        let path = app.path.trim();
        if path.is_empty() || path == "start" || path.starts_with("nuvoraos-") || path.starts_with("shell:") {
            return true;
        }
        if path.contains('%') || path.contains("${") {
            return true;
        }
        if !(path.contains('\\') || path.contains('/')) {
            return true;
        }
        std::path::Path::new(path).exists()
    });
    before != apps.len()
}

#[cfg(nuvoraos_windows)]
fn repair_pinned_targets(apps: &mut [AppInfo]) -> bool {
    let mut changed = false;
    for app in apps.iter_mut() {
        let Some(target) = resolve_helper_target(&app.path) else { continue };
        app.path = target;
        if let Some(exe) = std::path::Path::new(&app.path).file_name() {
            app.executable = Some(exe.to_string_lossy().into_owned());
        }
        if app.name.to_ascii_lowercase().contains("webhelper") {
            app.name = "Steam".to_string();
        }
        app.hwnd = None;
        app.all_hwnds = None;
        app.is_running = false;
        changed = true;
    }
    changed
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn load_pinned_apps(app: AppHandle) -> Vec<AppInfo> {
    let cfg_dir = app.path().app_config_dir().unwrap_or_default();
    let path = cfg_dir.join("pinned_apps.json");
    let synced_marker = cfg_dir.join("taskbar_pins_synced");

    if !synced_marker.exists() {
        let imported = tauri::async_runtime::spawn_blocking(import_taskbar_pins).await.ok().flatten();
        if let Some(imported) = imported {
            if !imported.is_empty() {
                let _ = save_pinned_apps(app.clone(), imported.clone());
                let _ = std::fs::write(&synced_marker, b"1");
                return imported;
            }
        }
    }

    if let Ok(content) = std::fs::read_to_string(&path) {
        if let Ok(mut apps) = serde_json::from_str::<Vec<AppInfo>>(&content) {
            // A pin whose exe was deleted (uninstalled app) is dead weight and
            // looks like a phantom icon in the dock. Prune it on load.
            let pruned = prune_missing_pins(&mut apps);
            // Pins created before the helper-process fix store a helper exe
            // (Steam's window belongs to steamwebhelper.exe). Repair them once
            // so an existing pin starts working without re-pinning.
            let repaired = repair_pinned_targets(&mut apps);
            // A path that went through a double JSON round-trip keeps doubled
            // separators; it launches but no icon or string lookup matches it.
            let normalized = normalize_pinned_paths(&mut apps);
            if pruned || repaired || normalized {
                let _ = save_pinned_apps(app.clone(), apps.clone());
            }
            return apps;
        }
    }

    vec![
        AppInfo { name: "File Explorer".into(), path: "C:\\Windows\\explorer.exe".into(), icon: None, is_running: false, hwnd: None, executable: Some("explorer.exe".into()), all_hwnds: None, args: None },
        AppInfo { name: "Microsoft Edge".into(), path: "msedge".into(), icon: None, is_running: false, hwnd: None, executable: Some("msedge.exe".into()), all_hwnds: None, args: None },
        AppInfo { name: "Notepad".into(), path: "notepad.exe".into(), icon: None, is_running: false, hwnd: None, executable: Some("notepad.exe".into()), all_hwnds: None, args: None },
        AppInfo { name: "Settings".into(), path: "nuvoraos-settings".into(), icon: None, is_running: false, hwnd: None, executable: None, all_hwnds: None, args: None },
    ]
}

#[cfg(nuvoraos_windows)]
fn import_taskbar_pins() -> Option<Vec<AppInfo>> {
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
    unsafe {
        let com = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        let pins = crate::taskbar_pins::read_pins();
        if com { CoUninitialize(); }
        pins
    }
}

#[tauri::command]
pub async fn clear_icon_cache(app: AppHandle) -> Result<(), String> {
    let cache_dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let cache_path = cache_dir.join("icons_cache.json");
    let _ = std::fs::remove_file(&cache_path);
    if let Some(c) = ICON_CACHE.get() {
        if let Ok(mut lock) = c.lock() {
            lock.clear();
        }
    }
    let _ = app.emit("icon-cache-cleared", ());
    Ok(())
}

#[tauri::command]
pub async fn set_custom_icon(app: AppHandle, cache_key: String, icon_data: String) -> Result<String, String> {
    use base64::Engine;
    use image::GenericImageView;

    // Validate and decode the base64 data URI
    let b64_str = if icon_data.starts_with("data:") {
        icon_data.split(',').nth(1).ok_or("Invalid data URI")?
    } else {
        &icon_data
    };

    let raw_bytes = base64::engine::general_purpose::STANDARD
        .decode(b64_str)
        .map_err(|e| format!("Invalid base64: {}", e))?;

    // Decode image to validate and get dimensions
    let img = image::load_from_memory(&raw_bytes)
        .map_err(|e| format!("Invalid image: {}", e))?;

    let (w, h) = img.dimensions();
    if w < 16 || h < 16 {
        return Err("Icon must be at least 16x16 pixels".into());
    }

    // Resize to fit within 256x256 preserving aspect ratio, then center on transparent canvas
    let target = 256u32;
    let final_img = if w > target || h > target {
        let scaled = img.resize(target, target, image::imageops::FilterType::Lanczos3);
        let (sw, sh) = scaled.dimensions();
        let mut canvas = image::RgbaImage::new(target, target);
        let ox = (target - sw) / 2;
        let oy = (target - sh) / 2;
        image::imageops::overlay(&mut canvas, &scaled, ox as i64, oy as i64);
        image::DynamicImage::ImageRgba8(canvas)
    } else {
        img
    };

    // Encode to PNG bytes
    let mut png_bytes: Vec<u8> = Vec::new();
    final_img.write_to(&mut std::io::Cursor::new(&mut png_bytes), image::ImageFormat::Png)
        .map_err(|e| format!("Failed to encode PNG: {}", e))?;

    // Save to custom_icons directory
    let icons_dir = get_custom_icons_dir(&app)?;
    let filename = format!("{}.png", sanitize_filename(&cache_key));
    let file_path = icons_dir.join(&filename);
    std::fs::write(&file_path, &png_bytes).map_err(|e| e.to_string())?;

    // Update manifest mapping sanitized filename -> original cache key
    let manifest_path = icons_dir.join("custom_icons.json");
    let mut manifest: std::collections::HashMap<String, String> = if let Ok(content) = std::fs::read_to_string(&manifest_path) {
        serde_json::from_str(&content).unwrap_or_default()
    } else {
        std::collections::HashMap::new()
    };
    manifest.insert(sanitize_filename(&cache_key), cache_key);
    let _ = std::fs::write(&manifest_path, serde_json::to_string(&manifest).unwrap_or_default());

    // Return the data URI for immediate use
    let b64 = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
    Ok(format!("data:image/png;base64,{}", b64))
}

#[tauri::command]
pub async fn remove_custom_icon(app: AppHandle, path: String, name: Option<String>) -> Result<(), String> {
    let cache_key = get_cache_key(&path, name.as_deref());
    let icons_dir = get_custom_icons_dir(&app)?;
    let sanitized = sanitize_filename(&cache_key);
    let filename = format!("{}.png", sanitized);
    let file_path = icons_dir.join(&filename);
    if file_path.exists() {
        std::fs::remove_file(&file_path).map_err(|e| e.to_string())?;
    }
    // Remove from manifest
    let manifest_path = icons_dir.join("custom_icons.json");
    if let Ok(content) = std::fs::read_to_string(&manifest_path) {
        if let Ok(mut manifest) = serde_json::from_str::<std::collections::HashMap<String, String>>(&content) {
            manifest.remove(&sanitized);
            let _ = std::fs::write(&manifest_path, serde_json::to_string(&manifest).unwrap_or_default());
        }
    }
    // Also remove from persistent cache so the original icon is re-fetched
    if let Some(c) = ICON_CACHE.get() {
        if let Ok(mut lock) = c.lock() {
            lock.remove(&cache_key);
        }
    }
    schedule_icon_cache_save(app);
    Ok(())
}

#[tauri::command]
pub async fn get_custom_icons(app: AppHandle) -> Result<HashMap<String, String>, String> {
    let icons_dir = get_custom_icons_dir(&app)?;
    let manifest_path = icons_dir.join("custom_icons.json");
    let manifest: std::collections::HashMap<String, String> = if let Ok(content) = std::fs::read_to_string(&manifest_path) {
        serde_json::from_str(&content).unwrap_or_default()
    } else {
        std::collections::HashMap::new()
    };
    let mut result = HashMap::new();
    if let Ok(entries) = std::fs::read_dir(&icons_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("png") {
                if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                    // Use original cache key from manifest, fallback to sanitized stem
                    let key = manifest.get(stem).cloned().unwrap_or_else(|| stem.to_string());
                    if let Ok(data) = std::fs::read(&path) {
                        use base64::Engine;
                        let b64 = base64::engine::general_purpose::STANDARD.encode(&data);
                        result.insert(key, format!("data:image/png;base64,{}", b64));
                    }
                }
            }
        }
    }
    Ok(result)
}

/// Validates, centre-crops and re-encodes a user-picked image so it can be used
/// as the NuvoraOS logo everywhere (dock, settings title, splash). Returns a PNG
/// data URI; the frontend stores it under `nuvoraos-logo`. Decoding here means an
/// SVG, a corrupt file or a giant photo gets a readable error instead of
/// breaking every window that renders the logo.
#[tauri::command]
pub fn prepare_nuvoraos_logo(icon_data: String) -> Result<String, String> {
    use base64::Engine;
    use image::GenericImageView;

    let b64_str = if icon_data.starts_with("data:") {
        icon_data.split(',').nth(1).unwrap_or("")
    } else {
        &icon_data
    };
    let raw_bytes = base64::engine::general_purpose::STANDARD
        .decode(b64_str)
        .map_err(|_| "Image could not be read".to_string())?;

    let img = image::load_from_memory(&raw_bytes)
        .map_err(|_| "Unsupported image. Use PNG, JPG or WEBP".to_string())?;

    let (w, h) = img.dimensions();
    if w < 24 || h < 24 {
        return Err("Logo must be at least 24x24 pixels".into());
    }

    // Centre-crop to a square first: a wide photo would otherwise shrink to a
    // thin strip inside a big transparent canvas.
    let side = w.min(h);
    let square = img.crop_imm((w - side) / 2, (h - side) / 2, side, side);
    let scaled = square.resize_exact(256, 256, image::imageops::FilterType::Lanczos3);

    let mut png_bytes: Vec<u8> = Vec::new();
    scaled
        .write_to(&mut std::io::Cursor::new(&mut png_bytes), image::ImageFormat::Png)
        .map_err(|e| format!("Failed to encode PNG: {}", e))?;

    let b64 = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
    Ok(format!("data:image/png;base64,{}", b64))
}

/// Validates and downscales an image the user wants to keep in a note.
///
/// Notes are stored as one JSON file, so a 12 MP phone photo would bloat it
/// (and the save round-trip) to several megabytes. Everything is capped at
/// 1400 px on the long edge; opaque pictures become JPEG, anything with
/// transparency stays PNG.
#[tauri::command]
pub fn prepare_note_image(icon_data: String) -> Result<String, String> {
    use base64::Engine;
    use image::GenericImageView;

    let b64_str = if icon_data.starts_with("data:") {
        icon_data.split(',').nth(1).unwrap_or("")
    } else {
        &icon_data
    };
    let raw_bytes = base64::engine::general_purpose::STANDARD
        .decode(b64_str)
        .map_err(|_| "Image could not be read".to_string())?;
    let img = image::load_from_memory(&raw_bytes)
        .map_err(|_| "Unsupported image. Use PNG, JPG, WEBP or GIF".to_string())?;

    const MAX_EDGE: u32 = 1400;
    let (w, h) = img.dimensions();
    let scaled = if w > MAX_EDGE || h > MAX_EDGE {
        img.resize(MAX_EDGE, MAX_EDGE, image::imageops::FilterType::Lanczos3)
    } else {
        img
    };

    let has_alpha = scaled.color().has_alpha();
    let (bytes, mime) = if has_alpha {
        let mut buf: Vec<u8> = Vec::new();
        scaled
            .write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Png)
            .map_err(|e| e.to_string())?;
        (buf, "png")
    } else {
        let mut buf: Vec<u8> = Vec::new();
        let rgb = scaled.to_rgb8();
        image::DynamicImage::ImageRgb8(rgb)
            .write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Jpeg)
            .map_err(|e| e.to_string())?;
        (buf, "jpeg")
    };

    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:image/{};base64,{}", mime, b64))
}

#[tauri::command]
pub async fn get_installed_apps() -> Vec<AppInfo> {
    let cache = INSTALLED_APPS_CACHE.get_or_init(|| std::sync::Mutex::new(Vec::new()));
    let is_empty = if let Ok(lock) = cache.lock() { lock.is_empty() } else { true };
    if is_empty && !IS_SCANNING.load(Ordering::Relaxed) { crate::services::trigger_app_scan(); }
    let start = std::time::Instant::now();
    while IS_SCANNING.load(Ordering::Relaxed) && start.elapsed() < std::time::Duration::from_secs(5) { tokio::time::sleep(std::time::Duration::from_millis(100)).await; }
    if let Ok(cache_lock) = cache.lock() { cache_lock.clone() } else { Vec::new() }
}

#[cfg(nuvoraos_windows)]
/// Hides the system volume/brightness OSD, because NuvoraOS draws its own.
///
/// Win10 hosts the OSD in a `NativeHWNDHost` top-level; Win11 draws it in a
/// small XAML island instead. Only small shell-owned popups are touched, so
/// taskbar flyouts (quick settings, notification centre) keep working on both.
#[tauri::command]
pub fn hide_native_osd() {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowRect, GetWindowThreadProcessId, IsWindowVisible,
        ShowWindow, SW_HIDE,
    };

    unsafe extern "system" fn hide_osd(hwnd: HWND, _: LPARAM) -> BOOL {
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }

        let mut class_buf = [0u16; 128];
        let class_len = GetClassNameW(hwnd, &mut class_buf);
        if class_len <= 0 {
            return BOOL(1);
        }
        let class = String::from_utf16_lossy(&class_buf[..class_len as usize]);
        if !matches!(
            class.as_str(),
            "NativeHWNDHost"
                | "XamlExplorerHostIslandWindow"
                | "Xaml_WindowedPopupClass"
                | "Windows.UI.Core.CoreWindow"
                | "Windows.UI.Composition.DesktopWindowContentBridge"
        ) {
            return BOOL(1);
        }

        // The OSD is a small banner (~300x150). Anything bigger is a flyout.
        let mut rect = windows::Win32::Foundation::RECT::default();
        if GetWindowRect(hwnd, &mut rect).is_err() {
            return BOOL(1);
        }
        let (w, h) = (rect.right - rect.left, rect.bottom - rect.top);
        if w <= 0 || h <= 0 || w > 560 || h > 320 {
            return BOOL(1);
        }

        // Only the shells that actually draw the OSD.
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return BOOL(1);
        }
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return BOOL(1) };
        let mut exe_buf = [0u16; 260];
        let mut exe_len = exe_buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            windows::core::PWSTR(exe_buf.as_mut_ptr()),
            &mut exe_len,
        );
        let _ = CloseHandle(process);
        if ok.is_err() {
            return BOOL(1);
        }
        let exe = String::from_utf16_lossy(&exe_buf[..exe_len as usize])
            .rsplit('\\')
            .next()
            .unwrap_or("")
            .to_lowercase();
        if matches!(exe.as_str(), "explorer.exe" | "shellexperiencehost.exe") {
            let _ = ShowWindow(hwnd, SW_HIDE);
        }
        BOOL(1)
    }

    unsafe {
        let _ = EnumWindows(Some(hide_osd), LPARAM(0));
    }
}

#[tauri::command]
pub fn open_settings_window(app: AppHandle) {
    crate::on_demand_windows::open(&app, crate::on_demand_windows::SETTINGS);
}

#[tauri::command]
pub fn open_calendar_window(app: AppHandle) {
    crate::on_demand_windows::open(&app, crate::on_demand_windows::CALENDAR);
}

#[tauri::command]
pub fn open_notepad_window(app: AppHandle) {
    crate::on_demand_windows::open(&app, crate::on_demand_windows::NOTEPAD);
}

fn notes_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("notes.json"))
}

/// Notepad notes live in one JSON file next to settings.json. Missing file is an empty notebook.
#[tauri::command]
pub fn notes_load(app: AppHandle) -> Result<String, String> {
    let path = notes_path(&app)?;
    match std::fs::read_to_string(&path) {
        Ok(text) => Ok(text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e.to_string()),
    }
}

/// Atomic write (temp file + rename) so a crash mid-save never truncates the notebook.
#[tauri::command]
pub fn notes_save(app: AppHandle, content: String) -> Result<(), String> {
    let path = notes_path(&app)?;
    let temp = path.with_extension("json.tmp");
    std::fs::write(&temp, content).map_err(|e| e.to_string())?;
    std::fs::rename(&temp, &path).map_err(|e| {
        let _ = std::fs::remove_file(&temp);
        e.to_string()
    })
}

/// "Save as": writes one note to a location the user picked in the save dialog.
#[tauri::command]
pub fn notes_export(path: String, content: String) -> Result<(), String> {
    std::fs::write(path, content).map_err(|e| e.to_string())
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn open_tray_at_cursor() {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut cursor = POINT::default();
    let anchor = unsafe { GetCursorPos(&mut cursor) }.ok().map(|_| (cursor.x, cursor.y - 4));
    std::thread::spawn(move || crate::tray_icons::open_native_tray(anchor));
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn show_desktop() {
    toggle_show_desktop();
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn open_tray_from_button(dx: f64, dy: f64) {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut cursor = POINT::default();
    let anchor = unsafe { GetCursorPos(&mut cursor) }.ok().map(|_| (cursor.x + dx.round() as i32, cursor.y + dy.round() as i32 - 8));
    std::thread::spawn(move || crate::tray_icons::open_native_tray(anchor));
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn open_tray_window(app: AppHandle) {
    let anchor = notch_anchor(&app);
    std::thread::spawn(move || crate::tray_icons::open_native_tray(anchor));
}

#[cfg(nuvoraos_windows)]
fn notch_anchor(app: &AppHandle) -> Option<(i32, i32)> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut cursor = POINT::default();
    unsafe { GetCursorPos(&mut cursor).ok()?; }

    let windows = crate::state::main_window_rects().lock().ok()?.clone();
    let label = windows.iter()
        .find(|(_, (pos, size))| {
            cursor.x >= pos.x && cursor.x <= pos.x + size.width as i32 && cursor.y >= pos.y && cursor.y <= pos.y + size.height as i32
        })
        .map(|(label, _)| label.clone())
        .unwrap_or_else(|| "main".to_string());
    let (pos, _) = windows.get(&label).copied()?;
    let scale = app.get_webview_window(&label)?.scale_factor().ok()?;
    let rect = crate::state::notch_rects().lock().ok()?.get(&label).copied()?;

    let centre_x = pos.x + ((rect.x as f64 + rect.width as f64 / 2.0) * scale) as i32;
    let bottom = pos.y + ((rect.y as f64 + rect.height as f64) * scale) as i32;
    Some((centre_x, bottom))
}

#[tauri::command]
pub fn hide_overlay(app: AppHandle) {
    if let Some(win) = app.get_webview_window("overlay") {
        if !crate::state::OVERLAY_IN_SPLASH.load(Ordering::Relaxed) {
            crate::services::park_overlay(&win);
        } else {
            let _ = win.hide();
        }
    }
    crate::memory_saver::trim_soon();
}

/// Double-clicking a pet sends it out as a little assistant that rides beside
/// the cursor for `duration_ms`, then slips back to the dock.
///
/// The pet lives in its own tiny always-on-top window: the dock window only
/// spans the bottom of the screen and stops receiving mouse events the moment
/// it turns click-through, so a follower drawn inside it could never leave the
/// taskbar. This window is moved by a cheap physical-pixel loop, so the pet
/// keeps up with the pointer across the whole desktop.
///
/// While following, the pet is also an AI shortcut: double-click it for a
/// small ask box, or right-click it to take a screenshot and ask about it.
/// The window only stops being click-through while the cursor is actually
/// over the pet (or the ask box is open), so the rest of the desktop stays
/// fully clickable.
#[tauri::command]
pub fn set_season_pointer_wanted(enabled: bool) {
    crate::state::SEASON_POINTER_WANTED.store(enabled, std::sync::atomic::Ordering::Relaxed);
}

/// Companion UI mode for the floating cursor pet window:
/// 0 = follow, 1 = selection pill, 2 = context menu, 3 = ask compact, 4 = ask expanded, 5 = snip.
pub static PET_UI_MODE: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);

#[cfg(nuvoraos_windows)]
static PET_FOLLOW_CANCEL: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
#[cfg(nuvoraos_windows)]
static PET_WIN_X: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(-10000);
#[cfg(nuvoraos_windows)]
static PET_WIN_Y: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(-10000);
#[cfg(nuvoraos_windows)]
static PET_WIN_W: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(0);
#[cfg(nuvoraos_windows)]
static PET_WIN_H: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(0);
#[cfg(nuvoraos_windows)]
static PET_IDLE_DEADLINE_MS: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);
#[cfg(nuvoraos_windows)]
static PET_IDLE_BUDGET_MS: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(180_000);

pub fn pet_ui_busy() -> bool {
    PET_UI_MODE.load(std::sync::atomic::Ordering::Relaxed) != 0
}

#[cfg(nuvoraos_windows)]
#[allow(dead_code)]
pub fn point_in_pet_window(x: i32, y: i32) -> bool {
    let wx = PET_WIN_X.load(std::sync::atomic::Ordering::Relaxed);
    let wy = PET_WIN_Y.load(std::sync::atomic::Ordering::Relaxed);
    let ww = PET_WIN_W.load(std::sync::atomic::Ordering::Relaxed);
    let wh = PET_WIN_H.load(std::sync::atomic::Ordering::Relaxed);
    ww > 0 && wh > 0 && x >= wx && x <= wx + ww && y >= wy && y <= wy + wh
}

#[cfg(nuvoraos_windows)]
fn update_pet_win_rect(x: i32, y: i32, w: i32, h: i32) {
    use std::sync::atomic::Ordering;
    PET_WIN_X.store(x, Ordering::Relaxed);
    PET_WIN_Y.store(y, Ordering::Relaxed);
    PET_WIN_W.store(w, Ordering::Relaxed);
    PET_WIN_H.store(h, Ordering::Relaxed);
}

#[cfg(nuvoraos_windows)]
fn reset_pet_idle_deadline() {
    use std::sync::atomic::Ordering;
    let budget = PET_IDLE_BUDGET_MS.load(Ordering::Relaxed).max(15_000);
    PET_IDLE_DEADLINE_MS.store(crate::utils::get_now_ms().saturating_add(budget), Ordering::Relaxed);
}

#[cfg(nuvoraos_windows)]
fn pet_mode_code(mode: &str) -> u8 {
    match mode {
        "pill" => 1,
        "menu" => 2,
        "ask-compact" => 3,
        "ask-expanded" => 4,
        "snip" => 5,
        _ => 0,
    }
}

#[cfg(nuvoraos_windows)]
fn hide_pet_window(win: &tauri::WebviewWindow) {
    let _ = win.hide();
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
        if let Ok(hwnd) = win.hwnd() {
            let _ = ShowWindow(hwnd, SW_HIDE);
        }
    }
    let _ = win.set_size(tauri::PhysicalSize::new(1, 1));
    let _ = win.set_ignore_cursor_events(true);
    update_pet_win_rect(-10000, -10000, 0, 0);
}

#[cfg(nuvoraos_windows)]
fn apply_pet_window_bounds(
    win: &tauri::WebviewWindow,
    mode_code: u8,
    anchor_x: Option<i32>,
    anchor_y: Option<i32>,
    steal_focus: bool,
) {
    // Never show or resurrect the pet window after "Send Home" (or while stopping).
    if !PET_FOLLOW_ACTIVE.load(std::sync::atomic::Ordering::SeqCst)
        || PET_FOLLOW_CANCEL.load(std::sync::atomic::Ordering::SeqCst)
    {
        hide_pet_window(win);
        return;
    }
    let scale = win.scale_factor().unwrap_or(1.0);
    if mode_code == 0 {
        let w = (150.0 * scale).round() as u32;
        let h = (170.0 * scale).round() as u32;
        let _ = win.show();
        unsafe {
            use windows::Win32::Foundation::RECT;
            use windows::Win32::UI::WindowsAndMessaging::{
                SetWindowPos, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE,
                SWP_SHOWWINDOW,
            };
            if let Ok(hwnd) = win.hwnd() {
                let _ = SetWindowPos(
                    hwnd,
                    Some(HWND_TOPMOST),
                    0,
                    0,
                    w as i32,
                    h as i32,
                    SWP_NOMOVE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
                );
            }
            let _ = win.with_webview(move |wv| {
                let ctrl = wv.controller();
                let _ = ctrl.SetIsVisible(true);
                let _ = ctrl.SetBounds(RECT {
                    left: 0,
                    top: 0,
                    right: w as i32,
                    bottom: h as i32,
                });
                let _ = ctrl.NotifyParentWindowPositionChanged();
            });
        }
        if let Ok(pos) = win.outer_position() {
            update_pet_win_rect(pos.x, pos.y, w as i32, h as i32);
        }
        let _ = win.set_ignore_cursor_events(true);
        reset_pet_idle_deadline();
        crate::memory_saver::mark_interaction();
        return;
    }

    let (lw, lh) = match mode_code {
        1 => (360.0, 108.0),
        2 => (264.0, 290.0),
        3 => (400.0, 260.0),
        4 => (430.0, 440.0),
        _ => return,
    };
    let pw = (lw * scale).round();
    let ph = (lh * scale).round();
    let pos = win
        .outer_position()
        .unwrap_or(tauri::PhysicalPosition::new(200, 150));
    let mut nx = anchor_x
        .map(|x| {
            if mode_code == 2 {
                // Place our AI menu cleanly to the left of the cursor so it doesn't collide
                // with a browser's native context menu that typically opens to the right.
                x as f64 - pw - 16.0 * scale
            } else {
                x as f64 - pw * 0.5
            }
        })
        .unwrap_or(pos.x as f64);
    let mut ny = anchor_y
        .map(|y| {
            if mode_code == 1 {
                y as f64 - ph - 14.0 * scale
            } else if mode_code == 2 {
                y as f64 - 16.0 * scale
            } else {
                y as f64 + 12.0 * scale
            }
        })
        .unwrap_or(pos.y as f64);

    if let Ok(Some(mon)) = win.current_monitor() {
        let ms = mon.size();
        let mp = mon.position();
        let min_x = mp.x as f64 + 8.0 * scale;
        let min_y = mp.y as f64 + 8.0 * scale;
        let max_x = (mp.x + ms.width as i32) as f64 - pw - 8.0 * scale;
        let max_y = (mp.y + ms.height as i32) as f64 - ph - 8.0 * scale;
        // If selection pill doesn't fit above the selection, flip it below.
        if mode_code == 1 && ny < min_y {
            if let Some(ay) = anchor_y {
                ny = ay as f64 + 18.0 * scale;
            }
        }
        // If the AI menu doesn't fit to the left of cursor, place it to the right.
        if mode_code == 2 && nx < min_x {
            if let Some(ax) = anchor_x {
                nx = ax as f64 + 18.0 * scale;
            }
        }
        nx = nx.clamp(min_x, max_x.max(min_x));
        ny = ny.clamp(min_y, max_y.max(min_y));
    }

    let ix = nx.round() as i32;
    let iy = ny.round() as i32;
    let iw = pw as u32;
    let ih = ph as u32;
    let _ = win.show();
    unsafe {
        use windows::Win32::Foundation::RECT;
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_SHOWWINDOW,
        };
        if let Ok(hwnd) = win.hwnd() {
            let flags = if steal_focus {
                SWP_SHOWWINDOW | SWP_FRAMECHANGED
            } else {
                SWP_SHOWWINDOW | SWP_FRAMECHANGED | SWP_NOACTIVATE
            };
            let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), ix, iy, iw as i32, ih as i32, flags);
        }
        let _ = win.with_webview(move |wv| {
            let ctrl = wv.controller();
            let _ = ctrl.SetIsVisible(true);
            let _ = ctrl.SetBounds(RECT {
                left: 0,
                top: 0,
                right: iw as i32,
                bottom: ih as i32,
            });
            let _ = ctrl.NotifyParentWindowPositionChanged();
        });
    }
    update_pet_win_rect(ix, iy, iw as i32, ih as i32);
    let _ = win.set_ignore_cursor_events(false);
    if steal_focus {
        let _ = win.set_focus();
    }
    reset_pet_idle_deadline();
    crate::memory_saver::mark_interaction();
}

#[cfg(nuvoraos_windows)]
pub fn open_pet_context_menu(app: &AppHandle, x: i32, y: i32) {
    if !PET_FOLLOW_ACTIVE.load(std::sync::atomic::Ordering::SeqCst)
        || PET_FOLLOW_CANCEL.load(std::sync::atomic::Ordering::SeqCst)
    {
        return;
    }
    let Some(win) = app.get_webview_window("pet") else { return };
    PET_UI_MODE.store(2, std::sync::atomic::Ordering::SeqCst);
    let ah = app.clone();
    let _ = app.run_on_main_thread(move || {
        apply_pet_window_bounds(&win, 2, Some(x), Some(y), true);
        let _ = ah.emit(
            "nuvoraos-pet-open-menu",
            serde_json::json!({ "x": x, "y": y }),
        );
    });
}

#[cfg(nuvoraos_windows)]
#[allow(dead_code)]
pub fn open_pet_selection_pill(app: &AppHandle, text: String, x: i32, y: i32) {
    if !PET_FOLLOW_ACTIVE.load(std::sync::atomic::Ordering::SeqCst)
        || PET_FOLLOW_CANCEL.load(std::sync::atomic::Ordering::SeqCst)
    {
        return;
    }
    let Some(win) = app.get_webview_window("pet") else { return };
    PET_UI_MODE.store(1, std::sync::atomic::Ordering::SeqCst);
    let ah = app.clone();
    let _ = app.run_on_main_thread(move || {
        apply_pet_window_bounds(&win, 1, Some(x), Some(y), true);
        let _ = ah.emit(
            "nuvoraos-pet-selection",
            serde_json::json!({ "text": text, "x": x, "y": y }),
        );
    });
}

#[cfg(not(nuvoraos_windows))]
#[tauri::command]
pub fn show_pet_follow(app: AppHandle, duration_ms: Option<u64>) {
    let _ = (app, duration_ms);
}

#[cfg(not(nuvoraos_windows))]
#[tauri::command]
pub fn stop_pet_follow(_app: AppHandle) {}

#[cfg(not(nuvoraos_windows))]
#[tauri::command]
pub fn set_pet_ask_open(_app: AppHandle, _open: bool) {}

#[cfg(not(nuvoraos_windows))]
#[tauri::command]
pub fn set_pet_ui_mode(
    _app: AppHandle,
    _mode: String,
    _anchor_x: Option<i32>,
    _anchor_y: Option<i32>,
) {}

/// Captures the active monitor for the pet's "scan screen & ask" action
/// on a blocking worker thread, temporarily hiding the pet window so it
/// never photobombs the screenshot.
#[tauri::command]
pub async fn capture_screen_for_ai(app: AppHandle, max_width: Option<u32>) -> Result<String, String> {
    let cursor = app
        .cursor_position()
        .unwrap_or(tauri::PhysicalPosition::new(100.0, 100.0));
    let cx = cursor.x.round() as i32;
    let cy = cursor.y.round() as i32;
    let pet_win = app.get_webview_window("pet");
    let was_visible = pet_win
        .as_ref()
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    if was_visible {
        if let Some(ref w) = pet_win {
            let _ = w.hide();
        }
        tokio::time::sleep(std::time::Duration::from_millis(55)).await;
    }
    let res = tokio::task::spawn_blocking(move || {
        crate::utils::capture_screen_to_data_url(cx, cy, max_width.unwrap_or(1400))
            .ok_or_else(|| "Ekran görüntüsü alınamadı".to_string())
    })
    .await
    .map_err(|_| "Ekran görüntüsü alınamadı".to_string())
    .and_then(|r| r);
    if was_visible {
        if let Some(ref w) = pet_win {
            let _ = w.show();
        }
    }
    res
}

#[derive(Clone, Debug, serde::Serialize)]
pub struct SnipStartPayload {
    pub preview: String,
    pub mon_x: i32,
    pub mon_y: i32,
    pub mon_w: u32,
    pub mon_h: u32,
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn start_pet_snip(app: AppHandle) -> Result<SnipStartPayload, String> {
    let cursor = app
        .cursor_position()
        .unwrap_or(tauri::PhysicalPosition::new(100.0, 100.0));
    let cx = cursor.x.round() as i32;
    let cy = cursor.y.round() as i32;
    let Some(win) = app.get_webview_window("pet") else {
        return Err("Pet window unavailable".to_string());
    };
    PET_UI_MODE.store(5, std::sync::atomic::Ordering::SeqCst);
    crate::diagnostics::log(&format!("pet snip: start cursor=({cx},{cy})"));
    {
        let win_hide = win.clone();
        let (hide_tx, hide_rx) = tokio::sync::oneshot::channel::<()>();
        let _ = app.run_on_main_thread(move || {
            let _ = win_hide.hide();
            let _ = hide_tx.send(());
        });
        let _ = tokio::time::timeout(std::time::Duration::from_millis(300), hide_rx).await;
    }
    tokio::time::sleep(std::time::Duration::from_millis(55)).await;

    let captured_res = tokio::task::spawn_blocking(move || {
        crate::utils::capture_active_monitor_for_snip(cx, cy)
    })
    .await;

    let captured = match captured_res {
        Ok(Some(c)) => c,
        _ => {
            crate::diagnostics::log("pet snip: capture_active_monitor_for_snip failed");
            PET_UI_MODE.store(0, std::sync::atomic::Ordering::SeqCst);
            let win_restore = win.clone();
            let (restore_tx, restore_rx) = tokio::sync::oneshot::channel::<()>();
            let _ = app.run_on_main_thread(move || {
                apply_pet_window_bounds(&win_restore, 0, None, None, false);
                let _ = restore_tx.send(());
            });
            let _ = tokio::time::timeout(std::time::Duration::from_millis(300), restore_rx).await;
            return Err("Ekran görüntüsü alınamadı".to_string());
        }
    };

    let (preview, mx, my, mw, mh) = captured;
    let win_main = win.clone();
    let (done_tx, done_rx) = tokio::sync::oneshot::channel::<()>();
    let _ = app.run_on_main_thread(move || {
        let _ = win_main.show();
        unsafe {
            use windows::Win32::Foundation::RECT;
            use windows::Win32::UI::WindowsAndMessaging::{
                SetForegroundWindow, SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_FRAMECHANGED,
                SWP_SHOWWINDOW, SW_SHOW,
            };
            if let Ok(hwnd) = win_main.hwnd() {
                let _ = SetWindowPos(
                    hwnd,
                    Some(HWND_TOPMOST),
                    mx,
                    my,
                    mw as i32,
                    mh as i32,
                    SWP_SHOWWINDOW | SWP_FRAMECHANGED,
                );
                let _ = ShowWindow(hwnd, SW_SHOW);
                let _ = SetForegroundWindow(hwnd);
            }
            let _ = win_main.with_webview(move |wv| {
                let ctrl = wv.controller();
                let _ = ctrl.SetIsVisible(true);
                let _ = ctrl.SetBounds(RECT {
                    left: 0,
                    top: 0,
                    right: mw as i32,
                    bottom: mh as i32,
                });
                let _ = ctrl.NotifyParentWindowPositionChanged();
            });
        }
        let _ = win_main.set_ignore_cursor_events(false);
        let _ = win_main.set_focus();
        let _ = done_tx.send(());
    });
    let _ = tokio::time::timeout(std::time::Duration::from_millis(500), done_rx).await;
    update_pet_win_rect(mx, my, mw as i32, mh as i32);
    reset_pet_idle_deadline();
    crate::diagnostics::log(&format!("pet snip: overlay ready @ ({mx},{my}) {mw}x{mh}"));
    let payload = SnipStartPayload {
        preview,
        mon_x: mx,
        mon_y: my,
        mon_w: mw,
        mon_h: mh,
    };
    Ok(payload)
}

#[cfg(not(nuvoraos_windows))]
#[tauri::command]
pub async fn start_pet_snip(_app: AppHandle) -> Result<SnipStartPayload, String> {
    Err("Unsupported platform".to_string())
}

#[cfg(nuvoraos_windows)]
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn finish_pet_snip(
    app: AppHandle,
    nx: f64,
    ny: f64,
    nw: f64,
    nh: f64,
    anchor_x: Option<i32>,
    anchor_y: Option<i32>,
    max_width: Option<u32>,
) -> Result<String, String> {
    let cropped_res = tokio::task::spawn_blocking(move || {
        crate::utils::crop_snip_buffer(nx, ny, nw, nh, max_width.unwrap_or(1400))
    })
    .await;

    let cropped = match cropped_res {
        Ok(Some(c)) => c,
        _ => {
            crate::diagnostics::log(&format!(
                "pet snip: crop_snip_buffer failed rect=({nx:.3},{ny:.3},{nw:.3},{nh:.3})"
            ));
            if let Some(win) = app.get_webview_window("pet") {
                PET_UI_MODE.store(0, std::sync::atomic::Ordering::SeqCst);
                let (done_tx, done_rx) = tokio::sync::oneshot::channel::<()>();
                let _ = app.run_on_main_thread(move || {
                    apply_pet_window_bounds(&win, 0, None, None, false);
                    let _ = done_tx.send(());
                });
                let _ = tokio::time::timeout(std::time::Duration::from_millis(300), done_rx).await;
            }
            return Err("Kırpma başarısız".to_string());
        }
    };

    crate::diagnostics::log("pet snip: cropped ok");
    if let Some(win) = app.get_webview_window("pet") {
        PET_UI_MODE.store(3, std::sync::atomic::Ordering::SeqCst);
        let (done_tx, done_rx) = tokio::sync::oneshot::channel::<()>();
        let _ = app.run_on_main_thread(move || {
            apply_pet_window_bounds(&win, 3, anchor_x, anchor_y, true);
            let _ = done_tx.send(());
        });
        let _ = tokio::time::timeout(std::time::Duration::from_millis(500), done_rx).await;
    }
    Ok(cropped)
}

#[cfg(not(nuvoraos_windows))]
#[tauri::command]
pub async fn finish_pet_snip(
    _app: AppHandle,
    _nx: f64,
    _ny: f64,
    _nw: f64,
    _nh: f64,
    _anchor_x: Option<i32>,
    _anchor_y: Option<i32>,
    _max_width: Option<u32>,
) -> Result<String, String> {
    Err("Unsupported platform".to_string())
}

#[tauri::command]
pub fn cancel_pet_snip(app: AppHandle) {
    crate::utils::clear_snip_buffer();
    #[cfg(nuvoraos_windows)]
    if let Some(win) = app.get_webview_window("pet") {
        PET_UI_MODE.store(0, std::sync::atomic::Ordering::SeqCst);
        let _ = app.run_on_main_thread(move || {
            apply_pet_window_bounds(&win, 0, None, None, false);
        });
    }
    #[cfg(not(nuvoraos_windows))]
    let _ = app;
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn stop_pet_follow(app: AppHandle) {
    crate::utils::clear_snip_buffer();
    PET_FOLLOW_CANCEL.store(true, std::sync::atomic::Ordering::SeqCst);
    PET_FOLLOW_ACTIVE.store(false, std::sync::atomic::Ordering::SeqCst);
    PET_UI_MODE.store(0, std::sync::atomic::Ordering::SeqCst);
    if let Some(win) = app.get_webview_window("pet") {
        let _ = app.run_on_main_thread(move || {
            if !PET_FOLLOW_ACTIVE.load(std::sync::atomic::Ordering::SeqCst) {
                hide_pet_window(&win);
            }
        });
    }
    let _ = app.emit("nuvoraos-pet-follow-mood", "idle");
    let _ = app.emit("nuvoraos-pet-follow-state", false);
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn set_pet_ui_mode(
    app: AppHandle,
    mode: String,
    anchor_x: Option<i32>,
    anchor_y: Option<i32>,
) {
    let Some(win) = app.get_webview_window("pet") else { return };
    let code = pet_mode_code(&mode);
    // Do not let a stale blur from `win.hide()` inside start_pet_snip cancel
    // an active region selection; only cancel_pet_snip/finish_pet_snip exit mode 5.
    if code == 0 && PET_UI_MODE.load(std::sync::atomic::Ordering::SeqCst) == 5 {
        return;
    }
    PET_UI_MODE.store(code, std::sync::atomic::Ordering::SeqCst);
    let steal_focus = matches!(code, 1..=4);
    let _ = app.run_on_main_thread(move || {
        apply_pet_window_bounds(&win, code, anchor_x, anchor_y, steal_focus);
    });
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn set_pet_ask_open(app: AppHandle, open: bool) {
    let mode = if open { "ask-compact" } else { "follow" };
    set_pet_ui_mode(app, mode.to_string(), None, None);
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn show_pet_follow(app: AppHandle, duration_ms: Option<u64>) {
    use std::sync::atomic::{AtomicBool, Ordering};
    static RUNNING: AtomicBool = AtomicBool::new(false);

    let Some(win) = app.get_webview_window("pet") else { return };
    if RUNNING.swap(true, Ordering::SeqCst) {
        reset_pet_idle_deadline();
        return;
    }
    crate::utils::clear_snip_buffer();
    PET_FOLLOW_CANCEL.store(false, Ordering::SeqCst);
    PET_UI_MODE.store(0, Ordering::SeqCst);
    let dur = duration_ms.unwrap_or(180_000).clamp(15_000, 3_600_000) as i64;
    PET_IDLE_BUDGET_MS.store(dur, Ordering::Relaxed);
    reset_pet_idle_deadline();

    let _ = win.set_ignore_cursor_events(true);

    // Hide the dock/notch pet while the desktop follower is active so there is
    // only one pet on screen.
    PET_FOLLOW_ACTIVE.store(true, Ordering::SeqCst);
    let _ = app.emit("nuvoraos-pet-follow-state", true);
    let _ = app.emit("nuvoraos-pet-follow-mood", "chase");

    let initial = app
        .cursor_position()
        .unwrap_or(tauri::PhysicalPosition::new(500.0, 500.0));
    let mut off_x = 38.0_f64;
    let mut off_y = 26.0_f64;
    let p_scale = win.scale_factor().unwrap_or(1.0);
    let hw = 75.0 * p_scale;
    let hh = 85.0 * p_scale;
    let mut cur_x = initial.x + off_x - hw;
    let mut cur_y = initial.y + off_y - hh;
    let init_w = (150.0 * p_scale).round() as u32;
    let init_h = (170.0 * p_scale).round() as u32;
    let win_init = win.clone();
    let init_x = cur_x as i32;
    let init_y = cur_y as i32;
    let _ = app.run_on_main_thread(move || {
        if PET_FOLLOW_CANCEL.load(Ordering::SeqCst)
            || !PET_FOLLOW_ACTIVE.load(Ordering::SeqCst)
        {
            return;
        }
        let _ = win_init.set_size(tauri::PhysicalSize::new(init_w, init_h));
        let _ = win_init.set_position(tauri::PhysicalPosition::new(init_x, init_y));
        update_pet_win_rect(init_x, init_y, init_w as i32, init_h as i32);
        crate::on_demand_windows::resume_now(&win_init);
        let _ = win_init.show();
        unsafe {
            use windows::Win32::Foundation::RECT;
            let _ = win_init.with_webview(move |wv| {
                let ctrl = wv.controller();
                let _ = ctrl.SetIsVisible(true);
                let _ = ctrl.SetBounds(RECT {
                    left: 0,
                    top: 0,
                    right: init_w as i32,
                    bottom: init_h as i32,
                });
                let _ = ctrl.NotifyParentWindowPositionChanged();
            });
        }
    });

    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(35));
        if !PET_FOLLOW_CANCEL.load(Ordering::Relaxed) {
            let _ = app.emit("nuvoraos-pet-follow-state", true);
            let _ = app.emit("nuvoraos-pet-follow-mood", "chase");
        }
        let start = std::time::Instant::now();
        let mut last_facing: i8 = 1;
        let mut last_mood: &'static str = "chase";
        let mut last_cx = initial.x;
        let mut last_cy = initial.y;
        let mut last_cursor_move_at = std::time::Instant::now();
        let mut startle_until_ms: u128 = 0;
        let mut last_startle_ms: u128 = 0;
        let mut look_flip_at_ms: u128 = 0;
        let mut vx = 0.0_f64;
        let mut vy = 0.0_f64;
        let mut sent_x = i32::MIN;
        let mut sent_y = i32::MIN;
        let mut was_busy = false;
        let _ = win.set_ignore_cursor_events(true);

        while !PET_FOLLOW_CANCEL.load(Ordering::Relaxed)
            && !crate::perf::active()
            && !crate::game_boost::active()
            && !SHUTTING_DOWN.load(Ordering::Relaxed)
        {
            // Never expire while any companion UI (pill, menu, ask, snip) is open.
            if PET_UI_MODE.load(Ordering::Relaxed) != 0 {
                was_busy = true;
                vx = 0.0;
                vy = 0.0;
                reset_pet_idle_deadline();
                std::thread::sleep(std::time::Duration::from_millis(30));
                continue;
            }
            if crate::utils::get_now_ms() >= PET_IDLE_DEADLINE_MS.load(Ordering::Relaxed) {
                break;
            }
            if was_busy {
                was_busy = false;
                sent_x = i32::MIN;
                sent_y = i32::MIN;
                let _ = win.set_ignore_cursor_events(true);
                last_cursor_move_at = std::time::Instant::now();
            }

            let elapsed_ms = start.elapsed().as_millis();
            let mut frame_ms = 16;
            if let Ok(pos) = app.cursor_position() {
                let cdx = pos.x - last_cx;
                let cdy = pos.y - last_cy;
                let cursor_speed = cdx.hypot(cdy);
                last_cx = pos.x;
                last_cy = pos.y;

                // Always keep the follower 100% click-through so every left-click,
                // drag, and scroll reaches the underlying app untouched.
                let pet_center_x = cur_x + hw;
                let pet_center_y = cur_y + hh;
                let pet_to_cursor = (pos.x - pet_center_x).hypot(pos.y - pet_center_y);

                if cursor_speed > 2.2 {
                    last_cursor_move_at = std::time::Instant::now();
                    reset_pet_idle_deadline();
                    if cursor_speed > 4.0 {
                        let nx = cdx / cursor_speed;
                        let ny = cdy / cursor_speed;
                        off_x = -nx * 46.0 - ny * 14.0;
                        off_y = -ny * 38.0 + 18.0;
                    }
                }
                let idle_ms = last_cursor_move_at.elapsed().as_millis();

                if pet_to_cursor < 34.0
                    && cursor_speed > 10.0
                    && elapsed_ms.saturating_sub(last_startle_ms) >= 900
                {
                    last_startle_ms = elapsed_ms;
                    startle_until_ms = elapsed_ms + 420;
                    off_x = if pet_center_x >= pos.x { 54.0 } else { -54.0 };
                    off_y = if pet_center_y >= pos.y { 28.0 } else { -18.0 };
                }

                let base_target_x = pos.x + off_x - hw;
                let base_target_y = pos.y + off_y - hh;
                let base_dist = (base_target_x - cur_x).hypot(base_target_y - cur_y);
                let settled = vx.abs() < 0.05
                    && vy.abs() < 0.05
                    && (pet_center_x - (pos.x + off_x)).hypot(pet_center_y - (pos.y + off_y)) < 1.2;

                let mood: &'static str = if elapsed_ms < startle_until_ms {
                    "startle"
                } else if cursor_speed > 7.0 {
                    "sprint"
                } else if idle_ms < 140 || base_dist > 34.0 {
                    "chase"
                } else {
                    let cycle = (elapsed_ms / 3600) % 3;
                    let phase = elapsed_ms % 3600;
                    match cycle {
                        0 => if phase > 2300 && phase < 2900 { "curious" } else if phase > 2900 { "look" } else { "sniff" },
                        1 => if phase > 2400 { "look" } else { "sniff" },
                        _ => if phase > 1000 && phase < 1700 { "curious" } else if phase >= 1700 { "look" } else { "sniff" },
                    }
                };

                let dx = base_target_x - cur_x;
                let dy = base_target_y - cur_y;
                let stiffness = if mood == "sprint" { 0.17 } else if mood == "startle" { 0.20 } else if mood == "sniff" { 0.09 } else { 0.13 };
                let damping = if mood == "sprint" { 0.68 } else { 0.70 };
                vx = (vx + dx * stiffness) * damping;
                vy = (vy + dy * stiffness) * damping;
                cur_x += vx;
                cur_y += vy;

                if mood != last_mood {
                    last_mood = mood;
                    let _ = app.emit("nuvoraos-pet-follow-mood", mood);
                }

                let cur_to_cursor_dx = pos.x - (cur_x + hw);
                let new_facing: i8 = if mood == "curious" || mood == "startle" || mood == "look" {
                    if elapsed_ms >= look_flip_at_ms {
                        look_flip_at_ms = elapsed_ms + 2200;
                        if cur_to_cursor_dx >= 0.0 { -1 } else { 1 }
                    } else if cur_to_cursor_dx >= 0.0 {
                        1
                    } else {
                        -1
                    }
                } else if dx > 4.0 {
                    1
                } else if dx < -4.0 {
                    -1
                } else {
                    last_facing
                };
                if new_facing != last_facing {
                    last_facing = new_facing;
                    let _ = app.emit("nuvoraos-pet-follow-facing", new_facing);
                }

                let px = cur_x.round() as i32;
                let py = cur_y.round() as i32;
                if px != sent_x || py != sent_y {
                    sent_x = px;
                    sent_y = py;
                    let _ = win.set_position(tauri::PhysicalPosition::new(px, py));
                    update_pet_win_rect(px, py, init_w as i32, init_h as i32);
                }

                if settled && cursor_speed < 0.2 && idle_ms > 500 {
                    frame_ms = 33;
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(frame_ms));
        }
        crate::utils::clear_snip_buffer();
        PET_UI_MODE.store(0, Ordering::SeqCst);
        PET_FOLLOW_ACTIVE.store(false, Ordering::SeqCst);
        let win_hide = win.clone();
        let _ = app.run_on_main_thread(move || {
            if !PET_FOLLOW_ACTIVE.load(Ordering::SeqCst) {
                hide_pet_window(&win_hide);
                crate::on_demand_windows::suspend_now(&win_hide);
            }
        });
        let _ = app.emit("nuvoraos-pet-follow-mood", "idle");
        let _ = app.emit("nuvoraos-pet-follow-state", false);
        PET_FOLLOW_CANCEL.store(false, Ordering::SeqCst);
        RUNNING.store(false, Ordering::SeqCst);
        crate::memory_saver::trim_soon();
    });
}

#[tauri::command]
pub fn set_splash_fullscreen(app: AppHandle, fullscreen: bool) {
    let already_fullscreen = crate::state::OVERLAY_IN_SPLASH.swap(fullscreen, Ordering::Relaxed);
    if let Some(win) = app.get_webview_window("overlay") {
        if fullscreen {
            if already_fullscreen && win.is_visible().unwrap_or(false) {
                return;
            }
            crate::on_demand_windows::resume_now(&win);
            let _ = win.hide();
            if let Ok(Some(monitor)) = win.primary_monitor() {
                let size = monitor.size();
                let pos = monitor.position();
                let _ = win.set_position(tauri::PhysicalPosition::new(pos.x, pos.y));
                let _ = win.set_size(tauri::PhysicalSize::new(size.width, size.height));
            }
            let _ = win.show();
        } else {
            crate::services::park_overlay(&win);
        }
    }
}

#[tauri::command]
pub fn sync_overlay_position(app: AppHandle) {
    crate::services::sync_overlays(&app);
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn open_wifi_settings() {
    unsafe {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        use windows::Win32::UI::Shell::ShellExecuteA;
        let _ = ShellExecuteA(Some(HWND(std::ptr::null_mut())), windows::core::PCSTR(c"open".as_ptr() as *const u8), windows::core::PCSTR(c"ms-availablenetworks:".as_ptr() as *const u8), windows::core::PCSTR::null(), windows::core::PCSTR::null(), SW_SHOWNORMAL);
    }
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn open_sound_settings() {
    unsafe {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        use windows::Win32::UI::Shell::ShellExecuteA;
        let _ = ShellExecuteA(Some(HWND(std::ptr::null_mut())), windows::core::PCSTR(c"open".as_ptr() as *const u8), windows::core::PCSTR(c"ms-settings:sound".as_ptr() as *const u8), windows::core::PCSTR::null(), windows::core::PCSTR::null(), SW_SHOWNORMAL);
    }
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn open_notification_center() {
    unsafe {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        use windows::Win32::UI::Shell::ShellExecuteA;
        let _ = ShellExecuteA(Some(HWND(std::ptr::null_mut())), windows::core::PCSTR(c"open".as_ptr() as *const u8), windows::core::PCSTR(c"ms-actioncenter:".as_ptr() as *const u8), windows::core::PCSTR::null(), windows::core::PCSTR::null(), SW_SHOWNORMAL);
    }
}

#[tauri::command]
pub fn select_media_session(id: Option<String>) {
    if let Ok(mut selected) = crate::services::SELECTED_MEDIA_SOURCE.lock() {
        *selected = id.filter(|s| !s.is_empty());
    }
    crate::services::MEDIA_REFRESH.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub fn media_play_pause() { if let Some(sender) = COMMAND_SENDER.get() { let _ = sender.send(crate::types::SystemCommand::MediaPlayPause); } }

#[tauri::command]
pub fn media_next() { if let Some(sender) = COMMAND_SENDER.get() { let _ = sender.send(crate::types::SystemCommand::MediaNext); } }

#[tauri::command]
pub fn media_previous() { if let Some(sender) = COMMAND_SENDER.get() { let _ = sender.send(crate::types::SystemCommand::MediaPrevious); } }

#[tauri::command]
pub fn media_seek(position_ms: f64) { if let Some(sender) = COMMAND_SENDER.get() { let _ = sender.send(crate::types::SystemCommand::MediaSeek(position_ms as i64)); } }

#[derive(serde::Serialize)]
pub struct AppMediaSession {
    pub app_id: String,
    pub title: String,
    pub artist: String,
    pub is_playing: bool,
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn get_app_media_sessions() -> Vec<AppMediaSession> {
    use windows::Media::Control::{GlobalSystemMediaTransportControlsSessionManager, GlobalSystemMediaTransportControlsSessionPlaybackStatus};

    let Ok(mgr) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync().and_then(|op| op.get()) else { return Vec::new() };
    let Ok(sessions) = mgr.GetSessions() else { return Vec::new() };

    sessions
        .into_iter()
        .filter_map(|session| {
            let app_id = session.SourceAppUserModelId().ok()?.to_string();
            let props = session.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
            let is_playing = session.GetPlaybackInfo().ok().and_then(|p| p.PlaybackStatus().ok())
                == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing);
            Some(AppMediaSession {
                app_id,
                title: props.Title().ok()?.to_string(),
                artist: props.Artist().map(|a| a.to_string()).unwrap_or_default(),
                is_playing,
            })
        })
        .collect()
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn app_media_control(app_id: String, action: String) -> Result<(), String> {
    use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager;

    let mgr = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
        .and_then(|op| op.get())
        .map_err(|e| e.to_string())?;
    let session = mgr
        .GetSessions()
        .map_err(|e| e.to_string())?
        .into_iter()
        .find(|s| s.SourceAppUserModelId().map(|id| id == app_id).unwrap_or(false))
        .ok_or("No media session for that app")?;

    match action.as_str() {
        "play_pause" => session.TryTogglePlayPauseAsync(),
        "next" => session.TrySkipNextAsync(),
        "previous" => session.TrySkipPreviousAsync(),
        _ => return Err("Unknown media action".into()),
    }
    .map(|_| ())
    .map_err(|e| e.to_string())
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn open_media_source_app() {
    unsafe {
        use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager;
        use windows::Win32::UI::WindowsAndMessaging::{SetForegroundWindow, ShowWindow, SW_RESTORE, IsIconic, IsWindowVisible, FindWindowW, EnumWindows, GetWindowThreadProcessId};
        use windows::Win32::Foundation::{HWND, LPARAM};
        use windows::Win32::System::Threading::OpenProcess;

        let mgr = match GlobalSystemMediaTransportControlsSessionManager::RequestAsync().and_then(|op| op.get()) {
            Ok(m) => m,
            Err(_) => return,
        };
        let session = match mgr.GetCurrentSession() {
            Ok(s) => s,
            Err(_) => return,
        };
        let app_id = match session.SourceAppUserModelId() {
            Ok(id) => id.to_string(),
            Err(_) => return,
        };
        if app_id.is_empty() { return; }

        // First try: FindWindow with the AppUserModelId directly (works for UWP)
        let h_app_id = windows::core::HSTRING::from(&app_id);
        if let Ok(hwnd) = FindWindowW(None, windows::core::PCWSTR(h_app_id.as_ptr())) {
            if !hwnd.is_invalid() {
                if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                    let _ = ShowWindow(hwnd, SW_RESTORE);
                }
                let _ = SetForegroundWindow(hwnd);
                return;
            }
        }

        // Second try: find window by process name extracted from app_id
        let process_name = app_id.split('.').next().unwrap_or(&app_id).to_lowercase();

        struct EnumData { process_name: String, found_hwnd: Option<HWND> }

        unsafe extern "system" fn enum_callback(hwnd: HWND, lparam: LPARAM) -> windows::core::BOOL {
            let data = &mut *(lparam.0 as *mut EnumData);
            if !IsWindowVisible(hwnd).as_bool() {
                return windows::core::BOOL(1);
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 { return windows::core::BOOL(1); }

            if let Ok(proc) = OpenProcess(
                windows::Win32::System::Threading::PROCESS_QUERY_LIMITED_INFORMATION,
                false,
                pid,
            ) {
                let mut buf = [0u16; 260];
                let mut size = buf.len() as u32;
                let ok = windows::Win32::System::Threading::QueryFullProcessImageNameW(
                    proc,
                    windows::Win32::System::Threading::PROCESS_NAME_FORMAT(0),
                    windows::core::PWSTR(buf.as_mut_ptr()),
                    &mut size,
                );
                let _ = windows::Win32::Foundation::CloseHandle(proc);
                if ok.is_ok() {
                    let path = String::from_utf16_lossy(&buf[..size as usize]);
                    let file_name = path.rsplit('\\').next().unwrap_or("").to_lowercase().replace(".exe", "");
                    if file_name == data.process_name {
                        data.found_hwnd = Some(hwnd);
                        return windows::core::BOOL(0);
                    }
                }
            }
            windows::core::BOOL(1)
        }

        let mut data = EnumData { process_name, found_hwnd: None };
        let callback: unsafe extern "system" fn(HWND, LPARAM) -> windows::core::BOOL = enum_callback;
        let _ = EnumWindows(Some(callback), LPARAM(&mut data as *mut EnumData as isize));

        if let Some(hwnd) = data.found_hwnd {
            if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            let _ = SetForegroundWindow(hwnd);
        }
    }
}

#[tauri::command]
pub fn set_volume(volume: f32) { if let Some(sender) = COMMAND_SENDER.get() { let _ = sender.send(crate::types::SystemCommand::SetVolume(volume)); } }

#[cfg(nuvoraos_windows)]
/// Full path of a process, None if we can't open it.
unsafe fn process_image_path(pid: u32) -> Option<String> {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };

    let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
    let mut buf = [0u16; 1024];
    let mut size = buf.len() as u32;
    let res = QueryFullProcessImageNameW(
        handle,
        PROCESS_NAME_WIN32,
        windows::core::PWSTR(buf.as_mut_ptr()),
        &mut size,
    );
    let _ = CloseHandle(handle);
    res.ok()?;
    Some(String::from_utf16_lossy(&buf[..size as usize]))
}

#[cfg(nuvoraos_windows)]
/// Executable behind a window handle. The last resort for an icon when the
/// app's path is a shell id (PWA/UWP) or an id the window made up.
unsafe fn window_process_path(hwnd: windows::Win32::Foundation::HWND) -> Option<String> {
    let mut pid = 0u32;
    windows::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == 0 {
        return None;
    }
    process_image_path(pid)
}

#[cfg(nuvoraos_windows)]
/// Friendly exe name from version info (FileDescription), else the file stem.
/// Cached because the mixer polls.
unsafe fn friendly_process_name(path: &str) -> String {
    let cache = PROCESS_NAME_CACHE.get_or_init(|| std::sync::Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some(name) = guard.get(path) {
            return name.clone();
        }
    }
    let name = friendly_process_name_uncached(path);
    if let Ok(mut guard) = cache.lock() {
        guard.insert(path.to_string(), name.clone());
    }
    name
}

#[cfg(nuvoraos_windows)]
unsafe fn friendly_process_name_uncached(path: &str) -> String {
    use windows::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW,
    };

    let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
    let filename = windows::core::PCWSTR(wide.as_ptr());

    'description: {
        let size = GetFileVersionInfoSizeW(filename, None);
        if size == 0 {
            break 'description;
        }
        let mut data = vec![0u8; size as usize];
        if GetFileVersionInfoW(filename, None, size, data.as_mut_ptr() as *mut _).is_err() {
            break 'description;
        }

        // FileDescription is under the first language/codepage pair in the translation table.
        let mut trans_ptr: *mut core::ffi::c_void = std::ptr::null_mut();
        let mut trans_len = 0u32;
        if !VerQueryValueW(
            data.as_ptr() as *const _,
            windows::core::w!("\\VarFileInfo\\Translation"),
            &mut trans_ptr,
            &mut trans_len,
        )
        .as_bool()
            || trans_len < 4
            || trans_ptr.is_null()
        {
            break 'description;
        }
        // Need all four bytes of the (LANGID, codepage) pair, read bytewise to avoid alignment issues.
        let translation = std::slice::from_raw_parts(trans_ptr as *const u8, 4);
        let lang = u16::from_le_bytes([translation[0], translation[1]]);
        let codepage = u16::from_le_bytes([translation[2], translation[3]]);

        let query = format!("\\StringFileInfo\\{lang:04x}{codepage:04x}\\FileDescription");
        let query_wide: Vec<u16> = query.encode_utf16().chain(std::iter::once(0)).collect();
        let mut value_ptr: *mut core::ffi::c_void = std::ptr::null_mut();
        let mut value_len = 0u32;
        if !VerQueryValueW(
            data.as_ptr() as *const _,
            windows::core::PCWSTR(query_wide.as_ptr()),
            &mut value_ptr,
            &mut value_len,
        )
        .as_bool()
            || value_len == 0
            || value_ptr.is_null()
        {
            break 'description;
        }

        let chars = std::slice::from_raw_parts(value_ptr as *const u16, value_len as usize);
        let description = String::from_utf16_lossy(chars)
            .trim_end_matches('\0')
            .trim()
            .to_string();
        if !description.is_empty() {
            return description;
        }
    }

    std::path::Path::new(path)
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|stem| {
            let mut chars = stem.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                None => stem.to_string(),
            }
        })
        .unwrap_or_else(|| "Unknown app".to_string())
}

#[cfg(nuvoraos_windows)]
/// Runs f for every audio session on every active output (sets up and tears down COM itself).
unsafe fn for_each_audio_session<F: FnMut(&windows::Win32::Media::Audio::IAudioSessionControl2)>(
    mut f: F,
) -> Result<(), String> {
    use windows::Win32::Media::Audio::{
        eRender, IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator,
        DEVICE_STATE_ACTIVE,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    };

    let com_initialized = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
    let result = (|| -> Result<(), String> {
        let enumerator: IMMDeviceEnumerator = CoCreateInstance(
            &windows::Win32::Media::Audio::MMDeviceEnumerator,
            None,
            CLSCTX_ALL,
        )
        .map_err(|e| e.to_string())?;
        // Per-app output routing can put an app on a non-default device, so scan all active outputs.
        let devices = enumerator
            .EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)
            .map_err(|e| e.to_string())?;
        let device_count = devices.GetCount().map_err(|e| e.to_string())?;
        for i in 0..device_count {
            let Ok(device) = devices.Item(i) else {
                continue;
            };
            let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else {
                continue;
            };
            let Ok(sessions) = manager.GetSessionEnumerator() else {
                continue;
            };
            let Ok(count) = sessions.GetCount() else {
                continue;
            };
            for j in 0..count {
                let Ok(control) = sessions.GetSession(j) else {
                    continue;
                };
                let Ok(control) = control.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                f(&control);
            }
        }
        Ok(())
    })();
    if com_initialized {
        CoUninitialize();
    }
    result
}

#[cfg(nuvoraos_windows)]
/// Apps with an audio session, one per process, playing ones first.
#[tauri::command]
pub async fn get_audio_sessions() -> Result<Vec<AudioSessionInfo>, String> {
    tauri::async_runtime::spawn_blocking(|| unsafe {
        use std::collections::HashSet;
        use windows::Win32::Media::Audio::{
            AudioSessionStateActive, AudioSessionStateExpired, ISimpleAudioVolume,
        };

        let own_pid = std::process::id();
        let mut seen: HashSet<u32> = HashSet::new();
        let mut found: Vec<(AudioSessionInfo, bool)> = Vec::new();

        for_each_audio_session(|control| {
            // Only S_OK is the system sounds session.
            if control.IsSystemSoundsSession() == windows::Win32::Foundation::S_OK {
                return;
            }
            let Ok(pid) = control.GetProcessId() else {
                return;
            };
            if pid == 0 || pid == own_pid || !seen.insert(pid) {
                return;
            }
            let state = control.GetState().unwrap_or_default();
            if state == AudioSessionStateExpired {
                seen.remove(&pid);
                return;
            }
            let Ok(volume_ctl) = control.cast::<ISimpleAudioVolume>() else {
                return;
            };
            let process_path = process_image_path(pid);
            let name = match process_path.as_deref() {
                Some(path) => friendly_process_name(path),
                None => format!("Process {pid}"),
            };
            found.push((
                AudioSessionInfo {
                    pid,
                    name,
                    process_path,
                    volume: volume_ctl.GetMasterVolume().unwrap_or(1.0),
                    is_muted: volume_ctl.GetMute().map(|m| m.as_bool()).unwrap_or(false),
                },
                state == AudioSessionStateActive,
            ));
        })?;

        found.sort_by(|a, b| {
            b.1.cmp(&a.1)
                .then_with(|| a.0.name.to_lowercase().cmp(&b.0.name.to_lowercase()))
        });
        Ok(found.into_iter().map(|(info, _)| info).collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn set_app_volume(pid: u32, volume: f32) -> Result<(), String> {
    let volume = volume.clamp(0.0, 1.0);
    tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::Win32::Media::Audio::ISimpleAudioVolume;

        for_each_audio_session(|control| {
            if control.GetProcessId().ok() != Some(pid) {
                return;
            }
            if let Ok(volume_ctl) = control.cast::<ISimpleAudioVolume>() {
                let _ = volume_ctl.SetMasterVolume(volume, std::ptr::null());
                if volume > 0.0 {
                    let _ = volume_ctl.SetMute(false, std::ptr::null());
                }
            }
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn set_app_mute(pid: u32, muted: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::Win32::Media::Audio::ISimpleAudioVolume;

        for_each_audio_session(|control| {
            if control.GetProcessId().ok() != Some(pid) {
                return;
            }
            if let Ok(volume_ctl) = control.cast::<ISimpleAudioVolume>() {
                let _ = volume_ctl.SetMute(muted, std::ptr::null());
            }
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Mixer panel bounds in overlay CSS px, so the mouse hook keeps the card clickable while open.
#[tauri::command]
pub fn set_volume_mixer_rect(x: f64, y: f64, width: f64, height: f64) {
    if let Ok(mut rect) = VOLUME_MIXER_RECT.lock() {
        *rect = Some((x, y, width, height));
    }
}

#[tauri::command]
pub fn clear_volume_mixer_rect() {
    if let Ok(mut rect) = VOLUME_MIXER_RECT.lock() {
        *rect = None;
    }
}

#[cfg(nuvoraos_windows)]
pub fn restore_taskbar_and_exit(handle: &AppHandle) {
    // Put back anything the FPS boost changed for this game session.
    crate::fps_boost::shutdown(handle);
    clear_keep_awake();
    crate::desktop_widgets::destroy_all_windows(handle);
    SHUTTING_DOWN.store(true, Ordering::Relaxed);
    NATIVE_TASKBAR_HIDDEN.store(false, Ordering::SeqCst);
    for (_, w) in handle.webview_windows() {
        let _ = w.hide();
    }
    for (label, w) in handle.webview_windows() {
        let registered = if crate::state::is_notch_label(&label) {
            crate::state::get_flag(crate::state::main_appbar_registered(), &label)
        } else if crate::state::is_dock_label(&label) {
            crate::state::get_flag(crate::state::dock_appbar_registered(), &label)
        } else {
            false
        };
        if registered {
            if let Ok(hwnd) = w.hwnd() { unregister_appbar_native(hwnd); }
        }
    }
    set_taskbar_visibility(true, true);
    NATIVE_TASKBAR_HIDDEN.store(false, Ordering::Relaxed);
    // Destroy all webview windows before exiting so Chromium's UnregisterClass for
    // Chrome_WidgetWin_0 finds no open windows (avoids the harmless Error=1412 log).
    for (_, w) in handle.webview_windows() {
        let _ = w.destroy();
    }
    handle.exit(0);
}

#[tauri::command]
pub fn get_perf_mode() -> bool {
    crate::perf::state()
}

#[tauri::command]
pub fn set_manual_perf(handle: AppHandle, enabled: bool) {
    crate::perf::set_manual_perf(&handle, enabled);
}

#[tauri::command]
pub async fn quit_nuvoraos(handle: AppHandle) {
    restore_taskbar_and_exit(&handle);
}

static KEEP_AWAKE_ACTIVE: AtomicBool = AtomicBool::new(false);

#[cfg(nuvoraos_windows)]
fn keep_awake_tx() -> &'static std::sync::mpsc::Sender<bool> {
    static TX: std::sync::OnceLock<std::sync::mpsc::Sender<bool>> = std::sync::OnceLock::new();
    TX.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::channel::<bool>();
        std::thread::Builder::new()
            .name("nuvoraos-caffeine".into())
            .spawn(move || {
                use windows::Win32::System::Power::{
                    SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
                };
                while let Ok(enabled) = rx.recv() {
                    let flags = if enabled {
                        ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED
                    } else {
                        ES_CONTINUOUS
                    };
                    unsafe {
                        let _ = SetThreadExecutionState(flags);
                    }
                }
            })
            .expect("spawn nuvoraos-caffeine thread");
        tx
    })
}

pub fn clear_keep_awake() {
    if KEEP_AWAKE_ACTIVE.swap(false, Ordering::Relaxed) {
        #[cfg(nuvoraos_windows)]
        {
            let _ = keep_awake_tx().send(false);
        }
    }
}

#[tauri::command]
pub fn set_keep_awake(enabled: bool) -> bool {
    KEEP_AWAKE_ACTIVE.store(enabled, Ordering::Relaxed);
    #[cfg(nuvoraos_windows)]
    {
        let _ = keep_awake_tx().send(enabled);
    }
    enabled
}

#[tauri::command]
pub fn get_keep_awake() -> bool {
    KEEP_AWAKE_ACTIVE.load(Ordering::Relaxed)
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn system_power_action(_app: AppHandle, action: String) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    match action.as_str() {
        "lock" => {
            unsafe { windows::Win32::System::Shutdown::LockWorkStation() }
                .map_err(|e| format!("LockWorkStation failed: {e}"))?;
            Ok(())
        }
        "sleep" => {
            let ok = unsafe { windows::Win32::System::Power::SetSuspendState(false, false, false) };
            if ok {
                Ok(())
            } else {
                Err("SetSuspendState returned false".into())
            }
        }
        "restart" => {
            clear_keep_awake();
            set_taskbar_visibility(true, true);
            std::process::Command::new("shutdown")
                .args(["/r", "/t", "0"])
                .creation_flags(0x0800_0000)
                .spawn()
                .map_err(|e| format!("Restart failed: {e}"))?;
            Ok(())
        }
        "shutdown" => {
            clear_keep_awake();
            set_taskbar_visibility(true, true);
            std::process::Command::new("shutdown")
                .args(["/s", "/t", "0"])
                .creation_flags(0x0800_0000)
                .spawn()
                .map_err(|e| format!("Shutdown failed: {e}"))?;
            Ok(())
        }
        other => Err(format!("Unknown power action: {other}")),
    }
}

#[cfg(nuvoraos_windows)]
fn registered_uninstaller() -> Option<std::path::PathBuf> {
    use std::os::windows::process::CommandExt;
    for root in ["HKCU", "HKLM"] {
        let key = format!(r"{}\Software\Microsoft\Windows\CurrentVersion\Uninstall\NuvoraOS", root);
        let Ok(out) = std::process::Command::new("reg")
            .args(["query", &key, "/v", "UninstallString"])
            .creation_flags(0x0800_0000)
            .output() else { continue };
        let text = String::from_utf8_lossy(&out.stdout);
        let Some(line) = text.lines().find(|l| l.contains("REG_SZ")) else { continue };
        let value = line.split("REG_SZ").nth(1).unwrap_or("").trim();
        let exe = if let Some(rest) = value.strip_prefix('"') {
            rest.split('"').next().unwrap_or("")
        } else {
            value.split(" --").next().unwrap_or("")
        };
        let path = std::path::PathBuf::from(exe);
        if !exe.is_empty() && path.exists() { return Some(path); }
    }
    None
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn uninstall_nuvoraos(handle: AppHandle) -> Result<(), String> {
    crate::uninstall_registry::heal_uninstall_registration();

    let mut uninstaller = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .parent()
        .ok_or_else(|| "Could not resolve install directory".to_string())?
        .join("uninstall.exe");

    if !uninstaller.exists() {
        uninstaller = registered_uninstaller().ok_or_else(|| {
            "This copy of NuvoraOS isn't an installed one (it's a portable or development build), so there's nothing to uninstall. Run it from its install folder, or use Windows Settings > Apps.".to_string()
        })?;
    }

    std::process::Command::new(&uninstaller)
        .arg("--uninstall")
        .current_dir(std::env::temp_dir())
        .spawn()
        .map_err(|e| format!("Couldn't launch {}: {}", uninstaller.display(), e))?;

    restore_taskbar_and_exit(&handle);
    Ok(())
}

#[tauri::command]
pub async fn get_diagnostics(app: AppHandle) -> String {
    tauri::async_runtime::spawn_blocking(move || crate::diagnostics::build_report(&app))
        .await
        .unwrap_or_else(|e| format!("Couldn't build the report: {e}"))
}

#[tauri::command]
pub fn open_log_folder() -> Result<(), String> {
    let dir = crate::diagnostics::log_dir().ok_or_else(|| "No log folder yet".to_string())?;
    std::process::Command::new("explorer")
        .arg(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_hitbox_logging(enabled: bool) {
    crate::diagnostics::set_hitbox_logging(enabled);
}

#[cfg(nuvoraos_windows)]
// --- Do Not Disturb -------------------------------------------------------
// Windows keeps a global toast switch under this key. Writing 0 suppresses
// notification toasts for the current user (the same switch Settings >
// Notifications flips), which is what the moon button is expected to do.
const NOTIFICATION_SETTINGS_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings";
#[cfg(nuvoraos_windows)]
const TOASTS_ENABLED_VALUE: &str = "NOC_GLOBAL_SETTING_TOASTS_ENABLED";

#[cfg(nuvoraos_windows)]
fn read_reg_dword(subkey: &str, name: &str) -> Option<u32> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};

    let sub_w: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();
    let name_w: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    let mut data: u32 = 0;
    let mut size = std::mem::size_of::<u32>() as u32;
    unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            PCWSTR(sub_w.as_ptr()),
            PCWSTR(name_w.as_ptr()),
            RRF_RT_REG_DWORD,
            None,
            Some(&mut data as *mut u32 as *mut _),
            Some(&mut size),
        )
        .ok()
        .ok()?;
    }
    Some(data)
}

#[cfg(nuvoraos_windows)]
fn write_reg_dword(subkey: &str, name: &str, value: u32) -> windows::core::Result<()> {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE,
        REG_DWORD, REG_OPTION_NON_VOLATILE,
    };

    let sub_w: Vec<u16> = subkey.encode_utf16().chain(std::iter::once(0)).collect();
    let name_w: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    let mut hkey = HKEY::default();
    unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(sub_w.as_ptr()),
            Some(0),
            PCWSTR::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut hkey,
            None,
        )
        .ok()?;
        let bytes = value.to_le_bytes();
        let result = RegSetValueExW(
            hkey,
            PCWSTR(name_w.as_ptr()),
            Some(0),
            REG_DWORD,
            Some(&bytes),
        )
        .ok();
        let _ = RegCloseKey(hkey);
        result?;
    }
    Ok(())
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn get_dnd_enabled() -> bool {
    // The value stores whether toasts are *enabled*; absent means enabled.
    match read_reg_dword(NOTIFICATION_SETTINGS_KEY, TOASTS_ENABLED_VALUE) {
        Some(enabled) => enabled == 0,
        None => false,
    }
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn set_dnd_enabled(enabled: bool) -> Result<bool, String> {
    write_reg_dword(
        NOTIFICATION_SETTINGS_KEY,
        TOASTS_ENABLED_VALUE,
        if enabled { 0 } else { 1 },
    )
    .map_err(|e| format!("Could not change Windows notifications: {e}"))?;
    crate::diagnostics::log(&format!(
        "do not disturb {}",
        if enabled { "on" } else { "off" }
    ));
    Ok(enabled)
}
#[tauri::command]
pub fn get_hitbox_logging() -> bool {
    crate::diagnostics::hitbox_logging()
}

#[tauri::command]
pub async fn restart_nuvoraos(handle: AppHandle) {
    #[cfg(debug_assertions)]
    {
        // Dev just reloads the pages. Leave SHUTTING_DOWN alone here or the hooks stay off.
        for (_, w) in handle.webview_windows() {
            let _ = w.eval("window.location.reload()");
        }
    }
    #[cfg(not(debug_assertions))]
    {
        relaunch_nuvoraos(&handle);
    }
}

#[cfg(nuvoraos_windows)]
/// Relaunches the process. Also used for webview crashes, reloading pages can't fix those.
pub fn relaunch_nuvoraos(handle: &AppHandle) {
    SHUTTING_DOWN.store(true, Ordering::Relaxed);
    clear_keep_awake();
    crate::fps_boost::shutdown(handle);
    crate::desktop_widgets::destroy_all_windows(handle);
    for (label, w) in handle.webview_windows() {
        if crate::state::is_notch_label(&label) || crate::state::is_dock_label(&label) {
            if let Ok(hwnd) = w.hwnd() { unregister_appbar_native(hwnd); }
        }
    }
    if let Some(w) = handle.get_webview_window("settings") { let _ = w.destroy(); }
    if let Some(w) = handle.get_webview_window("calendar") { let _ = w.destroy(); }
    if let Some(w) = handle.get_webview_window("notepad") { let _ = w.destroy(); }
    std::env::set_var("NUVORAOS_RESTARTING", "1");
    close_single_instance_handles();
    handle.restart();
}

#[cfg(nuvoraos_windows)]
fn terminate_process(pid: u32) -> Result<(), bool> {
    use windows::Win32::Foundation::{CloseHandle, ERROR_ACCESS_DENIED};
    use windows::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
    match unsafe { OpenProcess(PROCESS_TERMINATE, false, pid) } {
        Ok(handle) => {
            let terminated = unsafe { TerminateProcess(handle, 1).is_ok() };
            unsafe { let _ = CloseHandle(handle); }
            if terminated { Ok(()) } else { Err(false) }
        }
        Err(e) => Err(e.code() == windows::core::HRESULT::from_win32(ERROR_ACCESS_DENIED.0)),
    }
}

#[cfg(nuvoraos_windows)]
fn kill_elevated(pid: u32) -> bool {
    use windows::core::PCWSTR;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;
    let verb = crate::uninstall_registry::wide("runas");
    let file = crate::uninstall_registry::wide("taskkill");
    let args = crate::uninstall_registry::wide(&format!("/F /T /PID {pid}"));
    let result = unsafe {
        ShellExecuteW(None, PCWSTR(verb.as_ptr()), PCWSTR(file.as_ptr()), PCWSTR(args.as_ptr()), None, SW_HIDE)
    };
    (result.0 as isize) > 32
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn end_task(hwnd: isize, all_hwnds: Option<Vec<isize>>) {
    use std::os::windows::process::CommandExt;
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, GetWindowThreadProcessId, PostMessageW, WM_CLOSE,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    struct HostScan { host_pid: u32, found: u32 }
    unsafe extern "system" fn child_proc(child: HWND, lparam: LPARAM) -> windows::core::BOOL {
        let scan = &mut *(lparam.0 as *mut HostScan);
        let mut pid = 0u32;
        GetWindowThreadProcessId(child, Some(&mut pid));
        if pid != 0 && pid != scan.host_pid {
            scan.found = pid;
            return windows::core::BOOL(0);
        }
        windows::core::BOOL(1)
    }

#[cfg(nuvoraos_windows)]
    unsafe fn image_name(pid: u32) -> Option<String> {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 520];
        let mut len = buf.len() as u32;
        let res = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, windows::core::PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = windows::Win32::Foundation::CloseHandle(handle);
        res.ok()?;
        Some(String::from_utf16_lossy(&buf[..len as usize]))
    }

#[cfg(nuvoraos_windows)]
    unsafe fn app_pid(hwnd: HWND) -> Option<u32> {
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 { return None; }
        let name = image_name(pid)?.to_lowercase();
        if name.ends_with("\\explorer.exe") { return None; }
        if name.ends_with("\\applicationframehost.exe") {
            let mut scan = HostScan { host_pid: pid, found: 0 };
            let _ = EnumChildWindows(Some(hwnd), Some(child_proc), LPARAM(&mut scan as *mut HostScan as isize));
            return if scan.found != 0 { Some(scan.found) } else { None };
        }
        Some(pid)
    }

    tauri::async_runtime::spawn_blocking(move || unsafe {
        let mut handles = vec![hwnd];
        handles.extend(all_hwnds.unwrap_or_default());

        let own_pid = std::process::id();
        let mut by_pid: std::collections::BTreeMap<u32, Vec<isize>> = std::collections::BTreeMap::new();
        let mut politely = Vec::new();
        for h in handles {
            match app_pid(HWND(h as *mut _)) {
                Some(pid) if pid != own_pid => by_pid.entry(pid).or_default().push(h),
                Some(_) => {}
                None => politely.push(h),
            }
        }

        for (pid, hwnds) in by_pid {
            let killed = std::process::Command::new("taskkill")
                .args(["/F", "/T", "/PID", &pid.to_string()])
                .creation_flags(0x0800_0000)
                .output()
                .is_ok_and(|o| o.status.success());
            if killed {
                crate::diagnostics::log(&format!("end task: taskkill ended pid {pid}"));
                continue;
            }
            match terminate_process(pid) {
                Ok(()) => {
                    crate::diagnostics::log(&format!("end task: terminated pid {pid} directly"));
                    continue;
                }
                Err(denied) => {
                    crate::diagnostics::log(&format!("end task: could not terminate pid {pid}, access denied: {denied}"));
                    if denied {
                        let asked = kill_elevated(pid);
                        crate::diagnostics::log(&format!("end task: elevation prompt for pid {pid} started: {asked}"));
                    }
                }
            }
            politely.extend(hwnds);
        }
        for h in politely {
            let _ = PostMessageW(Some(HWND(h as *mut _)), WM_CLOSE, windows::Win32::Foundation::WPARAM(0), windows::Win32::Foundation::LPARAM(0));
        }
    }).await.unwrap_or_default();
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn close_window(hwnd: isize) {
    tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_CLOSE};
        let hwnd = HWND(hwnd as *mut _);
        let _ = PostMessageW(Some(hwnd), WM_CLOSE, windows::Win32::Foundation::WPARAM(0), windows::Win32::Foundation::LPARAM(0));
    }).await.unwrap_or_default();
}

#[cfg(nuvoraos_windows)]
fn re_register_appbars(app: &AppHandle, settings: &HashMap<String, serde_json::Value>) {
    let dock_enabled = settings
        .get("nuvoraos-dock-enabled")
        .and_then(|v| v.as_str())
        != Some("false");
    // Read through the same normaliser as everything else: an empty or unknown
    // mode must not look like "not fixed" and strip the appbar.
    let notch_fixed = crate::monitors::normalize_mode(
        crate::types::WindowKind::Notch,
        settings.get("nuvoraos-notch-mode").and_then(|v| v.as_str()).unwrap_or(""),
    ) == "fixed";
    let dock_fixed = crate::monitors::normalize_mode(
        crate::types::WindowKind::Dock,
        settings.get("nuvoraos-dock-mode").and_then(|v| v.as_str()).unwrap_or(""),
    ) == "fixed";
    for (label, win) in app.webview_windows() {
        if crate::state::is_notch_label(&label) && notch_fixed {
            crate::services::register_appbar(win);
        } else if crate::state::is_dock_label(&label) && dock_fixed && dock_enabled {
            crate::services::register_dock_appbar(win);
        }
    }
}

const MONITOR_TARGETING_KEYS: [&str; 5] = [
    "nuvoraos-dock-monitor-mode",
    "nuvoraos-dock-monitor-id",
    "nuvoraos-notch-monitor-mode",
    "nuvoraos-notch-monitor-id",
    "nuvoraos-dock-enabled",
];

/// Serialises every read-modify-write of settings.json. Several windows call
/// `save_setting` at the same time (the settings window writes on every
/// keystroke and every theme slider tick), and without this lock two calls read
/// the same snapshot and the second write silently drops the first key. A
/// poisoned lock is recovered instead of panicking: a settings write must never
/// take the app down.
static SETTINGS_WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn lock_settings() -> std::sync::MutexGuard<'static, ()> {
    SETTINGS_WRITE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Write the settings file atomically: readers (the file watcher and
/// `load_settings`) must never observe a truncated file in the middle of a
/// write. Writing a sibling temp file and renaming it over the target makes the
/// swap atomic on NTFS.
fn write_settings_atomic(path: &std::path::Path, content: &str) -> std::io::Result<()> {
    let temp = path.with_extension("json.tmp");
    std::fs::write(&temp, content)?;
    match std::fs::rename(&temp, path) {
        Ok(()) => Ok(()),
        Err(error) => {
            let _ = std::fs::remove_file(&temp);
            Err(error)
        }
    }
}

pub fn save_setting_sync(app: AppHandle, key: String, value: serde_json::Value) -> Result<(), String> {
    let path = app.path().app_config_dir().map_err(|e| e.to_string())?.join("settings.json");
    if let Some(parent) = path.parent() { let _ = std::fs::create_dir_all(parent); }
    // Hold the lock for the whole read-modify-write so concurrent saves queue up
    // instead of clobbering each other.
    let settings = {
        let _guard = lock_settings();
        let mut settings = HashMap::new();
        // Settings may have been hand-edited with a UTF-8 BOM; the helper strips
        // it before parsing so a save does not reset every other key.
        if let Some(existing) = crate::utils::read_settings_map(&path) { settings = existing; }
        settings.insert(key.clone(), value);
        let content = serde_json::to_string(&settings).map_err(|e| e.to_string())?;
        write_settings_atomic(&path, &content).map_err(|e| e.to_string())?;
        settings
    };

    crate::utils::replace_settings_cache(settings.clone());

    let _ = app.emit("settings-changed", serde_json::json!({ "key": &key, "value": &settings[&key] }));

    if key == "nuvoraos-scale" {
        re_register_appbars(&app, &settings);
    }

    if key == "nuvoraos-corners-enabled" {
        let app_clone = app.clone();
        tauri::async_runtime::spawn(async move {
            let notch_mode = crate::utils::get_setting_str(&app_clone, "nuvoraos-notch-mode")
                .unwrap_or_else(|| "fixed".to_string());
            change_notch_mode(app_clone, notch_mode).await;
        });
    }

    if key == "nuvoraos-agent-api" {
        let on = matches!(settings[&key].as_str(), Some("true")) || settings[&key].as_bool() == Some(true);
        std::thread::spawn(move || crate::agent_api::set_hooks(on));
    }

    if key == "nuvoraos-language" {
        crate::i18n::refresh_tray_labels(&app);
    }

    if MONITOR_TARGETING_KEYS.contains(&key.as_str()) {
        let app_clone = app.clone();
        tauri::async_runtime::spawn(async move {
            crate::monitors::sync_monitor_windows(&app_clone);
            let dock_enabled = crate::utils::get_setting_str(&app_clone, "nuvoraos-dock-enabled")
                .map(|v| v == "true").unwrap_or(true);
            if dock_enabled {
                let dock_mode = crate::utils::get_setting_str(&app_clone, "nuvoraos-dock-mode")
                    .unwrap_or_else(|| "smart".to_string());
                change_dock_mode(app_clone.clone(), dock_mode).await;
            }
            let notch_mode = crate::utils::get_setting_str(&app_clone, "nuvoraos-notch-mode")
                .unwrap_or_else(|| "fixed".to_string());
            change_notch_mode(app_clone.clone(), notch_mode).await;
        });
    }

    Ok(())
}

#[tauri::command]
pub async fn save_setting(app: AppHandle, key: String, value: serde_json::Value) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || save_setting_sync(app, key, value))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn get_monitors(app: AppHandle) -> Vec<crate::types::MonitorInfo> {
    crate::monitors::list_monitors(&app)
}

#[tauri::command]
pub fn get_dock_mode_for_window(window: tauri::WebviewWindow, app: AppHandle) -> String {
    crate::monitors::resolve_mode_for_label(&app, crate::types::WindowKind::Dock, window.label())
}

#[tauri::command]
pub fn get_notch_mode_for_window(window: tauri::WebviewWindow, app: AppHandle) -> String {
    crate::monitors::resolve_mode_for_label(&app, crate::types::WindowKind::Notch, window.label())
}

#[tauri::command]
pub fn set_dock_mode_for_window(window: tauri::WebviewWindow, app: AppHandle, mode: String) -> Result<(), String> {
    crate::monitors::set_mode_for_label(&app, crate::types::WindowKind::Dock, window.label(), &mode)
}

#[tauri::command]
pub fn set_notch_mode_for_window(window: tauri::WebviewWindow, app: AppHandle, mode: String) -> Result<(), String> {
    crate::monitors::set_mode_for_label(&app, crate::types::WindowKind::Notch, window.label(), &mode)
}


#[tauri::command]
pub async fn load_settings(app: AppHandle) -> Result<HashMap<String, serde_json::Value>, String> {
    if let Some(cache) = crate::state::SETTINGS_CACHE.get() {
        if let Ok(map) = cache.lock() {
            return Ok(map.clone());
        }
    }
    tauri::async_runtime::spawn_blocking(move || {
        let path = match app.path().app_config_dir() {
            Ok(p) => p.join("settings.json"),
            Err(_) => return Ok(HashMap::new()),
        };
        if let Some(settings) = crate::utils::read_settings_map(&path) { return Ok(settings); }
        Ok(HashMap::new())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn reset_settings(app: AppHandle) -> Result<(), String> {
    let path = app.path().app_config_dir().map_err(|e| e.to_string())?.join("settings.json");
    {
        let _guard = lock_settings();
        write_settings_atomic(&path, "{}").map_err(|e| e.to_string())?;
    }
    crate::utils::replace_settings_cache(HashMap::new());
    Ok(())
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn capture_window_thumbnail(hwnd: isize, max_width: u32, max_height: u32) -> Result<Option<(String, i64)>, String> {
    tauri::async_runtime::spawn_blocking(move || unsafe {
        use windows::Win32::Foundation::HWND;
        use windows::Win32::UI::WindowsAndMessaging::{IsWindow, IsIconic};

        let hwnd = HWND(hwnd as *mut _);
        if !IsWindow(Some(hwnd)).as_bool() { return None; }

        let hwnd_key = hwnd.0 as isize;
        let is_minimized = IsIconic(hwnd).as_bool();

        let mut focus_time = 0i64;
        if let Some(map) = crate::state::FOCUS_TIMESTAMPS.get() {
            if let Ok(guard) = map.lock() {
                focus_time = guard.get(&hwnd_key).copied().unwrap_or(0);
            }
        }

        if is_minimized {
            // Don't restore a minimized window to capture it, it flashes on screen. The hooks keep
            // thumbnails warm, so without one we just show no preview.
            let cached_img = if let Some(cache) = crate::state::THUMBNAIL_CACHE.get() {
                cache.lock().ok().and_then(|g| g.get(&hwnd_key).map(|(img, _)| img.clone()))
            } else {
                None
            };
            return cached_img.map(|img| (img, focus_time));
        }

        let result = crate::utils::capture_hwnd_to_base64(hwnd, max_width, max_height);

        // PrintWindow and the screen copy both fail for some windows while they are covered, so
        // fall back to the last good capture instead of showing nothing until the app is focused.
        if result.is_none() {
            let cached_img = crate::state::THUMBNAIL_CACHE.get()
                .and_then(|cache| cache.lock().ok().and_then(|g| g.get(&hwnd_key).map(|(img, _)| img.clone())));
            return cached_img.map(|img| (img, focus_time));
        }

        if let Some(ref img) = result {
            if let Some(cache) = crate::state::THUMBNAIL_CACHE.get() {
                if let Ok(mut guard) = cache.lock() {
                    guard.insert(hwnd_key, (img.clone(), crate::utils::get_now_ms()));
                    // Prune dead windows if cache size exceeds 15
                    // Minimized windows (IsWindow == true) are kept intact
                    if guard.len() > 15 {
                        guard.retain(|&k, _| {
                            IsWindow(Some(HWND(k as *mut _))).as_bool()
                        });
                    }
                }
            }
        }

        result.map(|img| (img, focus_time))
    }).await.map_err(|e| e.to_string())
}


// --- Radio helpers: Windows Runtime Windows.Devices.Radios ---
// Replaces PowerShell -ExecutionPolicy Bypass scripts for WiFi/Bluetooth state.

#[cfg(nuvoraos_windows)]
fn get_radio_state_sync(kind: windows::Devices::Radios::RadioKind) -> Result<bool, String> {
    use windows::Devices::Radios::{Radio, RadioState};
    let _com = unsafe { ComGuard::init_mta() };
    let radios = Radio::GetRadiosAsync()
        .and_then(|op| op.get())
        .map_err(|e| e.to_string())?;
    for i in 0..radios.Size().unwrap_or(0) {
        if let Ok(radio) = radios.GetAt(i) {
            if radio.Kind().ok() == Some(kind) {
                return Ok(radio.State().ok() == Some(RadioState::On));
            }
        }
    }
    Ok(false)
}

#[cfg(nuvoraos_windows)]
fn set_radio_state_sync(kind: windows::Devices::Radios::RadioKind, enabled: bool) -> Result<(), String> {
    use windows::Devices::Radios::{Radio, RadioState};
    let _com = unsafe { ComGuard::init_mta() };
    let radios = Radio::GetRadiosAsync()
        .and_then(|op| op.get())
        .map_err(|e| e.to_string())?;
    for i in 0..radios.Size().unwrap_or(0) {
        if let Ok(radio) = radios.GetAt(i) {
            if radio.Kind().ok() == Some(kind) {
                let target = if enabled { RadioState::On } else { RadioState::Off };
                let _ = radio.SetStateAsync(target).and_then(|op| op.get());
                return Ok(());
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn get_volume() -> f32 {
    crate::state::CURRENT_VOLUME.load(std::sync::atomic::Ordering::Relaxed) as f32 / 100.0
}

#[cfg(nuvoraos_windows)]
/// Live volume and mute of the default output. HUDs seed from this because the worker's
/// first volume-change fires before the overlay can listen.
#[tauri::command]
pub async fn get_volume_state() -> Result<VolumeChangeEvent, String> {
    tauri::async_runtime::spawn_blocking(|| unsafe {
        use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
        use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator};
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
        };

        let com_initialized = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        let result = (|| -> Result<VolumeChangeEvent, String> {
            let enumerator: IMMDeviceEnumerator = CoCreateInstance(
                &windows::Win32::Media::Audio::MMDeviceEnumerator,
                None,
                CLSCTX_ALL,
            )
            .map_err(|e| e.to_string())?;
            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eConsole)
                .map_err(|e| e.to_string())?;
            let endpoint: IAudioEndpointVolume = device
                .Activate(CLSCTX_ALL, None)
                .map_err(|e| e.to_string())?;
            let volume = endpoint
                .GetMasterVolumeLevelScalar()
                .map_err(|e| e.to_string())?;
            let is_muted = endpoint.GetMute().map(|m| m.as_bool()).unwrap_or(false);
            CURRENT_VOLUME.store((volume * 100.0) as u32, Ordering::Relaxed);
            Ok(VolumeChangeEvent { volume, is_muted })
        })();
        if com_initialized {
            CoUninitialize();
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn get_brightness() -> u32 {
    crate::state::CURRENT_BRIGHTNESS.load(std::sync::atomic::Ordering::Relaxed)
}

// Wi-Fi status: the radio state alone can't tell on from connected, so ask the WLAN API too.

#[cfg(nuvoraos_windows)]
fn is_wlan_connected_sync() -> bool {
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::NetworkManagement::WiFi::{
        wlan_intf_opcode_current_connection, WlanCloseHandle, WlanEnumInterfaces, WlanFreeMemory,
        WlanOpenHandle, WlanQueryInterface, WLAN_INTERFACE_INFO_LIST,
    };

    unsafe {
        let mut negotiated_version = 0u32;
        let mut client_handle = HANDLE::default();
        if WlanOpenHandle(2, None, &mut negotiated_version, &mut client_handle) != 0 {
            return false;
        }

        let mut interface_list: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
        let mut connected = false;
        if WlanEnumInterfaces(client_handle, None, &mut interface_list) == 0
            && !interface_list.is_null()
        {
            let interfaces = std::slice::from_raw_parts(
                (*interface_list).InterfaceInfo.as_ptr(),
                (*interface_list).dwNumberOfItems as usize,
            );
            for interface in interfaces {
                let mut data_size = 0u32;
                let mut data: *mut std::ffi::c_void = std::ptr::null_mut();
                // Errors with ERROR_INVALID_STATE when not associated, so success means connected.
                let result = WlanQueryInterface(
                    client_handle,
                    &interface.InterfaceGuid,
                    wlan_intf_opcode_current_connection,
                    None,
                    &mut data_size,
                    &mut data,
                    None,
                );
                if !data.is_null() {
                    WlanFreeMemory(data);
                }
                if result == 0 {
                    connected = true;
                    break;
                }
            }
            WlanFreeMemory(interface_list as *const _);
        }

        WlanCloseHandle(client_handle, None);
        connected
    }
}

#[cfg(nuvoraos_windows)]
/// Wi-Fi radio and connection state for the quick settings tile.
#[tauri::command]
pub async fn get_wifi_status() -> Result<WifiStatus, String> {
    tauri::async_runtime::spawn_blocking(|| -> Result<WifiStatus, String> {
        let enabled = get_radio_state_sync(windows::Devices::Radios::RadioKind::WiFi)?;
        let connected = enabled && is_wlan_connected_sync();
        Ok(WifiStatus { enabled, connected })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn set_wifi_state(enabled: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        set_radio_state_sync(windows::Devices::Radios::RadioKind::WiFi, enabled)
    }).await.map_err(|e| e.to_string())?
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn get_bluetooth_state() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(|| {
        get_radio_state_sync(windows::Devices::Radios::RadioKind::Bluetooth)
    }).await.map_err(|e| e.to_string())?
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn set_bluetooth_state(enabled: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        set_radio_state_sync(windows::Devices::Radios::RadioKind::Bluetooth, enabled)
    }).await.map_err(|e| e.to_string())?
}

// Settings openers - use ShellExecuteA directly instead of spawning powershell

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn open_bluetooth_settings() {
    unsafe {
        use windows::Win32::UI::Shell::ShellExecuteA;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let _ = ShellExecuteA(None, windows::core::PCSTR(c"open".as_ptr() as *const u8), windows::core::PCSTR(c"ms-settings:bluetooth".as_ptr() as *const u8), windows::core::PCSTR::null(), windows::core::PCSTR::null(), SW_SHOWNORMAL);
    }
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn open_airplane_mode_settings() {
    unsafe {
        use windows::Win32::UI::Shell::ShellExecuteA;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let _ = ShellExecuteA(None, windows::core::PCSTR(c"open".as_ptr() as *const u8), windows::core::PCSTR(c"ms-settings:network-airplanemode".as_ptr() as *const u8), windows::core::PCSTR::null(), windows::core::PCSTR::null(), SW_SHOWNORMAL);
    }
}

#[tauri::command]
pub fn set_brightness(app: AppHandle, brightness: u32) {
    let val = brightness.min(100);
    crate::state::CURRENT_BRIGHTNESS.store(val, Ordering::Relaxed);
    crate::state::LAST_BRIGHTNESS_CHANGE.store(crate::utils::get_now_ms(), Ordering::Relaxed);
    let _ = app.emit("brightness-change", BrightnessChangeEvent { brightness: val });
    if let Some(tx) = crate::state::BRIGHTNESS_SENDER.get() {
        let _ = tx.send(val);
    }
}

#[cfg(nuvoraos_windows)]
/// Power mode overlays understood by Windows 10 1809+ and Windows 11.
const OVERLAY_BEST_EFFICIENCY: &str = "961cc777-2547-4f9d-8174-7d86181b8a7a";
#[cfg(nuvoraos_windows)]
const OVERLAY_BALANCED: &str = "00000000-0000-0000-0000-000000000000";

#[cfg(nuvoraos_windows)]
fn run_powercfg(args: &[&str]) -> bool {
    use std::os::windows::process::CommandExt;
    std::process::Command::new("powercfg")
        .args(args)
        .creation_flags(0x0800_0000)
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[cfg(nuvoraos_windows)]
/// Power mode overlay currently selected for AC power. Windows stores it in the
/// registry and there is no documented getter, so read the value directly.
fn active_overlay_guid() -> Option<String> {
    use std::os::windows::process::CommandExt;
    let out = std::process::Command::new("reg")
        .args([
            "query",
            r"HKLM\SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes",
            "/v",
            "ActiveOverlayAcPowerScheme",
        ])
        .creation_flags(0x0800_0000)
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    text.split_whitespace()
        .find(|t| t.len() == 36 && t.matches('-').count() == 4)
        .map(|s| s.to_string())
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn get_battery_saver_state() -> Result<bool, String> {
    // The button state must match what Windows is actually doing: the power
    // efficiency overlay is used while charging, energy saver while on battery.
    if active_overlay_guid().as_deref() == Some(OVERLAY_BEST_EFFICIENCY) {
        return Ok(true);
    }
    // Uses Windows Runtime PowerManager - no PowerShell required.
    tauri::async_runtime::spawn_blocking(|| {
        let _com = unsafe { ComGuard::init_mta() };
        use windows::System::Power::{EnergySaverStatus, PowerManager};
        match PowerManager::EnergySaverStatus() {
            Ok(status) => Ok(status == EnergySaverStatus::On),
            Err(_) => Ok(false), // No battery / not supported on this device
        }
    }).await.map_err(|e| e.to_string())?
}

#[cfg(nuvoraos_windows)]
/// Turn battery saving on or off immediately.
///
/// Two things happen, because Windows uses different mechanisms depending on
/// the power source:
/// * the "best power efficiency" overlay switches the power mode right away
///   (this is what changes while plugged in),
/// * the energy saver threshold is pinned to 100 % so battery saver engages as
///   soon as the charger is unplugged.
///
/// The previous overlay is remembered so turning it off restores the user's
/// power mode instead of falling back to Balanced.
#[tauri::command]
pub async fn set_battery_saver(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        const PREV: &str = "nuvoraos-battery-saver-prev-overlay";
        if enabled {
            if let Some(current) = active_overlay_guid() {
                if current != OVERLAY_BEST_EFFICIENCY && current != OVERLAY_BALANCED {
                    let _ = save_setting_sync(app.clone(), PREV.into(), serde_json::json!(current));
                }
            }
            run_powercfg(&["/overlaysetactive", OVERLAY_BEST_EFFICIENCY]);
            run_powercfg(&[
                "/setdcvalueindex",
                "SCHEME_CURRENT",
                "SUB_ENERGYSAVER",
                "ESBATTTHRESHOLD",
                "100",
            ]);
        } else {
            let previous = crate::utils::get_setting_str(&app, PREV)
                .filter(|s| s.len() == 36)
                .unwrap_or_else(|| OVERLAY_BALANCED.to_string());
            run_powercfg(&["/overlaysetactive", &previous]);
            run_powercfg(&[
                "/setdcvalueindex",
                "SCHEME_CURRENT",
                "SUB_ENERGYSAVER",
                "ESBATTTHRESHOLD",
                "20",
            ]);
        }
        run_powercfg(&["/setactive", "SCHEME_CURRENT"]);
        Ok(enabled)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn has_battery() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let _com = unsafe { ComGuard::init_mta() };
        use windows::System::Power::{BatteryStatus, PowerManager};
        use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
        let mut power = SYSTEM_POWER_STATUS::default();
        let power_ok = unsafe { GetSystemPowerStatus(&mut power) }.is_ok();
        let manager = PowerManager::BatteryStatus();
        crate::diagnostics::log(&format!(
            "battery: power_ok={power_ok} flag={} percent={} manager={:?}",
            power.BatteryFlag,
            power.BatteryLifePercent,
            manager.as_ref().map(|s| s.0)
        ));
        if power_ok && (power.BatteryFlag == 128 || (power.BatteryFlag == 255 && power.BatteryLifePercent == 255)) {
            return Ok(false);
        }
        match manager {
            Ok(status) => Ok(status != BatteryStatus::NotPresent),
            // PowerManager can fail on older Windows 10 builds and on some
            // virtual machines. Fall back to the Win32 status instead of
            // assuming every machine has a battery - that drew a battery icon
            // on desktops.
            Err(_) => {
                let no_battery = power_ok
                    && (power.BatteryFlag == 128
                        || (power.BatteryFlag == 255 && power.BatteryLifePercent == 255));
                Ok(power_ok && !no_battery)
            }
        }
    }).await.map_err(|e| e.to_string())?
}

// --- System metrics for status widgets ---

#[derive(serde::Serialize)]
pub struct SystemMetrics {
    cpu: u32,
    ram: f32,
    disk_free_gb: u64,
    net_up: u64,
    net_down: u64,
    /// Seconds the machine has been running. This is the only metric that does
    /// not need a previous sample, so it is always accurate on the first poll.
    uptime_secs: u64,
}

#[tauri::command]
pub async fn get_system_metrics() -> SystemMetrics {
    // The notch polls this every 3s while it is open. A synchronous command runs on the
    // main thread, so the interface-table walk (GetIfTable2 allocates and iterates every
    // adapter) and GetDiskFreeSpaceExW stalled the window animation behind it. The work
    // is unchanged, it just runs on the blocking pool now.
    tauri::async_runtime::spawn_blocking(|| {
        let (net_up, net_down) = get_network_speed().unwrap_or((0, 0));
        SystemMetrics {
            cpu: get_cpu_usage().unwrap_or(0),
            ram: get_ram_usage().unwrap_or(0.0),
            disk_free_gb: get_disk_space().unwrap_or(0),
            net_up,
            net_down,
            uptime_secs: get_uptime_secs().unwrap_or(0),
        }
    })
    .await
    .unwrap_or(SystemMetrics {
        cpu: 0,
        ram: 0.0,
        disk_free_gb: 0,
        net_up: 0,
        net_down: 0,
        uptime_secs: 0,
    })
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn get_cpu_usage() -> Result<u32, String> {
    use std::sync::{Mutex, OnceLock};
    // The counters are absolute values since boot, so the first sample has no
    // previous reading to subtract. Treating "no previous sample" as zeros made
    // the very first call report the system's *lifetime* average (often 10-20%)
    // instead of the current load. Keeping it as an Option matches the Unix
    // backend and returns 0 until a second reading exists.
    static LAST: OnceLock<Mutex<Option<(u64, u64, u64)>>> = OnceLock::new();

    unsafe {
        let mut idle = windows::Win32::Foundation::FILETIME::default();
        let mut kernel = windows::Win32::Foundation::FILETIME::default();
        let mut user = windows::Win32::Foundation::FILETIME::default();
        windows::Win32::System::Threading::GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user))
            .map_err(|e| format!("GetSystemTimes failed: {e}"))?;

        let idle_u64 = (idle.dwHighDateTime as u64) << 32 | idle.dwLowDateTime as u64;
        let kernel_u64 = (kernel.dwHighDateTime as u64) << 32 | kernel.dwLowDateTime as u64;
        let user_u64 = (user.dwHighDateTime as u64) << 32 | user.dwLowDateTime as u64;

        let cell = LAST.get_or_init(|| Mutex::new(None));
        let mut previous = cell.lock().map_err(|e| e.to_string())?;
        let Some((prev_idle, prev_kernel, prev_user)) = *previous else {
            *previous = Some((idle_u64, kernel_u64, user_u64));
            return Ok(0);
        };
        *previous = Some((idle_u64, kernel_u64, user_u64));

        let idle_delta = idle_u64.saturating_sub(prev_idle);
        let kernel_delta = kernel_u64.saturating_sub(prev_kernel);
        let user_delta = user_u64.saturating_sub(prev_user);
        let total = kernel_delta + user_delta;

        if total == 0 {
            return Ok(0);
        }
        let usage = (total.saturating_sub(idle_delta).saturating_mul(100) / total).min(100);
        Ok(usage as u32)
    }
}

#[tauri::command]
pub fn get_nuvoraos_memory_stats() -> crate::memory_saver::NuvoraOSMemoryStats {
    crate::memory_saver::collect_tree_stats()
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn get_ram_usage() -> Result<f32, String> {
    unsafe {
        let mut mem = windows::Win32::System::SystemInformation::MEMORYSTATUSEX::default();
        mem.dwLength = std::mem::size_of::<windows::Win32::System::SystemInformation::MEMORYSTATUSEX>() as u32;
        windows::Win32::System::SystemInformation::GlobalMemoryStatusEx(&mut mem)
            .map_err(|e| format!("GlobalMemoryStatusEx failed: {e}"))?;
        Ok(mem.dwMemoryLoad as f32)
    }
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn get_disk_space() -> Result<u64, String> {
    // Windows is not guaranteed to live on C:. Reading the drive from the
    // environment keeps the widget honest for people who installed it with the
    // system on another letter (and makes the call fail gracefully instead of
    // always reporting C:).
    let root = windows::core::HSTRING::from(format!(
        "{}\\",
        std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string())
    ));
    unsafe {
        let mut free_bytes = 0u64;
        let mut total_bytes = 0u64;
        let mut total_free = 0u64;
        windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(
            &root,
            Some(&mut free_bytes),
            Some(&mut total_bytes),
            Some(&mut total_free),
        ).map_err(|e| format!("GetDiskFreeSpaceEx failed: {e}"))?;
        Ok(free_bytes / (1024 * 1024 * 1024))
    }
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn get_uptime_secs() -> Result<u64, String> {
    // 64-bit counter, so it does not wrap after the 49.7 days GetTickCount
    // does. Milliseconds are all the uptime widget shows seconds for.
    unsafe { Ok(windows::Win32::System::SystemInformation::GetTickCount64() / 1000) }
}

/// Everything the theme pet's mood depends on, read in one call.
///
/// The pet reacts to the machine it lives on (hot CPU, low battery, a game in
/// the foreground) and to the user being away. Polling one command every few
/// seconds keeps that cheap: the dashboard widgets already call the CPU and RAM
/// helpers separately, and doing the same from the pet would double the work.
#[derive(serde::Serialize, Clone)]
pub struct PetAmbient {
    pub cpu: u32,
    pub ram: f32,
    /// `None` on a desktop with no battery.
    pub battery: Option<u8>,
    pub charging: bool,
    /// Seconds since the last keyboard or mouse input, system-wide.
    pub idle_secs: u64,
    /// A game is in the foreground and NuvoraOS has stepped aside for it.
    pub game: bool,
    /// Any fullscreen app owns the foreground.
    pub fullscreen: bool,
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn get_pet_ambient() -> Result<PetAmbient, String> {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    use windows::Win32::System::SystemInformation::GetTickCount;

    let cpu = get_cpu_usage().unwrap_or(0);
    let ram = get_ram_usage().unwrap_or(0.0);

    let mut battery = None;
    let mut charging = false;
    unsafe {
        let mut status = SYSTEM_POWER_STATUS::default();
        if GetSystemPowerStatus(&mut status).is_ok() {
            // BatteryFlag 128 = "no system battery". Desktops and machines on a
            // UPS report a bogus percent alongside it, so the flag decides.
            let no_battery = status.BatteryFlag == 128;
            // 255 means "unknown" - desktops report that instead of 100.
            if !no_battery && status.BatteryLifePercent != 255 {
                battery = Some(status.BatteryLifePercent);
            }
            charging = !no_battery && status.ACLineStatus == 1;
        }
    }

    let idle_secs = unsafe {
        let mut info = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        if GetLastInputInfo(&mut info).as_bool() {
            let now = GetTickCount();
            now.wrapping_sub(info.dwTime) as u64 / 1000
        } else {
            0
        }
    };

    Ok(PetAmbient {
        cpu,
        ram,
        battery,
        charging,
        idle_secs,
        game: CURRENT_FOREGROUND_GAME_FULLSCREEN.load(Ordering::Relaxed),
        fullscreen: CURRENT_FOREGROUND_FULLSCREEN.load(Ordering::Relaxed),
    })
}

/// True while the desktop follower owns the little pet window.
#[cfg(nuvoraos_windows)]
pub static PET_FOLLOW_ACTIVE: AtomicBool = AtomicBool::new(false);

#[cfg(nuvoraos_windows)]
static PET_PERCH_ENABLED: AtomicBool = AtomicBool::new(false);
#[cfg(nuvoraos_windows)]
static PET_PERCH_RUNNING: AtomicBool = AtomicBool::new(false);

/// Turns the "sit on the top edge of the window you are working in" behaviour
/// on or off.
///
/// The pet cannot do this from the dock: that window stops at the taskbar, and
/// the notch only covers the top of the screen. It rides in the same tiny
/// always-on-top window the cursor follower uses. A cheap 60 ms loop watches the
/// foreground window; when it has been sitting still for a while the pet climbs
/// onto its title bar, and the moment the window is dragged the pet falls off and
/// goes back to the dock.
#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn set_pet_perch_enabled(app: AppHandle, enabled: bool) {
    PET_PERCH_ENABLED.store(enabled, Ordering::Relaxed);
    if !enabled {
        return;
    }
    if PET_PERCH_RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || perch_watcher(app));
}

#[cfg(nuvoraos_windows)]
fn perch_watcher(app: AppHandle) {
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetSystemMetrics, GetWindowLongW, GetWindowRect, GetWindowTextLengthW,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible, GWL_STYLE, SM_CXSCREEN, SM_CYSCREEN,
        WS_CAPTION, WS_CHILD,
    };

    /// How long the foreground window must stay put before the pet climbs it.
    const SETTLE: Duration = Duration::from_secs(11);
    /// After returning, do not climb again for a while. Ambient, not constant.
    const COOLDOWN: Duration = Duration::from_secs(180);
    /// How long it sits on a window before slipping back on its own.
    const LINGER: Duration = Duration::from_secs(25);

    let mut last_hwnd: isize = 0;
    let mut last_rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    let mut stable_since = Instant::now();
    let mut perched_hwnd: isize = 0;
    let mut perched_since = Instant::now();
    let mut cooldown_until: Option<Instant> = None;

    let pet_window = |app: &AppHandle| app.get_webview_window("pet");

    let hide = |app: &AppHandle| {
        if let Some(win) = pet_window(app) {
            let _ = win.hide();
            let _ = win.set_size(tauri::PhysicalSize::new(1, 1));
            crate::on_demand_windows::suspend_now(&win);
        }
        let _ = app.emit("nuvoraos-pet-perch", "leave");
    };

    // Leaves the perch: play the fall for a moment, then hide.
    let fall = |app: &AppHandle, from_y: i32, from_x: i32| {
        let _ = app.emit("nuvoraos-pet-perch", "fall");
        if let Some(win) = pet_window(app) {
            let mut y = from_y;
            let mut vy = 40.0f32;
            for _ in 0..20 {
                if PET_FOLLOW_ACTIVE.load(Ordering::SeqCst) || SHUTTING_DOWN.load(Ordering::Relaxed) {
                    return;
                }
                vy += 240.0;
                y += (vy * 0.02) as i32;
                let _ = win.set_position(tauri::PhysicalPosition::new(from_x, y));
                std::thread::sleep(Duration::from_millis(20));
            }
            if PET_FOLLOW_ACTIVE.load(Ordering::SeqCst) {
                return;
            }
            let _ = win.hide();
            let _ = win.set_size(tauri::PhysicalSize::new(1, 1));
            crate::on_demand_windows::suspend_now(&win);
        }
        let _ = app.emit("nuvoraos-pet-perch", "leave");
    };

    while PET_PERCH_ENABLED.load(Ordering::Relaxed) && !SHUTTING_DOWN.load(Ordering::Relaxed) {
        std::thread::sleep(Duration::from_millis(60));

        if crate::perf::active() || PET_FOLLOW_ACTIVE.load(Ordering::Relaxed) {
            if perched_hwnd != 0 {
                hide(&app);
                perched_hwnd = 0;
                cooldown_until = Some(Instant::now() + COOLDOWN);
            }
            std::thread::sleep(Duration::from_millis(440));
            continue;
        }

        if perched_hwnd == 0 && cooldown_until.is_some_and(|t| Instant::now() < t) {
            std::thread::sleep(Duration::from_millis(440));
            continue;
        }

        let hwnd = unsafe { GetForegroundWindow() };
        if hwnd.is_invalid() {
            if perched_hwnd != 0 {
                hide(&app);
                perched_hwnd = 0;
            }
            continue;
        }

        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        let own = pid == std::process::id();

        let mut rect = RECT::default();
        let readable = !own
            && unsafe { IsWindowVisible(hwnd).as_bool() }
            && !unsafe { IsIconic(hwnd).as_bool() }
            && unsafe { GetWindowRect(hwnd, &mut rect) }.is_ok()
            && unsafe { GetWindowTextLengthW(hwnd) } > 0;

        let mut candidate = false;
        if readable {
            let style = unsafe { GetWindowLongW(hwnd, GWL_STYLE) } as u32;
            let w = rect.right - rect.left;
            let h = rect.bottom - rect.top;
            let (sw, sh) = unsafe {
                use windows::Win32::Graphics::Gdi::{
                    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
                };
                let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
                let mut mi = MONITORINFO {
                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                    ..Default::default()
                };
                if GetMonitorInfoW(mon, &mut mi).as_bool() {
                    (
                        mi.rcMonitor.right - mi.rcMonitor.left,
                        mi.rcMonitor.bottom - mi.rcMonitor.top,
                    )
                } else {
                    (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN))
                }
            };
            let has_bar = style & WS_CAPTION.0 != 0 && style & WS_CHILD.0 == 0;
            // Fullscreen and maximized windows have their "top edge" under the
            // notch or off-screen, so there is nothing to sit on.
            let not_fullscreen = w < sw - 4 || h < sh - 4;
            candidate = has_bar && not_fullscreen && w > 320 && h > 200;
        }

        let key = hwnd.0 as isize;
        let moved = rect.left != last_rect.left
            || rect.top != last_rect.top
            || rect.right != last_rect.right
            || rect.bottom != last_rect.bottom;

        if !candidate {
            if perched_hwnd != 0 {
                hide(&app);
                perched_hwnd = 0;
                cooldown_until = Some(Instant::now() + COOLDOWN);
            }
            last_hwnd = 0;
            continue;
        }

        if perched_hwnd != 0 {
            if key != perched_hwnd {
                // The user switched apps: the pet does not teleport across.
                hide(&app);
                perched_hwnd = 0;
                cooldown_until = Some(Instant::now() + COOLDOWN);
            } else if moved {
                // The window is being dragged: that is the pet's cue to fall.
                let (px, py) = perch_position(&app, &rect);
                fall(&app, py, px);
                perched_hwnd = 0;
                cooldown_until = Some(Instant::now() + COOLDOWN);
            } else if perched_since.elapsed() > LINGER {
                hide(&app);
                perched_hwnd = 0;
                cooldown_until = Some(Instant::now() + COOLDOWN);
            }
            continue;
        }

        if key != last_hwnd || moved {
            last_hwnd = key;
            last_rect = rect;
            stable_since = Instant::now();
            continue;
        }

        let cooled = cooldown_until.map(|t| Instant::now() >= t).unwrap_or(true);
        if cooled && stable_since.elapsed() >= SETTLE {
            let (px, py) = perch_position(&app, &rect);
            if let Some(win) = pet_window(&app) {
                let p_scale = win.scale_factor().unwrap_or(1.0);
                let pw = (150.0 * p_scale).round() as u32;
                let ph = (170.0 * p_scale).round() as u32;
                let _ = app.run_on_main_thread(move || {
                    let _ = win.set_size(tauri::PhysicalSize::new(pw, ph));
                    let _ = win.set_position(tauri::PhysicalPosition::new(px, py));
                    crate::on_demand_windows::resume_now(&win);
                    let _ = win.show();
                    unsafe {
                        use windows::Win32::Foundation::RECT;
                        let _ = win.with_webview(move |wv| {
                            let ctrl = wv.controller();
                            let _ = ctrl.SetIsVisible(true);
                            let _ = ctrl.SetBounds(RECT {
                                left: 0,
                                top: 0,
                                right: pw as i32,
                                bottom: ph as i32,
                            });
                            let _ = ctrl.NotifyParentWindowPositionChanged();
                        });
                    }
                });
            }
            let _ = app.emit("nuvoraos-pet-perch", "perched");
            perched_hwnd = key;
            perched_since = Instant::now();
        }
    }

    if perched_hwnd != 0 {
        hide(&app);
    }
    PET_PERCH_RUNNING.store(false, Ordering::SeqCst);
}

/// Where the pet window must sit so the sprite's feet rest on the window's top
/// edge. The sprite is centred in a 150x170 logical window and its feet land at
/// about 62% of the height, so the window is lifted by that much.
#[cfg(nuvoraos_windows)]
fn perch_position(app: &AppHandle, rect: &windows::Win32::Foundation::RECT) -> (i32, i32) {
    let scale = app
        .get_webview_window("pet")
        .and_then(|win| win.scale_factor().ok())
        .unwrap_or(1.0);
    let w = (150.0 * scale).round() as i32;
    let h = (170.0 * scale).round() as i32;
    let feet = (h as f32 * 0.62) as i32;
    let x = (rect.left + rect.right) / 2 - w / 2;
    let y = rect.top - feet + 2;
    (x, y)
}


#[derive(serde::Serialize, Clone)]
pub struct ProcessInfo {
    pub pid: u32,
    pub name: String,
    pub exe_path: Option<String>,
    pub memory_kb: u64,
}

#[cfg(nuvoraos_windows)]
const PROTECTED_PROCESS_NAMES: &[&str] = &[
    "system",
    "system idle process",
    "registry",
    "csrss.exe",
    "wininit.exe",
    "winlogon.exe",
    "services.exe",
    "lsass.exe",
    "smss.exe",
    "explorer.exe",
    "dwm.exe",
    "nuvoraos.exe",
];

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn get_running_processes() -> Result<Vec<ProcessInfo>, String> {
    unsafe {
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
        };
        use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
        use windows::Win32::System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        };

        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).map_err(|e| e.to_string())?;
        let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut results = Vec::new();

        if Process32FirstW(snapshot, &mut entry).is_ok() {
            loop {
                let name = String::from_utf16_lossy(&entry.szExeFile)
                    .trim_end_matches('\0')
                    .to_string();
                let pid = entry.th32ProcessID;

                if pid != 0 && !name.is_empty() && !PROTECTED_PROCESS_NAMES.contains(&name.to_lowercase().as_str()) {
                    let mut exe_path = None;
                    let mut memory_kb = 0u64;
                    if let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                        let mut buf = [0u16; 512];
                        let mut size = buf.len() as u32;
                        if QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, windows::core::PWSTR(buf.as_mut_ptr()), &mut size).is_ok() {
                            exe_path = Some(String::from_utf16_lossy(&buf[..size as usize]));
                        }
                        let mut counters = PROCESS_MEMORY_COUNTERS { cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32, ..Default::default() };
                        if GetProcessMemoryInfo(handle, &mut counters, counters.cb).is_ok() {
                            memory_kb = (counters.WorkingSetSize as u64) / 1024;
                        }
                        let _ = CloseHandle(handle);
                    }
                    results.push(ProcessInfo { pid, name, exe_path, memory_kb });
                }

                if Process32NextW(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snapshot);

        results.sort_by_key(|entry| std::cmp::Reverse(entry.memory_kb));
        Ok(results)
    }
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn kill_process(pid: u32, _name: Option<String>) -> Result<(), String> {
    unsafe {
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, TerminateProcess,
            PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
        };

        // Resolve the real image name from the PID instead of trusting the client-supplied name
        let query_handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
            .map_err(|e| format!("Cannot inspect process {}: {}", pid, e))?;

        let mut buf = [0u16; 520];
        let mut len = buf.len() as u32;
        let res = QueryFullProcessImageNameW(query_handle, PROCESS_NAME_WIN32, windows::core::PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = CloseHandle(query_handle);

        // Fail closed: a process whose identity can't be verified is never terminated
        res.map_err(|e| format!("Cannot verify process {}: {}", pid, e))?;

        let full_path = String::from_utf16_lossy(&buf[..len as usize]);
        let exe_name = std::path::Path::new(&full_path)
            .file_name()
            .map(|n| n.to_string_lossy().to_lowercase())
            .unwrap_or_default();

        if exe_name.is_empty() || PROTECTED_PROCESS_NAMES.contains(&exe_name.as_str()) {
            return Err(format!("Refusing to end protected process: {}", exe_name));
        }

        let term_handle = OpenProcess(PROCESS_TERMINATE, false, pid)
            .map_err(|e| format!("Cannot open process {} for termination: {}", pid, e))?;
        let result = TerminateProcess(term_handle, 1).map_err(|e| e.to_string());
        let _ = CloseHandle(term_handle);
        result
    }
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn get_network_speed() -> Result<(u64, u64), String> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static LAST_BYTES_SENT: AtomicU64 = AtomicU64::new(0);
    static LAST_BYTES_RECV: AtomicU64 = AtomicU64::new(0);
    static LAST_CHECK: AtomicU64 = AtomicU64::new(0);

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;

    let last_check = LAST_CHECK.load(Ordering::Relaxed);
    let elapsed = if last_check > 0 { now.saturating_sub(last_check).max(1) } else { 1000 };

    let (mut total_in, mut total_out) = (0u64, 0u64);
    unsafe {
        let mut table_ptr: *mut windows::Win32::NetworkManagement::IpHelper::MIB_IF_TABLE2 = std::ptr::null_mut();
        let ret = windows::Win32::NetworkManagement::IpHelper::GetIfTable2(&mut table_ptr);
        if ret.is_ok() && !table_ptr.is_null() {
            let table = &*table_ptr;
            let num_entries = table.NumEntries;
            let rows = table.Table.as_ptr();
            for i in 0..num_entries as usize {
                let row = &*rows.add(i);
                total_in += row.InOctets;
                total_out += row.OutOctets;
            }
            windows::Win32::NetworkManagement::IpHelper::FreeMibTable(table_ptr as *const _);
        }
    }

    let prev_sent = LAST_BYTES_SENT.swap(total_out, Ordering::Relaxed);
    let prev_recv = LAST_BYTES_RECV.swap(total_in, Ordering::Relaxed);
    LAST_CHECK.store(now, Ordering::Relaxed);

    if last_check == 0 {
        return Ok((0, 0));
    }

    let sent_per_sec = if total_out > prev_sent { ((total_out - prev_sent) * 1000) / elapsed } else { 0 };
    let recv_per_sec = if total_in > prev_recv { ((total_in - prev_recv) * 1000) / elapsed } else { 0 };

    Ok((sent_per_sec, recv_per_sec))
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn get_windows_accent_color() -> Option<String> {
    unsafe {
        use windows::Win32::System::Registry::{RegOpenKeyExW, RegQueryValueExW, RegCloseKey, HKEY_CURRENT_USER, KEY_READ, REG_BINARY, REG_DWORD};
        
        // 1. Try reading AccentPalette from Explorer\Accent for the true system accent color
        let subkey = windows::core::w!("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Accent");
        let mut hkey = windows::Win32::System::Registry::HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, subkey, Some(0), KEY_READ, &mut hkey).is_ok() {
            let mut value_type = REG_BINARY;
            let mut palette = [0u8; 32];
            let mut value_size = 32u32;
            let val_name = windows::core::w!("AccentPalette");
            if RegQueryValueExW(
                hkey,
                val_name,
                None,
                Some(&mut value_type),
                Some(palette.as_mut_ptr()),
                Some(&mut value_size)
            ).is_ok() {
                let _ = RegCloseKey(hkey);
                if value_size >= 15 {
                    // bytes 12, 13, 14 are R, G, B of the active accent color
                    let r = palette[12];
                    let g = palette[13];
                    let b = palette[14];
                    return Some(format!("#{:02x}{:02x}{:02x}", r, g, b));
                }
            } else {
                let _ = RegCloseKey(hkey);
            }
        }

        // 2. Fallback to DWM\AccentColor
        let subkey = windows::core::w!("Software\\Microsoft\\Windows\\DWM");
        let mut hkey = windows::Win32::System::Registry::HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, subkey, Some(0), KEY_READ, &mut hkey).is_ok() {
            let mut value_type = REG_DWORD;
            let mut color_val = 0u32;
            let mut value_size = std::mem::size_of::<u32>() as u32;
            let val_name = windows::core::w!("AccentColor");
            if RegQueryValueExW(
                hkey,
                val_name,
                None,
                Some(&mut value_type),
                Some(&mut color_val as *mut u32 as *mut u8),
                Some(&mut value_size)
            ).is_ok() {
                let _ = RegCloseKey(hkey);
                // color_val is AABBGGRR (ABGR format)
                let r = (color_val & 0xff) as u8;
                let g = ((color_val >> 8) & 0xff) as u8;
                let b = ((color_val >> 16) & 0xff) as u8;
                return Some(format!("#{:02x}{:02x}{:02x}", r, g, b));
            }
            let _ = RegCloseKey(hkey);
        }
    }
    None
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn get_system_accent_color() -> Result<String, String> {
    // Try reading registry first for exact Windows accent color
    if let Some(color) = get_windows_accent_color() {
        return Ok(color);
    }

    // Fallback to DwmGetColorizationColor
    unsafe {
        let mut color = 0u32;
        let mut opaque = windows::core::BOOL(0);
        if windows::Win32::Graphics::Dwm::DwmGetColorizationColor(&mut color, &mut opaque).is_ok() {
            let r = ((color >> 16) & 0xff) as u8;
            let g = ((color >> 8) & 0xff) as u8;
            let b = (color & 0xff) as u8;
            let hex = format!("#{:02x}{:02x}{:02x}", r, g, b);
            Ok(hex)
        } else {
            Err("Failed to query colorization color".into())
        }
    }
}

#[tauri::command]
pub fn export_settings(app: AppHandle) -> Result<String, String> {
    let path = app.path().app_config_dir().map_err(|e| e.to_string())?.join("settings.json");
    if let Ok(raw) = std::fs::read_to_string(&path) {
        // Export a clean document even if the stored file has a BOM: the BOM
        // made `from_str` fail, so a hand-edited file could not be exported.
        let content = raw.strip_prefix('\u{feff}').unwrap_or(&raw).to_string();
        // Validate it's valid JSON before returning
        let _settings: HashMap<String, serde_json::Value> =
            serde_json::from_str(&content).map_err(|e| format!("Invalid settings file: {}", e))?;
        Ok(content)
    } else {
        Err("No settings file found".into())
    }
}

/// Opens native save dialog in Rust and exports settings directly to the chosen path
#[tauri::command]
pub async fn export_settings_dialog(app: AppHandle) -> Result<bool, String> {
    let settings_json = export_settings(app.clone())?;

    let file_path = app
        .dialog()
        .file()
        .set_title("Export NuvoraOS Settings")
        .set_file_name("nuvoraos-settings.json")
        .add_filter("JSON", &["json"])
        .blocking_save_file();

    if let Some(path) = file_path {
        let path_buf = path.into_path().map_err(|e| e.to_string())?;
        std::fs::write(&path_buf, settings_json).map_err(|e| format!("Failed to write settings: {}", e))?;
        Ok(true)
    } else {
        Ok(false) // User cancelled dialog
    }
}

/// Opens native file picker in Rust, validates content, and imports settings
#[tauri::command]
pub async fn import_settings_dialog(app: AppHandle) -> Result<bool, String> {
    const MAX_SETTINGS_SIZE_BYTES: u64 = 2 * 1024 * 1024; // 2 MB limit

    let file_path = app
        .dialog()
        .file()
        .set_title("Import NuvoraOS Settings")
        .add_filter("JSON", &["json"])
        .blocking_pick_file();

    if let Some(path) = file_path {
        let path_buf = path.into_path().map_err(|e| e.to_string())?;

        let metadata = std::fs::metadata(&path_buf).map_err(|e| e.to_string())?;
        if metadata.len() > MAX_SETTINGS_SIZE_BYTES {
            return Err("Settings file is too large (maximum 2MB allowed)".into());
        }

        let content = std::fs::read_to_string(&path_buf).map_err(|e| format!("Failed to read file: {}", e))?;
        import_settings(app, content)?;
        Ok(true)
    } else {
        Ok(false) // User cancelled dialog
    }
}

#[tauri::command]
pub fn import_settings(app: AppHandle, settings: String) -> Result<(), String> {
    // A profile saved by Notepad / an editor with a BOM would otherwise be
    // rejected as invalid JSON.
    let settings = settings.strip_prefix('\u{feff}').unwrap_or(&settings);
    let imported: HashMap<String, serde_json::Value> =
        serde_json::from_str(settings).map_err(|e| format!("Invalid JSON: {}", e))?;

    let path = app.path().app_config_dir().map_err(|e| e.to_string())?.join("settings.json");
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let content = serde_json::to_string_pretty(&imported).map_err(|e| e.to_string())?;
    {
        let _guard = lock_settings();
        write_settings_atomic(&path, &content).map_err(|e| e.to_string())?;
    }

    crate::utils::replace_settings_cache(imported.clone());

    // Broadcast changes for every imported key so all windows re-sync
    for (key, value) in &imported {
        let _ = app.emit("settings-changed", serde_json::json!({ "key": key, "value": value }));
    }

    if imported.contains_key("nuvoraos-scale") {
        re_register_appbars(&app, &imported);
    }

    Ok(())
}

#[cfg(nuvoraos_windows)]
pub fn setup_settings_watcher(app: AppHandle) {
    use tauri::Manager;

    let config_dir = match app.path().app_config_dir() {
        Ok(p) => p,
        Err(_) => return,
    };
    let settings_path = config_dir.join("settings.json");

    std::thread::spawn(move || {
        use windows::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
        use windows::Win32::Storage::FileSystem::{
            CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_LIST_DIRECTORY,
            FILE_NOTIFY_CHANGE_FILE_NAME, FILE_NOTIFY_CHANGE_LAST_WRITE,
            FILE_NOTIFY_CHANGE_SIZE, OPEN_EXISTING, ReadDirectoryChangesW,
        };

        unsafe {
            let dir_path: Vec<u16> = config_dir.to_string_lossy()
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();

            let dir_handle = match CreateFileW(
                windows::core::PCWSTR(dir_path.as_ptr()),
                FILE_LIST_DIRECTORY.0,
                windows::Win32::Storage::FileSystem::FILE_SHARE_READ
                    | windows::Win32::Storage::FileSystem::FILE_SHARE_WRITE
                    | windows::Win32::Storage::FileSystem::FILE_SHARE_DELETE,
                None,
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS,
                None,
            ) {
                Ok(h) if h != INVALID_HANDLE_VALUE => h,
                _ => return,
            };

            let mut notify_buffer = [0u32; 1024];
            let mut bytes_returned = 0u32;

            loop {
                // A synchronous read blocks this dedicated thread until the
                // directory changes. The previous version passed an OVERLAPPED
                // structure on a handle that was not opened with
                // FILE_FLAG_OVERLAPPED: the call stayed synchronous and then
                // waited forever on an event that never gets signalled, so the
                // watcher stopped after the first notification.
                let watched = ReadDirectoryChangesW(
                    dir_handle,
                    notify_buffer.as_mut_ptr() as *mut _,
                    std::mem::size_of_val(&notify_buffer) as u32,
                    false,
                    FILE_NOTIFY_CHANGE_LAST_WRITE
                        | FILE_NOTIFY_CHANGE_FILE_NAME
                        | FILE_NOTIFY_CHANGE_SIZE,
                    Some(&mut bytes_returned),
                    None,
                    None,
                );

                if watched.is_err() {
                    break;
                }

                std::thread::sleep(std::time::Duration::from_millis(200));

                if let Some(new_settings) = crate::utils::read_settings_map(&settings_path) {
                    // Collect diffs while holding the lock, then drop before emitting.
                    // A poisoned lock must not kill the watcher thread: recover it.
                    let (changed, removed) = {
                        let mut cache = crate::state::SETTINGS_CACHE
                            .get_or_init(|| std::sync::Mutex::new(HashMap::new()))
                            .lock()
                            .unwrap_or_else(|poisoned| poisoned.into_inner());

                        let mut changed = Vec::new();
                        for (key, value) in &new_settings {
                            if cache.get(key) != Some(value) {
                                changed.push((key.clone(), value.clone()));
                            }
                        }

                        let removed: Vec<String> = cache.keys()
                            .filter(|k| !new_settings.contains_key(*k))
                            .cloned()
                            .collect();

                        *cache = new_settings.clone();
                        (changed, removed)
                    };
                    // Lock dropped - safe to emit without blocking save_setting
                    for (key, value) in &changed {
                        let _ = app.emit(
                            "settings-external-changed",
                            serde_json::json!({ "key": key, "value": value }),
                        );
                    }
                    for key in removed {
                        let _ = app.emit(
                            "settings-external-changed",
                            serde_json::json!({ "key": key, "value": null }),
                        );
                    }
                }
            }

            let _ = CloseHandle(dir_handle);
        }
    });
}

#[cfg(all(test, nuvoraos_windows))]
mod pwa_icon_tests {
    use super::*;

    #[test]
    fn aumid_detection() {
        assert!(is_aumid_path("4DF9E0F8.Netflix_mcm4njqhnhss8!Netflix.App"));
        assert!(is_aumid_path("Microsoft.VisualStudioCode"));
        assert!(is_aumid_path("shell:AppsFolder\\4DF9E0F8.Netflix_mcm4njqhnhss8!Netflix.App"));
        assert!(!is_aumid_path("C:\\Windows\\explorer.exe"));
        assert!(!is_aumid_path("msedge.exe"));
        assert!(!is_aumid_path(""));
    }

    #[test]
    fn command_line_arg_parsing() {
        let args = "--profile-directory=\"Profile 1\" --app-id=abcdef --ip-aumid=Package_Pub!App";
        assert_eq!(extract_arg(args, "--app-id="), Some("abcdef".into()));
        assert_eq!(extract_arg(args, "--profile-directory="), Some("Profile 1".into()));
        assert_eq!(extract_arg(args, "--ip-aumid="), Some("Package_Pub!App".into()));
        assert_eq!(extract_arg(args, "--missing="), None);
        assert_eq!(extract_arg("shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App", "shell:AppsFolder\\"), Some("Microsoft.WindowsCalculator_8wekyb3d8bbwe!App".into()));
    }

    #[test]
    fn package_family_from_paths() {
        assert_eq!(
            package_family_from_windows_apps_path("C:\\Program Files\\WindowsApps\\5319275A.WhatsAppDesktop_2.2634.101.0_x64__cv1g1gvanyjgm\\WhatsApp.Root.exe").as_deref(),
            Some("5319275A.WhatsAppDesktop_cv1g1gvanyjgm")
        );
        assert_eq!(package_family_from_windows_apps_path("C:\\Windows\\explorer.exe"), None);
        assert_eq!(package_family_from_windows_apps_path("C:\\Program Files\\App\\app.exe"), None);
    }

    #[test]
    fn browser_web_app_ids_from_aumids() {
        assert_eq!(browser_web_app_id_from_aumid("Chrome.edhbnieanoeijlkpgkminebadpibapgm").as_deref(), Some("edhbnieanoeijlkpgkminebadpibapgm"));
        assert_eq!(browser_web_app_id_from_aumid("Chrome._crx_edhbnieanoeijlkpgkminebadpibapgm").as_deref(), Some("edhbnieanoeijlkpgkminebadpibapgm"));
        assert_eq!(browser_web_app_id_from_aumid("4DF9E0F8.Netflix_mcm4njqhnhss8!Netflix.App"), None);
        assert_eq!(browser_web_app_id_from_aumid("MSEdge"), None);
    }

    #[test]
    fn browser_pwa_aumid_detection() {
        assert!(is_browser_pwa_aumid("Chrome.edhbnieanoeijlkpgkminebadpibapgm"));
        assert!(is_browser_pwa_aumid("Brave._crx_edhbnieanoeijlkpgkminebadpibapgm"));
        assert!(is_browser_pwa_aumid("Brave._crx_agimnkijcamfeangaknmldooml"));
        assert!(is_browser_pwa_aumid("4DF9E0F8.Netflix_mcm4njqhnhss8!Netflix.App"));
        assert!(!is_browser_pwa_aumid("MSEdge"));
        assert!(!is_browser_pwa_aumid("Chrome"));
        assert!(!is_browser_pwa_aumid("Brave"));
    }

    #[test]
    fn image_size_scoring_prefers_larger_dimensions() {
        use std::path::Path;
        assert!(image_size_score(Path::new("C:\\x\\Icons\\256.png")) > image_size_score(Path::new("C:\\x\\Icons\\64.png")));
        assert!(image_size_score(Path::new("C:\\x\\512x512.png")) > image_size_score(Path::new("C:\\x\\192x192.png")));
        assert_eq!(image_size_score(Path::new("C:\\x\\icon.png")), 0);
    }

#[cfg(nuvoraos_windows)]
    #[test]
    fn pwa_shortcut_matching() {
        let app = AppInfo {
            name: "YouTube".into(),
            path: "C:\\Users\\x\\Start Menu\\Programs\\YouTube.lnk".into(),
            icon: None,
            is_running: false,
            hwnd: None,
            executable: Some("brave.exe".into()),
            all_hwnds: None,
            args: None,
        };
        assert!(is_pwa_shortcut_for(&app, "youtube", "brave.exe"));
        assert!(is_pwa_shortcut_for(&app, "YouTube", "BRAVE.EXE"));
        assert!(!is_pwa_shortcut_for(&app, "YouTube", "msedge.exe"));
        assert!(!is_pwa_shortcut_for(&app, "YouTube Music", "brave.exe"));
    }

#[cfg(nuvoraos_windows)]
    #[test]
    fn pwa_launch_target_resolution() {
        // Non-browser paths and missing titles don't resolve.
        assert_eq!(pwa_launch_target("C:\\Windows\\notepad.exe", Some("Notepad")), None);
        assert_eq!(pwa_launch_target("C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe", None), None);
        assert_eq!(pwa_launch_target("C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe", Some("   ")), None);

        // With the cache filled, a running PWA resolves to its shortcut, a same-titled app in another browser doesn't.
        let _ = INSTALLED_APPS_CACHE.set(std::sync::Mutex::new(vec![
            AppInfo {
                name: "YouTube".into(),
                path: "C:\\Start Menu\\YouTube.lnk".into(),
                icon: None,
                is_running: false,
                hwnd: None,
                executable: Some("brave.exe".into()),
                all_hwnds: None,
                args: None,
            },
            AppInfo {
                name: "Netflix".into(),
                path: "C:\\Start Menu\\Netflix.lnk".into(),
                icon: None,
                is_running: false,
                hwnd: None,
                executable: Some("msedge.exe".into()),
                all_hwnds: None,
                args: None,
            },
        ]));
        assert_eq!(
            pwa_launch_target("C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe", Some("YouTube")),
            Some("C:\\Start Menu\\YouTube.lnk".into())
        );
        assert_eq!(
            pwa_launch_target("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", Some("YouTube")),
            None
        );
        assert_eq!(
            pwa_launch_target("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", Some("Netflix")),
            Some("C:\\Start Menu\\Netflix.lnk".into())
        );
    }
}

#[tauri::command]
pub fn setup_shelf_drop(app: AppHandle) {
    let first = app.clone();
    let _ = app.run_on_main_thread(move || crate::shelf::setup(&first));
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(tokio::time::Duration::from_millis(1500)).await;
        let late = app.clone();
        let _ = app.run_on_main_thread(move || crate::shelf::setup(&late));
    });
}

#[tauri::command]
pub async fn shelf_thumbnail(path: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let decoded = shelf_image_thumbnail(&path);
        // Windows can additionally ask the shell for a thumbnail of any file
        // type; on Linux only real images have a preview.
        #[cfg(nuvoraos_windows)]
        {
            decoded.or_else(|| shelf_shell_thumbnail(&path))
        }
        #[cfg(not(nuvoraos_windows))]
        {
            decoded
        }
    })
    .await
    .ok()
    .flatten()
}

#[cfg(nuvoraos_windows)]
fn shelf_shell_thumbnail(path: &str) -> Option<String> {
    use windows::Win32::Foundation::SIZE;
    use windows::Win32::UI::Shell::{IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF, SIIGBF_BIGGERSIZEOK, SIIGBF_THUMBNAILONLY};

    unsafe {
        let _com = ComGuard::init_mta();
        let factory: IShellItemImageFactory = SHCreateItemFromParsingName(&windows::core::HSTRING::from(path), None).ok()?;
        let hbitmap = factory
            .GetImage(SIZE { cx: 256, cy: 256 }, SIIGBF(SIIGBF_THUMBNAILONLY.0 | SIIGBF_BIGGERSIZEOK.0))
            .ok()?;
        if hbitmap.0.is_null() {
            return None;
        }
        let result = hbitmap_to_base64(hbitmap);
        let _ = windows::Win32::Graphics::Gdi::DeleteObject(hbitmap.into());
        result
    }
}

fn shelf_image_thumbnail(path: &str) -> Option<String> {
    use base64::Engine;

    let p = std::path::Path::new(path);
    let ext = p.extension()?.to_str()?.to_ascii_lowercase();
    if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "ico" | "tif" | "tiff") {
        return None;
    }
    let meta = std::fs::metadata(p).ok()?;
    if !meta.is_file() || meta.len() > 32 * 1024 * 1024 {
        return None;
    }

    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(256 * 1024 * 1024);
    let mut reader = image::ImageReader::open(p).ok()?.with_guessed_format().ok()?;
    reader.limits(limits);
    let thumb = reader.decode().ok()?.thumbnail(256, 256);
    let mut png_bytes: Vec<u8> = Vec::new();
    thumb.write_to(&mut std::io::Cursor::new(&mut png_bytes), image::ImageFormat::Png).ok()?;
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&png_bytes)))
}

#[tauri::command]
pub fn get_media_info() -> Option<MediaInfo> {
    crate::services::LAST_MEDIA.lock().ok().and_then(|last| last.clone())
}

#[tauri::command]
pub async fn shelf_text_preview(path: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Read;
        let p = std::path::Path::new(&path);
        let ext = p.extension()?.to_str()?.to_ascii_lowercase();
        if !matches!(
            ext.as_str(),
            "txt" | "md" | "markdown" | "log" | "json" | "csv" | "tsv" | "xml" | "yaml" | "yml" | "toml" | "ini" | "cfg" | "conf"
                | "html" | "htm" | "css" | "js" | "jsx" | "ts" | "tsx" | "rs" | "py" | "go" | "java" | "c" | "h" | "cpp" | "cs"
                | "sh" | "ps1" | "bat" | "sql" | "rtf"
        ) {
            return None;
        }
        let mut buf = vec![0u8; 1024];
        let n = std::fs::File::open(p).ok()?.read(&mut buf).ok()?;
        if n == 0 || buf[..n].contains(&0) {
            return None;
        }
        let text = String::from_utf8_lossy(&buf[..n]);
        let preview: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).take(8).collect();
        if preview.is_empty() { None } else { Some(preview.join("
").chars().take(160).collect()) }
    })
    .await
    .ok()
    .flatten()
}

#[tauri::command]
pub async fn shelf_open(path: String) -> Result<(), String> {
    tauri_plugin_opener::open_path(&path, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn shelf_prune(paths: Vec<String>) -> Vec<String> {
    paths.into_iter().filter(|p| std::path::Path::new(p).exists()).collect()
}

#[tauri::command]
pub fn shelf_drag_icon() -> Option<String> {
    use base64::Engine;

    let page = image::Rgba([246, 246, 246, 255]);
    let fold = image::Rgba([198, 198, 198, 255]);
    let line = image::Rgba([152, 152, 152, 255]);
    let mut img = image::RgbaImage::from_pixel(64, 64, image::Rgba([0, 0, 0, 0]));
    for y in 6..58u32 {
        for x in 14..50u32 {
            let in_fold = x >= 38 && y <= 18 && (x - 38) + (y - 6) >= 12;
            img.put_pixel(x, y, if in_fold { fold } else { page });
        }
    }
    for (i, y) in [22u32, 30, 38, 46].into_iter().enumerate() {
        let end = if i == 3 { 36 } else { 42 };
        for x in 20..end {
            img.put_pixel(x, y, line);
        }
    }
    let mut png_bytes: Vec<u8> = Vec::new();
    img.write_to(&mut std::io::Cursor::new(&mut png_bytes), image::ImageFormat::Png).ok()?;
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&png_bytes)))
}

#[tauri::command]
pub fn shelf_text_file(text: String) -> Option<String> {
    let name: String = text
        .trim()
        .chars()
        .take(24)
        .map(|c| if c.is_alphanumeric() || c == ' ' || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let name = if name.trim().is_empty() { "note".to_string() } else { name.trim().to_string() };
    let dir = std::env::temp_dir().join("nuvoraos-shelf");
    std::fs::create_dir_all(&dir).ok()?;
    let path = dir.join(format!("{name}.txt"));
    std::fs::write(&path, text).ok()?;
    Some(path.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn shelf_file_info(paths: Vec<String>) -> crate::shelf_convert::ShelfFileInfo {
    tauri::async_runtime::spawn_blocking(move || crate::shelf_convert::inspect_files(&paths))
        .await
        .unwrap_or(crate::shelf_convert::ShelfFileInfo {
            total_bytes: 0,
            count: 0,
            primary_ext: String::new(),
            has_alpha: false,
        })
}

#[tauri::command]
pub async fn shelf_convert(
    req: crate::shelf_convert::ConvertRequest,
) -> Result<Vec<crate::shelf_convert::ConvertedFile>, String> {
    tauri::async_runtime::spawn_blocking(move || crate::shelf_convert::convert_files(&req))
        .await
        .map_err(|e| format!("Conversion task failed: {e}"))?
}

#[tauri::command]
pub async fn shelf_save_converted(
    temp_path: String,
    source_path: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::shelf_convert::save_converted_next_to_source(&temp_path, &source_path)
    })
    .await
    .map_err(|e| format!("Save task failed: {e}"))?
}

#[tauri::command]
pub fn shelf_cleanup_temp(paths: Vec<String>) {
    crate::shelf_convert::cleanup_temp_paths(&paths);
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub fn pointer_over_notch(window: Window) -> bool {
    let label = window.label().to_string();
    let mut pt = windows::Win32::Foundation::POINT::default();
    if unsafe { windows::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut pt) }.is_err() {
        return false;
    }
    let Some((win_pos, _)) = main_window_rects().lock().ok().and_then(|m| m.get(&label).copied()) else { return false };
    let Some(r) = notch_rects().lock().ok().and_then(|m| m.get(&label).copied()) else { return false };
    let scale = window.scale_factor().unwrap_or(1.0);
    let left = win_pos.x + (r.x as f64 * scale) as i32;
    let right = left + (r.width as f64 * scale) as i32;
    let top = win_pos.y + (r.y as f64 * scale) as i32;
    let bottom = top + (r.height as f64 * scale) as i32;
    pt.x >= left && pt.x <= right && pt.y >= top && pt.y <= bottom
}

#[cfg(nuvoraos_windows)]
#[tauri::command]
pub async fn focus_agent_window(window: u64) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::Input::KeyboardAndMouse::{keybd_event, KEYEVENTF_KEYUP, VK_MENU};
    use windows::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, GetForegroundWindow, GetWindowThreadProcessId, IsIconic, IsWindow, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOW,
    };
    unsafe {
        let hwnd = HWND(window as usize as *mut _);
        if !IsWindow(Some(hwnd)).as_bool() {
            return;
        }
        let _ = ShowWindow(hwnd, if IsIconic(hwnd).as_bool() { SW_RESTORE } else { SW_SHOW });
        if !crate::game_compat::active() {
            keybd_event(VK_MENU.0 as u8, 0, Default::default(), 0);
            keybd_event(VK_MENU.0 as u8, 0, KEYEVENTF_KEYUP, 0);
        }
        let foreground = GetWindowThreadProcessId(GetForegroundWindow(), None);
        let current = GetCurrentThreadId();
        let attached = foreground != 0 && foreground != current && AttachThreadInput(current, foreground, true).as_bool();
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        if attached {
            let _ = AttachThreadInput(current, foreground, false);
        }
    }
}

#[tauri::command]
pub fn agent_answer(id: u64, allow: bool) {
    crate::agent_api::answer(id, allow);
}

const AGENT_SOUND_STATES: [&str; 3] = ["needs_input", "done", "error"];

fn agent_sound_files(state: &str) -> Vec<std::path::PathBuf> {
    let Some(dir) = crate::agent_api::data_dir().map(|d| d.join("sounds")) else { return Vec::new() };
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.file_stem().and_then(|s| s.to_str()) == Some(state))
        .collect()
}

#[tauri::command]
pub async fn pick_agent_sound(app: AppHandle, state: String) -> Result<bool, String> {
    const MAX_SOUND_BYTES: u64 = 3 * 1024 * 1024;
    if !AGENT_SOUND_STATES.contains(&state.as_str()) {
        return Err("Unknown state".into());
    }
    let Some(path) = app
        .dialog()
        .file()
        .set_title("Choose a sound")
        .add_filter("Audio", &["mp3", "wav", "ogg", "m4a"])
        .blocking_pick_file()
    else {
        return Ok(false);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > MAX_SOUND_BYTES {
        return Err("Sound is too large (maximum 3MB)".into());
    }
    let ext = path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).unwrap_or_default();
    if !["mp3", "wav", "ogg", "m4a"].contains(&ext.as_str()) {
        return Err("Unsupported file type".into());
    }
    let dir = crate::agent_api::data_dir().ok_or("No data folder")?.join("sounds");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    for old in agent_sound_files(&state) {
        let _ = std::fs::remove_file(old);
    }
    std::fs::copy(&path, dir.join(format!("{state}.{ext}"))).map_err(|e| e.to_string())?;
    let _ = app.emit("agent-sound-changed", ());
    Ok(true)
}

#[tauri::command]
pub async fn reset_agent_sound(app: AppHandle, state: String) {
    for old in agent_sound_files(&state) {
        let _ = std::fs::remove_file(old);
    }
    let _ = app.emit("agent-sound-changed", ());
}

#[tauri::command]
pub async fn agent_sound_data(state: String) -> Option<String> {
    use base64::Engine;
    let path = agent_sound_files(&state).into_iter().next()?;
    let mime = match path.extension()?.to_str()? {
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "m4a" => "audio/mp4",
        _ => return None,
    };
    let bytes = std::fs::read(path).ok()?;
    Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

#[tauri::command]
pub async fn agent_sound_custom() -> Vec<String> {
    AGENT_SOUND_STATES.iter().filter(|s| !agent_sound_files(s).is_empty()).map(|s| s.to_string()).collect()
}

/// Service and user names for the keychain entry that holds the verified
/// licence records. They live in the OS keychain (Credential Manager on
/// Windows, Secret Service on Linux) instead of the web view's localStorage,
/// so the entitlements cannot be hand-written from the page console.
const LICENSE_KEYRING_SERVICE: &str = "com.fruyorsan.nuvoraos.licenses";
const LICENSE_KEYRING_USER: &str = "verified";

fn fnv1a_hex(input: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in input.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

fn device_host() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "NuvoraOS".to_string())
}

/// Label for the activation list in the Polar dashboard. It identifies the
/// machine without sending its name: the hostname is hashed, and the first eight
/// hex characters are enough to tell two of your machines apart.
fn device_label() -> String {
    let host = fnv1a_hex(&device_host());
    format!("Desktop-{} · {}", &host[..8], std::env::consts::OS)
}

/// Stable, non-reversible hash of this machine and user. Polar stores it as an
/// activation condition and checks it on every later validation, so a licence
/// record copied to another machine (or to another user profile) is rejected.
pub(crate) fn device_conditions() -> serde_json::Value {
    let user = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_default();
    let seed = format!("{}|{}|{}", device_host(), user, std::env::consts::OS);
    serde_json::json!({ "device": fnv1a_hex(&seed) })
}

fn license_fallback_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join("licenses.json"))
}

/// Reads the signed-in user's verified licence records. The keychain is the
/// source of truth, but a save that could not reach the keychain lands in the
/// file instead — so both are read and the newer copy wins. Without the
/// timestamp a stale keychain entry kept overriding a newer file forever, which
/// looked like "I removed my key and it came back".
static LICENSES_MEM_CACHE: std::sync::OnceLock<std::sync::Mutex<Option<Option<String>>>> =
    std::sync::OnceLock::new();

fn licenses_mem_cache() -> &'static std::sync::Mutex<Option<Option<String>>> {
    LICENSES_MEM_CACHE.get_or_init(|| std::sync::Mutex::new(None))
}

#[tauri::command]
pub fn licenses_load(app: AppHandle) -> Option<String> {
    if let Ok(guard) = licenses_mem_cache().lock() {
        if let Some(cached) = guard.as_ref() {
            return cached.clone();
        }
    }
    let from_keychain = keyring::Entry::new(LICENSE_KEYRING_SERVICE, LICENSE_KEYRING_USER)
        .ok()
        .and_then(|entry| entry.get_password().ok())
        .filter(|value| !value.is_empty());
    let from_file = license_fallback_path(&app)
        .and_then(|path| std::fs::read_to_string(path).ok())
        .filter(|value| !value.is_empty());

    let result = match (&from_keychain, &from_file) {
        (Some(keychain), Some(file)) => {
            if license_stamp(file) > license_stamp(keychain) { Some(file) } else { Some(keychain) }
        }
        (Some(keychain), None) => Some(keychain),
        (None, Some(file)) => Some(file),
        (None, None) => None,
    }
    .map(|chosen| {
        crate::diagnostics::log(if from_file.as_ref() == Some(chosen) {
            "licences: loaded from fallback file"
        } else {
            "licences: loaded from keychain"
        });
        license_body(chosen)
    });

    if let Ok(mut guard) = licenses_mem_cache().lock() {
        *guard = Some(result.clone());
    }
    result
}

/// When the record was written, in milliseconds. Records saved before this
/// timestamp existed have no wrapper and count as the oldest possible copy.
fn license_stamp(raw: &str) -> u64 {
    serde_json::from_str::<serde_json::Value>(raw)
        .ok()
        .and_then(|value| value.get("savedAt").and_then(|stamp| stamp.as_u64()))
        .unwrap_or(0)
}

fn license_body(raw: &str) -> String {
    serde_json::from_str::<serde_json::Value>(raw)
        .ok()
        .and_then(|value| {
            value
                .get("data")
                .and_then(|data| data.as_str())
                .map(str::to_string)
        })
        .unwrap_or_else(|| raw.to_string())
}

#[tauri::command]
pub fn licenses_save(app: AppHandle, data: String) -> Result<(), String> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0);
    let blob = serde_json::json!({ "savedAt": stamp, "data": &data }).to_string();
    if let Ok(entry) = keyring::Entry::new(LICENSE_KEYRING_SERVICE, LICENSE_KEYRING_USER) {
        if entry.set_password(&blob).is_ok() {
            crate::diagnostics::log("licences: saved to keychain");
            // Keep the fallback in step so a machine that later loses its
            // keychain does not resurrect a stale record.
            if let Some(path) = license_fallback_path(&app) {
                let _ = std::fs::remove_file(path);
            }
            if let Ok(mut guard) = licenses_mem_cache().lock() {
                *guard = Some(Some(data));
            }
            return Ok(());
        }
    }
    let path = license_fallback_path(&app).ok_or_else(|| "no-config-dir".to_string())?;
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(&path, blob).map_err(|error| error.to_string())?;
    if let Ok(mut guard) = licenses_mem_cache().lock() {
        *guard = Some(Some(data));
    }
    crate::diagnostics::log("licences: saved to fallback file (no keychain)");
    Ok(())
}

static POLAR_HTTP_CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();

async fn polar_post(
    endpoint: &str,
    body: serde_json::Value,
    activating: bool,
) -> Result<serde_json::Value, String> {
    let client = if let Some(c) = POLAR_HTTP_CLIENT.get() {
        c
    } else {
        let built = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .map_err(|_| "network".to_string())?;
        let _ = POLAR_HTTP_CLIENT.set(built);
        POLAR_HTTP_CLIENT.get().ok_or_else(|| "network".to_string())?
    };
    let url = format!("https://api.polar.sh/v1/customer-portal/license-keys/{endpoint}");
    let response = client
        .post(url)
        .header("Accept", "application/json")
        // Polar makes a new API version the default on 2027-01-11 and retires
        // 2026-04. An unpinned client silently moves to 2027-01 and can break;
        // pinning keeps license activate/validate on the documented behaviour.
        .header("Polar-Version", "2026-10")
        .json(&body)
        .send()
        .await
        .map_err(|_| "network".to_string())?;
    let status = response.status();
    let text = response.text().await.map_err(|_| "network".to_string())?;
    if status.is_success() {
        return serde_json::from_str::<serde_json::Value>(&text).map_err(|_| "network".to_string());
    }
    if status == reqwest::StatusCode::NOT_FOUND {
        return Err("not_found".to_string());
    }
    if status == reqwest::StatusCode::UNAUTHORIZED {
        // Polar uses 401 for a key it will not accept at all. Same meaning as
        // 404 here, and without this branch it fell through to an error code the
        // frontend has never heard of (polar_error_401).
        return Err("not_found".to_string());
    }
    let detail = serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|value| {
            value
                .get("detail")
                .and_then(|detail| detail.as_str().map(str::to_string))
        })
        .unwrap_or_default()
        .to_lowercase();
    if status == reqwest::StatusCode::FORBIDDEN {
        // Polar answers 403 when the benefit has no activation limit, when the
        // key is expired or no longer active, and when the activation slots
        // are used up — the last one deserves its own message.
        if detail.contains("support activation") {
            return Err("activation_not_supported".to_string());
        }
        if detail.contains("limit") {
            return Err("usage_limit".to_string());
        }
        return Err("not_found".to_string());
    }
    if status == reqwest::StatusCode::BAD_REQUEST
        || status == reqwest::StatusCode::UNPROCESSABLE_ENTITY
        || status == reqwest::StatusCode::CONFLICT
    {
        // Polar answers 422 when a key is out of activations and 400/401 for a
        // request it will not accept. Only activation can run out of slots.
        if detail.contains("activation") || activating {
            return Err("usage_limit".to_string());
        }
        return Err("activation_invalid".to_string());
    }
    if status == reqwest::StatusCode::TOO_MANY_REQUESTS || status.is_server_error() {
        return Err("network".to_string());
    }
    Err(format!("polar_error_{}", status.as_u16()))
}

/// Activates a Polar licence key on this device and returns the activation,
/// which carries the id every later validation has to send.
#[tauri::command]
pub async fn polar_activate_license(
    key: String,
    organization_id: String,
) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({
        "key": key.trim(),
        "organization_id": organization_id,
        "label": device_label(),
        "conditions": device_conditions(),
    });
    match polar_post("activate", body, true).await {
        Ok(value) => Ok(value),
        // The benefit has no activation limit configured in Polar. Fall back to
        // a plain validation and hand back a stable marker instead of an
        // activation id, so the record still only exists after Polar said yes.
        Err(error) if error == "activation_not_supported" => {
            let validate = serde_json::json!({
                "key": key.trim(),
                "organization_id": organization_id,
                "conditions": device_conditions(),
            });
            let mut value = polar_post("validate", validate, false).await?;
            value["id"] = serde_json::Value::String(format!(
                "validate-{}",
                fnv1a_hex(key.trim())
            ));
            Ok(value)
        }
        Err(error) => Err(error),
    }
}

/// Validates a Polar licence key from the desktop app. Polar's customer-portal
/// endpoint is public by design, so no API token has to ship with NuvoraOS.
#[tauri::command]
pub async fn polar_validate_license(
    key: String,
    organization_id: String,
    activation_id: Option<String>,
) -> Result<serde_json::Value, String> {
    let mut body = serde_json::json!({
        "key": key.trim(),
        "organization_id": organization_id,
        "conditions": device_conditions(),
    });
    if let Some(activation) = activation_id.filter(|value| !value.trim().is_empty()) {
        // A "validate-" marker comes from a benefit without activation limits;
        // sending it as an activation id would be rejected by Polar.
        if !activation.starts_with("validate-") {
            body["activation_id"] = serde_json::Value::String(activation);
        }
    }
    polar_post("validate", body, false).await
}

/// Frees the activation slot when the user removes a key, so they can move to
/// another machine without waiting for Polar's dashboard.
#[tauri::command]
pub async fn polar_deactivate_license(
    key: String,
    organization_id: String,
    activation_id: String,
) -> Result<bool, String> {
    let body = serde_json::json!({
        "key": key.trim(),
        "organization_id": organization_id,
        "activation_id": activation_id,
    });
    match polar_post("deactivate", body, false).await {
        Ok(_) => Ok(true),
        // A slot that is already gone is not an error the user has to see.
        Err(error) if error == "not_found" => Ok(false),
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod license_tests {
    /// Records written before the timestamp wrapper existed must keep loading,
    /// otherwise an update would log every existing buyer out of their themes.
    #[test]
    fn legacy_licence_record_still_loads() {
        let legacy = r#"[{"key":"NUVORAOS-AAAA-BBBB-CCCC","activationId":"x"}]"#;
        assert_eq!(super::license_stamp(legacy), 0);
        assert_eq!(super::license_body(legacy), legacy);
    }

    /// A wrapped record exposes its payload, and the stamp is what decides which
    /// copy (keychain or file) is the newer one.
    #[test]
    fn wrapped_licence_record_unwraps_to_its_data() {
        let blob = serde_json::json!({ "savedAt": 42u64, "data": "[]" }).to_string();
        assert_eq!(super::license_stamp(&blob), 42);
        assert_eq!(super::license_body(&blob), "[]");
    }

    /// Polar answers 404 for a key it does not know. This pins the mapping the
    /// frontend relies on, so a made-up key can never look like a real one.
    #[test]
    fn unknown_key_is_not_found() {
        let body = serde_json::json!({
            "key": "NUVORAOS-TEST-ALL-ACCESS",
            "organization_id": "83a9dc1f-acea-444f-b417-ca61aef90c25",
            "label": "probe",
            "conditions": { "device": "probe" },
        });
        let error = tauri::async_runtime::block_on(super::polar_post("activate", body, true))
            .expect_err("a made-up key must not activate");
        assert_eq!(error, "not_found");
    }

    /// The condition hash is stable for the same machine and differs when any
    /// part of the seed changes.
    #[test]
    fn device_hash_is_stable() {
        let first = super::fnv1a_hex("NUVORAOS|user|windows");
        let second = super::fnv1a_hex("NUVORAOS|user|windows");
        let other = super::fnv1a_hex("NUVORAOS|other-user|windows");
        assert_eq!(first, second);
        assert_ne!(first, other);
        assert_eq!(first.len(), 16);
    }
}
