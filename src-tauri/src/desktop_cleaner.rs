//! Windows Desktop Cleaner & Folder Organizer backend.
//!
//! Scans the user's Desktop (resolving OneDrive/custom Desktop paths via `FOLDERID_Desktop`),
//! groups applications (`.lnk`/`.url`), games, images, documents, media, archives, installers,
//! code files, and other items into clean categorized folders, and persists an atomic undo manifest.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopFileItem {
    pub name: String,
    pub ext: String,
    pub is_shortcut: bool,
    pub size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopCategoryGroup {
    pub id: String,
    pub folder_name: String,
    pub count: usize,
    pub items: Vec<DesktopFileItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopScanResult {
    pub desktop_path: String,
    pub total_items: usize,
    pub existing_folders: usize,
    pub categories: Vec<DesktopCategoryGroup>,
    pub can_undo: bool,
    pub last_organized_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopCleanReport {
    pub moved_count: u32,
    pub folders_created: u32,
    pub can_undo: bool,
    pub categories_moved: Vec<DesktopCategoryGroup>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct UndoMove {
    from: String,
    to: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct UndoManifest {
    timestamp: u64,
    created_dirs: Vec<String>,
    moves: Vec<UndoMove>,
}

const CATEGORY_ORDER: &[&str] = &[
    "applications",
    "games",
    "images",
    "documents",
    "media",
    "archives",
    "installers",
    "code",
    "other",
];

fn category_folder_name(id: &str, lang: &str) -> &'static str {
    let is_tr = lang.starts_with("tr");
    match id {
        "applications" => if is_tr { "Uygulamalar" } else { "Applications" },
        "games" => if is_tr { "Oyunlar" } else { "Games" },
        "images" => if is_tr { "Görseller" } else { "Images" },
        "documents" => if is_tr { "Belgeler" } else { "Documents" },
        "media" => if is_tr { "Medya" } else { "Media" },
        "archives" => if is_tr { "Arşivler" } else { "Archives" },
        "installers" => if is_tr { "Kurulumlar" } else { "Installers" },
        "code" => if is_tr { "Kod & Projeler" } else { "Code & Projects" },
        _ => if is_tr { "Diğer Dosyalar" } else { "Other Files" },
    }
}

fn known_category_folder_names() -> &'static [&'static str] {
    &[
        "Uygulamalar",
        "Applications",
        "Oyunlar",
        "Games",
        "Görseller",
        "Images",
        "Belgeler",
        "Documents",
        "Medya",
        "Media",
        "Arşivler",
        "Archives",
        "Kurulumlar",
        "Installers",
        "Kod & Projeler",
        "Code & Projects",
        "Diğer Dosyalar",
        "Other Files",
    ]
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn resolve_desktop_dir() -> Result<PathBuf, String> {
    unsafe {
        use windows::Win32::System::Com::CoTaskMemFree;
        use windows::Win32::UI::Shell::{FOLDERID_Desktop, SHGetKnownFolderPath, KF_FLAG_DEFAULT};
        if let Ok(pwstr) = SHGetKnownFolderPath(&FOLDERID_Desktop, KF_FLAG_DEFAULT, None) {
            let s = pwstr.to_string().ok();
            CoTaskMemFree(Some(pwstr.0 as *const _));
            if let Some(p) = s {
                let path = PathBuf::from(p);
                if path.exists() {
                    return Ok(path);
                }
            }
        }
    }

    std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .map(|p| p.join("Desktop"))
        .filter(|p| p.exists())
        .ok_or_else(|| "Could not resolve Desktop folder".to_string())
}

fn manifest_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|d| d.join("desktop-cleaner-undo.json"))
}

fn read_manifest(path: &Path) -> Option<UndoManifest> {
    let raw = fs::read_to_string(path).ok()?;
    let parsed: UndoManifest = serde_json::from_str(&raw).ok()?;
    if parsed.moves.is_empty() {
        None
    } else {
        Some(parsed)
    }
}

fn is_hidden_or_system(path: &Path) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if let Ok(meta) = fs::metadata(path) {
            const HIDDEN: u32 = 0x2;
            const SYSTEM: u32 = 0x4;
            let attrs = meta.file_attributes();
            return (attrs & (HIDDEN | SYSTEM)) != 0;
        }
    }
    false
}

