//! Linux stand-in for the Windows anti-cheat compatibility mode.
//!
//! The Windows version removes low-level input hooks, synthetic input and
//! overlay windows while a fullscreen game runs. None of those Windows
//! mechanisms exist here, so the mode is permanently off.

#![allow(dead_code)]

use tauri::AppHandle;

pub fn active() -> bool {
    false
}

pub fn update(_app: &AppHandle, _game_fullscreen: bool) {}

#[tauri::command]
pub fn get_game_compat() -> bool {
    false
}
