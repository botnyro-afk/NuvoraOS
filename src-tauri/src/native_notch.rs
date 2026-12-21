//! Native (non-WebView2) notch renderer for Windows.
//!
//! Draws the notch with Direct2D on a DirectComposition swap chain: a
//! transparent, click-through, always-on-top window that talks to DWM directly
//! (no Chromium, no renderer process, ~30 MB instead of a WebView2 renderer +
//! GPU process share).
//!
//! Enabled by default on Windows. Setting `nuvoraos-native-notch` to `"false"` (or
//! `NUVORAOS_NATIVE_NOTCH=0` in the environment) falls back to the WebView notch.
//! If Direct2D / DirectComposition cannot be initialised the native window is
//! never activated and the WebView notch keeps running.
//!
//! It reads the same settings the web shell uses (theme colours, opacity,
//! accent, season) straight from the settings cache and pulls live media,
//! volume, brightness and CPU/RAM from the existing workers, so the native
//! layer is just a different renderer for the same state.

use std::sync::atomic::{AtomicBool, Ordering};
use std::cell::RefCell;
use std::time::{Duration, Instant};

use windows::core::*;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Direct2D::Common::*;
use windows::Win32::Graphics::Direct2D::*;
use windows::Win32::Graphics::Direct3D::*;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::DirectComposition::*;
use windows::Win32::Graphics::DirectWrite::*;
use windows::Win32::Graphics::Dxgi::Common::*;
use windows::Win32::Graphics::Dxgi::*;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
use windows::Win32::System::SystemInformation::GetLocalTime;
use windows::Win32::System::Threading::GetCurrentProcess;
use windows::Win32::UI::HiDpi::GetDpiForSystem;
use windows::Win32::UI::WindowsAndMessaging::*;
use windows_numerics::*;
use tauri::Manager;

// Layout, in logical pixels (CSS px). Matches the WebView notch metrics.
const WIN_W: f32 = 520.0;
const WIN_H: f32 = 300.0;
const CLOSED_W: f32 = 140.0;
const CLOSED_H: f32 = 36.0;
const OPEN_W: f32 = 460.0;
const OPEN_H: f32 = 268.0;
const CLOSED_R: f32 = 18.0;
const OPEN_R: f32 = 22.0;
const EAR: f32 = 13.0;

/// Set once the native window and its D3D/D2D devices are alive.
static ACTIVE: AtomicBool = AtomicBool::new(false);

/// Is the native notch wanted for this run? Opt-in only: everything else
/// keeps the full WebView notch (panel, calendar, shelf, AI, pomodoro...).
pub fn enabled(app: &tauri::AppHandle) -> bool {
    match std::env::var("NUVORAOS_NATIVE_NOTCH").ok().as_deref() {
        Some("1") => return true,
        Some("0") => return false,
        _ => {}
    }
    crate::utils::get_setting_str(app, "nuvoraos-native-notch").as_deref() == Some("true")
}

/// True while the native window is drawing, i.e. the WebView notch must stay
/// parked (hidden + suspended).
pub fn active() -> bool {
    ACTIVE.load(Ordering::Relaxed)
}

/// True when `label` is the primary WebView notch window that the native
/// renderer has taken over. Secondary-monitor notch windows (`main-*`) are
/// separate WebViews and are left alone.
pub fn parks(label: &str) -> bool {
    active() && label == "main"
}

/// Start the native notch on its own thread. Hides and suspends the WebView
/// notch only after the native window has actually been created, so a failed
/// init leaves the old notch in charge.
pub fn start(app: tauri::AppHandle) {
    std::thread::spawn(move || unsafe {
        run(0.0, false, None, Some(app));
    });
}

fn color(r: f32, g: f32, b: f32, a: f32) -> D2D1_COLOR_F {
    D2D1_COLOR_F { r, g, b, a }
}

// ---------------------------------------------------------------------------
// Settings → theme
// ---------------------------------------------------------------------------

type Rgb = (f32, f32, f32);

#[derive(Clone)]
struct Theme {
    /// Body colour for the closed pill and the open panel (0..1 rgb).
    bg: Rgb,
    bg_open: Rgb,
    op: f32,
    op_open: f32,
    accent: Rgb,
    text: Rgb,
    light: bool,
    snow: bool,
}

impl Default for Theme {
    fn default() -> Self {
        Theme {
            bg: (0.0, 0.0, 0.0),
            bg_open: (0.0, 0.0, 0.0),
            op: 0.45,
            op_open: 0.57,
            accent: (1.0, 0.42, 0.584),
            text: (1.0, 1.0, 1.0),
            light: false,
            snow: true,
        }
    }
}

fn setting(app: &tauri::AppHandle, key: &str, dflt: &str) -> String {
    crate::utils::get_setting_str(app, key).unwrap_or_else(|| dflt.to_string())
}

fn parse_num(s: &str) -> Option<f32> {
    let v = s.trim().parse::<f32>().ok()?;
    v.is_finite().then_some(v)
}

fn hex_rgb(s: &str) -> Option<Rgb> {
    let h = s.trim().trim_start_matches('#');
    if !h.is_ascii() {
        return None;
    }
    let full = match h.len() {
        3 => h.chars().flat_map(|c| [c, c]).collect::<String>(),
        6 => h.to_string(),
        _ => return None,
    };
    let r = u8::from_str_radix(&full[0..2], 16).ok()? as f32 / 255.0;
    let g = u8::from_str_radix(&full[2..4], 16).ok()? as f32 / 255.0;
    let b = u8::from_str_radix(&full[4..6], 16).ok()? as f32 / 255.0;
    Some((r, g, b))
}

fn rgb_hsl((r, g, b): Rgb) -> (f32, f32, f32) {
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = (max + min) / 2.0;
    let d = max - min;
    if d.abs() < 1e-6 {
        return (0.0, 0.0, l);
    }
    let s = d / (1.0 - (2.0 * l - 1.0).abs());
    let h = if max == r {
        60.0 * (((g - b) / d) % 6.0)
    } else if max == g {
        60.0 * ((b - r) / d + 2.0)
    } else {
        60.0 * ((r - g) / d + 4.0)
    };
    ((h + 360.0) % 360.0, s, l)
}

fn hue_to_rgb(p: f32, q: f32, mut t: f32) -> f32 {
    if t < 0.0 {
        t += 1.0;
    }
    if t > 1.0 {
        t -= 1.0;
    }
    if t < 1.0 / 6.0 {
        p + (q - p) * 6.0 * t
    } else if t < 0.5 {
        q
    } else if t < 2.0 / 3.0 {
        p + (q - p) * (2.0 / 3.0 - t) * 6.0
    } else {
        p
    }
}