fn is_game_shortcut(name_lower: &str, url_content_lower: &str) -> bool {
    const GAME_KEYWORDS: &[&str] = &[
        "steam",
        "epic games",
        "valorant",
        "riot client",
        "league of legends",
        "minecraft",
        "roblox",
        "counter-strike",
        "cs2",
        "fortnite",
        "grand theft",
        "gta",
        "pubg",
        "apex legends",
        "overwatch",
        "genshin",
        "dota",
        "ea app",
        "ubisoft",
        "battle.net",
        "gog galaxy",
        "elden ring",
        "cyberpunk",
        "witcher",
        "rocket league",
        "playnite",
        "fivem",
        "fc 24",
        "fc 25",
    ];
    GAME_KEYWORDS
        .iter()
        .any(|kw| name_lower.contains(kw) || url_content_lower.contains(kw))
        || url_content_lower.contains("steam://")
        || url_content_lower.contains("com.epicgames.launcher://")
}

/// Classifies a single desktop entry name/extension into one of our cleaner category IDs.
pub fn classify_desktop_entry(
    file_name: &str,
    url_hint: &str,
    include_shortcuts: bool,
    separate_games: bool,
) -> Option<&'static str> {
    let lower = file_name.to_ascii_lowercase();
    if lower == "desktop.ini" || lower == "thumbs.db" || lower == ".ds_store" {
        return None;
    }

    let ext = Path::new(&lower)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");

    let is_shortcut = matches!(ext, "lnk" | "url" | "appref-ms");
    if is_shortcut {
        if !include_shortcuts {
            return None;
        }
        // Keep NuvoraOS shortcut right on desktop
        if lower == "nuvoraos.lnk" {
            return None;
        }
        if separate_games && is_game_shortcut(&lower, &url_hint.to_ascii_lowercase()) {
            return Some("games");
        }
        return Some("applications");
    }

    let cat = match ext {
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg" | "bmp" | "ico" | "heic" | "tif"
        | "tiff" | "psd" | "ai" | "raw" => "images",
        "pdf" | "doc" | "docx" | "txt" | "md" | "xls" | "xlsx" | "csv" | "ppt" | "pptx"
        | "rtf" | "odt" | "ods" | "odp" | "epub" => "documents",
        "mp4" | "mkv" | "mov" | "avi" | "webm" | "wmv" | "flv" | "mp3" | "wav" | "flac"
        | "ogg" | "m4a" | "aac" => "media",
        "zip" | "rar" | "7z" | "tar" | "gz" | "bz2" | "xz" | "iso" => "archives",
        "exe" | "msi" | "msix" | "appx" | "appxbundle" => "installers",
        "js" | "jsx" | "ts" | "tsx" | "py" | "rs" | "go" | "java" | "c" | "cpp" | "h"
        | "cs" | "json" | "toml" | "yaml" | "yml" | "html" | "css" | "scss" | "sql"
        | "ps1" | "bat" | "cmd" | "sh" => "code",
        _ => "other",
    };
    Some(cat)
}

fn read_url_hint(path: &Path) -> String {
    if !path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("url"))
    {
        return String::new();
    }
    fs::read_to_string(path).unwrap_or_default()
}

