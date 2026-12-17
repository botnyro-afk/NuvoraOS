use std::time::Duration;
use windows::core::Interface;
use windows::Graphics::Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Win32::Foundation::{HMODULE, HWND};
use windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE;
use windows::Win32::Graphics::Direct3D11::{
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D, D3D11_CPU_ACCESS_READ,
    D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ, D3D11_SDK_VERSION,
    D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::System::WinRT::Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;

fn windows_build_number() -> Option<u32> {
    use windows::Win32::System::Registry::{RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY_LOCAL_MACHINE, KEY_READ, REG_SZ};
    use windows::core::PCWSTR;
    unsafe {
        let key_path: Vec<u16> = "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion".encode_utf16().chain(std::iter::once(0)).collect();
        let value_name: Vec<u16> = "CurrentBuildNumber".encode_utf16().chain(std::iter::once(0)).collect();

        let mut hkey = windows::Win32::System::Registry::HKEY::default();
        if RegOpenKeyExW(HKEY_LOCAL_MACHINE, PCWSTR(key_path.as_ptr()), Some(0), KEY_READ, &mut hkey).is_err() {
            return None;
        }

        let mut buf = [0u16; 32];
        let mut size = (buf.len() * 2) as u32;
        let mut kind = REG_SZ;

        let result = RegQueryValueExW(
            hkey,
            PCWSTR(value_name.as_ptr()),
            None,
            Some(&mut kind),
            Some(buf.as_mut_ptr() as *mut u8),
            Some(&mut size),
        );

        let _ = RegCloseKey(hkey);

        if result.is_err() {
            return None;
        }

        let unit_count = (size as usize / 2).min(buf.len());
        let s = String::from_utf16_lossy(&buf[..unit_count]);
        s.trim_end_matches('\0').trim().parse::<u32>().ok()
    }
}

pub fn capture_window_bgra(hwnd: HWND) -> Option<(Vec<u8>, u32, u32)> {
    // Never capture fullscreen windows (games/videos) — starting a WGC session
    // forces DWM out of independent/exclusive flip and can flash a yellow border.
    if crate::utils::is_window_fullscreen(hwnd) {
        return None;
    }

    // SetIsBorderRequired(false) was added in Windows 10 21H1/Server 2022 / Windows 11 (build >= 20348).
    // Earlier builds cannot suppress the yellow capture border at all.
    let build = windows_build_number().unwrap_or(0);
    if build < 20348 {
        return None;
    }

    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        if !GraphicsCaptureSession::IsSupported().ok()? {
            return None;
        }
        let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>().ok()?;
        let item: GraphicsCaptureItem = interop.CreateForWindow(hwnd).ok()?;
        let size = item.Size().ok()?;
        if size.Width < 16 || size.Height < 16 {
            return None;
        }

        let mut device = None;
        let mut context = None;
        D3D11CreateDevice(
            None,
            D3D_DRIVER_TYPE_HARDWARE,
            HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut context),
        )
        .ok()?;
        let device: ID3D11Device = device?;
        let context: ID3D11DeviceContext = context?;
        let dxgi: IDXGIDevice = device.cast().ok()?;
        let d3d: IDirect3DDevice = CreateDirect3D11DeviceFromDXGIDevice(&dxgi).ok()?.cast().ok()?;

        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&d3d, DirectXPixelFormat::B8G8R8A8UIntNormalized, 1, size).ok()?;
        let session = pool.CreateCaptureSession(&item).ok()?;

        let _ = session.SetIsCursorCaptureEnabled(false);
        // Abort capture if the yellow border cannot be suppressed on this system/window.
        if session.SetIsBorderRequired(false).is_err() {
            let _ = session.Close();
            let _ = pool.Close();
            return None;
        }
        if session.StartCapture().is_err() {
            let _ = session.Close();
            let _ = pool.Close();
            return None;
        }

        let mut frame = None;
        for _ in 0..25 {
            if let Ok(f) = pool.TryGetNextFrame() {
                frame = Some(f);
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let result = frame.and_then(|frame| {
            let content = frame.ContentSize().ok()?;
            let texture: ID3D11Texture2D = frame.Surface().ok()?.cast::<IDirect3DDxgiInterfaceAccess>().ok()?.GetInterface().ok()?;
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            texture.GetDesc(&mut desc);
            desc.Usage = D3D11_USAGE_STAGING;
            desc.BindFlags = 0;
            desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
            desc.MiscFlags = 0;
            let mut staging = None;
            device.CreateTexture2D(&desc, None, Some(&mut staging)).ok()?;
            let staging = staging?;
            context.CopyResource(&staging, &texture);

            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            context.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped)).ok()?;
            let width = (content.Width.max(0) as u32).min(desc.Width);
            let height = (content.Height.max(0) as u32).min(desc.Height);
            let mut out = Vec::with_capacity((width * height * 4) as usize);
            for row in 0..height as usize {
                let src = std::slice::from_raw_parts((mapped.pData as *const u8).add(row * mapped.RowPitch as usize), width as usize * 4);
                out.extend_from_slice(src);
            }
            context.Unmap(&staging, 0);
            Some((out, width, height))
        });
        let _ = session.Close();
        let _ = pool.Close();
        result
    }
}
