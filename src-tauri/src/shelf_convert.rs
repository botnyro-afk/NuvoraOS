//! Platform-independent image conversion, compression, and PDF export for the Notch Shelf.
//! Converted files are staged in `<temp_dir>/nuvoraos-converted/<run-id>/<clean-filename>` so
//! dragging them out yields clean filenames and saving copies them next to the source.

use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType as PngFilterType, PngEncoder};
use image::imageops::FilterType;
use image::{DynamicImage, ExtendedColorType, ImageEncoder, ImageFormat, RgbImage};
use serde::{Deserialize, Serialize};

pub const SUPPORTED_IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "webp", "bmp", "gif", "ico"];
const TEMP_SUBDIR: &str = "nuvoraos-converted";
const MAX_PDF_POINTS: f64 = 842.0;
const STALE_TEMP_AGE: Duration = Duration::from_secs(24 * 60 * 60);

static RUN_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertedFile {
    pub path: String,
    pub name: String,
    pub source_path: String,
    pub original_bytes: u64,
    pub output_bytes: u64,
    pub format: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShelfFileInfo {
    pub total_bytes: u64,
    pub count: usize,
    pub primary_ext: String,
    pub has_alpha: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertRequest {
    pub paths: Vec<String>,
    pub target: String,
    pub quality: Option<u8>,
    pub scale_pct: Option<u32>,
    pub max_dim: Option<u32>,
    pub keep_format: Option<bool>,
}

fn temp_base_dir() -> PathBuf {
    std::env::temp_dir().join(TEMP_SUBDIR)
}

fn create_run_dir() -> Result<PathBuf, String> {
    let base = temp_base_dir();
    fs::create_dir_all(&base).map_err(|e| format!("Failed to create temp directory: {e}"))?;
    prune_stale_temp(&base);
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let seq = RUN_COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = base.join(format!("{ms}-{seq}"));
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create staging folder: {e}"))?;
    Ok(dir)
}

fn prune_stale_temp(base: &Path) {
    let Ok(entries) = fs::read_dir(base) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let Ok(modified) = meta.modified() else {
            continue;
        };
        if now.duration_since(modified).unwrap_or_default() > STALE_TEMP_AGE {
            let _ = fs::remove_dir_all(&path);
        }
    }
}

fn ext_lower(path: &Path) -> String {
    path.extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

pub fn is_supported_image_path(path: &Path) -> bool {
    let ext = ext_lower(path);
    SUPPORTED_IMAGE_EXTS.contains(&ext.as_str())
}

fn sanitize_stem(path: &Path) -> String {
    let raw = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("image")
        .trim();
    if raw.is_empty() {
        "image".to_string()
    } else {
        raw.to_string()
    }
}

fn unique_temp_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let candidate = dir.join(format!("{stem}.{ext}"));
    if !candidate.exists() {
        return candidate;
    }
    for idx in 2..=999 {
        let next = dir.join(format!("{stem} ({idx}).{ext}"));
        if !next.exists() {
            return next;
        }
    }
    dir.join(format!("{stem}-{}.{ext}", RUN_COUNTER.fetch_add(1, Ordering::Relaxed)))
}

fn flatten_to_rgb(img: &DynamicImage) -> RgbImage {
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let mut rgb = RgbImage::new(w, h);
    for (x, y, px) in rgba.enumerate_pixels() {
        let a = px[3] as u16;
        if a == 255 {
            rgb.put_pixel(x, y, image::Rgb([px[0], px[1], px[2]]));
        } else if a == 0 {
            rgb.put_pixel(x, y, image::Rgb([255, 255, 255]));
        } else {
            let inv = 255 - a;
            let r = ((px[0] as u16 * a + 255 * inv) / 255) as u8;
            let g = ((px[1] as u16 * a + 255 * inv) / 255) as u8;
            let b = ((px[2] as u16 * a + 255 * inv) / 255) as u8;
            rgb.put_pixel(x, y, image::Rgb([r, g, b]));
        }
    }
    rgb
}

fn has_transparency(img: &DynamicImage) -> bool {
    if !img.color().has_alpha() {
        return false;
    }
    let rgba = img.to_rgba8();
    rgba.pixels().any(|p| p[3] < 250)
}

fn apply_resize(img: DynamicImage, scale_pct: Option<u32>, max_dim: Option<u32>) -> DynamicImage {
    let mut out = img;
    if let Some(pct) = scale_pct {
        if (10..100).contains(&pct) {
            let nw = ((out.width() as u64 * pct as u64) / 100).max(1) as u32;
            let nh = ((out.height() as u64 * pct as u64) / 100).max(1) as u32;
            out = out.resize_exact(nw, nh, FilterType::Lanczos3);
        }
    }
    if let Some(max_d) = max_dim {
        if max_d >= 16 && (out.width() > max_d || out.height() > max_d) {
            out = out.resize(max_d, max_d, FilterType::Lanczos3);
        }
    }
    out
}

fn encode_jpeg_bytes(img: &DynamicImage, quality: u8) -> Result<(Vec<u8>, u32, u32), String> {
    let rgb = flatten_to_rgb(img);
    let (w, h) = rgb.dimensions();
    let mut buf = Vec::new();
    let encoder = JpegEncoder::new_with_quality(&mut buf, quality.clamp(1, 100));
    encoder
        .write_image(rgb.as_raw(), w, h, ExtendedColorType::Rgb8)
        .map_err(|e| format!("JPEG encoding failed: {e}"))?;
    Ok((buf, w, h))
}

fn write_jpeg_file(img: &DynamicImage, out_path: &Path, quality: u8) -> Result<(), String> {
    let (bytes, _, _) = encode_jpeg_bytes(img, quality)?;
    fs::write(out_path, &bytes).map_err(|e| format!("Failed to write JPEG: {e}"))
}

fn write_png_file(img: &DynamicImage, out_path: &Path) -> Result<(), String> {
    let file = File::create(out_path).map_err(|e| format!("Failed to create PNG: {e}"))?;
    let writer = BufWriter::new(file);
    let encoder = PngEncoder::new_with_quality(writer, CompressionType::Best, PngFilterType::Adaptive);
    if img.color().has_alpha() {
        let rgba = img.to_rgba8();
        let (w, h) = rgba.dimensions();
        encoder
            .write_image(rgba.as_raw(), w, h, ExtendedColorType::Rgba8)
            .map_err(|e| format!("PNG encoding failed: {e}"))
    } else {
        let rgb = img.to_rgb8();
        let (w, h) = rgb.dimensions();
        encoder
            .write_image(rgb.as_raw(), w, h, ExtendedColorType::Rgb8)
            .map_err(|e| format!("PNG encoding failed: {e}"))
    }
}

/// Writes one or more images into a single valid PDF 1.4 file.
pub fn write_images_pdf(images: &[DynamicImage], out_path: &Path, quality: u8) -> Result<(), String> {
    if images.is_empty() {
        return Err("No images to export to PDF".to_string());
    }

    let mut pdf = Vec::<u8>::with_capacity(64 * 1024);
    pdf.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

    let page_count = images.len();
    let total_objs = 2 + page_count * 3;
    let mut offsets: Vec<usize> = vec![0; total_objs + 1];

    // Reserve placeholders for Catalog (1) and Pages (2) by computing page IDs upfront.
    let page_obj_ids: Vec<usize> = (0..page_count).map(|i| 3 + i * 3).collect();
    let kids_str = page_obj_ids
        .iter()
        .map(|id| format!("{id} 0 R"))
        .collect::<Vec<_>>()
        .join(" ");

    // Object 1: Catalog
    offsets[1] = pdf.len();
    pdf.extend_from_slice(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    // Object 2: Pages
    offsets[2] = pdf.len();
    pdf.extend_from_slice(
        format!("2 0 obj\n<< /Type /Pages /Kids [{kids_str}] /Count {page_count} >>\nendobj\n")
            .as_bytes(),
    );

    // Per-page objects: Page (page_id), Image XObject (img_id), Content stream (content_id)
    for (idx, img) in images.iter().enumerate() {
        let page_id = 3 + idx * 3;
        let img_id = page_id + 1;
        let content_id = page_id + 2;

        let (jpeg_bytes, px_w, px_h) = encode_jpeg_bytes(img, quality)?;
        let mut pt_w = px_w as f64;
        let mut pt_h = px_h as f64;
        let max_side = pt_w.max(pt_h);
        if max_side > MAX_PDF_POINTS {
            let factor = MAX_PDF_POINTS / max_side;
            pt_w *= factor;
            pt_h *= factor;
        }

        offsets[page_id] = pdf.len();
        pdf.extend_from_slice(
            format!(
                "{page_id} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {pt_w:.2} {pt_h:.2}] /Resources << /XObject << /Im0 {img_id} 0 R >> >> /Contents {content_id} 0 R >>\nendobj\n"
            )
            .as_bytes(),
        );

        offsets[img_id] = pdf.len();
        pdf.extend_from_slice(
            format!(
                "{img_id} 0 obj\n<< /Type /XObject /Subtype /Image /Width {px_w} /Height {px_h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>\nstream\n",
                jpeg_bytes.len()
            )
            .as_bytes(),
        );
        pdf.extend_from_slice(&jpeg_bytes);
        pdf.extend_from_slice(b"\nendstream\nendobj\n");

        let content_stream = format!("q {pt_w:.2} 0 0 {pt_h:.2} 0 0 cm /Im0 Do Q\n");
        offsets[content_id] = pdf.len();
        pdf.extend_from_slice(
            format!(
                "{content_id} 0 obj\n<< /Length {} >>\nstream\n{content_stream}endstream\nendobj\n",
                content_stream.len()
            )
            .as_bytes(),
        );
    }

    let xref_offset = pdf.len();
    writeln!(pdf, "xref").map_err(|e| e.to_string())?;
    writeln!(pdf, "0 {}", total_objs + 1).map_err(|e| e.to_string())?;
    pdf.extend_from_slice(b"0000000000 65535 f \n");
    for offset in offsets.iter().skip(1) {
        pdf.extend_from_slice(format!("{offset:010} 00000 n \n").as_bytes());
    }
    pdf.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n",
            total_objs + 1
        )
        .as_bytes(),
    );

    fs::write(out_path, &pdf).map_err(|e| format!("Failed to write PDF: {e}"))
}

