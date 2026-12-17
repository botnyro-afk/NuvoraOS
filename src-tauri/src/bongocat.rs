// Bongo Cat style desktop pet: a small always-on-top cat window that reacts to
// global keyboard and mouse input. Input comes from the existing low-level hooks
// in services.rs, so this module only decides when to show the window and which
// events to forward to it.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager};

pub static ENABLED: AtomicBool = AtomicBool::new(false);

static APP: OnceLock<AppHandle> = OnceLock::new();
/// Physical rect of the cat window: (x, y, width, height).
static PET_RECT: Mutex<Option<(i32, i32, u32, u32)>> = Mutex::new(None);
static LAST_MOVE_MS: AtomicI64 = AtomicI64::new(0);

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

fn setting_on(app: &AppHandle) -> bool {
    crate::utils::get_setting_str(app, "nectar-bongocat-enabled").is_some_and(|v| v == "true")
}

pub fn init(app: &AppHandle) {
    let _ = APP.set(app.clone());
    apply(app);
}

/// Reads the setting and shows or hides the cat window.
pub fn apply(app: &AppHandle) {
    let on = setting_on(app);
    ENABLED.store(on, Ordering::Relaxed);
    let Some(win) = app.get_webview_window("pet") else { return };
    if on {
        let _ = win.on_window_event(|event| {
            if let tauri::WindowEvent::Moved(pos) = event {
                if let Ok(mut rect) = PET_RECT.lock() {
                    if let Some(rect) = rect.as_mut() {
                        rect.0 = pos.x;
                        rect.1 = pos.y;
                    }
                }
            }
        });
        position(&win);
        let _ = win.set_always_on_top(true);
        let _ = win.show();
    } else {
        let _ = win.hide();
    }
}

/// Bottom-right corner of the primary monitor.
fn position(win: &tauri::WebviewWindow) {
    let Ok(Some(monitor)) = win.primary_monitor() else { return };
    let size = win.outer_size().unwrap_or(tauri::PhysicalSize::new(260, 260));
    let msize = monitor.size();
    let mpos = monitor.position();
    let x = mpos.x + msize.width as i32 - size.width as i32 - 24;
    // Leave room for the taskbar so the cat never covers the clock or the tray.
    let y = mpos.y + msize.height as i32 - size.height as i32 - 64;
    let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
    if let Ok(mut rect) = PET_RECT.lock() {
        *rect = Some((x, y, size.width, size.height));
    }
}

fn emit_input(kind: &'static str) {
    if let Some(app) = APP.get() {
        let _ = app.emit_to("pet", "pet-input", kind);
    }
}

/// Called from the keyboard hook for every physical key.
pub fn note_key(down: bool) {
    if down && enabled() {
        emit_input("key");
    }
}

/// Called from the mouse hook for every physical click.
pub fn note_mouse() {
    if enabled() {
        emit_input("mouse");
    }
}

/// Called from the mouse hook while the cursor moves. Throttled, and normalized
/// against the cat window so the frontend can turn the head towards the cursor.
pub fn note_move(x: i32, y: i32) {
    if !enabled() {
        return;
    }
    let now = now_ms();
    if now - LAST_MOVE_MS.load(Ordering::Relaxed) < 50 {
        return;
    }
    LAST_MOVE_MS.store(now, Ordering::Relaxed);
    let Some((wx, wy, w, h)) = PET_RECT.lock().ok().and_then(|rect| *rect) else { return };
    let cx = wx as f64 + w as f64 / 2.0;
    let cy = wy as f64 + h as f64 / 2.0;
    let dx = ((x as f64 - cx) / 420.0).clamp(-1.0, 1.0);
    let dy = ((y as f64 - cy) / 420.0).clamp(-1.0, 1.0);
    if let Some(app) = APP.get() {
        let _ = app.emit_to("pet", "pet-cursor", (dx, dy));
    }
}
