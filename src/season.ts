import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useSettingsSync } from "./hooks/useSettingsSync";
import { areLicensesLoaded, entitlementHasTheme, getEntitlements, useEntitlements } from "./store/entitlements";
import { arePacksLoaded, hasLoadedPack, useInstalledPacks } from "./packs/packStore";
import { PREMIUM_THEMES, isPremiumTheme } from "./store/catalog";
import { SETTINGS_HYDRATED_EVENT } from "./storage";

/**
 * Seasonal decoration for the notch and the dock.
 *
 * The whole effect is a fixed set of absolutely positioned spans animated by
 * CSS keyframes on `transform`/`opacity` only, so the compositor does the work
 * and React never re-renders. There is no timer, no canvas and no particle
 * simulation: about twenty nodes per window, painted once.
 */

export type SeasonEffect =
  | "snow"
  | "rain"
  | "leaves"
  | "blossom"
  | "marble"
  | "venom"
  | "gilded"
  | "tentacle"
  | "bordeaux"
  | "eclipse"
  | "helios"
  | "wave"
  | "minecraft"
  | "rdr"
  | "aurora"
  | "christmas"
  | "arcane"
  | "mosaic"
  | "onyx"
  | "blush"
  | "lotus"
  | "maple"
  | "sakura"
  | "gta6"
  | "vice";

export const SEASON_SETTING = "nuvoraos-season-theme";

export const SEASON_EFFECTS: SeasonEffect[] = [
  "snow",
  "aurora",
  "rain",
  "leaves",
  "blossom",
  "marble",
  "venom",
  "gilded",
  "tentacle",
  "bordeaux",
  "eclipse",
  "helios",
  "wave",
  "minecraft",
  "rdr",
  "christmas",
  "arcane",
  "mosaic",
  "onyx",
  "blush",
  "lotus",
  "maple",
  "sakura",
  "gta6",
  "vice",
];

/** Themes that grow the ivy-style vine on the perimeter. */
export function isVineSeason(season: string | null | undefined): boolean {
  return season === "rain" || season === "leaves" || season === "blossom" ||
    season === "marble" || season === "venom" || season === "gilded" ||
    season === "tentacle" || season === "bordeaux" ||
    season === "eclipse" || season === "helios" || season === "wave" ||
    season === "minecraft" || season === "rdr" ||
    season === "aurora" || season === "christmas" || season === "arcane" ||
    season === "mosaic" || season === "onyx" || season === "blush" ||
    season === "lotus" || season === "maple" || season === "sakura" ||
    season === "gta6" || season === "vice";
}

/** The calendar pick, for `auto`. Northern hemisphere, month-based. */
export function effectForDate(date = new Date()): SeasonEffect {
  const month = date.getMonth();
  if (month === 11 || month <= 1) return "snow";
  if (month <= 4) return "blossom";
  if (month <= 7) return "rain";
  return "leaves";
}

/**
 * `null` means "paint nothing". Unknown values fall back to the calendar, and
 * the old season names still work so an existing setting keeps its look.
 */
export function resolveSeason(raw: string | null | undefined, now = new Date()): SeasonEffect | null {
  const value = (raw ?? "auto").trim().toLowerCase();
  if (value === "off" || value === "none" || value === "false") return null;
  if (value === "snow" || value === "rain" || value === "leaves" || value === "blossom") return value;
  if (value === "marble" || value === "venom" || value === "gilded") return value;
  if (value === "tentacle" || value === "octopus" || value === "octo") return "tentacle";
  if (value === "bordeaux" || value === "wine" || value === "noir") return "bordeaux";
  if (value === "eclipse" || value === "helios" || value === "wave" || value === "minecraft" || value === "rdr" || value === "aurora" || value === "christmas") return value;
  // The wizarding theme ships under a few names so old settings and shortcuts
  // keep resolving to it.
  if (value === "arcane" || value === "hogwarts" || value === "wizard" || value === "wizarding") return "arcane";
  // Card-feed light theme and the obsidian black theme.
  if (value === "mosaic" || value === "feed" || value === "cards") return "mosaic";
  if (value === "onyx" || value === "obsidian" || value === "black") return "onyx";
  // Pink card-feed theme for the girls ("pembe" / "pink" shortcuts).
  if (value === "blush" || value === "pink" || value === "pembe") return "blush";
  // Dark botanical lotus theme ("nilüfer" / "lily" shortcuts).
  if (value === "lotus" || value === "lily" || value === "nilufer" || value === "nilüfer" || value === "nilüfer") return "lotus";
  // Deluxe vine-garland editions of the free autumn / blossom themes.
  if (value === "maple" || value === "autumn-deluxe" || value === "sonbahar-deluxe") return "maple";
  if (value === "sakura" || value === "blossom-deluxe" || value === "kiraz-deluxe") return "sakura";
  // Vice City sunset: neon pink, cyan and palm leaves.
  if (value === "gta6" || value === "gta") return "gta6";
  if (value === "vice" || value === "vice-city" || value === "gta-vi") return "vice";
  // Legacy names from the first release of the effect.
  if (value === "winter") return "snow";
  if (value === "spring") return "blossom";
  if (value === "summer") return "rain";
  if (value === "autumn") return "leaves";
  return effectForDate(now);
}

