#[cfg(nuvoraos_windows)]
use windows::Win32::Foundation::{HWND, HGLOBAL};
#[cfg(nuvoraos_windows)]
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL, IPersistFile, CLSCTX_INPROC_SERVER};
#[cfg(nuvoraos_windows)]
use windows::Win32::System::Com::StructuredStorage::{CreateStreamOnHGlobal, GetHGlobalFromStream};
#[cfg(nuvoraos_windows)]
use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};
#[cfg(nuvoraos_windows)]
use windows::core::Interface;
#[cfg(nuvoraos_windows)]
use windows::Win32::UI::WindowsAndMessaging::HICON;
#[cfg(nuvoraos_windows)]
use windows::Win32::Graphics::Imaging::{IWICImagingFactory, CLSID_WICImagingFactory, GUID_ContainerFormatPng, WICBitmapEncoderNoCache, GUID_WICPixelFormat32bppPBGRA};
#[cfg(nuvoraos_windows)]
use base64::{Engine as _, engine::general_purpose};
#[cfg(nuvoraos_windows)]
use std::path::PathBuf;
#[cfg(nuvoraos_windows)]
use std::sync::OnceLock;
#[cfg(nuvoraos_windows)]
use tauri::Manager;

#[cfg(nuvoraos_windows)]
pub fn resolve_shortcut(path: &str) -> Option<(String, String)> {
    unsafe {
        let shell_link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_ALL).ok()?;
        let persist_file: IPersistFile = shell_link.cast().ok()?;
        
        let wide_path: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
        persist_file.Load(windows::core::PCWSTR(wide_path.as_ptr()), windows::Win32::System::Com::STGM(0)).ok()?;
        
        let _ = shell_link.Resolve(HWND(std::ptr::null_mut()), 1 | 16 | 32); 
        
        let mut buffer = [0u16; 260];
        let mut data = windows::Win32::Storage::FileSystem::WIN32_FIND_DATAW::default();
        shell_link.GetPath(&mut buffer, &mut data, 0).ok()?;
        
        let mut arg_buffer = [0u16; 1024];
        let _ = shell_link.GetArguments(&mut arg_buffer);

        let target = String::from_utf16_lossy(&buffer).trim_matches(char::from(0)).to_string();
        let args = String::from_utf16_lossy(&arg_buffer).trim_matches(char::from(0)).to_string();
        
        if target.trim().is_empty() { None } else { Some((target, args)) }
    }
}

#[cfg(nuvoraos_windows)]
pub static ORIGINAL_TRAY_RECT: std::sync::Mutex<Option<windows::Win32::Foundation::RECT>> = std::sync::Mutex::new(None);
#[cfg(nuvoraos_windows)]
static ORIGINAL_SEC_TRAY_RECTS: std::sync::Mutex<Vec<(isize, windows::Win32::Foundation::RECT)>> = std::sync::Mutex::new(Vec::new());
#[cfg(nuvoraos_windows)]
static ORIGINAL_TASKBAR_STATE: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(-1);

#[cfg(nuvoraos_windows)]
static TASKBAR_MARKER: OnceLock<PathBuf> = OnceLock::new();

#[cfg(nuvoraos_windows)]
/// Point the crash-recovery marker at this user's app config dir (called from setup).
pub fn init_taskbar_marker(app: &tauri::AppHandle) {
    if let Ok(dir) = app.path().app_config_dir() {
        let _ = TASKBAR_MARKER.set(dir.join("taskbar_hidden.flag"));
    }
}

#[cfg(nuvoraos_windows)]
pub fn taskbar_marker_exists() -> bool {
    TASKBAR_MARKER.get().is_some_and(|p| p.exists())
}

#[cfg(nuvoraos_windows)]
fn rect_is_on_screen(r: &windows::Win32::Foundation::RECT) -> bool {
    r.left > -5000 && r.top > -5000
}

#[cfg(nuvoraos_windows)]
unsafe fn monitor_rects() -> Vec<(windows::Win32::Foundation::RECT, bool)> {
    use windows::Win32::Foundation::{LPARAM, RECT};
    use windows::Win32::Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO};

    unsafe extern "system" fn collect(hmon: HMONITOR, _: HDC, _: *mut RECT, lparam: LPARAM) -> windows::core::BOOL {
        let list = &mut *(lparam.0 as *mut Vec<(RECT, bool)>);
        let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        if GetMonitorInfoW(hmon, &mut mi).as_bool() {
            list.push((mi.rcMonitor, mi.dwFlags & 1 != 0));
        }
        windows::core::BOOL(1)
    }
    let mut monitors: Vec<(RECT, bool)> = Vec::new();
    let _ = EnumDisplayMonitors(None, None, Some(collect), LPARAM(&mut monitors as *mut _ as isize));
    monitors
}

#[cfg(nuvoraos_windows)]
fn taskbar_monitor(monitors: &[(windows::Win32::Foundation::RECT, bool)], primary: bool, taskbar: &windows::Win32::Foundation::RECT) -> Option<windows::Win32::Foundation::RECT> {
    if primary {
        monitors.iter().find(|(_, is_primary)| *is_primary).map(|(r, _)| *r)
    } else {
        let width = taskbar.right - taskbar.left;
        monitors.iter().find(|(r, is_primary)| !*is_primary && r.left == taskbar.left && r.right == taskbar.right)
            .or_else(|| monitors.iter().find(|(r, is_primary)| !*is_primary && r.right - r.left == width))
            .or_else(|| monitors.iter().find(|(_, is_primary)| !*is_primary))
            .map(|(r, _)| *r)
    }
}

#[cfg(nuvoraos_windows)]
unsafe fn park_below_monitor(hwnd: windows::Win32::Foundation::HWND, primary: bool) {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowRect, SetWindowPos, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER};
    let mut cur = RECT::default();
    let _ = GetWindowRect(hwnd, &mut cur);
    let (x, y) = match taskbar_monitor(&monitor_rects(), primary, &cur) {
        Some(m) => (m.left, m.bottom),
        None => (-10000, -10000),
    };
    let _ = SetWindowPos(hwnd, None, x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
}

#[cfg(nuvoraos_windows)]
unsafe fn restore_tray_position(hwnd: windows::Win32::Foundation::HWND, primary: bool, saved: Option<windows::Win32::Foundation::RECT>) {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowRect, SetWindowPos, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER};

    if let Some(r) = saved {
        if rect_is_on_screen(&r) {
            let _ = SetWindowPos(hwnd, None, r.left, r.top, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
            return;
        }
    }

    let mut cur = RECT::default();
    let _ = GetWindowRect(hwnd, &mut cur);
    let h = cur.bottom - cur.top;
    let monitors = monitor_rects();
    let inside_a_monitor = monitors.iter().any(|(m, _)| cur.left >= m.left && cur.top >= m.top && cur.right <= m.right && cur.bottom <= m.bottom);
    if inside_a_monitor { return; }

    if let Some(mon) = taskbar_monitor(&monitors, primary, &cur) {
        let _ = SetWindowPos(hwnd, None, mon.left, mon.bottom - h, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
    }
}

#[cfg(nuvoraos_windows)]
/// The marker stores the user's own taskbar state from before we forced auto-hide,
/// so a crash can't lose it. Old markers just have "1".
fn marker_contents(original_state: i32) -> String {
    format!("abstate={original_state}")
}

#[cfg(nuvoraos_windows)]
fn parse_marker_state(contents: &str) -> Option<i32> {
    contents.trim().strip_prefix("abstate=")?.parse().ok()
}

#[cfg(nuvoraos_windows)]
/// Restores the taskbar after a session died with it hidden, using the state saved in the marker.
pub fn restore_taskbar_after_crash() {
    let saved = TASKBAR_MARKER
        .get()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|contents| parse_marker_state(&contents));
    if let Some(state) = saved {
        ORIGINAL_TASKBAR_STATE.store(state, std::sync::atomic::Ordering::Relaxed);
    }
    set_taskbar_visibility(true, true);
}

#[cfg(nuvoraos_windows)]
pub fn secondary_taskbars() -> Vec<windows::Win32::Foundation::HWND> {
    use windows::Win32::UI::WindowsAndMessaging::FindWindowExA;
    let mut taskbars = Vec::new();
    let mut previous = None;
    loop {
        let next = unsafe {
            FindWindowExA(None, previous, windows::core::PCSTR(c"Shell_SecondaryTrayWnd".as_ptr() as *const u8), windows::core::PCSTR::null())
        };
        match next {
            Ok(hwnd) if !hwnd.0.is_null() => {
                taskbars.push(hwnd);
                previous = Some(hwnd);
            }
            _ => break,
        }
    }
    taskbars
}

#[cfg(nuvoraos_windows)]
/// Real Windows build number, e.g. 19045 (10 22H2) or 22631 (11 23H2).
///
/// `GetVersionEx` reports 6.2 unless the process carries a compatibility
/// manifest, so ask ntdll directly. Cached: this never changes at runtime.
pub fn windows_build() -> u32 {
    static BUILD: OnceLock<u32> = OnceLock::new();
    *BUILD.get_or_init(|| unsafe {
        #[repr(C)]
        struct OsVersionInfoW {
            size: u32,
            major: u32,
            minor: u32,
            build: u32,
            platform: u32,
            csd: [u16; 128],
        }
        use windows::Win32::System::LibraryLoader::{GetModuleHandleA, GetProcAddress};

        let Ok(ntdll) = GetModuleHandleA(windows::core::PCSTR(c"ntdll.dll".as_ptr() as *const u8)) else { return 0 };
        let Some(proc) = GetProcAddress(ntdll, windows::core::PCSTR(c"RtlGetVersion".as_ptr() as *const u8)) else { return 0 };
        let rtl_get_version: unsafe extern "system" fn(*mut OsVersionInfoW) -> i32 =
            std::mem::transmute(proc);
        let mut info = OsVersionInfoW {
            size: std::mem::size_of::<OsVersionInfoW>() as u32,
            major: 0,
            minor: 0,
            build: 0,
            platform: 0,
            csd: [0; 128],
        };
        if rtl_get_version(&mut info) == 0 { info.build } else { 0 }
    })
}

