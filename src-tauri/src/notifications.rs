use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Emitter};

#[derive(Clone, Debug, serde::Serialize)]
pub struct NotchNotification {
    pub id: u64,
    pub app: String,
    pub title: String,
    pub body: String,
}

static NEXT_NOTIF_ID: AtomicU64 = AtomicU64::new(1);

fn enabled(app: &AppHandle) -> bool {
    crate::utils::get_setting_str(app, "nuvoraos-notch-notifications")
        .map(|v| v != "false")
        .unwrap_or(true)
}

#[cfg(nuvoraos_windows)]
fn extract_winrt_toast(
    n: &windows::UI::Notifications::UserNotification,
) -> Option<(String, String, String)> {
    use windows::core::HSTRING;
    use windows::UI::Notifications::KnownNotificationBindings;

    let app_name = n
        .AppInfo()
        .ok()
        .and_then(|info| info.DisplayInfo().ok())
        .and_then(|d| d.DisplayName().ok())
        .map(|s| s.to_string())
        .unwrap_or_else(|| "Windows".to_string());

    let binding_name: HSTRING = KnownNotificationBindings::ToastGeneric().ok()?;
    let notif = n.Notification().ok()?;
    let visual = notif.Visual().ok()?;
    let binding = visual.GetBinding(&binding_name).ok()?;
    let texts = binding.GetTextElements().ok()?;
    let count = texts.Size().ok()?;

    let mut lines = Vec::new();
    for i in 0..count.min(4) {
        if let Ok(el) = texts.GetAt(i) {
            if let Ok(txt) = el.Text() {
                let s = txt.to_string().trim().to_string();
                if !s.is_empty() {
                    lines.push(s);
                }
            }
        }
    }
    if lines.is_empty() {
        return None;
    }
    let title = lines.first().cloned().unwrap_or_default();
    let body = if lines.len() > 1 {
        lines[1..].join(" — ")
    } else {
        String::new()
    };
    Some((app_name, title, body))
}

#[cfg(nuvoraos_windows)]
unsafe fn find_visible_toast_hwnd() -> Option<windows::Win32::Foundation::HWND> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindowTextW, IsWindowVisible,
    };

    struct Search {
        found: Option<HWND>,
    }

    unsafe extern "system" fn cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if !IsWindowVisible(hwnd).as_bool() {
            return BOOL(1);
        }
        const CORE_WINDOW: &[u16] = &[
            b'W' as u16, b'i' as u16, b'n' as u16, b'd' as u16, b'o' as u16, b'w' as u16, b's' as u16,
            b'.' as u16, b'U' as u16, b'I' as u16, b'.' as u16, b'C' as u16, b'o' as u16, b'r' as u16, b'e' as u16,
            b'.' as u16, b'C' as u16, b'o' as u16, b'r' as u16, b'e' as u16, b'W' as u16, b'i' as u16, b'n' as u16,
            b'd' as u16, b'o' as u16, b'w' as u16,
        ];
        let mut cls = [0u16; 64];
        let clen = GetClassNameW(hwnd, &mut cls) as usize;
        if &cls[..clen] != CORE_WINDOW {
            return BOOL(1);
        }
        let mut title = [0u16; 128];
        let tlen = GetWindowTextW(hwnd, &mut title) as usize;
        let t = String::from_utf16_lossy(&title[..tlen]);
        if t.eq_ignore_ascii_case("New notification")
            || t == "Yeni bildirim"
            || t.to_lowercase().contains("notification")
            || t.to_lowercase().contains("bildirim")
        {
            let state = &mut *(lparam.0 as *mut Search);
            state.found = Some(hwnd);
            return BOOL(0);
        }
        BOOL(1)
    }

    let mut search = Search { found: None };
    let _ = EnumWindows(Some(cb), LPARAM(&mut search as *mut Search as isize));
    search.found
}

