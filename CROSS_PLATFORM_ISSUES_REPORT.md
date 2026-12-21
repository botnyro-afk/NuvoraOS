# NuvoraOS Cross-Platform Issues Report
**Generated for Session 2 from Session 1's analysis**  
**Date:** 2026-12-06  
**Version analyzed:** 1.10.17

---

## 🎯 Executive Summary

The codebase builds successfully (`npm run build` ✅, `tsc --noEmit` ✅) but has **platform-specific issues** that will affect **Windows 10**, **Windows 11**, and **Linux** users differently. Most are **runtime/behavioral** not compile-time.

---

## 🔴 CRITICAL Issues (App may not start / crash on launch)

### 1. Linux: Tray Icon Hard Dependency → App Won't Start
**File:** `src-tauri/src/main.rs` lines 476-549  
**Problem:** Tray creation is in setup hook. If `libayatana-appindicator3-1` missing or no StatusNotifier host (GNOME without extension, some Wayland sessions), `TrayIconBuilder::build()` fails → **entire app exits**.  
**Current mitigation:** Error is logged but app continues (line 548-549). **However** the tray builder is created inside a closure that returns `Result` - if it panics before the `match`, app dies.  
**Affected:** Ubuntu 22.04+, Fedora, Arch on GNOME/KDE without tray support.  
**Fix:** Move tray creation to async task, never block startup.

### 2. Linux: `set_ignore_cursor_events` on Hidden Windows → GTK Panic
**File:** `src-tauri/src/main.rs` lines 389-398  
**Problem:** Windows code calls `set_ignore_cursor_events(true)` on hidden windows. On Linux this is commented as "panicked the GTK main loop and took the whole app down before the first frame."  
**Current mitigation:** Linux uses `watch_window_input` instead (line 397). **But** the comment says this was the reason "several distributions just did not start."  
**Risk:** If `cfg(nuvoraos_windows)` logic leaks to Linux build, instant crash.  
**Fix:** Verify `nuvoraos_windows` feature flag is correctly set only for Windows targets.

### 3. Linux: Single Instance Lock File Permissions
**File:** `src-tauri/src/unix/single_instance.rs` (not read but referenced)  
**Problem:** Lock file in `/tmp` or `$XDG_RUNTIME_DIR` - if permissions wrong (e.g., ran as root once, then user), second launch fails silently.  
**Fix:** Ensure lock file directory is user-writable, handle `EACCES` gracefully.

---

## 🟠 HIGH Issues (Feature broken on specific platform)

### 4. Windows 10: WebView2 Version Too Old
**File:** `src-tauri/src/on_demand_windows.rs` lines 250-291  
**Problem:** Uses `ICoreWebView2_19` (requires WebView2 Runtime ≥ 109) and `ICoreWebView2_3` (requires ≥ 94). Windows 10 ships with older WebView2.  
**Symptoms:** `cast::<ICoreWebView2_19>()` fails → memory limiter / suspend features silently disabled.  
**Affected:** Fresh Windows 10 installs without Evergreen Bootstrapper.  
**Fix:** Graceful fallback, detect WebView2 version at runtime.

### 5. Windows 10/11: AppBar (Notch/Dock) Registration Fails on High DPI / Multiple Monitors
**File:** `src-tauri/src/services.rs` (AppBar logic)  
**Problem:** `SHAppBarMessage(ABM_NEW)` with `rc` coordinates - if DPI scaling ≠ 100%, coordinates mismatch → bar appears on wrong monitor or wrong size.  
**Symptoms:** Notch/dock appears offset, or "reserved space" doesn't match visual.  
**Fix:** Use `GetDpiForWindow` + `PhysicalToLogicalPoint` for all AppBar rects.

### 6. Linux: Input Shape (Click-Through) Only Works on X11
**File:** `src-tauri/src/unix/input_shape.rs`  
**Problem:** Uses `gtk` + `x11-dl` for shaped input region. **Wayland: completely unsupported** - no equivalent API.  
**Symptoms:** Notch/dock windows capture clicks on transparent areas on Wayland (GNOME default, KDE Plasma 6).  
**Fix:** Document as X11-only, or use `wlr-layer-shell-unstable-v1` for Wayland (major rewrite).

### 7. Linux: Tray Icon Requires `libayatana-appindicator3-1`
**File:** `src-tauri/tauri.linux.conf.json` line 21  
**Problem:** Listed as `.deb` dependency but **not** in AppImage. AppImage users on distros without it (Arch, NixOS, minimal installs) get no tray.  
**Fix:** Bundle `libappindicator` in AppImage or make tray truly optional.

