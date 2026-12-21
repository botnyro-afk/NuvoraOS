/**
 * The list of status widgets and the shape of the saved layout.
 *
 * This lives on its own (instead of inside `StatusWidgetConfig.tsx`) because
 * the notch has to validate the same stored setting that the Settings page
 * edits. Importing the config component into the notch would drag @dnd-kit and
 * the whole settings UI into the always-running window, so the shared, tiny
 * pieces live here and both sides import them.
 */

export const WIDGET_IDS = [
  "weather",
  "prayer",
  "aqi",
  "battery",
  "cpu",
  "ram",
  "disk",
  "net",
  "uptime",
] as const;

export type WidgetId = (typeof WIDGET_IDS)[number];

const KNOWN = new Set<string>(WIDGET_IDS);

export interface WidgetConfig {
  left: string[];
  right: string[];
}

/**
 * Drop anything this build cannot draw and collapse duplicates.
 *
 * A saved layout can name a widget a build does not know (the user downgraded,
 * or edited settings.json by hand). Chips used to look the definition up with a
 * non-null assertion and crashed the Settings page; duplicated ids also collide
 * as React keys. `skipBattery` hides the battery widget on machines without a
 * battery, matching what the picker offers.
 */
export function sanitizeWidgetSide(ids: unknown, skipBattery = false): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (typeof id !== "string") continue;
    if (!KNOWN.has(id)) continue;
    if (skipBattery && id === "battery") continue;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function sanitizeWidgetConfig(cfg: unknown, skipBattery = false): WidgetConfig {
  const value = (cfg ?? {}) as { left?: unknown; right?: unknown };
  return {
    left: sanitizeWidgetSide(value.left, skipBattery),
    right: sanitizeWidgetSide(value.right, skipBattery),
  };
}

/** Parse a stored `nuvoraos-status-widgets` value, or null when it is unusable. */
export function parseWidgetConfig(raw: string | null | undefined, skipBattery = false): WidgetConfig | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const value = parsed as { left?: unknown; right?: unknown };
    if (!Array.isArray(value.left) || !Array.isArray(value.right)) return null;
    return sanitizeWidgetConfig(value, skipBattery);
  } catch {
    return null;
  }
}
