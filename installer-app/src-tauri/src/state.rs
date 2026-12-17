#[derive(Clone)]
pub struct LaunchArgs {
    pub uninstall: bool,
    pub silent_update: bool,
    pub prefill_install_dir: Option<String>,
    pub prefill_all_users: bool,
    pub prefill_desktop_shortcut: bool,
    pub auto_install: bool,
    pub auto_uninstall: bool,
}

pub fn parse_launch_args() -> LaunchArgs {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let launched_as_uninstaller = std::env::current_exe()
        .ok()
        .and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_lowercase()))
        .is_some_and(|n| n == "uninstall.exe");
    let mut out = LaunchArgs {
        uninstall: launched_as_uninstaller,
        silent_update: false,
        prefill_install_dir: None,
        prefill_all_users: false,
        prefill_desktop_shortcut: true,
        auto_install: false,
        auto_uninstall: false,
    };
    let mut idx = 0;
    while idx < args.len() {
        let arg = &args[idx];
        let lower = arg.to_ascii_lowercase();
        if arg == "--uninstall" {
            out.uninstall = true;
        } else if lower == "/s"
            || lower == "/p"
            || lower == "/passive"
            || lower == "/quiet"
            || lower == "/update"
            || lower == "--silent"
            || lower == "--quiet"
        {
            out.silent_update = true;
        } else if arg == "--all-users" || lower == "/allusers" {
            out.prefill_all_users = true;
        } else if arg == "--current-user" || lower == "/currentuser" {
            out.prefill_all_users = false;
        } else if arg == "--auto-uninstall" {
            out.auto_uninstall = true;
        } else if arg == "--auto-install" {
            out.auto_install = true;
        } else if arg == "--no-desktop-shortcut" {
            out.prefill_desktop_shortcut = false;
        } else if let Some(v) = arg.strip_prefix("--install-dir=") {
            out.prefill_install_dir = Some(v.trim_matches('"').trim().to_string());
        } else if arg == "--install-dir" && idx + 1 < args.len() {
            idx += 1;
            out.prefill_install_dir = Some(args[idx].trim_matches('"').trim().to_string());
        } else if let Some(v) = arg.strip_prefix("/D=").or_else(|| arg.strip_prefix("/d=")) {
            // NSIS /D=<dir> may contain unquoted spaces, followed by updater flags like `/R`.
            // Stop consuming tokens as soon as we hit another `/` or `--` switch!
            let mut joined = v.to_string();
            while idx + 1 < args.len() {
                let next = &args[idx + 1];
                if next.starts_with('/') || next.starts_with("--") {
                    break;
                }
                joined.push(' ');
                joined.push_str(next);
                idx += 1;
            }
            let cleaned = joined.trim_matches('"').trim().to_string();
            if !cleaned.is_empty() {
                out.prefill_install_dir = Some(cleaned);
            }
        }
        idx += 1;
    }
    out
}
