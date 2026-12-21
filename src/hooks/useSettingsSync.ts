import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";

function convertSettingValue(value: any): any {
  if (value === "true") return true;
  if (value === "false") return false;
  // An empty field (a cleared API key, a model box the user emptied) must stay
  // an empty string. Number("") is 0, which used to turn it into a numeric 0
  // and break every text setting that was allowed to be blank.
  if (typeof value === "string" && value.trim() !== "" && !isNaN(Number(value))) {
    return Number(value);
  }
  return value;
}

/** Same serialization the settings snapshot uses, so an object value does not
 * become "[object Object]" in this window's localStorage copy. */
function storageText(value: any): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

/**
 * Centralized settings sync hook. Listens to:
 * - `settings-changed` — emitted by save_setting (nuvoraos keys, native values)
 * - `settings-external-changed` — emitted by file watcher for external edits (nuvoraos keys, string values)
 *
 * Both events use the same nuvoraos-prefixed keys (e.g. "nuvoraos-dock-enabled").
 * Values may pass through String() conversion in the frontend, producing
 * "true"/"false" strings — the hook auto-converts these to booleans.
 *
 * Uses a ref for handlers so listeners are registered once (not re-registered
 * on every render when a new object literal is passed).
 *
 * @param handlers - Map of nuvoraos-prefixed key → setter
 * @param deps - Optional additional dependency array
 */
export function useSettingsSync(
  handlers: Record<string, (value: any) => void>,
  deps?: React.DependencyList
) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    const unlistenSC = listen<{ key: string; value: any }>(
      "settings-changed",
      (event) => {
        const { key, value } = event.payload;
        try {
          if (value !== null && value !== undefined) {
            // Mirror the write into this window's localStorage. The sender already
            // persisted the same value, but WebView2 windows each keep their own
            // in-memory copy: the notch reading localStorage (theme, AI key, dock
            // delay, ...) could otherwise keep the stale value until a restart and
            // ignore the change the user just made in Settings.
            localStorage.setItem(key, storageText(value));
          } else if (value === null) {
            localStorage.removeItem(key);
          }
        } catch {
          // storage full or unavailable
        }
        const handler = handlersRef.current[key];
        if (handler && value !== undefined) {
          handler(value === null ? null : convertSettingValue(value));
        }
      }
    );

    const unlistenSEC = listen<{ key: string; value: any }>(
      "settings-external-changed",
      (event) => {
        const { key, value } = event.payload;
        try {
          if (value !== null && value !== undefined) {
            localStorage.setItem(key, storageText(value));
          } else if (value === null) {
            localStorage.removeItem(key);
          }
        } catch {
          // storage full or unavailable
        }

        const handler = handlersRef.current[key];
        if (handler && value !== undefined) {
          handler(value === null ? null : convertSettingValue(value));
        }
      }
    );

    return () => {
      unlistenSC.then((fn) => fn());
      unlistenSEC.then((fn) => fn());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps ?? []);
}
