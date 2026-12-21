import {
  useState,
  useEffect,
  useRef,
  useCallback,
  type ComponentType,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Sun,
  Moon,
  Cloud,
  CloudRain,
  CloudSnow,
  CloudLightning,
  CloudFog,
  CloudDrizzle,
  Thermometer,
  type LucideProps,
} from "lucide-react";
import { setVisibleInterval } from "./visibleInterval";

// WMO weather interpretation codes
// https://open-meteo.com/en/docs#weathervariables
const WMO_CODES: Record<number, string> = {
  0: "Clear",
  1: "Mostly Clear",
  2: "Partly Cloudy",
  3: "Overcast",
  45: "Foggy",
  48: "Foggy",
  51: "Drizzle",
  53: "Drizzle",
  55: "Drizzle",
  56: "Freezing Drizzle",
  57: "Freezing Drizzle",
  61: "Rainy",
  63: "Rainy",
  65: "Rainy",
  66: "Freezing Rain",
  67: "Freezing Rain",
  71: "Snowy",
  73: "Snowy",
  75: "Snowy",
  77: "Snowy",
  80: "Rain Showers",
  81: "Rain Showers",
  82: "Rain Showers",
  85: "Snow Showers",
  86: "Snow Showers",
  95: "Stormy",
  96: "Stormy",
  99: "Stormy",
};

const REFRESH_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes

interface WeatherState {
  temperature: number | null;
  weatherCondition: string;
  weatherIcon: ComponentType<LucideProps>;
}

export interface ResolvedLocation {
  lat: number;
  lon: number;
  city?: string;
}

function getWeatherIcon(
  condition: string,
  isDay = true,
): ComponentType<LucideProps> {
  switch (condition) {
    case "Clear":
    case "Mostly Clear":
      return isDay ? Sun : Moon;
    case "Partly Cloudy":
    case "Overcast":
      return Cloud;
    case "Foggy":
      return CloudFog;
    case "Drizzle":
    case "Freezing Drizzle":
      return CloudDrizzle;
    case "Rainy":
    case "Rain Showers":
    case "Freezing Rain":
      return CloudRain;
    case "Snowy":
    case "Snow Showers":
      return CloudSnow;
    case "Stormy":
      return CloudLightning;
    default:
      return Thermometer;
  }
}

