use std::cmp::Ordering as CmpOrdering;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{UpdaterBuilder, UpdaterExt};

/// Minimum time between background update checks. Manual checks bypass this.
/// Kept short so a freshly published release shows up the same day.
const CHECK_INTERVAL_SECS: i64 = 30 * 60;
/// Network timeout for a single manifest request.
const CHECK_TIMEOUT_SECS: u64 = 20;
/// Maximum time allowed for downloading and launching an update installer.
const DOWNLOAD_TIMEOUT_SECS: u64 = 180;
/// Number of attempts for manifest checks before surfacing an error.
const MAX_CHECK_ATTEMPTS: usize = 2;
/// A release must be at least this old before auto-update installs it, so a
/// broken release cannot reach everyone within minutes of being published.
const MIN_AUTO_INSTALL_AGE_SECS: i64 = 24 * 60 * 60;
const STATE_FILE: &str = "update-state.json";
const RELEASES_API: &str = "https://api.github.com/repos/botnyro-afk/NuvoraOS/releases?per_page=15";
const STABLE_MANIFEST_URL: &str =
    "https://github.com/botnyro-afk/NuvoraOS/releases/latest/download/latest.json";
const RELEASES_PAGE: &str = "https://github.com/botnyro-afk/NuvoraOS/releases/latest";

/// Serializes manifest requests so concurrent callers share a single network hit.
static CHECK_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static UPDATE_BUSY: AtomicBool = AtomicBool::new(false);
static LAST_CHECK: Mutex<Option<UpdateCheckResult>> = Mutex::new(None);

#[derive(Clone, Default, Serialize)]
pub struct UpdateCheckResult {
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub date: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body: Option<String>,
}

#[derive(Default, Serialize, Deserialize)]
struct PersistedUpdateState {
    last_check: i64,
    app_version: String,
    version: String,
    date: String,
    #[serde(default)]
    channel: String,
}

struct BusyGuard;

impl Drop for BusyGuard {
    fn drop(&mut self) {
        UPDATE_BUSY.store(false, Ordering::SeqCst);
    }
}

#[derive(Debug, Clone, Eq, PartialEq)]
struct SemVer {
    major: u64,
    minor: u64,
    patch: u64,
    pre: Option<String>,
}

fn parse_semver(raw: &str) -> Option<SemVer> {
    let trimmed = raw.trim().strip_prefix('v').unwrap_or(raw.trim());
    let without_build = trimmed.split('+').next()?;
    let (core, pre) = match without_build.split_once('-') {
        Some((c, p)) if !p.is_empty() => (c, Some(p.to_string())),
        Some(_) => return None,
        None => (without_build, None),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch = parts.next()?.parse().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some(SemVer {
        major,
        minor,
        patch,
        pre,
    })
}

fn cmp_prerelease(a: &str, b: &str) -> CmpOrdering {
    for (pa, pb) in a.split('.').zip(b.split('.')) {
        let ord = match (pa.parse::<u64>(), pb.parse::<u64>()) {
            (Ok(na), Ok(nb)) => na.cmp(&nb),
            (Ok(_), Err(_)) => CmpOrdering::Less,
            (Err(_), Ok(_)) => CmpOrdering::Greater,
            (Err(_), Err(_)) => pa.cmp(pb),
        };
        if ord != CmpOrdering::Equal {
            return ord;
        }
    }
    a.split('.').count().cmp(&b.split('.').count())
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> CmpOrdering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(|| match (&self.pre, &other.pre) {
                (None, None) => CmpOrdering::Equal,
                (None, Some(_)) => CmpOrdering::Greater,
                (Some(_), None) => CmpOrdering::Less,
                (Some(a), Some(b)) => cmp_prerelease(a, b),
            })
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<CmpOrdering> {
        Some(self.cmp(other))
    }
}

pub fn is_newer_version(candidate: &str, current: &str) -> bool {
    match (parse_semver(candidate), parse_semver(current)) {
        (Some(cand), Some(curr)) => cand > curr,
        _ => false,
    }
}

fn prerelease_channel(app: &AppHandle) -> bool {
    crate::utils::get_setting_str(app, "nectar-update-channel").as_deref() == Some("prerelease")
}

fn channel_name(app: &AppHandle) -> &'static str {
    if prerelease_channel(app) { "prerelease" } else { "stable" }
}

