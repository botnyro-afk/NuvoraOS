//! Idle freeze: stop paying for animations nobody is looking at.
//!
//! NuvoraOS's always-on surfaces (notch, dock, pet, overlay) are WebView2 pages.
//! Themes, pets and the dock chrome keep infinite CSS animations running every
//! frame, so the GPU process and the renderers stay busy even when the user has
//! not touched the keyboard or mouse for minutes (Task Manager: ~10% GPU
//! process CPU + ~20% GPU + two busy renderers at idle).
//!
//! Once the user has been idle for `ENTER_IDLE_MS` and nothing in NuvoraOS is open
//! or hovered, this worker turns off the work nobody is looking at:
//!
//! * gates JS `requestAnimationFrame` loops in each always-on webview. CSS
//!   animations and the season layer (which resolves the native rAF callback
//!   itself) are deliberately left alone: pausing them made snow/garland/pet
//!   visibly freeze or step at 12 fps while the PC was idle;
//! * drops the audio visualizer (Rust loopback capture + 32 ms FFT + per-frame
//!   React updates in `services.rs`);
//! * asks WebView2 for the low memory usage target level and runs one idle
//!   garbage collection per renderer.
//!
//! The first real input, hover, drag, open panel or media/overlay activity
//! wakes everything immediately (same signals the memory saver already uses).
//! Setting `nuvoraos-idle-freeze` to `false` turns the whole thing off.

use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Manager};

/// Setting key that allows the user to turn the behaviour off.
pub const SETTING: &str = "nuvoraos-idle-freeze";

/// How long the user has to be away before animations/loops are frozen.
/// Two minutes avoids tripping during normal reading or video breaks.
const ENTER_IDLE_MS: i64 = 120_000;

/// Minimum interval between forced V8 idle GCs so short breaks never stall renderers.
const GC_COOLDOWN_MS: i64 = 600_000;
static LAST_GC_MS: AtomicI64 = AtomicI64::new(0);

/// Poll interval. 500 ms keeps wake-up under half a second after the first
/// mouse movement, which is faster than a hover can travel to the notch/dock.
const TICK_MS: u64 = 500;

/// Do not freeze during the first seconds after launch: the webviews are still
/// loading and the initial entrance animations should be allowed to finish.
const STARTUP_GRACE_MS: i64 = 10_000;

/// The persistent windows that carry the visual load. `overlay` and `pet`
/// are suspended whenever hidden (by `main.rs`, `hide_overlay`, and
/// `show_pet_follow`), so evaluating into them while idle would wake them up.
/// Only `main` and `dock` stay always-on; visible `overlay`/`pet` windows still
/// get frozen via the `!always_on && win.is_visible()` check below.
const ALWAYS_ON: [&str; 2] = ["main", "dock"];

static ACTIVE: AtomicBool = AtomicBool::new(false);

/// True while idle freeze is holding animations paused. Other Rust workers
/// (audio visualizer) check this to skip work nobody can see.
pub fn active() -> bool {
    ACTIVE.load(Ordering::Relaxed)
}

fn enabled(app: &AppHandle) -> bool {
    // On by default: this is a pure waste fix, no setup required.
    crate::utils::get_setting_str(app, SETTING)
        .map(|v| v != "false")
        .unwrap_or(true)
}

/// True when the user is doing something that needs live UI right now: hovering
/// the notch/dock, dragging, an open menu or the overlay mid-splash.
///
/// Deliberately does not treat "a NuvoraOS window has focus" or "a panel such as
/// Settings is open" as engagement: those can stay on screen long after the
/// user has walked away, and the system idle clock already tells us whether
/// anyone is actually at the machine. While the user is typing or clicking in
/// a panel the idle clock stays at zero, so the freeze stays off by itself.
fn user_is_engaged() -> bool {
    crate::memory_saver::is_busy()
        || crate::state::MENU_IS_OPEN.load(Ordering::Relaxed)
        || crate::state::DOCK_IS_DRAGGING.load(Ordering::Relaxed)
        || crate::state::OVERLAY_IN_SPLASH.load(Ordering::Relaxed)
}

