import { useEffect, useRef, useState } from "react";
import { resolveLocation } from "./useWeather";
import { setVisibleInterval } from "./visibleInterval";

/**
 * Air quality for the notch, from the same free Open-Meteo service the weather
 * widget already uses.
 *
 * European AQI is the scale Open-Meteo returns for Europe; it is 0–100+ where
 * anything under 20 is clean air. The widget shows that number and a level word,
 * so a bare "43" still means something at a glance.
 */
const REFRESH_INTERVAL_MS = 30 * 60 * 1000;
const CACHE_KEY = "nuvoraos-aqi-cache";

export type AqiLevel =
  | "good"
  | "fair"
  | "moderate"
  | "poor"
  | "veryPoor"
  | "extremelyPoor";

export interface AirQuality {
  aqi: number | null;
  pm25: number | null;
  uv: number | null;
  level: AqiLevel | null;
}

export function aqiLevel(aqi: number | null | undefined): AqiLevel | null {
  if (aqi === null || aqi === undefined || !Number.isFinite(aqi)) return null;
  if (aqi <= 20) return "good";
  if (aqi <= 40) return "fair";
  if (aqi <= 60) return "moderate";
  if (aqi <= 80) return "poor";
  if (aqi <= 100) return "veryPoor";
  return "extremelyPoor";
}

/** A dot colour per level, used by the notch chip and the tooltip. */
export const AQI_COLORS: Record<AqiLevel, string> = {
  good: "#34d399",
  fair: "#a3e635",
  moderate: "#fbbf24",
  poor: "#fb923c",
  veryPoor: "#f43f5e",
  extremelyPoor: "#a855f7",
};

const EMPTY: AirQuality = { aqi: null, pm25: null, uv: null, level: null };

function readCache(): AirQuality {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
    if (!raw || typeof raw.aqi !== "number") return EMPTY;
    return {
      aqi: raw.aqi,
      pm25: typeof raw.pm25 === "number" ? raw.pm25 : null,
      uv: typeof raw.uv === "number" ? raw.uv : null,
      level: aqiLevel(raw.aqi),
    };
  } catch {
    return EMPTY;
  }
}

function writeCache(next: AirQuality) {
  try {
    localStorage.setItem(
      CACHE_KEY,
      JSON.stringify({ aqi: next.aqi, pm25: next.pm25, uv: next.uv }),
    );
  } catch {
    /* storage disabled */
  }
}

async function fetchAirQuality(latitude: number, longitude: number): Promise<AirQuality> {
  const response = await fetch(
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${latitude}&longitude=${longitude}` +
      `&current=european_aqi,pm2_5,uv_index&timezone=auto`,
  );
  if (!response.ok) throw new Error(`Air quality API returned ${response.status}`);
  const data = await response.json();
  const current = data?.current;
  const aqi = typeof current?.european_aqi === "number" ? current.european_aqi : null;
  if (aqi === null) throw new Error("Invalid air quality response shape");
  return {
    aqi,
    pm25: typeof current.pm2_5 === "number" ? current.pm2_5 : null,
    uv: typeof current.uv_index === "number" ? current.uv_index : null,
    level: aqiLevel(aqi),
  };
}

export function useAirQuality(enabled: boolean) {
  const [state, setState] = useState<AirQuality>(readCache);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;

    const refresh = async () => {
      if (!enabledRef.current) return;
      try {
        const location = await resolveLocation();
        if (!location || cancelled) return;
        const next = await fetchAirQuality(location.lat, location.lon);
        if (cancelled) return;
        setState(next);
        writeCache(next);
      } catch {
        // Keep the last good reading; a missing widget is worse than a stale one.
      }
    };

    void refresh();
    const interval = setVisibleInterval(() => void refresh(), REFRESH_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [enabled]);

  return state;
}
