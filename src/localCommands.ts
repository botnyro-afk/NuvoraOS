import { invoke } from "@tauri-apps/api/core";

export type LocalCommandAction =
  | { kind: "calc"; expression: string; result: string }
  | { kind: "volume"; value: number }
  | { kind: "mute"; muted: boolean }
  | { kind: "brightness"; value: number }
  | { kind: "timer"; seconds: number; label: string }
  | { kind: "pomodoro" }
  | { kind: "wifi"; enabled: boolean }
  | { kind: "bluetooth"; enabled: boolean }
  | { kind: "dnd"; enabled: boolean }
  | { kind: "settings" }
  | { kind: "dock-toggle" }
  | { kind: "open-app"; query: string };

export interface LocalCommandHooks {
  onStartTimer?: (seconds: number) => void;
  onOpenPomodoro?: () => void;
  onDndChange?: (enabled: boolean) => void;
}

/**
 * Pure recursive-descent arithmetic parser (CSP-safe: zero `eval`/`Function`).
 */
export function evaluateMath(raw: string): string | null {
  let s = raw
    .trim()
    .replace(/^=/, "")
    .replace(/=$/, "")
    .trim()
    .replace(/,/g, ".")
    .replace(/×/g, "*")
    .replace(/÷/g, "/");

  if (!s || !/^[0-9+\-*/%^().\s]+$/.test(s) || !/[+\-*/%^]/.test(s)) {
    return null;
  }

  let pos = 0;
  const skip = () => {
    while (pos < s.length && s[pos] === " ") pos++;
  };

  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (true) {
      skip();
      const ch = s[pos];
      if (ch === "+" || ch === "-") {
        pos++;
        const right = parseTerm();
        if (right === null) return null;
        left = ch === "+" ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parsePower();
    if (left === null) return null;
    while (true) {
      skip();
      const ch = s[pos];
      if (ch === "*" || ch === "/" || ch === "%") {
        pos++;
        const right = parsePower();
        if (right === null) return null;
        if ((ch === "/" || ch === "%") && right === 0) return null;
        if (ch === "*") left *= right;
        else if (ch === "/") left /= right;
        else left %= right;
      } else {
        break;
      }
    }
    return left;
  };

  const parsePower = (): number | null => {
    const base = parseUnary();
    if (base === null) return null;
    skip();
    if (s[pos] === "^") {
      pos++;
      const exp = parsePower();
      if (exp === null) return null;
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number | null => {
    skip();
    if (s[pos] === "+") {
      pos++;
      return parseUnary();
    }
    if (s[pos] === "-") {
      pos++;
      const v = parseUnary();
      return v === null ? null : -v;
    }
    return parsePrimary();
  };

  const parsePrimary = (): number | null => {
    skip();
    if (s[pos] === "(") {
      pos++;
      const inner = parseExpr();
      skip();
      if (s[pos] !== ")") return null;
      pos++;
      return inner;
    }
    const start = pos;
    let dots = 0;
    while (pos < s.length && ((s[pos] >= "0" && s[pos] <= "9") || s[pos] === ".")) {
      if (s[pos] === ".") dots++;
      if (dots > 1) return null;
      pos++;
    }
    if (pos === start) return null;
    const num = Number(s.slice(start, pos));
    return Number.isFinite(num) ? num : null;
  };

  const value = parseExpr();
  skip();
  if (value === null || pos !== s.length || !Number.isFinite(value)) return null;
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100000) / 100000);
}

function normalizeTr(s: string): string {
  return s
    .trim()
    .replace(/İ/g, "i")
    .replace(/I/g, "ı")
    .toLowerCase()
    .replace(/\u0307/g, "")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c");
}

function parseBoolWord(word: string): boolean | null {
  if (/^(on|ac|enable|enabled|true|1)$/.test(word)) return true;
  if (/^(off|kapat|disable|disabled|false|0)$/.test(word)) return false;
  return null;
}

export function parseLocalCommand(raw: string): LocalCommandAction | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1. Math expression (with trailing/leading '=' or pure arithmetic)
  if (trimmed.endsWith("=") || trimmed.startsWith("=") || /^[0-9+\-*/%^().\s×÷,]+$/.test(trimmed)) {
    const res = evaluateMath(trimmed);
    if (res !== null) {
      return { kind: "calc", expression: trimmed.replace(/[=\s]+$/g, "").replace(/^=/, "").trim(), result: res };
    }
  }

  const norm = normalizeTr(trimmed);

  // 2. Mute / Unmute
  if (/^(mute|sessiz|sesi kapat|ses kapat)$/.test(norm)) {
    return { kind: "mute", muted: true };
  }
  if (/^(unmute|sesi ac|ses ac)$/.test(norm)) {
    return { kind: "mute", muted: false };
  }

  // 3. Volume N (0..100)
  const volMatch = norm.match(/^(?:volume|vol|ses|sesi)\s+(\d{1,3})\s*%?(?:\s+yap)?$/);
  if (volMatch) {
    const n = Math.max(0, Math.min(100, parseInt(volMatch[1], 10)));
    return { kind: "volume", value: n / 100 };
  }

  // 4. Brightness N (0..100)
  const brightMatch = norm.match(/^(?:brightness|bright|parlaklik)\s+(\d{1,3})\s*%?(?:\s+yap)?$/);
  if (brightMatch) {
    const n = Math.max(0, Math.min(100, parseInt(brightMatch[1], 10)));
    return { kind: "brightness", value: n };
  }

  // 5. Timer
  const timerPrefix = norm.match(
    /^(?:timer|countdown|zamanlayici|sayac)\s+(\d{1,4})\s*(s|sec|secs|second|seconds|sn|saniye|m|min|mins|minute|minutes|dk|dakika|h|hr|hrs|hour|hours|sa|saat)?$/
  );
  const timerSuffix = norm.match(
    /^(\d{1,4})\s*(s|sec|sn|saniye|m|min|dk|dakika|h|hr|sa|saat)\s+(?:timer|zamanlayici|sayac)$/
  );
  const tm = timerPrefix || timerSuffix;
  if (tm) {
    const amount = Math.max(1, parseInt(tm[1], 10));
    const unit = tm[2] || "m";
    let mult = 60;
    if (/^(s|sec|secs|second|seconds|sn|saniye)$/.test(unit)) mult = 1;
    else if (/^(h|hr|hrs|hour|hours|sa|saat)$/.test(unit)) mult = 3600;
    const seconds = Math.min(24 * 3600, amount * mult);
    const label = mult === 1 ? `${amount}s` : mult === 3600 ? `${amount}h` : `${amount}m`;
    return { kind: "timer", seconds, label };
  }

  // 6. Pomodoro / Focus
  if (/^(pomodoro|focus|odaklan|odak)$/.test(norm)) {
    return { kind: "pomodoro" };
  }

  // 7. Connectivity & System Toggles
  const wifiMatch = norm.match(/^(?:wi-?fi)\s+(on|off|ac|kapat|enable|disable)$/);
  if (wifiMatch) {
    const en = parseBoolWord(wifiMatch[1]);
    if (en !== null) return { kind: "wifi", enabled: en };
  }

  const btMatch = norm.match(/^(?:bluetooth|bt)\s+(on|off|ac|kapat|enable|disable)$/);
  if (btMatch) {
    const en = parseBoolWord(btMatch[1]);
    if (en !== null) return { kind: "bluetooth", enabled: en };
  }

  const dndMatch = norm.match(/^(?:dnd|do not disturb|rahatsiz etme)\s+(on|off|ac|kapat|enable|disable)$/);
  if (dndMatch) {
    const en = parseBoolWord(dndMatch[1]);
    if (en !== null) return { kind: "dnd", enabled: en };
  }

  if (/^(settings|ayarlar|open settings|ayarlari ac)$/.test(norm)) {
    return { kind: "settings" };
  }

  if (/^(dock|toggle dock|dock ac|dock kapat)$/.test(norm)) {
    return { kind: "dock-toggle" };
  }

  // 8. Open app: "open spotify", "launch code", "spotify aç", "aç spotify"
  const openPrefix = trimmed.match(/^(?:open|launch|start|run|aç|ac)\s+(.+)$/i);
  if (openPrefix && openPrefix[1].trim().length >= 2) {
    return { kind: "open-app", query: openPrefix[1].trim() };
  }
  const openSuffix = trimmed.match(/^(.+?)\s+(?:aç|ac)$/i);
  if (openSuffix && openSuffix[1].trim().length >= 2) {
    return { kind: "open-app", query: openSuffix[1].trim() };
  }

  return null;
}

