/**
 * Settings cache shared by every window.
 *
 * Each window keeps a copy of the settings in `localStorage` so a surface can
 * paint the right theme, opacity and accent on its very first frame, before its
 * own `load_settings` call resolves. `hydrateStorageFromSettings` fills that
 * copy from one backend snapshot so every window agrees with every other one
 * instead of briefly showing a hardcoded fallback.
 */

const PREFIX = "nuvoraos-";

/**
 * Fired on `window` after the snapshot has been written.
 *
 * `storage` does not fire for writes made by the same document, and a window
 * that mounted before its `load_settings` resolved would otherwise keep the
 * value it read on mount forever - the notch used to sit on "auto" (snow in
 * December) until some unrelated settings event happened to arrive. Hooks that
 * cache a setting in `useState` listen for this and re-read.
 */
export const SETTINGS_HYDRATED_EVENT = "nuvoraos-settings-hydrated";

export function hydrateStorageFromSettings(settings: Record<string, unknown>): void {
  try {
    for (const key of Object.keys(settings)) {
      if (!key.startsWith(PREFIX)) continue;
      const value = settings[key];
      if (value === null || value === undefined) continue;
      const text = typeof value === "string" ? value : JSON.stringify(value);
      localStorage.setItem(key, text);
    }
  } catch {
    // Storage disabled: the in-memory settings still apply.
  }
  try {
    window.dispatchEvent(new Event(SETTINGS_HYDRATED_EVENT));
  } catch {
    // No window (tests, SSR): nothing to notify.
  }
}
