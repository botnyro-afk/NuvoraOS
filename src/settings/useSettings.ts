import { useState, useEffect, useCallback } from "react";
import { parseCcLayout, parsePanelOrder, type CcLayout, type PanelId } from "../panelOrder";
import { invoke } from "@tauri-apps/api/core";
import { listen, emit } from "@tauri-apps/api/event";
import { enable, disable, isEnabled } from "@tauri-apps/plugin-autostart";
import { getVersion } from "@tauri-apps/api/app";
import type { UpdateCheckResult } from "../updater";
import { useSettingsSync } from "../hooks/useSettingsSync";
import { hexToHsl, DEFAULT_ACCENT_COLOR, STYLE_OPACITY, type ThemePreset } from "../theme";
import { DEFAULT_DUAL_CLOCK_ZONE } from "../dualClock";
import {
  NOTCH_EYE_COLOR_KEY,
  normalizeNotchEyeColor,
} from "../components/NotchMascotEyes";
import type { WidgetConfig, MonitorInfo, MonitorMode } from "./types";
import { parseWidgetConfig } from "../widgetCatalog";
import { hydrateStorageFromSettings } from "../storage";
import { entitlementHasAudioReactive, getEntitlements } from "../store/entitlements";

function saveSetting(key: string, value: string) {
  localStorage.setItem(key, value);
  invoke("save_setting", { key, value }).catch(console.error);
}

function readBool(val: string | null): boolean {
  return val === "true";
}

