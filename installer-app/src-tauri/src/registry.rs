use windows::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegGetValueW, RegSetValueExW, HKEY,
    HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_WRITE, REG_DWORD, REG_OPTION_NON_VOLATILE,
    REG_SZ, RRF_RT_REG_SZ,
};
use windows::core::PCWSTR;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

const UNINSTALL_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\NuvoraOS";
const LEGACY_UNINSTALL_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Nectar";

pub struct UninstallInfo<'a> {
    pub display_name: &'a str,
    pub display_icon: &'a str,
    pub display_version: &'a str,
    pub publisher: &'a str,
    pub install_location: &'a str,
    pub uninstall_string: &'a str,
    pub estimated_size_kb: u32,
}

pub fn write_uninstall_entry(all_users: bool, info: &UninstallInfo) -> windows::core::Result<()> {
    unsafe {
        let root = if all_users { HKEY_LOCAL_MACHINE } else { HKEY_CURRENT_USER };
        let subkey_w = wide(UNINSTALL_SUBKEY);
        let mut hkey = HKEY::default();

        RegCreateKeyExW(
            root,
            PCWSTR(subkey_w.as_ptr()),
            Some(0),
            PCWSTR::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut hkey,
            None,
        )
        .ok()?;

        set_string(hkey, "DisplayName", info.display_name)?;
        set_string(hkey, "DisplayIcon", info.display_icon)?;
        set_string(hkey, "DisplayVersion", info.display_version)?;
        set_string(hkey, "Publisher", info.publisher)?;
        set_string(hkey, "InstallLocation", info.install_location)?;
        set_string(hkey, "UninstallString", info.uninstall_string)?;
        set_dword(hkey, "NoModify", 1)?;
        set_dword(hkey, "NoRepair", 1)?;
        set_dword(hkey, "EstimatedSize", info.estimated_size_kb)?;

        RegCloseKey(hkey).ok()?;
    }
    Ok(())
}

unsafe fn set_string(hkey: HKEY, name: &str, value: &str) -> windows::core::Result<()> {
    let name_w = wide(name);
    let value_w = wide(value);
    let bytes = std::slice::from_raw_parts(value_w.as_ptr() as *const u8, value_w.len() * 2);
    RegSetValueExW(hkey, PCWSTR(name_w.as_ptr()), Some(0), REG_SZ, Some(bytes)).ok()
}

unsafe fn set_dword(hkey: HKEY, name: &str, value: u32) -> windows::core::Result<()> {
    let name_w = wide(name);
    let bytes = value.to_le_bytes();
    RegSetValueExW(hkey, PCWSTR(name_w.as_ptr()), Some(0), REG_DWORD, Some(&bytes)).ok()
}

pub fn remove_uninstall_entry(all_users: bool) -> windows::core::Result<()> {
    unsafe {
        let root = if all_users { HKEY_LOCAL_MACHINE } else { HKEY_CURRENT_USER };
        let subkey_w = wide(UNINSTALL_SUBKEY);
        let legacy_subkey_w = wide(LEGACY_UNINSTALL_SUBKEY);
        for reg_app in [r"Software\nuvoraos", r"Software\kua8\nectar"] {
            let install_key = wide(reg_app);
            let _ = RegDeleteTreeW(root, PCWSTR(install_key.as_ptr()));
        }
        let _ = RegDeleteTreeW(root, PCWSTR(legacy_subkey_w.as_ptr()));
        RegDeleteTreeW(root, PCWSTR(subkey_w.as_ptr())).ok()
    }
}

fn read_sz(root: HKEY, subkey: &str, value_name: &str) -> Option<String> {
    unsafe {
        let subkey_w = wide(subkey);
        let value_w = wide(value_name);
        let mut bytes: u32 = 0;
        let status = RegGetValueW(
            root,
            PCWSTR(subkey_w.as_ptr()),
            PCWSTR(value_w.as_ptr()),
            RRF_RT_REG_SZ,
            None,
            None,
            Some(&mut bytes),
        );
        if status.is_err() || bytes < 2 {
            return None;
        }
        let mut buf = vec![0u16; (bytes as usize + 1) / 2];
        let status2 = RegGetValueW(
            root,
            PCWSTR(subkey_w.as_ptr()),
            PCWSTR(value_w.as_ptr()),
            RRF_RT_REG_SZ,
            None,
            Some(buf.as_mut_ptr() as *mut _),
            Some(&mut bytes),
        );
        if status2.is_err() {
            return None;
        }
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        let s = String::from_utf16_lossy(&buf[..end]).trim().to_string();
        if s.is_empty() { None } else { Some(s) }
    }
}

/// Finds an existing NuvoraOS installation directory and scope from the Windows Registry.
pub fn read_existing_install() -> Option<(std::path::PathBuf, bool)> {
    for (root, all_users) in [(HKEY_CURRENT_USER, false), (HKEY_LOCAL_MACHINE, true)] {
        for subkey in [UNINSTALL_SUBKEY, LEGACY_UNINSTALL_SUBKEY] {
            if let Some(loc) = read_sz(root, subkey, "InstallLocation") {
                let p = std::path::PathBuf::from(loc);
                if p.exists() {
                    return Some((p, all_users));
                }
            }
        }
        if let Some(loc) = read_sz(root, r"Software\nuvoraos", "") {
            let p = std::path::PathBuf::from(loc);
            if p.exists() {
                return Some((p, all_users));
            }
        }
    }
    None
}