/// The script is injected with `eval` instead of shipping an event listener in
/// the frontend, so it works in every window (including the pet page, which
/// never imported `perfMode.ts`) and even with an old cached bundle.
///
/// `__STATE__` is replaced with `true` / `false` before evaluation.
const IDLE_JS: &str = r#"(function () {
  // Only JS-driven loops are gated while the machine is idle (clock ticks,
  // cursor polling, visualizer...). CSS animations such as the theme twinkles
  // and the pet's tail stay on the compositor: pausing them made the app look
  // frozen/choppy while the user was away, which is worse than the tiny cost.
  var state = window.__nuvoraosIdleState || (window.__nuvoraosIdleState = {
    rafHooked: false, wakeHooked: false, frozen: false, rafQueue: [], rafNext: -1
  });
  // Any real interaction in this page wakes it immediately, even before the
  // Rust worker's next tick. This also covers a panel that was frozen while
  // visible, hidden again, and reopened after the worker already went back to
  // the normal state: the reopened page would otherwise stay frozen.
  function hookWake() {
    if (state.wakeHooked) return;
    state.wakeHooked = true;
    var wake = function () {
      if (state.frozen) window.__nuvoraosIdleFreeze(false);
    };
    window.addEventListener("pointerdown", wake, true);
    window.addEventListener("pointerenter", wake, true);
    window.addEventListener("mousemove", wake, { capture: true, passive: true });
    window.addEventListener("keydown", wake, true);
    window.addEventListener("wheel", wake, { capture: true, passive: true });
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) wake();
    });
  }
  // Gate rAF for the pages that do not opt out, and flush queued callbacks on
  // wake. The season layer resolves the original callback via `state.rafOrig`
  // so snow/garland/pet keep animating at all times (see SeasonLayer.tsx).
  function hookRaf() {
    if (state.rafHooked) return;
    state.rafOrig = window.requestAnimationFrame.bind(window);
    state.rafCaf = window.cancelAnimationFrame.bind(window);
    state.rafHooked = true;
    window.requestAnimationFrame = function (cb) {
      if (!state.frozen) return state.rafOrig(cb);
      var id = state.rafNext--;
      state.rafQueue.push({ id: id, cb: cb });
      return id;
    };
    window.cancelAnimationFrame = function (id) {
      if (id < 0) {
        for (var k = 0; k < state.rafQueue.length; k++) {
          if (state.rafQueue[k].id === id) { state.rafQueue.splice(k, 1); break; }
        }
        return;
      }
      if (!state.frozen) state.rafCaf(id);
    };
  }
  window.__nuvoraosIdleFreeze = function (on) {
    if (!document.documentElement) return;
    hookWake();
    var i;
    if (on) {
      hookRaf();
      state.frozen = true;
    } else if (state.rafHooked && state.frozen) {
      state.frozen = false;
      var queued = state.rafQueue.splice(0);
      var seen = new Set();
      for (i = 0; i < queued.length; i++) {
        if (!seen.has(queued[i].cb)) {
          seen.add(queued[i].cb);
          state.rafOrig(queued[i].cb);
        }
      }
    }
  };
  if (document.documentElement) window.__nuvoraosIdleFreeze(__STATE__);
})();"#;

/// WebView2 memory target level (ICoreWebView2_19, Runtime >= 109): LOW lets
/// the renderers release caches while the user is away; NORMAL restores them.
#[cfg(target_os = "windows")]
fn set_memory_level(win: &tauri::WebviewWindow, low: bool) {
    let _ = win.with_webview(move |webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows_core::Interface;

        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let Ok(core19) = core.cast::<ICoreWebView2_19>() else {
            return;
        };
        let level = if low {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        } else {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        };
        let _ = core19.SetMemoryUsageTargetLevel(level);
    });
}