export function setSeasonTheme(value: string) {
  localStorage.setItem(SEASON_SETTING, value);
}

/**
 * Try a premium theme for a few minutes without buying it.
 *
 * This is a *paint* override, not an entitlement: it never touches the store,
 * never writes `SEASON_SETTING`, and carries its own expiry time so a preview
 * can never survive a restart or turn into free access. Everything that reads
 * the theme (dock, notch, the mini preview in Settings) goes through `useSeason`,
 * so one write reaches every window the same way a normal theme change does.
 */
export const SEASON_PREVIEW_SETTING = "nuvoraos-season-preview";

/**
 * Longest a preview may run, whatever the caller asks for. Previews can be
 * started as often as the user likes, so the length is what protects the store:
 * 30 seconds, everywhere (store, launch, pet).
 */
export const SEASON_PREVIEW_MAX_MS = 30 * 1000;

export interface SeasonPreview {
  theme: SeasonEffect;
  until: number;
  /** When the preview was started; the length is capped from here on `read`. */
  startedAt?: number;
}

/**
 * A preview may never last longer than `SEASON_PREVIEW_MAX_MS`, however the
 * stored record was written. The record lives in settings (so every window sees
 * the same preview), which means it can be edited by hand; capping from
 * `startedAt` here means such an edit cannot turn it into free access.
 */
function previewEnd(
  until: number,
  startedAt: number | undefined,
  capMs: number,
  now: number
): number {
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return 0;
  if (startedAt > now + 5_000) return 0;
  return Math.min(until, startedAt + capMs, now + capMs);
}

export function readSeasonPreview(now = Date.now()): SeasonPreview | null {
  try {
    const raw = localStorage.getItem(SEASON_PREVIEW_SETTING);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SeasonPreview> | null;
    if (!parsed || typeof parsed.theme !== "string") return null;
    if (typeof parsed.until !== "number") return null;
    const until = previewEnd(parsed.until, parsed.startedAt, SEASON_PREVIEW_MAX_MS, now);
    if (now >= until) return null;
    return { theme: parsed.theme as SeasonEffect, until, startedAt: parsed.startedAt };
  } catch {
    return null;
  }
}

/**
 * Starts a preview on every window. `save_setting` is what actually reaches the
 * dock and the notch (`settings-changed`); the localStorage write is for this
 * window and for the next mount.
 */
export function startSeasonPreview(
  theme: SeasonEffect,
  ms = SEASON_PREVIEW_MAX_MS
) {
  const startedAt = Date.now();
  const until = startedAt + Math.max(5_000, Math.min(ms, SEASON_PREVIEW_MAX_MS));
  const payload: SeasonPreview = { theme, until, startedAt };
  const value = JSON.stringify(payload);
  localStorage.setItem(SEASON_PREVIEW_SETTING, value);
  window.dispatchEvent(new CustomEvent("nuvoraos-season-preview", { detail: payload }));
  void invoke("save_setting", { key: SEASON_PREVIEW_SETTING, value }).catch(() => {});
}

