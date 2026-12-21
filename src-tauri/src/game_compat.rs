//! Anti-cheat compatibility mode.
//!
//! Kernel anti-cheat systems flag applications that install machine-wide
//! low-level input hooks, inject synthetic keystrokes, draw always-on-top
//! overlays over a game, or open the game's process with write/priority
//! rights. NuvoraOS needs all of those for its dock (Win+1-9, edge hit-testing,
//! volume/brightness OSD, FPS boost), none of which is useful while a
//! fullscreen game owns the screen.
//!
//! So for the duration of a fullscreen game NuvoraOS goes quiet:
//! * both `WH_KEYBOARD_LL` and `WH_MOUSE_LL` hooks are uninstalled,
//! * synthetic input helpers refuse to send keys,
//! * the fullscreen OSD/banner overlay window is hidden and its listeners
//!   ignore media/brightness changes,
//! * `fps_boost` no longer opens or changes the game's own process.
//!
//! Everything is restored automatically shortly after the game loses
//! fullscreen, with a small hold so alt-tabbing does not thrash the hooks.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};

/// Once the game is gone, wait this long before restoring hooks and input, so
/// a brief alt-tab or focus blip does not churn `SetWindowsHookEx` calls.
const RELEASE_HOLD: Duration = Duration::from_millis(1500);

static ACTIVE: AtomicBool = AtomicBool::new(false);
static RELEASE_SINCE: Mutex<Option<Instant>> = Mutex::new(None);

/// True while NuvoraOS is in silent mode for a fullscreen game.
pub fn active() -> bool {
    ACTIVE.load(Ordering::Relaxed)
}

/// Re-evaluate from the foreground watcher on every tick.
pub fn update(app: &AppHandle, game_fullscreen: bool) {
    if game_fullscreen {
        if let Ok(mut since) = RELEASE_SINCE.lock() {
            *since = None;
        }
        if !ACTIVE.swap(true, Ordering::Relaxed) {
            enter(app);
        }
        return;
    }

    if !ACTIVE.load(Ordering::Relaxed) {
        if let Ok(mut since) = RELEASE_SINCE.lock() {
            *since = None;
        }
        return;
    }

    let release = match RELEASE_SINCE.lock() {
        Ok(mut since) => since.get_or_insert_with(Instant::now).elapsed() >= RELEASE_HOLD,
        Err(_) => true,
    };
    if release {
        if ACTIVE.swap(false, Ordering::Relaxed) {
            leave(app);
        }
        if let Ok(mut since) = RELEASE_SINCE.lock() {
            *since = None;
        }
    }
}

fn enter(app: &AppHandle) {
    crate::services::set_input_hooks_enabled(false);
    if let Some(win) = app.get_webview_window("overlay") {
        let _ = win.hide();
    }
    crate::diagnostics::log("game compat: on (input hooks removed for fullscreen game)");
    let _ = app.emit("game-compat", true);
}

fn leave(app: &AppHandle) {
    crate::services::set_input_hooks_enabled(true);
    crate::diagnostics::log("game compat: off");
    let _ = app.emit("game-compat", false);
}

/// Current state, for the frontend overlay to decide whether it may show.
#[tauri::command]
pub fn get_game_compat() -> bool {
    active()
}