/// Manifest of the highest-versioned release, pre-releases included (GitHub's `latest` skips them).
async fn newest_release_manifest() -> Result<Option<(SemVer, tauri::Url)>, String> {
    let client = reqwest::Client::builder()
        .user_agent("NuvoraOS")
        .timeout(Duration::from_secs(CHECK_TIMEOUT_SECS))
        .build()
        .map_err(|e| format!("http client init failed: {e}"))?;

    let resp = client
        .get(RELEASES_API)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("releases API request failed: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let remaining = resp
            .headers()
            .get("x-ratelimit-remaining")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("?");
        return Err(format!("GitHub releases API returned HTTP {status} (ratelimit remaining: {remaining})"));
    }

    let body = resp.text().await.map_err(|e| format!("failed reading releases body: {e}"))?;
    let releases: Vec<serde_json::Value> =
        serde_json::from_str(&body).map_err(|e| format!("invalid releases JSON: {e}"))?;

    let best = releases
        .iter()
        .filter(|release| release["draft"] != true)
        .filter_map(|release| {
            let tag = release["tag_name"].as_str()?;
            let ver = parse_semver(tag)?;
            let url = release["assets"].as_array()?.iter().find_map(|asset| {
                (asset["name"] == "latest.json")
                    .then(|| asset["browser_download_url"].as_str())
                    .flatten()
                    .and_then(|u| u.parse::<tauri::Url>().ok())
            })?;
            Some((ver, url))
        })
        .max_by(|a, b| a.0.cmp(&b.0));

    Ok(best)
}

/// Updater for the chosen channel, falling back to stable if the release list cannot be read.
async fn channel_updater(app: &AppHandle, timeout: Duration) -> UpdaterBuilder {
    let builder = app.updater_builder().timeout(timeout);
    if !prerelease_channel(app) {
        return builder;
    }
    match newest_release_manifest().await {
        Ok(Some((ver, url))) => {
            crate::diagnostics::log(&format!(
                "update: prerelease channel resolved v{}.{}.{}{}",
                ver.major,
                ver.minor,
                ver.patch,
                ver.pre.as_deref().map(|p| format!("-{p}")).unwrap_or_default()
            ));
            let mut endpoints = vec![url];
            if let Ok(stable) = STABLE_MANIFEST_URL.parse::<tauri::Url>() {
                if !endpoints.contains(&stable) {
                    endpoints.push(stable);
                }
            }
            builder
                .endpoints(endpoints)
                .unwrap_or_else(|_| app.updater_builder().timeout(timeout))
        }
        Ok(None) => {
            crate::diagnostics::log("update: no prerelease manifest found, falling back to stable");
            builder
        }
        Err(err) => {
            crate::diagnostics::log(&format!("update: prerelease lookup failed ({err}), falling back to stable"));
            builder
        }
    }
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn state_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join(STATE_FILE))
}

fn read_state(app: &AppHandle) -> PersistedUpdateState {
    state_path(app)
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|content| serde_json::from_str(&content).ok())
        .unwrap_or_default()
}

fn write_state(app: &AppHandle, state: &PersistedUpdateState) {
    let Some(path) = state_path(app) else { return };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let Ok(content) = serde_json::to_string(state) else { return };
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, &content).is_ok() {
        if std::fs::rename(&tmp, &path).is_err() {
            let _ = std::fs::write(&path, &content);
            let _ = std::fs::remove_file(&tmp);
        }
    } else {
        let _ = std::fs::write(&path, &content);
    }
}

fn clear_cached_available_version(app: &AppHandle) {
    let mut state = read_state(app);
    state.version.clear();
    state.date.clear();
    state.app_version = app.package_info().version.to_string();
    write_state(app, &state);
    if let Ok(mut cached) = LAST_CHECK.lock() {
        *cached = Some(UpdateCheckResult::default());
    }
}

