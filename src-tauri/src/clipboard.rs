use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

/// Suppresses clipboard-history recording until this epoch-ms timestamp.
/// Used during internal selection-copy fallbacks so user history stays clean.
pub static CLIPBOARD_SUPPRESS_UNTIL_MS: AtomicI64 = AtomicI64::new(0);

#[allow(dead_code)]
pub fn suppress_for_ms(ms: i64) {
    let until = crate::utils::get_now_ms().saturating_add(ms.max(0));
    let cur = CLIPBOARD_SUPPRESS_UNTIL_MS.load(Ordering::Relaxed);
    if until > cur {
        CLIPBOARD_SUPPRESS_UNTIL_MS.store(until, Ordering::Relaxed);
    }
}

#[derive(Clone, Debug, serde::Serialize)]
pub struct ClipboardEntry {
    pub id: u64,
    pub text: String,
    pub preview: String,
    pub timestamp_ms: i64,
    pub pinned: bool,
}

static HISTORY: OnceLock<Mutex<Vec<ClipboardEntry>>> = OnceLock::new();
static NEXT_ID: AtomicU64 = AtomicU64::new(1);
#[cfg(nuvoraos_windows)]
static LAST_SEQ: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

const MAX_ENTRIES: usize = 25;
const MAX_TEXT_CHARS: usize = 4096;

fn history() -> &'static Mutex<Vec<ClipboardEntry>> {
    HISTORY.get_or_init(|| Mutex::new(Vec::with_capacity(MAX_ENTRIES)))
}

fn make_preview(text: &str) -> String {
    let one_line: String = text
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let mut chars = one_line.chars();
    let head: String = chars.by_ref().take(84).collect();
    if chars.next().is_some() {
        format!("{head}…")
    } else {
        head
    }
}

fn push_text(app: &AppHandle, text: String) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() || text.chars().count() > MAX_TEXT_CHARS {
        return false;
    }

    let now = crate::utils::get_now_ms();
    let mut changed = false;
    if let Ok(mut guard) = history().lock() {
        let mut was_pinned = false;
        if let Some(pos) = guard.iter().position(|e| e.text == text) {
            if pos == 0 {
                return false;
            }
            was_pinned = guard[pos].pinned;
            guard.remove(pos);
        }

        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        let preview = make_preview(&text);
        guard.insert(
            0,
            ClipboardEntry {
                id,
                text,
                preview,
                timestamp_ms: now,
                pinned: was_pinned,
            },
        );

        while guard.len() > MAX_ENTRIES {
            if let Some(idx) = guard.iter().rposition(|e| !e.pinned) {
                guard.remove(idx);
            } else {
                guard.pop();
            }
        }
        changed = true;
    }
    if changed {
        let _ = app.emit("clipboard-updated", ());
    }
    changed
}

#[cfg(nuvoraos_windows)]
pub(crate) unsafe fn read_clipboard_unicode() -> Option<String> {
    use windows::Win32::Foundation::{HANDLE, HGLOBAL};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    };
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    const CF_UNICODETEXT_ID: u32 = 13;
    if IsClipboardFormatAvailable(CF_UNICODETEXT_ID).is_err() {
        return None;
    }
    if OpenClipboard(None).is_err() {
        return None;
    }
    let text = (|| -> Option<String> {
        let handle: HANDLE = GetClipboardData(CF_UNICODETEXT_ID).ok()?;
        if handle.is_invalid() {
            return None;
        }
        let hglobal = HGLOBAL(handle.0);
        let ptr = GlobalLock(hglobal) as *const u16;
        if ptr.is_null() {
            return None;
        }
        let max_units = (GlobalSize(hglobal) / std::mem::size_of::<u16>()).min(MAX_TEXT_CHARS + 2);
        let mut len = 0usize;
        while len < max_units && *ptr.add(len) != 0 {
            len += 1;
        }
        let slice = std::slice::from_raw_parts(ptr, len);
        let s = String::from_utf16_lossy(slice);
        let _ = GlobalUnlock(hglobal);
        Some(s)
    })();
    let _ = CloseClipboard();
    text
}