export function stopSeasonPreview() {
  localStorage.removeItem(SEASON_PREVIEW_SETTING);
  window.dispatchEvent(new CustomEvent("nuvoraos-season-preview", { detail: null }));
  void invoke("save_setting", { key: SEASON_PREVIEW_SETTING, value: "" }).catch(() => {});
}

/**
 * Try a pet for a few minutes without buying the pack.
 *
 * Mirrors the theme preview: a temporary override that never touches the
 * entitlement store, never writes `PET_SYSTEM` settings, and expires on its own.
 * The dock, the notch and the mini preview all read it through `usePetPreview`,
 * so one write reaches every window.
 */
export const PET_PREVIEW_SETTING = "nuvoraos-pet-preview";

export interface PetPreview {
  pet: SeasonEffect;
  until: number;
  /** See `SeasonPreview.startedAt`. */
  startedAt?: number;
}

export function readPetPreview(now = Date.now()): PetPreview | null {
  try {
    const raw = localStorage.getItem(PET_PREVIEW_SETTING);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PetPreview> | null;
    if (!parsed || typeof parsed.pet !== "string") return null;
    if (typeof parsed.until !== "number") {
      localStorage.removeItem(PET_PREVIEW_SETTING);
      return null;
    }
    const until = previewEnd(parsed.until, parsed.startedAt, SEASON_PREVIEW_MAX_MS, now);
    if (now >= until) {
      localStorage.removeItem(PET_PREVIEW_SETTING);
      return null;
    }
    return { pet: parsed.pet as SeasonEffect, until, startedAt: parsed.startedAt };
  } catch {
    localStorage.removeItem(PET_PREVIEW_SETTING);
    return null;
  }
}

export function startPetPreview(pet: SeasonEffect, ms = SEASON_PREVIEW_MAX_MS) {
  const startedAt = Date.now();
  const until = startedAt + Math.max(15_000, Math.min(ms, SEASON_PREVIEW_MAX_MS));
  const payload: PetPreview = { pet, until, startedAt };
  const value = JSON.stringify(payload);
  localStorage.setItem(PET_PREVIEW_SETTING, value);
  window.dispatchEvent(new CustomEvent("nuvoraos-pet-preview", { detail: payload }));
  void invoke("save_setting", { key: PET_PREVIEW_SETTING, value }).catch(() => {});
}

/**
 * A 30-second taste of a paid theme and its pet, at launch — opt-in only.
 *
 * Started by the main window right after boot. The choice rotates by launch
 * among the themes this user does not own, so the shop is discovered instead of
 * pushed. It is a preview, not a gift: it runs once per launch, expires on its
 * own, never writes the theme/pet settings, and does not touch the store's
 * repeatable 30-second preview buttons.
 *
 * Off by default. It used to run for everyone, which turned "open NuvoraOS and the
 * theme changed by itself" into a bug report: the whole app (dock, notch, pet)
 * repainted in a theme the user never picked, a few seconds after boot. The
 * setting lives in Settings > Appearance, next to the theme picker.
 */
export const LAUNCH_PREVIEW_SETTING = "nuvoraos-launch-preview-enabled";
export const LAUNCH_PREVIEW_MS = 30 * 1000;
const LAUNCH_PREVIEW_KEY = "nuvoraos-launch-preview";

/** Whether NuvoraOS may show a theme preview by itself when it starts. */
export function isLaunchPreviewEnabled(): boolean {
  try {
    return localStorage.getItem(LAUNCH_PREVIEW_SETTING) === "true";
  } catch {
    return false;
  }
}

