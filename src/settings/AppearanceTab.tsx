import { Palette, Droplet, Contrast, Droplets, Sun, Square, Maximize2, Layers, SwatchBook, Highlighter, ImagePlus, Snowflake, Zap, Sparkles, Lock, Music, Eye, RotateCcw, Type } from "lucide-react";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { SettingRow } from "./SettingRow";
import { SettingSection } from "./SettingSection";
import { Dropdown } from "./Dropdown";
import { useT } from "../i18n";
import { GlassWallpaper } from "./GlassWallpaper";
import {
  FROST_SPREAD_SETTING,
  PET_ENABLED_SETTING,
  PET_NAME_SETTING,
  PET_PERCH_SETTING,
  PET_SURFACE_SETTING,
  SEASON_SETTING,
  setSeasonTheme,
  type PetSurfaceMode,
} from "../season";
import {
  addHappiness,
  broadcastPetState,
  PET_HAPPINESS_EVENT,
  PET_PLAY_EVENT,
  PET_TREAT_EVENT,
  petBondTier,
  petMoodTier,
  readFriendship,
  readHappiness,
  recordPetLove,
  syncPetStateFromPayload,
  type PetSyncPayload,
} from "../petBehaviour";
import { THEME_PRESETS, hexToHsl, hslToHex, type ThemePreset } from "../theme";
import {
  NotchMascotEyes,
  MASCOT_EYE_VARIANTS,
  NOTCH_EYE_COLOR_PRESETS,
  DEFAULT_NOTCH_EYE_COLOR,
  type MascotEyeVariant,
} from "../components/NotchMascotEyes";
import { prepareNuvoraOSLogo, resetNuvoraOSLogo, setNuvoraOSLogoSrc, useNuvoraOSLogo } from "../nuvoraosLogo";
import { isPremiumTheme } from "../store/catalog";
import { ensurePacksSynced, entitlementHasAudioReactive, entitlementHasTheme, retryPacksNow, useEntitlements } from "../store/entitlements";
import { arePacksLoaded, getPackSyncError, hasLoadedPack, useInstalledPacks } from "../packs/packStore";
import { applyUiFont, readUiFont, UI_FONT_KEY, UI_FONTS, type UiFont } from "../uiFont";

const STYLES = ["solid", "frosted", "liquid", "material"];

function presetBackground(preset: ThemePreset): string {
  return hslToHex(hexToHsl(preset.color).h, preset.saturation * 100, preset.brightness * 100);
}

interface AppearanceTabProps {
  themeMode: string;
  handleThemeModeChange: (mode: string) => void;
  themeColor: string;
  handleThemeColorChange: (color: string) => void;
  themeOpacity: number;
  handleOpacityChange: (val: number) => void;
  themeSaturation: number;
  handleSaturationChange: (val: number) => void;
  themeBrightness: number;
  handleBrightnessChange: (val: number) => void;
  cornersEnabled: boolean;
  toggleCorners: () => void;
  scale: number;
  handleScaleChange: (val: number) => void;
  themeStyle: string;
  handleThemeStyleChange: (style: string) => void;
  themeAccent: string;
  handleAccentChange: (accent: string) => void;
  themeAccentColor: string;
  handleAccentColorChange: (color: string) => void;
  applyThemePreset: (preset: ThemePreset) => void;
  legacyMode: boolean;
  fpsThrottled?: boolean;
  toggleFpsThrottled?: () => void;
  audioReactive: boolean;
  toggleAudioReactive: () => void;
  launchThemePreview: boolean;
  toggleLaunchThemePreview: () => void;
  notchEyesEnabled: boolean;
  toggleNotchEyes: () => void;
  notchEyeColor: string;
  handleNotchEyeColorChange: (color: string) => void;
}

