//! The Windows shell context menu of an app.
//!
//! NuvoraOS draws its own right-click menu, but some users prefer the menu Windows
//! shows for the app itself: Open, Run as administrator, Pin to taskbar,
//! Properties and anything the app registered. That menu is built from the
//! shell item, so it is produced here with the shell's own API and shown at the
//! cursor.

use std::cell::RefCell;

use windows::core::{Interface, PCSTR, PCWSTR};
use windows::Win32::Foundation::{COLORREF, HANDLE, HINSTANCE, HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::System::Com::{CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Shell::{
    IContextMenu, IContextMenu2, IShellFolder, SHBindToParent, SHParseDisplayName,
    CMINVOKECOMMANDINFO, CMF_EXPLORE, CMF_NORMAL,
};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::WindowsAndMessaging::{
    CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, DestroyWindow, GetCursorPos,
    GetForegroundWindow, HMENU, IsWindow, PostMessageW, RegisterClassW, SetForegroundWindow,
    SetLayeredWindowAttributes, TrackPopupMenuEx, CS_HREDRAW, CS_VREDRAW, LWA_ALPHA,
    SW_SHOWNORMAL, TPM_LEFTALIGN, TPM_RETURNCMD, TPM_RIGHTBUTTON, TPM_TOPALIGN, WNDCLASSW,
    WM_NULL, WS_EX_LAYERED, WS_EX_TOOLWINDOW, WS_POPUP, WS_VISIBLE,
};

thread_local! {
    /// The menu object currently on screen on this thread. Owner-drawn submenus
    /// (Open with, Send to, ...) ask for their items through window messages.
    static ACTIVE_MENU: RefCell<Option<IContextMenu2>> = const { RefCell::new(None) };
}

/// Shows the shell menu for `target` at the cursor. Blocks until the menu is
/// dismissed, so callers run it on a blocking thread.
pub fn show_app_menu(target: &str, name: Option<&str>) -> Result<(), String> {
    unsafe {
        // Shell menus are an apartment-threaded COM feature.
        let apartment = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
        let result = show_app_menu_inner(target, name);
        if apartment {
            CoUninitialize();
        }
        result
    }
}

struct OwnerGuard(HWND);
impl Drop for OwnerGuard {
    fn drop(&mut self) {
        unsafe { let _ = DestroyWindow(self.0); }
    }
}

struct MenuGuard(HMENU);
impl Drop for MenuGuard {
    fn drop(&mut self) {
        unsafe { let _ = DestroyMenu(self.0); }
    }
}

struct PidlGuard(*mut ITEMIDLIST);
impl Drop for PidlGuard {
    fn drop(&mut self) {
        unsafe { CoTaskMemFree(Some(self.0 as *const _)); }
    }
}

unsafe extern "system" fn menu_window_proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    use windows::Win32::UI::WindowsAndMessaging::{WM_DRAWITEM, WM_INITMENUPOPUP, WM_MEASUREITEM};
    if matches!(msg, WM_INITMENUPOPUP | WM_DRAWITEM | WM_MEASUREITEM) {
        let handled = ACTIVE_MENU.with(|slot| match slot.borrow().as_ref() {
            Some(menu) => menu.HandleMenuMsg(msg, wparam, lparam).is_ok(),
            None => false,
        });
        if handled {
            return LRESULT(0);
        }
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

/// A 1x1 fully transparent window. It owns the popup so the menu closes when
/// the user clicks anywhere else, and it is a valid foreground window so
/// Windows allows that focus change.
unsafe fn menu_owner_window() -> Result<HWND, String> {
    let instance = GetModuleHandleW(None).map_err(|e| format!("GetModuleHandleW: {e}"))?;
    let class = windows::core::w!("NuvoraOSShellMenuWindow");
    let wc = WNDCLASSW {
        style: CS_HREDRAW | CS_VREDRAW,
        lpfnWndProc: Some(menu_window_proc),
        hInstance: HINSTANCE(instance.0),
        lpszClassName: class,
        ..Default::default()
    };
    // A second registration fails with ERROR_CLASS_ALREADY_EXISTS; harmless.
    RegisterClassW(&wc);

    let hwnd = CreateWindowExW(
        WS_EX_TOOLWINDOW | WS_EX_LAYERED,
        class,
        windows::core::w!(""),
        WS_POPUP | WS_VISIBLE,
        -32000,
        -32000,
        1,
        1,
        None,
        None,
        Some(HINSTANCE(instance.0)),
        None,
    )
    .map_err(|e| format!("CreateWindowExW: {e}"))?;
    let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), 0, LWA_ALPHA);
    Ok(hwnd)
}

/// Shell item name for a dock entry: a real file path, a `shell:` target, or a
/// package/PWA id that lives under `shell:AppsFolder`.
fn parse_target(target: &str) -> Option<String> {
    let trimmed = target.trim().trim_matches('"');
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.to_lowercase().starts_with("shell:") {
        return Some(trimmed.to_string());
    }
    if std::path::Path::new(trimmed).exists() {
        return Some(trimmed.to_string());
    }
    let id = trimmed.trim_start_matches("shell:AppsFolder\\");
    if id.is_empty() || id.contains('\\') || id.contains('/') {
        return None;
    }
    Some(format!("shell:AppsFolder\\{id}"))
}

unsafe fn parse_pidl(name: &str) -> Option<*mut ITEMIDLIST> {
    let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
    SHParseDisplayName(PCWSTR(wide.as_ptr()), None, &mut pidl, 0, None).ok()?;
    if pidl.is_null() {
        None
    } else {
        Some(pidl)
    }
}

/// Keeps the parts of the shell menu a dock can act on. The file menu Explorer
/// builds also offers archive, send-to, virus scan, previous versions and
/// Delete — noise at best, destructive at worst, in a launcher. Submenus
/// (Pin to, Send to) are kept whole.
unsafe fn prune_menu(menu: &IContextMenu, hmenu: HMENU) {
    use windows::Win32::UI::WindowsAndMessaging::{
        DeleteMenu, GetMenuItemCount, GetMenuItemID, MF_BYPOSITION,
    };
    const GCS_VERBW: u32 = 0x0000_0004;
    // Canonical (English) shell verbs. Localized menus still return these.
    const KEEP: &[&str] = &["open", "runas", "properties"];
    // Pin verbs vary by Windows version and by app (taskbarpin, pintotaskbar,
    // pinstartscreen, pin...), so they are matched by prefix.
    let is_keep = |verb: &str| KEEP.contains(&verb) || verb.contains("pin");

    let mut keep_ids: Vec<u32> = Vec::new();
    let mut removed: Vec<String> = Vec::new();
    let count = GetMenuItemCount(Some(hmenu));
    for index in 0..count {
        let id = GetMenuItemID(hmenu, index);
        if id == u32::MAX {
            keep_ids.push(u32::MAX); // submenu header: keep the submenu
            continue;
        }
        if id == 0 {
            continue; // separator, decided below
        }
        let mut buf = [0u16; 128];
        let ok = menu
            .GetCommandString(
                id as usize - 1,
                GCS_VERBW,
                None,
                windows::core::PSTR(buf.as_mut_ptr() as *mut u8),
                buf.len() as u32,
            )
            .is_ok();
        let verb = if ok {
            let len = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
            String::from_utf16_lossy(&buf[..len]).to_lowercase()
        } else {
            String::new()
        };
        if is_keep(&verb) {
            keep_ids.push(id);
        } else if !verb.is_empty() {
            removed.push(verb);
        }
    }

    for index in (0..count).rev() {
        let id = GetMenuItemID(hmenu, index);
        if id == u32::MAX {
            continue;
        }
        if id == 0 || !keep_ids.contains(&id) {
            let _ = DeleteMenu(hmenu, index as u32, MF_BYPOSITION);
        }
    }
    // Collapse the separators the removals left behind (including at the edges).
    let mut prev_sep = true; // a leading separator counts as redundant
    for index in (0..GetMenuItemCount(Some(hmenu))).rev() {
        let id = GetMenuItemID(hmenu, index);
        if id == 0 {
            if prev_sep {
                let _ = DeleteMenu(hmenu, index as u32, MF_BYPOSITION);
            } else {
                prev_sep = true;
            }
        } else {
            prev_sep = false;
        }
    }
    // The pass above only trims separators that follow another separator; a
    // separator left at the very top has nothing after it to compare against.
    if GetMenuItemCount(Some(hmenu)) > 0 && GetMenuItemID(hmenu, 0) == 0 {
        let _ = DeleteMenu(hmenu, 0, MF_BYPOSITION);
    }
    if !removed.is_empty() {
        crate::diagnostics::log(&format!("menu: trimmed shell verbs [{}]", removed.join(", ")));
    }
}

unsafe fn show_app_menu_inner(target: &str, name: Option<&str>) -> Result<(), String> {
    let owner = menu_owner_window()?;
    let _owner_guard = OwnerGuard(owner);

    let parsed = parse_target(target).ok_or_else(|| format!("no shell item for {target}"))?;
    let pidl = parse_pidl(&parsed)
        .or_else(|| parse_pidl(&format!("shell:AppsFolder\\{parsed}")))
        .ok_or_else(|| format!("SHParseDisplayName failed for {parsed}"))?;
    let _pidl_guard = PidlGuard(pidl);

    let mut child: *mut ITEMIDLIST = std::ptr::null_mut();
    let folder: IShellFolder = SHBindToParent(pidl, Some(&mut child))
        .map_err(|e| format!("SHBindToParent: {e}"))?;
    let menu: IContextMenu = folder
        .GetUIObjectOf(owner, &[child as *const ITEMIDLIST], None)
        .map_err(|e| format!("GetUIObjectOf: {e}"))?;
    struct ActiveMenuGuard;
    impl Drop for ActiveMenuGuard {
        fn drop(&mut self) {
            ACTIVE_MENU.with(|slot| *slot.borrow_mut() = None);
        }
    }
    let menu2: Option<IContextMenu2> = menu.cast().ok();
    ACTIVE_MENU.with(|slot| *slot.borrow_mut() = menu2);
    let _active_menu_guard = ActiveMenuGuard;

    let hmenu = CreatePopupMenu().map_err(|e| format!("CreatePopupMenu: {e}"))?;
    let _menu_guard = MenuGuard(hmenu);
    menu.QueryContextMenu(hmenu, 0, 1, 0x7FFF, CMF_NORMAL | CMF_EXPLORE)
        .ok()
        .map_err(|e| format!("QueryContextMenu: {e}"))?;

    // The file menu Explorer builds is a launcher's menu plus a lot of noise
    // (archive, send to, previous versions). Keep only the verbs a dock wants.
    prune_menu(&menu, hmenu);

    let mut cursor = POINT::default();
    GetCursorPos(&mut cursor).map_err(|e| format!("GetCursorPos: {e}"))?;

    let previous = GetForegroundWindow();
    let _ = SetForegroundWindow(owner);
    let command = TrackPopupMenuEx(
        hmenu,
        (TPM_RETURNCMD | TPM_LEFTALIGN | TPM_TOPALIGN | TPM_RIGHTBUTTON).0,
        cursor.x,
        cursor.y,
        owner,
        None,
    )
    .0 as u32;
    let _ = PostMessageW(Some(owner), WM_NULL, WPARAM(0), LPARAM(0));
    drop(_active_menu_guard);

    if command != 0 {
        let info = CMINVOKECOMMANDINFO {
            cbSize: std::mem::size_of::<CMINVOKECOMMANDINFO>() as u32,
            fMask: 0,
            hwnd: owner,
            // The offset into the menu is passed as a resource id, not a string.
            lpVerb: PCSTR((command - 1) as usize as *const u8),
            lpParameters: PCSTR(std::ptr::null()),
            lpDirectory: PCSTR(std::ptr::null()),
            nShow: SW_SHOWNORMAL.0,
            dwHotKey: 0,
            hIcon: HANDLE(std::ptr::null_mut()),
        };
        menu.InvokeCommand(&info).map_err(|e| format!("InvokeCommand: {e}"))?;
    }

    // The menu owner is invisible: leave keyboard focus where the user had it.
    if !previous.0.is_null() && previous != owner && IsWindow(Some(previous)).as_bool() {
        let _ = SetForegroundWindow(previous);
    }

    crate::diagnostics::log(&format!(
        "menu: native menu for {} ({target})",
        name.unwrap_or("?")
    ));
    Ok(())
}