/** JSON string list reader: a corrupt value is treated as an empty list. */
function readStringList(val: string | null): string[] {
  if (!val) return [];
  try {
    const parsed = JSON.parse(val) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** Numeric setting reader that never yields NaN: an empty field or a corrupt
 * value falls back to the default instead of poisoning a slider (NaN opacity
 * and zoom produce invalid CSS and blank the surface). */
function readNumber(val: string | null, fallback: number): number {
  const parsed = parseFloat(val ?? "");
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * `nuvoraos-notch-mode` / `nuvoraos-dock-mode` is a closed set. An empty or unknown
 * value (an older settings file, a hand edit) must fall back to the default so
 * the dropdown shows a real state instead of looking blank — the backend does
 * the same normalisation before it decides whether to register the appbar.
 */
function normalizeMode(val: string | null, fallback: "fixed" | "smart" = "fixed"): string {
  if (val === "smart" || val === "auto-hide") return "smart";
  if (val === "peek") return "peek";
  if (val === "fixed") return "fixed";
  return fallback;
}

function parseDrives(val: string | null): string[] {
  try {
    const parsed = JSON.parse(val ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((d): d is string => typeof d === "string") : [];
  } catch {
    return [];
  }
}

export type DockMenuShortcut = { id: string; label: string; path: string };

function parseStringList(val: string | null): string[] {
  try {
    const parsed = JSON.parse(val ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((d): d is string => typeof d === "string") : [];
  } catch {
    return [];
  }
}

function parseMenuShortcuts(val: string | null): DockMenuShortcut[] {
  try {
    const parsed = JSON.parse(val ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (d): d is DockMenuShortcut =>
        d && typeof d.id === "string" && typeof d.label === "string" && typeof d.path === "string"
    );
  } catch {
    return [];
  }
}

export function useSettings() {
  const [autostart, setAutostart] = useState(false);
  const [weatherEnabled, setWeatherEnabled] = useState(true);
  const [calendarEnabled, setCalendarEnabled] = useState(true);
  const [timerEnabled, setTimerEnabled] = useState(true);
  const [timerSoundEnabled, setTimerSoundEnabled] = useState(true);
  const [notchTimerProgress, setNotchTimerProgress] = useState(
    () => localStorage.getItem("nuvoraos-notch-timer-progress") !== "false"
  );
  const [stopwatchEnabled, setStopwatchEnabled] = useState(true);
  const [dualClockEnabled, setDualClockEnabled] = useState(
    () => localStorage.getItem("nuvoraos-dual-clock-enabled") === "true"
  );
  const [dualClockZone, setDualClockZone] = useState(
    () => localStorage.getItem("nuvoraos-dual-clock-zone") || DEFAULT_DUAL_CLOCK_ZONE
  );
  const [dualClockLabel, setDualClockLabel] = useState(
    () => localStorage.getItem("nuvoraos-dual-clock-label") || DEFAULT_DUAL_CLOCK_ZONE
  );
  const [musicModeEnabled, setMusicModeEnabled] = useState(true);
  const [musicCompactNotch, setMusicCompactNotch] = useState(true);
  const [agentApi, setAgentApi] = useState(() => localStorage.getItem("nuvoraos-agent-api") === "true");
  const [notchScrollVolume, setNotchScrollVolume] = useState(
    () => localStorage.getItem("nuvoraos-notch-scroll-volume") === "true"
  );
  const [rememberMode, setRememberMode] = useState(
    () => localStorage.getItem("nuvoraos-notch-remember-mode") === "true"
  );
  const [shelfPersist, setShelfPersist] = useState(
    () => localStorage.getItem("nuvoraos-shelf-persist") === "true"
  );
  const [volumeOverlayEnabled, setVolumeOverlayEnabled] = useState(true);
  const [volumeEdgeEnabled, setVolumeEdgeEnabled] = useState(
    () => localStorage.getItem("nuvoraos-volume-edge-enabled") !== "false"
  );
  const [brightnessOverlayEnabled, setBrightnessOverlayEnabled] = useState(
    () => localStorage.getItem("nuvoraos-brightness-overlay-enabled") !== "false"
  );
  const [brightnessEdgeEnabled, setBrightnessEdgeEnabled] = useState(
    () => localStorage.getItem("nuvoraos-brightness-edge-enabled") !== "false"
  );
  const [mediaAmbienceEnabled, setMediaAmbienceEnabled] = useState(true);
  const [mediaCompactGlowEnabled, setMediaCompactGlowEnabled] = useState(true);
  const [mediaArtworkThemeEnabled, setMediaArtworkThemeEnabled] = useState(
    () => localStorage.getItem("nuvoraos-media-artwork-theme") === "true"
  );
  const [mediaLayout, setMediaLayout] = useState<"classic" | "compact">(
    () => (localStorage.getItem("nuvoraos-media-layout") as "classic" | "compact") || "classic"
  );
  const [cornersEnabled, setCornersEnabled] = useState(
    () => localStorage.getItem("nuvoraos-corners-enabled") === "true"
  );
  const [showUpdateIndicator, setShowUpdateIndicator] = useState(
    () => localStorage.getItem("nuvoraos-show-update-indicator") !== "false"
  );
  const [timeFormat24h, setTimeFormat24h] = useState(
    () => localStorage.getItem("nuvoraos-time-format-24h") !== "false"
  );
  const [clockSeconds, setClockSeconds] = useState(
    () => localStorage.getItem("nuvoraos-clock-seconds") === "true"
  );
  const [lowFx, setLowFx] = useState(
    () => localStorage.getItem("nuvoraos-low-fx") === "true"
  );
  const [legacyMode, setLegacyMode] = useState(
    () => localStorage.getItem("nuvoraos-legacy-mode") === "true"
  );
  const [ramSaver, setRamSaver] = useState(
    () => localStorage.getItem("nuvoraos-ram-saver") !== "false"
  );
  const [ramUltra, setRamUltra] = useState(
    () => localStorage.getItem("nuvoraos-ram-ultra") === "true"
  );
  const [autoPerf, setAutoPerf] = useState(
    () => localStorage.getItem("nuvoraos-auto-perf") !== "false"
  );
  const [gameBoost, setGameBoost] = useState(
    () => localStorage.getItem("nuvoraos-game-boost") !== "false"
  );
  const [fpsBoost, setFpsBoost] = useState(
    () => localStorage.getItem("nuvoraos-fps-boost") !== "false"
  );
  // NuvoraOS Boost+: the lifetime-owner tier. Off by default, and gated at the
  // backend as well, so flipping the key by hand in settings.json still gets
  // ignored for anyone without a licence.
  const [boostPlus, setBoostPlus] = useState(
    () => localStorage.getItem("nuvoraos-boost-plus") === "true"
  );
  const [audioReactive, setAudioReactive] = useState(
    () => localStorage.getItem("nuvoraos-audio-reactive") === "true"
  );
  const [fpsThrottled, setFpsThrottled] = useState(
    () => localStorage.getItem("nuvoraos-fps-boost-throttled") === "true"
  );
  const [launchThemePreview, setLaunchThemePreview] = useState(
    () => localStorage.getItem("nuvoraos-launch-preview-enabled") === "true"
  );
  const [tempUnitFahrenheit, setTempUnitFahrenheit] = useState(false);
  const [cityName, setCityName] = useState("");
  const [cityQuery, setCityQuery] = useState("");
  const [citySearchResults, setCitySearchResults] = useState<
    Array<{ name: string; country: string; latitude: number; longitude: number }>
  >([]);
  const [showCityDropdown, setShowCityDropdown] = useState(false);
  const [statusWidgets, setStatusWidgets] = useState<WidgetConfig>({
    left: ["weather"],
    right: ["battery"],
  });
  const [dockEnabled, setDockEnabled] = useState(true);
  const [dockPreviewEnabled, setDockPreviewEnabled] = useState(true);
  const [dockAttentionEnabled, setDockAttentionEnabled] = useState(true);
  const [dockSearchEnabled, setDockSearchEnabled] = useState(true);
  // NuvoraOS's own launcher is the default; the provider rows below only apply
  // when it is switched off.
  const [dockSearchNative, setDockSearchNative] = useState(
    () => localStorage.getItem("nuvoraos-dock-search-native") !== "false"
  );
  const [dockSearchProvider, setDockSearchProvider] = useState(
    () => localStorage.getItem("nuvoraos-dock-search-provider") || "windows"
  );
  const [dockSearchShortcut, setDockSearchShortcut] = useState(
    () => localStorage.getItem("nuvoraos-dock-search-shortcut") || ""
  );
  const [dockCalendarEnabled, setDockCalendarEnabled] = useState(true);
  const [dockTray, setDockTray] = useState(
    () => localStorage.getItem("nuvoraos-dock-tray-enabled") !== "false"
  );
  const [dockShowDesktop, setDockShowDesktop] = useState(
    () => localStorage.getItem("nuvoraos-dock-show-desktop-corner") === "true"
  );
  const [mediaSkin, setMediaSkin] = useState<"cover" | "vinyl" | "cassette">(
    () => (localStorage.getItem("nuvoraos-media-skin") as "cover" | "vinyl" | "cassette") || "cover"
  );
  const [notchNotifications, setNotchNotifications] = useState(
    () => localStorage.getItem("nuvoraos-notch-notifications") !== "false"
  );
  const [notchNotificationsPrivate, setNotchNotificationsPrivate] = useState(
    () => localStorage.getItem("nuvoraos-notch-notifications-private") === "true"
  );
  // Per-app switches for the notification centre: `known` is every app that
  // has sent a notification, `muted` is the ones the user turned off.
  const [notifKnownApps, setNotifKnownApps] = useState<string[]>(() =>
    readStringList(localStorage.getItem("nuvoraos-notif-known-apps"))
  );
  const [notifMutedApps, setNotifMutedApps] = useState<string[]>(() =>
    readStringList(localStorage.getItem("nuvoraos-notif-muted-apps"))
  );
  const [notchEyesEnabled, setNotchEyesEnabled] = useState(
    () => localStorage.getItem("nuvoraos-notch-eyes") !== "false"
  );
  const [notchEyeColor, setNotchEyeColor] = useState(
    () => normalizeNotchEyeColor(localStorage.getItem(NOTCH_EYE_COLOR_KEY))
  );
  const [panelControlCenter, setPanelControlCenter] = useState(
    () => localStorage.getItem("nuvoraos-panel-control-center-enabled") !== "false"
  );
  const [panelOrder, setPanelOrder] = useState<PanelId[] | null>(
    () => parsePanelOrder(localStorage.getItem("nuvoraos-panel-order"))
  );
  const [ccLayout, setCcLayout] = useState<CcLayout>(
    () => parseCcLayout(localStorage.getItem("nuvoraos-cc-layout"))
  );
  const [panelShelf, setPanelShelf] = useState(
    () => localStorage.getItem("nuvoraos-panel-shelf-enabled") !== "false"
  );
  const [dockNotepad, setDockNotepad] = useState(
    () => localStorage.getItem("nuvoraos-dock-notepad-enabled") !== "false"
  );
  const [dockTaskView, setDockTaskView] = useState(
    () => localStorage.getItem("nuvoraos-dock-taskview-enabled") === "true"
  );
  const [dockRecycle, setDockRecycle] = useState(
    () => localStorage.getItem("nuvoraos-dock-recycle-enabled") === "true"
  );
  const [dockDrives, setDockDrives] = useState<string[]>(() => parseDrives(localStorage.getItem("nuvoraos-dock-drives")));
  const [dockMenuHidden, setDockMenuHidden] = useState<string[]>(
    () => parseStringList(localStorage.getItem("nuvoraos-dock-menu-hidden"))
  );
  const [dockMenuShortcuts, setDockMenuShortcuts] = useState<DockMenuShortcut[]>(
    () => parseMenuShortcuts(localStorage.getItem("nuvoraos-dock-menu-shortcuts"))
  );
  const [dockMenuNative, setDockMenuNative] = useState(
    () => localStorage.getItem("nuvoraos-dock-menu-native") === "true"
  );
  const [dockIconOnly, setDockIconOnly] = useState(
    () => localStorage.getItem("nuvoraos-dock-icon-only") === "true"
  );
  const [startIcon, setStartIcon] = useState(
    () => localStorage.getItem("nuvoraos-start-icon") || "default"
  );
  const [dockAdaptive, setDockAdaptive] = useState(
    () => localStorage.getItem("nuvoraos-dock-adaptive") === "true"
  );
  const [dockDesktopPersist, setDockDesktopPersist] = useState(
    () => localStorage.getItem("nuvoraos-dock-desktop-persist") !== "false"
  );
  const [notchPosition, setNotchPosition] = useState(
    () => localStorage.getItem("nuvoraos-notch-position") || "top"
  );
  const [dockWinNumberEnabled, setDockWinNumberEnabled] = useState(
    () => localStorage.getItem("nuvoraos-dock-win-number-enabled") !== "false"
  );
  const [dockMixedReorder, setDockMixedReorder] = useState(
    () => localStorage.getItem("nuvoraos-dock-mixed-reorder") === "true"
  );
  const [dockMode, setDockMode] = useState(() => {
    const raw = localStorage.getItem("nuvoraos-dock-mode") || "smart";
    return raw === "auto-hide" ? "smart" : raw;
  });
  const [notchMode, setNotchMode] = useState("fixed");
  const [dockMonitorMode, setDockMonitorMode] = useState<MonitorMode>(
    () => (localStorage.getItem("nuvoraos-dock-monitor-mode") as MonitorMode) || "primary"
  );
  const [dockMonitorId, setDockMonitorId] = useState(
    () => localStorage.getItem("nuvoraos-dock-monitor-id") || ""
  );
  const [notchMonitorMode, setNotchMonitorMode] = useState<MonitorMode>(
    () => (localStorage.getItem("nuvoraos-notch-monitor-mode") as MonitorMode) || "primary"
  );
  const [notchMonitorId, setNotchMonitorId] = useState(
    () => localStorage.getItem("nuvoraos-notch-monitor-id") || ""
  );
  const [dockModeByMonitor, setDockModeByMonitor] = useState<Record<string, string>>({});
  const [notchModeByMonitor, setNotchModeByMonitor] = useState<Record<string, string>>({});
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [lowBatteryThreshold, setLowBatteryThreshold] = useState(20);
  const [hasBattery, setHasBattery] = useState(() => localStorage.getItem("nuvoraos-has-battery") !== "false");
  const [updateStatus, setUpdateStatus] = useState<
    "idle" | "checking" | "available" | "uptodate" | "error" | "downloading" | "installing"
  >("idle");
  const [updateVersion, setUpdateVersion] = useState("");
  const [appVersion, setAppVersion] = useState("");
  const [autoUpdate, setAutoUpdate] = useState(
    () => localStorage.getItem("nuvoraos-auto-update") !== "false"
  );
  const [prereleaseChannel, setPrereleaseChannel] = useState(
    () => localStorage.getItem("nuvoraos-update-channel") === "prerelease"
  );
  const [scale, setScale] = useState(() =>
    readNumber(localStorage.getItem("nuvoraos-scale"), 1.0)
  );
  const [themeMode, setThemeMode] = useState(
    () => localStorage.getItem("nuvoraos-theme-mode") || "dark"
  );
  const [themeColor, setThemeColor] = useState(
    () => localStorage.getItem("nuvoraos-theme-color") || "#007aff"
  );
  const [themeOpacity, setThemeOpacity] = useState(() =>
    readNumber(localStorage.getItem("nuvoraos-theme-opacity"), 0.6)
  );
  const [themeSaturation, setThemeSaturation] = useState(() =>
    readNumber(localStorage.getItem("nuvoraos-theme-saturation"), 0.5)
  );
  const [themeBrightness, setThemeBrightness] = useState(() =>
    readNumber(localStorage.getItem("nuvoraos-theme-brightness"), 0.15)
  );
  const [themeStyle, setThemeStyle] = useState(() => localStorage.getItem("nuvoraos-theme-style") || "liquid");
  const [themeAccent, setThemeAccent] = useState(() => localStorage.getItem("nuvoraos-theme-accent") || "mono");
  const [themeAccentColor, setThemeAccentColor] = useState(
    () => localStorage.getItem("nuvoraos-theme-accent-color") || DEFAULT_ACCENT_COLOR
  );
  const [exportStatus, setExportStatus] = useState<"idle" | "exporting" | "success" | "error">("idle");
  const [importStatus, setImportStatus] = useState<"idle" | "importing" | "success" | "error">("idle");
  const [resetStatus, setResetStatus] = useState<"idle" | "confirm" | "resetting">("idle");
  const [uninstallStatus, setUninstallStatus] = useState<"idle" | "confirm" | "uninstalling" | "error">("idle");
  const [uninstallError, setUninstallError] = useState("");

  // ── Load all settings from backend + localStorage ──
  const loadAllSettings = useCallback(async () => {
    try {
      const settings: Record<string, string> = await invoke("load_settings");
      hydrateStorageFromSettings(settings);
      const getVal = (key: string) => {
        const val = settings[key];
        if (val !== undefined && val !== null) return String(val);
        return localStorage.getItem(key);
      };

      const apply = <T>(val: string | null, setter: (v: T) => void, transform: (v: string) => T) => {
        if (val !== null) setter(transform(val));
      };

      apply(getVal("nuvoraos-weather-enabled"), setWeatherEnabled, readBool);
      apply(getVal("nuvoraos-calendar-enabled"), setCalendarEnabled, readBool);
      apply(getVal("nuvoraos-timer-enabled") ?? getVal("nuvoraos-calendar-enabled"), setTimerEnabled, readBool);
      apply(getVal("nuvoraos-timer-sound-enabled"), setTimerSoundEnabled, readBool);
      apply(getVal("nuvoraos-notch-timer-progress"), setNotchTimerProgress, readBool);
      apply(getVal("nuvoraos-stopwatch-enabled") ?? getVal("nuvoraos-calendar-enabled"), setStopwatchEnabled, readBool);
      apply(getVal("nuvoraos-dual-clock-enabled"), setDualClockEnabled, readBool);
      apply(getVal("nuvoraos-dual-clock-zone"), setDualClockZone, (v) => v);
      apply(getVal("nuvoraos-dual-clock-label"), setDualClockLabel, (v) => v);
      apply(getVal("nuvoraos-music-mode-enabled"), setMusicModeEnabled, readBool);
      apply(getVal("nuvoraos-music-compact-notch"), setMusicCompactNotch, readBool);
      apply(getVal("nuvoraos-notch-scroll-volume"), setNotchScrollVolume, (v) => v === "true");
      apply(getVal("nuvoraos-agent-api"), setAgentApi, (v) => v === "true");
      apply(getVal("nuvoraos-shelf-persist"), setShelfPersist, (v) => v === "true");
      apply(getVal("nuvoraos-notch-remember-mode"), setRememberMode, (v) => v === "true");
      apply(getVal("nuvoraos-volume-overlay-enabled"), setVolumeOverlayEnabled, readBool);
      apply(getVal("nuvoraos-brightness-overlay-enabled"), setBrightnessOverlayEnabled, readBool);
      apply(getVal("nuvoraos-media-ambience-enabled"), setMediaAmbienceEnabled, readBool);
      apply(getVal("nuvoraos-media-compact-glow-enabled"), setMediaCompactGlowEnabled, readBool);
      apply(getVal("nuvoraos-media-artwork-theme"), setMediaArtworkThemeEnabled, (v) => v === "true");
      // The media layout also lives in localStorage so the first paint can use
      // it, but on a fresh profile (empty localStorage, value only in
      // settings.json) the initial state was captured before
      // hydrateStorageFromSettings ran, so without this line the saved layout
      // was ignored until the next launch.
      apply(getVal("nuvoraos-media-layout"), setMediaLayout, (v) => (v === "compact" ? "compact" : "classic"));
      apply(getVal("nuvoraos-corners-enabled"), setCornersEnabled, readBool);
      apply(getVal("nuvoraos-time-format-24h"), setTimeFormat24h, readBool);
      apply(getVal("nuvoraos-clock-seconds"), setClockSeconds, (v) => v === "true");
    apply(getVal("nuvoraos-low-fx"), setLowFx, (v) => v === "true");
      apply(getVal("nuvoraos-legacy-mode"), setLegacyMode, readBool);
      apply(getVal("nuvoraos-show-update-indicator"), setShowUpdateIndicator, readBool);
      apply(getVal("nuvoraos-ram-saver"), setRamSaver, (v) => v !== "false");
      apply(getVal("nuvoraos-ram-ultra"), setRamUltra, (v) => v === "true");
      apply(getVal("nuvoraos-auto-perf"), setAutoPerf, (v) => v !== "false");
      apply(getVal("nuvoraos-game-boost"), setGameBoost, (v) => v !== "false");
      apply(getVal("nuvoraos-fps-boost"), setFpsBoost, (v) => v !== "false");
      apply(getVal("nuvoraos-boost-plus"), setBoostPlus, (v) => v === "true");
      apply(getVal("nuvoraos-audio-reactive"), setAudioReactive, (v) => v === "true");
      apply(getVal("nuvoraos-fps-boost-throttled"), setFpsThrottled, readBool);
      apply(getVal("nuvoraos-launch-preview-enabled"), setLaunchThemePreview, (v) => v === "true");
      apply(getVal("nuvoraos-auto-update"), setAutoUpdate, readBool);
      apply(getVal("nuvoraos-update-channel"), setPrereleaseChannel, (v) => v === "prerelease");
      apply(getVal("nuvoraos-volume-edge-enabled"), setVolumeEdgeEnabled, readBool);
      apply(getVal("nuvoraos-brightness-edge-enabled"), setBrightnessEdgeEnabled, readBool);
      apply(getVal("nuvoraos-dock-enabled"), setDockEnabled, readBool);
      apply(getVal("nuvoraos-dock-preview-enabled"), setDockPreviewEnabled, readBool);
      apply(getVal("nuvoraos-dock-attention-enabled"), setDockAttentionEnabled, (v) => v !== "false");
      apply(getVal("nuvoraos-dock-search-enabled"), setDockSearchEnabled, readBool);
      apply(getVal("nuvoraos-dock-search-native"), setDockSearchNative, (v) => v !== "false");
      apply(getVal("nuvoraos-dock-search-provider"), setDockSearchProvider, (v) => v);
      apply(getVal("nuvoraos-dock-search-shortcut"), setDockSearchShortcut, (v) => v);
      apply(getVal("nuvoraos-dock-calendar-enabled"), setDockCalendarEnabled, readBool);
      apply(getVal("nuvoraos-dock-tray-enabled"), setDockTray, (v) => v !== "false");
      apply(getVal("nuvoraos-dock-notepad-enabled"), setDockNotepad, (v) => v !== "false");
      apply(getVal("nuvoraos-dock-taskview-enabled"), setDockTaskView, readBool);
      apply(getVal("nuvoraos-dock-show-desktop-corner"), setDockShowDesktop, readBool);
      apply(getVal("nuvoraos-panel-control-center-enabled"), setPanelControlCenter, (v) => v !== "false");
      apply(getVal("nuvoraos-panel-shelf-enabled"), setPanelShelf, (v) => v !== "false");
      apply(getVal("nuvoraos-panel-order"), setPanelOrder, (v) => parsePanelOrder(v));
      apply(getVal("nuvoraos-cc-layout"), setCcLayout, (v) => parseCcLayout(v));
      apply(getVal("nuvoraos-dock-recycle-enabled"), setDockRecycle, readBool);
      apply(getVal("nuvoraos-dock-drives"), setDockDrives, parseDrives);
      apply(getVal("nuvoraos-dock-menu-hidden"), setDockMenuHidden, parseStringList);
      apply(getVal("nuvoraos-dock-menu-shortcuts"), setDockMenuShortcuts, parseMenuShortcuts);
      apply(getVal("nuvoraos-dock-menu-native"), setDockMenuNative, readBool);
      apply(getVal("nuvoraos-dock-icon-only"), setDockIconOnly, readBool);
      apply(getVal("nuvoraos-start-icon"), setStartIcon, (v) => v);
      apply(getVal("nuvoraos-dock-adaptive"), setDockAdaptive, readBool);
      apply(getVal("nuvoraos-dock-desktop-persist"), setDockDesktopPersist, (v) => v !== "false");
      apply(getVal("nuvoraos-notch-position"), setNotchPosition, (v) => (v === "bottom-right" ? "bottom-right" : "top"));
      apply(getVal("nuvoraos-notch-eyes"), setNotchEyesEnabled, (v) => v !== "false");
      apply(getVal(NOTCH_EYE_COLOR_KEY), setNotchEyeColor, (v) => normalizeNotchEyeColor(v));
      apply(getVal("nuvoraos-dock-win-number-enabled"), setDockWinNumberEnabled, readBool);
      apply(getVal("nuvoraos-dock-mixed-reorder"), setDockMixedReorder, readBool);

      apply(getVal("nuvoraos-temp-unit"), setTempUnitFahrenheit, (v) => v === "fahrenheit");
      apply(getVal("nuvoraos-scale"), setScale, (v) => readNumber(v, 1));
      apply(getVal("nuvoraos-low-battery-threshold"), setLowBatteryThreshold, (v) => readNumber(v, 20));

      apply(getVal("nuvoraos-notch-mode"), setNotchMode, (v) => normalizeMode(v, "fixed"));
      apply(getVal("nuvoraos-dock-mode"), setDockMode, (v) => normalizeMode(v, "smart"));

      // Heal a blank/unknown mode once, so a settings file left in that state by
      // an older build stops being ambiguous: the notch and the dropdown now
      // agree on a real value, and the next save keeps it.
      const healMode = (key: string, fallback: "fixed" | "smart") => {
        const raw = getVal(key);
        if (raw === null) return;
        const fixed = normalizeMode(raw, fallback);
        if (fixed !== raw) saveSetting(key, fixed);
      };
      healMode("nuvoraos-notch-mode", "fixed");
      healMode("nuvoraos-dock-mode", "smart");

      apply(getVal("nuvoraos-dock-monitor-mode"), setDockMonitorMode, (v) => v as MonitorMode);
      apply(getVal("nuvoraos-dock-monitor-id"), setDockMonitorId, (v) => v);
      apply(getVal("nuvoraos-notch-monitor-mode"), setNotchMonitorMode, (v) => v as MonitorMode);
      apply(getVal("nuvoraos-notch-monitor-id"), setNotchMonitorId, (v) => v);

      const dockByMonVal = getVal("nuvoraos-dock-mode-by-monitor");
      if (dockByMonVal) {
        try { setDockModeByMonitor(JSON.parse(dockByMonVal)); } catch {}
      }
      const notchByMonVal = getVal("nuvoraos-notch-mode-by-monitor");
      if (notchByMonVal) {
        try { setNotchModeByMonitor(JSON.parse(notchByMonVal)); } catch {}
      }

      const savedCity = getVal("nuvoraos-weather-city");
      if (savedCity) {
        setCityName(savedCity);
        setCityQuery(savedCity);
      }

      apply(getVal("nuvoraos-theme-mode"), setThemeMode, (v) => v);
      apply(getVal("nuvoraos-theme-color"), setThemeColor, (v) => v);
      apply(getVal("nuvoraos-theme-opacity"), setThemeOpacity, (v) => readNumber(v, 0.6));
      apply(getVal("nuvoraos-theme-saturation"), setThemeSaturation, (v) => readNumber(v, 0.5));
      apply(getVal("nuvoraos-theme-brightness"), setThemeBrightness, (v) => readNumber(v, 0.15));
      apply(getVal("nuvoraos-theme-style"), setThemeStyle, (v) => v);
      apply(getVal("nuvoraos-theme-accent"), setThemeAccent, (v) => v);
      apply(getVal("nuvoraos-theme-accent-color"), setThemeAccentColor, (v) => v);
      apply(getVal("nuvoraos-media-skin"), setMediaSkin, (v) =>
        v === "vinyl" || v === "cassette" ? v : "cover"
      );
      apply(getVal("nuvoraos-notch-notifications"), setNotchNotifications, (v) => v !== "false");
      apply(getVal("nuvoraos-notch-notifications-private"), setNotchNotificationsPrivate, readBool);
      apply(getVal("nuvoraos-notif-known-apps"), setNotifKnownApps, readStringList);
      apply(getVal("nuvoraos-notif-muted-apps"), setNotifMutedApps, readStringList);

      const parsedWidgets = parseWidgetConfig(getVal("nuvoraos-status-widgets"));
      if (parsedWidgets) setStatusWidgets(parsedWidgets);
    } catch (e) {
      console.error("Failed to load settings:", e);
    }
  }, []);

  // ── Initialize on mount ──
  useEffect(() => {
    loadAllSettings();

    isEnabled()
      .then(setAutostart)
      .catch(() => {});

    getVersion()
      .then((ver) => setAppVersion(ver))
      .catch(() => setAppVersion(""));

    invoke<boolean>("has_battery").then((present) => {
      setHasBattery(present);
      localStorage.setItem("nuvoraos-has-battery", String(present));
    }).catch(() => {});

    checkForUpdates(false);
  }, []);

  useEffect(() => {
    const refreshMonitors = () => {
      invoke<MonitorInfo[]>("get_monitors").then(setMonitors).catch(() => {});
    };
    refreshMonitors();
    const unlisten = listen("monitors-changed", refreshMonitors);
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  // ── Sync settings from other windows ──
  useSettingsSync({
    "nuvoraos-dock-mode": (v) => setDockMode(normalizeMode(String(v), "smart")),
    "nuvoraos-notch-mode": (v) => setNotchMode(normalizeMode(String(v), "fixed")),
    "nuvoraos-dock-monitor-mode": (v) => setDockMonitorMode(v as MonitorMode),
    "nuvoraos-dock-monitor-id": setDockMonitorId,
    "nuvoraos-notch-monitor-mode": (v) => setNotchMonitorMode(v as MonitorMode),
    "nuvoraos-notch-monitor-id": setNotchMonitorId,
    "nuvoraos-dock-mode-by-monitor": (v) => { try { setDockModeByMonitor(JSON.parse(v)); } catch {} },
    "nuvoraos-notch-mode-by-monitor": (v) => { try { setNotchModeByMonitor(JSON.parse(v)); } catch {} },
    "nuvoraos-dock-enabled": setDockEnabled,
    "nuvoraos-dock-tray-enabled": (v) => setDockTray(v !== false && v !== "false"),
    "nuvoraos-dock-notepad-enabled": setDockNotepad,
    "nuvoraos-dock-taskview-enabled": setDockTaskView,
    "nuvoraos-dock-show-desktop-corner": setDockShowDesktop,
    "nuvoraos-panel-control-center-enabled": (v) => setPanelControlCenter(v !== false && v !== "false"),
    "nuvoraos-panel-shelf-enabled": (v) => setPanelShelf(v !== false && v !== "false"),
    "nuvoraos-panel-order": (v) => setPanelOrder(parsePanelOrder(v === null ? null : String(v))),
    "nuvoraos-cc-layout": (v) => setCcLayout(parseCcLayout(v === null ? null : String(v))),
    "nuvoraos-dock-recycle-enabled": setDockRecycle,
    "nuvoraos-dock-drives": (v) => setDockDrives(parseDrives(v)),
    "nuvoraos-dock-icon-only": setDockIconOnly,
    "nuvoraos-start-icon": setStartIcon,
    "nuvoraos-dock-adaptive": setDockAdaptive,
    "nuvoraos-dock-desktop-persist": (v) => setDockDesktopPersist(v !== false && v !== "false"),
    "nuvoraos-notch-position": (v) => setNotchPosition(v === "bottom-right" ? "bottom-right" : "top"),
    "nuvoraos-dock-win-number-enabled": setDockWinNumberEnabled,
    "nuvoraos-dock-preview-enabled": setDockPreviewEnabled,
    "nuvoraos-dock-attention-enabled": (v) => setDockAttentionEnabled(v !== false && v !== "false"),
    "nuvoraos-dock-search-enabled": setDockSearchEnabled,
    "nuvoraos-dock-search-native": (v) => setDockSearchNative(v !== false && v !== "false"),
    "nuvoraos-dock-menu-hidden": (v) => setDockMenuHidden(parseStringList(v === null ? null : String(v))),
    "nuvoraos-dock-menu-shortcuts": (v) => setDockMenuShortcuts(parseMenuShortcuts(v === null ? null : String(v))),
    "nuvoraos-dock-menu-native": (v) => setDockMenuNative(v === true || v === "true"),
    "nuvoraos-notch-eyes": (v) => setNotchEyesEnabled(v !== false && v !== "false"),
    [NOTCH_EYE_COLOR_KEY]: (v) => setNotchEyeColor(normalizeNotchEyeColor(v === null ? null : String(v))),
    "nuvoraos-status-widgets": (v) => {
      const parsed = parseWidgetConfig(v === null ? null : String(v));
      if (parsed) setStatusWidgets(parsed);
    },
    "nuvoraos-dock-search-provider": (v) => setDockSearchProvider(String(v)),
    "nuvoraos-dock-search-shortcut": (v) => setDockSearchShortcut(String(v)),
    "nuvoraos-dock-calendar-enabled": setDockCalendarEnabled,
    "nuvoraos-dock-mixed-reorder": setDockMixedReorder,
    "nuvoraos-weather-enabled": setWeatherEnabled,
    "nuvoraos-calendar-enabled": setCalendarEnabled,
    "nuvoraos-timer-enabled": setTimerEnabled,
    "nuvoraos-timer-sound-enabled": setTimerSoundEnabled,
    "nuvoraos-notch-timer-progress": setNotchTimerProgress,
    "nuvoraos-stopwatch-enabled": setStopwatchEnabled,
    "nuvoraos-dual-clock-enabled": setDualClockEnabled,
    "nuvoraos-dual-clock-zone": (v) => setDualClockZone(String(v)),
    "nuvoraos-dual-clock-label": (v) => setDualClockLabel(String(v)),
    "nuvoraos-music-mode-enabled": setMusicModeEnabled,
    "nuvoraos-music-compact-notch": setMusicCompactNotch,
    "nuvoraos-notch-scroll-volume": setNotchScrollVolume,
    "nuvoraos-agent-api": setAgentApi,
    "nuvoraos-shelf-persist": setShelfPersist,
    "nuvoraos-notch-remember-mode": setRememberMode,
    "nuvoraos-media-ambience-enabled": setMediaAmbienceEnabled,
    "nuvoraos-media-compact-glow-enabled": setMediaCompactGlowEnabled,
    "nuvoraos-media-artwork-theme": setMediaArtworkThemeEnabled,
    "nuvoraos-media-layout": setMediaLayout,
    "nuvoraos-media-skin": (v) => setMediaSkin(v === "vinyl" || v === "cassette" ? v : "cover"),
    "nuvoraos-notch-notifications": (v) => setNotchNotifications(v !== false && v !== "false"),
    "nuvoraos-notch-notifications-private": (v) => setNotchNotificationsPrivate(v === true || v === "true"),
    "nuvoraos-notif-known-apps": (v) => setNotifKnownApps(readStringList(v === null ? null : String(v))),
    "nuvoraos-notif-muted-apps": (v) => setNotifMutedApps(readStringList(v === null ? null : String(v))),
    "nuvoraos-corners-enabled": setCornersEnabled,
    "nuvoraos-show-update-indicator": setShowUpdateIndicator,
    "nuvoraos-time-format-24h": setTimeFormat24h,
    "nuvoraos-clock-seconds": (v) => setClockSeconds(v === true || v === "true"),
    "nuvoraos-low-fx": (v) => setLowFx(v === true || v === "true"),
    "nuvoraos-legacy-mode": setLegacyMode,
    "nuvoraos-ram-saver": (v) => setRamSaver(v !== false && v !== "false"),
    "nuvoraos-ram-ultra": (v) => setRamUltra(v === true || v === "true"),
    "nuvoraos-auto-perf": (v) => setAutoPerf(v !== false && v !== "false"),
    "nuvoraos-game-boost": (v) => setGameBoost(v !== false && v !== "false"),
    "nuvoraos-fps-boost": (v) => setFpsBoost(v !== false && v !== "false"),
    "nuvoraos-boost-plus": (v) => setBoostPlus(v === true || v === "true"),
    "nuvoraos-audio-reactive": (v) => setAudioReactive(v === true || v === "true"),
    "nuvoraos-fps-boost-throttled": (v) => setFpsThrottled(v === true || v === "true"),
    "nuvoraos-launch-preview-enabled": (v) => setLaunchThemePreview(v === true || v === "true"),
    "nuvoraos-low-battery-threshold": setLowBatteryThreshold,
    "nuvoraos-scale": (v) => {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) setScale(n);
    },
    "nuvoraos-temp-unit": (v) => setTempUnitFahrenheit(v === "fahrenheit"),
    "nuvoraos-auto-update": setAutoUpdate,
    "nuvoraos-update-channel": (v) => setPrereleaseChannel(v === "prerelease"),
    "nuvoraos-volume-overlay-enabled": setVolumeOverlayEnabled,
    "nuvoraos-volume-edge-enabled": setVolumeEdgeEnabled,
    "nuvoraos-brightness-overlay-enabled": setBrightnessOverlayEnabled,
    "nuvoraos-brightness-edge-enabled": setBrightnessEdgeEnabled,
    "nuvoraos-theme-mode": setThemeMode,
    "nuvoraos-theme-color": setThemeColor,
    "nuvoraos-theme-opacity": setThemeOpacity,
    "nuvoraos-theme-saturation": setThemeSaturation,
    "nuvoraos-theme-brightness": setThemeBrightness,
    "nuvoraos-theme-style": (v) => setThemeStyle(String(v)),
    "nuvoraos-theme-accent": (v) => setThemeAccent(String(v)),
    "nuvoraos-theme-accent-color": (v) => setThemeAccentColor(String(v)),
    "nuvoraos-weather-city": (v) => {
      setCityName(v || "");
      setCityQuery(v || "");
    },
  });

  // ── Listen for system accent changes (adaptive theme) ──
  useEffect(() => {
    const unlisten = listen<string>("system-accent-changed", (event) => {
      const mode = localStorage.getItem("nuvoraos-theme-mode") || "dark";
      if (mode === "adaptive") {
        try {
          const hsl = hexToHsl(event.payload);
          setThemeSaturation(hsl.s / 100);
          setThemeBrightness(hsl.l / 100);
        } catch (e) {
          console.error("Failed to parse system accent color change HSL:", e);
        }
      }
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  // ── City search debounce ──
  useEffect(() => {
    if (cityQuery.trim().length < 2 || cityQuery === cityName) {
      setCitySearchResults([]);
      setShowCityDropdown(false);
      return;
    }

    const timeout = setTimeout(async () => {
      try {
        const res = await fetch(
          `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cityQuery)}&count=5&language=en&format=json`
        );
        const data = await res.json();
        if (data.results && data.results.length > 0) {
          setCitySearchResults(
            data.results.map((r: any) => ({
              name: r.name,
              country: r.country || "",
              latitude: r.latitude,
              longitude: r.longitude,
            }))
          );
          setShowCityDropdown(true);
        } else {
          setCitySearchResults([]);
        }
      } catch {
        setCitySearchResults([]);
      }
    }, 300);

    return () => clearTimeout(timeout);
  }, [cityQuery, cityName]);

  // ── Update checker ──
  const checkForUpdates = async (manual = true) => {
    setUpdateStatus("checking");
    try {
      const result = await invoke<UpdateCheckResult>("check_for_updates", { force: manual });
      if (result.available) {
        setUpdateStatus("available");
        setUpdateVersion(result.version ?? "");
      } else {
        setUpdateStatus("uptodate");
      }
    } catch (e) {
      console.error("Updater error:", e);
      setUpdateStatus("error");
    }
  };

  const installUpdate = async () => {
    try {
      setUpdateStatus("downloading");
      await invoke("install_update");
      setUpdateStatus("idle");
    } catch (e) {
      console.error(e);
      setUpdateStatus("error");
    }
  };

  // Reflect install progress triggered from any window (including auto-update).
  useEffect(() => {
    const unlisten = listen<{ status: string; progress?: number }>("auto-update-status", (event) => {
      switch (event.payload.status) {
        case "downloading":
          setUpdateStatus("downloading");
          break;
        case "installing":
          setUpdateStatus("installing");
          break;
        case "done":
          setUpdateStatus((prev) => (prev === "downloading" || prev === "installing" ? "idle" : prev));
          break;
      }
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, []);

  // ── Autostart ──
  const toggleAutostart = async () => {
    try {
      const currentlyEnabled = await isEnabled();
      if (currentlyEnabled) {
        await disable();
        setAutostart(false);
      } else {
        await enable();
        setAutostart(true);
      }
    } catch {}
  };

  // ── Simple boolean toggles ──
  const toggleWeather = () => {
    const next = !weatherEnabled;
    setWeatherEnabled(next);
    saveSetting("nuvoraos-weather-enabled", String(next));
  };

  const toggleCalendar = () => {
    const next = !calendarEnabled;
    setCalendarEnabled(next);
    saveSetting("nuvoraos-calendar-enabled", String(next));
  };

  const toggleTimerEnabled = () => {
    const next = !timerEnabled;
    setTimerEnabled(next);
    saveSetting("nuvoraos-timer-enabled", String(next));
  };

  const toggleTimerSound = () => {
    const next = !timerSoundEnabled;
    setTimerSoundEnabled(next);
    saveSetting("nuvoraos-timer-sound-enabled", String(next));
  };

  const toggleNotchTimerProgress = () => {
    const next = !notchTimerProgress;
    setNotchTimerProgress(next);
    saveSetting("nuvoraos-notch-timer-progress", String(next));
  };

  const toggleStopwatchEnabled = () => {
    const next = !stopwatchEnabled;
    setStopwatchEnabled(next);
    saveSetting("nuvoraos-stopwatch-enabled", String(next));
  };

  const toggleDualClock = () => {
    const next = !dualClockEnabled;
    setDualClockEnabled(next);
    saveSetting("nuvoraos-dual-clock-enabled", String(next));
  };

  const selectDualClockZone = ({ label, zone }: { label: string; zone: string }) => {
    setDualClockZone(zone);
    setDualClockLabel(label);
    saveSetting("nuvoraos-dual-clock-zone", zone);
    saveSetting("nuvoraos-dual-clock-label", label);
  };

  const toggleMusicMode = () => {
    const next = !musicModeEnabled;
    setMusicModeEnabled(next);
    saveSetting("nuvoraos-music-mode-enabled", String(next));
  };

  const toggleMusicCompactNotch = () => {
    const next = !musicCompactNotch;
    setMusicCompactNotch(next);
    saveSetting("nuvoraos-music-compact-notch", String(next));
  };

  const toggleAgentApi = () => {
    const next = !agentApi;
    setAgentApi(next);
    saveSetting("nuvoraos-agent-api", String(next));
  };

  const toggleNotchScrollVolume = () => {
    const next = !notchScrollVolume;
    setNotchScrollVolume(next);
    saveSetting("nuvoraos-notch-scroll-volume", String(next));
  };

  const toggleRememberMode = () => {
    const next = !rememberMode;
    setRememberMode(next);
    saveSetting("nuvoraos-notch-remember-mode", String(next));
  };

  const toggleShelfPersist = () => {
    const next = !shelfPersist;
    setShelfPersist(next);
    saveSetting("nuvoraos-shelf-persist", String(next));
  };

  const toggleMediaLayout = (layout: "classic" | "compact") => {
    setMediaLayout(layout);
    saveSetting("nuvoraos-media-layout", layout);
  };

  const changeMediaSkin = (skin: "cover" | "vinyl" | "cassette") => {
    setMediaSkin(skin);
    saveSetting("nuvoraos-media-skin", skin);
  };

  const toggleNotchNotifications = () => {
    const next = !notchNotifications;
    setNotchNotifications(next);
    saveSetting("nuvoraos-notch-notifications", String(next));
  };

  const toggleNotchNotificationsPrivate = () => {
    const next = !notchNotificationsPrivate;
    setNotchNotificationsPrivate(next);
    saveSetting("nuvoraos-notch-notifications-private", String(next));
  };

  /** Turns one app's notifications on or off (a muted app is skipped). */
  const toggleNotifApp = (appName: string) => {
    const next = notifMutedApps.includes(appName)
      ? notifMutedApps.filter((name) => name !== appName)
      : [...notifMutedApps, appName];
    setNotifMutedApps(next);
    saveSetting("nuvoraos-notif-muted-apps", JSON.stringify(next));
  };

  /** Unmutes everything, used by the "enable all" action. */
  const enableAllNotifApps = () => {
    setNotifMutedApps([]);
    saveSetting("nuvoraos-notif-muted-apps", "[]");
  };

  const toggleNotchEyes = () => {
    const next = !notchEyesEnabled;
    setNotchEyesEnabled(next);
    saveSetting("nuvoraos-notch-eyes", String(next));
  };

  const handleNotchEyeColorChange = (color: string) => {
    const normalized = normalizeNotchEyeColor(color);
    setNotchEyeColor(normalized);
    saveSetting(NOTCH_EYE_COLOR_KEY, normalized);
    void emit("nuvoraos-preview-notch-eyes");
  };

  const testNotchNotification = () => {
    invoke("test_notch_notification").catch(() => {});
  };

  const toggleVolumeOverlay = () => {
    const next = !volumeOverlayEnabled;
    setVolumeOverlayEnabled(next);
    saveSetting("nuvoraos-volume-overlay-enabled", String(next));
  };

  const toggleVolumeEdge = () => {
    const next = !volumeEdgeEnabled;
    setVolumeEdgeEnabled(next);
    saveSetting("nuvoraos-volume-edge-enabled", String(next));
  };

  const toggleBrightnessOverlay = () => {
    const next = !brightnessOverlayEnabled;
    setBrightnessOverlayEnabled(next);
    saveSetting("nuvoraos-brightness-overlay-enabled", String(next));
  };

  const toggleBrightnessEdge = () => {
    const next = !brightnessEdgeEnabled;
    setBrightnessEdgeEnabled(next);
    saveSetting("nuvoraos-brightness-edge-enabled", String(next));
  };

  const toggleAmbience = () => {
    const next = !mediaAmbienceEnabled;
    setMediaAmbienceEnabled(next);
    saveSetting("nuvoraos-media-ambience-enabled", String(next));
  };

  const toggleCompactGlow = () => {
    const next = !mediaCompactGlowEnabled;
    setMediaCompactGlowEnabled(next);
    saveSetting("nuvoraos-media-compact-glow-enabled", String(next));
  };

  const toggleArtworkTheme = () => {
    const next = !mediaArtworkThemeEnabled;
    setMediaArtworkThemeEnabled(next);
    saveSetting("nuvoraos-media-artwork-theme", String(next));
  };

  const toggleCorners = () => {
    const next = !cornersEnabled;
    setCornersEnabled(next);
    saveSetting("nuvoraos-corners-enabled", String(next));
  };

  const toggleUpdateIndicator = () => {
    const next = !showUpdateIndicator;
    setShowUpdateIndicator(next);
    saveSetting("nuvoraos-show-update-indicator", String(next));
  };

  const toggleTimeFormat24h = () => {
    const next = !timeFormat24h;
    setTimeFormat24h(next);
    saveSetting("nuvoraos-time-format-24h", String(next));
  };

  const toggleClockSeconds = () => {
    const next = !clockSeconds;
    setClockSeconds(next);
    saveSetting("nuvoraos-clock-seconds", String(next));
  };

  const toggleLowFx = () => {
    const next = !lowFx;
    setLowFx(next);
    saveSetting("nuvoraos-low-fx", String(next));
  };

  const toggleLegacyMode = () => {
    const next = !legacyMode;
    setLegacyMode(next);
    saveSetting("nuvoraos-legacy-mode", String(next));
  };

  const toggleRamSaver = () => {
    const next = !ramSaver;
    setRamSaver(next);
    saveSetting("nuvoraos-ram-saver", String(next));
  };

  const toggleRamUltra = () => {
    const next = !ramUltra;
    setRamUltra(next);
    saveSetting("nuvoraos-ram-ultra", String(next));
  };

  const toggleAutoPerf = () => {
    const next = !autoPerf;
    setAutoPerf(next);
    saveSetting("nuvoraos-auto-perf", String(next));
  };

  const toggleGameBoost = () => {
    const next = !gameBoost;
    setGameBoost(next);
    saveSetting("nuvoraos-game-boost", String(next));
  };

  const toggleFpsBoost = () => {
    const next = !fpsBoost;
    setFpsBoost(next);
    saveSetting("nuvoraos-fps-boost", String(next));
  };

  const toggleBoostPlus = () => {
    // Honour-system gate, checked again in Rust: without the lifetime bundle
    // this switch does nothing, whether it is clicked or written into
    // settings.json by hand.
    if (!getEntitlements().allAccess) return;
    const next = !boostPlus;
    setBoostPlus(next);
    saveSetting("nuvoraos-boost-plus", String(next));
  };

  const toggleAudioReactive = () => {
    if (!entitlementHasAudioReactive(getEntitlements())) return;
    const next = !audioReactive;
    setAudioReactive(next);
    saveSetting("nuvoraos-audio-reactive", String(next));
  };

  const toggleFpsThrottled = () => {
    const next = !fpsThrottled;
    setFpsThrottled(next);
    saveSetting("nuvoraos-fps-boost-throttled", String(next));
    invoke("set_manual_perf", { enabled: next }).catch(console.error);
  };

  const toggleLaunchThemePreview = () => {
    const next = !launchThemePreview;
    setLaunchThemePreview(next);
    // `startLaunchPreview` reads it from localStorage on launch, so this write is
    // what takes effect next time NuvoraOS starts.
    saveSetting("nuvoraos-launch-preview-enabled", String(next));
  };

  const toggleTempUnit = () => {
    const next = !tempUnitFahrenheit;
    setTempUnitFahrenheit(next);
    saveSetting("nuvoraos-temp-unit", next ? "fahrenheit" : "celsius");
  };

  const toggleDock = () => {
    const next = !dockEnabled;
    setDockEnabled(next);
    saveSetting("nuvoraos-dock-enabled", String(next));
  };

  const toggleDockPreview = () => {
    const next = !dockPreviewEnabled;
    setDockPreviewEnabled(next);
    saveSetting("nuvoraos-dock-preview-enabled", String(next));
  };

  const toggleDockAttention = () => {
    const next = !dockAttentionEnabled;
    setDockAttentionEnabled(next);
    saveSetting("nuvoraos-dock-attention-enabled", String(next));
  };

  const handleDockSearchProviderChange = (provider: string) => {
    setDockSearchProvider(provider);
    saveSetting("nuvoraos-dock-search-provider", provider);
  };

  const handleDockSearchShortcutChange = (shortcut: string) => {
    setDockSearchShortcut(shortcut);
    saveSetting("nuvoraos-dock-search-shortcut", shortcut);
  };

  const toggleDockSearch = () => {
    const next = !dockSearchEnabled;
    setDockSearchEnabled(next);
    saveSetting("nuvoraos-dock-search-enabled", String(next));
  };

  const toggleDockSearchNative = () => {
    const next = !dockSearchNative;
    setDockSearchNative(next);
    saveSetting("nuvoraos-dock-search-native", String(next));
  };

  const toggleDockTray = () => {
    const next = !dockTray;
    setDockTray(next);
    saveSetting("nuvoraos-dock-tray-enabled", String(next));
  };

  const toggleDockShowDesktop = () => {
    const next = !dockShowDesktop;
    setDockShowDesktop(next);
    saveSetting("nuvoraos-dock-show-desktop-corner", String(next));
  };

  const togglePanelControlCenter = () => {
    const next = !panelControlCenter;
    setPanelControlCenter(next);
    saveSetting("nuvoraos-panel-control-center-enabled", String(next));
  };

  const reorderPanels = (order: PanelId[]) => {
    setPanelOrder(order);
    saveSetting("nuvoraos-panel-order", JSON.stringify(order));
  };

  const changeCcLayout = (next: CcLayout) => {
    setCcLayout(next);
    saveSetting("nuvoraos-cc-layout", JSON.stringify(next));
  };

  const resetCcLayout = () => {
    setCcLayout({});
    localStorage.removeItem("nuvoraos-cc-layout");
    invoke("save_setting", { key: "nuvoraos-cc-layout", value: null }).catch(() => {});
  };

  const resetPanelOrder = () => {
    setPanelOrder(null);
    localStorage.removeItem("nuvoraos-panel-order");
    invoke("save_setting", { key: "nuvoraos-panel-order", value: null }).catch(() => {});
  };

  const togglePanelShelf = () => {
    const next = !panelShelf;
    setPanelShelf(next);
    saveSetting("nuvoraos-panel-shelf-enabled", String(next));
  };

  const toggleDockNotepad = () => {
    const next = !dockNotepad;
    setDockNotepad(next);
    saveSetting("nuvoraos-dock-notepad-enabled", String(next));
  };

  const toggleDockTaskView = () => {
    const next = !dockTaskView;
    setDockTaskView(next);
    saveSetting("nuvoraos-dock-taskview-enabled", String(next));
  };

  const toggleDockRecycle = () => {
    const next = !dockRecycle;
    setDockRecycle(next);
    saveSetting("nuvoraos-dock-recycle-enabled", String(next));
  };

  const toggleDockDrive = (letter: string) => {
    const next = dockDrives.includes(letter) ? dockDrives.filter((d) => d !== letter) : [...dockDrives, letter].sort();
    setDockDrives(next);
    saveSetting("nuvoraos-dock-drives", JSON.stringify(next));
  };

  const toggleDockMenuItem = (id: string) => {
    const next = dockMenuHidden.includes(id)
      ? dockMenuHidden.filter((item) => item !== id)
      : [...dockMenuHidden, id];
    setDockMenuHidden(next);
    saveSetting("nuvoraos-dock-menu-hidden", JSON.stringify(next));
  };

  const addDockMenuShortcut = (label: string, path: string) => {
    const next = [
      ...dockMenuShortcuts,
      { id: `shortcut-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, label, path },
    ];
    setDockMenuShortcuts(next);
    saveSetting("nuvoraos-dock-menu-shortcuts", JSON.stringify(next));
  };

  const removeDockMenuShortcut = (id: string) => {
    const next = dockMenuShortcuts.filter((item) => item.id !== id);
    setDockMenuShortcuts(next);
    saveSetting("nuvoraos-dock-menu-shortcuts", JSON.stringify(next));
  };

  const toggleDockMenuNative = () => {
    const next = !dockMenuNative;
    setDockMenuNative(next);
    saveSetting("nuvoraos-dock-menu-native", String(next));
  };

  // Everything the user changed about the right-click menu goes back to the
  // shipped menu in one step.
  const resetDockMenu = () => {
    setDockMenuHidden([]);
    setDockMenuShortcuts([]);
    setDockMenuNative(false);
    saveSetting("nuvoraos-dock-menu-hidden", "[]");
    saveSetting("nuvoraos-dock-menu-shortcuts", "[]");
    saveSetting("nuvoraos-dock-menu-native", "false");
  };

  const toggleDockCalendar = () => {
    const next = !dockCalendarEnabled;
    setDockCalendarEnabled(next);
    saveSetting("nuvoraos-dock-calendar-enabled", String(next));
  };

  const toggleDockMixedReorder = () => {
    const next = !dockMixedReorder;
    setDockMixedReorder(next);
    saveSetting("nuvoraos-dock-mixed-reorder", String(next));
  };

  const toggleDockIconOnly = () => {
    const next = !dockIconOnly;
    setDockIconOnly(next);
    saveSetting("nuvoraos-dock-icon-only", String(next));
  };

  const handleStartIconChange = (icon: string) => {
    setStartIcon(icon);
    saveSetting("nuvoraos-start-icon", icon);
  };

  const toggleDockAdaptive = () => {
    const next = !dockAdaptive;
    setDockAdaptive(next);
    saveSetting("nuvoraos-dock-adaptive", String(next));
  };

  const toggleDockDesktopPersist = () => {
    const next = !dockDesktopPersist;
    setDockDesktopPersist(next);
    saveSetting("nuvoraos-dock-desktop-persist", String(next));
  };

  const changeNotchPosition = (position: string) => {
    const next = position === "bottom-right" ? "bottom-right" : "top";
    setNotchPosition(next);
    saveSetting("nuvoraos-notch-position", next);
    // The notch window is repositioned by the backend.
    setTimeout(() => invoke("sync_appbar").catch(() => {}), 80);
  };

  const toggleDockWinNumber = () => {
    const next = !dockWinNumberEnabled;
    setDockWinNumberEnabled(next);
    saveSetting("nuvoraos-dock-win-number-enabled", String(next));
  };

  const toggleAutoUpdate = () => {
    const next = !autoUpdate;
    setAutoUpdate(next);
    saveSetting("nuvoraos-auto-update", String(next));
  };

  const togglePrereleaseChannel = async () => {
    const next = !prereleaseChannel;
    const value = next ? "prerelease" : "stable";
    setPrereleaseChannel(next);
    localStorage.setItem("nuvoraos-update-channel", value);
    await invoke("save_setting", { key: "nuvoraos-update-channel", value }).catch(console.error);
    checkForUpdates();
  };

  // ── Value setters ──
  const setDockModeValue = (newMode: string) => {
    setDockMode(newMode);
    saveSetting("nuvoraos-dock-mode", newMode);
  };

  const setNotchModeValue = (newMode: string) => {
    setNotchMode(newMode);
    saveSetting("nuvoraos-notch-mode", newMode);
  };

  const setDockMonitorModeValue = (mode: MonitorMode) => {
    setDockMonitorMode(mode);
    saveSetting("nuvoraos-dock-monitor-mode", mode);
  };

  const setDockMonitorIdValue = (id: string) => {
    setDockMonitorId(id);
    saveSetting("nuvoraos-dock-monitor-id", id);
  };

  const setNotchMonitorModeValue = (mode: MonitorMode) => {
    setNotchMonitorMode(mode);
    saveSetting("nuvoraos-notch-monitor-mode", mode);
  };

  const setNotchMonitorIdValue = (id: string) => {
    setNotchMonitorId(id);
    saveSetting("nuvoraos-notch-monitor-id", id);
  };

  const setDockModeForMonitor = (monitorId: string, mode: string | null) => {
    setDockModeByMonitor((prev) => {
      const next = { ...prev };
      if (mode === null) delete next[monitorId]; else next[monitorId] = mode;
      saveSetting("nuvoraos-dock-mode-by-monitor", JSON.stringify(next));
      return next;
    });
  };

  const replaceDockModesByMonitor = (next: Record<string, string>) => {
    setDockModeByMonitor(next);
    saveSetting("nuvoraos-dock-mode-by-monitor", JSON.stringify(next));
  };

  const replaceNotchModesByMonitor = (next: Record<string, string>) => {
    setNotchModeByMonitor(next);
    saveSetting("nuvoraos-notch-mode-by-monitor", JSON.stringify(next));
  };

  const setNotchModeForMonitor = (monitorId: string, mode: string | null) => {
    setNotchModeByMonitor((prev) => {
      const next = { ...prev };
      if (mode === null) delete next[monitorId]; else next[monitorId] = mode;
      saveSetting("nuvoraos-notch-mode-by-monitor", JSON.stringify(next));
      return next;
    });
  };

  const handleThresholdChange = (val: number) => {
    setLowBatteryThreshold(val);
    saveSetting("nuvoraos-low-battery-threshold", val.toString());
  };

  const handleScaleChange = (val: number) => {
    setScale(val);
    saveSetting("nuvoraos-scale", val.toString());
  };

  const handleWidgetsChange = (config: WidgetConfig) => {
    setStatusWidgets(config);
    saveSetting("nuvoraos-status-widgets", JSON.stringify(config));
  };

  // ── Theme handlers ──
  const handleThemeModeChange = async (mode: string) => {
    setThemeMode(mode);
    saveSetting("nuvoraos-theme-mode", mode);

    if (mode === "adaptive") {
      try {
        const accentHex = await invoke<string>("get_system_accent_color");
        const hsl = hexToHsl(accentHex);
        setThemeSaturation(hsl.s / 100);
        saveSetting("nuvoraos-theme-saturation", String(hsl.s / 100));
        setThemeBrightness(hsl.l / 100);
        saveSetting("nuvoraos-theme-brightness", String(hsl.l / 100));
      } catch (e) {
        console.error("Failed to parse adaptive accent HSL:", e);
      }
    }
  };

  const handleThemeColorChange = (color: string) => {
    setThemeColor(color);
    saveSetting("nuvoraos-theme-color", color);

    try {
      const hsl = hexToHsl(color);
      setThemeSaturation(hsl.s / 100);
      saveSetting("nuvoraos-theme-saturation", String(hsl.s / 100));
      setThemeBrightness(hsl.l / 100);
      saveSetting("nuvoraos-theme-brightness", String(hsl.l / 100));
    } catch (e) {
      console.error("Failed to parse custom color HSL:", e);
    }
  };

  const handleOpacityChange = (value: number) => {
    setThemeOpacity(value);
    saveSetting("nuvoraos-theme-opacity", String(value));
  };

  const handleSaturationChange = (value: number) => {
    setThemeSaturation(value);
    saveSetting("nuvoraos-theme-saturation", String(value));
  };

  const handleBrightnessChange = (value: number) => {
    setThemeBrightness(value);
    saveSetting("nuvoraos-theme-brightness", String(value));
  };

  const handleThemeStyleChange = (style: string) => {
    setThemeStyle(style);
    saveSetting("nuvoraos-theme-style", style);
    // Each style is tuned for an opacity; the slider can still change it afterwards.
    const opacity = STYLE_OPACITY[style];
    if (opacity !== undefined) {
      setThemeOpacity(opacity);
      saveSetting("nuvoraos-theme-opacity", String(opacity));
    }
  };

  const handleAccentChange = (accent: string) => {
    setThemeAccent(accent);
    saveSetting("nuvoraos-theme-accent", accent);
  };

  const handleAccentColorChange = (color: string) => {
    setThemeAccentColor(color);
    saveSetting("nuvoraos-theme-accent-color", color);
  };

  const applyThemePreset = (preset: ThemePreset) => {
    setThemeMode("custom");
    setThemeColor(preset.color);
    setThemeSaturation(preset.saturation);
    setThemeBrightness(preset.brightness);
    setThemeAccent("custom");
    setThemeAccentColor(preset.accent);
    saveSetting("nuvoraos-theme-mode", "custom");
    saveSetting("nuvoraos-theme-color", preset.color);
    saveSetting("nuvoraos-theme-saturation", String(preset.saturation));
    saveSetting("nuvoraos-theme-brightness", String(preset.brightness));
    saveSetting("nuvoraos-theme-accent", "custom");
    saveSetting("nuvoraos-theme-accent-color", preset.accent);
  };

  // ── City search ──
  const selectCity = async (city: {
    name: string;
    country: string;
    latitude: number;
    longitude: number;
  }) => {
    setCityName(city.name);
    setCityQuery(city.name);
    setShowCityDropdown(false);
    setCitySearchResults([]);
    localStorage.setItem("nuvoraos-weather-city", city.name);
    localStorage.setItem("nuvoraos-weather-lat", city.latitude.toString());
    localStorage.setItem("nuvoraos-weather-lon", city.longitude.toString());
    await invoke("save_setting", { key: "nuvoraos-weather-lat", value: city.latitude.toString() }).catch(() => {});
    await invoke("save_setting", { key: "nuvoraos-weather-lon", value: city.longitude.toString() }).catch(() => {});
    await invoke("save_setting", { key: "nuvoraos-weather-city", value: city.name }).catch(() => {});
    emit("weather-refresh", { lat: city.latitude, lon: city.longitude, city: city.name });
  };

  const handleCityClear = async () => {
    setCityName("");
    setCityQuery("");
    setShowCityDropdown(false);
    setCitySearchResults([]);
    localStorage.removeItem("nuvoraos-weather-city");
    localStorage.removeItem("nuvoraos-weather-lat");
    localStorage.removeItem("nuvoraos-weather-lon");
    await invoke("save_setting", { key: "nuvoraos-weather-lat", value: null }).catch(() => {});
    await invoke("save_setting", { key: "nuvoraos-weather-lon", value: null }).catch(() => {});
    await invoke("save_setting", { key: "nuvoraos-weather-city", value: null }).catch(() => {});
    emit("weather-refresh", true);
  };

  // ── Export / Import ──
  const handleExportSettings = async () => {
    setExportStatus("exporting");
    try {
      const saved = await invoke<boolean>("export_settings_dialog");
      if (saved) {
        setExportStatus("success");
        setTimeout(() => setExportStatus("idle"), 2000);
      } else {
        setExportStatus("idle");
      }
    } catch (e) {
      console.error("Export failed:", e);
      setExportStatus("error");
      setTimeout(() => setExportStatus("idle"), 3000);
    }
  };

  const handleImportSettings = async () => {
    setImportStatus("importing");
    try {
      const imported = await invoke<boolean>("import_settings_dialog");
      if (imported) {
        await loadAllSettings();
        setImportStatus("success");
        setTimeout(() => setImportStatus("idle"), 2000);
      } else {
        setImportStatus("idle");
      }
    } catch (e) {
      console.error("Import failed:", e);
      setImportStatus("error");
      setTimeout(() => setImportStatus("idle"), 3000);
    }
  };

  const handleResetSettings = async () => {
    if (resetStatus === "idle") {
      setResetStatus("confirm");
      setTimeout(() => setResetStatus((s) => (s === "confirm" ? "idle" : s)), 4000);
      return;
    }
    if (resetStatus !== "confirm") return;

    setResetStatus("resetting");
    try {
      await invoke("reset_settings");
      localStorage.clear();
      await invoke("restart_nuvoraos");
    } catch (e) {
      console.error("Reset failed:", e);
      setResetStatus("idle");
    }
  };

  const handleUninstallNuvoraOS = async () => {
    if (uninstallStatus === "idle" || uninstallStatus === "error") {
      setUninstallStatus("confirm");
      setTimeout(() => setUninstallStatus((s) => (s === "confirm" ? "idle" : s)), 4000);
      return;
    }
    if (uninstallStatus !== "confirm") return;

    setUninstallStatus("uninstalling");
    try {
      await invoke("uninstall_nuvoraos");
    } catch (e) {
      console.error("Uninstall failed:", e);
      setUninstallError(typeof e === "string" ? e : String((e as Error)?.message ?? e));
      setUninstallStatus("error");
      setTimeout(() => setUninstallStatus((s) => (s === "error" ? "idle" : s)), 12000);
    }
  };

  return {
    // System
    autostart,
    toggleAutostart,
    autoUpdate,
    toggleAutoUpdate,
    prereleaseChannel,
    togglePrereleaseChannel,
    lowBatteryThreshold,
    handleThresholdChange,
    timeFormat24h,
    toggleTimeFormat24h,
    clockSeconds,
    toggleClockSeconds,
    lowFx,
    toggleLowFx,
    legacyMode,
    toggleLegacyMode,
    showUpdateIndicator,
    toggleUpdateIndicator,
    ramSaver,
    toggleRamSaver,
    ramUltra,
    toggleRamUltra,
    autoPerf,
    toggleAutoPerf,
    gameBoost,
    toggleGameBoost,
    fpsBoost,
    toggleFpsBoost,
    boostPlus,
    toggleBoostPlus,
    audioReactive,
    toggleAudioReactive,
    fpsThrottled,
    toggleFpsThrottled,
    launchThemePreview,
    toggleLaunchThemePreview,
    scale,
    handleScaleChange,
    cornersEnabled,
    toggleCorners,

    // Theme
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
    themeStyle,
    handleThemeStyleChange,
    themeAccent,
    handleAccentChange,
    themeAccentColor,
    handleAccentColorChange,
    applyThemePreset,

    // Notch
    notchMode,
    setNotchModeValue,
    calendarEnabled,
    toggleCalendar,
    timerEnabled,
    toggleTimerEnabled,
    timerSoundEnabled,
    toggleTimerSound,
    notchTimerProgress,
    toggleNotchTimerProgress,
    stopwatchEnabled,
    toggleStopwatchEnabled,
    dualClockEnabled,
    toggleDualClock,
    dualClockZone,
    dualClockLabel,
    selectDualClockZone,
    musicModeEnabled,
    toggleMusicMode,
    musicCompactNotch,
    toggleMusicCompactNotch,
    agentApi,
    toggleAgentApi,
    notchScrollVolume,
    toggleNotchScrollVolume,
    shelfPersist,
    toggleShelfPersist,
    rememberMode,
    toggleRememberMode,
    mediaLayout,
    toggleMediaLayout,
    mediaSkin,
    changeMediaSkin,
    notchNotifications,
    toggleNotchNotifications,
    notchNotificationsPrivate,
    toggleNotchNotificationsPrivate,
    notifKnownApps,
    notifMutedApps,
    toggleNotifApp,
    enableAllNotifApps,
    notchEyesEnabled,
    toggleNotchEyes,
    notchEyeColor,
    handleNotchEyeColorChange,
    testNotchNotification,
    mediaAmbienceEnabled,
    toggleAmbience,
    mediaCompactGlowEnabled,
    toggleCompactGlow,
    mediaArtworkThemeEnabled,
    toggleArtworkTheme,

    // Weather
    weatherEnabled,
    toggleWeather,
    tempUnitFahrenheit,
    toggleTempUnit,
    cityName,
    cityQuery,
    setCityQuery,
    citySearchResults,
    showCityDropdown,
    setShowCityDropdown,
    selectCity,
    handleCityClear,

    // Widgets
    statusWidgets,
    handleWidgetsChange,
    hasBattery,

    // Dock
    dockEnabled,
    toggleDock,
    dockMode,
    setDockModeValue,
    dockPreviewEnabled,
    toggleDockPreview,
    dockAttentionEnabled,
    toggleDockAttention,
    dockSearchEnabled,
    toggleDockSearch,
    dockSearchNative,
    toggleDockSearchNative,
    dockSearchProvider,
    handleDockSearchProviderChange,
    dockSearchShortcut,
    handleDockSearchShortcutChange,
    dockCalendarEnabled,
    toggleDockCalendar,
    dockTray,
    toggleDockTray,
    dockNotepad,
    toggleDockNotepad,
    dockTaskView,
    toggleDockTaskView,
    dockShowDesktop,
    toggleDockShowDesktop,
    panelControlCenter,
    togglePanelControlCenter,
    panelShelf,
    togglePanelShelf,
    panelOrder,
    reorderPanels,
    resetPanelOrder,
    ccLayout,
    changeCcLayout,
    resetCcLayout,
    dockRecycle,
    toggleDockRecycle,
    dockDrives,
    toggleDockDrive,
    dockMenuHidden,
    toggleDockMenuItem,
    dockMenuShortcuts,
    addDockMenuShortcut,
    removeDockMenuShortcut,
    dockMenuNative,
    toggleDockMenuNative,
    resetDockMenu,
    dockIconOnly,
    toggleDockIconOnly,
    startIcon,
    handleStartIconChange,
    dockAdaptive,
    toggleDockAdaptive,
    dockDesktopPersist,
    toggleDockDesktopPersist,
    notchPosition,
    changeNotchPosition,
    dockWinNumberEnabled,
    toggleDockWinNumber,
    dockMixedReorder,
    toggleDockMixedReorder,

    monitors,
    dockMonitorMode,
    setDockMonitorModeValue,
    dockMonitorId,
    setDockMonitorIdValue,
    notchMonitorMode,
    setNotchMonitorModeValue,
    notchMonitorId,
    setNotchMonitorIdValue,
    dockModeByMonitor,
    setDockModeForMonitor,
    replaceDockModesByMonitor,
    notchModeByMonitor,
    setNotchModeForMonitor,
    replaceNotchModesByMonitor,

    // Overlays
    volumeOverlayEnabled,
    toggleVolumeOverlay,
    volumeEdgeEnabled,
    toggleVolumeEdge,
    brightnessOverlayEnabled,
    toggleBrightnessOverlay,
    brightnessEdgeEnabled,
    toggleBrightnessEdge,

    // Updates
    updateStatus,
    updateVersion,
    appVersion,
    checkForUpdates,
    installUpdate,

    exportStatus,
    importStatus,
    handleExportSettings,
    handleImportSettings,
    resetStatus,
    handleResetSettings,
    uninstallStatus,
    uninstallError,
    handleUninstallNuvoraOS,

    // Utilities
    restartNuvoraOS: () => invoke("restart_nuvoraos"),
    quitNuvoraOS: () => invoke("quit_nuvoraos"),
  };
}