pub fn collision_safe_path(target_dir: &Path, file_name: &str) -> PathBuf {
    let candidate = target_dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let p = Path::new(file_name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or(file_name);
    let ext = p.extension().and_then(|s| s.to_str());
    for i in 2..1000 {
        let numbered = match ext {
            Some(e) if !e.is_empty() => format!("{stem} ({i}).{e}"),
            _ => format!("{stem} ({i})"),
        };
        let next = target_dir.join(numbered);
        if !next.exists() {
            return next;
        }
    }
    target_dir.join(format!("{stem}_{}", now_ms()))
}

struct PlannedItem {
    source_path: PathBuf,
    category: &'static str,
    item: DesktopFileItem,
}

fn collect_desktop_plan(
    desktop: &Path,
    include_shortcuts: bool,
    separate_games: bool,
) -> Result<(Vec<PlannedItem>, usize), String> {
    let entries = fs::read_dir(desktop).map_err(|e| format!("Failed reading Desktop: {e}"))?;
    let mut items = Vec::new();
    let mut existing_folders = 0usize;

    for entry in entries.flatten() {
        let path = entry.path();
        if is_hidden_or_system(&path) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().to_string();
        if meta.is_dir() {
            if !known_category_folder_names()
                .iter()
                .any(|f| f.eq_ignore_ascii_case(&name))
            {
                existing_folders += 1;
            }
            continue;
        }

        let url_hint = read_url_hint(&path);
        let Some(category) =
            classify_desktop_entry(&name, &url_hint, include_shortcuts, separate_games)
        else {
            continue;
        };

        let ext = Path::new(&name)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let is_shortcut = matches!(ext.as_str(), "lnk" | "url" | "appref-ms");

        items.push(PlannedItem {
            source_path: path,
            category,
            item: DesktopFileItem {
                name,
                ext,
                is_shortcut,
                size_bytes: meta.len(),
            },
        });
    }

    items.sort_by(|a, b| a.item.name.to_lowercase().cmp(&b.item.name.to_lowercase()));
    Ok((items, existing_folders))
}

fn group_plan_items(planned: &[PlannedItem], lang: &str) -> Vec<DesktopCategoryGroup> {
    let mut map: BTreeMap<&'static str, Vec<DesktopFileItem>> = BTreeMap::new();
    for p in planned {
        map.entry(p.category).or_default().push(p.item.clone());
    }

    let mut groups = Vec::new();
    for &cat_id in CATEGORY_ORDER {
        if let Some(list) = map.remove(cat_id) {
            groups.push(DesktopCategoryGroup {
                id: cat_id.to_string(),
                folder_name: category_folder_name(cat_id, lang).to_string(),
                count: list.len(),
                items: list,
            });
        }
    }
    groups
}

fn organize_in_dir(
    desktop: &Path,
    manifest_file: Option<&Path>,
    include_shortcuts: bool,
    separate_games: bool,
    selected_categories: &[String],
    lang: &str,
) -> Result<DesktopCleanReport, String> {
    let (planned, _) = collect_desktop_plan(desktop, include_shortcuts, separate_games)?;
    let filter_set: Option<HashSet<&str>> = if selected_categories.is_empty() {
        None
    } else {
        Some(selected_categories.iter().map(|s| s.as_str()).collect())
    };

    let filtered: Vec<PlannedItem> = planned
        .into_iter()
        .filter(|p| {
            filter_set
                .as_ref()
                .is_none_or(|set| set.contains(p.category))
        })
        .collect();

    if filtered.is_empty() {
        return Ok(DesktopCleanReport {
            moved_count: 0,
            folders_created: 0,
            can_undo: manifest_file.and_then(read_manifest).is_some(),
            categories_moved: Vec::new(),
        });
    }

    let mut created_dirs: Vec<String> = Vec::new();
    let mut created_set: HashSet<PathBuf> = HashSet::new();
    let mut moves: Vec<UndoMove> = Vec::new();
    let mut moved_items: Vec<PlannedItem> = Vec::new();

    for entry in filtered {
        let folder_name = category_folder_name(entry.category, lang);
        let target_dir = desktop.join(folder_name);
        if !target_dir.exists() {
            fs::create_dir_all(&target_dir)
                .map_err(|e| format!("Could not create folder {}: {e}", target_dir.display()))?;
            if created_set.insert(target_dir.clone()) {
                created_dirs.push(target_dir.to_string_lossy().to_string());
            }
        }

        let dest = collision_safe_path(&target_dir, &entry.item.name);
        fs::rename(&entry.source_path, &dest).map_err(|e| {
            format!(
                "Could not move {} -> {}: {e}",
                entry.source_path.display(),
                dest.display()
            )
        })?;

        moves.push(UndoMove {
            from: entry.source_path.to_string_lossy().to_string(),
            to: dest.to_string_lossy().to_string(),
        });
        moved_items.push(entry);
    }

    let mut can_undo = false;
    if let Some(mf) = manifest_file {
        if let Some(parent) = mf.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let manifest = UndoManifest {
            timestamp: now_ms(),
            created_dirs: created_dirs.clone(),
            moves: moves.clone(),
        };
        if let Ok(json) = serde_json::to_string_pretty(&manifest) {
            if fs::write(mf, json).is_ok() {
                can_undo = true;
            }
        }
    }

    Ok(DesktopCleanReport {
        moved_count: moves.len() as u32,
        folders_created: created_dirs.len() as u32,
        can_undo,
        categories_moved: group_plan_items(&moved_items, lang),
    })
}

fn undo_with_manifest(manifest_file: &Path) -> Result<u32, String> {
    let Some(manifest) = read_manifest(manifest_file) else {
        return Err("Nothing to undo".into());
    };

    let mut restored = 0u32;
    for mv in manifest.moves.iter().rev() {
        let src = PathBuf::from(&mv.to);
        if !src.exists() {
            continue;
        }
        let orig = PathBuf::from(&mv.from);
        let Some(parent) = orig.parent() else {
            continue;
        };
        let file_name = orig
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("restored_file");
        let target = if !orig.exists() {
            orig.clone()
        } else {
            collision_safe_path(parent, file_name)
        };
        if fs::rename(&src, &target).is_ok() {
            restored += 1;
        }
    }

    for dir_str in manifest.created_dirs.iter().rev() {
        let dir = PathBuf::from(dir_str);
        // `remove_dir` only removes empty directories, never user files
        let _ = fs::remove_dir(dir);
    }

    let _ = fs::remove_file(manifest_file);
    Ok(restored)
}

#[tauri::command]
pub fn scan_desktop(
    app: AppHandle,
    include_shortcuts: bool,
    separate_games: bool,
    lang: Option<String>,
) -> Result<DesktopScanResult, String> {
    let desktop = resolve_desktop_dir()?;
    let lang = lang.unwrap_or_else(|| "tr".into());
    let (planned, existing_folders) =
        collect_desktop_plan(&desktop, include_shortcuts, separate_games)?;
    let categories = group_plan_items(&planned, &lang);
    let manifest = manifest_path(&app).and_then(|p| read_manifest(&p));

    Ok(DesktopScanResult {
        desktop_path: desktop.to_string_lossy().to_string(),
        total_items: planned.len(),
        existing_folders,
        categories,
        can_undo: manifest.is_some(),
        last_organized_at: manifest.map(|m| m.timestamp),
    })
}

#[tauri::command]
pub fn organize_desktop(
    app: AppHandle,
    include_shortcuts: bool,
    separate_games: bool,
    selected_categories: Vec<String>,
    lang: Option<String>,
) -> Result<DesktopCleanReport, String> {
    let desktop = resolve_desktop_dir()?;
    let lang = lang.unwrap_or_else(|| "tr".into());
    let mf = manifest_path(&app);
    organize_in_dir(
        &desktop,
        mf.as_deref(),
        include_shortcuts,
        separate_games,
        &selected_categories,
        &lang,
    )
}

#[tauri::command]
pub fn undo_desktop_organize(app: AppHandle) -> Result<u32, String> {
    let Some(mf) = manifest_path(&app) else {
        return Err("Undo manifest unavailable".into());
    };
    undo_with_manifest(&mf)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_apps_games_and_file_types() {
        assert_eq!(
            classify_desktop_entry("Discord.lnk", "", true, true),
            Some("applications")
        );
        assert_eq!(
            classify_desktop_entry("Steam.lnk", "", true, true),
            Some("games")
        );
        assert_eq!(
            classify_desktop_entry("MyGame.url", "URL=steam://rungameid/730", true, true),
            Some("games")
        );
        assert_eq!(
            classify_desktop_entry("NuvoraOS.lnk", "", true, true),
            None
        );
        assert_eq!(
            classify_desktop_entry("Discord.lnk", "", false, true),
            None
        );
        assert_eq!(
            classify_desktop_entry("screenshot.png", "", true, true),
            Some("images")
        );
        assert_eq!(
            classify_desktop_entry("rapor.pdf", "", true, true),
            Some("documents")
        );
        assert_eq!(
            classify_desktop_entry("backup.zip", "", true, true),
            Some("archives")
        );
    }

    #[test]
    fn organizes_and_undoes_desktop_folder_safely() {
        let tmp = std::env::temp_dir().join(format!("nuvora_cleaner_test_{}", now_ms()));
        let desktop = tmp.join("Desktop");
        let manifest = tmp.join("undo.json");
        fs::create_dir_all(&desktop).unwrap();

        fs::write(desktop.join("Discord.lnk"), b"lnk").unwrap();
        fs::write(desktop.join("Valorant.lnk"), b"lnk").unwrap();
        fs::write(desktop.join("photo.png"), b"png").unwrap();
        fs::write(desktop.join("notes.txt"), b"txt").unwrap();
        fs::create_dir_all(desktop.join("ExistingFolder")).unwrap();

        let report = organize_in_dir(
            &desktop,
            Some(&manifest),
            true,
            true,
            &[],
            "tr",
        )
        .unwrap();

        assert_eq!(report.moved_count, 4);
        assert_eq!(report.folders_created, 4);
        assert!(report.can_undo);
        assert!(desktop.join("Uygulamalar").join("Discord.lnk").exists());
        assert!(desktop.join("Oyunlar").join("Valorant.lnk").exists());
        assert!(desktop.join("Görseller").join("photo.png").exists());
        assert!(desktop.join("Belgeler").join("notes.txt").exists());
        assert!(desktop.join("ExistingFolder").exists());

        let restored = undo_with_manifest(&manifest).unwrap();
        assert_eq!(restored, 4);
        assert!(desktop.join("Discord.lnk").exists());
        assert!(desktop.join("Valorant.lnk").exists());
        assert!(desktop.join("photo.png").exists());
        assert!(desktop.join("notes.txt").exists());
        assert!(!desktop.join("Uygulamalar").exists());

        let _ = fs::remove_dir_all(tmp);
    }
}