#[cfg(nuvoraos_windows)]
/// Windows 11 is NT 10.0 build 22000 and up. Win10 tops out at 19045.
pub fn is_windows_11() -> bool {
    windows_build() >= 22000
}

#[cfg(nuvoraos_windows)]
/// Development switch: `NUVORAOS_KEEP_TASKBAR=1` keeps the Windows taskbar in place
/// while the dock runs, so working on NuvoraOS never leaves you without a taskbar.
/// Debug builds only — a release build ignores the variable entirely.
pub fn keep_taskbar_unhidden() -> bool {
    cfg!(debug_assertions) && std::env::var_os("NUVORAOS_KEEP_TASKBAR").is_some()
}

#[cfg(nuvoraos_windows)]
/// Whether the native taskbar is really out of the way.
///
/// Used to notice the shell painting the taskbar back over the dock: on
/// Windows 11 `SHAppBarMessage(ABM_SETSTATE)` is ignored and hovering the
/// bottom edge can bring the taskbar back, which then sits exactly on top of
/// the dock's pill and swallows every click meant for it.
pub fn taskbar_is_hidden() -> bool {
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{FindWindowA, GetWindowRect, IsWindowVisible};
        let Ok(tray) = FindWindowA(
            windows::core::PCSTR(c"Shell_TrayWnd".as_ptr() as *const u8),
            windows::core::PCSTR::null(),
        ) else {
            return true;
        };
        if !IsWindowVisible(tray).as_bool() {
            return true;
        }
        let mut rect = windows::Win32::Foundation::RECT::default();
        if GetWindowRect(tray, &mut rect).is_err() {
            return true;
        }
        !rect_is_on_screen(&rect)
    }
}

#[cfg(not(nuvoraos_windows))]
#[allow(dead_code)] // Windows-only caller; kept so call sites stay identical
pub fn taskbar_is_hidden() -> bool {
    true
}

#[cfg(nuvoraos_windows)]
pub fn set_taskbar_visibility(visible: bool, always_on_top: bool) {
    // Never touch the taskbar in a dev session that asked to keep it. Nothing is
    // hidden, so the shutdown path has nothing to undo and stays untouched.
    if !visible && keep_taskbar_unhidden() {
        return;
    }

    if visible {
        crate::state::NATIVE_TASKBAR_HIDDEN.store(false, std::sync::atomic::Ordering::SeqCst);
    }

    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{FindWindowA, ShowWindow, SW_HIDE, SW_SHOW, GetWindowRect};
        use windows::Win32::UI::Shell::{SHAppBarMessage, APPBARDATA, ABM_SETSTATE, ABM_GETSTATE};

        // Startup retries and display handlers can try to hide the taskbar after shutdown restored it.
        if !visible && crate::state::SHUTTING_DOWN.load(std::sync::atomic::Ordering::Relaxed) {
            return;
        }

        let tray_class = windows::core::PCSTR(c"Shell_TrayWnd".as_ptr() as *const u8);

        // Save original taskbar state before modifying
        if ORIGINAL_TASKBAR_STATE.load(std::sync::atomic::Ordering::Relaxed) == -1 {
            let mut get_abd = APPBARDATA { cbSize: std::mem::size_of::<APPBARDATA>() as u32, ..Default::default() };
            let original_state = SHAppBarMessage(ABM_GETSTATE, &mut get_abd);
            ORIGINAL_TASKBAR_STATE.store(original_state as i32, std::sync::atomic::Ordering::Relaxed);
        }

        // Crash marker: written when hidden so the next launch can undo it after a force kill.
        // Written after the original state is known so it can carry it.
        if visible {
            if let Some(p) = TASKBAR_MARKER.get() {
                let _ = std::fs::remove_file(p);
            }
        } else if let Some(p) = TASKBAR_MARKER.get() {
            if !p.exists() {
                let original = ORIGINAL_TASKBAR_STATE.load(std::sync::atomic::Ordering::Relaxed);
                let _ = std::fs::write(p, marker_contents(original));
            }
        }

        let state_val = if visible {
            let orig = ORIGINAL_TASKBAR_STATE.load(std::sync::atomic::Ordering::Relaxed);
            if orig != -1 {
                orig as isize
            } else if always_on_top {
                2
            } else {
                1
            }
        } else {
            1
        };

        // 1. Set the taskbar state (Auto-hide or Always-on-top)
        let mut abd = APPBARDATA { 
            cbSize: std::mem::size_of::<APPBARDATA>() as u32, 
            lParam: windows::Win32::Foundation::LPARAM(state_val), 
            ..Default::default() 
        };
        SHAppBarMessage(ABM_SETSTATE, &mut abd);

        // 2. Control visibility of the primary taskbar
        if let Ok(tray_hwnd) = FindWindowA(tray_class, windows::core::PCSTR::null()) {
            use windows::Win32::UI::WindowsAndMessaging::{IsWindowVisible, GetWindowLongA, SetWindowLongA, GWL_EXSTYLE, WS_EX_LAYERED, WS_EX_TRANSPARENT, SetLayeredWindowAttributes, LWA_ALPHA};
            if visible {
                // Revert any lingering WS_EX_LAYERED / WS_EX_TRANSPARENT left by
                // open_system_tray if the user quit before the tray thread cleaned up.
                let ex = GetWindowLongA(tray_hwnd, GWL_EXSTYLE);
                let cleaned = ex & !(WS_EX_LAYERED.0 as i32) & !(WS_EX_TRANSPARENT.0 as i32);
                if cleaned != ex {
                    let _ = SetWindowLongA(tray_hwnd, GWL_EXSTYLE, cleaned);
                    let _ = SetLayeredWindowAttributes(tray_hwnd, windows::Win32::Foundation::COLORREF(0), 255, LWA_ALPHA);
                }
                let saved = ORIGINAL_TRAY_RECT.lock().ok().and_then(|g| *g);
                restore_tray_position(tray_hwnd, true, saved);
                let _ = ShowWindow(tray_hwnd, SW_SHOW);

                {
                    use windows::Win32::Graphics::Gdi::{RedrawWindow, RDW_INVALIDATE, RDW_ALLCHILDREN, RDW_UPDATENOW, RDW_FRAME, RDW_ERASE};
                    let _ = RedrawWindow(Some(tray_hwnd), None, None, RDW_INVALIDATE | RDW_ALLCHILDREN | RDW_UPDATENOW | RDW_FRAME | RDW_ERASE);

                    use windows::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutA, HWND_BROADCAST, WM_SETTINGCHANGE, SMTO_ABORTIFHUNG};
                    use windows::Win32::Foundation::{WPARAM, LPARAM};
                    let param = c"TraySettings";
                    let mut result: usize = 0;
                    let _ = SendMessageTimeoutA(HWND_BROADCAST, WM_SETTINGCHANGE, WPARAM(0), LPARAM(param.as_ptr() as isize), SMTO_ABORTIFHUNG, 100, Some(&mut result));
                }
            } else {
                let has_rect = ORIGINAL_TRAY_RECT.lock().map(|g| g.is_some()).unwrap_or(false);
                if !has_rect {
                    let mut rect = windows::Win32::Foundation::RECT::default();
                    let _ = GetWindowRect(tray_hwnd, &mut rect);
                    if rect_is_on_screen(&rect) && IsWindowVisible(tray_hwnd).as_bool() {
                        if let Ok(mut guard) = ORIGINAL_TRAY_RECT.lock() {
                            *guard = Some(rect);
                        }
                    }
                }
                let _ = ShowWindow(tray_hwnd, SW_HIDE);
                // Move it far off-screen to prevent any "thin line" artifacts or flashes
                park_below_monitor(tray_hwnd, true);
            }
        }

        // 3. Control visibility of secondary taskbars (multi-monitor)
        for secondary_tray_hwnd in secondary_taskbars() {
            use windows::Win32::UI::WindowsAndMessaging::{IsWindowVisible};
            let key = secondary_tray_hwnd.0 as isize;
            if visible {
                let saved = ORIGINAL_SEC_TRAY_RECTS.lock().ok().and_then(|g| g.iter().find(|(k, _)| *k == key).map(|(_, r)| *r));
                restore_tray_position(secondary_tray_hwnd, false, saved);
                let _ = ShowWindow(secondary_tray_hwnd, SW_SHOW);
                {
                    use windows::Win32::Graphics::Gdi::{RedrawWindow, RDW_INVALIDATE, RDW_ALLCHILDREN, RDW_UPDATENOW, RDW_FRAME, RDW_ERASE};
                    let _ = RedrawWindow(Some(secondary_tray_hwnd), None, None, RDW_INVALIDATE | RDW_ALLCHILDREN | RDW_UPDATENOW | RDW_FRAME | RDW_ERASE);
                }
            } else {
                let has_sec_rect = ORIGINAL_SEC_TRAY_RECTS.lock().map(|g| g.iter().any(|(k, _)| *k == key)).unwrap_or(false);
                if !has_sec_rect {
                    let mut rect = windows::Win32::Foundation::RECT::default();
                    let _ = GetWindowRect(secondary_tray_hwnd, &mut rect);
                    if rect_is_on_screen(&rect) && IsWindowVisible(secondary_tray_hwnd).as_bool() {
                        if let Ok(mut guard) = ORIGINAL_SEC_TRAY_RECTS.lock() {
                            guard.push((key, rect));
                        }
                    }
                }
                let _ = ShowWindow(secondary_tray_hwnd, SW_HIDE);
                park_below_monitor(secondary_tray_hwnd, false);
            }
        }

        if visible {
            use windows::Win32::UI::WindowsAndMessaging::{SendMessageTimeoutW, HWND_BROADCAST, WM_SETTINGCHANGE, SMTO_ABORTIFHUNG};
            let setting: Vec<u16> = "TraySettings".encode_utf16().chain(std::iter::once(0)).collect();
            let _ = SendMessageTimeoutW(
                HWND_BROADCAST,
                WM_SETTINGCHANGE,
                windows::Win32::Foundation::WPARAM(0),
                windows::Win32::Foundation::LPARAM(setting.as_ptr() as isize),
                SMTO_ABORTIFHUNG,
                1000,
                None,
            );
        }
    }
}