interface InstalledAppEntry {
  name: string;
  path: string;
  args?: string;
}

export async function executeLocalCommand(
  action: LocalCommandAction,
  hooks: LocalCommandHooks = {}
): Promise<string> {
  switch (action.kind) {
    case "calc":
      return `**${action.expression} = ${action.result}**`;

    case "volume": {
      await invoke("set_volume", { volume: action.value });
      return `Volume set to **${Math.round(action.value * 100)}%**`;
    }

    case "mute": {
      await invoke("set_volume", { volume: action.muted ? 0 : 0.5 });
      return action.muted ? "Audio **muted** (0%)" : "Audio **unmuted** (50%)";
    }

    case "brightness": {
      await invoke("set_brightness", { brightness: action.value });
      return `Brightness set to **${action.value}%**`;
    }

    case "timer": {
      hooks.onStartTimer?.(action.seconds);
      return `Timer started for **${action.label}**`;
    }

    case "pomodoro": {
      hooks.onOpenPomodoro?.();
      return "Opened **Focus / Pomodoro** panel";
    }

    case "wifi": {
      await invoke("set_wifi_state", { enabled: action.enabled });
      return `Wi-Fi **${action.enabled ? "enabled" : "disabled"}**`;
    }

    case "bluetooth": {
      await invoke("set_bluetooth_state", { enabled: action.enabled });
      return `Bluetooth **${action.enabled ? "enabled" : "disabled"}**`;
    }

    case "dnd": {
      await invoke("set_dnd_enabled", { enabled: action.enabled });
      hooks.onDndChange?.(action.enabled);
      return `Do Not Disturb **${action.enabled ? "on" : "off"}**`;
    }

    case "settings": {
      await invoke("open_settings_window");
      return "Opened **Settings**";
    }

    case "dock-toggle": {
      const enabled = localStorage.getItem("nuvoraos-dock-enabled") !== "false";
      const next = !enabled;
      localStorage.setItem("nuvoraos-dock-enabled", String(next));
      await invoke("save_setting", { key: "nuvoraos-dock-enabled", value: String(next) });
      await invoke("toggle_dock", { enable: next });
      return `Dock **${next ? "shown" : "hidden"}**`;
    }

    case "open-app": {
      const apps = await invoke<InstalledAppEntry[]>("get_installed_apps").catch(() => []);
      const q = normalizeTr(action.query);
      const exact = apps.find((a) => normalizeTr(a.name) === q);
      const starts = exact ?? apps.find((a) => normalizeTr(a.name).startsWith(q));
      const contains = starts ?? apps.find((a) => normalizeTr(a.name).includes(q));
      if (!contains) {
        return `Could not find app matching **"${action.query}"**`;
      }
      await invoke("open_app", { appName: contains.path, args: contains.args ?? null });
      return `Launched **${contains.name}**`;
    }
  }
}