pub fn inspect_files(paths: &[String]) -> ShelfFileInfo {
    let mut total_bytes: u64 = 0;
    let mut count: usize = 0;
    let mut primary_ext: Option<String> = None;
    let mut mixed = false;

    for raw in paths {
        let p = Path::new(raw);
        if !p.is_file() {
            continue;
        }
        count += 1;
        if let Ok(meta) = fs::metadata(p) {
            total_bytes = total_bytes.saturating_add(meta.len());
        }
        let mut ext = ext_lower(p).to_ascii_uppercase();
        if ext == "JPEG" {
            ext = "JPG".to_string();
        }
        match &primary_ext {
            None => primary_ext = Some(ext),
            Some(prev) if *prev != ext => mixed = true,
            _ => {}
        }
    }

    ShelfFileInfo {
        total_bytes,
        count,
        primary_ext: if mixed { String::new() } else { primary_ext.unwrap_or_default() },
        has_alpha: false,
    }
}

pub fn convert_files(req: &ConvertRequest) -> Result<Vec<ConvertedFile>, String> {
    let valid_paths: Vec<PathBuf> = req
        .paths
        .iter()
        .map(PathBuf::from)
        .filter(|p| p.is_file() && is_supported_image_path(p))
        .collect();

    if valid_paths.is_empty() {
        return Err("No supported image files found".to_string());
    }

    let target = req.target.trim().to_ascii_lowercase();
    let run_dir = create_run_dir()?;

    if target == "pdf" {
        let quality = req.quality.unwrap_or(92);
        let mut images = Vec::with_capacity(valid_paths.len());
        let mut total_orig: u64 = 0;
        for path in &valid_paths {
            total_orig = total_orig.saturating_add(fs::metadata(path).map(|m| m.len()).unwrap_or(0));
            let decoded = image::open(path)
                .map_err(|e| format!("Failed to open {}: {e}", path.display()))?;
            images.push(apply_resize(decoded, req.scale_pct, req.max_dim));
        }

        let first = &valid_paths[0];
        let stem = sanitize_stem(first);
        let out_path = unique_temp_path(&run_dir, &stem, "pdf");
        write_images_pdf(&images, &out_path, quality)?;
        let out_bytes = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
        let name = out_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("converted.pdf")
            .to_string();

        return Ok(vec![ConvertedFile {
            path: out_path.to_string_lossy().into_owned(),
            name,
            source_path: first.to_string_lossy().into_owned(),
            original_bytes: total_orig,
            output_bytes: out_bytes,
            format: "PDF".to_string(),
        }]);
    }

    let mut results = Vec::with_capacity(valid_paths.len());
    for path in &valid_paths {
        let orig_bytes = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
        let decoded = image::open(path)
            .map_err(|e| format!("Failed to open {}: {e}", path.display()))?;
        let img = apply_resize(decoded, req.scale_pct, req.max_dim);
        let stem = sanitize_stem(path);
        let src_ext = ext_lower(path);

        let (out_ext, fmt_label, out_stem) = match target.as_str() {
            "jpg" | "jpeg" => ("jpg", "JPG", stem.clone()),
            "png" => ("png", "PNG", stem.clone()),
            "webp" => ("webp", "WEBP", stem.clone()),
            "ico" => ("ico", "ICO", stem.clone()),
            "compress" => {
                let alpha = has_transparency(&img);
                let keep = req.keep_format.unwrap_or(false);
                if keep && src_ext == "png" {
                    ("png", "PNG", format!("{stem}-min"))
                } else if keep && src_ext == "webp" {
                    ("webp", "WEBP", format!("{stem}-min"))
                } else if alpha && req.keep_format != Some(false) {
                    let s = if src_ext == "png" {
                        format!("{stem}-min")
                    } else {
                        stem.clone()
                    };
                    ("png", "PNG", s)
                } else {
                    let s = if src_ext == "jpg" || src_ext == "jpeg" {
                        format!("{stem}-min")
                    } else {
                        stem.clone()
                    };
                    ("jpg", "JPG", s)
                }
            }
            other => return Err(format!("Unsupported conversion target: {other}")),
        };

        let out_path = unique_temp_path(&run_dir, &out_stem, out_ext);
        match out_ext {
            "jpg" => {
                let q = req
                    .quality
                    .unwrap_or(if target == "compress" { 68 } else { 90 });
                write_jpeg_file(&img, &out_path, q)?;
            }
            "png" => write_png_file(&img, &out_path)?,
            "webp" => img
                .save_with_format(&out_path, ImageFormat::WebP)
                .map_err(|e| format!("WebP encoding failed: {e}"))?,
            "ico" => {
                let ico_img = if img.width() > 256 || img.height() > 256 {
                    img.thumbnail(256, 256)
                } else {
                    img
                };
                ico_img
                    .save_with_format(&out_path, ImageFormat::Ico)
                    .map_err(|e| format!("ICO encoding failed: {e}"))?;
            }
            _ => unreachable!(),
        }

        let out_bytes = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
        let name = out_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("converted")
            .to_string();

        results.push(ConvertedFile {
            path: out_path.to_string_lossy().into_owned(),
            name,
            source_path: path.to_string_lossy().into_owned(),
            original_bytes: orig_bytes,
            output_bytes: out_bytes,
            format: fmt_label.to_string(),
        });
    }

    Ok(results)
}