#[cfg(nuvoraos_windows)]
pub fn exe_description(path: &str) -> Option<String> {
    use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
    static CACHE: OnceLock<std::sync::Mutex<std::collections::HashMap<String, Option<String>>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    if let Some(hit) = cache.lock().ok().and_then(|c| c.get(path).cloned()) {
        return hit;
    }

    let result = unsafe {
        let wide = |s: &str| -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() };
        let path_w = wide(path);
        let size = GetFileVersionInfoSizeW(windows::core::PCWSTR(path_w.as_ptr()), None);
        if size == 0 {
            None
        } else {
            let mut buf = vec![0u8; size as usize];
            if GetFileVersionInfoW(windows::core::PCWSTR(path_w.as_ptr()), None, size, buf.as_mut_ptr() as *mut _).is_err() {
                None
            } else {
                let query = |sub: &str| -> Option<(*mut std::ffi::c_void, u32)> {
                    let sub_w = wide(sub);
                    let mut ptr: *mut std::ffi::c_void = std::ptr::null_mut();
                    let mut len = 0u32;
                    let ok = VerQueryValueW(buf.as_ptr() as *const _, windows::core::PCWSTR(sub_w.as_ptr()), &mut ptr, &mut len);
                    if ok.as_bool() && !ptr.is_null() && len > 0 { Some((ptr, len)) } else { None }
                };
                query("\\VarFileInfo\\Translation").and_then(|(ptr, _)| {
                    let lang = *(ptr as *const u16);
                    let codepage = *(ptr as *const u16).add(1);
                    let (desc, _) = query(&format!("\\StringFileInfo\\{:04x}{:04x}\\FileDescription", lang, codepage))?;
                    let s = String::from_utf16_lossy(windows::core::PCWSTR(desc as *const u16).as_wide()).trim().to_string();
                    if s.is_empty() { None } else { Some(s) }
                })
            }
        }
    };

    if let Ok(mut c) = cache.lock() { c.insert(path.to_string(), result.clone()); }
    result
}

#[cfg(nuvoraos_windows)]
pub unsafe fn icon_from_absolute_pidl(pidl: *const windows::Win32::UI::Shell::Common::ITEMIDLIST) -> Option<String> {
    use windows::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON, SHGFI_PIDL};
    use windows::Win32::UI::WindowsAndMessaging::DestroyIcon;
    let mut shfi: SHFILEINFOW = std::mem::zeroed();
    let res = SHGetFileInfoW(
        windows::core::PCWSTR(pidl as *const u16),
        Default::default(),
        Some(&mut shfi),
        std::mem::size_of::<SHFILEINFOW>() as u32,
        SHGFI_ICON | SHGFI_LARGEICON | SHGFI_PIDL,
    );
    if res != 0 && !shfi.hIcon.is_invalid() {
        let b64 = icon_to_base64(shfi.hIcon);
        let _ = DestroyIcon(shfi.hIcon);
        b64
    } else {
        None
    }
}

#[cfg(nuvoraos_windows)]
pub unsafe fn icon_from_parsing_name(name: &str) -> Option<String> {
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::UI::Shell::SHParseDisplayName;
    let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    let mut pidl = std::ptr::null_mut();
    SHParseDisplayName(windows::core::PCWSTR(wide.as_ptr()), None, &mut pidl, 0, None).ok()?;
    if pidl.is_null() { return None; }
    let icon = icon_from_absolute_pidl(pidl);
    CoTaskMemFree(Some(pidl as *const _));
    icon
}

#[cfg(nuvoraos_windows)]
pub unsafe fn icon_to_base64(hicon: HICON) -> Option<String> {
    let factory: IWICImagingFactory = CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER).ok()?;
    let bitmap = factory.CreateBitmapFromHICON(hicon).ok()?;
    
    let stream = CreateStreamOnHGlobal(HGLOBAL(std::ptr::null_mut()), true).ok()?;
    let encoder = factory.CreateEncoder(&GUID_ContainerFormatPng, std::ptr::null()).ok()?;
    encoder.Initialize(&stream, WICBitmapEncoderNoCache).ok()?;
    
    let mut frame = None;
    encoder.CreateNewFrame(&mut frame, std::ptr::null_mut()).ok()?;
    let frame = frame?;
    frame.Initialize(None).ok()?;
    
    let (mut width, mut height) = (0u32, 0u32);
    bitmap.GetSize(&mut width, &mut height).ok()?;
    frame.SetSize(width, height).ok()?;
    
    let mut format = GUID_WICPixelFormat32bppPBGRA;
    frame.SetPixelFormat(&mut format).ok()?;
    
    frame.WriteSource(&bitmap, std::ptr::null()).ok()?;
    frame.Commit().ok()?;
    encoder.Commit().ok()?;
    
    let mut statstg = windows::Win32::System::Com::STATSTG::default();
    stream.Stat(&mut statstg, windows::Win32::System::Com::STATFLAG_NONAME).ok()?;
    let hglobal = GetHGlobalFromStream(&stream).ok()?;
    let ptr = windows::Win32::System::Memory::GlobalLock(hglobal);
    if ptr.is_null() {
        return None;
    }
    let alloc_size = windows::Win32::System::Memory::GlobalSize(hglobal);
    let size = (statstg.cbSize as usize).min(alloc_size);
    if size == 0 {
        let _ = windows::Win32::System::Memory::GlobalUnlock(hglobal);
        return None;
    }
    let data = std::slice::from_raw_parts(ptr as *const u8, size);
    let png_bytes = data.to_vec();

    let _ = windows::Win32::System::Memory::GlobalUnlock(hglobal);

    let normalized = normalize_icon_padding(&png_bytes).unwrap_or(png_bytes);
    let base64_str = general_purpose::STANDARD.encode(&normalized);

    Some(format!("data:image/png;base64,{}", base64_str))
}

#[cfg(nuvoraos_windows)]
/// Icons pulled from the shell are not consistent: some fill the whole canvas,
/// others (especially Store apps and PWAs) come with a huge transparent border.
/// This crops the empty border and re-centres the artwork so every icon has a
/// similar optical size.
///
/// It must never make artwork smaller: an icon that already fills its canvas is
/// returned untouched. The previous version padded *every* icon out to 82% of a
/// larger canvas, which is why freshly added apps looked like tiny stamps
/// floating inside the dock plate.
fn normalize_icon_padding(png_bytes: &[u8]) -> Option<Vec<u8>> {
    // Artwork this big already looks right; leave it alone.
    const NOOP_RATIO: f64 = 0.80;
    // What a padded icon is scaled up to.
    const TARGET_FILL_RATIO: f64 = 0.88;

    let img = image::load_from_memory(png_bytes).ok()?;
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();

    let mut minx = w;
    let mut miny = h;
    let mut maxx: i64 = 0;
    let mut maxy: i64 = 0;
    let mut found = false;
    for y in 0..h {
        for x in 0..w {
            if rgba.get_pixel(x, y)[3] > 10 {
                found = true;
                if x < minx { minx = x; }
                if (x as i64) > maxx { maxx = x as i64; }
                if y < miny { miny = y; }
                if (y as i64) > maxy { maxy = y as i64; }
            }
        }
    }
    if !found { return None; }

    let content_w = (maxx as u32).saturating_sub(minx) + 1;
    let content_h = (maxy as u32).saturating_sub(miny) + 1;
    let content_max = content_w.max(content_h);
    let base_size = w.min(h);
    let current_ratio = content_max as f64 / base_size as f64;

    // Already fills the canvas (normal exe / shell icon): keep the bytes as-is.
    if current_ratio >= NOOP_RATIO {
        return None;
    }

    let canvas_size = (content_max as f64 / TARGET_FILL_RATIO).round().max(1.0) as u32;
    let scale = canvas_size as f64 / content_max as f64;
    let target_w = ((content_w as f64 * scale).round() as u32).max(1);
    let target_h = ((content_h as f64 * scale).round() as u32).max(1);

    let cropped = image::imageops::crop_imm(&rgba, minx, miny, content_w, content_h).to_image();
    // Upscaling keeps the artwork crisp instead of just adding more empty space.
    let scaled = image::imageops::resize(
        &cropped,
        target_w,
        target_h,
        image::imageops::FilterType::Lanczos3,
    );

    let mut canvas = image::RgbaImage::new(canvas_size, canvas_size);
    let ox = ((canvas_size.saturating_sub(target_w)) / 2) as i64;
    let oy = ((canvas_size.saturating_sub(target_h)) / 2) as i64;
    image::imageops::overlay(&mut canvas, &scaled, ox, oy);

    let mut out: Vec<u8> = Vec::new();
    image::DynamicImage::ImageRgba8(canvas)
        .write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
        .ok()?;
    Some(out)
}

