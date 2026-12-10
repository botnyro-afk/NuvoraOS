import { useState, useEffect, useCallback } from "react";
import { RotateCcw, Image, AlertCircle } from "lucide-react";
import { SettingRow } from "./SettingRow";
import { SettingSection } from "./SettingSection";
import { useT } from "../i18n";
import {
  SnowflakeIcon,
  WindIcon,
  SpeedIcon,
  IntensityIcon,
  SizeIcon,
  OpacityIcon,
  SantaIcon,
  DEFAULT_SNOW_SETTINGS,
  type SnowSettings,
} from "../components/SnowEffect";
import { emit } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";

// Özel ikon wrapper - lucide-react stiline uyum için
const IconWrapper = ({ children, size = 14 }: { children: React.ReactNode; size?: number }) => (
  <span style={{ display: "flex", alignItems: "center", justifyContent: "center", width: size, height: size }}>
    {children}
  </span>
);

interface SnowTabProps {
  snowSettings: SnowSettings;
  onSettingsChange: (settings: SnowSettings) => void;
}

export function SnowTab({ snowSettings, onSettingsChange }: SnowTabProps) {
  const t = useT();
  const [wallpaperExists, setWallpaperExists] = useState<boolean | null>(null);
  const [wallpaperError, setWallpaperError] = useState<string | null>(null);

  // Duvar kağıdı dosyasının var olup olmadığını kontrol et
  useEffect(() => {
    invoke<boolean>("check_snow_wallpaper_exists")
      .then(setWallpaperExists)
      .catch(() => setWallpaperExists(false));
  }, []);

  const updateSetting = useCallback(
    <K extends keyof SnowSettings>(key: K, value: SnowSettings[K]) => {
      const newSettings = { ...snowSettings, [key]: value };
      onSettingsChange(newSettings);
      localStorage.setItem("nectar-snow-settings", JSON.stringify(newSettings));
      emit("snow-settings-changed", newSettings);
    },
    [snowSettings, onSettingsChange]
  );

  const resetToDefaults = useCallback(() => {
    onSettingsChange(DEFAULT_SNOW_SETTINGS);
    localStorage.setItem("nectar-snow-settings", JSON.stringify(DEFAULT_SNOW_SETTINGS));
    emit("snow-settings-changed", DEFAULT_SNOW_SETTINGS);
  }, [onSettingsChange]);

  const toggleSnow = useCallback(async () => {
    const newEnabled = !snowSettings.enabled;
    setWallpaperError(null);
    
    if (newEnabled) {
      // Kar modu açılıyor - duvar kağıdını değiştir
      try {
        await invoke("set_snow_wallpaper");
      } catch (error: any) {
        setWallpaperError(error?.toString() || t("snow.wallpaper.error"));
        // Duvar kağıdı hatası olsa bile kar efektini aç
      }
    } else {
      // Kar modu kapanıyor - eski duvar kağıdını geri yükle
      try {
        await invoke("restore_snow_wallpaper");
      } catch (error) {
        // Geri yükleme hatası sessizce geçilir
      }
    }
    
    updateSetting("enabled", newEnabled);
  }, [snowSettings.enabled, updateSetting, t]);

  return (
    <>
      <SettingSection id="snow-main" title={t("snow.group")} defaultOpen>
        {/* Duvar kağıdı uyarısı */}
        {wallpaperExists === false && (
          <div className="snow-wallpaper-warning">
            <AlertCircle size={16} />
            <span>{t("snow.wallpaper.missing")}</span>
          </div>
        )}

        {wallpaperError && (
          <div className="snow-wallpaper-error">
            <AlertCircle size={16} />
            <span>{wallpaperError}</span>
          </div>
        )}

        {/* Ana Toggle */}
        <SettingRow
          icon={({ size }) => (
            <IconWrapper size={size}>
              <SnowflakeIcon size={size} />
            </IconWrapper>
          )}
          label={t("snow.enable")}
          desc={t("snow.enable.desc")}
        >
          <label className="toggle-switch">
            <input type="checkbox" checked={snowSettings.enabled} onChange={toggleSnow} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        {/* Duvar kağıdı bilgisi */}
        <SettingRow
          icon={Image}
          label={t("snow.wallpaper")}
          desc={t("snow.wallpaper.desc")}
          divider={snowSettings.enabled}
        >
          <span className={`snow-wallpaper-status ${wallpaperExists ? "exists" : "missing"}`}>
            {wallpaperExists ? t("snow.wallpaper.ready") : t("snow.wallpaper.notFound")}
          </span>
        </SettingRow>

        {snowSettings.enabled && (
          <>
            {/* Yoğunluk */}
            <SettingRow
              icon={({ size }) => (
                <IconWrapper size={size}>
                  <IntensityIcon size={size} />
                </IconWrapper>
              )}
              label={t("snow.intensity")}
              desc={t("snow.intensity.desc", { value: snowSettings.intensity })}
            >
              <input
                type="range"
                min="10"
                max="100"
                step="5"
                value={snowSettings.intensity}
                onChange={(e) => updateSetting("intensity", parseInt(e.target.value))}
                className="settings-slider"
              />
            </SettingRow>

            {/* Hız */}
            <SettingRow
              icon={({ size }) => (
                <IconWrapper size={size}>
                  <SpeedIcon size={size} />
                </IconWrapper>
              )}
              label={t("snow.speed")}
              desc={t("snow.speed.desc", { value: snowSettings.speed })}
            >
              <input
                type="range"
                min="10"
                max="100"
                step="5"
                value={snowSettings.speed}
                onChange={(e) => updateSetting("speed", parseInt(e.target.value))}
                className="settings-slider"
              />
            </SettingRow>

            {/* Rüzgar Yönü */}
            <SettingRow
              icon={({ size }) => (
                <IconWrapper size={size}>
                  <WindIcon size={size} />
                </IconWrapper>
              )}
              label={t("snow.windDirection")}
              desc={t("snow.windDirection.desc", { value: snowSettings.windDirection })}
            >
              <input
                type="range"
                min="-100"
                max="100"
                step="10"
                value={snowSettings.windDirection}
                onChange={(e) => updateSetting("windDirection", parseInt(e.target.value))}
                className="settings-slider"
              />
            </SettingRow>

            {/* Rüzgar Şiddeti */}
            <SettingRow
              icon={({ size }) => (
                <IconWrapper size={size}>
                  <WindIcon size={size} />
                </IconWrapper>
              )}
              label={t("snow.windStrength")}
              desc={t("snow.windStrength.desc", { value: snowSettings.windStrength })}
            >
              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={snowSettings.windStrength}
                onChange={(e) => updateSetting("windStrength", parseInt(e.target.value))}
                className="settings-slider"
              />
            </SettingRow>

            {/* Kar Tanesi Boyutu */}
            <SettingRow
              icon={({ size }) => (
                <IconWrapper size={size}>
                  <SizeIcon size={size} />
                </IconWrapper>
              )}
              label={t("snow.size")}
              desc={t("snow.size.desc", { value: snowSettings.snowflakeSize })}
            >
              <input
                type="range"
                min="20"
                max="100"
                step="5"
                value={snowSettings.snowflakeSize}
                onChange={(e) => updateSetting("snowflakeSize", parseInt(e.target.value))}
                className="settings-slider"
              />
            </SettingRow>

            {/* Opaklık */}
            <SettingRow
              icon={({ size }) => (
                <IconWrapper size={size}>
                  <OpacityIcon size={size} />
                </IconWrapper>
              )}
              label={t("snow.opacity")}
              desc={t("snow.opacity.desc", { value: Math.round(snowSettings.opacity * 100) })}
            >
              <input
                type="range"
                min="0.2"
                max="1"
                step="0.05"
                value={snowSettings.opacity}
                onChange={(e) => updateSetting("opacity", parseFloat(e.target.value))}
                className="settings-slider"
              />
            </SettingRow>

            {/* Varsayılanlara Dön */}
            <SettingRow
              icon={RotateCcw}
              label={t("snow.reset")}
              desc={t("snow.reset.desc")}
              action
              onClick={resetToDefaults}
              divider={false}
            />
          </>
        )}
      </SettingSection>

      {/* Noel Baba Dekoratif Bölümü */}
      {snowSettings.enabled && (
        <SettingSection id="snow-decoration" title={t("snow.decoration.group")}>
          <div className="snow-preview-card">
            <div className="snow-preview-santa">
              <SantaIcon size={48} />
            </div>
            <div className="snow-preview-text">
              <span className="snow-preview-title">{t("snow.decoration.title")}</span>
              <span className="snow-preview-desc">{t("snow.decoration.desc")}</span>
            </div>
          </div>
        </SettingSection>
      )}
    </>
  );
}