fn result_from_state(state: &PersistedUpdateState, current_version: &str) -> UpdateCheckResult {
    if state.version.is_empty() || !is_newer_version(&state.version, current_version) {
        return UpdateCheckResult::default();
    }
    UpdateCheckResult {
        available: true,
        version: Some(state.version.clone()),
        date: (!state.date.is_empty()).then(|| state.date.clone()),
        body: None,
    }
}

/// Returns a cached result only when the last check is recent and was made
/// against the version currently running (so updating invalidates the cache).
fn cached_result(app: &AppHandle) -> Option<UpdateCheckResult> {
    let state = read_state(app);
    let now = now_secs();
    if state.last_check == 0 || now < state.last_check || now - state.last_check >= CHECK_INTERVAL_SECS {
        return None;
    }
    let current = app.package_info().version.to_string();
    if state.app_version != current || state.channel != channel_name(app) {
        return None;
    }
    Some(result_from_state(&state, &current))
}

pub fn release_is_old_enough(result: &UpdateCheckResult) -> bool {
    match result.date.as_deref().and_then(parse_rfc3339_utc) {
        Some(published) => {
            let now = now_secs();
            now >= published && now - published >= MIN_AUTO_INSTALL_AGE_SECS
        }
        None => false,
    }
}

async fn fetch_update_once(app: &AppHandle, timeout: Duration) -> Result<Option<tauri_plugin_updater::Update>, String> {
    let updater = channel_updater(app, timeout)
        .await
        .build()
        .map_err(|e| format!("updater init failed: {e}"))?;

    tokio::time::timeout(timeout, updater.check())
        .await
        .map_err(|_| "update check timed out".to_string())?
        .map_err(|e| e.to_string())
}

/// Checks for an update at most once per `CHECK_INTERVAL_SECS` unless `force`
/// is set. Development builds skip the automatic network check because their
/// version never tracks releases; manual checks still work.
pub async fn check(app: &AppHandle, force: bool) -> Result<UpdateCheckResult, String> {
    if !force {
        if let Some(cached) = cached_result(app) {
            return Ok(cached);
        }
        #[cfg(debug_assertions)]
        {
            return Ok(UpdateCheckResult::default());
        }
    }

    let _guard = CHECK_LOCK.lock().await;

    // Another caller may have completed a check while we waited for the lock.
    if !force {
        if let Some(cached) = cached_result(app) {
            return Ok(cached);
        }
    }

    let channel = channel_name(app);
    let current_version = app.package_info().version.to_string();
    crate::diagnostics::log(&format!(
        "update: checking for updates (force={force}, channel={channel}, current={current_version})"
    ));

    let mut last_err = String::new();
    let mut update = None;
    for attempt in 1..=MAX_CHECK_ATTEMPTS {
        match fetch_update_once(app, Duration::from_secs(CHECK_TIMEOUT_SECS)).await {
            Ok(found) => {
                update = found;
                last_err.clear();
                break;
            }
            Err(err) => {
                crate::diagnostics::log(&format!("update: check attempt {attempt}/{MAX_CHECK_ATTEMPTS} failed: {err}"));
                last_err = err;
                if attempt < MAX_CHECK_ATTEMPTS {
                    tokio::time::sleep(Duration::from_millis(1500)).await;
                }
            }
        }
    }

    if !last_err.is_empty() {
        return Err(last_err);
    }

    let result = match &update {
        Some(update) if is_newer_version(&update.version, &current_version) => UpdateCheckResult {
            available: true,
            version: Some(update.version.clone()),
            date: update
                .raw_json
                .get("pub_date")
                .and_then(|value| value.as_str())
                .map(str::to_string),
            body: update.body.clone(),
        },
        Some(update) => {
            crate::diagnostics::log(&format!(
                "update: ignoring remote version {} (not newer than {current_version})",
                update.version
            ));
            UpdateCheckResult::default()
        }
        None => UpdateCheckResult::default(),
    };

    write_state(
        app,
        &PersistedUpdateState {
            last_check: now_secs(),
            app_version: current_version,
            version: result.version.clone().unwrap_or_default(),
            date: result.date.clone().unwrap_or_default(),
            channel: channel.to_string(),
        },
    );
    if let Ok(mut cached) = LAST_CHECK.lock() {
        *cached = Some(result.clone());
    }
    if result.available {
        crate::diagnostics::log(&format!(
            "update: available v{}",
            result.version.as_deref().unwrap_or("?")
        ));
    } else {
        crate::diagnostics::log("update: already up to date");
    }
    Ok(result)
}