pub fn get_now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}

fn settings_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, serde_json::Value>> {
    crate::state::SETTINGS_CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

/// Read settings.json as a settings map.
///
/// Notepad, PowerShell's `Set-Content -Encoding UTF8` and several Android/cloud
/// sync tools write a UTF-8 BOM. `serde_json` rejects the leading U+FEFF, so the
/// whole file used to be treated as empty: every setting silently reverted to
/// its default (theme, position, AI keys, ...) even though the JSON was valid.
/// Strip the BOM before parsing so a hand-edited file keeps working.
pub fn read_settings_map(
    path: &std::path::Path,
) -> Option<std::collections::HashMap<String, serde_json::Value>> {
    let content = std::fs::read_to_string(path).ok()?;
    let content = content.strip_prefix('\u{feff}').unwrap_or(&content);
    serde_json::from_str(content).ok()
}

/// Load settings.json into the in-memory cache. Call once at startup.
pub fn init_settings_cache(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Some(path) = app.path().app_config_dir().ok().map(|p| p.join("settings.json")) {
        if let Some(settings) = read_settings_map(&path) {
            if let Ok(mut cache) = settings_cache().lock() {
                *cache = settings;
            }
        }
    }
}

/// Replace the entire settings cache (used by the file watcher on external changes).
pub fn replace_settings_cache(new_settings: std::collections::HashMap<String, serde_json::Value>) {
    if let Ok(mut cache) = settings_cache().lock() {
        *cache = new_settings;
    }
}

pub fn get_nuvoraos_scale(_app: &tauri::AppHandle) -> f64 {
    get_setting_str(_app, "nuvoraos-scale")
        .and_then(|s| s.parse::<f64>().ok())
        .unwrap_or(1.0)
}

/// Read any scalar value from the settings cache as a string. Returns None if
/// the key is absent.
///
/// settings.json can hold a boolean or a number: an imported profile, an older
/// build or a hand edit may store `false` instead of `"false"`. Returning None
/// for those made every `get_setting_str(...) == "false"` check silently fall
/// back to the default, so a toggle like "automatic performance mode" could not
/// be turned off.
pub fn get_setting_str(_app: &tauri::AppHandle, key: &str) -> Option<String> {
    let cache = crate::state::SETTINGS_CACHE.get()?;
    let guard = cache.lock().ok()?;
    match guard.get(key)? {
        serde_json::Value::String(s) => Some(s.clone()),
        serde_json::Value::Bool(b) => Some(b.to_string()),
        serde_json::Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

#[cfg(nuvoraos_windows)]
/// Re-assert HWND_TOPMOST without activating the window.
///
/// This used to run unconditionally every time the hit-test flipped the window
/// between click-through and interactive - i.e. on every notch/dock hover. Each
/// call issued a `SetWindowPos` plus two `SetWindowLongPtrW` writes on a live
/// WebView2 window, and WebView2 reacts to an external style change by tearing
/// down and rebuilding its composition surface. That was the ~70 ms hitch felt
/// exactly when the notch started to open. Nothing changes now unless the
/// window has actually lost topmost or one of the two styles, so the common
/// case is two cheap reads and no window mutation at all.
pub fn re_assert_topmost(hwnd: HWND) {
    unsafe {
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos,
            GWL_EXSTYLE, HWND_TOPMOST, SWP_NOMOVE, SWP_NOSIZE,
            SWP_NOACTIVATE, SWP_NOSENDCHANGING, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
            WS_EX_TOPMOST,
        };
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as usize;

        // Only touch the z-order when the topmost flag is actually missing. A
        // window that is already topmost does not need a SetWindowPos: Windows
        // keeps it in the topmost band, and re-issuing the call just makes
        // WebView2 rebuild its composition surface (the open hitch).
        if (ex & WS_EX_TOPMOST.0 as usize) == 0 {
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0, 0, 0, 0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOSENDCHANGING,
            );
        }

        // Re-stamp NOACTIVATE + TOOLWINDOW only when they are missing: HWND_TOPMOST
        // can cause these to be reset by the shell on some Windows builds, but
        // writing them on an unchanged window forces WebView2 to rebuild.
        let keep_focusable = crate::state::KEYBOARD_FOCUS_HWND.load(std::sync::atomic::Ordering::Relaxed) == hwnd.0 as isize;
        let noactivate = if keep_focusable { 0 } else { WS_EX_NOACTIVATE.0 as usize };
        let want = ex | noactivate | WS_EX_TOOLWINDOW.0 as usize;
        if want != ex {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, want as isize);
        }
    }
}

#[cfg(nuvoraos_windows)]
/// Put an already-topmost window back into the topmost band and repaint it.
///
/// Show Desktop (Win+D) and Minimize All (Win+M) re-composite the whole
/// session in one step. NuvoraOS's dock and notch are transparent.
/// DirectComposition windows that sit above everything, so DWM has no reason
/// to redraw them - and WebView2's visual is not a GDI surface, so nothing
/// invalidates it either. The window keeps `WS_EX_TOPMOST` and stays
/// `IsWindowVisible`/`IsIconic` == false, yet its pixels are gone until the
/// next hover forces a frame. That is the "dock/notch disappeared after
/// Win+D" bug.
///
/// Unlike `re_assert_topmost` this deliberately re-issues the z-order call
/// even when the flag is already set: re-inserting the window into the
/// topmost band is what makes DWM rebuild its composition surface, and that
/// rebuild is exactly what brings the pixels back. `RedrawWindow` covers the
/// non-composition parts (the tray flyout child windows) and `DwmFlush`
/// pushes the result out before the caller returns.
pub fn refresh_topmost_surface(hwnd: HWND) {
    unsafe {
        use windows::Win32::Graphics::Dwm::DwmFlush;
        use windows::Win32::Graphics::Gdi::{
            RedrawWindow, RDW_ALLCHILDREN, RDW_ERASE, RDW_FRAME, RDW_INVALIDATE, RDW_UPDATENOW,
        };
        use windows::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOSENDCHANGING,
        };

        let _ = SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            0, 0, 0, 0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOSENDCHANGING,
        );
        let _ = RedrawWindow(
            Some(hwnd),
            None,
            None,
            RDW_INVALIDATE | RDW_ALLCHILDREN | RDW_UPDATENOW | RDW_FRAME | RDW_ERASE,
        );
        let _ = DwmFlush();
    }
}

#[cfg(nuvoraos_windows)]
pub(crate) fn mostly_painted(pixels: &[u8]) -> bool {
    pixels.as_chunks::<4>().0.iter().step_by(7).filter(|c| c[0] != 0 || c[1] != 0 || c[2] != 0).count() * 50 > pixels.len() / 28
}

#[cfg(nuvoraos_windows)]
fn encode_thumbnail(mut pixels: Vec<u8>, width: u32, height: u32, max_width: u32, max_height: u32) -> Option<String> {
    for chunk in pixels.as_chunks_mut::<4>().0 {
        chunk.swap(0, 2);
        chunk[3] = 255;
    }
    let mut img = image::RgbaImage::from_raw(width, height, pixels)?;
    if img.width() > max_width || img.height() > max_height {
        let dyn_img = image::DynamicImage::ImageRgba8(img);
        img = dyn_img.resize(max_width, max_height, image::imageops::FilterType::Triangle).into_rgba8();
    }
    let mut buf = std::io::Cursor::new(Vec::new());
    image::write_buffer_with_format(&mut buf, &img, img.width(), img.height(), image::ColorType::Rgba8, image::ImageFormat::Png).ok()?;
    use base64::Engine;
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(buf.into_inner())))
}

#[cfg(nuvoraos_windows)]
/// Captures an HWND to a base64-encoded PNG thumbnail, scaling it down if it exceeds max_width x max_height.
pub fn capture_hwnd_to_base64(hwnd: HWND, max_width: u32, max_height: u32) -> Option<String> {
    capture_hwnd_to_base64_inner(hwnd, max_width, max_height, true)
}

#[cfg(nuvoraos_windows)]
/// Same as [`capture_hwnd_to_base64`] but never uses Windows Graphics Capture.
///
/// WGC asks Windows to composite the window into our frame pool, and on Windows
/// 11 that draws the bright yellow "this window is being captured" border for
/// as long as the session lives. `SetIsBorderRequired(false)` suppresses it when
/// the `graphicsCapture` capability is present, but the border can still flash
/// on systems where the call is accepted yet the frame is presented a tick
/// later. Foreground changes (alt-tab) used to warm the thumbnail cache through
/// WGC, so simply switching windows flashed the border. Warming with the
/// border-free PrintWindow path keeps previews warm without ever capturing the
/// window the user is looking at through WGC.
pub fn capture_hwnd_to_base64_no_wgc(hwnd: HWND, max_width: u32, max_height: u32) -> Option<String> {
    capture_hwnd_to_base64_inner(hwnd, max_width, max_height, false)
}

