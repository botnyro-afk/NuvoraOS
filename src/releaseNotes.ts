/**
 * What the notch "What's new" card says, per version and per language.
 *
 * The card used to read the published release body, which is written by CI from
 * the commit messages: English only, and it needs the network. A user reading
 * NuvoraOS in Turkish got English notes, and an offline user got nothing. Notes
 * written here follow the interface language, and a language without its own
 * notes falls back to English instead of showing nothing.
 *
 * Keep each line to one short sentence: the card has room for four of them.
 * Add a version's notes when it ships. A version that is missing here keeps the
 * old behaviour (the published release body), so this file is never required.
 */
export const RELEASE_NOTES: Record<string, Record<string, string[]>> = {
  "1.20.33": {
    en: [
      "Fixed top Screen Corners floating next to the notch: enabling Screen Corners now expands the top notch window to full monitor width cleanly.",
      "Fixed premium theme and pet pack downloads: added cross-window sync locking, device condition validation, automatic retry and missing-pet recovery.",
      "Self-hosted UI fonts locally (Inter, Plus Jakarta Sans, Playfair Display) and replaced media icons with Lucide for zero external font requests.",
      "Updated theme names, privacy disclosures, terms of sale and website copy for clarity and compliance.",
    ],
    tr: [
      "Üst çentikte Ekran Köşeleri açılınca kenarlarda beliren siyah köşe kayması düzeltildi; pencere artık tam ekran genişliğine oturuyor.",
      "Premium tema ve pet paketlerinin indirilmesi güçlendirildi: eşzamanlı indirme kilidi, otomatik yeniden deneme ve eksik pet kurtarma eklendi.",
      "Arayüz yazı tipleri tamamen yerel paketlendi ve medya ikonları yenilendi; artık dış font sunucularına istek atılmıyor.",
      "Tema adları, gizlilik politikası, satış koşulları ve web sitesi güncel kodla birebir uyumlu hale getirildi.",
    ],
  },
  "1.20.32": {
    en: [
      "Desktop widgets & fresh look: pin Clock, Weather, System, Media, Note, Water, Calendar, Focus and Prayer cards, plus animated mascot eyes and launch greeting.",
      "Pet AI upgraded: select a screen region to ask questions, capture screenshots and enjoy smarter cursor-follow interactions.",
      "Animated synced lyrics & pin button: smoothly scrolling karaoke lyrics synced live without lag, artist marquee and a tiny player pin toggle.",
      "Control Center & themes: guided breathing, power menu, Keep Awake (Caffeine), all 15 Polar themes (incl. Maple & Sakura) in Lifetime, and smoother wake-up.",
    ],
    tr: [
      "Masaüstü widget'ları ve yenilenen tasarım: Saat, Hava, Sistem, Medya, Not, Su, Takvim, Odak ve Namaz kartları; maskot gözleri ve karşılama animasyonu.",
      "Pet AI güçlendi: ekrandan alan seçip soru sorma, ekran görüntüsüyle analiz ve çok daha akıcı takip modu eklendi.",
      "Animasyonlu şarkı sözleri ve pin tuşu: gecikmesiz canlı senkronla akan karaoke sözler, kayan sanatçı adı ve oynatıcıyı sabitleme tuşu.",
      "Kontrol Merkezi ve temalar: rehberli nefes egzersizi, güç menüsü, Uyanık Tut, tüm 15 tema (Maple ve Sakura dahil) ve daha akıcı performans.",
    ],
  },
  "1.20.31": {
    en: [
      "Desktop widgets: pin Clock, Weather, System, Media, Note, Water, Calendar, Pomodoro and Prayer cards right above your wallpaper.",
      "Notch mascot eyes: Pearl White default, live preview pill and custom colour picker in Settings > Appearance.",
      "Dock & Pet fixes: Unpin keeps running apps visible in the dock, and Pet region select now aligns cleanly across the screen.",
      "Smoother idle wake-up: notch, dock and widgets stay warm in RAM so hovering after a break feels instant.",
    ],
    tr: [
      "Masaüstü widget'ları: Saat, Hava, Sistem, Medya, Not, Su, Takvim, Odak ve Namaz Vakitleri artık masaüstünde sabitleniyor.",
      "Çentik gözleri: Varsayılan İnci Beyazı, canlı önizleme ve özel renk seçici Ayarlar > Görünüm altında eklendi.",
      "Dock ve Pet düzeltmeleri: Sabitlemeyi kaldırınca açık uygulama dock'ta kalıyor; Pet alan seçimi tüm ekrana düzgün oturuyor.",
      "Daha akıcı uyanma: çentik, dock ve widget'lar boşta RAM'den atılmıyor; mola sonrası üzerine gelince donmuyor.",
    ],
  },
  "1.20.29": {
    en: [
      "NuvoraOS Themes Lifetime is now ₺215 in Türkiye (down from ₺230); the discount is live on Polar.",
      "Memory: NuvoraOS's windows now share one renderer, and Settings, Calendar and the hidden pet release their pages when not in use.",
      "Fixed: the top notch opens on hover right after switching from the bottom-right corner, and snow/garlands no longer step while idle.",
      "Fullscreen games switch NuvoraOS to an automatic anti-cheat-safe mode: no input hooks, overlays or game-process boosts while playing.",
    ],
    tr: [
      "NuvoraOS Themes Lifetime Türkiye'de artık ₺215 (₺230'dan indi); indirim Polar'da da yayında.",
      "Bellek: NuvoraOS'nun pencereleri artık tek renderer paylaşıyor; Ayarlar, Takvim ve gizli evcil hayvan kullanılmadığında sayfalarını serbest bırakıyor.",
      "Düzeltildi: üst çentik sağ alt köşeden geçirilir geçirilmez hover ile açılıyor; kar ve çelenkler boşta takırdamıyor.",
      "Tam ekran oyunlarda NuvoraOS otomatik anti-cheat uyumlu moda geçiyor: oyun sırasında girdi kancası, overlay ve oyun sürecine hızlandırma yok.",
    ],
  },
  "1.20.28": {
    en: [
      "Fixed: the collapsed dock kept animating invisible theme layers every frame.",
      "Idle freeze now also pauses NuvoraOS when a panel like Settings is left open and you walk away.",
      "Touching a frozen window wakes it immediately.",
      "Idle memory now settles around 150 MB; active use is WebView2's multi-process footprint.",
    ],
    tr: [
      "Düzeltildi: daraltılmış dock görünmeyen tema katmanlarını her karede çalıştırmaya devam ediyordu.",
      "Ayarlar gibi bir panel açık kalsa bile uzaklaştığında idle freeze artık devreye giriyor.",
      "Donmuş bir pencereye dokunduğunda anında uyanıyor.",
      "Boşta bellek ~150 MB'a iniyor; aktif kullanımdaki değer WebView2'nin çoklu süreç yapısından geliyor.",
    ],
  },
  "1.20.27": {
    en: [
      "Step away and NuvoraOS now freezes its theme, pet and dock animations.",
      "The audio visualizer and background renders pause too, so idle CPU and GPU use drops to almost zero.",
      "Everything resumes within half a second on your first mouse or keyboard input.",
      "Turn it off anytime with the nuvoraos-idle-freeze setting.",
    ],
    tr: [
      "Bilgisayardan uzaklaştığında NuvoraOS artık tema, evcil hayvan ve dock animasyonlarını donduruyor.",
      "Ses görselleştirici ve arka plan çizimleri de duraklıyor; boşta CPU ve GPU kullanımı neredeyse sıfıra iniyor.",
      "İlk fare veya klavye hareketinle yarım saniye içinde her şey kaldığı yerden devam ediyor.",
      "nuvoraos-idle-freeze ayarıyla istediğin zaman kapatabilirsin.",
    ],
  },
  "1.20.26": {
    en: [
      "Fixed: the notch stopped responding when its position was changed.",
      "A damaged notch/dock mode value could drop the notch behind other windows.",
      "The notch and the settings now always agree on fixed, smart or peek.",
      "Settings repairs such a value on its own when it opens.",
    ],
    tr: [
      "Düzeltildi: çentiğin konumu değiştirilince çentik çalışmıyordu.",
      "Bozulmuş çentik/dock modu değeri çentiği diğer pencerelerin arkasına düşürebiliyordu.",
      "Çentik ve Ayarlar artık her zaman aynı modu (sabit, akıllı, göz atma) kullanıyor.",
      "Ayarlar açıldığında böyle bir değeri kendisi onarıyor.",
    ],
  },
  "1.20.25": {
    en: [
      "The theme no longer changes by itself when NuvoraOS starts.",
      "That launch preview is now a switch in Settings > Appearance, off by default.",
      "Turn it on and one unowned theme (and its pet) still shows for 30 seconds.",
      "Dock, shelf and icon fixes are unchanged.",
    ],
    tr: [
      "NuvoraOS açılırken tema artık kendiliğinden değişmiyor.",
      "Açılış önizlemesi artık Ayarlar > Görünüm'de bir anahtar; varsayılan kapalı.",
      "Açarsan sahip olmadığın bir tema ve evcil hayvanı 30 saniye görünür.",
      "Dock, raf ve ikon düzeltmeleri aynen duruyor.",
    ],
  },
  "1.20.24": {
    en: [
      "Drop images on the notch and convert them to PDF, JPG, PNG, WebP or ICO.",
      "Several images can become one PDF, in the order you see them.",
      "Compress to light, balanced or max, and keep the original format.",
      "Saved results land next to the original file instead of a temp folder.",
    ],
    tr: [
      "Görselleri çentiğe bırak; PDF, JPG, PNG, WebP veya ICO'ya çevir.",
      "Birden fazla görseli tek PDF'te birleştir, gördüğün sırayla.",
      "Hafif, dengeli veya maks sıkıştır; istersen formatı koru.",
      "Kaydettiğin sonuç geçici klasör yerine orijinalin yanına gider.",
    ],
  },
  "1.20.23": {
    en: [
      "Apps whose icon could not be read now show their real icon instead of a letter.",
      "A failed icon lookup is retried, so a missing icon no longer stays missing.",
      "The dock's right-click menu can now show the app's own Windows menu.",
      "New \"Reset to default\" button restores the dock menu and clears extra shortcuts.",
    ],
    tr: [
      "İkonu okunamayan uygulamalar artık harf yerine gerçek ikonunu gösteriyor.",
      "Başarısız ikon okuması yeniden deneniyor; eksik ikon eksik kalmıyor.",
      "Dock'un sağ tık menüsü artık uygulamanın kendi Windows menüsünü gösterebiliyor.",
      "Yeni \"Varsayılana dön\" düğmesi menüyü geri getiriyor, ek kısayolları siliyor.",
    ],
  },
};