async function fetchWeatherForCoords(
  latitude: number,
  longitude: number,
  unit: string,
): Promise<WeatherState> {
  const unitParam = unit === "fahrenheit" ? "&temperature_unit=fahrenheit" : "";
  const response = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,weather_code,is_day&timezone=auto${unitParam}`,
  );

  if (!response.ok) {
    throw new Error(`Weather API returned ${response.status}`);
  }

  const data = await response.json();

  if (typeof data?.current?.temperature_2m !== "number") {
    throw new Error("Invalid weather API response shape");
  }

  const temp = Math.round(data.current.temperature_2m);
  const code = data.current.weather_code;
  const condition = WMO_CODES[code] || "Unknown";
  const isDay = data.current.is_day === 1;

  return {
    temperature: temp,
    weatherCondition: condition,
    weatherIcon: getWeatherIcon(condition, isDay),
  };
}

const IP_LOCATION_KEY = "nuvoraos-weather-ip-location";

function rememberIpLocation(location: ResolvedLocation): ResolvedLocation {
  try {
    localStorage.setItem(IP_LOCATION_KEY, JSON.stringify(location));
  } catch {}
  return location;
}

function lastIpLocation(): ResolvedLocation | null {
  try {
    const saved = JSON.parse(localStorage.getItem(IP_LOCATION_KEY) ?? "null");
    return typeof saved?.lat === "number" && typeof saved?.lon === "number" ? saved : null;
  } catch {
    return null;
  }
}

export async function resolveLocation(): Promise<ResolvedLocation | null> {
  // 1. Check saved coordinates from settings or localStorage
  try {
    const settings = (await invoke("load_settings").catch(() => ({}))) as Record<
      string,
      any
    >;
    const savedLat =
      settings["nuvoraos-weather-lat"] ?? localStorage.getItem("nuvoraos-weather-lat");
    const savedLon =
      settings["nuvoraos-weather-lon"] ?? localStorage.getItem("nuvoraos-weather-lon");
    const savedCity =
      settings["nuvoraos-weather-city"] ?? localStorage.getItem("nuvoraos-weather-city");

    if (
      savedLat !== undefined && savedLat !== null && savedLat !== "" &&
      savedLon !== undefined && savedLon !== null && savedLon !== ""
    ) {
      const lat = parseFloat(String(savedLat));
      const lon = parseFloat(String(savedLon));
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        return {
          lat,
          lon,
          city: savedCity ? String(savedCity) : undefined,
        };
      }
    }
  } catch {
    // continue to IP geolocation
  }

  // 2. IP-based geolocation. Only providers that send
  // `Access-Control-Allow-Origin: *` are usable from the webview: the WebView2
  // fetch runs as http://tauri.localhost, so ipapi.co/freeipapi were rejected
  // by CORS and logged a red console error on every start (the weather simply
  // never resolved). geojs answers reliably and ipwho.is is the fallback; both
  // allow cross-origin reads.
  for (const provider of [
    { url: "https://get.geojs.io/v1/ip/geo.json", city: "city" },
    { url: "https://ipwho.is/", city: "city" },
  ]) {
    try {
      const res = await fetch(provider.url);
      if (!res.ok) continue;
      const data = await res.json();
      const lat = parseFloat(data.latitude ?? data.lat);
      const lon = parseFloat(data.longitude ?? data.lon);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        return rememberIpLocation({ lat, lon, city: data[provider.city] || undefined });
      }
    } catch {
      // try the next one
    }
  }

  return lastIpLocation();
}

async function persistWeather(
  temp: number | null,
  condition: string,
): Promise<void> {
  if (temp !== null) {
    invoke("save_setting", {
      key: "nuvoraos-weather-cached-temp",
      value: temp,
    }).catch(() => {});
  }
  if (condition) {
    invoke("save_setting", {
      key: "nuvoraos-weather-cached-condition",
      value: condition,
    }).catch(() => {});
  }
}

export function useWeather(enabled: boolean) {
  const [temperature, setTemperature] = useState<number | null>(() => {
    const cached = localStorage.getItem("nuvoraos-weather-cached-temp");
    if (cached === null || cached.trim() === "") return null;
    const n = Number(cached);
    return Number.isFinite(n) ? n : null;
  });
  const [weatherCondition, setWeatherCondition] = useState<string>(
    () => localStorage.getItem("nuvoraos-weather-cached-condition") || "",
  );
  const [weatherIcon, setWeatherIcon] = useState<ComponentType<LucideProps>>(
    () => Thermometer,
  );
  const [cityName, setCityName] = useState<string>(
    () => localStorage.getItem("nuvoraos-weather-city") || "",
  );
  const [tempUnit, setTempUnit] = useState<string>(
    () => localStorage.getItem("nuvoraos-temp-unit") || "celsius",
  );

  const tempUnitRef = useRef(tempUnit);
  tempUnitRef.current = tempUnit;

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const fetchSeqRef = useRef(0);
  const lastFetchedUnitRef = useRef<string | null>(null);

  // Core fetch + refresh logic
  const doFetch = useCallback(
    async (showStaleOnError = true, coords?: { lat: number; lon: number }, city?: string) => {
      if (!enabledRef.current) return;
      const seq = ++fetchSeqRef.current;

      try {
        const location = coords ? { ...coords, city: city } : await resolveLocation();
        if (!location || seq !== fetchSeqRef.current) return;
        const unitAtStart = tempUnitRef.current;
        const result = await fetchWeatherForCoords(
          location.lat,
          location.lon,
          unitAtStart,
        );
        if (seq !== fetchSeqRef.current) return;
        lastFetchedUnitRef.current = unitAtStart;

        setTemperature(result.temperature);
        setWeatherCondition(result.weatherCondition);
        setWeatherIcon(() => result.weatherIcon);
        persistWeather(result.temperature, result.weatherCondition);

        // Update city name if resolved from IP geolocation
        if (location.city) {
          setCityName(location.city);
          localStorage.setItem("nuvoraos-weather-city", location.city);
        }
      } catch (e) {
        console.warn("Weather fetch failed:", e);
        if (!showStaleOnError && import.meta.env.DEV) {
          const mockTemp = tempUnitRef.current === "fahrenheit" ? 72 : 22;
          setTemperature(mockTemp);
          setWeatherCondition("Partly Cloudy");
          setWeatherIcon(() => Cloud);
        }
      }
    },
    [],
  );

  // Load cached values from Tauri settings on mount
  useEffect(() => {
    invoke("load_settings")
      .then((settings: any) => {
        const cachedTemp =
          settings["nuvoraos-weather-cached-temp"] ??
          localStorage.getItem("nuvoraos-weather-cached-temp");
        if (cachedTemp !== undefined && cachedTemp !== null && String(cachedTemp).trim() !== "") {
          const n = Number(cachedTemp);
          if (Number.isFinite(n)) setTemperature(n);
        }
        const cachedCond =
          settings["nuvoraos-weather-cached-condition"] ??
          localStorage.getItem("nuvoraos-weather-cached-condition");
        if (cachedCond) {
          setWeatherCondition(String(cachedCond));
          setWeatherIcon(() => getWeatherIcon(String(cachedCond)));
        }
        const savedUnit =
          settings["nuvoraos-temp-unit"] ?? localStorage.getItem("nuvoraos-temp-unit");
        if (savedUnit) {
          setTempUnit(String(savedUnit));
        }
        const savedCity =
          settings["nuvoraos-weather-city"] ??
          localStorage.getItem("nuvoraos-weather-city");
        if (savedCity) {
          setCityName(String(savedCity));
        }
      })
      .catch(() => {});
  }, []);

  // Listen for temp unit changes
  useEffect(() => {
    const unlisten = listen<{ key: string; value: any }>(
      "settings-changed",
      (event) => {
        const { key, value } = event.payload;
        if (key === "nuvoraos-temp-unit") {
          setTempUnit(String(value));
        }
      },
    );
    const unlistenExternal = listen<{ key: string; value: any }>(
      "settings-external-changed",
      (event) => {
        const { key, value } = event.payload;
        if (key === "nuvoraos-temp-unit") {
          setTempUnit(String(value));
        }
      },
    );
    return () => {
      unlisten.then((fn) => fn());
      unlistenExternal.then((fn) => fn());
    };
  }, []);

  // Listen for instant refresh from Settings (direct Tauri event with coords)
  useEffect(() => {
    if (!enabled) return;

    const unlisten = listen<{ lat: number; lon: number; city?: string } | true>(
      "weather-refresh",
      (event) => {
        const payload = event.payload;
        if (
          payload &&
          typeof payload === "object" &&
          "lat" in payload &&
          "lon" in payload
        ) {
          doFetch(false, { lat: (payload as any).lat, lon: (payload as any).lon }, (payload as any).city);
        } else {
          doFetch(false);
        }
      },
    );
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [enabled, doFetch]);

  // Listen for city changes from Settings. The saved coordinates are read again on every refresh.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unlisten = listen<{ key: string; value: any }>(
      "settings-changed",
      (event) => {
        const { key, value } = event.payload;
        if (key === "nuvoraos-weather-city") {
          setCityName(String(value || ""));
        }
        if (key === "nuvoraos-weather-city" || key === "nuvoraos-weather-lat" || key === "nuvoraos-weather-lon") {
          clearTimeout(timer);
          timer = setTimeout(() => doFetch(false), 250);
        }
      },
    );
    return () => {
      clearTimeout(timer);
      unlisten.then((fn) => fn());
    };
  }, [doFetch]);

  // Initial fetch + 30-min interval
  useEffect(() => {
    if (!enabled) return;

    doFetch(false);

    const interval = setVisibleInterval(() => doFetch(false), REFRESH_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [enabled, doFetch]);

  // Re-fetch when temperature unit changes (without duplicating the mount fetch)
  useEffect(() => {
    if (!enabled) return;
    if (lastFetchedUnitRef.current === null || lastFetchedUnitRef.current === tempUnit) return;
    doFetch(true);
  }, [tempUnit, enabled, doFetch]);

  return {
    temperature,
    weatherCondition,
    weatherIcon,
    cityName,
    tempUnit,
  };
}