#[cfg(nuvoraos_windows)]
fn capture_hwnd_to_base64_inner(hwnd: HWND, max_width: u32, max_height: u32, allow_wgc: bool) -> Option<String> {
    unsafe {
        use windows::Win32::Foundation::RECT;
        use windows::Win32::Graphics::Gdi::{
            CreateCompatibleDC, CreateCompatibleBitmap, SelectObject, DeleteObject, DeleteDC,
            GetDC, ReleaseDC, GetDIBits, BitBlt, SRCCOPY, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HDC,
        };
        use windows::Win32::UI::WindowsAndMessaging::{GetWindowPlacement, WINDOWPLACEMENT, IsWindow};
        use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
        #[link(name = "user32")]
        extern "system" { pub fn PrintWindow(hwnd: HWND, hdcBlt: HDC, nFlags: u32) -> i32; }

        if !IsWindow(Some(hwnd)).as_bool() { return None; }

        if allow_wgc {
            if let Some((pixels, w, h)) = crate::capture::capture_window_bgra(hwnd) {
                if mostly_painted(&pixels) {
                    if let Some(png) = encode_thumbnail(pixels, w, h, max_width, max_height) {
                        return Some(png);
                    }
                }
            }
        }

        let mut rect = RECT::default();
        let _ = DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &mut rect as *mut _ as *mut _, std::mem::size_of::<RECT>() as u32);
        if rect.right == 0 && rect.bottom == 0 && windows::Win32::UI::WindowsAndMessaging::GetWindowRect(hwnd, &mut rect).is_err() { return None; }
        let mut width = rect.right - rect.left;
        let mut height = rect.bottom - rect.top;
        if width <= 10 || height <= 10 {
            let mut wp = WINDOWPLACEMENT { length: std::mem::size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
            if GetWindowPlacement(hwnd, &mut wp).is_ok() {
                width = wp.rcNormalPosition.right - wp.rcNormalPosition.left;
                height = wp.rcNormalPosition.bottom - wp.rcNormalPosition.top;
            }
        }
        if width <= 100 || height <= 100 || width > 7680 || height > 4320 { return None; }

        let hdc_screen = GetDC(None);
        let hdc_mem = CreateCompatibleDC(Some(hdc_screen));
        let hbm_mem = CreateCompatibleBitmap(hdc_screen, width, height);
        let h_old = SelectObject(hdc_mem, hbm_mem.into());
        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [windows::Win32::Graphics::Gdi::RGBQUAD::default(); 1],
        };
        let mut pixels = vec![0u8; (width * height * 4) as usize];
        let mut read_bits = |pixels: &mut Vec<u8>| {
            GetDIBits(hdc_mem, hbm_mem, 0, height as u32, Some(pixels.as_mut_ptr() as *mut _), &mut bmi, DIB_RGB_COLORS) != 0
                && pixels.as_chunks::<4>().0.iter().step_by(7).filter(|c| c[0] != 0 || c[1] != 0 || c[2] != 0).count() * 50 > pixels.len() / 28
        };

        let mut captured = PrintWindow(hwnd, hdc_mem, 2) != 0 && read_bits(&mut pixels);
        // PrintWindow fails on elevated and GPU-composited windows, so copy from the screen.
        if !captured {
            let center = windows::Win32::Foundation::POINT { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
            let top = windows::Win32::UI::WindowsAndMessaging::WindowFromPoint(center);
            let on_top = windows::Win32::UI::WindowsAndMessaging::GetAncestor(top, windows::Win32::UI::WindowsAndMessaging::GA_ROOT) == hwnd;
            if on_top && BitBlt(hdc_mem, 0, 0, width, height, Some(hdc_screen), rect.left, rect.top, SRCCOPY).is_ok() {
                captured = read_bits(&mut pixels);
            }
        }

        let mut result = None;
        if captured {
            for chunk in pixels.as_chunks_mut::<4>().0 {
                chunk.swap(0, 2);
                chunk[3] = 255;
            }
            if let Ok(Some(png_base64)) = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                if let Some(mut img) = image::RgbaImage::from_raw(width as u32, height as u32, pixels) {
                    if img.width() > max_width || img.height() > max_height {
                        let dyn_img = image::DynamicImage::ImageRgba8(img);
                        img = dyn_img.resize(max_width, max_height, image::imageops::FilterType::Triangle).into_rgba8();
                    }
                    let mut buf = std::io::Cursor::new(Vec::new());
                    if image::write_buffer_with_format(&mut buf, &img, img.width(), img.height(), image::ColorType::Rgba8, image::ImageFormat::Png).is_ok() {
                        use base64::Engine;
                        let b64 = base64::engine::general_purpose::STANDARD.encode(buf.into_inner());
                        return Some(format!("data:image/png;base64,{}", b64));
                    }
                }
                None
            })) {
                result = Some(png_base64);
            }
        }
        SelectObject(hdc_mem, h_old);
        let _ = DeleteObject(hbm_mem.into());
        let _ = DeleteDC(hdc_mem);
        ReleaseDC(None, hdc_screen);

        result
    }
}

#[cfg(nuvoraos_windows)]
struct CapturedMonitor {
    width: u32,
    height: u32,
    rgb: Vec<u8>,
}

#[cfg(nuvoraos_windows)]
static SNIP_BUFFER: std::sync::Mutex<Option<CapturedMonitor>> = std::sync::Mutex::new(None);

#[cfg(nuvoraos_windows)]
pub fn clear_snip_buffer() {
    if let Ok(mut guard) = SNIP_BUFFER.lock() {
        *guard = None;
    }
}

#[cfg(not(nuvoraos_windows))]
pub fn clear_snip_buffer() {}

#[cfg(nuvoraos_windows)]
fn capture_monitor_rgb(cursor_x: i32, cursor_y: i32) -> Option<(i32, i32, u32, u32, Vec<u8>)> {
    unsafe {
        use windows::Win32::Foundation::POINT;
        use windows::Win32::Graphics::Gdi::{
            BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
            GetDIBits, GetMonitorInfoW, MonitorFromPoint, ReleaseDC, SelectObject, BITMAPINFO,
            BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, MONITORINFO, MONITOR_DEFAULTTONEAREST,
            SRCCOPY,
        };

        let hmon = MonitorFromPoint(POINT { x: cursor_x, y: cursor_y }, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(hmon, &mut mi).as_bool() {
            return None;
        }
        let mx = mi.rcMonitor.left;
        let my = mi.rcMonitor.top;
        let width = mi.rcMonitor.right - mi.rcMonitor.left;
        let height = mi.rcMonitor.bottom - mi.rcMonitor.top;
        if width <= 0 || height <= 0 || width > 12000 || height > 12000 {
            return None;
        }

        let hdc_screen = GetDC(None);
        let hdc_mem = CreateCompatibleDC(Some(hdc_screen));
        let hbm_mem = CreateCompatibleBitmap(hdc_screen, width, height);
        let h_old = SelectObject(hdc_mem, hbm_mem.into());
        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                biSizeImage: 0,
                biXPelsPerMeter: 0,
                biYPelsPerMeter: 0,
                biClrUsed: 0,
                biClrImportant: 0,
            },
            bmiColors: [windows::Win32::Graphics::Gdi::RGBQUAD::default(); 1],
        };
        let mut pixels = vec![0u8; (width as usize) * (height as usize) * 4];
        let blt = BitBlt(hdc_mem, 0, 0, width, height, Some(hdc_screen), mx, my, SRCCOPY).is_ok();
        let read = blt
            && GetDIBits(
                hdc_mem,
                hbm_mem,
                0,
                height as u32,
                Some(pixels.as_mut_ptr() as *mut _),
                &mut bmi,
                DIB_RGB_COLORS,
            ) != 0;
        SelectObject(hdc_mem, h_old);
        let _ = DeleteObject(hbm_mem.into());
        let _ = DeleteDC(hdc_mem);
        ReleaseDC(None, hdc_screen);
        if !read {
            return None;
        }

        let mut rgb = Vec::with_capacity((width as usize) * (height as usize) * 3);
        for chunk in pixels.as_chunks::<4>().0 {
            rgb.push(chunk[2]);
            rgb.push(chunk[1]);
            rgb.push(chunk[0]);
        }
        Some((mx, my, width as u32, height as u32, rgb))
    }
}

#[cfg(nuvoraos_windows)]
fn encode_rgb_jpeg_data_url(
    rgb: Vec<u8>,
    width: u32,
    height: u32,
    max_width: u32,
    quality: u8,
) -> Option<String> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let img = image::RgbImage::from_raw(width, height, rgb)?;
        let dyn_img = image::DynamicImage::ImageRgb8(img);
        let dyn_img = if dyn_img.width() > max_width {
            let target_h = ((dyn_img.height() as f32 * (max_width as f32 / dyn_img.width() as f32))
                .round() as u32)
                .max(1);
            dyn_img.resize_exact(max_width, target_h, image::imageops::FilterType::Triangle)
        } else {
            dyn_img
        };
        let mut buf = Vec::with_capacity(180_000);
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, quality);
        encoder.encode_image(&dyn_img).ok()?;
        use base64::Engine;
        Some(format!(
            "data:image/jpeg;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(buf)
        ))
    }))
    .ok()
    .flatten()
}