fn hsl_rgb(h: f32, s: f32, l: f32) -> Rgb {
    let h = ((h % 360.0) + 360.0) % 360.0 / 360.0;
    if s <= 0.0 {
        return (l, l, l);
    }
    let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let p = 2.0 * l - q;
    (
        hue_to_rgb(p, q, h + 1.0 / 3.0),
        hue_to_rgb(p, q, h),
        hue_to_rgb(p, q, h - 1.0 / 3.0),
    )
}

/// Windows "app mode": HKCU\...\Personalize AppsUseLightTheme (0 = dark, 1 = light).
fn windows_light_theme() -> bool {
    let mut val: u32 = 0;
    let mut size = std::mem::size_of::<u32>() as u32;
    let r = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
            w!("AppsUseLightTheme"),
            RRF_RT_REG_DWORD,
            None,
            Some(&mut val as *mut u32 as *mut core::ffi::c_void),
            Some(&mut size),
        )
    };
    r.is_ok() && val != 0
}

fn load_theme(app: &tauri::AppHandle) -> Theme {
    let mode_raw = setting(app, "nuvoraos-theme-mode", "dark");
    let mode = if mode_raw == "auto" {
        if windows_light_theme() { "light".to_string() } else { "dark".to_string() }
    } else {
        mode_raw
    };
    let accent_hex = setting(app, "nuvoraos-theme-accent-color", "#ff5e8a");
    let color_hex = setting(app, "nuvoraos-theme-color", "#ff5e8a");
    let op = parse_num(&setting(app, "nuvoraos-theme-opacity", "0.6")).unwrap_or(0.6).clamp(0.0, 1.0);
    let op_open = (op + 0.12).min(1.0);
    let sat = parse_num(&setting(app, "nuvoraos-theme-saturation", "0.5")).unwrap_or(0.5).clamp(0.0, 1.0);
    let bright = parse_num(&setting(app, "nuvoraos-theme-brightness", "0.15")).unwrap_or(0.15).clamp(0.0, 1.0);
    let accent = hex_rgb(&accent_hex).unwrap_or((1.0, 0.369, 0.584));
    let snow = setting(app, "nuvoraos-season-theme", "") == "christmas";

    match mode.as_str() {
        "light" => Theme {
            bg: (0.98, 0.98, 0.988),
            bg_open: (0.961, 0.961, 0.973),
            op,
            op_open,
            accent: (0.0, 0.478, 1.0),
            text: (0.11, 0.11, 0.118),
            light: true,
            snow,
        },
        "custom" | "adaptive" => {
            let src = if mode == "adaptive" { &accent_hex } else { &color_hex };
            let base = hex_rgb(src).unwrap_or(accent);
            let (h, _, _) = rgb_hsl(base);
            let (r, g, b) = hsl_rgb(h, sat, bright);
            let light = bright > 0.55;
            Theme {
                bg: (r, g, b),
                bg_open: (r, g, b),
                op,
                op_open,
                accent: base,
                text: if light { (0.11, 0.11, 0.118) } else { (1.0, 1.0, 1.0) },
                light,
                snow,
            }
        }
        _ => Theme {
            bg: (0.0, 0.0, 0.0),
            bg_open: (0.0, 0.0, 0.0),
            op,
            op_open,
            accent,
            text: (1.0, 1.0, 1.0),
            light: false,
            snow,
        },
    }
}

// ---------------------------------------------------------------------------
// Live data shown in the open panel
// ---------------------------------------------------------------------------

#[derive(Clone, Default)]
struct Snapshot {
    title: String,
    artist: String,
    playing: bool,
    has_media: bool,
    volume: u32,
    brightness: u32,
    cpu: u32,
    ram: f32,
}

impl Snapshot {
    fn refresh_media(&mut self) {
        if let Ok(last) = crate::services::LAST_MEDIA.lock() {
            if let Some(m) = last.as_ref() {
                self.title = m.title.clone();
                self.artist = m.artist.clone();
                self.playing = m.is_playing;
                self.has_media = m.has_media;
            }
        }
    }

    fn refresh_quick(&mut self) {
        self.volume = crate::state::CURRENT_VOLUME.load(Ordering::Relaxed).min(100);
        self.brightness = crate::state::CURRENT_BRIGHTNESS.load(Ordering::Relaxed).min(100);
    }

    fn refresh_slow(&mut self) {
        self.cpu = crate::commands::get_cpu_usage().unwrap_or(0);
        self.ram = crate::commands::get_ram_usage().unwrap_or(0.0);
    }
}

// ---------------------------------------------------------------------------
// Spring animation + snow particles
// ---------------------------------------------------------------------------

#[derive(Default)]
struct Particle {
    x: f32,
    y: f32,
    vy: f32,
    sway: f32,
    phase: f32,
    size: f32,
    alpha: f32,
}

struct Notch {
    open: bool,
    // spring: x = 0 closed .. 1 open
    t: f32,
    v: f32,
    time: f32,
    particles: Vec<Particle>,
    rng: u32,
}

impl Notch {
    fn new() -> Self {
        let mut n = Notch {
            open: false,
            t: 0.0,
            v: 0.0,
            time: 0.0,
            particles: Vec::new(),
            rng: 0x1234_5678,
        };
        for _ in 0..46 {
            let p = n.spawn_particle(true);
            n.particles.push(p);
        }
        n
    }

    fn rand(&mut self) -> f32 {
        // xorshift32
        let mut x = self.rng;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.rng = x;
        (x & 0xffff) as f32 / 65535.0
    }

    fn spawn_particle(&mut self, anywhere: bool) -> Particle {
        let w = OPEN_W - 24.0;
        let h = OPEN_H - 40.0;
        let y = if anywhere { self.rand() * h } else { -6.0 };
        let r = self.rand();
        Particle {
            x: 12.0 + self.rand() * w,
            y: 36.0 + y,
            vy: 22.0 + r * 30.0,
            sway: 6.0 + self.rand() * 14.0,
            phase: self.rand() * std::f32::consts::TAU,
            size: 1.0 + self.rand() * 2.2,
            alpha: 0.35 + self.rand() * 0.55,
        }
    }

