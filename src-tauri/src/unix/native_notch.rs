//! Native notch is Windows-only (Direct2D + DirectComposition). On other
//! platforms the setting is ignored and the WebView notch stays in charge.

#![allow(dead_code)]

pub fn enabled(_app: &tauri::AppHandle) -> bool {
    false
}

pub fn active() -> bool {
    false
}

pub fn parks(_label: &str) -> bool {
    false
}

pub fn start(_app: tauri::AppHandle) {}