#[cfg(nuvoraos_windows)]
/// Active monitor screenshot as a compact JPEG data URL for the pet's
/// "scan screen & ask" action.
pub fn capture_screen_to_data_url(cursor_x: i32, cursor_y: i32, max_width: u32) -> Option<String> {
    let (_mx, _my, width, height, rgb) = capture_monitor_rgb(cursor_x, cursor_y)?;
    encode_rgb_jpeg_data_url(rgb, width, height, max_width.clamp(320, 2048), 82)
}

#[cfg(not(nuvoraos_windows))]
pub fn capture_screen_to_data_url(_cursor_x: i32, _cursor_y: i32, _max_width: u32) -> Option<String> {
    None
}

#[cfg(nuvoraos_windows)]
/// Captures the monitor containing `(cursor_x, cursor_y)`, stores its full-res
/// RGB buffer for crisp cropping, and returns `(preview_data_url, mon_x, mon_y, mon_w, mon_h)`.
pub fn capture_active_monitor_for_snip(
    cursor_x: i32,
    cursor_y: i32,
) -> Option<(String, i32, i32, u32, u32)> {
    let (mx, my, width, height, rgb) = capture_monitor_rgb(cursor_x, cursor_y)?;
    let preview_rgb = rgb.clone();
    let preview = encode_rgb_jpeg_data_url(preview_rgb, width, height, 1600, 78)?;
    if let Ok(mut guard) = SNIP_BUFFER.lock() {
        *guard = Some(CapturedMonitor { width, height, rgb });
    }
    Some((preview, mx, my, width, height))
}

#[cfg(not(nuvoraos_windows))]
pub fn capture_active_monitor_for_snip(
    _cursor_x: i32,
    _cursor_y: i32,
) -> Option<(String, i32, i32, u32, u32)> {
    None
}

#[cfg(nuvoraos_windows)]
/// Takes and frees `SNIP_BUFFER`, crops the normalized rectangle, and returns a JPEG data URL.
pub fn crop_snip_buffer(nx: f64, ny: f64, nw: f64, nh: f64, max_width: u32) -> Option<String> {
    let captured = SNIP_BUFFER.lock().ok()?.take()?;
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let img = image::RgbImage::from_raw(captured.width, captured.height, captured.rgb)?;
        let x0 = ((nx.clamp(0.0, 1.0) * captured.width as f64).floor() as u32)
            .min(captured.width.saturating_sub(1));
        let y0 = ((ny.clamp(0.0, 1.0) * captured.height as f64).floor() as u32)
            .min(captured.height.saturating_sub(1));
        let cw = ((nw.clamp(0.0, 1.0) * captured.width as f64).ceil() as u32)
            .max(1)
            .min(captured.width - x0);
        let ch = ((nh.clamp(0.0, 1.0) * captured.height as f64).ceil() as u32)
            .max(1)
            .min(captured.height - y0);
        let cropped = image::imageops::crop_imm(&img, x0, y0, cw, ch).to_image();
        let dyn_img = image::DynamicImage::ImageRgb8(cropped);
        let cap = max_width.clamp(320, 2048);
        let dyn_img = if dyn_img.width() > cap {
            let target_h = ((dyn_img.height() as f32 * (cap as f32 / dyn_img.width() as f32))
                .round() as u32)
                .max(1);
            dyn_img.resize_exact(cap, target_h, image::imageops::FilterType::Triangle)
        } else {
            dyn_img
        };
        let mut buf = Vec::with_capacity(140_000);
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 86);
        encoder.encode_image(&dyn_img).ok()?;
        use base64::Engine;
        Some(format!(
            "data:image/jpeg;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(buf)
        ))
    }))
    .ok()
    .flatten()
}

#[cfg(not(nuvoraos_windows))]
pub fn crop_snip_buffer(_nx: f64, _ny: f64, _nw: f64, _nh: f64, _max_width: u32) -> Option<String> {
    None
}

#[cfg(nuvoraos_windows)]
/// Reads currently selected text from the focused window.
/// Primary path uses UI Automation `TextPattern::GetSelection` (zero clipboard side effects).
/// Fallback path synthesizes Ctrl+C with clipboard save/restore and history suppression.
#[allow(dead_code)]
pub fn capture_selected_text_windows() -> Option<String> {
    unsafe {
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_MULTITHREADED,
        };
        use windows::Win32::System::DataExchange::GetClipboardSequenceNumber;
        use windows::Win32::UI::Accessibility::{
            CUIAutomation, IUIAutomation, IUIAutomationTextPattern, UIA_TextPatternId,
        };
        use windows::Win32::UI::Input::KeyboardAndMouse::{
            GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT,
            KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN,
        };

        let com_ok = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        let uia_text = (|| -> Option<String> {
            let uia: IUIAutomation =
                CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()?;
            let el = uia.GetFocusedElement().ok()?;
            let pat: IUIAutomationTextPattern = el.GetCurrentPatternAs(UIA_TextPatternId).ok()?;
            let ranges = pat.GetSelection().ok()?;
            let count = ranges.Length().ok()?;
            if count <= 0 {
                return None;
            }
            let mut out = String::new();
            for i in 0..count.min(4) {
                if let Ok(r) = ranges.GetElement(i) {
                    if let Ok(bstr) = r.GetText(4096) {
                        let s = bstr.to_string();
                        if !s.is_empty() {
                            if !out.is_empty() {
                                out.push('\n');
                            }
                            out.push_str(&s);
                        }
                    }
                }
            }
            let trimmed = out.trim();
            if trimmed.chars().count() >= 2 && trimmed.chars().count() <= 4000 {
                Some(trimmed.to_string())
            } else {
                None
            }
        })();
        if com_ok {
            CoUninitialize();
        }

        if uia_text.is_some() {
            return uia_text;
        }

        // Bail if Alt/Win keys are held to avoid triggering OS shortcuts.
        let down = |vk: VIRTUAL_KEY| (GetAsyncKeyState(vk.0 as i32) as u16 & 0x8000) != 0;
        if down(VK_MENU) || down(VK_LWIN) || down(VK_RWIN) {
            return None;
        }

        let prev_clip = crate::clipboard::read_clipboard_unicode();
        let seq_before = GetClipboardSequenceNumber();
        crate::clipboard::suppress_for_ms(800);

        let key_input = |vk: u16, up: bool| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(vk),
                    wScan: 0,
                    dwFlags: if up {
                        KEYEVENTF_KEYUP
                    } else {
                        Default::default()
                    },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let inputs = [
            key_input(VK_CONTROL.0, false),
            key_input(b'C' as u16, false),
            key_input(b'C' as u16, true),
            key_input(VK_CONTROL.0, true),
        ];
        SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);

        let mut captured: Option<String> = None;
        for _ in 0..8 {
            std::thread::sleep(std::time::Duration::from_millis(15));
            if GetClipboardSequenceNumber() != seq_before {
                captured = crate::clipboard::read_clipboard_unicode();
                break;
            }
        }

        // Restore previous clipboard content quietly if something changed.
        if let Some(ref prev) = prev_clip {
            if captured.is_some() {
                crate::clipboard::suppress_for_ms(500);
                let _ = crate::clipboard::write_clipboard_unicode(prev);
            }
        }

        let text = captured?;
        let trimmed = text.trim();
        if trimmed.chars().count() >= 2 && trimmed.chars().count() <= 4000 {
            Some(trimmed.to_string())
        } else {
            None
        }
    }
}

#[cfg(not(nuvoraos_windows))]
pub fn capture_selected_text_windows() -> Option<String> {
    None
}

#[cfg(nuvoraos_windows)]
/// Icon file a shortcut declares for itself (Firefox web apps, customized shortcuts).
/// Only real image files, icon references into exes/DLLs are ignored.
pub fn get_shortcut_icon_location(path: &str) -> Option<String> {
    unsafe {
        let shell_link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_ALL).ok()?;
        let persist_file: IPersistFile = shell_link.cast().ok()?;
        let wide_path: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
        persist_file.Load(windows::core::PCWSTR(wide_path.as_ptr()), windows::Win32::System::Com::STGM(0)).ok()?;

        let mut buffer = [0u16; 512];
        let mut index = 0i32;
        shell_link.GetIconLocation(&mut buffer, &mut index).ok()?;

        let raw = String::from_utf16_lossy(&buffer).trim_matches(char::from(0)).trim().to_string();
        if raw.is_empty() { return None; }

        let location = expand_env_vars(&raw);
        let ext = std::path::Path::new(&location).extension()?.to_str()?.to_lowercase();
        if !matches!(ext.as_str(), "ico" | "png" | "jpg" | "jpeg" | "bmp" | "webp" | "gif") { return None; }
        if !std::path::Path::new(&location).exists() { return None; }
        Some(location)
    }
}

#[cfg(nuvoraos_windows)]
/// Expands %VAR% from the process environment.
fn expand_env_vars(input: &str) -> String {
    let mut result = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find('%') {
        result.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        if let Some(end) = after.find('%') {
            let name = &after[..end];
            if !name.is_empty() && !name.contains(' ') {
                match std::env::var(name) {
                    Ok(value) => result.push_str(&value),
                    Err(_) => {
                        result.push('%');
                        result.push_str(name);
                        result.push('%');
                    }
                }
            } else {
                result.push('%');
                result.push_str(name);
                result.push('%');
            }
            rest = &after[end + 1..];
        } else {
            result.push_str(&rest[start..]);
            rest = "";
            break;
        }
    }
    result.push_str(rest);
    result
}

