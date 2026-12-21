
//! Extra Chromium flags for the WebView2 windows.
//!
//! The base set keeps the runtime quiet (no background networking, tiny disk
//! caches) without hobbling the renderer. The old set also forced
//! `--renderer-process-limit=1`, `--enable-low-end-device-mode` and a 1 MB V8
//! nursery to shave RAM. On a multi-window app that was a trap: low-end mode +
//! the tiny nursery add GC and raster stalls on top of every window sharing one
//! renderer, which is the "dock stops responding" report. Those flags stay out.
//! `--process-per-site` gets the memory win from the shared part without the
//! stall flags: NuvoraOS's four windows all live on `tauri.localhost`, so WebView2
//! runs them in one renderer process instead of four fixed ~30 MB Chromium
//! renderer processes (measured: ~75 MB less private commit, ~20 MB less active
//! private working set, same idle CPU). The opt-in "maximum memory saving"
//! mode still appends `--disable-gpu`, which moves compositing to the CPU and
//! stays opt-in.
//!
//! `--js-flags=--max-old-space-size=192` caps V8's old-generation heap. Without
//! a cap V8 happily lets the renderer grow past 300 MB before a major GC, and
//! it rarely gives those pages back: on an always-on dock/notch the JS live set
//! is ~25 MB, so 192 MB is several times headroom while keeping the parked
//! renderer far smaller. It does not touch the young-generation nursery (the
//! 1 MB nursery is what caused the old GC stalls). Disk/shader caches are cut
//! to a few MB because WebView2 re-fetches none of NuvoraOS's bundled assets.

const BASE_ARGS: &str = concat!(
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,",
    "InterestFeedContentSuggestions,MediaRouter,OptimizationHints,Translate,",
    "AutofillServerCommunication,CertificateTransparencyComponentUpdater,",
    "SegmentationPlatform,BackgroundFetch ",
    "--autoplay-policy=no-user-gesture-required ",
    "--no-first-run --no-default-browser-check --disable-sync ",
    "--disable-background-networking --disable-component-update ",
    "--disable-domain-reliability --disable-breakpad ",
    "--disable-gpu-shader-disk-cache --disable-speech-api ",
    "--js-flags=--max-old-space-size=144 ",
    "--disk-cache-size=2097152 --media-cache-size=1048576 --gpu-program-cache-size-kb=2048 ",
    "--num-raster-threads=2 ",
    "--process-per-site"
);

const ULTRA_ARGS: &str = " --disable-gpu";

fn settings_file() -> Option<std::path::PathBuf> {
    let appdata = std::env::var_os("APPDATA")?;
    Some(
        std::path::PathBuf::from(appdata)
            .join("com.fruyorsan.nuvoraos")
            .join("settings.json"),
    )
}

fn read_setting(key: &str) -> Option<serde_json::Value> {
    let path = settings_file()?;
    // Shared reader: tolerates a UTF-8 BOM written by Notepad/PowerShell. A
    // parse failure here silently dropped the GPU/memory flags at startup.
    crate::utils::read_settings_map(&path)?.get(key).cloned()
}

fn flag_enabled(key: &str) -> bool {
    match read_setting(key) {
        Some(serde_json::Value::Bool(b)) => b,
        Some(serde_json::Value::String(s)) => s == "true",
        _ => false,
    }
}

pub fn arguments() -> String {
    let mut args = String::from(BASE_ARGS);
    if flag_enabled("nuvoraos-ram-ultra") {
        args.push_str(ULTRA_ARGS);
    }
    args
}

pub fn apply() {
    if std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_some() {
        return;
    }
    std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", arguments());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base_args_keep_the_wry_defaults() {
        assert!(BASE_ARGS.contains("msWebOOUI"));
        assert!(BASE_ARGS.contains("msPdfOOUI"));
        assert!(BASE_ARGS.contains("msSmartScreenProtection"));
        assert!(BASE_ARGS.contains("--autoplay-policy=no-user-gesture-required"));
    }

    #[test]
    fn feature_list_is_a_single_flag() {
        assert_eq!(BASE_ARGS.matches("--disable-features=").count(), 1);
    }

    #[test]
    fn same_origin_windows_share_a_renderer() {
        assert!(BASE_ARGS.contains("--process-per-site"));
        // The stall flags that caused the dock freeze stay out.
        assert!(!BASE_ARGS.contains("--renderer-process-limit"));
        assert!(!BASE_ARGS.contains("--enable-low-end-device-mode"));
        assert!(!BASE_ARGS.contains("max-semi-space-size"));
    }

    #[test]
    fn renderer_heap_and_caches_are_capped() {
        assert!(BASE_ARGS.contains("--js-flags=--max-old-space-size=144"));
        assert!(BASE_ARGS.contains("--num-raster-threads=2"));
        assert!(BASE_ARGS.contains("--disk-cache-size=2097152"));
        assert!(BASE_ARGS.contains("--media-cache-size=1048576"));
        assert!(BASE_ARGS.contains("--gpu-program-cache-size-kb=2048"));
        assert!(BASE_ARGS.contains("--disable-gpu-shader-disk-cache"));
    }
}
