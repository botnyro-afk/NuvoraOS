# NuvoraOS — Güncelleme, Özellik ve Satış Fikirleri

> Hazırlandı: 2 Aralık 2026 · Sahip: fruyorsan · [NuvoraOS ana sayfa](../README.md) · [İndir](https://github.com/botnyro-afk/NuvoraOS/releases/latest) · [Sorun bildir](https://github.com/botnyro-afk/NuvoraOS/issues/new/choose) · [Destek](mailto:NuvoraOStaskbar@outlook.com)

Bu dosya "ne yapmalıyız?" sorusunun tek yerde toplanmış cevabı. Fikirler **öncelik → emek → para** sırasıyla dizildi. Satış linklerinin tamamı **doğrulandı (HTTP 200)**.

---

## 0) Şu an satılan ürünler — linkleri çalışıyor ✅

| Ürün | Fiyat | Ne veriyor | Link | Durum |
|---|---:|---|---|---|
| **Venom** | ₺49 | Asit yeşili sarmaşıklar, kara cam, örümcek pet | [Satın al](https://buy.polar.sh/polar_cl_jrQZcTSAiyWwqm7vN4jNQHrzBYdQqO745flVG0t7UWd) | Aktif, kodda bağlı |
| **Blood (Bordeaux)** | ₺49 | Koyu şarap kırmızısı sarmaşık, kuzgun pet | [Satın al](https://buy.polar.sh/polar_cl_repMYFb9CiaIKoPm3ZlXub4cBJKWY8P5y0U2D10XJH8) | Aktif, kodda bağlı |
| **Octopus (Tentacle)** | ₺49 | Mor dokunaçlar, uçurum camı, ahtapot pet | [Satın al](https://buy.polar.sh/polar_cl_HYAeA7LaQt7wkljysb4qKbAL4Gm4VQwcROeVi27I0fP) | Aktif, kodda bağlı |
| **NuvoraOS Pets** | ₺75 | Dock ve notch'taki **tüm** petler, çift tıkla imleç takibi | [Satın al](https://buy.polar.sh/polar_cl_ZST4Ai37S0giE8ZmHReJZlHWohVaptHNqsiV51i0OYw) | Aktif, mağazada kart var |
| **Lifetime** | ₺199 | Tüm premium temalar + tüm petler + gelecek her şey | [Satın al](https://buy.polar.sh/polar_cl_qHZCqyazjtSRRg3WBf0TW1gYZqC9G97Dy934f4c9x9W) | Aktif, her şeyi kapsıyor |

**Ücretsiz temalar (asla paralı yapılmaz):** Kar/Buz, Yağmur, Sonbahar, Çiçek, Mermer, Ay Tutulması, Güneş, Dalga. [Mağaza kodu](../src/store/catalog.ts) bu ayrımı `PREMIUM_THEMES` ile koruyor.

**Fiyat kuralı:** Polar, TRY için **minimum ₺30** uyguluyor — ₺25 mümkün değil. Bu yüzden giriş ürünleri ₺30'dan başlıyor.

---

## 1) Güncelleme önerileri (P0 — önce bunlar)

| # | İş | Neden | Emek |
|---|---|---|---|
| 1 | **Botanica temalarını yayına hazırla** — Aurora, Ember, Yozakura kodda, görsel kontrol yapıldı; Polar ürün + benefit açılıp `checkoutUrl` doldurulmalı | Şu an mağazada "Yakında" görünüyor, satılamıyor | Küçük (ürün açılışı) |
| 2 | **Geçici preview dosyalarını temizle** (`season-preview.html`, `src/season-preview.tsx`) | Test kalıntısı, build'e girmemeli | 1 dk |
| 3 | **Lisans yenileme akışını uçtan uca test et** (12 saatlik döngü, iptal edilen key düşümü) | Satış sonrası en kritik güven noktası | 30 dk |
| 4 | **Pet takip süresini ayara bağla** — sabit 12 sn yerine kısa/orta/uzun/elle kapat | Kullanıcı "asistan ne kadar kalsın?" diyor; kontrol kullanıcıda olmalı | 30 dk |
| 5 | **Yaprak öbeğini gerçek cihazda son kez kontrol et** | Yığılma düzeltildi, regresyon olmasın | 10 dk |
| 6 | **README / PRESS / PRIVACY dilini mağazayla eşitle** | "Ücretsiz, paralı sürüm yok" ifadeleri düzeltildi ama ürün listesi güncel değil | 20 dk |

---

## 2) Ücretsiz yeni özellikler (P1 — ürünün değerini artırır)

| Özellik | Kullanıcıya faydası | Zorluk |
|---|---|---|
| **Notch mini widget'ları:** hava durumu · CPU/RAM · pil · pomodoro | Notch'u süslü bir saatten **kontrol merkezine** çevirir | Orta |
| **Sürükle-bırak dock düzeni** + klasör grupları | Kişiselleştirme, sık kullanılan uygulamalara hızlı erişim | Orta |
| **Pano geçmişi** (notepad'e) | Günlük kullanımda fark yaratır, ücretsiz kalır | Küçük |
| **Ses / parlaklık kontrolleri** | Taskbar'ın gerçek görevini üstlenir | Orta |
| **Klavye kısayolları** (dock/notch aç-kapat, tema değiştir) | Güç kullanıcıları için hız | Küçük |
| **Çoklu monitör için ayrı dock** | İkiz ekran kullananlar için eksiklik | Orta |
| **İlk açılış 30 sn sihirbazı** | Yeni kullanıcı ilk günde temayı + peti seçer → satışa giden yol açılır | Küçük |
| **Tema önizleme süresini 2 dk'dan 3 dk'a çıkar** | Premium temayı denemeye daha çok zaman = daha yüksek dönüşüm | Küçük |

---

## 3) Satın alınabilir yeni şeyler (P2 — para getirenler)

| Ürün | İçerik | Önerilen fiyat | Neden satılır | Zorluk |
|---|---|---:|---|---|
| **Botanica Pack** ⭐ | Aurora (kutup ışığı + kar), Ember (kor ateşi + sonbahar), Yozakura (gece sakurası), her biri kendi petiyle | **₺79** | Ücretsiz 3 temanın "daha ihtişamlı" alternatifi; ücretsizler asla kaldırılmaz | **Kod hazır**, sadece Polar ürünü |
| **Pro Dock** | Acrylic/blur çeşitleri, özel köşe şekilleri, giriş-çıkış animasyonları, "cam" dokular | **₺59** | Görsel dönüşüm, ekran görüntüsüyle satılır | Orta |
| **Widget Pack** | Sistem izleme + hava durumu + pomodoro + takvim widget'ları | **₺49** | Notch'u işe yarar hale getirir; abonelik değil tek ödeme | Orta |
| **Sound Pack** | Tıklama, yazma, tema geçişi ve pet sesleri | **₺30** | Ucuz, hızlı üretilir, marj yüksek | Küçük |
| **Wallpaper Sync** | Masaüstü duvar kağıdının renklerinden otomatik tema/rengi seçme | **₺39** | "Benim masaüstümle uyumlu" hissi | Orta |
| **Theme Creator + paylaşım** | Kendi paletini kaydetme, JSON tema dosyası, topluluk temaları | **₺69** (araç) | Ustalar için, UGC → bedava pazarlama | Büyük |
| **Sezonel Pet Mini-Pack'leri** | Nautical Pets, Night Pets, Space Pets (ayrı ayrı) | **₺30–45**/paket | Mevcut ₺75 NuvoraOS Pets paketini bölmeden **ek** paketler; Lifetime hepsini kapsar | Orta |
| **Lifetime fiyat güncellemesi** | Yeni ürünler eklendikçe ₺129 → ₺199 (uygulandı) | — | Erken alanlar memnun, geç gelenler için gerçek değer | Fiyat kararı |

**Paketleme kuralı (karışıklığı önler):**
- Tek tema = ₺49 · Tema paketi = ₺79 · Pet paketi = ₺75 · Lifetime = hepsi.
- Lifetime (`allAccess`) **gelecek tüm temaları ve petleri** kapsamaya devam eder; yeni ürün eklenince `themes: PREMIUM_THEMES` listesi otomatik genişler.
- Ücretsiz kar/yağmur/sonbahar/çiçek **asla** paralıya çevrilmez — Botanica sadece "alternatif"tir.

---

## 4) Yol haritası

**Hafta 1 — Satışa hazır hale getir**
1. Polar'da Botanica ürününü + lisans benefit'ini aç, checkout linkini `catalog.ts`'e yaz.
2. Geçici dosyaları sil, `tsc --noEmit` + `cargo check` + `scripts/install-local.ps1` çalıştır.
3. Mağaza, Görünüm ve dock/notch ekran görüntülerini al, README'ye ekle.

**Hafta 2–3 — Ücretsiz değer + ikinci ürün**
4. Notch widget'ları (önce hava durumu + pomodoro).
5. Pet takip süresi ayarı.
6. Pro Dock taslağı → Polar ürünü.

**Hafta 4 — Ölçekleme**
7. Widget Pack ve Sound Pack.
8. Wallpaper Sync.
9. Theme Creator (topluluk temaları).

---

## 5) Karar bekleyenler

- **Polar erişimi:** Botanica ürününü API ile açmak için access token gerekiyor; elimde yok. Ürünü Polar panelinden açıp linki verirsen 5 dakikada bağlarım.
- **GitHub push:** Tüm değişiklikler **local ve commit edilmemiş** durumda. Push için açık onayın gerekiyor — onaysız yapmıyorum.
- **Fiyat:** ₺25 isteği Polar tarafından reddediliyor; ₺30 taban kabul edildi.

---

### Bağlantılar

- [NuvoraOS releases / indirme](https://github.com/botnyro-afk/NuvoraOS/releases/latest)
- [GitHub deposu](https://github.com/botnyro-afk/NuvoraOS)
- [Sorun bildir](https://github.com/botnyro-afk/NuvoraOS/issues/new/choose)
- [Destek e-postası](mailto:NuvoraOStaskbar@outlook.com)
- [Mağaza ürünleri (kod)](../src/store/catalog.ts)
- [Görünüm ayarları (kod)](../src/settings/AppearanceTab.tsx)
- [Temaefektleri (kod)](../src/season.ts)
