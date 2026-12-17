// Bongo Cat style desktop pet: a small always-on-top cat window that reacts to
// global keyboard and mouse input. Input comes from the existing low-level hooks
// in services.rs, so this module only decides when to show the window and which
// events to forward to it.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use tauri::{AppHandle, Emitter, Manager};

pub static ENABLED: AtomicBool = AtomicBool::new(false);

static APP: OnceLock<AppHandle> = OnceLock::new();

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