export function startLaunchPreview(attempt = 0) {
  // The setting can arrive after boot (settings hydrate from disk), so this is
  // checked on every attempt rather than once at import. An explicit "off" stops
  // at once; a value that has not arrived yet gets a few more seconds.
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(LAUNCH_PREVIEW_SETTING);
  } catch {
    return;
  }
  if (stored !== "true") {
    if (stored === null && attempt < 6) {
      window.setTimeout(() => startLaunchPreview(attempt + 1), 1500);
    }
    return;
  }
  try {
    if (sessionStorage.getItem(LAUNCH_PREVIEW_KEY)) return;
  } catch {
    return;
  }
  // The keychain and pack loads are async; without waiting an owner can look
  // unlicensed or installed packs can look missing on a cold boot.
  if ((!areLicensesLoaded() || !arePacksLoaded()) && attempt < 6) {
    window.setTimeout(() => startLaunchPreview(attempt + 1), 1500);
    return;
  }
  try {
    sessionStorage.setItem(LAUNCH_PREVIEW_KEY, "1");
  } catch {
    return;
  }
  const entitlements = getEntitlements();
  if (entitlements.allAccess) return;
  const pool = PREMIUM_THEMES.filter(
    (theme) => !entitlementHasTheme(entitlements, theme) && hasLoadedPack(theme)
  );
  if (pool.length === 0) return;
  const at = new Date();
  // Rotate with the date so consecutive launches do not repeat the same theme.
  const index =
    (at.getFullYear() * 372 + at.getMonth() * 31 + at.getDate() + Math.floor(Math.random() * pool.length)) %
    pool.length;
  const theme = pool[index];
  startSeasonPreview(theme, LAUNCH_PREVIEW_MS);
  startPetPreview(theme, LAUNCH_PREVIEW_MS);
}

export function stopPetPreview() {
  localStorage.removeItem(PET_PREVIEW_SETTING);
  window.dispatchEvent(new CustomEvent("nuvoraos-pet-preview", { detail: null }));
  void invoke("save_setting", { key: PET_PREVIEW_SETTING, value: "" }).catch(() => {});
}

export function usePetPreview(): SeasonEffect | null {
  const [raw, setRaw] = useState<string | null>(() =>
    localStorage.getItem(PET_PREVIEW_SETTING)
  );

  useEffect(() => {
    const onStorage = () => setRaw(localStorage.getItem(PET_PREVIEW_SETTING));
    const onPreview = () => setRaw(localStorage.getItem(PET_PREVIEW_SETTING));
    window.addEventListener("storage", onStorage);
    window.addEventListener("nuvoraos-pet-preview", onPreview);
    window.addEventListener(SETTINGS_HYDRATED_EVENT, onPreview);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("nuvoraos-pet-preview", onPreview);
      window.removeEventListener(SETTINGS_HYDRATED_EVENT, onPreview);
    };
  }, []);

  useSettingsSync({
    [PET_PREVIEW_SETTING]: (value) => setRaw(value ? String(value) : null),
  });

  const preview = useMemo(() => readPetPreview(), [raw]);

  useEffect(() => {
    if (!preview) return;
    const id = window.setTimeout(() => {
      localStorage.removeItem(PET_PREVIEW_SETTING);
      setRaw(null);
    }, Math.max(0, preview.until - Date.now()));
    return () => window.clearTimeout(id);
  }, [preview]);

  return preview ? preview.pet : null;
}

