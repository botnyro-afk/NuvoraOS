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
 * "modern" (default) tries Anthropic Sans if installed, then uses bundled
 * Plus Jakarta Sans (full Turkish/latin-ext support, clean humanist feel).
 * "classic" removes every override so the original Inter-based look returns.
 * All webfont files are bundled locally — no external font CDN is contacted.
 */
export type UiFont = "modern" | "classic";

export const UI_FONT_KEY = "nuvoraos-ui-font";

const MODERN_STACK =
  '"Anthropic Sans", "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", sans-serif';

let styleEl: HTMLStyleElement | null = null;

export function readUiFont(): UiFont {
  try {
    return localStorage.getItem(UI_FONT_KEY) === "classic" ? "classic" : "modern";
  } catch {
    return "modern";
  }
}

export function applyUiFont(font: UiFont = readUiFont()) {
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = "nuvoraos-ui-font";
    // Include form controls so buttons, inputs and selects switch too.
    // Code / monospace surfaces set their own font-family directly and win.
    styleEl.textContent = [
      `html[data-ui-font="modern"] body,`,
      `html[data-ui-font="modern"] .nuvoraos,`,
      `html[data-ui-font="modern"] button,`,
      `html[data-ui-font="modern"] input,`,
      `html[data-ui-font="modern"] textarea,`,
      `html[data-ui-font="modern"] select,`,
      `html[data-ui-font="modern"] .dock-window body,`,
      `html[data-ui-font="modern"] .settings-container,`,
      `html[data-ui-font="modern"] .settings-app,`,
      `html[data-ui-font="modern"] .settings-main {`,
      `  font-family: ${MODERN_STACK} !important;`,
      `  -webkit-font-smoothing: antialiased;`,
      `  letter-spacing: -0.011em;`,
      `}`,
      `html[data-ui-font="modern"] .nuvoraos code,`,
      `html[data-ui-font="modern"] .agent-ask code,`,
      `html[data-ui-font="modern"] pre,`,
      `html[data-ui-font="modern"] code {`,
      `  font-family: ui-monospace, "Cascadia Mono", Consolas, monospace !important;`,
      `}`,
    ].join("\n");
    document.head.appendChild(styleEl);
  }
  document.documentElement.dataset.uiFont = font;
}

let uiFontInitialized = false;

/** Applies the saved font now and follows changes made in the settings window. */
export function initUiFont() {
  applyUiFont();
  if (uiFontInitialized) return;
  uiFontInitialized = true;
  listen<{ key: string; value: unknown }>("settings-changed", (event) => {
    if (event.payload.key !== UI_FONT_KEY) return;
    const v = String(event.payload.value);
    try {
      localStorage.setItem(UI_FONT_KEY, v);
    } catch {
      /* ignore */
    }
    applyUiFont(v === "classic" ? "classic" : "modern");
  }).catch(() => {});
}