/// Downloads and installs the available update. On Windows the updater plugin
/// launches the NSIS installer and terminates this process, which then
/// relaunches the app; on other platforms this returns after restarting.
pub async fn install(app: &AppHandle) -> Result<(), String> {
    if !is_installed_copy() {
        crate::diagnostics::log("update: this copy is not installed (portable or development build), opening the release page instead of running the installer");
        let _ = tauri_plugin_opener::open_url(RELEASES_PAGE, None::<&str>);
        let _ = app.emit("auto-update-status", serde_json::json!({ "status": "done" }));
        return Ok(());
    }
    if install_needs_unavailable_elevation() {
        let msg = "Administrator permission is required to update an all-users installation. Restart NuvoraOS as administrator or install the latest update manually.";
        crate::diagnostics::log(&format!("update: blocked install — {msg}"));
        let _ = app.emit("auto-update-status", serde_json::json!({ "status": "done" }));
        return Err(msg.to_string());
    }
    if UPDATE_BUSY.swap(true, Ordering::SeqCst) {
        return Err("an update is already in progress".to_string());
    }
    let _busy_guard = BusyGuard;

    let result = install_inner(app).await;
    if let Err(e) = &result {
        crate::diagnostics::log(&format!("update install failed: {e}"));
        // Always dismiss the fullscreen overlay on failure so the user is never locked out.
        let _ = app.emit("auto-update-status", serde_json::json!({ "status": "done" }));
    }
    result
}

fn is_installed_copy() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(PathBuf::from))
        .is_some_and(|dir| crate::uninstall_registry::install_scope(&dir).is_some())
}

fn installer_scope_args() -> Vec<String> {
    let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)) else { return Vec::new() };
    let Some(all_users) = crate::uninstall_registry::install_scope(&dir) else { return Vec::new() };
    vec![
        if all_users { "--all-users" } else { "--current-user" }.to_string(),
        format!("--install-dir={}", dir.display()),
    ]
}

fn install_needs_unavailable_elevation() -> bool {
    let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)) else { return false };
    crate::uninstall_registry::install_scope(&dir) == Some(true) && !crate::native_uninstall::is_elevated()
}