export function useSeason(): SeasonEffect | null {
  const [raw, setRaw] = useState<string | null>(() => localStorage.getItem(SEASON_SETTING));
  const [previewRaw, setPreviewRaw] = useState<string | null>(() =>
    localStorage.getItem(SEASON_PREVIEW_SETTING)
  );
  const entitlements = useEntitlements();
  // Re-render when an installed pack finishes loading or a repair download lands.
  const packVersion = useInstalledPacks();

  useEffect(() => {
    const onStorage = () => {
      setRaw(localStorage.getItem(SEASON_SETTING));
      setPreviewRaw(localStorage.getItem(SEASON_PREVIEW_SETTING));
    };
    // A preview started in this same window: `storage` does not fire for a
    // document's own writes, so it announces itself.
    const onPreview = () => setPreviewRaw(localStorage.getItem(SEASON_PREVIEW_SETTING));
    // The first `load_settings` snapshot lands after this hook mounted; without
    // this the window keeps the value it read before the snapshot (usually
    // "auto") until some unrelated settings event arrives.
    const onHydrated = () => {
      setRaw(localStorage.getItem(SEASON_SETTING));
      setPreviewRaw(localStorage.getItem(SEASON_PREVIEW_SETTING));
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("nuvoraos-season-preview", onPreview);
    window.addEventListener(SETTINGS_HYDRATED_EVENT, onHydrated);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("nuvoraos-season-preview", onPreview);
      window.removeEventListener(SETTINGS_HYDRATED_EVENT, onHydrated);
    };
  }, []);

  // The `storage` event is unreliable between WebView2 windows; the settings
  // event is what actually reaches the dock and the notch after a change.
  useSettingsSync({
    [SEASON_SETTING]: (value) => setRaw(String(value)),
    [SEASON_PREVIEW_SETTING]: (value) => setPreviewRaw(value ? String(value) : null),
  });

  const preview = useMemo(() => readSeasonPreview(), [previewRaw]);

  // Let the preview end on its own, in every window, without waiting for the
  // next settings event.
  useEffect(() => {
    if (!preview) return;
    const id = window.setTimeout(() => {
      localStorage.removeItem(SEASON_PREVIEW_SETTING);
      setPreviewRaw(null);
    }, Math.max(0, preview.until - Date.now()));
    return () => window.clearTimeout(id);
  }, [preview]);

  return useMemo(() => {
    // A preview outranks the saved theme and skips the licence check by design:
    // it is temporary, it is not saved, and it disappears on its own.
    if (preview) return preview.theme;
    const season = resolveSeason(raw);
    // A premium theme that was picked while licensed stays usable; if the key
    // is gone (or never existed) fall back to the calendar instead of painting
    // a paid effect for free.
    if (season && !entitlementHasTheme(entitlements, season)) return resolveSeason("auto");
    // A licensed premium theme whose .nuvoraospack is not on disk yet has no
    // perimeter blueprint, no pack CSS and no pet: it used to paint nothing at
    // all while the card stayed selected. Keep the saved choice but show the
    // calendar effect until the pack arrives (and let the retry logic fetch it).
    if (season && isPremiumTheme(season) && arePacksLoaded() && !hasLoadedPack(season)) {
      return resolveSeason("auto");
    }
    return season;
  }, [raw, entitlements, preview, packVersion]);
}

export const PET_ENABLED_SETTING = "nuvoraos-pet-enabled";
export const PET_SURFACE_SETTING = "nuvoraos-pet-surface";
export const PET_SPECIES_SETTING = "nuvoraos-pet-species";
export const PET_ACCESSORY_SETTING = "nuvoraos-pet-accessory";
export const PET_SCALE_SETTING = "nuvoraos-pet-scale";
/** Sit on the top edge of the window you are working in. */
export const PET_PERCH_SETTING = "nuvoraos-pet-perch";
/** User-chosen companion name shown on hover or when petted. */
export const PET_NAME_SETTING = "nuvoraos-pet-name";
/** Spreading ice crystals and frost mist on the snow theme. */
export const FROST_SPREAD_SETTING = "nuvoraos-frost-spread";
export const AUDIO_REACTIVE_SETTING = "nuvoraos-audio-reactive";

export function useFrostSpread(): boolean {
  const [raw, setRaw] = useState<string | null>(() => localStorage.getItem(FROST_SPREAD_SETTING));

  useEffect(() => {
    const onStorage = () => setRaw(localStorage.getItem(FROST_SPREAD_SETTING));
    window.addEventListener("storage", onStorage);
    window.addEventListener(SETTINGS_HYDRATED_EVENT, onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SETTINGS_HYDRATED_EVENT, onStorage);
    };
  }, []);

  useSettingsSync({
    [FROST_SPREAD_SETTING]: (v) => setRaw(String(v)),
  });

  return raw !== "false";
}

export function useAudioReactive(): boolean {
  const [raw, setRaw] = useState<string | null>(() => localStorage.getItem(AUDIO_REACTIVE_SETTING));

  useEffect(() => {
    const sync = () => setRaw(localStorage.getItem(AUDIO_REACTIVE_SETTING));
    window.addEventListener("storage", sync);
    window.addEventListener(SETTINGS_HYDRATED_EVENT, sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener(SETTINGS_HYDRATED_EVENT, sync);
    };
  }, []);

  useSettingsSync({
    [AUDIO_REACTIVE_SETTING]: (v) => setRaw(String(v)),
  });

  return raw === "true";
}

export type PetSurfaceMode = "both" | "dock" | "notch";
export type PetSpeciesOverride =
  | "auto"
  | "crab"
  | "frog"
  | "hedgehog"
  | "butterfly"
  | "spider"
  | "raven"
  | "octopus"
  | "owl"
  | "bee";
export type PetAccessory = "auto" | "none" | "crown" | "glasses" | "scarf" | "halo";
export type PetScalePreset = "small" | "normal";

