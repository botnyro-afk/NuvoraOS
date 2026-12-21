/**
 * The snowball the pointer rolls along the ridge.
 *
 * Kept out of the render component so the behaviour can be simulated and
 * tested on its own: it is all plain numbers, no DOM and no React.
 *
 * The rules that matter:
 *
 * - The ball is *held* while the hand is anywhere on the ridge. It is only set
 *   down once the hand has been away (or perfectly still) for a while, so it
 *   never vanishes under a parked cursor and never gets stuck forever either.
 * - The hand has to actually *move* to gather snow (`CLUMP_MIN_SPEED`, in
 *   pixels per second, so it does not depend on how often the mouse reports).
 * - It grows by the distance it rolls, never by the number of mouse events,
 *   so the same sweep fills the same ball on any mouse or refresh rate.
 * - It chases the hand fast enough that a normal sweep leaves no visible gap.
 */

export interface ClumpSpec {
  active: boolean;
  /** Collected mass, 0..1. Drives the radius and how many crumbs show. */
  mass: number;
  x: number;
  /** Where the hand is pulling the ball; `x` chases it, so it rolls. */
  tx: number;
  /** Ridge line, recomputed every frame so a resized bar keeps the ball down. */
  y: number;
  rot: number;
  /** `performance.now()` of the last moment the hand was on the ridge. */
  touchAt: number;
  /** `performance.now()` of the last moment the hand was moving on the ridge. */
  moveAt: number;
  /** Eased opacity, so it grows in and settles out softly. */
  alpha: number;
  /** Seconds left before another ball may be rolled. */
  cooldown: number;
  /** Mass gained per pixel rolled; set from the surface width (see `touchClump`). */
  pickup: number;
}

/** Hand speed, px/s, below which snow is carved but not gathered. */
export const CLUMP_MIN_SPEED = 45;
/** Keep the ball at the hand even during a hard flick (px/s). */
const CLUMP_MAX_ROLL = 6000;
/** Time after the last movement during which the ball still gathers (ms). */
const CLUMP_FEED_MS = 180;
/** Time the hand may be away before the ball is set down (ms). */
export const CLUMP_SETTLE_MS = 900;
const RADIUS_MIN = 4.5;
const RADIUS_SPAN = 7.5;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Radius of the ball at a given mass. */
export function clumpRadius(mass: number): number {
  return RADIUS_MIN + RADIUS_SPAN * clamp(mass, 0, 1);
}

export interface TouchInput {
  /** Pointer x in layer coordinates. */
  x: number;
  /** Pointer speed in px/s (not px per event: those differ by report rate). */
  velocity: number;
  now: number;
  width: number;
}

/**
 * The hand is on the ridge. Starts a ball if there is none, keeps it held and
 * points it at the hand. Gathering only starts once `velocity` is high enough.
 */
export function touchClump(c: ClumpSpec, i: TouchInput): void {
  const x = clamp(i.x, 8, Math.max(8, i.width - 8));
  if (!c.active) {
    // A slow hover only carves snow; it must not summon a ball by accident.
    if (i.velocity < CLUMP_MIN_SPEED) return;
    c.active = true;
    c.mass = 0;
    c.alpha = 0;
    c.rot = 0;
    c.x = x;
    // A full ball has to be reachable on the surface it is rolled on, and it
    // must not take the whole bar: one comfortable sweep is enough. The notch
    // pill is only ~200 px wide, so the distance scales with the width.
    c.pickup = 1 / Math.max(110, i.width * 0.55);
  }
  c.tx = x;
  c.touchAt = i.now;
  if (i.velocity >= CLUMP_MIN_SPEED) c.moveAt = i.now;
}

export interface ClumpStep {
  /** Distance the ball actually rolled this frame. */
  dist: number;
  /** Radius at the new mass. */
  radius: number;
  /** True when the ball should be set down this frame. */
  release: boolean;
}

/**
 * One frame of the ball. The caller sets it down (and decides between a
 * snowman and a drift) when `release` comes back true.
 */
export function stepClump(
  c: ClumpSpec,
  now: number,
  dt: number,
  ridgeY: number,
  outward: 1 | -1,
  fullMass: number
): ClumpStep {
  const maxStep = Math.max(1, CLUMP_MAX_ROLL * dt);
  const before = c.x;
  c.x += clamp(c.tx - c.x, -maxStep, maxStep);
  const dist = Math.abs(c.x - before);

  // Grow by the distance rolled, and only while the hand is still moving: a
  // ball that is carried without rolling (e.g. a slow drag) does not swell.
  if (now - c.moveAt <= CLUMP_FEED_MS) {
    c.mass = clamp(c.mass + dist * (c.pickup || 1 / 486), 0, 1);
  }

  const radius = clumpRadius(c.mass);
  c.rot += ((c.x - before) / Math.max(1.5, radius)) * 57.2958;
  // Glued to the ridge: the ball rests on the snow.
  c.y = ridgeY + outward * radius * 0.56;

  const release =
    // A full ball is set down the moment it is full: waiting for the hand to
    // stop made the snowman feel like it arrived late.
    c.mass >= fullMass ||
    // Anything else is set down when the hand leaves (or rests) for a moment,
    // so the ball never sticks to the cursor forever.
    now - c.touchAt > CLUMP_SETTLE_MS;

  return { dist, radius, release };
}

/**
 * Estimated pointer speed in px/s from two samples. `dtMs` is the time between
 * the two pointer events; a zero gap (some drivers, some synthetic events)
 * falls back to a 60 Hz frame so the number stays sane.
 */
export function pointerSpeed(dx: number, dy: number, dtMs: number): number {
  const s = Math.max(0.5, dtMs);
  return (Math.hypot(dx, dy) / s) * 1000;
}
