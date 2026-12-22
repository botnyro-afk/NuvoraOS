#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod types;
mod state;
mod utils;
#[cfg_attr(not(nuvoraos_windows), path = "unix/capture.rs")]
mod capture;
#[cfg_attr(not(nuvoraos_windows), path = "unix/services.rs")]
mod services;
#[cfg(target_os = "linux")]
#[path = "unix/input_shape.rs"]
mod input_shape;
mod commands;
#[cfg(not(nuvoraos_windows))]
mod commands_unix;
#[cfg(not(nuvoraos_windows))]
#[path = "unix/single_instance.rs"]
mod single_instance;
mod monitors;
mod updater;
#[cfg_attr(not(nuvoraos_windows), path = "unix/uninstall_registry.rs")]
mod uninstall_registry;
#[cfg_attr(not(nuvoraos_windows), path = "unix/native_uninstall.rs")]
mod native_uninstall;
mod diagnostics;
#[cfg_attr(not(nuvoraos_windows), path = "unix/taskbar_pins.rs")]
mod taskbar_pins;
#[cfg_attr(not(nuvoraos_windows), path = "unix/tray_icons.rs")]
mod tray_icons;
#[cfg_attr(not(nuvoraos_windows), path = "unix/shell_menu.rs")]
mod shell_menu;
mod caldav;
mod calendar_sync;
mod ics;
#[cfg_attr(not(nuvoraos_windows), path = "unix/active_look.rs")]
mod active_look;
#[cfg_attr(not(nuvoraos_windows), path = "unix/attention.rs")]
mod attention;
#[cfg_attr(not(nuvoraos_windows), path = "unix/launchers.rs")]
mod launchers;
#[cfg_attr(not(nuvoraos_windows), path = "unix/connections.rs")]
mod connections;
#[cfg_attr(not(nuvoraos_windows), path = "unix/audio_devices.rs")]
mod audio_devices;
mod i18n;
#[cfg_attr(not(nuvoraos_windows), path = "unix/shelf.rs")]
mod shelf;
mod shelf_convert;
mod agent_api;
#[cfg_attr(not(nuvoraos_windows), path = "unix/memory_saver.rs")]
mod memory_saver;
#[cfg_attr(not(nuvoraos_windows), path = "unix/idle_freeze.rs")]
mod idle_freeze;
#[cfg_attr(not(nuvoraos_windows), path = "unix/webview_args.rs")]
mod webview_args;
mod on_demand_windows;
#[cfg_attr(not(nuvoraos_windows), path = "unix/wallpaper.rs")]
mod wallpaper;
mod defaults;
mod packs;
#[cfg_attr(not(nuvoraos_windows), path = "unix/perf.rs")]
mod perf;
#[cfg_attr(not(nuvoraos_windows), path = "unix/game_boost.rs")]
mod game_boost;
#[cfg_attr(not(nuvoraos_windows), path = "unix/game_compat.rs")]
mod game_compat;
#[cfg_attr(not(nuvoraos_windows), path = "unix/native_notch.rs")]
mod native_notch;
#[cfg_attr(not(nuvoraos_windows), path = "unix/fps_boost.rs")]
mod fps_boost;
mod ai;
mod lyrics;
mod clipboard;
mod notifications;
mod discord_auth;
mod discord_rpc;
mod desktop_widgets;

use tauri::Manager;
#[cfg(nuvoraos_windows)]
use windows::Win32::System::Console::SetConsoleCtrlHandler;
#[cfg(nuvoraos_windows)]
use windows::Win32::System::Console::{CTRL_BREAK_EVENT, CTRL_C_EVENT, CTRL_CLOSE_EVENT};
#[cfg(nuvoraos_windows)]
use windows::core::BOOL;
use std::sync::atomic::Ordering;

use crate::state::*;
use crate::utils::*;
use crate::services::*;
use crate::commands::*;