#[cfg(nuvoraos_windows)]
unsafe fn read_uia_toast_text(
    uia: &windows::Win32::UI::Accessibility::IUIAutomation,
    hwnd: windows::Win32::Foundation::HWND,
) -> Option<(String, String, String)> {
    use windows::Win32::System::Variant::VARIANT;
    use windows::Win32::UI::Accessibility::{
        TreeScope_Descendants, UIA_ControlTypePropertyId, UIA_TextControlTypeId,
    };

    let root = uia.ElementFromHandle(hwnd).ok()?;
    let prop_val = VARIANT::from(UIA_TextControlTypeId.0);
    let cond = uia
        .CreatePropertyCondition(UIA_ControlTypePropertyId, &prop_val)
        .ok()?;
    let arr = root.FindAll(TreeScope_Descendants, &cond).ok()?;
    let len = arr.Length().ok()?;

    let mut lines: Vec<String> = Vec::new();
    for i in 0..len.min(8) {
        if let Ok(el) = arr.GetElement(i) {
            if let Ok(name) = el.CurrentName() {
                let s = name.to_string().trim().to_string();
                if !s.is_empty() && !lines.iter().any(|x| x == &s) {
                    lines.push(s);
                }
            }
        }
    }
    if lines.is_empty() {
        return None;
    }
    match lines.len() {
        1 => Some(("Windows".to_string(), lines[0].clone(), String::new())),
        2 => Some((lines[0].clone(), lines[1].clone(), String::new())),
        _ => Some((
            lines[0].clone(),
            lines[1].clone(),
            lines[2..].join(" "),
        )),
    }
}