    /// Critically damped spring (stiffness 400, damping 40) like the web shell.
    fn step(&mut self, dt: f32, snow: bool) {
        self.time += dt;
        let target = if self.open { 1.0 } else { 0.0 };
        let k = 400.0;
        let c = 40.0;
        // sub-step for stability on slow frames
        let mut left = dt;
        while left > 0.0 {
            let h = left.min(1.0 / 240.0);
            let a = -k * (self.t - target) - c * self.v;
            self.v += a * h;
            self.t += self.v * h;
            left -= h;
        }
        self.t = self.t.clamp(0.0, 1.0);
        if (self.t - target).abs() < 0.0005 && self.v.abs() < 0.0005 {
            self.t = target;
            self.v = 0.0;
        }
        if snow && self.t > 0.05 {
            let h = dt;
            for i in 0..self.particles.len() {
                let dead = {
                    let p = &mut self.particles[i];
                    p.y += p.vy * h;
                    p.phase += h * 0.9;
                    p.x += p.sway * 0.35 * p.phase.cos() * h;
                    p.y > OPEN_H + 4.0
                };
                if dead {
                    self.particles[i] = self.spawn_particle(false);
                }
            }
        }
    }

    fn width(&self) -> f32 {
        CLOSED_W + (OPEN_W - CLOSED_W) * self.t
    }

    fn height(&self) -> f32 {
        CLOSED_H + (OPEN_H - CLOSED_H) * self.t
    }

    fn radius(&self) -> f32 {
        CLOSED_R + (OPEN_R - CLOSED_R) * self.t
    }
}

// ---------------------------------------------------------------------------
// Layout helpers (shared by rendering and hit testing)
// ---------------------------------------------------------------------------

type Rect = (f32, f32, f32, f32);

fn media_rect(left: f32, right: f32) -> Rect {
    (left + 14.0, 72.0, right - 14.0, 146.0)
}

fn tile_rects(left: f32, right: f32) -> [Rect; 3] {
    let x0 = left + 14.0;
    let x1 = right - 14.0;
    let gap = 8.0;
    let w = (x1 - x0 - gap * 2.0) / 3.0;
    let y0 = 154.0;
    let y1 = 214.0;
    [
        (x0, y0, x0 + w, y1),
        (x0 + w + gap, y0, x0 + 2.0 * w + gap, y1),
        (x0 + 2.0 * (w + gap), y0, x1, y1),
    ]
}

fn media_button_centers(m: Rect) -> (f32, f32, f32, f32) {
    // (prev_x, play_x, next_x, cy)
    let cy = (m.1 + m.3) * 0.5;
    let play = m.2 - 76.0;
    (play - 34.0, play, play + 34.0, cy)
}

#[derive(Clone, Copy, Debug)]
enum Action {
    Prev,
    PlayPause,
    Next,
    VolDown,
    VolUp,
    BrightDown,
    BrightUp,
}

fn hit_action(n: &Notch, x: f32, y: f32) -> Option<Action> {
    if n.t < 0.6 {
        return None;
    }
    let cw = n.width();
    let left = (WIN_W - cw) * 0.5;
    let right = left + cw;
    let m = media_rect(left, right);
    let (px, playx, nx, cy) = media_button_centers(m);
    let near = |cx: f32, cyy: f32| (x - cx).abs() <= 15.0 && (y - cyy).abs() <= 15.0;
    if near(px, cy) {
        return Some(Action::Prev);
    }
    if near(playx, cy) {
        return Some(Action::PlayPause);
    }
    if near(nx, cy) {
        return Some(Action::Next);
    }
    let tiles = tile_rects(left, right);
    let inside = |r: Rect| x >= r.0 && x <= r.2 && y >= r.1 && y <= r.3;
    if inside(tiles[0]) {
        let mid = (tiles[0].0 + tiles[0].2) * 0.5;
        return Some(if x < mid { Action::VolDown } else { Action::VolUp });
    }
    if inside(tiles[1]) {
        let mid = (tiles[1].0 + tiles[1].2) * 0.5;
        return Some(if x < mid { Action::BrightDown } else { Action::BrightUp });
    }
    None
}

fn perform(action: Action) {
    use crate::types::SystemCommand as Cmd;
    let send = |cmd: Cmd| {
        if let Some(tx) = crate::state::COMMAND_SENDER.get() {
            let _ = tx.send(cmd);
        }
    };
    match action {
        Action::Prev => send(Cmd::MediaPrevious),
        Action::PlayPause => send(Cmd::MediaPlayPause),
        Action::Next => send(Cmd::MediaNext),
        Action::VolDown => {
            let v = crate::state::CURRENT_VOLUME.load(Ordering::Relaxed) as f32 / 100.0;
            send(Cmd::SetVolume((v - 0.05).max(0.0)));
        }
        Action::VolUp => {
            let v = crate::state::CURRENT_VOLUME.load(Ordering::Relaxed) as f32 / 100.0;
            send(Cmd::SetVolume((v + 0.05).min(1.0)));
        }
        Action::BrightDown => send(Cmd::BrightnessDown),
        Action::BrightUp => send(Cmd::BrightnessUp),
    }
}

// ---------------------------------------------------------------------------
// Direct3D + Direct2D + DirectComposition
// ---------------------------------------------------------------------------

struct Graphics {
    #[allow(dead_code)]
    d3d: ID3D11Device,
    #[allow(dead_code)]
    d3d_ctx: ID3D11DeviceContext,
    swap: IDXGISwapChain1,
    #[allow(dead_code)]
    dcomp: IDCompositionDevice,
    #[allow(dead_code)]
    target: IDCompositionTarget,
    #[allow(dead_code)]
    visual: IDCompositionVisual,
    d2d_factory: ID2D1Factory1,
    ctx: ID2D1DeviceContext,
    #[allow(dead_code)]
    bitmap: ID2D1Bitmap1,
    #[allow(dead_code)]
    dwrite: IDWriteFactory,
    clock_fmt: IDWriteTextFormat,
    date_fmt: IDWriteTextFormat,
    title_fmt: IDWriteTextFormat,
    body_fmt: IDWriteTextFormat,
    center_fmt: IDWriteTextFormat,
    value_fmt: IDWriteTextFormat,
    glyph_fmt: IDWriteTextFormat,
    note_fmt: IDWriteTextFormat,
    brush: ID2D1SolidColorBrush,
}

impl Graphics {
    unsafe fn new(hwnd: HWND, px_w: u32, px_h: u32, scale: f32) -> Result<Self> {
        let mut d3d: Option<ID3D11Device> = None;
        let mut d3d_ctx: Option<ID3D11DeviceContext> = None;
        D3D11CreateDevice(
            None,
            D3D_DRIVER_TYPE_HARDWARE,
            HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut d3d),
            None,
            Some(&mut d3d_ctx),
        )?;
        let d3d = d3d.ok_or_else(|| Error::from(E_FAIL))?;
        let d3d_ctx = d3d_ctx.ok_or_else(|| Error::from(E_FAIL))?;