#[cfg(nuvoraos_windows)]
pub(crate) unsafe fn write_clipboard_unicode(text: &str) -> Result<(), String> {
    use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardSequenceNumber, OpenClipboard, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};

    const CF_UNICODETEXT_ID: u32 = 13;
    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let byte_len = wide.len() * std::mem::size_of::<u16>();

    let hmem: HGLOBAL = GlobalAlloc(GMEM_MOVEABLE, byte_len).map_err(|e| e.to_string())?;
    let ptr = GlobalLock(hmem) as *mut u16;
    if ptr.is_null() {
        let _ = GlobalFree(Some(hmem));
        return Err("GlobalLock failed".to_string());
    }
    std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len());
    let _ = GlobalUnlock(hmem);

    if let Err(e) = OpenClipboard(None) {
        let _ = GlobalFree(Some(hmem));
        return Err(format!("OpenClipboard failed: {e}"));
    }
    let _ = EmptyClipboard();
    let res = SetClipboardData(CF_UNICODETEXT_ID, Some(HANDLE(hmem.0)));
    let _ = CloseClipboard();
    if let Err(e) = res {
        let _ = GlobalFree(Some(hmem));
        return Err(format!("SetClipboardData failed: {e}"));
    }
    LAST_SEQ.store(GetClipboardSequenceNumber(), Ordering::Relaxed);
    Ok(())
}

#[cfg(nuvoraos_windows)]
pub fn start_worker(app: AppHandle) {
    std::thread::Builder::new()
        .name("nuvoraos-clipboard".into())
        .spawn(move || unsafe {
            use windows::Win32::System::DataExchange::GetClipboardSequenceNumber;
            let init_seq = GetClipboardSequenceNumber();
            LAST_SEQ.store(init_seq, Ordering::Relaxed);
            if let Some(txt) = read_clipboard_unicode() {
                push_text(&app, txt);
            }

            while !crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
                std::thread::sleep(std::time::Duration::from_millis(600));
                if crate::state::SHUTTING_DOWN.load(Ordering::Relaxed) {
                    break;
                }
                let seq = GetClipboardSequenceNumber();
                let prev = LAST_SEQ.load(Ordering::Relaxed);
                if seq != prev {
                    LAST_SEQ.store(seq, Ordering::Relaxed);
                    if crate::utils::get_now_ms() < CLIPBOARD_SUPPRESS_UNTIL_MS.load(Ordering::Relaxed) {
                        continue;
                    }
                    if let Some(txt) = read_clipboard_unicode() {
                        push_text(&app, txt);
                    }
                }
            }
        })
        .ok();
}

#[cfg(not(nuvoraos_windows))]
pub fn start_worker(_app: AppHandle) {}

#[tauri::command]
pub fn clipboard_get_history() -> Vec<ClipboardEntry> {
    history()
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
pub fn clipboard_copy_item(app: AppHandle, id: u64) -> Result<(), String> {
    let text = history()
        .lock()
        .ok()
        .and_then(|g| g.iter().find(|e| e.id == id).map(|e| e.text.clone()))
        .ok_or_else(|| "Clipboard entry not found".to_string())?;

    #[cfg(nuvoraos_windows)]
    unsafe {
        write_clipboard_unicode(&text)?;
    }
    #[cfg(not(nuvoraos_windows))]
    let _ = text;

    let _ = app.emit("clipboard-updated", ());
    Ok(())
}

#[tauri::command]
pub fn clipboard_delete_item(app: AppHandle, id: u64) {
    if let Ok(mut g) = history().lock() {
        g.retain(|e| e.id != id);
    }
    let _ = app.emit("clipboard-updated", ());
}

#[tauri::command]
pub fn clipboard_toggle_pin(app: AppHandle, id: u64) {
    if let Ok(mut g) = history().lock() {
        if let Some(e) = g.iter_mut().find(|e| e.id == id) {
            e.pinned = !e.pinned;
        }
    }
    let _ = app.emit("clipboard-updated", ());
}

#[tauri::command]
pub fn clipboard_clear(app: AppHandle) {
    if let Ok(mut g) = history().lock() {
        g.retain(|e| e.pinned);
    }
    let _ = app.emit("clipboard-updated", ());
}