pub fn save_converted_next_to_source(temp_path: &str, source_path: &str) -> Result<String, String> {
    let base = temp_base_dir();
    let base_canon = fs::canonicalize(&base)
        .map_err(|_| "Temporary conversion directory is unavailable".to_string())?;
    let temp = fs::canonicalize(Path::new(temp_path))
        .map_err(|_| "Temporary converted file no longer exists".to_string())?;
    if !temp.starts_with(&base_canon) || temp == base_canon || !temp.is_file() {
        return Err("Refusing to copy file outside NuvoraOS staging directory".to_string());
    }

    let src = Path::new(source_path);
    let target_dir = src
        .parent()
        .filter(|d| d.is_dir())
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("USERPROFILE")
                .or_else(|| std::env::var_os("HOME"))
                .map(|h| PathBuf::from(h).join("Desktop"))
                .filter(|d| d.is_dir())
        })
        .or_else(|| temp.parent().map(PathBuf::from))
        .ok_or_else(|| "Could not determine destination folder".to_string())?;

    let stem = temp
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("converted");
    let ext = temp.extension().and_then(|e| e.to_str()).unwrap_or("");

    let make_name = |suffix: Option<u32>| -> PathBuf {
        let filename = match (suffix, ext.is_empty()) {
            (None, true) => stem.to_string(),
            (None, false) => format!("{stem}.{ext}"),
            (Some(n), true) => format!("{stem} ({n})"),
            (Some(n), false) => format!("{stem} ({n}).{ext}"),
        };
        target_dir.join(filename)
    };

    let mut dest = make_name(None);
    if dest.exists() {
        let mut found = None;
        for n in 2..=999 {
            let candidate = make_name(Some(n));
            if !candidate.exists() {
                found = Some(candidate);
                break;
            }
        }
        dest = found.ok_or_else(|| "Too many existing files with the same name".to_string())?;
    }

    fs::copy(temp, &dest).map_err(|e| format!("Failed to save file: {e}"))?;
    Ok(dest.to_string_lossy().into_owned())
}

