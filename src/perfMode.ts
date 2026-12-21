import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

let styleEl: HTMLStyleElement | null = null;
let pauseAnimations = true;

function ensureStyle() {
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = "nuvoraos-perf-lite";
    document.head.appendChild(styleEl);
  }
  // Backdrop blur is the expensive part: every blurred surface forces the
  // compositor to re-read the pixels behind it every frame. While a game owns
  // the screen there is nothing behind the dock worth blurring, so drop it and
  // shorten transitions. Releasing compositor layers (`will-change`) keeps
  // hidden windows from waking the GPU at all.
  //
  // Pausing CSS animations is only safe for the dock/notch: those windows are
  // hidden by game_boost, so a frozen entrance animation cannot be seen. The
  // overlay still shows volume/brightness OSDs during a game, so it keeps its
  // animations (otherwise an opacity animation would freeze at 0 and the card
  // would never appear).
  styleEl.textContent = `
    html.perf-lite *,
    html.perf-lite *::before,
    html.perf-lite *::after {
      backdrop-filter: none !important;
      -webkit-backdrop-filter: none !important;
      transition-duration: 1ms !important;
      transition-delay: 0ms !important;
      will-change: auto !important;
    }
    ${
      pauseAnimations
        ? `html.perf-lite *,
    html.perf-lite *::before,
    html.perf-lite *::after {
      animation-play-state: paused !important;
    }`
        : ""
    }
  `;
}

export function applyPerfMode(on: boolean) {
  ensureStyle();
  document.documentElement.classList.toggle("perf-lite", on);
}

let gpuStyleEl: HTMLStyleElement | null = null;

/**
 * Software-rendering mode.
 *
 * "Maximum memory saving" (`nuvoraos-ram-ultra`) starts WebView2 with
 * `--disable-gpu`. That removes the GPU process (~150 MB) but moves every
 * composite to the CPU. The glass surfaces and the ambient album glow then
 * cost far more than the GPU they replaced: opening a panel, switching apps or
 * pressing Win+D repaints them from scratch and the whole app feels laggy.
 *
 * Dropping the blurred layers keeps the flat tint and the layout, so the app
 * stays fast without giving the memory back.
 */
function ensureGpuStyle() {
  if (gpuStyleEl) return;
  gpuStyleEl = document.createElement("style");
  gpuStyleEl.id = "nuvoraos-gpu-off";
  gpuStyleEl.textContent = `
    html.gpu-off *,
    html.gpu-off *::before,
    html.gpu-off *::after {
      backdrop-filter: none !important;
      -webkit-backdrop-filter: none !important;
    }
    /* A 360x220 bitmap blurred by 52px, repainted on every frame while the
       music panel animates. Nearly free on the GPU, a stall without one. */
    html.gpu-off .notch-ambient-glow {
      display: none !important;
    }
    html.gpu-off .album-art-glow-bg {
      display: none !important;
    }
  `;
  document.head.appendChild(gpuStyleEl);
}

export function applyGpuOffMode(on: boolean) {
  ensureGpuStyle();
  document.documentElement.classList.toggle("gpu-off", on);
}

let autoEngaged = false;
let manualEngaged = typeof localStorage !== "undefined" && localStorage.getItem("nuvoraos-fps-boost-throttled") === "true";
/** True while the backend is in anti-cheat silent mode for a fullscreen game. */
let gameCompat = false;

export function isGameCompatActive() {
  return gameCompat;
}

function updateEffectiveMode() {
  const active = autoEngaged || manualEngaged;
  applyPerfMode(active);
}

/**
 * Auto & manual performance mode listener. A fullscreen game makes the backend send
 * `perf-mode`; while it is on we drop the blur work the compositor would
 * otherwise do every frame for windows nobody can see. Manual FPS Boost toggle
 * syncs via `settings-changed` with key `nuvoraos-fps-boost-throttled`.
 *
 * `pauseAnimations` is true for the dock/notch renderers (hidden during a
 * game) and false for the overlay, whose OSD has to stay visible.
 */
export function initPerfMode(pauseAnimationsForWindow = true) {
  pauseAnimations = pauseAnimationsForWindow;
  ensureStyle();

  manualEngaged = typeof localStorage !== "undefined" && localStorage.getItem("nuvoraos-fps-boost-throttled") === "true";

  const unlistenPerf = listen<boolean>("perf-mode", (event) => {
    autoEngaged = !!event.payload;
    updateEffectiveMode();
  });

  const unlistenGameCompat = listen<boolean>("game-compat", (event) => {
    gameCompat = !!event.payload;
  });

  const unlistenSettings = listen<{ key: string; value: any }>("settings-changed", (event) => {
    if (event.payload.key === "nuvoraos-fps-boost-throttled") {
      manualEngaged = event.payload.value === true || event.payload.value === "true";
      updateEffectiveMode();
    }
  });

  // Sync in case the mode engaged before this window finished loading.
  invoke<boolean>("get_perf_mode")
    .then((on) => {
      autoEngaged = !!on;
      updateEffectiveMode();
    })
    .catch(() => {});
  invoke<boolean>("get_game_compat")
    .then((on) => {
      gameCompat = !!on;
    })
    .catch(() => {});

  updateEffectiveMode();

  return () => {
    unlistenPerf.then((off) => off()).catch(() => {});
    unlistenGameCompat.then((off) => off()).catch(() => {});
    unlistenSettings.then((off) => off()).catch(() => {});
  };
}
