#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod elevate;
mod known_folders;
mod payload;
mod registry;
mod shortcuts;
mod state;
mod uninstall;

use tauri::Manager;

fn fit_to_screen(window: &tauri::WebviewWindow) {
    const WIDTH: f64 = 620.0;
    const HEIGHT: f64 = 560.0;
    const MARGIN: f64 = 0.9;
    let Ok(Some(monitor)) = window.primary_monitor() else { return };
    let scale = monitor.scale_factor();
    let avail_w = monitor.size().width as f64 / scale * MARGIN;
    let avail_h = monitor.size().height as f64 / scale * MARGIN;
    let _ = window.set_size(tauri::LogicalSize::new(WIDTH.min(avail_w), HEIGHT.min(avail_h)));
    let _ = window.center();
}

fn run_silent_update(launch: &state::LaunchArgs) -> Result<(), String> {
    if !payload::payload_present() {
        return Err("Missing embedded app payload".into());
    }

    let reg_existing = registry::read_existing_install();
    let install_path = launch
        .prefill_install_dir
        .as_ref()
        .map(std::path::PathBuf::from)
        .or_else(|| reg_existing.as_ref().map(|(p, _)| p.clone()))
        .unwrap_or_else(|| known_folders::default_install_dir(launch.prefill_all_users));

    let scope_all_users = std::fs::read_to_string(install_path.join(".install-scope"))
        .map(|s| s.trim() == "all-users")
        .unwrap_or(false);
    let all_users = launch.prefill_all_users
        || scope_all_users
        || reg_existing.as_ref().is_some_and(|(p, au)| p == &install_path && *au);

    if all_users && !elevate::is_elevated() {
        let dir_arg = format!("--install-dir=\"{}\"", install_path.display());
        elevate::relaunch_elevated(&["/S".to_string(), "--all-users".to_string(), dir_arg])
            .map_err(|e| e.to_string())?;
        return Ok(());
    }

    uninstall::stop_running_app();
    std::thread::sleep(std::time::Duration::from_millis(350));

    payload::extract(&install_path, |_, _| {})?;

    let exe_path = payload::app_exe_path(&install_path);
    let uninstall_exe = install_path.join("uninstall.exe");
    if let Ok(self_exe) = std::env::current_exe() {
        let _ = std::fs::copy(&self_exe, &uninstall_exe);
    }

    if let Some(dir) = known_folders::start_menu_programs_dir(all_users) {
        let lnk = dir.join("NuvoraOS.lnk");
        let _ = shortcuts::create_shortcut(&lnk, &exe_path, "", &exe_path, "NuvoraOS");
        let _ = std::fs::remove_file(dir.join("Nectar.lnk"));
    }
    if let Some(dir) = known_folders::desktop_dir(all_users) {
        let lnk = dir.join("NuvoraOS.lnk");
        if lnk.exists() {
            let _ = shortcuts::create_shortcut(&lnk, &exe_path, "", &exe_path, "NuvoraOS");
        }
    }

    let _ = std::fs::write(
        install_path.join(".install-scope"),
        if all_users { "all-users" } else { "user" },
    );

    let uninstall_string = format!("\"{}\" --uninstall", uninstall_exe.to_string_lossy());
    let install_location = install_path.to_string_lossy().to_string();
    let icon_str = format!("{},0", exe_path.to_string_lossy());
    let info = registry::UninstallInfo {
        display_name: "NuvoraOS",
        display_icon: &icon_str,
        display_version: env!("CARGO_PKG_VERSION"),
        publisher: "NuvoraOS",
        install_location: &install_location,
        uninstall_string: &uninstall_string,
        estimated_size_kb: 32_000,
    };
    let _ = registry::write_uninstall_entry(all_users, &info);

    commands::run_agent_hooks(&exe_path, "install-hooks");
    let _ = commands::launch_app(exe_path.to_string_lossy().to_string());
    Ok(())
}

fn main() {
    let launch = state::parse_launch_args();
    if launch.silent_update && !launch.uninstall {
        match run_silent_update(&launch) {
            Ok(()) => std::process::exit(0),
            Err(_) => {
                // Fall back cleanly to UI installer if silent update hits an unexpected error
            }
        }
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            commands::get_initial_state,
            commands::pick_install_dir,
            commands::needs_elevation,
            commands::relaunch_elevated,
            commands::start_install,
            commands::launch_app,
            commands::open_install_folder,
            commands::open_url,
            commands::start_uninstall,
            commands::window_minimize,
            commands::window_close,
            commands::ui_ready,
        ])
        .setup(|app| {
            let window = app.get_webview_window("main").unwrap();
            fit_to_screen(&window);
            #[cfg(target_os = "windows")]
            {
                let _ = window_vibrancy::apply_mica(&window, None);
            }
            let fallback = window.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(2500));
                let _ = fallback.show();
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running the installer");
}