pub fn cleanup_temp_paths(paths: &[String]) {
    let base = temp_base_dir();
    let Ok(base_canon) = fs::canonicalize(&base) else {
        return;
    };

    for raw in paths {
        let p = Path::new(raw);
        let Ok(canon) = fs::canonicalize(p) else {
            continue;
        };
        if !canon.starts_with(&base_canon) || canon == base_canon {
            continue;
        }
        if canon.is_file() {
            let parent = canon.parent().map(PathBuf::from);
            if fs::remove_file(&canon).is_ok() {
                if let Some(dir) = parent {
                    if dir.starts_with(&base_canon) && dir != base_canon {
                        let _ = fs::remove_dir(&dir);
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};

    fn make_test_png(dir: &Path, name: &str, w: u32, h: u32, alpha: u8) -> PathBuf {
        let mut img = RgbaImage::new(w, h);
        for (x, y, px) in img.enumerate_pixels_mut() {
            *px = Rgba([((x * 7) % 255) as u8, ((y * 11) % 255) as u8, 180, alpha]);
        }
        let path = dir.join(name);
        DynamicImage::ImageRgba8(img)
            .save_with_format(&path, ImageFormat::Png)
            .expect("write test png");
        path
    }

    #[test]
    fn single_and_multi_image_to_pdf() {
        let work = std::env::temp_dir().join(format!("nuvoraos-test-pdf-{}", RUN_COUNTER.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir_all(&work).unwrap();
        let p1 = make_test_png(&work, "shot1.png", 120, 80, 255);
        let p2 = make_test_png(&work, "shot2.png", 900, 1200, 180);

        let single = convert_files(&ConvertRequest {
            paths: vec![p1.to_string_lossy().into_owned()],
            target: "pdf".into(),
            quality: None,
            scale_pct: None,
            max_dim: None,
            keep_format: None,
        })
        .unwrap();
        assert_eq!(single.len(), 1);
        assert_eq!(single[0].name, "shot1.pdf");
        let bytes1 = fs::read(&single[0].path).unwrap();
        let text1 = String::from_utf8_lossy(&bytes1);
        assert!(text1.starts_with("%PDF-1.4"));
        assert!(text1.contains("/Count 1"));
        assert!(text1.contains("xref"));
        assert!(text1.ends_with("\n%%EOF\n"));
        assert!(!text1.ends_with("%%%%EOF\n"));

        let multi = convert_files(&ConvertRequest {
            paths: vec![
                p1.to_string_lossy().into_owned(),
                p2.to_string_lossy().into_owned(),
            ],
            target: "pdf".into(),
            quality: Some(85),
            scale_pct: None,
            max_dim: None,
            keep_format: None,
        })
        .unwrap();
        assert_eq!(multi.len(), 1);
        let bytes2 = fs::read(&multi[0].path).unwrap();
        let text2 = String::from_utf8_lossy(&bytes2);
        assert!(text2.contains("/Count 2"));
        assert!(text2.trim_end().ends_with("%%EOF"));

        cleanup_temp_paths(&[single[0].path.clone(), multi[0].path.clone()]);
        let _ = fs::remove_dir_all(&work);
    }

    #[test]
    fn converts_jpg_webp_and_large_ico() {
        let work = std::env::temp_dir().join(format!("nuvoraos-test-fmt-{}", RUN_COUNTER.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir_all(&work).unwrap();
        let big = make_test_png(&work, "icon.png", 512, 512, 200);

        for target in ["jpg", "webp", "ico"] {
            let res = convert_files(&ConvertRequest {
                paths: vec![big.to_string_lossy().into_owned()],
                target: target.into(),
                quality: None,
                scale_pct: None,
                max_dim: None,
                keep_format: None,
            })
            .unwrap();
            assert_eq!(res.len(), 1);
            let reopened = image::open(&res[0].path).unwrap();
            if target == "ico" {
                assert!(reopened.width() <= 256 && reopened.height() <= 256);
            }
            cleanup_temp_paths(&[res[0].path.clone()]);
        }

        let _ = fs::remove_dir_all(&work);
    }

    #[test]
    fn compress_reduces_size_and_save_avoids_overwrite() {
        let work = std::env::temp_dir().join(format!("nuvoraos-test-cmp-{}", RUN_COUNTER.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir_all(&work).unwrap();
        let mut img = RgbaImage::new(800, 600);
        let mut state: u32 = 0x1234_5678;
        for (x, y, px) in img.enumerate_pixels_mut() {
            state = state.wrapping_mul(1664525).wrapping_add(1013904223);
            let noise = (state >> 26) as u8;
            *px = Rgba([
                ((x * 255 / 800) as u8).saturating_add(noise / 4),
                ((y * 255 / 600) as u8).saturating_add(noise / 4),
                (((x + y) % 256) as u8).saturating_add(noise / 4),
                255,
            ]);
        }
        let src = work.join("photo.png");
        DynamicImage::ImageRgba8(img)
            .save_with_format(&src, ImageFormat::Png)
            .expect("write photo png");
        let orig_len = fs::metadata(&src).unwrap().len();

        let compressed = convert_files(&ConvertRequest {
            paths: vec![src.to_string_lossy().into_owned()],
            target: "compress".into(),
            quality: Some(60),
            scale_pct: Some(50),
            max_dim: None,
            keep_format: None,
        })
        .unwrap();
        assert_eq!(compressed.len(), 1);
        assert!(compressed[0].output_bytes < orig_len);
        assert!(compressed[0].output_bytes > 0);

        let saved1 = save_converted_next_to_source(&compressed[0].path, &compressed[0].source_path).unwrap();
        let saved2 = save_converted_next_to_source(&compressed[0].path, &compressed[0].source_path).unwrap();
        assert!(Path::new(&saved1).exists());
        assert!(Path::new(&saved2).exists());
        assert!(saved1.ends_with("photo.jpg"));
        assert!(saved2.ends_with("photo (2).jpg"));

        cleanup_temp_paths(&[compressed[0].path.clone()]);
        assert!(!Path::new(&compressed[0].path).exists());
        let _ = fs::remove_dir_all(&work);
    }

    #[test]
    fn cleanup_refuses_files_outside_staging_dir() {
        let work = std::env::temp_dir().join(format!("nuvoraos-test-safe-{}", RUN_COUNTER.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir_all(&work).unwrap();
        let outside = work.join("important.txt");
        fs::write(&outside, b"keep me").unwrap();

        cleanup_temp_paths(&[outside.to_string_lossy().into_owned()]);
        assert!(outside.exists());
        assert!(save_converted_next_to_source(
            &outside.to_string_lossy(),
            &outside.to_string_lossy(),
        )
        .is_err());
        assert!(outside.exists());

        let _ = fs::remove_dir_all(&work);
    }
}