#[cfg(nuvoraos_windows)]
pub fn start_worker(app: AppHandle) {
    std::thread::Builder::new()
        .name("nuvoraos-notif".into())
        .spawn(move || unsafe {
            use std::collections::{HashMap, HashSet};
            use windows::Win32::System::Com::{
                CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
                COINIT_MULTITHREADED,
            };
            use windows::Win32::UI::Accessibility::{CUIAutomation, IUIAutomation};
            use windows::UI::Notifications::Management::{
                UserNotificationListener, UserNotificationListenerAccessStatus,
            };
            use windows::UI::Notifications::NotificationKinds;

            let com_ok = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
            {
                let listener = UserNotificationListener::Current().ok();
                let mut seen_winrt: HashSet<u32> = HashSet::new();
                let mut winrt_primed = false;
                let mut recent_uia: HashMap<String, i64> = HashMap::new();
                // Lazily instantiate UIAutomation only if a visible toast actually needs fallback reading.
                let mut uia: Option<IUIAutomation> = None;
                let mut last_toast_hwnd: Option<isize> = None;
                let mut last_toast_checked_ms: i64 = 0;

                while !crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
                    let poll_ms = if crate::idle_freeze::active() { 3_000 } else { 1_500 };
                    std::thread::sleep(std::time::Duration::from_millis(poll_ms));
                    if crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
                        break;
                    }
                    if !enabled(&app)
                        || crate::perf::active()
                        || crate::commands::get_dnd_enabled()
                    {
                        continue;
                    }

                    let mut handled_by_winrt = false;
                    if let Some(ref l) = listener {
                        if l.GetAccessStatus().ok() == Some(UserNotificationListenerAccessStatus::Allowed)
                        {
                            handled_by_winrt = true;
                            if let Ok(op) = l.GetNotificationsAsync(NotificationKinds::Toast) {
                                if let Ok(list) = op.get() {
                                    let count = list.Size().unwrap_or(0);
                                    let mut current_ids = HashSet::new();
                                    for i in 0..count {
                                        if let Ok(item) = list.GetAt(i) {
                                            if let Ok(id) = item.Id() {
                                                current_ids.insert(id);
                                                if winrt_primed && !seen_winrt.contains(&id) {
                                                    if let Some((app_name, title, body)) =
                                                        extract_winrt_toast(&item)
                                                    {
                                                        let payload = NotchNotification {
                                                            id: NEXT_NOTIF_ID
                                                                .fetch_add(1, Ordering::Relaxed),
                                                            app: app_name,
                                                            title,
                                                            body,
                                                        };
                                                        let _ = app.emit("notch-notification", payload);
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    seen_winrt = current_ids;
                                    winrt_primed = true;
                                }
                            }
                        }
                    }

                    if !handled_by_winrt {
                        if let Some(toast_hwnd) = find_visible_toast_hwnd() {
                            let raw_hwnd = toast_hwnd.0 as isize;
                            let now = crate::utils::get_now_ms();
                            let same_recent = last_toast_hwnd == Some(raw_hwnd)
                                && now.saturating_sub(last_toast_checked_ms) < 3_000;
                            if !same_recent {
                                last_toast_hwnd = Some(raw_hwnd);
                                last_toast_checked_ms = now;
                                if uia.is_none() {
                                    uia = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok();
                                }
                                if let Some(ref uia_inst) = uia {
                                    if let Some((app_name, title, body)) =
                                        read_uia_toast_text(uia_inst, toast_hwnd)
                                    {
                                        let key = format!("{app_name}\n{title}\n{body}");
                                        recent_uia.retain(|_, ts| now.saturating_sub(*ts) < 12_000);
                                        if let std::collections::hash_map::Entry::Vacant(e) = recent_uia.entry(key) {
                                            e.insert(now);
                                            let payload = NotchNotification {
                                                id: NEXT_NOTIF_ID.fetch_add(1, Ordering::Relaxed),
                                                app: app_name,
                                                title,
                                                body,
                                            };
                                            let _ = app.emit("notch-notification", payload);
                                        }
                                    }
                                }
                            }
                        } else {
                            last_toast_hwnd = None;
                        }
                    }
                }
            }
            if com_ok {
                CoUninitialize();
            }
        })
        .ok();
}

#[cfg(not(nuvoraos_windows))]
pub fn start_worker(_app: AppHandle) {}

#[tauri::command]
pub fn test_notch_notification(app: AppHandle) {
    let payload = NotchNotification {
        id: NEXT_NOTIF_ID.fetch_add(1, Ordering::Relaxed),
        app: "NuvoraOS".to_string(),
        title: "Notch Notifications Active".to_string(),
        body: "Incoming Windows alerts will glide cleanly into the notch.".to_string(),
    };
    let _ = app.emit("notch-notification", payload);
}

#[tauri::command]
pub fn notifications_listener_status() -> String {
    #[cfg(nuvoraos_windows)]
    {
        use windows::UI::Notifications::Management::{
            UserNotificationListener, UserNotificationListenerAccessStatus,
        };
        if let Ok(l) = UserNotificationListener::Current() {
            if let Ok(status) = l.GetAccessStatus() {
                return match status {
                    UserNotificationListenerAccessStatus::Allowed => "winrt-allowed".to_string(),
                    UserNotificationListenerAccessStatus::Denied => "winrt-denied".to_string(),
                    _ => "uia-fallback".to_string(),
                };
            }
        }
        "uia-fallback".to_string()
    }
    #[cfg(not(nuvoraos_windows))]
    {
        "unsupported".to_string()
    }
}

/// Asks Windows for the notification-listener permission (the prompt only
/// appears while the access is still "unspecified"), and reports the result.
/// A denied answer means the user has to allow it in Settings, which is what
/// the notification settings button is for.
#[tauri::command]
pub fn request_notification_access() -> String {
    #[cfg(nuvoraos_windows)]
    {
        use windows::UI::Notifications::Management::{
            UserNotificationListener, UserNotificationListenerAccessStatus,
        };
        let Ok(listener) = UserNotificationListener::Current() else {
            return "unsupported".to_string();
        };
        if let Ok(status) = listener.GetAccessStatus() {
            if status == UserNotificationListenerAccessStatus::Allowed {
                return "allowed".to_string();
            }
        }
        let status = listener
            .RequestAccessAsync()
            .and_then(|operation| operation.get())
            .unwrap_or(UserNotificationListenerAccessStatus::Denied);
        match status {
            UserNotificationListenerAccessStatus::Allowed => "allowed".to_string(),
            UserNotificationListenerAccessStatus::Denied => "denied".to_string(),
            _ => "unspecified".to_string(),
        }
    }
    #[cfg(not(nuvoraos_windows))]
    {
        "unsupported".to_string()
    }
}