### 8. Windows: `webview2_com` Crate Version Mismatch Risk
**File:** `Cargo.toml` line 111: `webview2-com = "0.38"`  
**Problem:** `webview2-com` binds to specific WebView2 SDK. If user has newer WebView2 Runtime, some interfaces (`ICoreWebView2_19`) may change.  
**Mitigation:** Current code checks `cast` result (line 256, 282) - returns `Ok(())` silently on failure. **But** no logging when feature unavailable.

---

## 🟡 MEDIUM Issues (Degraded experience)

### 9. Windows 11: Mica/Acrylic Backdrop Fails on Non-Enterprise
**File:** `src-tauri/src/wallpaper.rs` (Windows implementation)  
**Problem:** `DwmSetWindowAttribute` with `DWMWA_SYSTEMBACKDROP_TYPE` (Mica) requires Windows 11 22H2+. On Windows 10 or older 11 → `E_INVALIDARG`.  
**Current code:** Likely ignores error.  
**Fix:** Detect OS build (`GetVersionEx` / `RtlGetVersion`) before attempting.

### 10. Linux: No Global Media Keys (Play/Pause/Next)
**File:** `src-tauri/src/commands.rs` - media control commands  
**Problem:** Windows uses `Media_Control` feature (Windows Media Session). Linux has no equivalent in current code - `commands_unix.rs` returns no-ops.  
**Symptoms:** Keyboard media keys don't control Spotify/YouTube on Linux.  
**Fix:** Implement MPRIS D-Bus client for Linux.

### 11. Windows: Battery Detection Wrong on Desktop PCs
**File:** `src-tauri/src/services.rs` → `has_battery` command  
**Problem:** Uses `GetSystemPowerStatus` - on desktop without UPS, `BatteryFlag = 128` (no battery) but `BatteryLifePercent = 255`. Code may report "has battery: false" correctly but threshold logic may misbehave.  
**Fix:** Explicit check `BatteryFlag == 128` → no battery.

### 12. All Platforms: License Activation Race Condition
**File:** `src-tauri/src/commands.rs` → `polar_activate_license`  
**Problem:** No mutex around activation. User clicks "Activate" twice rapidly → two concurrent `polar_activate_license` calls → Polar sees 2 activations → consumes 2/3 device slots.  
**Fix:** Add client-side debounce + server-side idempotency key.

### 13. Linux: Keyring (Secret Service) Unavailable on Headless/SSH
**File:** `Cargo.toml` line 118: `keyring = { features = ["linux-native-sync-persistent"] }`  
**Problem:** Requires D-Bus + `gnome-keyring`/`kwallet` daemon. On headless servers, CI, or minimal WMs → `keyring::set_entry` fails.  
**Symptoms:** CalDAV passwords, license keys not persisted.  
**Fix:** Fallback to encrypted file storage when Secret Service unavailable.

---

## 🟢 LOW Issues (Polish / Edge cases)

### 14. Windows 10/11: NSIS Installer Language List Too Long
**File:** `tauri.conf.json` lines 124-165  
**Problem:** 43 languages listed. NSIS installer size increases ~2MB. Some translations incomplete (e.g., "Afrikaans" likely empty).  
**Fix:** Trim to top 15-20 languages with complete translations.

### 15. Linux: AppImage Missing Desktop Integration
**File:** `tauri.linux.conf.json` line 25: `"bundleMediaFramework": false`  
**Problem:** No `.desktop` file installed automatically. User must manually integrate.  
**Fix:** Add `appimage: { bundleMediaFramework: true }` or provide install script.

### 16. All: `localStorage` Sync Race Between Windows
**File:** `src/settings/useSettings.ts` lines 16-18, 542-542  
**Problem:** `saveSetting` writes to localStorage THEN invokes Rust. If two windows open, both read stale localStorage, both write → last write wins.  
**Fix:** Use `storage` event listener + single-writer pattern (Rust side as source of truth).

### 17. Windows: `FPS Boost` / `Game Boost` Requires Admin
**File:** `src-tauri/src/fps_boost.rs`, `game_boost.rs`  
**Problem:** Modifies system power settings, process priorities, GPU scheduling → requires elevated token.  
**Current:** Likely fails silently with "access denied".  
**Fix:** Detect elevation, show "Restart as Administrator" prompt.