export interface PetSettings {
  enabled: boolean;
  surface: PetSurfaceMode;
  species: PetSpeciesOverride;
  accessory: PetAccessory;
  scale: PetScalePreset;
  perch: boolean;
  name: string;
}

export const PET_SPECIES_TO_SEASON: Record<Exclude<PetSpeciesOverride, "auto">, SeasonEffect> = {
  crab: "wave",
  frog: "rain",
  hedgehog: "leaves",
  butterfly: "blossom",
  spider: "venom",
  raven: "bordeaux",
  octopus: "tentacle",
  owl: "eclipse",
  bee: "helios",
};

export function usePetSettings(): PetSettings {
  const [enabledRaw, setEnabledRaw] = useState<string | null>(() => localStorage.getItem(PET_ENABLED_SETTING));
  const [surfaceRaw, setSurfaceRaw] = useState<string | null>(() => localStorage.getItem(PET_SURFACE_SETTING));
  const [speciesRaw, setSpeciesRaw] = useState<string | null>(() => localStorage.getItem(PET_SPECIES_SETTING));
  const [accessoryRaw, setAccessoryRaw] = useState<string | null>(() => localStorage.getItem(PET_ACCESSORY_SETTING));
  const [scaleRaw, setScaleRaw] = useState<string | null>(() => localStorage.getItem(PET_SCALE_SETTING));
  const [perchRaw, setPerchRaw] = useState<string | null>(() => localStorage.getItem(PET_PERCH_SETTING));
  const [nameRaw, setNameRaw] = useState<string | null>(() => localStorage.getItem(PET_NAME_SETTING));

  useEffect(() => {
    const onStorage = () => {
      setEnabledRaw(localStorage.getItem(PET_ENABLED_SETTING));
      setSurfaceRaw(localStorage.getItem(PET_SURFACE_SETTING));
      setSpeciesRaw(localStorage.getItem(PET_SPECIES_SETTING));
      setAccessoryRaw(localStorage.getItem(PET_ACCESSORY_SETTING));
      setScaleRaw(localStorage.getItem(PET_SCALE_SETTING));
      setPerchRaw(localStorage.getItem(PET_PERCH_SETTING));
      setNameRaw(localStorage.getItem(PET_NAME_SETTING));
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(SETTINGS_HYDRATED_EVENT, onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SETTINGS_HYDRATED_EVENT, onStorage);
    };
  }, []);

  useSettingsSync({
    [PET_ENABLED_SETTING]: (v) => setEnabledRaw(String(v)),
    [PET_SURFACE_SETTING]: (v) => setSurfaceRaw(String(v)),
    [PET_SPECIES_SETTING]: (v) => setSpeciesRaw(String(v)),
    [PET_ACCESSORY_SETTING]: (v) => setAccessoryRaw(String(v)),
    [PET_SCALE_SETTING]: (v) => setScaleRaw(String(v)),
    [PET_PERCH_SETTING]: (v) => setPerchRaw(String(v)),
    [PET_NAME_SETTING]: (v) => setNameRaw(String(v)),
  });

  return useMemo(() => {
    const enabled = enabledRaw !== "false";
    const surface: PetSurfaceMode =
      surfaceRaw === "dock" || surfaceRaw === "notch" ? surfaceRaw : "both";
    const species: PetSpeciesOverride =
      speciesRaw && (speciesRaw === "auto" || speciesRaw in PET_SPECIES_TO_SEASON)
        ? (speciesRaw as PetSpeciesOverride)
        : "auto";
    const accessory: PetAccessory =
      accessoryRaw === "crown" ||
      accessoryRaw === "glasses" ||
      accessoryRaw === "scarf" ||
      accessoryRaw === "halo"
        ? accessoryRaw
        : "none";
    const scale: PetScalePreset =
      scaleRaw === "normal" ? "normal" : "small";
    const perch = perchRaw !== "false";
    const name = (nameRaw ?? "").trim().slice(0, 24);
    return { enabled, surface, species, accessory, scale, perch, name };
  }, [enabledRaw, surfaceRaw, speciesRaw, accessoryRaw, scaleRaw, perchRaw, nameRaw]);
}
