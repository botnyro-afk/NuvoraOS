import { listen } from "@tauri-apps/api/event";
import "@fontsource/plus-jakarta-sans/400.css";
import "@fontsource/plus-jakarta-sans/400-italic.css";
import "@fontsource/plus-jakarta-sans/500.css";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/playfair-display/500-italic.css";
import "@fontsource/playfair-display/600-italic.css";

/**
 * Interface font.
 *
 * Every option is a plain CSS stack, so nothing is downloaded at runtime:
 * "modern" and "elegant" use the bundled fonts, the rest fall back to fonts
 * that ship with Windows (Impact for the GTA-style one, Consolas for tech).
 * All webfont files are bundled locally - no external font CDN is contacted.
 */
export type UiFont = "modern" | "classic" | "gta" | "elegant" | "tech";

export const UI_FONT_KEY = "nuvoraos-ui-font";

export interface UiFontOption {
  value: UiFont;
  labelKey: string;
  stack: string;
  extra: string;
}

export const UI_FONTS: UiFontOption[] = [
  {
    value: "modern",
    labelKey: "appearance.font.modern",
    stack:
      '"Anthropic Sans", "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", sans-serif',
    extra: "letter-spacing: -0.011em;",
  },
  {
    value: "classic",
    labelKey: "appearance.font.classic",
    stack: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    extra: "",
  },
  {
    value: "gta",
    labelKey: "appearance.font.gta",
    // Bahnschrift ships with Windows and reads like the condensed poster type
    // of the GTA covers without the eye strain Impact causes at small sizes.
    stack: 'Bahnschrift, "Segoe UI Variable Display", "Segoe UI Semibold", "Segoe UI", sans-serif',
    extra: "letter-spacing: 0.015em;",
  },
  {
    value: "elegant",
    labelKey: "appearance.font.elegant",
    stack: '"Playfair Display", Georgia, "Times New Roman", serif',
    extra: "letter-spacing: 0.004em;",
  },
  {
    value: "tech",
    labelKey: "appearance.font.tech",
    stack: '"Cascadia Code", "Cascadia Mono", Consolas, ui-monospace, monospace',
    extra: "",
  },
];

const FONT_VALUES = new Set<string>(UI_FONTS.map((option) => option.value));

let styleEl: HTMLStyleElement | null = null;

export function readUiFont(): UiFont {
  try {
    const saved = localStorage.getItem(UI_FONT_KEY) ?? "";
    return FONT_VALUES.has(saved) ? (saved as UiFont) : "modern";
  } catch {
    return "modern";
  }
}

export function applyUiFont(font: UiFont = readUiFont()) {
  const option = UI_FONTS.find((entry) => entry.value === font) ?? UI_FONTS[0];
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = "nuvoraos-ui-font";
    document.head.appendChild(styleEl);
  }
  // Include form controls so buttons, inputs and selects switch too.
  // Code / monospace surfaces set their own font-family directly and win.
  styleEl.textContent = [
    `html body,`,
    `html .nuvoraos,`,
    `html button,`,
    `html input,`,
    `html textarea,`,
    `html select,`,
    `html .dock-window body,`,
    `html .settings-container,`,
    `html .settings-app,`,
    `html .settings-main {`,
    `  font-family: ${option.stack} !important;`,
    `  -webkit-font-smoothing: antialiased;`,
    `  ${option.extra}`,
    `}`,
    `html .nuvoraos code,`,
    `html .agent-ask code,`,
    `html pre,`,
    `html code {`,
    `  font-family: ui-monospace, "Cascadia Mono", Consolas, monospace !important;`,
    `}`,
  ].join("\n");
  document.documentElement.dataset.uiFont = option.value;
}

let uiFontInitialized = false;

/** Applies the saved font now and follows changes made in the settings window. */
export function initUiFont() {
  applyUiFont();
  if (uiFontInitialized) return;
  uiFontInitialized = true;
  listen<{ key: string; value: unknown }>("settings-changed", (event) => {
    if (event.payload.key !== UI_FONT_KEY) return;
    const value = String(event.payload.value);
    try {
      localStorage.setItem(UI_FONT_KEY, value);
    } catch {
      /* ignore */
    }
    applyUiFont(FONT_VALUES.has(value) ? (value as UiFont) : "modern");
  }).catch(() => {});
}