async fn install_inner(app: &AppHandle) -> Result<(), String> {
    // Hold the check lock so a concurrent check cannot mutate state mid-install.
    let _guard = CHECK_LOCK.lock().await;

    let hook_handle = app.clone();
    let updater = channel_updater(app, Duration::from_secs(DOWNLOAD_TIMEOUT_SECS))
        .await
        .installer_args(installer_scope_args())
        .on_before_exit(move || {
            crate::diagnostics::log("update: running pre-exit cleanup before launching installer");
            clear_cached_available_version(&hook_handle);
            let _ = hook_handle.emit("auto-update-status", serde_json::json!({ "status": "installing" }));
            crate::commands::cleanup_before_external_exit(&hook_handle, true);
            hook_handle.cleanup_before_exit();
        })
        .build()
        .map_err(|e| format!("updater build failed: {e}"))?;

    let update = tokio::time::timeout(Duration::from_secs(CHECK_TIMEOUT_SECS), updater.check())
        .await
        .map_err(|_| "update check timed out".to_string())?
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no update available".to_string())?;

    let current_version = app.package_info().version.to_string();
    if !is_newer_version(&update.version, &current_version) {
        return Err(format!(
            "remote version {} is not newer than current {current_version}",
            update.version
        ));
    }

    crate::diagnostics::log(&format!(
        "update: downloading v{} (current v{current_version})",
        update.version
    ));
    let _ = app.emit("auto-update-status", serde_json::json!({ "status": "downloading", "progress": 0 }));

    let progress_handle = app.clone();
    let downloaded = Arc::new(AtomicU64::new(0));
    let downloaded_cb = downloaded.clone();
    let last_pct = Arc::new(AtomicU32::new(0));
    let last_pct_cb = last_pct.clone();
    let last_milestone = Arc::new(AtomicU32::new(0));
    let last_milestone_cb = last_milestone.clone();

    tokio::time::timeout(
        Duration::from_secs(DOWNLOAD_TIMEOUT_SECS),
        update.download_and_install(
            move |chunk_len, total| {
                let current = downloaded_cb.fetch_add(chunk_len as u64, Ordering::Relaxed) + chunk_len as u64;
                if let Some(total) = total {
                    if total > 0 {
                        let progress = ((current.saturating_mul(100)) / total).min(100) as u32;
                        let prev = last_pct_cb.swap(progress, Ordering::Relaxed);
                        if progress != prev {
                            let _ = progress_handle.emit(
                                "auto-update-status",
                                serde_json::json!({ "status": "downloading", "progress": progress }),
                            );
                        }
                        let milestone = (progress / 25) * 25;
                        if milestone >= 25 && milestone > last_milestone_cb.load(Ordering::Relaxed) {
                            last_milestone_cb.store(milestone, Ordering::Relaxed);
                            crate::diagnostics::log(&format!("update: download {milestone}% ({current}/{total} bytes)"));
                        }
                    }
                }
            },
            || {
                crate::diagnostics::log("update: download verified, preparing installer");
            },
        ),
    )
    .await
    .map_err(|_| "update download timed out".to_string())?
    .map_err(|e| e.to_string())?;

    // Windows: `download_and_install` launches the installer and exits inside
    // the plugin, so this is only reached on other platforms (or unexpected return).
    #[cfg(not(windows))]
    {
        let _ = app.emit("auto-update-status", serde_json::json!({ "status": "done" }));
        app.restart()
    }

    #[cfg(windows)]
    {
        let _ = app.emit("auto-update-status", serde_json::json!({ "status": "done" }));
        Ok(())
    }
}

/// Startup entry point: always checks silently so the UI can show an update badge,
/// and auto-installs only when the user enabled it and the release has aged.
pub async fn run_startup_check(app: AppHandle) {
    let auto_update = crate::utils::get_setting_str(&app, "nectar-auto-update").as_deref() == Some("true");

    let ready_to_install = |result: &UpdateCheckResult| prerelease_channel(&app) || release_is_old_enough(result);

    let result = match check(&app, false).await {
        Ok(result) => result,
        Err(err) => {
            crate::diagnostics::log(&format!("startup update check failed: {err}"));
            return;
        }
    };

    let _ = app.emit("update-available", &result);

    if !result.available {
        return;
    }

    if auto_update && ready_to_install(&result) && !is_installed_copy() {
        crate::diagnostics::log("auto-update: skipping silent install, this copy is not installed (portable or development build); leaving update available");
    } else if auto_update && ready_to_install(&result) && install_needs_unavailable_elevation() {
        crate::diagnostics::log("auto-update: skipping silent install, all-users install needs elevation this process doesn't have; leaving update available for manual install");
    } else if auto_update && ready_to_install(&result) {
        // On Windows this exits the process inside the updater plugin on success.
        if let Err(err) = install(&app).await {
            crate::diagnostics::log(&format!("auto-update: install failed: {err}"));
        }
    }
}

#[tauri::command]
pub async fn check_for_updates(app: AppHandle, force: bool) -> Result<UpdateCheckResult, String> {
    let result = check(&app, force).await?;
    let _ = app.emit("update-available", &result);
    Ok(result)
}

#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    install(&app).await
}