#[cfg(nuvoraos_windows)]
unsafe extern "system" fn ctrl_handler(ctrl_type: u32) -> BOOL {
    if ctrl_type == CTRL_C_EVENT || ctrl_type == CTRL_BREAK_EVENT || ctrl_type == CTRL_CLOSE_EVENT {
        set_taskbar_visibility(true, true);
        NATIVE_TASKBAR_HIDDEN.store(false, Ordering::Relaxed);

    }
    BOOL(0)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(code) = agent_api::run_cli(&args) {
        std::process::exit(code);
    }

    if native_uninstall::requested() {
        native_uninstall::run();
        return;
    }

    diagnostics::init();

    crate::state::remember_main_thread();

    memory_saver::init();
    webview_args::apply();

    #[cfg(nuvoraos_windows)]
    unsafe {
        let _ = SetConsoleCtrlHandler(Some(ctrl_handler), true);
    }

    // Single-instance enforcement
    #[cfg(nuvoraos_windows)]
    unsafe {
        use windows::Win32::System::Threading::{CreateMutexW, CreateEventW, OpenEventW, SetEvent, SYNCHRONIZATION_ACCESS_RIGHTS};
        use windows::Win32::Foundation::{GetLastError, CloseHandle};

        let mutex_name: Vec<u16> = "NuvoraOSSingleInstance".encode_utf16().chain(std::iter::once(0)).collect();
        let event_name: Vec<u16> = "NuvoraOSOpenSettings".encode_utf16().chain(std::iter::once(0)).collect();

        let h_mutex = CreateMutexW(None, true, windows::core::PCWSTR(mutex_name.as_ptr())).ok();
        let err = GetLastError();

        if err.0 == 183 {
            // Another instance is already running — signal it to open settings
            if let Ok(h_event) = OpenEventW(SYNCHRONIZATION_ACCESS_RIGHTS(0x00100002), false, windows::core::PCWSTR(event_name.as_ptr())) {
                let _ = SetEvent(h_event);
                let _ = CloseHandle(h_event);
            }
            if let Some(h) = h_mutex { let _ = CloseHandle(h); }
            return;
        }

        if let Ok(h_event) = CreateEventW(None, false, false, windows::core::PCWSTR(event_name.as_ptr())) {
            let _ = SINGLE_INSTANCE_EVENT_HANDLE.set(h_event.0 as isize);
        }
        if let Some(h) = h_mutex { let _ = SINGLE_INSTANCE_MUTEX_HANDLE.set(h.0 as isize); }
    }

    #[cfg(not(nuvoraos_windows))]
    let _instance_lock = {
        match single_instance::acquire() {
            (single_instance::Acquired::Primary, lock) => lock,
            (single_instance::Acquired::AlreadyRunning, _) => return,
        }
    };

    setup_brightness_worker();
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_drag::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .invoke_handler(tauri::generate_handler![
            hide_native_osd,
            setup_shelf_drop,
            shelf_thumbnail,
            shelf_text_preview,
            shelf_open,
            shelf_prune,
            shelf_drag_icon,
            shelf_text_file,
            shelf_file_info,
            shelf_convert,
            shelf_save_converted,
            shelf_cleanup_temp,
            pointer_over_notch,
            open_settings_window,
            open_calendar_window,
            open_notepad_window,
            notes_load,
            notes_save,
            notes_export,
            open_tray_window,
            open_tray_at_cursor,
            open_tray_from_button,
            show_desktop,
            open_wifi_settings,
            open_sound_settings,
            open_notification_center,
            open_notification_settings,
            notifications::request_notification_access,
            discord_auth::discord_login,
            discord_auth::discord_profile,
            discord_auth::discord_logout,
            discord_auth::login_required,
            discord_rpc::discord_rpc_set_enabled,
            set_ignore_cursor_events,
            set_season_pointer_wanted,
            show_pet_follow,
            stop_pet_follow,
            set_pet_ask_open,
            set_pet_ui_mode,
            capture_screen_for_ai,
            start_pet_snip,
            finish_pet_snip,
            cancel_pet_snip,
            set_window_height,
            resize_settings_window,
            hide_overlay,
            set_splash_fullscreen,
            sync_overlay_position,
            select_media_session,
            media_play_pause,
            media_next,
            media_previous,
            media_seek,
            get_app_media_sessions,
            app_media_control,
            open_media_source_app,

            init_dock,
            toggle_dock,
            change_dock_mode,
            change_notch_mode,
            sync_appbar,
            open_app,
            launch_new_instance,
            update_dock_rect,
            update_notch_rect,
            focus_agent_window,
            agent_answer,
            pick_agent_sound,
            reset_agent_sound,
            agent_sound_data,
            agent_sound_custom,
            license_validate,
            license_activate,
            license_deactivate,
            licenses_load,
            licenses_save,
            packs::pack_list_installed,
            packs::pack_read,
            packs::pack_read_all,
            packs::pack_remove,
            packs::pack_sync_from_server,
            set_dock_hovered,
            set_notch_hovered,
            get_media_info,
            set_notch_hidden,
            set_dock_dragging,
            get_active_windows,
            get_app_icon,
            get_installed_apps,
            save_pinned_apps,
            load_pinned_apps,
            clear_icon_cache,
            set_custom_icon,
            remove_custom_icon,
            get_custom_icons,
            prepare_nuvoraos_logo,
            prepare_note_image,
            activate_app,
            open_file_with,
            set_menu_open,
            show_native_app_menu,
            ai::ai_ask,
            ai::ai_warm,
            ai::ai_open_console,
            set_window_keyboard_focus,
            get_drives,
            open_dock_extra,
            audio_devices::get_audio_devices,
            audio_devices::set_default_audio_device,
            connections::get_lan_status,
            connections::open_ethernet_settings,
            connections::wifi_scan,
            connections::wifi_connect,
            connections::wifi_disconnect,
            connections::wifi_forget,
            connections::bluetooth_devices,
            connections::bluetooth_unpair,
            focus_window,
            focus_app_windows,
            close_window,
            end_task,
            quit_nuvoraos,
            get_perf_mode,
            set_manual_perf,
            game_compat::get_game_compat,
            restart_nuvoraos,
            uninstall_nuvoraos,
            get_diagnostics,
            open_log_folder,
            set_hitbox_logging,
            get_hitbox_logging,
            get_dnd_enabled,
            set_dnd_enabled,
            fps_boost::fps_boost_state,
            fps_boost::fps_boost_profiles,
            fps_boost::fps_boost_apply_profile,
            fps_boost::fps_boost_remove_profile,
            fps_boost::fps_boost_restore_all,
            fps_boost::fps_boost_system_tweaks_active,
            fps_boost::fps_boost_set_system_tweaks,
            fps_boost::fps_boost_audit,
            get_volume,
            get_volume_state,
            get_brightness,
            set_volume,
            get_audio_sessions,
            set_app_volume,
            set_app_mute,
            set_volume_mixer_rect,
            clear_volume_mixer_rect,
            save_setting,
            load_settings,
            reset_settings,
            capture_window_thumbnail,
            get_wifi_status,
            set_wifi_state,
            get_bluetooth_state,
            set_bluetooth_state,
            open_bluetooth_settings,
            open_airplane_mode_settings,
            set_brightness,
            get_battery_saver_state,
            has_battery,
            set_battery_saver,
            get_system_accent_color,
            attention::get_attention_windows,
            wallpaper::get_wallpaper_backdrop,
            wallpaper::is_backdrop_covered,
            get_monitors,
            get_dock_mode_for_window,
            get_notch_mode_for_window,
            set_dock_mode_for_window,
            set_notch_mode_for_window,
            get_system_metrics,
            get_cpu_usage,
            get_ram_usage,
            get_nuvoraos_memory_stats,
            get_disk_space,
            get_uptime_secs,
            get_pet_ambient,
            set_pet_perch_enabled,
            get_network_speed,
            get_running_processes,
            kill_process,
            export_settings,
            import_settings,
            export_settings_dialog,
            import_settings_dialog,
            updater::check_for_updates,
            updater::install_update,
            updater::get_update_state,
            updater::release_notes,
            caldav::caldav_connect,
            caldav::caldav_disconnect,
            calendar_sync::caldav_sync_now,
            calendar_sync::caldav_get_cache,
            ics::ics_add_link,
            ics::ics_remove_link,
            ics::ics_detect,
            lyrics::get_synced_lyrics,
            clipboard::clipboard_get_history,
            clipboard::clipboard_copy_item,
            clipboard::clipboard_delete_item,
            clipboard::clipboard_toggle_pin,
            clipboard::clipboard_clear,
            notifications::test_notch_notification,
            notifications::notifications_listener_status,
            system_power_action,
            set_keep_awake,
            get_keep_awake,
            desktop_widgets::desktop_widgets_list,
            desktop_widgets::desktop_widget_toggle,
            desktop_widgets::desktop_widget_set_pinned,
            desktop_widgets::desktop_widget_set_locked,
            desktop_widgets::desktop_widget_reset_pos,
            desktop_widgets::desktop_widgets_close_all
        ])
        .setup(|app| {
            init_taskbar_marker(app.handle());
            // The Discord account card is the first thing a new user sees; it
            // stays closed once a session exists.
            if !discord_auth::has_session(app.handle()) {
                if let Some(login) = app.get_webview_window("login") {
                    let _ = login.show();
                    let _ = login.set_focus();
                }
            }
            // Crash-recovery: if a previous session was force-killed while the native
            // taskbar was hidden, restore it now. Runs before the frontend re-hides it
            // (init_dock fires after a delay), so the flag must be removed first.
            if std::env::var_os("NUVORAOS_RESTARTING").is_some() {
                std::env::remove_var("NUVORAOS_RESTARTING");
                RELAUNCHED.store(true, Ordering::Relaxed);
            } else if taskbar_marker_exists() {
                RELAUNCHED.store(true, Ordering::Relaxed);
                restore_taskbar_after_crash();
                NATIVE_TASKBAR_HIDDEN.store(false, Ordering::Relaxed);
            }

            let added = crate::defaults::apply(app.handle());
            if !added.is_empty() {
                crate::diagnostics::log(&format!("defaults: added {added:?}"));
            }
            crate::utils::init_settings_cache(app.handle());
            // Rich Presence: shows NuvoraOS (and the signed-in user) on Discord.
            discord_rpc::init(app.handle().clone());
            // Undo a notification mute left behind by a killed session.
            crate::fps_boost::init(app.handle());
            agent_api::start(app.handle().clone());
            // Warm the assistant's TLS connection once the windows have had a
            // moment to paint, so the first question still skips the handshake
            // without the DNS/TLS work racing a cold WebView start.
            {
                let ah = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1800));
                    ai::warm_up(ah);
                });
            }

            #[cfg(not(debug_assertions))]
            std::thread::spawn(crate::uninstall_registry::heal_uninstall_registration);

            // Update check on startup (non-blocking). Always runs so the UI can
            // show an update badge; auto-install only happens when the user
            // enabled it and the release has aged past the rollout gate.
            {
                let app_handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(2500)).await;
                    updater::run_startup_check(app_handle).await;
                });
            }

            crate::calendar_sync::start_background_sync(app.handle().clone());

            // The windows come from tauri.conf.json, but a missing one must not
            // panic the whole app inside the setup hook: just skip wiring it.
            if let Some(window) = app.get_webview_window("main") {
                crate::services::wire_window_events(app.handle(), &window, crate::types::WindowKind::Notch, false);
            }
            if let Some(dock_win) = app.get_webview_window("dock") {
                crate::services::wire_window_events(app.handle(), &dock_win, crate::types::WindowKind::Dock, false);
            }

            // Windows hit-tests the notch rectangle itself, so these windows can
            // ignore the cursor from the start. On Linux the call is all-or-
            // nothing *and* tao unwraps the GdkWindow to apply it; the windows
            // are created hidden, so doing it here panicked the GTK main loop
            // and took the whole app down before the first frame (the reason
            // several distributions "just did not start"). The Linux watcher
            // opts each notch in and out of click-through once it is on screen.
            #[cfg(nuvoraos_windows)]
            for label in ["main", "dock", "overlay", "pet"] {
                if let Some(w) = app.get_webview_window(label) {
                    let _ = w.set_ignore_cursor_events(true);
                }
            }
            #[cfg(not(nuvoraos_windows))]
            {
                crate::services::watch_window_input(app.handle().clone());
                crate::services::watch_startup_visibility(app.handle().clone());
            }

            sync_overlays(app.handle());

            // Native notch (Direct2D/DirectComposition): takes over from the
            // WebView notch once its window is alive (it parks the WebView
            // itself). Falls back silently to the WebView notch on failure.
            if native_notch::enabled(app.handle()) {
                native_notch::start(app.handle().clone());
            }

            {
                let ah = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    crate::monitors::sync_monitor_windows(&ah);
                });
            }

            // Initialize the overlay window — on Windows, set_position doesn't
            // take effect on a window that has never been shown. Show it once
            // to register it with the compositor, then hide immediately.
            if let Some(ov_win) = app.get_webview_window("overlay") {
                let _ = ov_win.show();
                let _ = ov_win.hide();
                let overlay_handle = app.handle().clone();
                ov_win.on_window_event(move |e| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                        api.prevent_close();
                        restore_taskbar_and_exit(&overlay_handle);
                    }
                });
            }

            watch_webview_processes(app.handle());
            setup_mouse_hook(app.handle().clone());
            setup_display_change_monitor(app.handle().clone());
            setup_window_change_hook(app.handle().clone());
            attention::start(app.handle().clone());
            {
                let _ = crate::state::THUMBNAIL_CACHE.set(std::sync::Mutex::new(std::collections::HashMap::new()));
                let _ = crate::state::FOCUS_TIMESTAMPS.set(std::sync::Mutex::new(std::collections::HashMap::new()));
                // Set before the scan so it can store results.
                let _ = crate::state::INSTALLED_APPS_CACHE.set(std::sync::Mutex::new(Vec::new()));
            }
            setup_thumbnail_capture(app.handle().clone());
            // The Start Menu / AppsFolder scan is a burst of shell COM and disk
            // work. Let the WebViews get their first frame on screen before it
            // starts; callers that really need the list in the first second
            // trigger the same scan themselves (get_app_icon / open_app).
            std::thread::spawn(|| {
                std::thread::sleep(std::time::Duration::from_millis(1500));
                trigger_app_scan();
            });
            #[cfg(nuvoraos_windows)]
            crate::commands::preload_icon_cache(app.handle().clone());
            let tx = setup_system_worker(app.handle().clone());
            let _ = COMMAND_SENDER.set(tx.clone());
            services::setup_keyboard_hook(app.handle().clone());
            setup_taskbar_hook();
            start_window_style_guard(app.handle().clone());
            setup_audio_visualization(app.handle().clone());
            setup_settings_watcher(app.handle().clone());
            memory_saver::start_reclaim_worker(app.handle().clone());
            perf::init(app.handle());
            idle_freeze::init(app.handle());
            clipboard::start_worker(app.handle().clone());
            notifications::start_worker(app.handle().clone());
            desktop_widgets::restore_on_startup(app.handle());
            // The pet and overlay windows start hidden and are only shown when
            // active (pet follower, splash, or volume/brightness OSD). Suspend
            // their WebView2s after startup finishes so idle renderers sleep.
            {
                let ah = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(5_000));
                    if let Some(w) = ah.get_webview_window("pet") {
                        if !w.is_visible().unwrap_or(false) {
                            let _ = w.set_size(tauri::PhysicalSize::new(1, 1));
                            crate::on_demand_windows::suspend_now(&w);
                        }
                    }
                    if let Some(w) = ah.get_webview_window("overlay") {
                        if !crate::state::OVERLAY_IN_SPLASH.load(Ordering::Relaxed)
                            && !w.is_visible().unwrap_or(false)
                        {
                            crate::services::park_overlay(&w);
                        }
                    }
                });
            }

            // Listen for second-instance signal to open settings
            #[cfg(nuvoraos_windows)]
            if let Some(&h_event) = SINGLE_INSTANCE_EVENT_HANDLE.get() {
                if h_event != 0 {
                    let app_handle = app.handle().clone();
                    std::thread::spawn(move || {
                        use windows::Win32::System::Threading::{WaitForSingleObject, INFINITE};
                        use windows::Win32::Foundation::{HANDLE, WAIT_OBJECT_0};
                        let h_event = HANDLE(h_event as *mut _);
                        loop {
                            let result = unsafe { WaitForSingleObject(h_event, INFINITE) };
                            if result == WAIT_OBJECT_0 {
                                crate::commands::open_settings_window(app_handle.clone());
                            } else {
                                break;
                            }
                        }
                    });
                }
            }

            // Linux signals the running instance through a request file.
            #[cfg(not(nuvoraos_windows))]
            single_instance::watch(app.handle().clone());

            // The tray needs libayatana-appindicator at runtime. Distributions
            // without it (or a session without a StatusNotifier host) make
            // `build` fail; that used to abort the setup hook, so the whole app
            // exited on startup. A missing tray is not a reason to have no
            // NuvoraOS: every tray action is also reachable from the dock menu.
            //
            // Create the tray in a background task so a failure never blocks
            // startup. The first 5 seconds are the most fragile window for
            // Wayland/GNOME sessions that need a moment to register their
            // StatusNotifier host.
            let app_handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(5));
                let tray_result: tauri::Result<()> = (|| {
                    use tauri::menu::{Menu, MenuItem};
                    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
                    let make = |id: &str, key: &'static str| -> tauri::Result<MenuItem<tauri::Wry>> {
                        let item = MenuItem::with_id(&app_handle, id, crate::i18n::tr(&app_handle, key), true, None::<&str>)?;
                        crate::i18n::register_tray_item(item.clone(), key);
                        Ok(item)
                    };
                    let quit_item = make("quit", "general.quit")?;
                    let restart_item = make("restart", "general.restart")?;
                    let settings_item = make("settings", "dockmenu.openSettings")?;
                    let calendar_item = make("calendar", "dockmenu.openCalendar")?;
                    let menu = Menu::with_items(&app_handle, &[&calendar_item, &settings_item, &restart_item, &quit_item])?;
                    let ah = app_handle.clone();
                    let mut tray = TrayIconBuilder::new();
                    if let Some(icon) = app_handle.default_window_icon() {
                        tray = tray.icon(icon.clone());
                    }
                    tray
                        .tooltip("NuvoraOS")
                        .menu(&menu)
                        .on_menu_event(move |_, event| match event.id().as_ref() {
                            "quit" => {
                                crate::commands::restore_taskbar_and_exit(&ah);
                            }
                            "restart" => {
                                crate::state::SHUTTING_DOWN.store(true, std::sync::atomic::Ordering::Relaxed);
                                crate::commands::clear_keep_awake();
                                crate::fps_boost::shutdown(&ah);
                                crate::desktop_widgets::destroy_all_windows(&ah);
                                #[cfg(nuvoraos_windows)]
                                for (label, w) in ah.webview_windows() {
                                    if crate::state::is_notch_label(&label) || crate::state::is_dock_label(&label) {
                                        if let Ok(hwnd) = w.hwnd() { unregister_appbar_native(hwnd); }
                                    }
                                }
                                if let Some(w) = ah.get_webview_window("settings") { let _ = w.destroy(); }
                                if let Some(w) = ah.get_webview_window("calendar") { let _ = w.destroy(); }
                                if let Some(w) = ah.get_webview_window("notepad") { let _ = w.destroy(); }
                                std::env::set_var("NUVORAOS_RESTARTING", "1");
                                close_single_instance_handles();
                                ah.restart();
                            }
                            "settings" => {
                                crate::commands::open_settings_window(ah.clone());
                            }
                            "calendar" => {
                                crate::commands::open_calendar_window(ah.clone());
                            }
                            _ => {}
                        })
                        .on_tray_icon_event(|tray, event| {
                            if let TrayIconEvent::Click {
                                button: MouseButton::Left,
                                button_state: MouseButtonState::Up,
                                ..
                            } = event
                            {
                                crate::commands::open_settings_window(tray.app_handle().clone());
                            }
                        })
                        .build(&app_handle)?;
                    Ok(())
                })();
                if let Err(err) = tray_result {
                    crate::diagnostics::log(&format!("tray unavailable, continuing without it: {err}"));
                }
            });

            // Support hook: `NUVORAOS_DEBUG_OPEN=calendar|settings|notepad` opens
            // that panel a few seconds after startup, so a user who reports
            // "the window does not open" can be diagnosed without a click.
            if let Ok(target) = std::env::var("NUVORAOS_DEBUG_OPEN") {
                let ah = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(3));
                    match target.as_str() {
                        "calendar" => crate::commands::open_calendar_window(ah),
                        "settings" => crate::commands::open_settings_window(ah),
                        "notepad" => crate::commands::open_notepad_window(ah),
                        _ => {}
                    }
                });
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");
    app.run(|_, event| {
        if let tauri::RunEvent::Exit = event {
            set_taskbar_visibility(true, true);
            NATIVE_TASKBAR_HIDDEN.store(false, Ordering::Relaxed);

        }
    });
}
