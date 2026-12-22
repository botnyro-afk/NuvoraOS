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

<img src="docs/media/nuvoraos-promo.png" width="860" alt="NuvoraOS masaüstü görünümü" />

</div>

## Özellikler

- **Notch:** müzik, kontrol merkezi, durum, takvim ve dosya rafı tek bir animasyonlu adada.
- **Dock:** mevcut taskbar'ını yansıtır; aynı sabitlenmiş uygulamalar, gerçek ikonlar ve isimler.
- **Görünürlük modları:** Sabit, Akıllı ve Göz Atma; tam ekran oyunlarda gizlenir.
- **Çoklu monitör:** tümü, biri veya belirli bir monitör.
- **Hafif:** ses yakalama, imleç takibi ve küçük resimler boştayken kendini duraklatır.

## Ekran görüntüleri

<div align="center">

<img src="docs/screenshots/season-snow-frost.webp" height="104" alt="NuvoraOS - Kar ve Buz teması" />
<img src="docs/screenshots/season-blossom.webp" height="104" alt="NuvoraOS - Çiçek Açımı teması" />
<img src="docs/screenshots/season-wave.webp" height="104" alt="NuvoraOS - Büyük Dalga teması" />
<img src="docs/screenshots/season-tentacle.webp" height="104" alt="NuvoraOS - Ahtapot teması" />
<img src="docs/screenshots/season-eclipse.webp" height="104" alt="NuvoraOS - Kara Güneş teması" />

<br /><br />

<img src="docs/screenshots/eyes-snow.webp" height="104" alt="Kar ve Buz temasında maskot gözleri" />
<img src="docs/screenshots/eyes-minecraft.webp" height="104" alt="Piksel Fener temasında göz kırpan maskot" />
<img src="docs/screenshots/eyes-venom.webp" height="104" alt="Zehirli Sarmaşık temasında maskot gözleri" />
<img src="docs/screenshots/greeting-autumn.webp" height="104" alt="Sonbahar Deluxe çelengiyle açılış selamı" />

<br /><br />

<img src="docs/screenshots/season-bordeaux-cc.webp" width="560" alt="Kan (Bordeaux) Kontrol Merkezi" />
<p><em>Kan (Bordeaux) Kontrol Merkezi - kızıl damlalar ve kuzgun peti, canlı panelin etrafında.</em></p>

<img src="docs/screenshots/control-center.webp" width="560" alt="Kontrol Merkezi" />
<p><em>Kontrol Merkezi - Wi-Fi, Bluetooth, ses ve ışık tek yerde, düzenini kendin seçersin.</em></p>

<img src="docs/screenshots/music-lyrics.webp" width="400" alt="Müzik çalar ve senkron sözler" />
<img src="docs/screenshots/music-christmas.webp" width="400" alt="Yılbaşı temasında müzik çalar" />

</div>

## Kurulum

Windows için `.exe` kurulum dosyasını indirip çalıştırman yeterli.

> Windows, imzasız kurulum dosyalarında "bilinmeyen yayıncı" uyarısı gösterebilir: **Daha fazla bilgi → Yine de çalıştır** ile devam edebilirsin. NuvoraOS açık kaynaktır, telemetri göndermez ve her sürüm bu depodan GitHub Actions ile derlenir. İndirdiğin dosyayı doğrulamak istersen sürümle birlikte yayınlanan `SHA256SUMS` dosyasıyla karşılaştırabilirsin.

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
