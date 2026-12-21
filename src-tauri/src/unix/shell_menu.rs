//! Linux stand-in for the Windows shell context menu. Linux has no single
//! per-app menu to show, so the dock keeps using NuvoraOS's own menu there.

pub fn show_app_menu(_target: &str, _name: Option<&str>) -> Result<(), String> {
    Err("the native app menu is only available on Windows".into())
}