#[cfg(nuvoraos_windows)]
fn parse_guid(text: &str) -> Option<windows::core::GUID> {
    let body = text.trim().trim_start_matches('{').trim_end_matches('}');
    let mut parts = body.split('-');
    let data1 = u32::from_str_radix(parts.next()?, 16).ok()?;
    let data2 = u16::from_str_radix(parts.next()?, 16).ok()?;
    let data3 = u16::from_str_radix(parts.next()?, 16).ok()?;
    let tail1 = u16::from_str_radix(parts.next()?, 16).ok()?;
    let tail2 = u64::from_str_radix(parts.next()?, 16).ok()?;
    if parts.next().is_some() { return None; }
    Some(windows::core::GUID {
        data1,
        data2,
        data3,
        data4: [
            (tail1 >> 8) as u8,
            tail1 as u8,
            (tail2 >> 40) as u8,
            (tail2 >> 32) as u8,
            (tail2 >> 24) as u8,
            (tail2 >> 16) as u8,
            (tail2 >> 8) as u8,
            tail2 as u8,
        ],
    })
}

#[cfg(nuvoraos_windows)]
/// The shell lists apps that live inside a known folder as
/// `{6D809377-...}\Mem Reduct\memreduct.exe` instead of a drive path, which
/// neither launching nor icon extraction can use. Swap the GUID prefix for the
/// real folder so the entry behaves like any other exe.
pub fn expand_known_folder_prefix(path: &str) -> String {
    if !path.starts_with('{') { return path.to_string(); }
    let Some(end) = path.find('}') else { return path.to_string() };
    let rest = &path[end + 1..];
    if !rest.is_empty() && !rest.starts_with('\\') { return path.to_string(); }
    let Some(guid) = parse_guid(&path[..=end]) else { return path.to_string() };
    unsafe {
        use windows::Win32::System::Com::CoTaskMemFree;
        use windows::Win32::UI::Shell::{KF_FLAG_DEFAULT, SHGetKnownFolderPath};
        let Ok(dir_ptr) = SHGetKnownFolderPath(&guid, KF_FLAG_DEFAULT, None) else { return path.to_string() };
        let dir = dir_ptr.to_string().unwrap_or_default();
        CoTaskMemFree(Some(dir_ptr.0 as *const _));
        if dir.is_empty() { return path.to_string(); }
        format!("{}{}", dir.trim_end_matches('\\'), rest)    }
}

#[cfg(nuvoraos_windows)]
/// Reads an image file and returns it as a base64 PNG data URI.
pub fn image_file_to_base64(path: &str) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    if bytes.len() > 8 * 1024 * 1024 { return None; }

    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        use base64::Engine;
        return Some(format!("data:image/png;base64,{}", general_purpose::STANDARD.encode(&bytes)));
    }

    let img = image::load_from_memory(&bytes).ok()?;
    let mut png: Vec<u8> = Vec::new();
    img.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).ok()?;
    use base64::Engine;
    Some(format!("data:image/png;base64,{}", general_purpose::STANDARD.encode(&png)))
}

#[cfg(nuvoraos_windows)]
/// True for real fullscreen: client area covers the monitor and it isn't a captioned maximized window.
pub fn is_window_fullscreen(hwnd: HWND) -> bool {
    unsafe {
        use windows::Win32::Foundation::{POINT, RECT};
        use windows::Win32::Graphics::Gdi::{ClientToScreen, GetMonitorInfoA, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
        use windows::Win32::UI::WindowsAndMessaging::{GetClientRect, GetWindowLongW, IsZoomed, GWL_STYLE, WS_CAPTION, WS_MAXIMIZE};

        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        if monitor.is_invalid() { return false; }
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        if !GetMonitorInfoA(monitor, &mut info).as_bool() { return false; }
        let screen = info.rcMonitor;

        let mut client = RECT::default();
        if GetClientRect(hwnd, &mut client).is_err() { return false; }
        let mut top_left = POINT { x: client.left, y: client.top };
        let mut bottom_right = POINT { x: client.right, y: client.bottom };
        let _ = ClientToScreen(hwnd, &mut top_left);
        let _ = ClientToScreen(hwnd, &mut bottom_right);

        let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
        let is_maximized_standard = (IsZoomed(hwnd).as_bool() || (style & WS_MAXIMIZE.0) != 0) && (style & WS_CAPTION.0) != 0;

        let client_fullscreen = top_left.x <= screen.left && top_left.y <= screen.top
            && bottom_right.x >= screen.right && bottom_right.y >= screen.bottom;
        client_fullscreen && !is_maximized_standard
    }
}

#[cfg(nuvoraos_windows)]
pub fn resolve_executable_path(name: &str) -> Option<String> {
    let trimmed = name.trim().trim_matches('"');
    if trimmed.is_empty() || trimmed.contains('\\') || trimmed.contains('/') { return None; }

    let file = if trimmed.to_lowercase().ends_with(".exe") {
        trimmed.to_string()
    } else {
        format!("{}.exe", trimmed)
    };

    if let Some(path) = app_paths_lookup(&file) {
        if std::path::Path::new(&path).exists() { return Some(path); }
    }
    if let Some(path) = search_system_path(&file) {
        return Some(path);
    }
    known_install_location(&file)
}

#[cfg(nuvoraos_windows)]
/// App Paths registry lookup (HKCU, then HKLM).
fn app_paths_lookup(file: &str) -> Option<String> {
    use windows::Win32::System::Registry::{HKEY, RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ};

    unsafe {
        let subkey: Vec<u16> = format!("Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\{}", file)
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();

        for root in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
            let mut key = HKEY::default();
            if RegOpenKeyExW(root, windows::core::PCWSTR(subkey.as_ptr()), None, KEY_READ, &mut key).0 != 0 { continue; }

            let mut buffer = [0u16; 1024];
            let mut size = (buffer.len() * 2) as u32;
            let status = RegQueryValueExW(
                key,
                windows::core::PCWSTR::null(),
                None,
                None,
                Some(buffer.as_mut_ptr() as *mut u8),
                Some(&mut size),
            );
            let _ = RegCloseKey(key);
            if status.0 != 0 { continue; }

            let value = String::from_utf16_lossy(&buffer[..(size as usize / 2).min(buffer.len())]);
            let value = value.trim_matches(char::from(0)).trim().trim_matches('"').to_string();
            if !value.is_empty() { return Some(value); }
        }
        None
    }
}

#[cfg(nuvoraos_windows)]
/// PATH, System32, Windows.
fn search_system_path(file: &str) -> Option<String> {
    use windows::Win32::Storage::FileSystem::SearchPathW;

    unsafe {
        let wide: Vec<u16> = file.encode_utf16().chain(std::iter::once(0)).collect();
        let mut buffer = vec![0u16; 32768];
        let len = SearchPathW(None, windows::core::PCWSTR(wide.as_ptr()), windows::core::PCWSTR::null(), Some(&mut buffer), None);
        if len == 0 || len as usize >= buffer.len() { return None; }

        let path = String::from_utf16_lossy(&buffer[..len as usize]);
        if std::path::Path::new(&path).exists() { Some(path) } else { None }
    }
}

#[cfg(nuvoraos_windows)]
/// Last resort for apps not in App Paths or PATH.
fn known_install_location(file: &str) -> Option<String> {
    let local = std::env::var("LOCALAPPDATA").unwrap_or_default();
    let home = std::env::var("USERPROFILE").unwrap_or_default();

    let candidates: Vec<String> = match file.to_lowercase().as_str() {
        "code.exe" | "code-insiders.exe" => vec![
            format!("{}\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe", home),
            format!("{}\\Programs\\Microsoft VS Code\\Code.exe", local),
            "C:\\Program Files\\Microsoft VS Code\\Code.exe".into(),
            "C:\\Program Files (x86)\\Microsoft VS Code\\Code.exe".into(),
        ],
        "msedge.exe" => vec![
            "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe".into(),
            "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe".into(),
            format!("{}\\Microsoft\\Edge\\Application\\msedge.exe", local),
        ],
        "notepad.exe" => vec![
            "C:\\Windows\\System32\\notepad.exe".into(),
            "C:\\Windows\\notepad.exe".into(),
        ],
        "explorer.exe" => vec!["C:\\Windows\\explorer.exe".into()],
        _ => Vec::new(),
    };

    candidates.into_iter().find(|c| std::path::Path::new(c).exists())
}

#[cfg(nuvoraos_windows)]
/// The window's AppUserModelID, same identity the taskbar groups by
/// (package id for Store apps, web app id for browser web apps).
pub fn get_window_app_user_model_id(hwnd: HWND) -> Option<String> {
    unsafe {
        use windows::Win32::Foundation::PROPERTYKEY;
        use windows::Win32::System::Com::StructuredStorage::{PropVariantClear, PropVariantToStringAlloc};
        use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow};

        const PKEY_APP_USER_MODEL_ID: PROPERTYKEY = PROPERTYKEY {
            fmtid: windows::core::GUID {
                data1: 0x9F4C2855,
                data2: 0x9F79,
                data3: 0x4B39,
                data4: [0xA8, 0xD0, 0xE1, 0xD4, 0x2D, 0xE1, 0xD5, 0xF3],
            },
            pid: 5,
        };

        let store: IPropertyStore = SHGetPropertyStoreForWindow(hwnd).ok()?;
        let mut prop = store.GetValue(&PKEY_APP_USER_MODEL_ID).ok()?;
        let result = PropVariantToStringAlloc(&prop)
            .ok()
            .map(|pwstr| {
                let s = String::from_utf16_lossy(pwstr.as_wide()).trim().to_string();
                windows::Win32::System::Com::CoTaskMemFree(Some(pwstr.0 as *const _));
                s
            });
        let _ = PropVariantClear(&mut prop);
        result.filter(|s| !s.is_empty())
    }
}

