/**
 * setInterval for UI polling that has no value while nobody can see it.
 *
 * Two cases are skipped:
 *  - the page is in a background tab / window (`document.hidden`),
 *  - the automatic performance mode is on (`html.perf-lite`): a fullscreen game
 *    owns the machine and the dock/notch are hidden at the OS level, so waking
 *    up to fetch CPU/RAM, media sessions or wifi state only steals frame time.
 *
 * The interval keeps running, so the first tick after the game closes refreshes
 * everything immediately.
 */
export function setVisibleInterval(handler: () => void, ms: number): number {
  return window.setInterval(() => {
    if (document.hidden) return;
    if (document.documentElement.classList.contains("perf-lite")) return;
    handler();
  }, ms);
}

/**
 * setInterval for reporting the clickable region to Rust.
 *
 * This one must *not* stop when `document.hidden` is true: the dock and notch
 * are always-on-top panels that never have focus, and WebView2 reports some of
 * them as hidden even though they are plainly on screen. Skipping the tick
 * there froze the last reported rect, so the hit test kept using a stale (often
 * smaller, or off-window) rectangle and the surface went click-through right
 * where the user could see it.
 *
 * Performance mode still skips it: a fullscreen game has hidden the panels at
 * the OS level, so there is nothing to report.
 */
export function setRegionInterval(handler: () => void, ms: number): number {
  return window.setInterval(() => {
    if (document.documentElement.classList.contains("perf-lite")) return;
    handler();
  }, ms);
}