        let dxgi_device: IDXGIDevice = d3d.cast()?;
        let adapter: IDXGIAdapter = dxgi_device.GetAdapter()?;
        let factory: IDXGIFactory2 = adapter.GetParent()?;

        let desc = DXGI_SWAP_CHAIN_DESC1 {
            Width: px_w,
            Height: px_h,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            Stereo: BOOL(0),
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
            BufferUsage: DXGI_USAGE_RENDER_TARGET_OUTPUT,
            BufferCount: 2,
            Scaling: DXGI_SCALING_STRETCH,
            SwapEffect: DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL,
            AlphaMode: DXGI_ALPHA_MODE_PREMULTIPLIED,
            Flags: 0,
        };
        let swap: IDXGISwapChain1 = factory.CreateSwapChainForComposition(&d3d, &desc, None)?;

        let dcomp: IDCompositionDevice = DCompositionCreateDevice(&dxgi_device)?;
        let target = dcomp.CreateTargetForHwnd(hwnd, true)?;
        let visual = dcomp.CreateVisual()?;
        visual.SetContent(&swap)?;
        target.SetRoot(&visual)?;
        dcomp.Commit()?;

        let d2d_factory: ID2D1Factory1 = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?;
        let d2d_device = d2d_factory.CreateDevice(&dxgi_device)?;
        let ctx = d2d_device.CreateDeviceContext(D2D1_DEVICE_CONTEXT_OPTIONS_NONE)?;
        ctx.SetDpi(96.0 * scale, 96.0 * scale);
        ctx.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);

        let surface: IDXGISurface = swap.GetBuffer(0)?;
        let props = D2D1_BITMAP_PROPERTIES1 {
            pixelFormat: D2D1_PIXEL_FORMAT {
                format: DXGI_FORMAT_B8G8R8A8_UNORM,
                alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
            },
            dpiX: 96.0 * scale,
            dpiY: 96.0 * scale,
            bitmapOptions: D2D1_BITMAP_OPTIONS_TARGET | D2D1_BITMAP_OPTIONS_CANNOT_DRAW,
            colorContext: core::mem::ManuallyDrop::new(None),
        };
        let bitmap: ID2D1Bitmap1 = ctx.CreateBitmapFromDxgiSurface(&surface, Some(&props))?;
        ctx.SetTarget(&bitmap);

        let dwrite: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
        let make_fmt = |family: PCWSTR,
                        size: f32,
                        weight: DWRITE_FONT_WEIGHT,
                        align: DWRITE_TEXT_ALIGNMENT,
                        valign: DWRITE_PARAGRAPH_ALIGNMENT|
         -> Result<IDWriteTextFormat> {
            let f = dwrite.CreateTextFormat(
                family,
                None,
                weight,
                DWRITE_FONT_STYLE_NORMAL,
                DWRITE_FONT_STRETCH_NORMAL,
                size,
                w!("tr-TR"),
            )?;
            f.SetTextAlignment(align)?;
            f.SetParagraphAlignment(valign)?;
            f.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)?;
            Ok(f)
        };
        let clock_fmt = make_fmt(
            w!("Segoe UI"),
            14.0,
            DWRITE_FONT_WEIGHT_SEMI_BOLD,
            DWRITE_TEXT_ALIGNMENT_CENTER,
            DWRITE_PARAGRAPH_ALIGNMENT_CENTER,
        )?;
        let date_fmt = make_fmt(
            w!("Segoe UI"),
            12.0,
            DWRITE_FONT_WEIGHT_SEMI_BOLD,
            DWRITE_TEXT_ALIGNMENT_LEADING,
            DWRITE_PARAGRAPH_ALIGNMENT_CENTER,
        )?;
        let title_fmt = make_fmt(
            w!("Segoe UI"),
            13.0,
            DWRITE_FONT_WEIGHT_SEMI_BOLD,
            DWRITE_TEXT_ALIGNMENT_LEADING,
            DWRITE_PARAGRAPH_ALIGNMENT_CENTER,
        )?;
        let body_fmt = make_fmt(
            w!("Segoe UI"),
            11.0,
            DWRITE_FONT_WEIGHT_NORMAL,
            DWRITE_TEXT_ALIGNMENT_LEADING,
            DWRITE_PARAGRAPH_ALIGNMENT_CENTER,
        )?;
        let center_fmt = make_fmt(
            w!("Segoe UI"),
            11.0,
            DWRITE_FONT_WEIGHT_SEMI_BOLD,
            DWRITE_TEXT_ALIGNMENT_CENTER,
            DWRITE_PARAGRAPH_ALIGNMENT_CENTER,
        )?;
        let value_fmt = make_fmt(
            w!("Segoe UI"),
            17.0,
            DWRITE_FONT_WEIGHT_SEMI_BOLD,
            DWRITE_TEXT_ALIGNMENT_LEADING,
            DWRITE_PARAGRAPH_ALIGNMENT_CENTER,
        )?;
        let glyph_fmt = make_fmt(
            w!("Segoe MDL2 Assets"),
            11.0,
            DWRITE_FONT_WEIGHT_NORMAL,
            DWRITE_TEXT_ALIGNMENT_CENTER,
            DWRITE_PARAGRAPH_ALIGNMENT_CENTER,
        )?;
        let note_fmt = make_fmt(
            w!("Segoe UI Symbol"),
            20.0,
            DWRITE_FONT_WEIGHT_NORMAL,
            DWRITE_TEXT_ALIGNMENT_CENTER,
            DWRITE_PARAGRAPH_ALIGNMENT_CENTER,
        )?;

        let brush = ctx.CreateSolidColorBrush(&color(1.0, 1.0, 1.0, 1.0), None)?;

        Ok(Graphics {
            d3d,
            d3d_ctx,
            swap,
            dcomp,
            target,
            visual,
            d2d_factory,
            ctx,
            bitmap,
            dwrite,
            clock_fmt,
            date_fmt,
            title_fmt,
            body_fmt,
            center_fmt,
            value_fmt,
            glyph_fmt,
            note_fmt,
            brush,
        })
    }

    /// Body outline: square top edge, rounded bottom corners.
    unsafe fn body_geometry(&self, cw: f32, ch: f32, r: f32, win_w: f32) -> Result<ID2D1PathGeometry1> {
        let left = (win_w - cw) * 0.5;
        let right = left + cw;
        let geo: ID2D1PathGeometry1 = self.d2d_factory.CreatePathGeometry()?;
        let sink: ID2D1GeometrySink = geo.Open()?;
        sink.BeginFigure(Vector2 { X: left, Y: 0.0 }, D2D1_FIGURE_BEGIN_FILLED);
        sink.AddLine(Vector2 { X: right, Y: 0.0 });
        sink.AddLine(Vector2 { X: right, Y: ch - r });
        sink.AddArc(&D2D1_ARC_SEGMENT {
            point: Vector2 { X: right - r, Y: ch },
            size: D2D_SIZE_F { width: r, height: r },
            rotationAngle: 0.0,
            sweepDirection: D2D1_SWEEP_DIRECTION_CLOCKWISE,
            arcSize: D2D1_ARC_SIZE_SMALL,
        });
        sink.AddLine(Vector2 { X: left + r, Y: ch });
        sink.AddArc(&D2D1_ARC_SEGMENT {
            point: Vector2 { X: left, Y: ch - r },
            size: D2D_SIZE_F { width: r, height: r },
            rotationAngle: 0.0,
            sweepDirection: D2D1_SWEEP_DIRECTION_CLOCKWISE,
            arcSize: D2D1_ARC_SIZE_SMALL,
        });
        sink.EndFigure(D2D1_FIGURE_END_CLOSED);
        sink.Close()?;
        Ok(geo)
    }

    /// Concave "ear" that bridges the top corner of the notch to the screen edge.
    unsafe fn ear_geometry(&self, x: f32, side: i8) -> Result<ID2D1PathGeometry1> {
        // Ears sit outside the notch body: left in [x-EAR, x], right in [x, x+EAR].
        let (x0, x1) = if side < 0 { (x - EAR, x) } else { (x, x + EAR) };
        let geo: ID2D1PathGeometry1 = self.d2d_factory.CreatePathGeometry()?;
        let sink: ID2D1GeometrySink = geo.Open()?;
        if side < 0 {
            // Top-right corner square minus quarter-circle centred at bottom-left (x0, EAR)
            sink.BeginFigure(Vector2 { X: x0, Y: 0.0 }, D2D1_FIGURE_BEGIN_FILLED);
            sink.AddLine(Vector2 { X: x1, Y: 0.0 });
            sink.AddLine(Vector2 { X: x1, Y: EAR });
            sink.AddArc(&D2D1_ARC_SEGMENT {
                point: Vector2 { X: x0, Y: 0.0 },
                size: D2D_SIZE_F { width: EAR, height: EAR },
                rotationAngle: 0.0,
                sweepDirection: D2D1_SWEEP_DIRECTION_COUNTER_CLOCKWISE,
                arcSize: D2D1_ARC_SIZE_SMALL,
            });
        } else {
            // Top-left corner square minus quarter-circle centred at bottom-right (x1, EAR)
            sink.BeginFigure(Vector2 { X: x0, Y: EAR }, D2D1_FIGURE_BEGIN_FILLED);
            sink.AddLine(Vector2 { X: x0, Y: 0.0 });
            sink.AddLine(Vector2 { X: x1, Y: 0.0 });
            sink.AddArc(&D2D1_ARC_SEGMENT {
                point: Vector2 { X: x0, Y: EAR },
                size: D2D_SIZE_F { width: EAR, height: EAR },
                rotationAngle: 0.0,
                sweepDirection: D2D1_SWEEP_DIRECTION_COUNTER_CLOCKWISE,
                arcSize: D2D1_ARC_SIZE_SMALL,
            });
        }
        sink.EndFigure(D2D1_FIGURE_END_CLOSED);
        sink.Close()?;
        Ok(geo)
    }

    unsafe fn fill(&self, geo: &ID2D1PathGeometry1, rgba: (f32, f32, f32, f32)) -> Result<()> {
        self.brush.SetColor(&color(rgba.0, rgba.1, rgba.2, rgba.3));
        self.ctx.FillGeometry(geo, &self.brush, None);
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    unsafe fn fill_round_rect(
        &self,
        left: f32,
        top: f32,
        right: f32,
        bottom: f32,
        rx: f32,
        ry: f32,
        rgba: (f32, f32, f32, f32),
    ) {
        self.brush.SetColor(&color(rgba.0, rgba.1, rgba.2, rgba.3));
        let rr = D2D1_ROUNDED_RECT {
            rect: D2D_RECT_F { left, top, right, bottom },
            radiusX: rx,
            radiusY: ry,
        };
        self.ctx.FillRoundedRectangle(&rr, &self.brush);
    }

    unsafe fn fill_ellipse(&self, cx: f32, cy: f32, rx: f32, ry: f32, rgba: (f32, f32, f32, f32)) {
        self.brush.SetColor(&color(rgba.0, rgba.1, rgba.2, rgba.3));
        self.ctx.FillEllipse(
            &D2D1_ELLIPSE { point: Vector2 { X: cx, Y: cy }, radiusX: rx, radiusY: ry },
            &self.brush,
        );
    }

    #[allow(clippy::too_many_arguments)]
    unsafe fn text(
        &self,
        s: &str,
        fmt: &IDWriteTextFormat,
        left: f32,
        top: f32,
        right: f32,
        bottom: f32,
        rgba: (f32, f32, f32, f32),
    ) {
        let wide: Vec<u16> = s.encode_utf16().collect();
        self.brush.SetColor(&color(rgba.0, rgba.1, rgba.2, rgba.3));
        let rect = D2D_RECT_F { left, top, right, bottom };
        self.ctx.DrawText(
            &wide,
            fmt,
            &rect,
            &self.brush,
            D2D1_DRAW_TEXT_OPTIONS_CLIP,
            DWRITE_MEASURING_MODE_NATURAL,
        );
    }

    unsafe fn render(&self, n: &mut Notch, th: &Theme, snap: &Snapshot) -> Result<()> {
        let cw = n.width();
        let ch = n.height();
        let r = n.radius();
        let left = (WIN_W - cw) * 0.5;
        let right = left + cw;
        let open_a = ((n.t - 0.35) / 0.65).clamp(0.0, 1.0);
        let open_a = open_a * open_a * (3.0 - 2.0 * open_a);

        let geo = self.body_geometry(cw, ch, r, WIN_W)?;

        let lerp = |a: f32, b: f32| a + (b - a) * n.t;
        let bg = (
            lerp(th.bg.0, th.bg_open.0),
            lerp(th.bg.1, th.bg_open.1),
            lerp(th.bg.2, th.bg_open.2),
            lerp(th.op, th.op_open),
        );
        let t = th.text;
        let a = th.accent;
        let card = if th.light { (0.0, 0.0, 0.0, 0.07) } else { (1.0, 1.0, 1.0, 0.07) };

        self.ctx.BeginDraw();
        self.ctx.Clear(Some(&color(0.0, 0.0, 0.0, 0.0)));

        // Soft drop shadow under the open panel.
        if n.t > 0.05 {
            for i in 0..5 {
                let grow = 2.0 + i as f32 * 3.0;
                let sa = (if th.light { 0.03 } else { 0.05 }) * n.t * (1.0 - i as f32 * 0.18);
                self.fill_round_rect(
                    left - grow,
                    10.0 - grow * 0.3,
                    right + grow,
                    ch + grow,
                    r + grow,
                    r + grow,
                    (0.0, 0.0, 0.0, sa),
                );
            }
        }

        self.fill(&geo, bg)?;

        // Concave ears that attach the open panel to the top edge.
        if n.t > 0.05 {
            let ear_a = (n.t * 3.0).clamp(0.0, 1.0);
            let ear_col = (bg.0, bg.1, bg.2, bg.3 * ear_a);
            if let Ok(gl) = self.ear_geometry(left, -1) {
                self.fill(&gl, ear_col)?;
            }
            if let Ok(gr) = self.ear_geometry(right, 1) {
                self.fill(&gr, ear_col)?;
            }
        }

        // Clock in the 36px main row (always visible).
        let now = GetLocalTime();
        let clock = format!("{:02}:{:02}", now.wHour, now.wMinute);
        self.text(
            &clock,
            &self.clock_fmt,
            left,
            0.0,
            right,
            CLOSED_H,
            (t.0, t.1, t.2, 0.96),
        );

        // Accent dots at the pill ends keep the closed state recognisable.
        if n.t < 0.6 {
            let da = (1.0 - n.t / 0.6).clamp(0.0, 1.0);
            self.fill_ellipse(left + 20.0, 18.0, 2.4, 2.4, (a.0, a.1, a.2, 0.9 * da));
            self.fill_ellipse(right - 20.0, 18.0, 2.4, 2.4, (a.0, a.1, a.2, 0.9 * da));
        }

        if open_a > 0.0 {
            // Snow inside the panel, clipped to the notch body.
            if th.snow {
                let layer = self.ctx.CreateLayer(None)?;
                let mut params = D2D1_LAYER_PARAMETERS1 {
                    contentBounds: D2D_RECT_F { left: 0.0, top: 0.0, right: WIN_W, bottom: WIN_H },
                    geometricMask: core::mem::ManuallyDrop::new(Some(geo.cast()?)),
                    maskAntialiasMode: D2D1_ANTIALIAS_MODE_PER_PRIMITIVE,
                    maskTransform: Matrix3x2 { M11: 1.0, M12: 0.0, M21: 0.0, M22: 1.0, M31: 0.0, M32: 0.0 },
                    opacity: 1.0,
                    opacityBrush: core::mem::ManuallyDrop::new(None),
                    layerOptions: D2D1_LAYER_OPTIONS1_NONE,
                };
                self.ctx.PushLayer(&params, &layer);
                for p in &n.particles {
                    self.fill_ellipse(left + p.x, p.y, p.size, p.size, (1.0, 1.0, 1.0, p.alpha * open_a));
                }
                self.ctx.PopLayer();
                core::mem::ManuallyDrop::drop(&mut params.geometricMask);
            }

            // Divider under the main row.
            self.fill_round_rect(
                left + 12.0,
                CLOSED_H - 0.5,
                right - 12.0,
                CLOSED_H + 0.5,
                0.0,
                0.0,
                (t.0, t.1, t.2, 0.08 * open_a),
            );

            // Header: date on the left, accent pill on the right.
            let months = [
                "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül",
                "Ekim", "Kasım", "Aralık",
            ];
            let days = ["Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi"];
            let date = format!(
                "{} {} {}",
                now.wDay,
                months[(now.wMonth as usize).saturating_sub(1).min(11)],
                days[(now.wDayOfWeek as usize).min(6)]
            );
            self.text(
                &date,
                &self.date_fmt,
                left + 16.0,
                36.0 + 8.0,
                left + 260.0,
                36.0 + 30.0,
                (t.0, t.1, t.2, 0.66 * open_a),
            );
            self.fill_round_rect(
                right - 62.0,
                36.0 + 10.0,
                right - 16.0,
                36.0 + 26.0,
                8.0,
                8.0,
                (a.0, a.1, a.2, 0.22 * open_a),
            );
            self.text(
                "NuvoraOS",
                &self.center_fmt,
                right - 62.0,
                36.0 + 10.0,
                right - 16.0,
                36.0 + 26.0,
                (a.0, a.1, a.2, 0.95 * open_a),
            );

            // ---- Media card -------------------------------------------------
            let m = media_rect(left, right);
            self.fill_round_rect(m.0, m.1, m.2, m.3, 14.0, 14.0, (card.0, card.1, card.2, card.3 * open_a));
            // Artwork tile.
            self.fill_round_rect(m.0 + 12.0, m.1 + 15.0, m.0 + 56.0, m.1 + 59.0, 11.0, 11.0, (a.0, a.1, a.2, 0.20 * open_a));
            self.text(
                "♪",
                &self.note_fmt,
                m.0 + 12.0,
                m.1 + 15.0,
                m.0 + 56.0,
                m.1 + 59.0,
                (t.0, t.1, t.2, 0.92 * open_a),
            );
            let (px, playx, nx, cy) = media_button_centers(m);
            let text_right = px - 24.0;
            // Keep the text inside its box: DirectWrite is set to no-wrap, so
            // add an ellipsis ourselves instead of cutting a glyph in half.
            let fit = |s: &str, px_per_char: f32| -> String {
                let max_chars = (((text_right - (m.0 + 68.0)) / px_per_char).floor() as usize).max(4);
                if s.chars().count() <= max_chars {
                    s.to_string()
                } else {
                    let mut out: String = s.chars().take(max_chars.saturating_sub(1)).collect();
                    out.push('…');
                    out
                }
            };
            if snap.has_media {
                self.text(
                    &fit(&snap.title, 6.9),
                    &self.title_fmt,
                    m.0 + 68.0,
                    m.1 + 14.0,
                    text_right,
                    m.1 + 39.0,
                    (t.0, t.1, t.2, 0.95 * open_a),
                );
                self.text(
                    &fit(&snap.artist, 5.6),
                    &self.body_fmt,
                    m.0 + 68.0,
                    m.1 + 39.0,
                    text_right,
                    m.1 + 60.0,
                    (t.0, t.1, t.2, 0.60 * open_a),
                );
            } else {
                self.text(
                    "Medya yok",
                    &self.title_fmt,
                    m.0 + 68.0,
                    m.1 + 14.0,
                    text_right,
                    m.1 + 39.0,
                    (t.0, t.1, t.2, 0.80 * open_a),
                );
                self.text(
                    "Çalan bir şey olduğunda burada görünür",
                    &self.body_fmt,
                    m.0 + 68.0,
                    m.1 + 39.0,
                    text_right,
                    m.1 + 60.0,
                    (t.0, t.1, t.2, 0.50 * open_a),
                );
            }
            let btn_alpha = if snap.has_media { 1.0 } else { 0.4 };
            // Previous / next.
            self.fill_ellipse(px, cy, 11.0, 11.0, (a.0, a.1, a.2, 0.16 * open_a * btn_alpha));
            self.text("\u{E892}", &self.glyph_fmt, px - 11.0, cy - 11.0, px + 11.0, cy + 11.0, (t.0, t.1, t.2, 0.9 * open_a * btn_alpha));
            self.fill_ellipse(nx, cy, 11.0, 11.0, (a.0, a.1, a.2, 0.16 * open_a * btn_alpha));
            self.text("\u{E893}", &self.glyph_fmt, nx - 11.0, cy - 11.0, nx + 11.0, cy + 11.0, (t.0, t.1, t.2, 0.9 * open_a * btn_alpha));
            // Play / pause.
            self.fill_ellipse(playx, cy, 13.0, 13.0, (a.0, a.1, a.2, 0.9 * open_a * btn_alpha));
            let play_glyph = if snap.playing { "\u{E769}" } else { "\u{E768}" };
            self.text(play_glyph, &self.glyph_fmt, playx - 13.0, cy - 13.0, playx + 13.0, cy + 13.0, (0.0, 0.0, 0.0, 0.85 * open_a * btn_alpha));

            // ---- Stat tiles -------------------------------------------------
            let tiles = tile_rects(left, right);
            let stats: [(&str, String, f32); 3] = [
                ("Ses", format!("{}%", snap.volume), snap.volume as f32 / 100.0),
                ("Parlaklık", format!("{}%", snap.brightness), snap.brightness as f32 / 100.0),
                (
                    "Sistem",
                    format!("CPU {}%", snap.cpu),
                    (snap.cpu as f32 / 100.0).clamp(0.0, 1.0),
                ),
            ];
            for (i, (label, value, pct)) in stats.iter().enumerate() {
                let rc = tiles[i];
                self.fill_round_rect(rc.0, rc.1, rc.2, rc.3, 13.0, 13.0, (card.0, card.1, card.2, card.3 * open_a));
                self.text(
                    label,
                    &self.body_fmt,
                    rc.0 + 12.0,
                    rc.1 + 6.0,
                    rc.2 - 10.0,
                    rc.1 + 23.0,
                    (t.0, t.1, t.2, 0.58 * open_a),
                );
                self.text(
                    value,
                    &self.value_fmt,
                    rc.0 + 12.0,
                    rc.1 + 20.0,
                    rc.2 - 10.0,
                    rc.1 + 45.0,
                    (t.0, t.1, t.2, 0.95 * open_a),
                );
                // Progress bar.
                let bx0 = rc.0 + 12.0;
                let bx1 = rc.2 - 12.0;
                let by0 = rc.1 + 47.0;
                let by1 = rc.1 + 51.0;
                self.fill_round_rect(bx0, by0, bx1, by1, 2.0, 2.0, (t.0, t.1, t.2, 0.14 * open_a));
                let fw = ((bx1 - bx0) * pct.clamp(0.0, 1.0)).max(4.0);
                self.fill_round_rect(bx0, by0, bx0 + fw, by1, 2.0, 2.0, (a.0, a.1, a.2, 0.9 * open_a));
            }
            // RAM shown under the system tile in the footer line.
            self.text(
                &format!("RAM kullanımı %{:.0}", snap.ram),
                &self.body_fmt,
                left + 16.0,
                ch - 38.0,
                right - 16.0,
                ch - 16.0,
                (t.0, t.1, t.2, 0.42 * open_a),
            );
        }

        self.ctx.EndDraw(None, None)?;
        let _ = self.swap.Present(1, DXGI_PRESENT(0));
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Window + event loop
// ---------------------------------------------------------------------------

struct WinState {
    gfx: Graphics,
    notch: Notch,
    scale: f32,
    force: Option<bool>,
    theme: Theme,
    snap: Snapshot,
    app: Option<tauri::AppHandle>,
}

thread_local! {
    static STATE: RefCell<Option<WinState>> = const { RefCell::new(None) };
}

fn notch_hit(scale: f32, n: &Notch, client_x: i32, client_y: i32) -> bool {
    let x = client_x as f32 / scale;
    let y = client_y as f32 / scale;
    let cw = n.width();
    let ch = n.height();
    let left = (WIN_W - cw) * 0.5;
    // small hover margin so the pill opens before the cursor touches it
    let m = 4.0;
    x >= left - m && x <= left + cw + m && y >= 0.0 && y <= ch + m
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_NCHITTEST => {
            let mut pt = POINT::default();
            if GetCursorPos(&mut pt).is_ok() {
                let _ = ScreenToClient(hwnd, &mut pt);
                let hit = STATE.with(|s| {
                    let s = s.borrow();
                    s.as_ref().map(|st| notch_hit(st.scale, &st.notch, pt.x, pt.y)).unwrap_or(false)
                });
                return LRESULT(if hit { HTCLIENT as isize } else { HTTRANSPARENT as isize });
            }
            LRESULT(HTTRANSPARENT as isize)
        }
        WM_LBUTTONDOWN => {
            let act = STATE.with(|s| {
                let s = s.borrow();
                let st = s.as_ref()?;
                let mut pt = POINT::default();
                if GetCursorPos(&mut pt).is_err() {
                    return None;
                }
                let _ = ScreenToClient(hwnd, &mut pt);
                hit_action(&st.notch, pt.x as f32 / st.scale, pt.y as f32 / st.scale)
            });
            if let Some(a) = act {
                perform(a);
            }
            LRESULT(0)
        }
        WM_ERASEBKGND => LRESULT(1),
        WM_PAINT => {
            let mut ps = PAINTSTRUCT::default();
            let _ = BeginPaint(hwnd, &mut ps);
            let _ = EndPaint(hwnd, &ps);
            LRESULT(0)
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            LRESULT(0)
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

/// Window/loop entry. `seconds > 0` exits by itself (used for measurements).
pub unsafe fn run(seconds: f32, demo: bool, force: Option<bool>, app: Option<tauri::AppHandle>) {
    let hinstance: HMODULE = match GetModuleHandleW(None) {
        Ok(h) => h,
        Err(e) => {
            crate::diagnostics::log(&format!("native notch: module handle failed: {e:?}"));
            return;
        }
    };
    let scale = GetDpiForSystem() as f32 / 96.0;
    let class_name = w!("NuvoraOSNativeNotch");
    let wc = WNDCLASSW {
        style: CS_HREDRAW | CS_VREDRAW,
        lpfnWndProc: Some(wndproc),
        hInstance: HINSTANCE(hinstance.0),
        hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
        lpszClassName: class_name,
        ..Default::default()
    };
    RegisterClassW(&wc);

    let screen_w = GetSystemMetrics(SM_CXSCREEN);
    let win_px_w = (WIN_W * scale).round() as i32;
    let win_px_h = (WIN_H * scale).round() as i32;
    let x = (screen_w - win_px_w) / 2;

    let hwnd = match CreateWindowExW(
        WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_NOREDIRECTIONBITMAP,
        class_name,
        w!("NuvoraOS"),
        WS_POPUP,
        x,
        0,
        win_px_w,
        win_px_h,
        None,
        None,
        Some(HINSTANCE(hinstance.0)),
        None,
    ) {
        Ok(h) => h,
        Err(e) => {
            crate::diagnostics::log(&format!("native notch: CreateWindowExW failed: {e:?}"));
            return;
        }
    };

    let gfx = match Graphics::new(hwnd, win_px_w as u32, win_px_h as u32, scale) {
        Ok(g) => g,
        Err(e) => {
            crate::diagnostics::log(&format!("native notch: graphics init failed, keeping WebView notch: {e:?}"));
            let _ = DestroyWindow(hwnd);
            return;
        }
    };

    let theme = match &app {
        Some(a) => load_theme(a),
        None => Theme::default(),
    };
    let mut snap = Snapshot::default();
    snap.refresh_media();
    snap.refresh_quick();
    snap.refresh_slow();

    STATE.with(|s| {
        *s.borrow_mut() = Some(WinState {
            gfx,
            notch: Notch::new(),
            scale,
            force,
            theme,
            snap,
            app: app.clone(),
        })
    });

    let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), x, 0, win_px_w, win_px_h, SWP_NOACTIVATE | SWP_SHOWWINDOW);
    ACTIVE.store(true, Ordering::Relaxed);

    // Now that the native window is alive, park the WebView notch so its
    // renderer and GPU work are not paid for a window nobody sees.
    if let Some(a) = &app {
        if let Some(w) = a.get_webview_window("main") {
            let _ = w.hide();
            crate::on_demand_windows::suspend_now(&w);
        }
    }
    crate::diagnostics::log(&format!(
        "native notch: active scale={scale} win={win_px_w}x{win_px_h} at x={x}"
    ));

    let start = Instant::now();
    let mut last = Instant::now();
    let mut last_log = Instant::now();
    let mut last_quick = Instant::now();
    let mut last_slow = Instant::now();
    let mut last_theme = Instant::now();
    let mut frames = 0u32;
    let mut msg = MSG::default();
    loop {
        while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
            if msg.message == WM_QUIT {
                return;
            }
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        let elapsed = start.elapsed().as_secs_f32();
        if seconds > 0.0 && elapsed >= seconds {
            break;
        }

        let now = Instant::now();
        let dt = (now - last).as_secs_f32().min(0.05);
        last = now;

        let mut pt = POINT::default();
        let _ = GetCursorPos(&mut pt);
        let _ = ScreenToClient(hwnd, &mut pt);

        let res = STATE.with(|s| {
            let mut s = s.borrow_mut();
            let st = match s.as_mut() {
                Some(st) => st,
                None => return (0.0, false, Ok(())),
            };
            if last_quick.elapsed() >= Duration::from_millis(250) {
                st.snap.refresh_media();
                st.snap.refresh_quick();
                last_quick = Instant::now();
            }
            if last_slow.elapsed() >= Duration::from_secs(1) {
                st.snap.refresh_slow();
                last_slow = Instant::now();
            }
            if last_theme.elapsed() >= Duration::from_secs(2) {
                if let Some(a) = &st.app {
                    st.theme = load_theme(a);
                }
                last_theme = Instant::now();
            }
            let hovered = notch_hit(st.scale, &st.notch, pt.x, pt.y);
            let want_open = match st.force {
                Some(v) => v,
                None if demo => (elapsed % 4.0) < 2.0,
                None => hovered,
            };
            st.notch.open = want_open;
            st.notch.step(dt, st.theme.snow);
            frames += 1;
            let WinState { gfx, notch, theme, snap, .. } = st;
            let r = gfx.render(notch, theme, snap);
            (notch.t, want_open, r)
        });
        let (t, want_open, r) = res;
        if let Err(e) = r {
            crate::diagnostics::log(&format!("native notch: render error: {e:?}"));
            std::thread::sleep(Duration::from_millis(200));
            continue;
        }

        if last_log.elapsed() >= Duration::from_secs(2) {
            let fps = frames as f32 / last_log.elapsed().as_secs_f32();
            if seconds > 0.0 || demo {
                let mem = process_mem_mb();
                println!(
                    "[native_notch] t={elapsed:.1}s fps={fps:.1} ws={}MB priv={}MB t={t:.3} open={want_open}",
                    mem.0, mem.1
                );
            }
            frames = 0;
            last_log = Instant::now();
        }
    }
}

fn process_mem_mb() -> (u32, u32) {
    unsafe {
        use windows::Win32::System::ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
        let mut c = PROCESS_MEMORY_COUNTERS {
            cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            ..Default::default()
        };
        let h = GetCurrentProcess();
        if GetProcessMemoryInfo(h, &mut c, c.cb).is_ok() {
            (
                (c.WorkingSetSize / (1024 * 1024)) as u32,
                (c.PagefileUsage / (1024 * 1024)) as u32,
            )
        } else {
            (0, 0)
        }
    }
}