#[cfg(not(target_os = "windows"))]
fn set_memory_level(_win: &tauri::WebviewWindow, _low: bool) {}

/// Ask V8 to collect its idle heap through the WebView2 DevTools protocol.
/// The renderers keep a few dozen MB of dead objects around between GC cycles;
/// collecting once on entering idle hands those pages back to Windows without
/// touching what is rendered (the actual JS heaps are only a few MB).
#[cfg(target_os = "windows")]
pub(crate) fn collect_garbage(win: &tauri::WebviewWindow) {
    let _ = win.with_webview(|webview| unsafe {
        use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let _ = core.CallDevToolsProtocolMethod(
            windows::core::w!("HeapProfiler.collectGarbage"),
            windows::core::w!("{}"),
            &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(()))),
        );
    });
}

#[cfg(not(target_os = "windows"))]
pub(crate) fn collect_garbage(_win: &tauri::WebviewWindow) {}

fn set_active(app: &AppHandle, on: bool) {
    if ACTIVE.swap(on, Ordering::Relaxed) == on {
        return;
    }

    if on {
        let now = crate::utils::get_now_ms();
        let should_gc = now.saturating_sub(LAST_GC_MS.load(Ordering::Relaxed)) >= GC_COOLDOWN_MS;
        if should_gc {
            LAST_GC_MS.store(now, Ordering::Relaxed);
        }
        let script = IDLE_JS.replace("__STATE__", "true");
        for win in app.webview_windows().values() {
            let label = win.label();
            let always_on = ALWAYS_ON.contains(&label);
            let is_widget = label.starts_with("widget-");
            if !always_on && !win.is_visible().unwrap_or(false) {
                continue;
            }
            let _ = win.eval(&script);
            // Keep always-on notch/dock and visible desktop widgets warm so
            // hovering or returning never stalls on flushed WebView2 caches or
            // forced DevTools GC pauses.
            if !always_on && !is_widget {
                set_memory_level(win, true);
                if should_gc {
                    collect_garbage(win);
                }
            }
        }
        crate::diagnostics::log("idle freeze: on");
    } else {
        let script = IDLE_JS.replace("__STATE__", "false");
        for win in app.webview_windows().values() {
            let label = win.label();
            let always_on = ALWAYS_ON.contains(&label);
            let is_widget = label.starts_with("widget-");
            if !always_on && !win.is_visible().unwrap_or(false) {
                continue;
            }
            let _ = win.eval(&script);
            if !always_on && !is_widget {
                set_memory_level(win, false);
            }
        }
        crate::memory_saver::mark_interaction();
        crate::diagnostics::log("idle freeze: off");
    }
}

pub fn wake_now(app: &AppHandle) {
    if !ACTIVE.load(Ordering::Relaxed) {
        return;
    }
    let ah = app.clone();
    std::thread::spawn(move || set_active(&ah, false));
}

pub fn init(app: &AppHandle) {
    let app = app.clone();
    std::thread::Builder::new()
        .name("nuvoraos-idle".into())
        .spawn(move || {
            let started_at = crate::utils::get_now_ms();
            loop {
                std::thread::sleep(Duration::from_millis(TICK_MS));

                if !enabled(&app)
                    || crate::utils::get_now_ms().saturating_sub(started_at) < STARTUP_GRACE_MS
                    || crate::perf::active()
                {
                    set_active(&app, false);
                    continue;
                }

                if user_is_engaged() {
                    set_active(&app, false);
                    continue;
                }

                // System-wide input idle is the source of truth: hovering or
                // scrolling a browser does not touch NuvoraOS, but it does keep
                // this clock below the threshold. Do not fold in the memory
                // saver's `LAST_INTERACTION_MS`: that worker refreshes it every
                // second while the cursor rests near a hot edge or the desktop
                // is in front, which is exactly when the user is away.
                set_active(&app, crate::memory_saver::system_idle_ms() >= ENTER_IDLE_MS);
            }
        })
        .ok();
}
