/**
 * Prayer times, computed on the device (no network, no API key).
 *
 * Standard solar-position method with the Diyanet angles (Fajr 18°, Isha 17°,
 * Shafi'i Asr). Results are within a couple of minutes of the published
 * tables, which is what a glanceable notch widget needs.
 */

export type PrayerKey = "fajr" | "sunrise" | "dhuhr" | "asr" | "maghrib" | "isha";
export const PRAYER_KEYS: PrayerKey[] = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"];

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
const sin = (d: number) => Math.sin(d * D2R);
const cos = (d: number) => Math.cos(d * D2R);
const tan = (d: number) => Math.tan(d * D2R);
const asin = (x: number) => Math.asin(x) * R2D;
const acos = (x: number) => Math.acos(x) * R2D;
const atan2 = (y: number, x: number) => Math.atan2(y, x) * R2D;
const acot = (x: number) => Math.atan(1 / x) * R2D;
const fix = (a: number, m: number) => {
  const r = a - m * Math.floor(a / m);
  return r < 0 ? r + m : r;
};

function julian(y: number, m: number, d: number): number {
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const a = Math.floor(y / 100);
  const b = 2 - a + Math.floor(a / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + b - 1524.5;
}

function sunPosition(jd: number): { decl: number; eqt: number } {
  const D = jd - 2451545.0;
  const g = fix(357.529 + 0.98560028 * D, 360);
  const q = fix(280.459 + 0.98564736 * D, 360);
  const L = fix(q + 1.915 * sin(g) + 0.02 * sin(2 * g), 360);
  const e = 23.439 - 0.00000036 * D;
  const ra = fix(atan2(cos(e) * sin(L), cos(L)) / 15, 24);
  return { decl: asin(sin(e) * sin(L)), eqt: q / 15 - ra };
}

/** Times (as local `Date`s) for the calendar day of `day` at the given coordinates. */
export function computePrayerTimes(day: Date, lat: number, lon: number): Record<PrayerKey, Date> {
  const jd = julian(day.getFullYear(), day.getMonth() + 1, day.getDate()) - lon / (15 * 24);
  const utcMidnight = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());

  const noon = (t: number) => fix(12 - sunPosition(jd + t).eqt, 24);
  const angleTime = (angle: number, t: number, ccw: boolean) => {
    const { decl } = sunPosition(jd + t);
    const x = (-sin(angle) - sin(decl) * sin(lat)) / (cos(decl) * cos(lat));
    const clamped = Math.max(-1, Math.min(1, x));
    const h = acos(clamped) / 15;
    return noon(t) + (ccw ? -h : h);
  };
  const asrTime = (t: number) => {
    const { decl } = sunPosition(jd + t);
    const angle = -acot(1 + tan(Math.abs(lat - decl)));
    return angleTime(angle, t, false);
  };

  const hours: Record<PrayerKey, number> = {
    fajr: angleTime(18, 5 / 24, true),
    sunrise: angleTime(0.833, 6 / 24, true),
    dhuhr: noon(12 / 24),
    asr: asrTime(13 / 24),
    maghrib: angleTime(0.833, 18 / 24, false),
    isha: angleTime(17, 18 / 24, false),
  };

  const out = {} as Record<PrayerKey, Date>;
  for (const k of PRAYER_KEYS) {
    // Compute directly from UTC midnight to avoid DST ±1h shifts and
    // post-midnight Isha wrapping back to the morning of the same day.
    out[k] = new Date(utcMidnight + Math.round((hours[k] - lon / 15) * 3600) * 1000);
  }
  return out;
}

/** The first time still ahead of `now`, rolling over to tomorrow's Fajr after Isha. */
export function nextPrayer(now: Date, lat: number, lon: number): { key: PrayerKey; at: Date } {
  const today = computePrayerTimes(now, lat, lon);
  for (const k of PRAYER_KEYS) {
    if (today[k].getTime() > now.getTime()) return { key: k, at: today[k] };
  }
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return { key: "fajr", at: computePrayerTimes(tomorrow, lat, lon).fajr };
}