#[cfg(nuvoraos_windows)]
/// HBITMAP to base64 PNG.
pub unsafe fn hbitmap_to_base64(hbitmap: windows::Win32::Graphics::Gdi::HBITMAP) -> Option<String> {
    let factory: IWICImagingFactory = CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER).ok()?;
    let bitmap = factory.CreateBitmapFromHBITMAP(hbitmap, windows::Win32::Graphics::Gdi::HPALETTE::default(), windows::Win32::Graphics::Imaging::WICBitmapUsePremultipliedAlpha).ok()?;
    wic_bitmap_to_base64(&factory, &bitmap)
}

#[cfg(nuvoraos_windows)]
unsafe fn wic_bitmap_to_base64(factory: &IWICImagingFactory, bitmap: &windows::Win32::Graphics::Imaging::IWICBitmapSource) -> Option<String> {
    let stream = CreateStreamOnHGlobal(HGLOBAL(std::ptr::null_mut()), true).ok()?;
    let encoder = factory.CreateEncoder(&GUID_ContainerFormatPng, std::ptr::null()).ok()?;
    encoder.Initialize(&stream, WICBitmapEncoderNoCache).ok()?;
    
    let mut frame = None;
    encoder.CreateNewFrame(&mut frame, std::ptr::null_mut()).ok()?;
    let frame = frame?;
    frame.Initialize(None).ok()?;
    
    let (mut width, mut height) = (0u32, 0u32);
    bitmap.GetSize(&mut width, &mut height).ok()?;
    frame.SetSize(width, height).ok()?;
    
    let mut format = GUID_WICPixelFormat32bppPBGRA;
    frame.SetPixelFormat(&mut format).ok()?;
    
    frame.WriteSource(bitmap, std::ptr::null()).ok()?;
    frame.Commit().ok()?;
    encoder.Commit().ok()?;
    
    let mut statstg = windows::Win32::System::Com::STATSTG::default();
    stream.Stat(&mut statstg, windows::Win32::System::Com::STATFLAG_NONAME).ok()?;
    let hglobal = GetHGlobalFromStream(&stream).ok()?;
    let ptr = windows::Win32::System::Memory::GlobalLock(hglobal);
    if ptr.is_null() {
        return None;
    }
    let alloc_size = windows::Win32::System::Memory::GlobalSize(hglobal);
    let size = (statstg.cbSize as usize).min(alloc_size);
    if size == 0 {
        let _ = windows::Win32::System::Memory::GlobalUnlock(hglobal);
        return None;
    }
    let data = std::slice::from_raw_parts(ptr as *const u8, size);
    let base64_str = general_purpose::STANDARD.encode(data);

    let _ = windows::Win32::System::Memory::GlobalUnlock(hglobal);
    
    Some(format!("data:image/png;base64,{}", base64_str))
}

// ---------------------------------------------------------------------------
// Linux (and every other non-Windows target)
//
// Windows reserves a screen edge for the taskbar, parks the tray in it and can
// re-show it from a watchdog. None of that exists here: the dock is a normal
// always-on-top window, so the taskbar-reservation plumbing collapses into
// no-ops that keep the exact same shape as their Windows counterparts. That way
// the shared call sites (setup hook, quit path, tray menu) do not need a second
// code path.
// ---------------------------------------------------------------------------

/// Nothing to remember: there is no taskbar to hide, so no crash to recover from.
#[cfg(not(nuvoraos_windows))]
pub fn init_taskbar_marker(_app: &tauri::AppHandle) {}

#[cfg(not(nuvoraos_windows))]
pub fn taskbar_marker_exists() -> bool {
    false
}

#[cfg(not(nuvoraos_windows))]
pub fn restore_taskbar_after_crash() {}

#[cfg(not(nuvoraos_windows))]
pub fn set_taskbar_visibility(_visible: bool, _always_on_top: bool) {}

/// `PRETTY_NAME` from os-release, e.g. "Ubuntu 24.04.1 LTS". Used by the
/// diagnostics report where Windows prints its edition and build number.
#[cfg(not(nuvoraos_windows))]
pub fn os_name() -> String {
    std::fs::read_to_string("/etc/os-release")
        .ok()
        .and_then(|release| {
            release.lines().find_map(|line| {
                line.strip_prefix("PRETTY_NAME=")
                    .map(|value| value.trim().trim_matches('"').to_string())
            })
        })
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| std::env::consts::OS.to_string())
}

#[cfg(all(test, nuvoraos_windows))]
mod tests {
    use super::{expand_env_vars, expand_known_folder_prefix, parse_guid};
    #[test]
    fn known_folder_prefix_is_expanded() {
        // {6D809377-...} is FOLDERID_ProgramFiles.
        let out = expand_known_folder_prefix("{6D809377-6AF0-444B-8957-A3773F02200E}\\Mem Reduct\\memreduct.exe");
        assert!(!out.starts_with('{'), "got {out}");
        assert!(out.to_lowercase().ends_with("\\mem reduct\\memreduct.exe"), "got {out}");
        assert!(!out.contains('}'), "got {out}");
    }

    #[test]
    fn non_guid_paths_pass_through() {
        assert_eq!(expand_known_folder_prefix("C:\\plain\\app.exe"), "C:\\plain\\app.exe");
        assert_eq!(expand_known_folder_prefix("shell:AppsFolder\\Foo!App"), "shell:AppsFolder\\Foo!App");
        assert_eq!(expand_known_folder_prefix("{not-a-guid}\\x"), "{not-a-guid}\\x");
    }

    #[test]
    fn guid_parsing_round_trips() {
        let g = parse_guid("{6D809377-6AF0-444B-8957-A3773F02200E}").expect("valid guid");
        assert_eq!(g.data1, 0x6D809377);
        assert_eq!(g.data2, 0x6AF0);
        assert_eq!(g.data3, 0x444B);
        assert_eq!(g.data4, [0x89, 0x57, 0xA3, 0x77, 0x3F, 0x02, 0x20, 0x0E]);
        assert!(parse_guid("{6D809377-6AF0-444B-8957}").is_none());
    }

    #[test]
    fn env_expansion() {
        let out = expand_env_vars("%SystemRoot%\\System32");
        assert!(out.to_lowercase().ends_with("\\system32"), "got {out}");
        assert!(!out.contains('%'), "got {out}");

        // Unknown variables stay verbatim
        assert_eq!(expand_env_vars("%NUVORAOS_NOT_A_REAL_VAR%\\x"), "%NUVORAOS_NOT_A_REAL_VAR%\\x");

        // Unclosed percent is left alone
        assert_eq!(expand_env_vars("50% done"), "50% done");

        // Plain paths are untouched
        assert_eq!(expand_env_vars("C:\\plain\\path"), "C:\\plain\\path");
    }

    #[test]
    fn each_secondary_taskbar_keeps_its_own_monitor() {
        use super::taskbar_monitor;
        use windows::Win32::Foundation::RECT;

        let rect = |left, right, top, bottom| RECT { left, top, right, bottom };
        let primary = rect(0, 1920, 0, 1080);
        let left = rect(-1920, 0, 0, 1080);
        let right = rect(1920, 3840, 0, 1080);
        let monitors = [(primary, true), (left, false), (right, false)];

        let on_right = rect(1920, 3840, 1032, 1080);
        assert_eq!(taskbar_monitor(&monitors, false, &on_right), Some(right));
        let on_left = rect(-1920, 0, 1032, 1080);
        assert_eq!(taskbar_monitor(&monitors, false, &on_left), Some(left));

        let stranded = rect(-10000, -8080, -10000, -9952);
        assert_eq!(taskbar_monitor(&monitors, false, &stranded), Some(left));
        assert_eq!(taskbar_monitor(&monitors, true, &on_right), Some(primary));
    }

    #[test]
    fn bare_executable_resolution() {
        use super::resolve_executable_path;

        for name in ["notepad", "notepad.exe", "msedge"] {
            let path = resolve_executable_path(name).unwrap_or_else(|| panic!("{name} did not resolve"));
            assert!(std::path::Path::new(&path).exists(), "{name} -> {path} does not exist");
            assert!(path.to_lowercase().ends_with(".exe"), "{name} -> {path}");
        }

        // Already-qualified paths and nonsense are not resolved
        assert_eq!(resolve_executable_path("C:\\Windows\\notepad.exe"), None);
        assert_eq!(resolve_executable_path("nuvoraos-definitely-not-installed"), None);
        assert_eq!(resolve_executable_path(""), None);
    }
}

/// Portable helpers still get tested on Linux, so the Linux build has its own
/// (much smaller) test module instead of silently skipping every test.
#[cfg(all(test, not(nuvoraos_windows)))]
mod linux_tests {
    use super::*;

    #[test]
    fn os_name_is_never_empty() {
        assert!(!os_name().trim().is_empty());
    }

    #[test]
    fn windows_only_plumbing_is_inert() {
        assert!(!taskbar_marker_exists());
        set_taskbar_visibility(true, true);
        restore_taskbar_after_crash();
        assert!(!taskbar_marker_exists());
    }
}