#[tauri::command]
pub fn get_update_state(app: AppHandle) -> UpdateCheckResult {
    let current = app.package_info().version.to_string();
    if let Ok(cached) = LAST_CHECK.lock() {
        if let Some(result) = cached.as_ref() {
            if !result.available || result.version.as_deref().is_some_and(|v| is_newer_version(v, &current)) {
                return result.clone();
            }
        }
    }
    result_from_state(&read_state(&app), &current)
}

fn parse_rfc3339_utc(value: &str) -> Option<i64> {
    if value.len() < 20 || !value.ends_with('Z') {
        return None;
    }
    let bytes = value.as_bytes();
    if bytes[4] != b'-' || bytes[7] != b'-' || bytes[10] != b'T' {
        return None;
    }
    let year: i64 = value.get(0..4)?.parse().ok()?;
    let month: i64 = value.get(5..7)?.parse().ok()?;
    let day: i64 = value.get(8..10)?.parse().ok()?;
    let hour: i64 = value.get(11..13)?.parse().ok()?;
    let minute: i64 = value.get(14..16)?.parse().ok()?;
    let second: i64 = value.get(17..19)?.parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || minute > 59 || second > 60 {
        return None;
    }
    let days = days_from_civil(year, month, day);
    Some(days * 86_400 + hour * 3_600 + minute * 60 + second)
}

/// Howard Hinnant's days-from-civil algorithm.
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let year_of_era = year - era * 400;
    let shifted_month = if month > 2 { month - 3 } else { month + 9 };
    let day_of_year = (153 * shifted_month + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

#[cfg(test)]
mod tests {
    use super::{
        days_from_civil, is_newer_version, parse_rfc3339_utc, parse_semver, release_is_old_enough,
        result_from_state, PersistedUpdateState, UpdateCheckResult,
    };

    #[test]
    fn parses_tauri_action_pub_date() {
        assert_eq!(parse_rfc3339_utc("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_rfc3339_utc("2026-09-13T18:14:46Z"), Some(1_789_323_286));
        assert_eq!(parse_rfc3339_utc("2026-09-13T18:14:46.123Z"), Some(1_789_323_286));
    }

    #[test]
    fn rejects_non_utc_and_malformed_dates() {
        assert_eq!(parse_rfc3339_utc("2026-09-13T18:14:46+02:00"), None);
        assert_eq!(parse_rfc3339_utc("not-a-date"), None);
        assert_eq!(parse_rfc3339_utc("2026-13-40T99:99:99Z"), None);
    }

    #[test]
    fn computes_civil_days() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(days_from_civil(2026, 9, 13), 20_709);
    }

    #[test]
    fn compares_semver_versions_accurately() {
        assert!(is_newer_version("1.11.3", "1.11.2"));
        assert!(is_newer_version("v1.12.0", "1.11.9"));
        assert!(is_newer_version("1.12.0", "1.12.0-beta.1"));
        assert!(is_newer_version("1.12.0-beta.10", "1.12.0-beta.2"));
        assert!(!is_newer_version("1.11.2", "1.11.2"));
        assert!(!is_newer_version("1.11.1", "1.11.2"));
        assert!(!is_newer_version("1.11.2-rc.1", "1.11.2"));
        assert!(parse_semver("invalid").is_none());
    }

    #[test]
    fn ignores_stale_or_non_newer_cached_state() {
        let state = PersistedUpdateState {
            last_check: 100,
            app_version: "1.11.2".into(),
            version: "1.11.2".into(),
            date: "2026-01-01T00:00:00Z".into(),
            channel: "stable".into(),
        };
        assert!(!result_from_state(&state, "1.11.2").available);

        let newer = PersistedUpdateState {
            version: "1.11.3".into(),
            ..state
        };
        assert!(result_from_state(&newer, "1.11.2").available);
    }

    #[test]
    fn future_release_date_is_not_treated_as_aged() {
        let result = UpdateCheckResult {
            available: true,
            version: Some("9.9.9".into()),
            date: Some("2099-01-01T00:00:00Z".into()),
            body: None,
        };
        assert!(!release_is_old_enough(&result));
    }
}