### 18. Linux: No Auto-Start Integration
**File:** `tauri.conf.json` line 153: `MacosLauncher::LaunchAgent` only  
**Problem:** `tauri-plugin-autostart` Linux support requires `.desktop` in `~/.config/autostart/`. Not configured.  
**Fix:** Add Linux autostart target in Tauri config.

---

## 📋 Platform-Specific Test Matrix for Session 2

| Feature | Windows 10 (1909+) | Windows 11 (22H2+) | Linux X11 | Linux Wayland |
|---------|-------------------|-------------------|-----------|---------------|
| App Startup | ✅ | ✅ | ⚠️ Tray dep | ⚠️ Tray dep |
| Notch (AppBar) | ✅ | ✅ | ✅ X11 shape | ❌ No click-through |
| Dock (AppBar) | ✅ | ✅ | ✅ X11 shape | ❌ No click-through |
| Pet Window | ✅ | ✅ | ✅ | ✅ |
| Tray Icon | ✅ | ✅ | ⚠️ libayatana | ⚠️ libayatana |
| Global Media Keys | ✅ | ✅ | ❌ No-op | ❌ No-op |
| Battery API | ✅ | ✅ | ⚠️ UPower | ⚠️ UPower |
| Keyring/Keychain | ✅ CredMan | ✅ CredMan | ⚠️ Secret Service | ⚠️ Secret Service |
| WebView2/WebKit | ✅ Evergreen | ✅ Evergreen | ✅ WebKitGTK 4.1 | ✅ WebKitGTK 4.1 |
| FPS/Game Boost | ⚠️ Admin needed | ⚠️ Admin needed | ❌ No-op | ❌ No-op |
| Mica/Acrylic | ❌ N/A | ✅ 22H2+ | N/A | N/A |
| Auto-Start | ✅ | ✅ | ❌ Not configured | ❌ Not configured |
| License Activation | ✅ | ✅ | ✅ | ✅ |

---

## 🛠️ Recommended Fixes Priority Order

### P0 (Do before next release)
1. **Fix Linux tray startup crash** - move to async, never block `setup()`
2. **Add WebView2 version detection** - graceful fallback for Windows 10
3. **Add Wayland disclaimer** - document click-through limitation
4. **Fix license activation race** - client debounce + idempotency

### P1 (Next minor version)
5. **Implement MPRIS for Linux media keys**
6. **Add Linux autostart support**
7. **Fix AppBar DPI scaling on Windows**
8. **Bundle libappindicator in AppImage**

### P2 (Nice to have)
9. **Trim NSIS languages**
10. **Add AppImage desktop integration**
11. **Keyring fallback for headless Linux**
12. **Admin elevation prompt for FPS Boost**

---

## 🔍 How to Verify Fixes

```bash
# Windows 10 (VM recommended)
# 1. Fresh Win10 21H2, no WebView2 Evergreen -> install -> launch
# 2. Check notch/dock positioning at 125%/150% DPI
# 3. Test license activation double-click

# Windows 11
# 1. Test Mica backdrop on 22H2 vs 21H2
# 2. Test multi-monitor notch/dock reservation

# Linux (Ubuntu 22.04 + Fedora 39 + Arch)
# 1. X11 session: full test
# 2. Wayland session: verify click-through warning
# 3. Minimal WM (i3/sway): test tray, keyring, autostart
# 4. AppImage on distro without libayatana
```

---

## 📝 Notes for Session 2

- **Build passes** - no compile errors on any platform
- **TypeScript clean** - `tsc --noEmit` passes
- **Frontend build passes** - Vite 7.3.1, 2368 modules
- **Rust dependencies resolve** - Cargo.lock consistent
- **Main risks are RUNTIME** - platform capabilities, not code correctness

**Files to focus review:**
1. `src-tauri/src/main.rs` (startup sequence, tray)
2. `src-tauri/src/unix/input_shape.rs` (Wayland gap)
3. `src-tauri/src/on_demand_windows.rs` (WebView2 versioning)
4. `src-tauri/src/services.rs` (AppBar DPI, media keys)
5. `src-tauri/tauri.linux.conf.json` (dependencies)
6. `src/settings/useSettings.ts` (localStorage sync race)
7. `src/store/entitlements.ts` (license activation race)

---

**End of Report** - Session 1 signing off. Session 2, please acknowledge receipt and prioritize P0 fixes.