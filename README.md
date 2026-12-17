<div align="center">

<img src="docs/logo.png" width="128" alt="NuvoraOS" />

<br />

<h1>NuvoraOS</h1>

<p><strong>Windows ve Linux için notch + dock.<br />Taskbar'ının yerini alır.</strong></p>

[![Sürüm](https://img.shields.io/github/v/release/botnyro-afk/NuvoraOS?label=sürüm)](https://github.com/botnyro-afk/NuvoraOS/releases/latest)
[![Lisans](https://img.shields.io/github/license/botnyro-afk/NuvoraOS)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-blue)](https://github.com/botnyro-afk/NuvoraOS)

[**İndir**](https://github.com/botnyro-afk/NuvoraOS/releases/latest) &nbsp;·&nbsp; [Ayarlar](SETTINGS.md) &nbsp;·&nbsp; [Linux](docs/linux.md) &nbsp;·&nbsp; [Hata bildir](https://github.com/botnyro-afk/NuvoraOS/issues)

<br />

<img src="https://i.hizliresim.com/aoy3i5phr.png" width="860" alt="NuvoraOS" />

<br /><br />

<img src="https://i.hizliresim.com/fdqq4gy2o.png" width="860" alt="NuvoraOS dock" />

</div>

## Özellikler

- **Notch:** müzik, kontrol merkezi, durum, takvim ve dosya rafı tek bir animasyonlu adada.
- **Dock:** mevcut taskbar'ını yansıtır; aynı sabitlenmiş uygulamalar, gerçek ikonlar ve isimler.
- **Görünürlük modları:** Sabit, Akıllı ve Göz Atma; tam ekran oyunlarda gizlenir.
- **Çoklu monitör:** tümü, biri veya belirli bir monitör.
- **Hafif:** ses yakalama, imleç takibi ve küçük resimler boştayken kendini duraklatır.

## Kurulum

**Windows:** [son sürümden](https://github.com/botnyro-afk/NuvoraOS/releases/latest) kurucuyu indir.

**Ubuntu / Linux:**

```sh
sudo apt install ./NuvoraOS_<sürüm>_amd64.deb
```

veya AppImage:

```sh
chmod +x NuvoraOS*.AppImage && ./NuvoraOS*.AppImage
```

Ayrıntılar: [docs/linux.md](docs/linux.md)

## Geliştirme

```sh
bun install
bun run tauri dev      # geliştirme
bun run tauri build    # Windows
bun run build:linux    # Linux (.deb + AppImage)
```

Rust ve Bun gerekir. Linux'ta ek bağımlılıklar: [docs/linux.md](docs/linux.md#build-from-source)

## Lisans

[GPLv3](LICENSE)

## Krediler

NuvoraOS, Sehajveer Singh'in [Bloom](https://github.com/SehajveerSingh2005/bloom) projesinden türeyen açık kaynak bir temelden geliştirildi; orijinal konsept onların. Sonrasında bağımsız olarak yeniden inşa edildi.