export function AppearanceTab({
  themeMode,
  handleThemeModeChange,
  themeColor,
  handleThemeColorChange,
  themeOpacity,
  handleOpacityChange,
  themeSaturation,
  handleSaturationChange,
  themeBrightness,
  handleBrightnessChange,
  cornersEnabled,
  toggleCorners,
  scale,
  handleScaleChange,
  themeStyle,
  handleThemeStyleChange,
  themeAccent,
  handleAccentChange,
  themeAccentColor,
  handleAccentColorChange,
  applyThemePreset,
  legacyMode,
  fpsThrottled,
  toggleFpsThrottled,
  audioReactive,
  toggleAudioReactive,
  launchThemePreview,
  toggleLaunchThemePreview,
  notchEyesEnabled,
  toggleNotchEyes,
  notchEyeColor,
  handleNotchEyeColorChange,
}: AppearanceTabProps) {
  const t = useT();
  const nuvoraosLogo = useNuvoraOSLogo();
  const entitlements = useEntitlements();
  const audioReactiveOwned = entitlementHasAudioReactive(entitlements);
  useInstalledPacks();
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoError, setLogoError] = useState("");
  // The dropdown only knows the current effect names; a setting written by an
  // older build still says winter/spring/summer/autumn, so map it on read or
  // the select would show no option at all.
  const [seasonTheme, setSeasonThemeState] = useState(() => {
    const raw = (localStorage.getItem(SEASON_SETTING) ?? "auto").toLowerCase();
    const legacy: Record<string, string> = { winter: "snow", spring: "blossom", summer: "rain", autumn: "leaves" };
    return legacy[raw] ?? raw;
  });
  // Seasonal decoration is cosmetic and lives in the notch/dock windows, so it
  // is written through the shared settings file instead of a render prop: every
  // window picks the change up from the `settings-changed` event.
  const handleSeasonChange = (value: string) => {
    setSeasonThemeState(value);
    setSeasonTheme(value);
    invoke("save_setting", { key: SEASON_SETTING, value }).catch(() => {});
    if (isPremiumTheme(value) && entitlementHasTheme(entitlements, value) && !hasLoadedPack(value)) {
      void ensurePacksSynced({ ids: [value], immediate: true });
    }
  };
  const [uiFont, setUiFont] = useState<UiFont>(readUiFont);
  const changeUiFont = (value: UiFont) => {
    setUiFont(value);
    applyUiFont(value);
    localStorage.setItem(UI_FONT_KEY, value);
    invoke("save_setting", { key: UI_FONT_KEY, value }).catch(() => {});
  };
  const selectedLocked =
    isPremiumTheme(seasonTheme) && !entitlementHasTheme(entitlements, seasonTheme);
  // Licensed theme whose .nuvoraospack is not on disk: the card is selectable and
  // looks active, but SeasonLayer has nothing to paint until the download lands.
  const packMissing =
    arePacksLoaded() &&
    isPremiumTheme(seasonTheme) &&
    !selectedLocked &&
    !hasLoadedPack(seasonTheme);
  const petsPackMissing =
    arePacksLoaded() &&
    entitlements.pets &&
    !hasLoadedPack("pets");
  const [packRetrying, setPackRetrying] = useState(false);
  useEffect(() => {
    const missing: string[] = [];
    if (packMissing) missing.push(seasonTheme);
    if (petsPackMissing) missing.push("pets");
    if (missing.length > 0) void ensurePacksSynced({ ids: missing });
  }, [packMissing, petsPackMissing, seasonTheme]);
  const handleRetryPack = async () => {
    setPackRetrying(true);
    try {
      await retryPacksNow();
    } finally {
      setPackRetrying(false);
    }
  };
  const openStore = () => {
    void emit("settings-navigate", "store");
  };

  const [petEnabled, setPetEnabled] = useState(() => localStorage.getItem(PET_ENABLED_SETTING) !== "false");
  const [frostSpreadEnabled, setFrostSpreadEnabled] = useState(() => localStorage.getItem(FROST_SPREAD_SETTING) !== "false");
  const [petSurface, setPetSurface] = useState<PetSurfaceMode>(() => {
    const v = localStorage.getItem(PET_SURFACE_SETTING);
    return v === "dock" || v === "notch" ? v : "both";
  });
  const [petName, setPetName] = useState(() => localStorage.getItem(PET_NAME_SETTING) ?? "");
  const [petPerch, setPetPerch] = useState(() => localStorage.getItem(PET_PERCH_SETTING) !== "false");
  const [petHappiness, setPetHappiness] = useState(() => readHappiness());
  const [petFriendship, setPetFriendship] = useState(() => readFriendship());
  const [eyePreviewIdx, setEyePreviewIdx] = useState(0);
  const [eyePreviewKey, setEyePreviewKey] = useState(0);
  const eyePreviewVariant: MascotEyeVariant = MASCOT_EYE_VARIANTS[eyePreviewIdx % MASCOT_EYE_VARIANTS.length];
  const triggerEyePreview = () => {
    setEyePreviewIdx((i) => (i + 1) % MASCOT_EYE_VARIANTS.length);
    setEyePreviewKey((k) => k + 1);
    void emit("nuvoraos-preview-notch-eyes");
  };

  // Happiness decays with time, so a bar read once on mount looks frozen while
  // the panel is open. Re-read it every half minute: the pet visibly drifts.
  useEffect(() => {
    const timer = window.setInterval(() => {
      setPetHappiness(readHappiness());
      setPetFriendship(readFriendship());
    }, 30_000);
    let alive = true;
    let offSync: (() => void) | undefined;
    listen<PetSyncPayload>(PET_HAPPINESS_EVENT, (event) => {
      if (!alive || !event.payload) return;
      syncPetStateFromPayload(event.payload);
      if (typeof event.payload.happiness === "number") {
        setPetHappiness(event.payload.happiness);
      }
      if (typeof event.payload.loves === "number") {
        setPetFriendship((prev) => ({
          days: event.payload.days || prev.days,
          loves: event.payload.loves,
        }));
      }
    }).then((fn) => {
      if (!alive) fn();
      else offSync = fn;
    }).catch(() => {});
    return () => {
      alive = false;
      offSync?.();
      window.clearInterval(timer);
    };
  }, []);

  const savePetSetting = (key: string, value: string) => {
    localStorage.setItem(key, value);
    invoke("save_setting", { key, value }).catch(() => {});
  };
  const isMaterial = !legacyMode && themeStyle === "material";
  const showCustomColor = themeMode === "custom";
  // Material You builds the whole palette from the accent, so these don't apply there.
  const showAdvancedSliders = !isMaterial && (themeMode === "custom" || themeMode === "adaptive");
  const isActivePreset = (preset: ThemePreset) =>
    themeMode === "custom" &&
    themeColor.toLowerCase() === preset.color.toLowerCase() &&
    Math.abs(themeSaturation - preset.saturation) < 0.01 &&
    Math.abs(themeBrightness - preset.brightness) < 0.01;

  const pickLogo = async (file: File | undefined) => {
    if (!file) return;
    setLogoError("");
    setLogoBusy(true);
    try {
      // Validated and squared by the backend so a huge photo or an odd format
      // cannot break the dock, notch or splash.
      setNuvoraOSLogoSrc(await prepareNuvoraOSLogo(file));
    } catch {
      setLogoError(t("appearance.logo.error"));
    } finally {
      setLogoBusy(false);
    }
  };

  const seasonOptions = [
    { value: "auto", label: t("appearance.season.auto"), tone: "auto" },
    { value: "arcane", label: t("appearance.season.arcane"), tone: "arcane" },
    { value: "bordeaux", label: t("appearance.season.bordeaux"), tone: "bordeaux" },
    { value: "christmas", label: t("appearance.season.christmas"), tone: "christmas" },
    { value: "minecraft", label: t("appearance.season.minecraft"), tone: "minecraft" },
    { value: "venom", label: t("appearance.season.venom"), tone: "venom" },
    { value: "rdr", label: t("appearance.season.rdr"), tone: "rdr" },
    { value: "wave", label: t("appearance.season.wave"), tone: "wave" },
    { value: "onyx", label: t("appearance.season.onyx"), tone: "onyx" },
    { value: "maple", label: t("appearance.season.maple"), tone: "maple" },
    { value: "sakura", label: t("appearance.season.sakura"), tone: "sakura" },
    { value: "gta6", label: t("appearance.season.gta6"), tone: "gta6" },
    { value: "vice", label: t("appearance.season.vice"), tone: "vice" },
    { value: "blush", label: t("appearance.season.blush"), tone: "blush" },
    { value: "lotus", label: t("appearance.season.lotus"), tone: "lotus" },
    { value: "tentacle", label: t("appearance.season.tentacle"), tone: "tentacle" },
    { value: "marble", label: t("appearance.season.marble"), tone: "marble" },
    { value: "mosaic", label: t("appearance.season.mosaic"), tone: "mosaic" },
    { value: "snow", label: t("appearance.season.snow"), tone: "snow" },
    { value: "aurora", label: t("appearance.season.aurora"), tone: "aurora" },
    { value: "gilded", label: t("appearance.season.gilded"), tone: "gilded" },
    { value: "eclipse", label: t("appearance.season.eclipse"), tone: "eclipse" },
    { value: "helios", label: t("appearance.season.helios"), tone: "helios" },
    { value: "rain", label: t("appearance.season.rain"), tone: "rain" },
    { value: "leaves", label: t("appearance.season.leaves"), tone: "leaves" },
    { value: "blossom", label: t("appearance.season.blossom"), tone: "blossom" },
    { value: "off", label: t("appearance.season.off"), tone: "off" },
  ] as const;

  return (
    <>
      <SettingSection id="appearance-theme" title={t("appearance.theme.group")} defaultOpen>
        {!legacyMode && (
          <>
            <SettingRow icon={Layers} label={t("appearance.style")} desc={t("appearance.style.desc")} divider={false} />
            <div className="style-tiles" role="radiogroup" aria-label={t("appearance.style")}>
              {STYLES.map((style) => (
                <button
                  key={style}
                  type="button"
                  role="radio"
                  aria-checked={themeStyle === style}
                  className={`style-tile${themeStyle === style ? " active" : ""}`}
                  onClick={() => handleThemeStyleChange(style)}
                >
                  <span className={`style-tile-preview style-preview-${style}`}>
                    <span className="style-tile-pill">
                      <i />
                      <i />
                    </span>
                    <span className="style-tile-dock">
                      <i />
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>
                  </span>
                  <span className="style-tile-label">{t(`appearance.style.${style}`)}</span>
                </button>
              ))}
            </div>
            <div className="setting-divider" />
            {(themeStyle === "frosted" || themeStyle === "liquid") && <GlassWallpaper />}

            <SettingRow
              icon={ImagePlus}
              label={t("appearance.logo")}
              desc={logoError || t("appearance.logo.desc")}
              stacked
            >
              <div className="logo-picker">
                <span className="logo-picker-preview">
                  <img src={nuvoraosLogo} alt="" draggable={false} />
                </span>
                <label className={`logo-picker-btn${logoBusy ? " busy" : ""}`}>
                  {logoBusy ? t("notepad.images.adding") : t("appearance.logo.choose")}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    disabled={logoBusy}
                    onChange={(e) => {
                      void pickLogo(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
                <button type="button" className="logo-picker-reset" onClick={() => resetNuvoraOSLogo()}>
                  {t("appearance.logo.reset")}
                </button>
              </div>
              <span className="logo-picker-hint">{t("appearance.logo.hint")}</span>
            </SettingRow>
          </>
        )}

        <SettingRow icon={Palette} label={t("appearance.mode")} desc={t("appearance.mode.desc")}>
          <Dropdown
            value={themeMode}
            onChange={handleThemeModeChange}
            options={[
              { value: "auto", label: t("appearance.mode.auto") },
              { value: "dark", label: t("appearance.mode.dark") },
              { value: "light", label: t("appearance.mode.light") },
              { value: "custom", label: t("appearance.mode.custom") },
              { value: "adaptive", label: t("appearance.mode.adaptive") },
            ]}
          />
        </SettingRow>

        {!legacyMode && (
          <div className="season-setting-block">
            <SettingRow icon={Snowflake} label={t("appearance.season")} desc={t("appearance.season.desc")} divider={false} />
            <div className="season-picker-grid" role="radiogroup" aria-label={t("appearance.season")}>
              {seasonOptions
                // A premium theme without its pack paints nothing, so offering
                // it would look like the app is broken. Packs appear here as
                // soon as they are downloaded.
                .filter((opt) => !isPremiumTheme(opt.value) || hasLoadedPack(opt.value))
                .map((opt) => {
                const selected = seasonTheme === opt.value;
                const locked = isPremiumTheme(opt.value) && !entitlementHasTheme(entitlements, opt.value);
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`season-card season-tone-${opt.tone} ${selected ? "active" : ""} ${locked ? "is-locked" : ""}`}
                    onClick={() => (locked ? openStore() : handleSeasonChange(opt.value))}
                  >
                    <span className="season-card-glyph" aria-hidden="true">
                      {opt.value === "auto" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
                          <rect x="3" y="4" width="18" height="17" rx="3" />
                          <path d="M8 2v4M16 2v4M3 10h18" />
                          <circle cx="12" cy="15.5" r="1.5" fill="currentColor" stroke="none" />
                        </svg>
                      )}
                      {opt.value === "snow" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                          <path d="M12 2v20M4.9 6l14.2 12M19.1 6L4.9 18M9 4l3 3 3-3M9 20l3-3 3 3" />
                        </svg>
                      )}
                      {opt.value === "rain" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M5 19c2-7 8-12 14-14-1 7-6 13-14 14Z" fill="currentColor" fillOpacity="0.22" />
                          <path d="M5 19c4-4 8-8 14-14" />
                          <circle cx="16.5" cy="16.5" r="2" fill="currentColor" fillOpacity="0.4" />
                        </svg>
                      )}
                      {opt.value === "leaves" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 3l2.2 4.5 4.8-1-2 4.3 3.5 2.7-4.5 1.8.8 3.7-4.8-2.5L7.2 19l.8-3.7L3.5 13.5 7 10.8l-2-4.3 4.8 1z" fill="currentColor" fillOpacity="0.22" />
                          <path d="M12 15v6" />
                        </svg>
                      )}
                      {opt.value === "blossom" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6">
                          <circle cx="12" cy="7" r="3" fill="currentColor" fillOpacity="0.24" />
                          <circle cx="17" cy="11" r="3" fill="currentColor" fillOpacity="0.24" />
                          <circle cx="15" cy="17" r="3" fill="currentColor" fillOpacity="0.24" />
                          <circle cx="9" cy="17" r="3" fill="currentColor" fillOpacity="0.24" />
                          <circle cx="7" cy="11" r="3" fill="currentColor" fillOpacity="0.24" />
                          <circle cx="12" cy="12" r="2" fill="currentColor" />
                        </svg>
                      )}
                      {opt.value === "marble" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M5 19c2.4-6.8 8-11.6 14-13.4-1 6.6-6 12.4-14 13.4Z" fill="currentColor" fillOpacity="0.16" />
                          <path d="M5 19c4-4 8-8 14-13.4M9 15.4l3.4.3M12.5 11.6l3.2.2" />
                        </svg>
                      )}
                      {opt.value === "venom" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 3c3.6 2.2 5.4 5.2 5.4 8.6 0 4.2-2.4 7.1-5.4 8.4-3-1.3-5.4-4.2-5.4-8.4C6.6 8.2 8.4 5.2 12 3Z" fill="currentColor" fillOpacity="0.18" />
                          <path d="M12 6.5c2 1.4 3 3.2 3 5.3 0 2.5-1.3 4.3-3 5.2-1.7-.9-3-2.7-3-5.2 0-2.1 1-3.9 3-5.3Z" />
                        </svg>
                      )}
                      {opt.value === "gilded" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 2.6l1.5 4.2 4.2 1.5-4.2 1.5L12 14l-1.5-4.2L6.3 8.3l4.2-1.5z" fill="currentColor" fillOpacity="0.22" />
                          <path d="M18.4 13.5l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9z" fill="currentColor" fillOpacity="0.3" />
                          <circle cx="6.6" cy="17.2" r="1.1" fill="currentColor" />
                        </svg>
                      )}
                      {opt.value === "tentacle" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M4.5 5.5c4.4-.6 7 1.3 7.6 4.2.5 2.6-1.2 4.4-3 4.2-1.6-.2-2.3-1.6-1.6-2.6.6-.9 2-.8 2.3.2" />
                          <path d="M4.5 5.5c4.4-.6 7 1.3 7.6 4.2" opacity="0.35" />
                          <circle cx="7.6" cy="16.6" r=".9" fill="currentColor" stroke="none" />
                          <circle cx="11.4" cy="18.4" r=".9" fill="currentColor" stroke="none" />
                          <circle cx="15.4" cy="19.2" r=".9" fill="currentColor" stroke="none" />
                          <path d="M13.6 5.2c3.4.6 5.7 2.6 5.9 5.4" />
                        </svg>
                      )}
                      {opt.value === "bordeaux" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 3.2c3 3.2 5.2 6 5.2 9.1a5.2 5.2 0 0 1-10.4 0c0-3.1 2.2-5.9 5.2-9.1Z" fill="currentColor" fillOpacity="0.22" />
                          <path d="M9.4 12.6a2.6 2.6 0 0 0 1.8 3.1" opacity="0.65" />
                        </svg>
                      )}
                      {opt.value === "eclipse" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="12" cy="12" r="6.5" fill="currentColor" fillOpacity="0.18" />
                          <path d="M15.5 6.8a5.6 5.6 0 1 0 1.7 8.7 4.8 4.8 0 0 1-1.7-8.7Z" />
                        </svg>
                      )}
                      {opt.value === "helios" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="12" cy="12" r="4" fill="currentColor" fillOpacity="0.25" />
                          <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" />
                        </svg>
                      )}
                      {opt.value === "wave" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M3 15.5c2.2-5 6.5-8.5 11-7 2.5.8 3.5 3 2 4.5-1.2 1.2-3 .5-3-1" />
                          <path d="M3 18.5c4.5 1 9.5 1 18 0" opacity="0.7" />
                        </svg>
                      )}
                      {opt.value === "minecraft" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 2.5v2.5M9.5 5h5v2.5h-5z" />
                          <rect x="7" y="7.5" width="10" height="12" rx="1" fill="currentColor" fillOpacity="0.22" />
                          <rect x="9.5" y="10" width="5" height="7" fill="currentColor" fillOpacity="0.55" stroke="none" />
                          <path d="M7 19.5h10" />
                        </svg>
                      )}
                      {opt.value === "rdr" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <circle cx="12" cy="12" r="7" fill="currentColor" fillOpacity="0.14" />
                          <path d="M8 9c2.5 1.5 5.5-1.5 8 1M7 13c3.5-2 6.5 2 10-1M9 16.5c2-3 4-7 6-9.5M14.5 16.5c-2-2.5-3.5-6-5-9" />
                        </svg>
                      )}
                      {opt.value === "aurora" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M4 17c3-6 5-10 8-10s4 5 8-2" />
                          <path d="M4 13c2.5-4 4.5-7 7-7s3.5 3.5 7-2" opacity="0.55" />
                          <circle cx="17.5" cy="14.5" r="1.2" fill="currentColor" stroke="none" />
                        </svg>
                      )}
                      {opt.value === "christmas" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 3l4.5 6.5h-2.3L18 15h-3l2.2 3.5H6.8L9 15H6l3.8-5.5H7.5L12 3z" fill="currentColor" fillOpacity="0.22" />
                          <path d="M12 18.5V21" />
                        </svg>
                      )}
                      {opt.value === "arcane" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          {/* A laurel wreath, half open, with a gold star in the gap. */}
                          <path d="M7.4 5.6C5.2 7 4.1 9.4 4.1 12c0 4.4 3.5 8 7.9 8s7.9-3.6 7.9-8c0-2.6-1.1-5-3.3-6.4" opacity="0.75" />
                          <path d="M7.4 8.2c-1.7.8-2.8 2.3-3.1 4.1" opacity="0.45" />
                          <path d="M16.6 8.2c1.7.8 2.8 2.3 3.1 4.1" opacity="0.45" />
                          <path d="M6.5 6.4c1.6-.5 2.9.3 3.4 1.6M17.5 6.4c-1.6-.5-2.9.3-3.4 1.6" opacity="0.6" />
                          <path d="M12 9.6l.85 2.15 2.15.85-2.15.85L12 15.6l-.85-2.15L9 12.6l2.15-.85z" fill="currentColor" fillOpacity="0.35" />
                        </svg>
                      )}
                      {opt.value === "mosaic" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          {/* A rounded photo-tile grid with a little heart chip. */}
                          <rect x="3.2" y="3.4" width="8.2" height="10.2" rx="2.2" fill="currentColor" fillOpacity="0.22" />
                          <rect x="13.4" y="3.4" width="7.4" height="6.4" rx="2" />
                          <rect x="13.4" y="11.6" width="7.4" height="9" rx="2" fill="currentColor" fillOpacity="0.14" />
                          <rect x="3.2" y="15.4" width="8.2" height="5.2" rx="1.8" />
                          <path d="M7.3 8.1c-.5-.8-1.8-.45-1.5.5.25.8 1.5 1.65 1.5 1.65s1.25-.85 1.5-1.65c.3-.95-1-1.3-1.5-.5z" fill="currentColor" stroke="none" />
                        </svg>
                      )}
                      {opt.value === "onyx" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          {/* A faceted black gem with a gold glint. */}
                          <path d="M7.4 5.2 12 3.4l4.6 1.8 3 5.1L12 20.6 2.4 10.3z" fill="currentColor" fillOpacity="0.24" />
                          <path d="M2.4 10.3h19.2M7.4 5.2l2.4 5.1L12 20.6l2.2-10.3 2.4-5.1" opacity="0.7" />
                          <path d="M17.6 3.2l.5 1.4 1.4.5-1.4.5-.5 1.4-.5-1.4-1.4-.5 1.4-.5z" fill="currentColor" stroke="none" />
                        </svg>
                      )}
                      {opt.value === "blush" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          {/* A glossy heart with a pearl glint and a sparkle. */}
                          <path d="M12 19.6S5.2 15.4 5.2 10.4c0-2.2 1.7-3.8 3.6-3.8 1.4 0 2.5.8 3.2 1.9.7-1.1 1.8-1.9 3.2-1.9 1.9 0 3.6 1.6 3.6 3.8 0 5-6.8 9.2-6.8 9.2z" fill="currentColor" fillOpacity="0.24" />
                          <path d="M8.4 10.2c.3-1 1.1-1.6 2-1.6" opacity="0.8" />
                          <path d="M18.6 3.2l.45 1.3 1.3.45-1.3.45-.45 1.3-.45-1.3-1.3-.45 1.3-.45z" fill="currentColor" stroke="none" />
                        </svg>
                      )}
                      {opt.value === "lotus" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          {/* A lotus blossom floating on a ripple. */}
                          <path d="M12 4.2c1.6 1.9 2.4 3.9 2.4 5.8 0 1.6-.8 2.9-2.4 3.9-1.6-1-2.4-2.3-2.4-3.9 0-1.9.8-3.9 2.4-5.8z" fill="currentColor" fillOpacity="0.24" />
                          <path d="M9.6 5.8c1.9 1.4 3 3.1 3.3 5.1M14.4 5.8c-1.9 1.4-3 3.1-3.3 5.1" />
                          <path d="M6.4 8.6c1.7 1 2.9 2.4 3.6 4.2M17.6 8.6c-1.7 1-2.9 2.4-3.6 4.2" />
                          <path d="M4.2 15.6c2.6 1.2 5.2 1.8 7.8 1.8s5.2-.6 7.8-1.8" />
                          <path d="M7.4 18.6c1.6.7 3.1 1 4.6 1s3-.3 4.6-1" opacity="0.7" />
                        </svg>
                      )}
                      {opt.value === "maple" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          {/* Five-lobe maple leaf */}
                          <path d="M12 3.2 13.7 7l3.9-1.1-1.4 3.7 3.6 1.7-3.4 2 1 3.3-3.9-1.2-1.5 1.8-1.5-1.8-3.9 1.2 1-3.3-3.4-2 3.6-1.7-1.4-3.7L10.3 7z" fill="currentColor" fillOpacity="0.22" />
                          <path d="M12 16.8v4" />
                        </svg>
                      )}
                      {opt.value === "sakura" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          {/* Five-petal sakura blossom */}
                          <path d="M12 3.6c1.6 0 2.6 2.2 1.8 4.6-.5 1.3-1.2 2-1.8 2.4-.6-.4-1.3-1.1-1.8-2.4C9.4 5.8 10.4 3.6 12 3.6z" fill="currentColor" fillOpacity="0.24" />
                          <path d="M19.8 9.2c.5 1.5-1.2 3.2-3.7 3.1-1.3 0-2.2-.5-2.7-1 .2-.7.6-1.6 1.6-2.5 1.9-1.5 4.3-1.1 4.8.4z" fill="currentColor" fillOpacity="0.2" />
                          <path d="M16.9 18.6c-1.3 1-3.4 0-4.2-2.4-.4-1.2-.3-2.2 0-2.9.8-.1 1.7.1 2.9.7 2.1 1.2 2.6 3.6 1.3 4.6z" fill="currentColor" fillOpacity="0.2" />
                          <path d="M7.1 18.6c-1.3-1-.8-3.4 1.3-4.6 1.2-.6 2.1-.8 2.9-.7.3.7.4 1.7 0 2.9-.8 2.4-2.9 3.4-4.2 2.4z" fill="currentColor" fillOpacity="0.2" />
                          <path d="M4.2 9.2c.5-1.5 2.9-1.9 4.8-.4 1 .9 1.4 1.8 1.6 2.5-.5.5-1.4 1-2.7 1-2.5.1-4.2-1.6-3.7-3.1z" fill="currentColor" fillOpacity="0.2" />
                          <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
                        </svg>
                      )}
                      {opt.value === "off" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                          <circle cx="12" cy="12" r="8" />
                          <path d="m6.5 6.5 11 11" />
                        </svg>
                      )}
                      {opt.value === "gta6" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          {/* Vice City sunset: low sun, palm and sea lines. */}
                          <circle cx="13.4" cy="9.2" r="3.6" fill="currentColor" fillOpacity="0.28" />
                          <path d="M3.4 15.2h17.2" />
                          <path d="M7.2 18.4h13.4" opacity="0.55" />
                          <path d="M9.8 15.2c0-3.2-.6-5.4-2-6.8" />
                          <path d="M7.8 8.4c1.2-1.5 2.8-1.9 4.6-1.2M7.8 8.4c-.4-1.9.2-3.4 1.8-4.4M7.8 8.4c-1.6-.9-3.1-.9-4.6 0" />
                        </svg>
                      )}
                      {opt.value === "vice" && (
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          {/* Palm silhouettes behind a VI monogram. */}
                          <path d="M5.2 14.6c0-2.4.5-4.2 1.6-5.4" />
                          <path d="M6.8 9.2c-1-1.2-2.2-1.6-3.6-1.1M6.8 9.2c.3-1.5-.2-2.8-1.4-3.6M6.8 9.2c1.2-.8 2.4-.9 3.6-.2" opacity="0.8" />
                          <path d="M18.6 15.4c0-1.8-.3-3.1-1-4" />
                          <path d="M17.6 11.4c.8-.9 1.8-1.2 3-.8M17.6 11.4c-.2-1.2.2-2.2 1.1-2.9" opacity="0.8" />
                          <path d="M9.2 6.6 10.6 16M14.8 6.6l-1.4 9.4" />
                          <path d="M8.4 6.6h7.2" />
                        </svg>
                      )}
                    </span>
                    <span className="season-card-label">{opt.label}</span>
                    {locked && (
                      <span className="season-card-badge">
                        <Lock size={10} strokeWidth={2.2} />
                        {t("store.card.locked")}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {(packMissing || petsPackMissing) && (
              <div className="season-locked-note" title={getPackSyncError() ?? undefined}>
                <Sparkles size={13} strokeWidth={2} />
                <span>{t("appearance.season.packMissing")}</span>
                <button type="button" disabled={packRetrying} onClick={() => void handleRetryPack()}>
                  {packRetrying ? t("appearance.season.packRetrying") : t("appearance.season.packRetry")}
                </button>
              </div>
            )}
            {selectedLocked && (
              <div className="season-locked-note">
                <Lock size={13} strokeWidth={2} />
                <span>{t("store.locked.hint")}</span>
                <button type="button" onClick={openStore}>
                  {t("store.locked.open")}
                </button>
              </div>
            )}
            <SettingRow
              icon={Sparkles}
              label={t("appearance.launchPreview")}
              desc={t("appearance.launchPreview.desc")}
            >
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={launchThemePreview}
                  onChange={toggleLaunchThemePreview}
                />
                <span className="slider"></span>
              </label>
            </SettingRow>
            {seasonTheme !== "off" && (
              <>
                <SettingRow
                  icon={Zap}
                  label={t("appearance.fpsBoost")}
                  desc={t("appearance.fpsBoost.desc")}
                  divider={false}
                >
                  <label className="toggle-switch">
                    <input
                      type="checkbox"
                      checked={fpsThrottled ?? false}
                      onChange={toggleFpsThrottled}
                    />
                    <span className="slider"></span>
                  </label>
                </SettingRow>

                <SettingRow
                  icon={Music}
                  label={t("appearance.audioReactive")}
                  desc={audioReactiveOwned ? t("appearance.audioReactive.desc") : t("appearance.audioReactive.locked")}
                  divider={false}
                >
                  {audioReactiveOwned ? (
                    <label className="toggle-switch">
                      <input
                        type="checkbox"
                        checked={audioReactive}
                        onChange={toggleAudioReactive}
                      />
                      <span className="slider"></span>
                    </label>
                  ) : (
                    <button
                      type="button"
                      className="boost-plus-locked"
                      onClick={() => void emit("settings-navigate", "store")}
                    >
                      <Lock size={12} strokeWidth={2.1} />
                      {t("appearance.audioReactive.open")}
                    </button>
                  )}
                </SettingRow>

                {(seasonTheme === "snow" || seasonTheme === "auto") && (
                  <SettingRow
                    icon={Snowflake}
                    label={t("appearance.frostSpread")}
                    desc={t("appearance.frostSpread.desc")}
                    divider={false}
                  >
                    <label className="toggle-switch">
                      <input
                        type="checkbox"
                        checked={frostSpreadEnabled}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setFrostSpreadEnabled(next);
                          savePetSetting(FROST_SPREAD_SETTING, String(next));
                        }}
                      />
                      <span className="slider"></span>
                    </label>
                  </SettingRow>
                )}

                <div className="pet-customizer-block">
                  <SettingRow
                    icon={Sparkles}
                    label={t("appearance.pet.title")}
                    desc={t("appearance.pet.desc")}
                    divider={false}
                  >
                    <label className="toggle-switch">
                      <input
                        type="checkbox"
                        checked={petEnabled}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setPetEnabled(next);
                          savePetSetting(PET_ENABLED_SETTING, String(next));
                        }}
                      />
                      <span className="slider"></span>
                    </label>
                  </SettingRow>

                  {!entitlements.pets && (
                    <div className="pet-locked-note">
                      <span>{t("appearance.pet.locked")}</span>
                      <button
                        type="button"
                        className="pet-pill"
                        onClick={() => void emit("settings-navigate", "store")}
                      >
                        {t("appearance.pet.openStore")}
                      </button>
                    </div>
                  )}

                  {petEnabled && (
                    <div className="pet-customizer-controls">
                      <div className="pet-control-group">
                        <span className="pet-control-label">{t("appearance.pet.surface")}</span>
                        <div className="pet-option-pills">
                          {(["both", "dock", "notch"] as const).map((mode) => (
                            <button
                              key={mode}
                              type="button"
                              className={`pet-pill ${petSurface === mode ? "active" : ""}`}
                              onClick={() => {
                                setPetSurface(mode);
                                savePetSetting(PET_SURFACE_SETTING, mode);
                              }}
                            >
                              {t(`appearance.pet.surface.${mode}`)}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="pet-control-group">
                        <span className="pet-control-label">{t("appearance.pet.name")}</span>
                        <input
                          type="text"
                          className="pet-name-input"
                          maxLength={24}
                          placeholder={t("appearance.pet.namePlaceholder")}
                          value={petName}
                          onChange={(e) => {
                            const next = e.target.value;
                            setPetName(next);
                            savePetSetting(PET_NAME_SETTING, next.trim());
                          }}
                          style={{
                            width: "100%",
                            maxWidth: 240,
                            padding: "6px 10px",
                            borderRadius: 8,
                            border: "1px solid var(--border-subtle, rgba(255,255,255,0.12))",
                            background: "rgba(255,255,255,0.05)",
                            color: "inherit",
                            fontSize: 12.5,
                            outline: "none",
                          }}
                        />
                      </div>

                      <div className="pet-control-group">
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                          <span className="pet-control-label">
                            {t("appearance.pet.happiness")}: %{petHappiness}
                          </span>
                          <span style={{ fontSize: 11, fontWeight: 600, opacity: 0.85 }}>
                            {t(`appearance.pet.mood.${petMoodTier(petHappiness)}`)} · {t(`appearance.pet.bondTier.${petBondTier(petFriendship.loves)}`)}
                          </span>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <div
                            style={{
                              flex: 1,
                              minWidth: 110,
                              maxWidth: 160,
                              height: 6,
                              borderRadius: 999,
                              background: "rgba(255,255,255,0.1)",
                              overflow: "hidden",
                            }}
                          >
                            <div
                              style={{
                                width: `${petHappiness}%`,
                                height: "100%",
                                borderRadius: 999,
                                background: petHappiness >= 80
                                  ? "linear-gradient(90deg, #ff5d8f, #ffd166)"
                                  : petHappiness >= 45
                                  ? "linear-gradient(90deg, #ff6b9d, #ffb3c6)"
                                  : "linear-gradient(90deg, #8b9bb4, #b8c4d8)",
                                transition: "width 0.25s ease",
                              }}
                            />
                          </div>
                          <button
                            type="button"
                            className="pet-pill active"
                            onClick={() => {
                              const nextH = addHappiness(6);
                              const nextF = recordPetLove();
                              setPetHappiness(nextH);
                              setPetFriendship(nextF);
                              broadcastPetState(nextH, nextF);
                              void emit(PET_TREAT_EVENT, true).catch(() => {});
                            }}
                          >
                            {t("appearance.pet.treat")}
                          </button>
                          <button
                            type="button"
                            className="pet-pill"
                            onClick={() => {
                              const nextH = addHappiness(4);
                              const nextF = recordPetLove();
                              setPetHappiness(nextH);
                              setPetFriendship(nextF);
                              broadcastPetState(nextH, nextF);
                              void emit(PET_PLAY_EVENT, true).catch(() => {});
                            }}
                          >
                            {t("appearance.pet.play")}
                          </button>
                          <button
                            type="button"
                            className="pet-pill"
                            onClick={() => {
                              void emit("nuvoraos-pet-sleep-now", true);
                            }}
                          >
                            {t("appearance.pet.nap")}
                          </button>
                        </div>
                        <span style={{ fontSize: 11, opacity: 0.65, marginTop: 4 }}>
                          {t("appearance.pet.bond", { days: petFriendship.days, loves: petFriendship.loves })}
                        </span>
                      </div>

                      <div className="pet-control-group" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                          <span className="pet-control-label">{t("appearance.pet.perch")}</span>
                          <span style={{ fontSize: 11, opacity: 0.65 }}>{t("appearance.pet.perchDesc")}</span>
                        </div>
                        <label className="toggle-switch">
                          <input
                            type="checkbox"
                            checked={petPerch}
                            onChange={(e) => {
                              const next = e.target.checked;
                              setPetPerch(next);
                              savePetSetting(PET_PERCH_SETTING, String(next));
                            }}
                          />
                          <span className="slider"></span>
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
            <div className="setting-divider" />
          </div>
        )}

        <SettingRow
          icon={Eye}
          label={t("appearance.mascotEyes")}
          desc={t("appearance.mascotEyes.desc")}
          stacked
        >
          <div className="mascot-eyes-picker-card">
            <div className="mascot-eyes-picker-top">
              <button
                type="button"
                className={`mascot-eyes-notch-preview${notchEyesEnabled ? "" : " is-off"}`}
                onClick={triggerEyePreview}
                title={t("appearance.mascotEyes.previewHint")}
              >
                <NotchMascotEyes
                  key={eyePreviewKey}
                  variant={eyePreviewVariant}
                  color={notchEyeColor}
                  width={68}
                  height={22}
                  forceDarkSurface
                />
                <span className="mascot-eyes-preview-hint">{t("appearance.mascotEyes.previewHint")}</span>
              </button>
              <label className="toggle-switch" title={t("appearance.mascotEyes")}>
                <input
                  type="checkbox"
                  checked={notchEyesEnabled}
                  onChange={toggleNotchEyes}
                />
                <span className="slider"></span>
              </label>
            </div>
            <div className={`mascot-eyes-picker-controls${notchEyesEnabled ? "" : " is-off"}`}>
              <div className="mascot-eyes-swatches" role="radiogroup" aria-label={t("appearance.mascotEyes")}>
                {NOTCH_EYE_COLOR_PRESETS.map((preset) => {
                  const active = notchEyeColor.toLowerCase() === preset.hex.toLowerCase();
                  const label = t(preset.labelKey);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`mascot-eyes-swatch${active ? " active" : ""}`}
                      style={{ background: preset.hex }}
                      onClick={() => handleNotchEyeColorChange(preset.hex)}
                      title={label}
                      aria-label={label}
                    />
                  );
                })}
                <label className="mascot-eyes-custom-btn" title={t("appearance.mascotEyes.custom")}>
                  <input
                    type="color"
                    value={notchEyeColor}
                    onChange={(e) => handleNotchEyeColorChange(e.target.value)}
                  />
                  <span className="mascot-eyes-custom-dot" style={{ background: notchEyeColor }} />
                  <span>{notchEyeColor.toUpperCase()}</span>
                </label>
              </div>
              {notchEyeColor.toLowerCase() !== DEFAULT_NOTCH_EYE_COLOR && (
                <button
                  type="button"
                  className="mascot-eyes-reset-btn"
                  onClick={() => handleNotchEyeColorChange(DEFAULT_NOTCH_EYE_COLOR)}
                  title={t("appearance.mascotEyes.reset")}
                >
                  <RotateCcw size={12} />
                  <span>{t("appearance.mascotEyes.reset")}</span>
                </button>
              )}
            </div>
          </div>
        </SettingRow>

        <SettingRow icon={SwatchBook} label={t("appearance.presets")} desc={t("appearance.presets.desc")}>
          <div className="preset-swatches">
            {THEME_PRESETS.map((preset) => {
              const name = t(`appearance.preset.${preset.name.toLowerCase()}`);
              return (
                <button
                  key={preset.name}
                  type="button"
                  className={`preset-swatch${isActivePreset(preset) ? " active" : ""}`}
                  style={{ background: presetBackground(preset) }}
                  onClick={() => applyThemePreset(preset)}
                  title={name}
                  aria-label={name}
                >
                  <span style={{ background: preset.accent }} />
                </button>
              );
            })}
          </div>
        </SettingRow>

        {!legacyMode && (
          <SettingRow
            icon={Highlighter}
            label={t("appearance.accent")}
            desc={isMaterial ? t("appearance.accent.descMaterial") : t("appearance.accent.desc")}
          >
            <Dropdown
              value={isMaterial && themeAccent === "mono" ? "system" : themeAccent}
              onChange={handleAccentChange}
              options={[
                ...(isMaterial ? [] : [{ value: "mono", label: t("appearance.accent.mono") }]),
                { value: "system", label: t("appearance.accent.system") },
                { value: "custom", label: t("appearance.accent.custom") },
              ]}
            />
          </SettingRow>
        )}

        {!legacyMode && themeAccent === "custom" && (
          <SettingRow icon={Droplet} label={t("appearance.accentColor")} desc={t("appearance.accentColor.desc")}>
            <div className="color-picker-row">
              <input
                type="color"
                value={themeAccentColor}
                onChange={(e) => handleAccentColorChange(e.target.value)}
                className="color-picker-input"
              />
              <span className="color-picker-label">{themeAccentColor.toUpperCase()}</span>
            </div>
          </SettingRow>
        )}

        {showCustomColor && (
          <SettingRow icon={Droplet} label={t("appearance.color")} desc={t("appearance.color.desc")}>
            <div className="color-picker-row">
              <input
                type="color"
                value={themeColor}
                onChange={(e) => handleThemeColorChange(e.target.value)}
                className="color-picker-input"
              />
              <span className="color-picker-label">{themeColor.toUpperCase()}</span>
            </div>
          </SettingRow>
        )}

        <SettingRow
          icon={Contrast}
          label={t("appearance.opacity")}
          desc={t("appearance.opacity.desc", { percent: Math.round(themeOpacity * 100) })}
          divider={showAdvancedSliders}
        >
          <input
            type="range"
            min="0.1"
            max="1.0"
            step="0.05"
            value={themeOpacity}
            onChange={(e) => handleOpacityChange(parseFloat(e.target.value))}
            className="settings-slider"
          />
        </SettingRow>

        {showAdvancedSliders && (
          <>
            <SettingRow
              icon={Droplets}
              label={t("appearance.saturation")}
              desc={t("appearance.saturation.desc", { percent: Math.round(themeSaturation * 100) })}
            >
              <input
                type="range"
                min="0.0"
                max="1.0"
                step="0.02"
                value={themeSaturation}
                onChange={(e) => handleSaturationChange(parseFloat(e.target.value))}
                className="settings-slider"
              />
            </SettingRow>

            <SettingRow
              icon={Sun}
              label={t("appearance.brightness")}
              desc={t("appearance.brightness.desc", { percent: Math.round(themeBrightness * 100) })}
              divider={false}
            >
              <input
                type="range"
                min="0.0"
                max="1.0"
                step="0.02"
                value={themeBrightness}
                onChange={(e) => handleBrightnessChange(parseFloat(e.target.value))}
                className="settings-slider"
              />
            </SettingRow>
          </>
        )}
      </SettingSection>

      <SettingSection
        id="appearance-fonts"
        title={
          <>
            {t("appearance.fonts")} <span className="new-badge">{t("badge.new")}</span>
          </>
        }
        defaultOpen
      >
        <SettingRow
          icon={Type}
          label={t("appearance.fonts")}
          desc={t("appearance.fonts.desc")}
          divider={false}
        />
        <div className="font-grid" role="radiogroup" aria-label={t("appearance.fonts")}>
          {UI_FONTS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={uiFont === option.value}
              className={`font-tile${uiFont === option.value ? " active" : ""}`}
              onClick={() => changeUiFont(uiFont === option.value ? "modern" : option.value)}
            >
              <span className="font-tile-sample" style={{ fontFamily: option.stack }}>
                Aa
              </span>
              <span className="font-tile-name">{t(option.labelKey)}</span>
              {option.value === "gta" && <span className="font-tile-flag">GTA VI</span>}
            </button>
          ))}
        </div>
      </SettingSection>

      <SettingSection id="appearance-display" title={t("appearance.display.group")}>
        <SettingRow icon={Square} label={t("appearance.corners")} desc={t("appearance.corners.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={cornersEnabled} onChange={toggleCorners} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow
          icon={Maximize2}
          label={t("appearance.scale")}
          desc={t("appearance.scale.desc", { percent: Math.round(scale * 100) })}
          divider={false}
        >
          <div className="scale-button-container">
            <button
              onClick={() => handleScaleChange(Math.max(0.8, parseFloat((scale - 0.1).toFixed(1))))}
              disabled={scale <= 0.8}
              className="scale-adjust-btn"
              title={t("appearance.scale.decrease")}
            >
              —
            </button>
            <span className="scale-display-value">{Math.round(scale * 100)}%</span>
            <button
              onClick={() => handleScaleChange(Math.min(1.3, parseFloat((scale + 0.1).toFixed(1))))}
              disabled={scale >= 1.3}
              className="scale-adjust-btn"
              title={t("appearance.scale.increase")}
            >
              +
            </button>
          </div>
        </SettingRow>
      </SettingSection>
    </>
  );
}
