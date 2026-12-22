import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { dateLocale } from "../i18n";
import {
  useAudioReactive,
  useFrostSpread,
  usePetSettings,
  useSeason,
  usePetPreview,
  type SeasonEffect,
} from "../season";
import {
  pointerSpeed,
  stepClump,
  touchClump,
  type ClumpSpec,
} from "./clumpSim";
import { DEV_UNLOCK, entitlementHasAudioReactive, entitlementHasTheme, useEntitlements } from "../store/entitlements";
import { isPremiumTheme } from "../store/catalog";
import {
  addHappiness,
  broadcastPetState,
  happinessLevel,
  isMorning,
  isNight,
  PET_HAPPINESS_EVENT,
  PET_PLAY_EVENT,
  PET_TREAT_EVENT,
  petMoodTier,
  readHappiness,
  recordPetLove,
  syncPetStateFromPayload,
  usePetAmbient,
  type PetDress,
  type PetSyncPayload,
} from "../petBehaviour";
import { renderThemePetSvg } from "./petArt";
import { drawFrostSpread } from "./frostSpread";
import { activatePackStyle, getLoadedPack, getPackVineFilter, useInstalledPacks } from "../packs/packStore";
import { renderPerimeterLayersFromBlueprint } from "../packs/perimeterEngine";
import { AURORA_BLUEPRINT } from "../packs/auroraBlueprint";
import "../season.css";

// The Rust idle freeze holds `window.requestAnimationFrame` while the machine
// is idle so background loops stop burning CPU. The season layer is the one
// exception: its falling snow, garland and theme twinkle are what the notch is
// for, and freezing them reads as the app hanging. The freeze keeps the real
// browser callbacks on `__nuvoraosIdleState`, so resolve them on every call: the
// lazy SeasonLayer chunk can load after the freeze hook was already installed
// (first panel open) and a module-load capture would only get the parked hook.
type IdleFreezeState = {
  rafOrig?: (cb: FrameRequestCallback) => number;
  rafCaf?: (id: number) => void;
};
function seasonRaf(cb: FrameRequestCallback): number {
  const state = (window as Window & { __nuvoraosIdleState?: IdleFreezeState }).__nuvoraosIdleState;
  return state?.rafOrig ? state.rafOrig(cb) : window.requestAnimationFrame(cb);
}
function seasonCancelRaf(id: number) {
  const state = (window as Window & { __nuvoraosIdleState?: IdleFreezeState }).__nuvoraosIdleState;
  if (state?.rafCaf) state.rafCaf(id);
  else window.cancelAnimationFrame(id);
}
/** Themes that paint the rolling snow surface (and build snowmen). */
function isSnowSurface(season: SeasonEffect | null | undefined): boolean {
  return season === "snow";
}

type Props = {
  /** Legacy count knobs kept compatible across Dock / App / preview callers. */
  density?: number;
  pile?: number;
  scatter?: boolean;
  paused?: boolean;
  /** Host corner radius in px; perimeter vines & frost wrap this exact contour. */
  radius?: number;
  /** Surface attachment edge: `"top"` = floating/bottom bar; `"bottom"` = top-of-screen bezel notch. */
  edge?: "top" | "bottom";
  /** Dock sits flush at screen bottom: omit bottom edge strokes & bottom hanging ornaments. */
  openBottom?: boolean;
  className?: string;
  /**
   * Store preview only: paint this theme instead of the saved one, so a locked
   * theme can be shown before it is bought. `undefined` keeps the normal
   * settings-driven behaviour.
   */
  seasonOverride?: SeasonEffect | null;
  /** Store preview only: force the theme's pet on/off regardless of settings. */
  petOverride?: boolean;
  /** Store preview only: pet size multiplier. */
  petScaleOverride?: number;
  /**
   * Bump this when the host's contents changed in a way the ResizeObserver may
   * miss (dock icons added or removed while the pill animates). It forces one
   * exact re-measure so the theme never keeps the previous row's silhouette.
   */
  revision?: number;
};

type EdgeZone = "top" | "bottom" | "left" | "right" | "corner";

interface PerimSample {
  x: number;
  y: number;
  nx: number;
  ny: number;
  tx: number;
  ty: number;
  zone: EdgeZone;
}

interface CornerRadii {
  tl: number;
  tr: number;
  br: number;
  bl: number;
}

interface IcicleSpec {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  phase: number;
}

interface FallingParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  scale: number;
  swayPhase: number;
  swayAmp: number;
  variant: number;
  alpha: number;
}

interface ScatteredParticle {
  active: boolean;
  kind: "snow" | "shard" | "droplet" | "leaf" | "petal" | "dust" | "ink" | "spark" | "wine" | "ember" | "glow";
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  scale: number;
  life: number;
  maxLife: number;
  variant: number;
}

interface RippleSpec {
  active: boolean;
  x: number;
  y: number;
  age: number;
  maxAge: number;
  maxR: number;
}

/** One leaf (or petal) resting in the heap at the edge. */
interface PileLeaf {
  active: boolean;
  x: number;
  y: number;
  rot: number;
  scale: number;
  variant: number;
  /** Seconds since it landed; drives the short settle-in. */
  age: number;
}

/**
 * Easter egg: a full snowball is set down on the ridge and stacked into a
 * snowman. Three balls, a scarf, coal eyes, a carrot and a hat. It then stays
 * exactly where it was built; clicking it bursts it apart, the scarf and hat
 * drop onto the bar and are gone a moment later.
 *
 * Everything hangs off `PET_SYSTEM_ENABLED` (covers both the Snowman and the
 * Great Wave Crab pet), so this can become a paid extra later without touching
 * the simulation: replace the constant with the licence check and all pets
 * are off for everyone else.
 */
export const PET_SYSTEM_ENABLED = true;
const SNOWMAN_ENABLED = PET_SYSTEM_ENABLED;
/** Seconds spent stacking the three balls. */
const SNOWMAN_BUILD = 0.85;
/** Collected mass a ball needs before it is worth a snowman. */
const SNOWMAN_MIN_MASS = 0.95;
/** How many snowmen can stand on one surface at the same time. */
const SNOWMAN_MAX = 2;
/** Pieces a burst snowman throws: three balls, a hat and a scarf. */
const MAX_POP_PIECES = 5;
/** How long the hat and scarf sit on the bar before they disappear. */
const POP_REST_CLOTH = 1.9;
/** Snowballs are just snow: they vanish quickly and feed the bank. */
const POP_REST_BALL = 0.45;
const POP_GRAVITY = 640;

type PetMood = "roam" | "happy" | "alert" | "curled" | "tongue" | "webdrop" | "startle" | "sweat" | "tired";

interface CrabSpec {
  active: boolean;
  x: number;
  dir: 1 | -1;
  speed: number;
  walkPhase: number;
  pauseTimer: number;
  hopY: number;
  hopVy: number;
  mood: PetMood;
  moodTimer: number;
  petCooldown: number;
  roamTime: number;
  transferOutTimer: number;
  webDropY: number;
  scaleBoost: number;
  /** Asleep after a long idle stretch or on a quiet night. */
  sleeping: boolean;
  /** While > 0 the pet was just woken and stays up regardless of idleness. */
  awakeFor: number;
  /** Floating heart timer triggered when the pet is loved/clicked. */
  heartTimer: number;
  /** Multi-heart burst timer for celebratory affection combos. */
  heartBurstTimer: number;
  /** Cozy glow/squish timer after petting or rubbing. */
  pettedTimer: number;
  /** Consecutive pets within 3.5s for combo reactions. */
  petStreak: number;
  lastPetAt: number;
  /** Short speech bubble text & timer for warm user bonding. */
  speechText: string;
  speechTimer: number;
}

interface SnowmanSpec {
  active: boolean;
  /** 0..1 stacking progress; the three balls appear in order. */
  build: number;
  /** Eased opacity, so it fades in when it is stacked. */
  alpha: number;
  x: number;
  /** Ridge line, recomputed every frame so a resized bar keeps its footing. */
  y: number;
}

/** One piece of a snowman that has just been clicked. */
interface PopPiece {
  active: boolean;
  kind: "ball" | "hat" | "scarf";
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  size: number;
  landed: boolean;
  bounces: number;
  /** Seconds left sitting on the bar before it fades. */
  rest: number;
  alpha: number;
  /**
   * A full snowball tipped over the front edge by someone who has not unlocked
   * the snowman yet: it keeps falling past the bar instead of settling on it.
   */
  dropOff?: boolean;
}

const MAX_FALLING = 20;
const MAX_SCATTERED = 38;
const MAX_RIPPLES = 8;
const MAX_CLUMP_PARTS = 8;
const MAX_TUMBLEWEEDS = 2;

interface TumbleweedSpec {
  active: boolean;
  x: number;
  dir: 1 | -1;
  speed: number;
  rot: number;
  hopY: number;
  hopVy: number;
  scale: number;
  cooldown: number;
}
/** Short pause between one ball being set down and the next being rolled. */
const CLUMP_COOLDOWN = 0.7;
const MAX_PILE = 84;
/** Half-width of one heap on the ridge, in px. */
const PILE_SPREAD = 44;
/** How high a heap may grow before leaves slide off it. */
const PILE_HEIGHT = 9.5;
const DRIFT_BIN_PX = 2;
const PERIM_PAD = 18;
const STATIC_PAD_X = 36;
const STATIC_PAD_Y = 56;
const RASTER_CACHE_MAX = 2;
const MOTION_PAINT_MS = 20;

const BUILTIN_VINE_FILTERS: Partial<Record<SeasonEffect, string>> = {
  gilded: "drop-shadow(0 0 5px rgba(255, 200, 90, 0.4))",
  eclipse: "drop-shadow(0 2px 5px rgba(0, 0, 0, 0.95)) drop-shadow(0 0 3px rgba(220, 232, 250, 0.28))",
  helios: "drop-shadow(0 1.5px 3px rgba(70, 40, 5, 0.55)) drop-shadow(0 0 6px rgba(245, 185, 53, 0.38))",
  aurora: "drop-shadow(0 1.5px 3px rgba(4, 14, 28, 0.7)) drop-shadow(0 0 6px rgba(46, 230, 166, 0.36)) drop-shadow(0 0 9px rgba(129, 140, 248, 0.24))",
};

function getVineFilter(season: SeasonEffect | null | undefined): string {
  if (!season) return "";
  return BUILTIN_VINE_FILTERS[season] ?? getPackVineFilter(season);
}

interface RasterEntry {
  canvas: HTMLCanvasElement | null;
  w: number;
  h: number;
  cssW: number;
  cssH: number;
  dynamicSvg: string;
}

async function rasterizeStaticSvg(
  staticSvg: string,
  W: number,
  H: number,
  filterCss: string,
  dpr: number
): Promise<HTMLCanvasElement | null> {
  if (!staticSvg) return null;
  const cssW = Math.ceil(W + STATIC_PAD_X * 2);
  const cssH = Math.ceil(H + STATIC_PAD_Y * 2);
  const physW = Math.max(1, Math.round(cssW * dpr));
  const physH = Math.max(1, Math.round(cssH * dpr));
  const styleTag = filterCss ? `<style>.season-perim-vine{filter:${filterCss}}</style>` : "";
  const doc =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${physW}" height="${physH}" ` +
    `viewBox="${-STATIC_PAD_X} ${-STATIC_PAD_Y} ${cssW} ${cssH}" overflow="visible">` +
    `${styleTag}${staticSvg}</svg>`;
  const blob = new Blob([doc], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("svg_image_load_failed"));
      img.src = url;
    });
    if (typeof img.decode === "function") {
      try {
        await img.decode();
      } catch {
        /* already loaded via onload */
      }
    }
    const offCanvas = document.createElement("canvas");
    offCanvas.width = physW;
    offCanvas.height = physH;
    const ctx = offCanvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, physW, physH);
    return offCanvas;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Sampling rate of the garland's ambient loops.
 *
 * A pack's twinkles and sways are 4–8 second drifts on ornaments a few pixels
 * across. Handing them to the compositor means the whole ornament SVG — well
 * over a thousand nodes — is invalidated on every display frame, which measured
 * at more than half a core while the notch was open. Stepping them by hand at
 * this rate paints them a dozen times a second instead of a hundred and twenty;
 * at these speeds nothing about the motion changes to the eye.
 */
const AMBIENT_STEP_MS = 1000 / 12;
const AMBIENT_STEP_IDLE_MS = 250;

/**
 * Simulation rate cap for the falling particles, separate from the display
 * refresh rate. On a 144/165 Hz panel the original rAF loop ran the whole
 * physics + DOM write pass on every display frame, which cost ~2 cores of
 * renderer + GPU time for snow drifting at a few pixels per frame. Sampling at
 * ~70 Hz (every second frame on a 144 Hz screen) still looks continuous while
 * halving the work, both when the user is active and while idle.
 */
const AMBIENT_FRAME_MS = 1000 / 60;

/**
 * How long the box has to be still before the ambient animations are taken over.
 * Capturing them means walking the whole ornament tree, which must not happen
 * while the open/close spring is rebuilding that tree every frame.
 */
const AMBIENT_SETTLE_MS = 180;


function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function seededNoise(i: number, seed: number): number {
  const s = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/** Snow amount (in "bin units") that counts as a completely full bank. */
const DRIFT_FULL = 24;

/**
 * The silhouette of a settled bank: broad lobes, drifts and dips. This is what
 * the crest follows, so it stays wavy for ever. Deriving the height straight
 * from the accumulated amount used to flatten the whole bank into one level
 * plateau once every bin had reached its cap.
 */
function buildDriftProfile(count: number): Float32Array {
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const u = i / Math.max(1, count - 1);
    out[i] = clamp(
      0.5 +
        0.28 * Math.sin(u * Math.PI * 2.6 + 0.4) +
        0.18 * Math.cos(u * Math.PI * 6.1 + 1.1) +
        0.09 * Math.sin(u * Math.PI * 11.3 + 2.4) +
        0.045 * Math.cos(u * Math.PI * 19.4 + 0.7),
      0.04,
      1
    );
  }
  return out;
}

/** Linear resample, so the bank survives the surface changing width. */
function resampleBins(src: Float32Array, count: number): Float32Array {
  const out = new Float32Array(count);
  if (src.length === 0) return out;
  if (src.length === count) {
    out.set(src);
    return out;
  }
  for (let i = 0; i < count; i++) {
    const u = (i / Math.max(1, count - 1)) * (src.length - 1);
    const a = Math.floor(u);
    const b = Math.min(src.length - 1, a + 1);
    const f = u - a;
    out[i] = src[a] * (1 - f) + src[b] * f;
  }
  return out;
}

/**
 * Accumulated snow lives outside React state: the shell hides and re-creates the
 * notch/dock windows, so a remount would otherwise start the bank over from a
 * fresh dusting. The map is per webview, so one key per season is enough.
 */
const driftStore = new Map<string, Float32Array>();

/** Spawns up to `count` loose particles, reusing the fixed pool. */
function spawnScattered(
  sim: { scattered: ScatteredParticle[] },
  kind: ScatteredParticle["kind"],
  x: number,
  y: number,
  vxBias: number,
  vyBias: number,
  count: number
): void {
  let spawned = 0;
  for (let i = 0; i < sim.scattered.length && spawned < count; i++) {
    const sp = sim.scattered[i];
    if (sp.active) continue;
    sp.active = true;
    sp.kind = kind;
    sp.x = x + (Math.random() - 0.5) * 8;
    sp.y = y + (Math.random() - 0.5) * 6;
    sp.vx = vxBias * 0.35 + (Math.random() - 0.5) * 78;
    sp.vy =
      kind === "shard"
        ? 25 + Math.random() * 55
        : vyBias * 0.25 - 32 - Math.random() * 48;
    sp.rot = Math.random() * 360;
    sp.vr = (Math.random() - 0.5) * 420;
    sp.scale = kind === "shard" ? 0.75 + Math.random() * 0.45 : 0.65 + Math.random() * 0.55;
    sp.life = 0;
    sp.maxLife = 0.55 + Math.random() * 0.45;
    sp.variant = spawned % 3;
    spawned++;
  }
}

/** Drops `count` leaves around `x` on the ridge, piled into a mound.
 *
 * The shape is what makes a heap look like a heap: a low mound with a peak in
 * the middle that tapers to nothing at the sides. Each new leaf is dropped on
 * top of whatever is already under it, so the heap grows by layers instead of
 * filling a band with randomly floating leaves, and it stops growing once a
 * column reaches the height the mound allows at that offset.
 */
function pileLeaf(
  pile: PileLeaf[],
  ridgeEdge: "top" | "bottom",
  w: number,
  h: number,
  x: number,
  count: number
): void {
  if (w < 20) return;
  const liftOf = (s: PileLeaf) => (ridgeEdge === "bottom" ? s.y - h : -s.y);
  // Every drop has its own shape: a heap that always peaks dead centre and is
  // always exactly PILE_SPREAD wide looks stamped. The peak leans, the width
  // breathes, and a few leaves land well outside it like real strays.
  const lean = (Math.random() - 0.5) * PILE_SPREAD * 0.3;
  const spread = PILE_SPREAD * (0.85 + Math.random() * 0.25);
  const peak = PILE_HEIGHT * (0.88 + Math.random() * 0.18);
  let placed = 0;
  for (let attempt = 0; attempt < count * 10 && placed < count; attempt++) {
    // Two uniforms summed: leaves gather towards the middle of the heap.
    const stray = Math.random() < 0.03;
    const dx = stray
      ? (Math.random() < 0.5 ? -1 : 1) * spread * (1.05 + Math.random() * 0.35)
      : lean + (Math.random() + Math.random() - 1) * spread;
    const t = Math.min(1, Math.abs(dx - lean) / spread);
    // Height this offset may reach: full at the peak, tapering to the sides with
    // a soft, slightly uneven shoulder rather than a perfect parabola.
    const shoulder = 1 - t * t * (0.68 + Math.random() * 0.26);
    const ceiling = peak * Math.max(0.12, shoulder);
    const px = clamp(x + dx, 3, w - 3);

    // Stacking on a column that already has leaves nudges the new one sideways,
    // so the heap settles as a loose carpet instead of one tall tower.
    let near = 0;
    for (let i = 0; i < pile.length; i++) {
      const s = pile[i];
      if (s.active && Math.abs(s.x - px) <= 8) near++;
    }
    const jitter = near === 0 ? (Math.random() - 0.5) * 2.2 : (Math.random() - 0.5) * 4.2;
    // The leaf rests at the clamped spot, so the column under it has to be
    // measured there and not at `px`. Near an edge the clamp collapses many
    // different `px` values onto the same x; measuring before the clamp let a
    // narrow (collapsed) bar build one tall column at its very end.
    const slotX = clamp(px + jitter, 10, w - 10);

    // A leaf lies on what is already below it, so look up the local column.
    let top = 0;
    for (let i = 0; i < pile.length; i++) {
      const s = pile[i];
      if (!s.active || Math.abs(s.x - slotX) > 7) continue;
      const l = liftOf(s);
      if (l > top) top = l;
    }
    const nextLift = top + 1.55 + Math.random() * 0.95;
    // The heap has no room left here: let this leaf slide off the side. Strays
    // used to skip this check, so on the clamped edge column they stacked
    // without any limit at all and grew a 100+ px tower of leaves.
    if (nextLift > ceiling) continue;

    let slot: PileLeaf | null = null;
    for (let i = 0; i < pile.length; i++) {
      if (!pile[i].active) {
        slot = pile[i];
        break;
      }
    }
    if (!slot) return;

    slot.active = true;
    slot.x = slotX;
    slot.y = ridgeEdge === "bottom" ? h + nextLift : -nextLift;
    // A settled leaf lies mostly flat with a slight tilt. Fully random angles
    // read as confetti, not as leaves resting on each other; a rare upright one
    // catches on the heap and reads as depth.
    const upright = Math.random() < 0.12;
    const base = Math.random() < 0.5 ? 0 : 180;
    slot.rot = upright ? base + 90 + (Math.random() - 0.5) * 40 : base + (Math.random() - 0.5) * 62;
    slot.scale = 0.72 + Math.random() * 0.46;
    slot.variant = Math.floor(Math.random() * 4);
    slot.age = 0;
    placed++;
  }
}

/** Removes the oldest-looking leaves from the heap around `x`. */
function knockLeaves(
  pile: PileLeaf[],
  ridgeEdge: "top" | "bottom",
  w: number,
  h: number,
  x: number,
  y: number,
  radius: number,
  count: number
): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  if (w < 20) return out;
  const rx = Math.max(16, radius);
  const ry = Math.max(14, radius * 0.8);
  for (let i = 0; i < pile.length && out.length < count; i++) {
    const slot = pile[i];
    if (!slot.active) continue;
    if (Math.abs(slot.x - x) > rx) continue;
    // A pile leaf sits at most a few dozen px off the ridge; measure from there
    // so the hit area is the heap itself and not the whole bar.
    const ridge = ridgeEdge === "bottom" ? h : 0;
    if (Math.abs(slot.y - ridge) > 26) continue;
    if (Math.abs(slot.y - y) > ry + 18) continue;
    slot.active = false;
    slot.age = 0;
    out.push({ x: slot.x, y: slot.y });
  }
  return out;
}

function resolveCorners(W: number, H: number, fallbackR: number, hostCorners?: CornerRadii): CornerRadii {
  const maxR = Math.min(W, H) * 0.5;
  const base = hostCorners ?? { tl: fallbackR, tr: fallbackR, br: fallbackR, bl: fallbackR };
  return {
    tl: clamp(base.tl, 0, maxR),
    tr: clamp(base.tr, 0, maxR),
    br: clamp(base.br, 0, maxR),
    bl: clamp(base.bl, 0, maxR),
  };
}

interface ContourModel {
  /** Closed rounded rectangle: the whole border is drawn around the surface. */
  closed: boolean;
  edge: "top" | "bottom";
  openBottom: boolean;
}

/**
 * Computes clockwise point, outward normal `(nx, ny)`, and tangent `(tx, ty)`
 * around a rounded rectangle `(0, 0, W, H)` supporting independent corner radii.
 * When the surface is a panel that touches the screen edge (`closed === false`),
 * the attachment edge is skipped so nothing is stroked into empty space or cut
 * off at the monitor border.
 */
function samplePerimeter(dist: number, W: number, H: number, c: CornerRadii, m: ContourModel): PerimSample {
  void m;
  // Always walk the FULL border: `contourSpan` decides which part of it is
  // visible, so distances stay consistent no matter which edge is attached.
  const topLen = Math.max(0, W - c.tl - c.tr);
  const rightLen = Math.max(0, H - c.tr - c.br);
  const botLen = Math.max(0, W - c.br - c.bl);
  const leftLen = Math.max(0, H - c.bl - c.tl);

  const arcTR = 0.5 * Math.PI * c.tr;
  const arcBR = 0.5 * Math.PI * c.br;
  const arcBL = 0.5 * Math.PI * c.bl;
  const arcTL = 0.5 * Math.PI * c.tl;

  const total = topLen + rightLen + botLen + leftLen + arcTR + arcBR + arcBL + arcTL;
  if (total <= 0) {
    return { x: 0, y: 0, nx: 0, ny: -1, tx: 1, ty: 0, zone: "top" };
  }

  let d = ((dist % total) + total) % total;

  if (d <= topLen) {
    return { x: c.tl + d, y: 0, nx: 0, ny: -1, tx: 1, ty: 0, zone: "top" };
  }
  d -= topLen;

  if (d <= arcTR && c.tr > 0) {
    const a = -Math.PI * 0.5 + (d / arcTR) * (Math.PI * 0.5);
    const nx = Math.cos(a);
    const ny = Math.sin(a);
    return { x: W - c.tr + c.tr * nx, y: c.tr + c.tr * ny, nx, ny, tx: -ny, ty: nx, zone: "corner" };
  }
  d -= arcTR;

  if (d <= rightLen) {
    return { x: W, y: c.tr + d, nx: 1, ny: 0, tx: 0, ty: 1, zone: "right" };
  }
  d -= rightLen;

  if (d <= arcBR && c.br > 0) {
    const a = (d / arcBR) * (Math.PI * 0.5);
    const nx = Math.cos(a);
    const ny = Math.sin(a);
    return { x: W - c.br + c.br * nx, y: H - c.br + c.br * ny, nx, ny, tx: -ny, ty: nx, zone: "corner" };
  }
  d -= arcBR;

  if (d <= botLen) {
    return { x: W - c.br - d, y: H, nx: 0, ny: 1, tx: -1, ty: 0, zone: "bottom" };
  }
  d -= botLen;

  if (d <= arcBL && c.bl > 0) {
    const a = Math.PI * 0.5 + (d / arcBL) * (Math.PI * 0.5);
    const nx = Math.cos(a);
    const ny = Math.sin(a);
    return { x: c.bl + c.bl * nx, y: H - c.bl + c.bl * ny, nx, ny, tx: -ny, ty: nx, zone: "corner" };
  }
  d -= arcBL;

  if (d <= leftLen) {
    return { x: 0, y: H - c.bl - d, nx: -1, ny: 0, tx: 0, ty: -1, zone: "left" };
  }
  d -= leftLen;

  if (c.tl > 0) {
    const a = Math.PI + (d / Math.max(1e-4, arcTL)) * (Math.PI * 0.5);
    const nx = Math.cos(a);
    const ny = Math.sin(a);
    return { x: c.tl + c.tl * nx, y: c.tl + c.tl * ny, nx, ny, tx: -ny, ty: nx, zone: "corner" };
  }

  return { x: 0, y: 0, nx: 0, ny: -1, tx: 1, ty: 0, zone: "top" };
}

function perimeterLength(W: number, H: number, c: CornerRadii, m: ContourModel): number {
  void m;
  // Full rounded-rectangle perimeter; see `samplePerimeter`. Each rounded corner
  // replaces two straight segments (2r) with a quarter arc (¤Çr/2).
  const rSum = c.tl + c.tr + c.br + c.bl;
  return 2 * Math.max(0, W) + 2 * Math.max(0, H) - 2 * rSum + 0.5 * Math.PI * rSum;
}

/**
 * The open "U" that hugs a panel which touches the screen edge: it starts on one
 * side of the attachment edge and ends on the other, going through both corners.
 * Returns `[startDistance, spanLength]` along the perimeter walk.
 */
function contourSpan(W: number, H: number, c: CornerRadii, m: ContourModel): [number, number] {
  const total = perimeterLength(W, H, c, m);
  if (m.closed) return [0, total];

  const topLen = Math.max(0, W - c.tl - c.tr);
  const rightLen = Math.max(0, H - c.tr - c.br);
  const botLen = Math.max(0, W - c.br - c.bl);
  const leftLen = Math.max(0, H - c.bl - c.tl);
  const arcTR = 0.5 * Math.PI * c.tr;
  const arcBR = 0.5 * Math.PI * c.br;
  const arcBL = 0.5 * Math.PI * c.bl;
  const arcTL = 0.5 * Math.PI * c.tl;

  // Dock / bottom-attached panel: start low on the left flank, end low on the right.
  // The left flank is the LAST walk segment (right before the top-left arc), so
  // "78% up the flank" must be measured from the flank start, not from `total`.
  const dockStart = total - arcTL - leftLen * 0.22;
  const dockSpan = leftLen * 0.22 + arcTL + topLen + arcTR + rightLen * 0.78;

  // Notch hanging from the top edge: the free edge is the bottom one, so start
  // high on the right flank, sweep through bottom corners, end high on the left.
  const notchStart = topLen + arcTR + rightLen * 0.12;
  const notchSpan = rightLen * 0.88 + arcBR + botLen + arcBL + leftLen * 0.88;

  return m.edge === "bottom" && !m.openBottom ? [notchStart, notchSpan] : [dockStart, dockSpan];
}

/**
 * The vine wraps the WHOLE visible border of the surface, not a decorative arc.
 * Only the straight edge glued to the monitor bezel is skipped (the notch's top
 * edge / the dock's bottom edge); the two corners that meet that bezel are still
 * covered, so the stem climbs up the flanks and turns over the corner instead of
 * stopping halfway and leaving a bare gap.
 */
function vineSpan(W: number, H: number, c: CornerRadii, m: ContourModel): [number, number] {
  const total = perimeterLength(W, H, c, m);
  if (m.closed) return [0, total];

  const topLen = Math.max(0, W - c.tl - c.tr);
  const botLen = Math.max(0, W - c.br - c.bl);
  const leftLen = Math.max(0, H - c.bl - c.tl);
  const rightLen = Math.max(0, H - c.tr - c.br);
  const arcTR = 0.5 * Math.PI * c.tr;
  const arcBR = 0.5 * Math.PI * c.br;
  const arcBL = 0.5 * Math.PI * c.bl;
  const arcTL = 0.5 * Math.PI * c.tl;

  if (m.edge === "bottom" && !m.openBottom) {
    // Notch: its top edge is against the top bezel. Walk from the top-right
    // corner, all the way around the free bottom edge, and finish on the
    // top-left corner.
    return [topLen, arcTR + rightLen + arcBR + botLen + arcBL + leftLen + arcTL];
  }

  // Dock: its bottom edge is against the bottom bezel. Walk up the left flank
  // from the screen edge, over the top, and down the right flank back to it.
  return [total - arcTL - leftLen, leftLen + arcTL + topLen + arcTR + rightLen];
}

/**
 * Natural organic vine growth for the notch: NOT a symmetrical frame. The vine
 * enters from one side, meanders along the free edge with varying density, then
 * trails off before reaching the other corner. Some patches dense with leaves,
 * others bare stem, like real ivy climbing a garden wall.
 */
function naturalVineSpan(W: number, H: number, c: CornerRadii, m: ContourModel): [number, number] {
  const total = perimeterLength(W, H, c, m);
  if (m.closed) return [0, total];

  const topLen = Math.max(0, W - c.tl - c.tr);
  const botLen = Math.max(0, W - c.br - c.bl);
  const leftLen = Math.max(0, H - c.bl - c.tl);
  const rightLen = Math.max(0, H - c.tr - c.br);
  const arcTR = 0.5 * Math.PI * c.tr;
  const arcBR = 0.5 * Math.PI * c.br;
  const arcBL = 0.5 * Math.PI * c.bl;
  const arcTL = 0.5 * Math.PI * c.tl;

  if (m.edge === "bottom" && !m.openBottom) {
    // Notch hanging from the top bezel: the free bottom edge is where the vine
    // grows. It also climbs into both bottom corners and a little way up each
    // flank, so the growth looks like ivy that came over the edge instead of a
    // garland glued to one line. Asymmetric entry/exit keeps it grown, not drawn.
    const cornerRun = clamp(H * 0.26, 22, 140);
    const startRun = Math.min(rightLen, cornerRun * (0.7 + seededNoise(1, 3) * 0.9));
    const endRun = Math.min(leftLen, cornerRun * (0.5 + seededNoise(2, 7) * 0.8));
    const start = topLen + arcTR + Math.max(0, rightLen - startRun);
    const span = startRun + arcBR + botLen + arcBL + endRun;
    return [start, Math.min(span, total)];
  }

  if (m.edge === "top" && !m.openBottom) {
    // Same panel, but docked to the bottom-right corner of the screen: now the
    // free edge is the TOP one. Mirrored walk: come up the left flank, over the
    // top edge, drop down the right flank.
    const cornerRun = clamp(H * 0.26, 22, 140);
    const startRun = Math.min(leftLen, cornerRun * (0.6 + seededNoise(3, 5) * 0.9));
    const endRun = Math.min(rightLen, cornerRun * (0.5 + seededNoise(4, 9) * 0.8));
    const start = topLen + arcTR + rightLen + arcBR + botLen + arcBL + Math.max(0, leftLen - startRun);
    const span = startRun + arcTL + topLen + arcTR + endRun;
    return [start, Math.min(span, total)];
  }

  // Dock: full wrap as before.
  return vineSpan(W, H, c, m);
}

/**
 * Generates perimeter decoration for free themes directly and delegates any
 * paid/external theme pack to the pure-data blueprint engine.
 */
function buildPerimeterLayers(
  season: SeasonEffect,
  W: number,
  H: number,
  c: CornerRadii,
  m: ContourModel,
  uid: string,
  motionLite = false
): { staticSvg: string; dynamicSvg: string } {
  if (W < 24 || H < 18) return { staticSvg: "", dynamicSvg: "" };
  const total = perimeterLength(W, H, c, m);
  if (total < 40) return { staticSvg: "", dynamicSvg: "" };
  if (season === "snow") return { staticSvg: "", dynamicSvg: "" };

  if (isPremiumTheme(season)) {
    const pack = getLoadedPack(season);
    if (!pack?.perimeter) return { staticSvg: "", dynamicSvg: "" };
    const res = renderPerimeterLayersFromBlueprint(pack.perimeter, W, H, c, m, uid, {
      samplePerimeter,
      perimeterLength,
      contourSpan,
      vineSpan,
      naturalVineSpan,
      seededNoise,
      clamp,
    }, motionLite);
    return { staticSvg: res.staticSvg, dynamicSvg: res.dynamicSvg };
  }

  if (season === "aurora") {
    const res = renderPerimeterLayersFromBlueprint(AURORA_BLUEPRINT, W, H, c, m, uid, {
      samplePerimeter,
      perimeterLength,
      contourSpan,
      vineSpan,
      naturalVineSpan,
      seededNoise,
      clamp,
    }, motionLite);
    return { staticSvg: res.staticSvg, dynamicSvg: res.dynamicSvg };
  }

  const { closed, edge, openBottom } = m;
  const topFlush = edge === "bottom" && !closed;
  const isNotch = !closed && !openBottom;
  const fmt = (n: number) => n.toFixed(1);
  const [spanStart, spanLen] = isNotch ? naturalVineSpan(W, H, c, m) : vineSpan(W, H, c, m);

  const vineClosed = spanLen >= total - 0.5;
  const step = motionLite ? 3.5 : 2.5;
  const segCount = Math.max(motionLite ? 36 : 48, Math.round(spanLen / step));
  const aPts: { x: number; y: number; zone: string }[] = [];
  const bPts: { x: number; y: number }[] = [];

  for (let i = 0; i <= segCount; i++) {
    const d = spanStart + (i / segCount) * spanLen;
    const p = samplePerimeter(d, W, H, c, m);
    const wA = 1.45 * Math.sin(d * 0.115) + 0.45 * Math.sin(d * 0.29) + 0.35;
    const wB = 1.25 * Math.cos(d * 0.115 + 0.9) + 0.35 * Math.cos(d * 0.23) + 0.7;
    const clampInward = (off: number) => {
      if (topFlush && p.zone === "top") return clamp(off, -0.3, 0.7);
      if (p.zone === "corner") return clamp(off, -0.35, 1.35);
      if (p.zone === "top" || p.zone === "bottom") return clamp(off, -0.45, 2.0);
      return clamp(off, -0.7, 2.5);
    };
    aPts.push({ x: p.x + p.nx * clampInward(wA), y: p.y + p.ny * clampInward(wA), zone: p.zone });
    bPts.push({ x: p.x + p.nx * clampInward(wB), y: p.y + p.ny * clampInward(wB) });
  }

  const stemPrimary =
    season === "rain" ? "#1f6b31"
    : season === "blossom" ? "#5a3a2c"
    : season === "gilded" ? "#8a5a12"
    : season === "gta6" ? "#5c1140"
    : season === "vice" ? "#3b0f5e"
    : "#6b3d1c";
  const stemSecondary =
    season === "rain" ? "#43a556"
    : season === "blossom" ? "#8a5c47"
    : season === "gilded" ? "#d9a52e"
    : season === "gta6" ? "#ff2d95"
    : season === "vice" ? "#e0218a"
    : "#a2682f";
  const stemHighlight =
    season === "rain" ? "#b6f5c2"
    : season === "blossom" ? "#d9b8a2"
    : season === "gilded" ? "#ffe8a3"
    : season === "gta6" ? "#9df3ff"
    : season === "vice" ? "#ff8a5c"
    : "#f0bd7a";

  const stemClose = vineClosed ? " Z" : "";
  const fadePx = clamp(H * 0.55, 40, 210);
  const spanRamp = (t: number) => {
    const d = t * spanLen;
    const head = clamp(d / fadePx, 0, 1);
    const tail = clamp((spanLen - d) / fadePx, 0, 1);
    const sm = (v: number) => v * v * (3 - 2 * v);
    return sm(head) * sm(tail);
  };
  const fadeAt = isNotch ? spanRamp : () => 1;

  const runs: { from: number; to: number }[] = [];
  {
    const MAX_PTS = 26;
    let start = 0;
    for (let i = 1; i < aPts.length; i++) {
      if (aPts[i].zone !== aPts[start].zone || i - start >= MAX_PTS) {
        runs.push({ from: start, to: i });
        start = i;
      }
    }
    runs.push({ from: start, to: aPts.length - 1 });
  }

  const stemDefs: string[] = [];
  const stemChunks: string[] = [];
  const pathOf = (pts: { x: number; y: number }[], g: { from: number; to: number }, close: string) =>
    "M " + pts.slice(g.from, g.to + 1).map((q) => `${fmt(q.x)},${fmt(q.y)}`).join(" L ") + close;

  for (const g of runs) {
    const o0 = fadeAt(g.from / segCount);
    const o1 = fadeAt(g.to / segCount);
    if (Math.max(o0, o1) <= 0.012) continue;
    const dA = pathOf(aPts, g, g.to === aPts.length - 1 ? stemClose : "");
    const dB = pathOf(bPts, g, g.to === bPts.length - 1 ? stemClose : "");
    const stemShadow =
      season === "gilded" ? "rgba(60,38,4,0.4)"
      : season === "eclipse" ? "rgba(0,0,0,0.78)"
      : season === "helios" ? "rgba(120,72,8,0.36)"
      : season === "gta6" ? "rgba(45,0,32,0.4)"
      : season === "vice" ? "rgba(20,0,25,0.42)"
      : "rgba(16,10,5,0.26)";
    // Vice follows the GTA VI logo: violet at the top of the screen, magenta
    // in the middle, sunset orange at the bottom.
    const sunT = clamp(((aPts[g.from].y + aPts[g.to].y) / 2) / Math.max(1, H), 0, 1);
    const neonHighlight =
      season === "vice"
        ? sunT < 0.34
          ? "#b26bff"
          : sunT < 0.67
            ? "#ff4fa3"
            : "#ff9a5c"
        : stemHighlight;
    const layers =
      `<path d="${dA}" fill="none" stroke="${stemShadow}" stroke-width="${season === "eclipse" ? 5.4 : 5.0}" stroke-linejoin="round"/>` +
      `<path d="${dA}" fill="none" stroke="${stemPrimary}" stroke-width="${season === "eclipse" ? 2.8 : 2.2}" stroke-linejoin="round"/>` +
      `<path d="${dB}" fill="none" stroke="${stemSecondary}" stroke-width="1.5" stroke-linejoin="round" opacity="0.95"/>` +
      `<path d="${dB}" fill="none" stroke="${neonHighlight}" stroke-width="${season === "eclipse" || season === "helios" ? 0.7 : 0.6}" stroke-linejoin="round" opacity="${season === "eclipse" || season === "helios" ? 0.78 : 0.68}"/>`;

    const A = aPts[g.from];
    const B = aPts[g.to];
    const chord = Math.hypot(B.x - A.x, B.y - A.y);
    if (o0 >= 0.995 && o1 >= 0.995) {
      stemChunks.push(`<g>${layers}</g>`);
    } else if (chord < 0.6 || motionLite) {
      stemChunks.push(`<g opacity="${(motionLite ? (o0 + o1) * 0.5 : Math.max(o0, o1)).toFixed(3)}">${layers}</g>`);
    } else {
      const k = stemDefs.length;
      const gid = `sv${uid}-${k}`;
      const mid = `sm${uid}-${k}`;
      stemDefs.push(
        `<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${fmt(A.x)}" y1="${fmt(A.y)}" x2="${fmt(B.x)}" y2="${fmt(B.y)}">` +
          `<stop offset="0" stop-color="#ffffff" stop-opacity="${o0.toFixed(3)}"/>` +
          `<stop offset="1" stop-color="#ffffff" stop-opacity="${o1.toFixed(3)}"/>` +
          `</linearGradient>` +
          `<mask id="${mid}" maskUnits="userSpaceOnUse" x="-48" y="-48" width="${W + 96}" height="${H + 96}">` +
          `<path d="${dA}" fill="none" stroke="url(#${gid})" stroke-width="18" stroke-linejoin="round"/>` +
          `</mask>`
      );
      stemChunks.push(`<g mask="url(#${mid})">${layers}</g>`);
    }
  }
  const stemsSvg =
    (stemDefs.length ? `<defs>${stemDefs.join("")}</defs>` : "") + stemChunks.join("");

  const ornaments: string[] = [];
  let ornT = 0;
  const pushOrn = (html: string) => {
    const op = fadeAt(ornT);
    if (op < 0.72) return;
    ornaments.push(op >= 0.995 ? html : `<g opacity="${op.toFixed(3)}">${html}</g>`);
  };
  const leafShades =
    season === "rain"
      ? ["#2f9c43", "#3cb552", "#4ccb63", "#5fdd77", "#2a8f3d"]
      : season === "leaves"
      ? ["#ee6b26", "#ffa32b", "#d6401f", "#ffd12f", "#e85c22"]
      : season === "gilded"
      ? ["#b47a16", "#d9a52e", "#f0c44e", "#ffe08a", "#8f6210"]
      : season === "gta6"
      ? ["#ff2d95", "#ff6ac1", "#00e5ff", "#ffb03a", "#c77dff"]
      : season === "vice"
      ? ["#8a3bd6", "#d1408f", "#ff7a4d", "#6a1fa0", "#ff4fa3"]
      : ["#4f9a46", "#68b457", "#3f8a3b"];
  const leafEdge =
    season === "rain" ? "rgba(9,48,20,0.6)"
    : season === "blossom" ? "rgba(64,30,20,0.5)"
    : season === "gilded" ? "rgba(96,60,6,0.6)"
    : season === "gta6" ? "rgba(70,0,45,0.55)"
    : season === "vice" ? "rgba(40,0,30,0.6)"
    : "rgba(72,26,8,0.55)";
  const leafVein =
    season === "rain" ? "rgba(225,255,232,0.72)"
    : season === "gilded" ? "rgba(255,246,205,0.8)"
    : season === "gta6" ? "rgba(255,235,250,0.78)"
    : season === "vice" ? "rgba(255,230,245,0.75)"
    : "rgba(255,245,225,0.6)";

  const isCompactSpan = spanLen < 240;
  let cursorD = spanStart + (isCompactSpan ? 6 : 8) + seededNoise(1, 5) * (isCompactSpan ? 6 : 12);
  const walkEnd = spanStart + spanLen - 6;
  let clusterIdx = 0;

  const growthProfile = isNotch
    ? (t: number) => {
        const swell = 0.68 + 0.32 * Math.sin(t * Math.PI * 2.3 + seededNoise(5, 11) * 2.0);
        const ramp = (v: number) => {
          const c2 = clamp(v, 0, 1);
          return c2 * c2 * (3 - 2 * c2);
        };
        const head = ramp(t / 0.08);
        const tail = ramp((1 - t) / 0.1);
        const base = swell * head * tail;
        return isCompactSpan ? Math.max(0.62 * head * tail, base) : base;
      }
    : null;

  while (cursorD < walkEnd) {
    if (growthProfile) {
      const t = (cursorD - spanStart) / Math.max(1e-3, spanLen);
      const density = growthProfile(t);
      if (seededNoise(clusterIdx, 83) > density) {
        cursorD += (isCompactSpan ? 8 : 10) + seededNoise(clusterIdx, 89) * (isCompactSpan ? 10 : 14);
        clusterIdx++;
        continue;
      }
    }

    const clusterSize = 1 + Math.floor(seededNoise(clusterIdx, 13) * 3);
    for (let pick = 0; pick < clusterSize; pick++) {
      const localD = cursorD + pick * (6.5 + seededNoise(clusterIdx * 7 + pick, 17) * 5.5);
      if (localD >= walkEnd) break;
      ornT = (localD - spanStart) / Math.max(1e-3, spanLen);
      const p = samplePerimeter(localD, W, H, c, m);
      if (topFlush && p.zone === "top" && (clusterIdx + pick) % 3 !== 0) continue;

      const idxSeed = clusterIdx * 11 + pick;
      const freeZone = topFlush ? "bottom" : "top";
      const onFreeEdge = p.zone === freeZone;
      const onCorner = p.zone === "corner";
      const ornamentKeep = onFreeEdge ? 1 : onCorner ? 0.8 : 0.46;
      if (seededNoise(idxSeed, 71) > ornamentKeep) continue;

      const isCornerOrSide = onCorner || p.zone === "left" || p.zone === "right";
      const outAng = (Math.atan2(p.ny, p.nx) * 180) / Math.PI;
      const swingSign = seededNoise(idxSeed, 19) > 0.5 ? 1 : -1;
      const tilt = swingSign * (18 + seededNoise(idxSeed, 23) * 44);
      const zoneScale = onFreeEdge ? 1 : onCorner ? 0.82 : 0.58;
      const sizeRand = (0.68 + seededNoise(idxSeed, 29) * 0.62) * zoneScale;
      const ornScale = sizeRand;
      const pushOut = topFlush && p.zone === "top" ? 0.45 : (1.2 + seededNoise(idxSeed, 31) * 2.2) * (onFreeEdge ? 1 : 0.75);
      const ox = p.x + p.nx * pushOut;
      const oy = p.y + p.ny * pushOut;
      const allowBloom = onFreeEdge || onCorner;

      if (season === "rain") {
        const fill = leafShades[idxSeed % leafShades.length];
        pushOrn(
          `<g transform="translate(${fmt(ox)},${fmt(oy)}) rotate(${fmt(outAng + tilt)}) scale(${fmt(sizeRand)})">` +
            `<path d="M0,0 C1.8,-3.6 5.2,-4.4 6.8,-1.8 C8.8,-2.8 11.2,-1.1 11.8,0 C11.2,1.1 8.8,2.8 6.8,1.8 C5.2,4.4 1.8,3.6 0,0 Z" ` +
            `fill="${fill}" stroke="#123d1c" stroke-width="0.62"/>` +
            `<path d="M0.6,0 L8.5,0 M3.5,0 L5.8,-1.8 M3.5,0 L5.8,1.8" stroke="#8ce89a" stroke-opacity="0.52" stroke-width="0.52" fill="none" stroke-linecap="round"/>` +
            `</g>`
        );
        if (pick === 0 && seededNoise(idxSeed, 37) > 0.58) {
          const tx = p.x + p.nx * 2.8;
          const ty = p.y + p.ny * 2.8;
          pushOrn(
            `<path d="M0,0 Q3.2,-3.2 5.4,0.2 T8.5,2.4 Q9.8,3.5 8.4,4.8" transform="translate(${fmt(tx)},${fmt(ty)}) rotate(${fmt(outAng - swingSign * 22)})" ` +
              `fill="none" stroke="#459d52" stroke-width="0.95" stroke-linecap="round" opacity="0.84"/>`
          );
        }
        if (pick === clusterSize - 1 && seededNoise(idxSeed, 41) > 0.55) {
          const dx = ox + p.nx * 3.8 + p.tx * swingSign * 2;
          const dy = oy + p.ny * 3.8 + p.ty * swingSign * 2;
          pushOrn(
            `<g transform="translate(${fmt(dx)},${fmt(dy)})">` +
              `<circle cx="0" cy="0" r="1.8" fill="rgba(195,236,255,0.78)" stroke="rgba(255,255,255,0.82)" stroke-width="0.4"/>` +
              `<circle cx="-0.55" cy="-0.55" r="0.58" fill="#ffffff"/>` +
              `</g>`
          );
        }
      } else if (season === "leaves") {
        const fill = leafShades[idxSeed % leafShades.length];
        const highlight = idxSeed % 2 === 0 ? "#ffd97d" : "#ffb066";
        const isMaple = seededNoise(idxSeed, 43) > 0.42;
        const leafPath = isMaple
          ? "M0,0 L2.5,-2.6 L4.6,-4.4 L5.4,-1.8 L8.5,-2.8 L7.4,-0.5 L10.6,0 L7.4,0.5 L8.5,2.8 L5.4,1.8 L4.6,4.4 L2.5,2.6 Z"
          : "M0,0 C2.6,-3.4 7.4,-3.8 10.6,0 C7.4,3.8 2.6,3.4 0,0 Z";

        pushOrn(
          `<g transform="translate(${fmt(ox)},${fmt(oy)}) rotate(${fmt(outAng + tilt)}) scale(${fmt(sizeRand)})">` +
            `<path d="${leafPath}" fill="${fill}" stroke="rgba(72,24,10,0.65)" stroke-width="0.55" stroke-linejoin="round"/>` +
            `<path d="M1.2,0 L8.2,0" stroke="${highlight}" stroke-opacity="0.48" stroke-width="0.55" stroke-linecap="round"/>` +
            `</g>`
        );
        if (isCornerOrSide && pick === 0 && seededNoise(idxSeed, 47) > 0.6) {
          pushOrn(
            `<circle cx="${fmt(ox + p.nx * 3.4)}" cy="${fmt(oy + p.ny * 3.4)}" r="1.45" fill="#d43f26" stroke="#ffad85" stroke-width="0.4"/>`
          );
        }
      } else if (season === "blossom") {
        const leafColor = leafShades[idxSeed % leafShades.length];
        if (pick === 0 || seededNoise(idxSeed, 53) > 0.48) {
          pushOrn(
            `<path d="M0,0 C2.2,-2.2 5.4,-2.0 7.4,0 C5.4,2.0 2.2,2.2 0,0 Z" ` +
              `transform="translate(${fmt(ox)},${fmt(oy)}) rotate(${fmt(outAng + swingSign * 42)}) scale(${fmt(sizeRand * 0.88)})" ` +
              `fill="${leafColor}" stroke="#274f24" stroke-width="0.48"/>`
          );
        }

        const isBud = pick > 0 && seededNoise(idxSeed, 59) > 0.45;
        const bx = ox + p.nx * (isCornerOrSide ? 3.2 : 2.1);
        const by = oy + p.ny * (isCornerOrSide ? 3.2 : 2.1);
        if (!allowBloom) {
          // Deep flank: foliage only.
        } else if (isBud) {
          pushOrn(
            `<ellipse cx="0" cy="0" rx="2.5" ry="1.5" transform="translate(${fmt(bx)},${fmt(by)}) rotate(${fmt(outAng + tilt)})" ` +
              `fill="#ff96bf" stroke="#b9567d" stroke-width="0.4"/>`
          );
        } else {
          const fScale = sizeRand * 0.92;
          const rot = outAng + idxSeed * 31;
          const petals = [0, 72, 144, 216, 288]
            .map(
              (deg) =>
                `<ellipse cx="3.2" cy="0" rx="2.6" ry="1.8" transform="rotate(${deg})" fill="${
                  idxSeed % 3 === 0 ? "#ffe0ec" : "#ffb5cf"
                }" stroke="rgba(255,255,255,0.58)" stroke-width="0.35"/>`
            )
            .join("");
          pushOrn(
            `<g transform="translate(${fmt(bx)},${fmt(by)}) rotate(${fmt(rot)}) scale(${fmt(fScale)})">` +
              petals +
              `<circle cx="0" cy="0" r="1.35" fill="#fff099" stroke="#e68a5c" stroke-width="0.4"/>` +
              `</g>`
          );
        }
      } else if (season === "eclipse") {
        if (pick === 0 && seededNoise(idxSeed, 71) > 0.34) {
          const er = 2.8 + seededNoise(idxSeed, 73) * 1.6;
          const ex = ox + p.nx * 2.1;
          const ey = oy + p.ny * 2.1;
          if (seededNoise(idxSeed, 74) > 0.52) {
            pushOrn(
              `<g transform="translate(${fmt(ex)},${fmt(ey)}) rotate(${fmt(outAng + 35)})">` +
                `<circle cx="0" cy="0" r="${fmt(er * 1.35)}" fill="none" stroke="rgba(205,222,248,0.22)" stroke-width="0.55"/>` +
                `<path d="M0,${fmt(-er)} A${fmt(er)},${fmt(er)} 0 1,1 0,${fmt(er)} A${fmt(er * 0.72)},${fmt(er * 0.72)} 0 1,0 0,${fmt(-er)} Z" ` +
                `fill="#e8f0fc" stroke="#040508" stroke-width="0.3"/>` +
                `</g>`
            );
          } else {
            pushOrn(
              `<g transform="translate(${fmt(ex)},${fmt(ey)})">` +
                `<circle cx="0" cy="0" r="${fmt(er * 1.65)}" fill="none" stroke="rgba(185,210,245,0.18)" stroke-width="0.9"/>` +
                `<circle cx="0" cy="0" r="${fmt(er * 1.28)}" fill="none" stroke="rgba(220,235,255,0.36)" stroke-width="0.55"/>` +
                `<circle cx="0" cy="0" r="${fmt(er)}" fill="#020305" stroke="rgba(244,248,255,0.95)" stroke-width="0.7"/>` +
                `<path d="M${fmt(er * 0.72)},${fmt(-er * 0.72 - 1.6)} L${fmt(er * 0.72)},${fmt(-er * 0.72 + 1.6)} M${fmt(er * 0.72 - 1.6)},${fmt(-er * 0.72)} L${fmt(er * 0.72 + 1.6)},${fmt(-er * 0.72)}" stroke="#ffffff" stroke-width="0.55" stroke-linecap="round"/>` +
                `<circle cx="${fmt(er * 0.72)}" cy="${fmt(-er * 0.72)}" r="0.7" fill="#ffffff"/>` +
                `</g>`
            );
          }
        } else {
          const sr = 2.0 + seededNoise(idxSeed, 77) * 1.9;
          const sx = ox + p.nx * 2.3;
          const sy = oy + p.ny * 2.3;
          pushOrn(
            `<path d="M0,${fmt(-sr)} Q0,0 ${fmt(sr)},0 Q0,0 0,${fmt(sr)} Q0,0 ${fmt(-sr)},0 Q0,0 0,${fmt(-sr)} Z" ` +
              `transform="translate(${fmt(sx)},${fmt(sy)})" fill="#f0f5ff" opacity="0.94"/>`
          );
          if (seededNoise(idxSeed, 79) > 0.38) {
            const bp = samplePerimeter(
              clamp(localD + swingSign * (13 + seededNoise(idxSeed, 81) * 8), spanStart, spanStart + spanLen),
              W,
              H,
              c,
              m
            );
            const bx = bp.x + bp.nx * 1.8;
            const by = bp.y + bp.ny * 1.8;
            pushOrn(
              `<line x1="${fmt(sx)}" y1="${fmt(sy)}" x2="${fmt(bx)}" y2="${fmt(by)}" stroke="rgba(210,226,248,0.38)" stroke-width="0.42" stroke-dasharray="1.4 1.4"/>` +
                `<circle cx="${fmt(bx)}" cy="${fmt(by)}" r="0.85" fill="#e4eeff" opacity="0.9"/>`
            );
          }
        }
      } else if (season === "helios") {
        const cScale = sizeRand * 0.92;
        if (pick === 0 && seededNoise(idxSeed, 71) > 0.45) {
          pushOrn(
            `<g transform="translate(${fmt(ox)},${fmt(oy)}) rotate(${fmt(outAng + 90)}) scale(${fmt(cScale)})">` +
              `<path d="M-5.2,0 Q-2.6,-4.2 0,-4.8 Q2.6,-4.2 5.2,0" fill="none" stroke="#f5b935" stroke-width="1.35" stroke-linecap="round"/>` +
              `<path d="M-4.6,0 Q-2.3,-3.5 0,-4.0 Q2.3,-3.5 4.6,0" fill="none" stroke="#fff4c4" stroke-width="0.45" stroke-linecap="round"/>` +
              `<circle cx="0" cy="-4.8" r="1.25" fill="#ffd966" stroke="#8a5608" stroke-width="0.38"/>` +
              `<circle cx="-0.3" cy="-5.1" r="0.35" fill="#ffffff"/>` +
              `</g>`
          );
        } else {
          const leafDir = swingSign * (32 + seededNoise(idxSeed, 73) * 18);
          pushOrn(
            `<g transform="translate(${fmt(ox)},${fmt(oy)}) rotate(${fmt(outAng + leafDir)}) scale(${fmt(cScale)})">` +
              `<path d="M0,0 C1.6,-2.2 4.6,-2.3 6.8,0 C4.6,2.3 1.6,2.2 0,0 Z" fill="#e6a928" stroke="#825008" stroke-width="0.4"/>` +
              `<path d="M0.8,0 L5.4,0" stroke="#fff3c4" stroke-width="0.42" stroke-linecap="round"/>` +
              `</g>`
          );
        }
      } else {
        const gScale = sizeRand * 1.02;
        const gFill = leafShades[idxSeed % leafShades.length];
        if (pick === 0 && seededNoise(idxSeed, 73) > 0.56) {
          const petals = [0, 60, 120, 180, 240, 300]
            .map((deg) => `<ellipse cx="2.3" cy="0" rx="1.85" ry="0.95" transform="rotate(${deg})" fill="#f0c44e" stroke="#7d540c" stroke-width="0.32"/>`)
            .join("");
          pushOrn(
            `<g transform="translate(${fmt(ox)},${fmt(oy)}) rotate(${fmt(outAng + tilt)}) scale(${fmt(ornScale * 0.92)})">` +
              petals +
              `<circle cx="0" cy="0" r="1.0" fill="#fff8dc" stroke="#8a5a12" stroke-width="0.3"/>` +
              `</g>`
          );
        } else {
          pushOrn(
            `<g transform="translate(${fmt(ox)},${fmt(oy)}) rotate(${fmt(outAng + tilt)}) scale(${fmt(gScale)})">` +
              `<path d="M0,0 C1.4,-2.5 3.6,-4.2 5.6,-2.8 C5.1,-1.2 7.0,-1.4 9.0,0 C7.0,1.4 5.1,1.2 5.6,2.8 C3.6,4.2 1.4,2.5 0,0 Z" ` +
              `fill="${gFill}" stroke="#754c08" stroke-width="0.48"/>` +
              `<path d="M0.6,0 L7.2,0 M2.5,0 L4.5,-1.9 M2.5,0 L4.5,1.9" stroke="#fff4c8" stroke-width="0.42" fill="none" stroke-linecap="round" opacity="0.82"/>` +
              `</g>`
          );
          if (seededNoise(idxSeed, 75) > 0.45) {
            pushOrn(
              `<circle cx="${fmt(ox + p.nx * 2.5 + p.tx * swingSign * 2)}" cy="${fmt(oy + p.ny * 2.5 + p.ty * swingSign * 2)}" r="1.2" fill="#ffe699" stroke="#8a5a12" stroke-width="0.35"/>`
            );
          }
        }
      }
    }

    const baseGap = season === "blossom" ? 24 : 20;
    const randomGap = seededNoise(clusterIdx, 61) * (season === "blossom" ? 30 : 24);
    cursorD += clusterSize * 8 + baseGap + randomGap;
    clusterIdx++;
  }

  {
    const leafStep = season === "blossom" ? 19 : 17;
    const leafCount = Math.max(3, Math.round(spanLen / leafStep));
    for (let li = 0; li < leafCount; li++) {
      const t = (li + 0.2 + seededNoise(li, 601) * 0.6) / leafCount;
      const leafDensity = growthProfile ? growthProfile(t) : 1;
      if (leafDensity < 0.24) continue;
      ornT = t;
      const p = samplePerimeter(spanStart + t * spanLen, W, H, c, m);
      if (seededNoise(li, 603) > 0.78) continue;
      if (seededNoise(li, 627) > 0.28 + leafDensity * 0.95) continue;

      const outAng = (Math.atan2(p.ny, p.nx) * 180) / Math.PI;
      const side = seededNoise(li, 605) > 0.5 ? 1 : -1;
      const off = 1.1 + seededNoise(li, 609) * 1.7;
      const x = p.x + p.nx * off;
      const y = p.y + p.ny * off;
      const shade = leafShades[li % leafShades.length];
      const sc = (0.66 + seededNoise(li, 607) * 0.5) * (0.55 + 0.45 * leafDensity);

      if (season === "eclipse") {
        if (seededNoise(li, 613) > 0.48) {
          pushOrn(
            `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(0.75 * sc + 0.3)}" fill="#e8eef7" opacity="0.72"/>`
          );
        }
        continue;
      }

      if (season === "helios") {
        if (seededNoise(li, 613) > 0.44) {
          pushOrn(
            `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(0.85 * sc + 0.35)}" fill="#ffe89c" stroke="#c98512" stroke-width="0.3"/>`
          );
        }
        continue;
      }

      if (season === "gilded") {
        if (seededNoise(li, 613) > 0.42) {
          pushOrn(
            `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(0.95 * sc + 0.45)}" fill="#f6d98a" stroke="#7d540c" stroke-width="0.35"/>` +
              `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(0.35 * sc + 0.2)}" fill="#fffbe6"/>`
          );
        } else if (seededNoise(li, 619) > 0.5) {
          const petals = [0, 60, 120, 180, 240, 300]
            .map((deg) => `<ellipse cx="1.5" cy="0" rx="1.15" ry="0.62" transform="rotate(${deg})" fill="#e8b83e" stroke="#7d540c" stroke-width="0.25"/>`)
            .join("");
          pushOrn(
            `<g transform="translate(${fmt(x)},${fmt(y)}) scale(${fmt(sc * 0.95)})">` +
              petals +
              `<circle cx="0" cy="0" r="0.6" fill="#fff6cf"/>` +
              `</g>`
          );
        }
        continue;
      }

      pushOrn(
        `<g transform="translate(${fmt(x)},${fmt(y)}) rotate(${fmt(outAng + side * (46 + seededNoise(li, 611) * 26))}) scale(${fmt(sc)})">` +
          `<path d="M0,0 C1.9,-2.1 4.9,-1.9 6.6,0 C4.9,1.9 1.9,2.1 0,0 Z" fill="${shade}" stroke="${leafEdge}" stroke-width="0.42"/>` +
          `<path d="M0.7,0 L5.6,0" stroke="${leafVein}" stroke-width="0.4" stroke-linecap="round"/>` +
          `<path d="M0.9,-0.9 L3.4,-1.5 M0.9,0.9 L3.4,1.5" stroke="${leafVein}" stroke-width="0.26" stroke-linecap="round" opacity="0.6"/>` +
          `</g>`
      );

      if (seededNoise(li, 613) > 0.42) {
        pushOrn(
          `<g transform="translate(${fmt(x)},${fmt(y)}) rotate(${fmt(outAng - side * (30 + seededNoise(li, 617) * 22))}) scale(${fmt(sc * 0.66)})">` +
            `<path d="M0,0 C1.7,-1.9 4.4,-1.7 6,0 C4.4,1.7 1.7,1.9 0,0 Z" fill="${leafShades[(li + 2) % leafShades.length]}" stroke="${leafEdge}" stroke-width="0.3" opacity="0.95"/>` +
            `</g>`
        );
      }

      if (season === "gta6" && seededNoise(li, 619) > 0.45) {
        // Warm sun glint with a neon rim.
        pushOrn(
          `<g transform="translate(${fmt(x + p.nx * 2.0)},${fmt(y + p.ny * 2.0)}) scale(${fmt(0.8 + sc * 0.35)})">` +
            `<path d="M0,-2.6 L0.6,-0.7 L2.6,0 L0.6,0.7 L0,2.6 L-0.6,0.7 L-2.6,0 L-0.6,-0.7 Z" fill="#ffd166" opacity="0.9"/>` +
            `<circle r="0.7" fill="#fff6e0"/>` +
            `</g>`
        );
      } else if (season === "gta6" && seededNoise(li, 623) > 0.52) {
        // Palm-frond fan: five teal leaves around a pink heart.
        const fronds = [-56, -28, 0, 28, 56]
          .map(
            (deg) =>
              `<path d="M0,0 C2.4,-1.8 4.8,-1.6 6.8,0.1" transform="rotate(${deg})" fill="none" stroke="#00e5ff" stroke-width="0.52" stroke-linecap="round" opacity="0.85"/>`
          )
          .join("");
        pushOrn(
          `<g transform="translate(${fmt(x)},${fmt(y)}) scale(${fmt(sc * 0.85)})">` +
            fronds +
            `<circle r="0.6" fill="#ff2d95"/>` +
            `</g>`
        );
      }

      if (season === "vice") {
        const pick = seededNoise(li, 619);
        if (pick > 0.78) {
          // Synthwave sun: a pink disc cut by dark horizon lines.
          pushOrn(
            `<g transform="translate(${fmt(x + p.nx * 2.4)},${fmt(y + p.ny * 2.4)}) scale(${fmt(0.85 + sc * 0.4)})">` +
              `<circle r="4.2" fill="#ff5fa2"/>` +
              `<circle r="3.0" fill="#ffb03a" opacity="0.85"/>` +
              `<rect x="-4.4" y="0.7" width="8.8" height="0.65" fill="#14041c"/>` +
              `<rect x="-4.4" y="2.2" width="8.8" height="0.75" fill="#14041c"/>` +
              `<rect x="-4.4" y="3.7" width="8.8" height="0.85" fill="#14041c"/>` +
              `</g>`
          );
        } else if (pick > 0.56) {
          // The "VI" monogram, white on a dark outline like the official logo.
          pushOrn(
            `<g transform="translate(${fmt(x)},${fmt(y)}) rotate(${fmt(outAng)}) scale(${fmt(sc * 0.9)})">` +
              `<text x="0" y="1.9" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-size="6.4" font-weight="700" fill="#fff6fb" stroke="#3d1046" stroke-width="0.35">VI</text>` +
              `</g>`
          );
        } else if (pick > 0.32) {
          // Palm silhouette: dark fronds fanned from a thin trunk.
          const fronds = [-64, -32, 0, 32, 64]
            .map(
              (deg) =>
                `<path d="M0,0 C2.8,-2.2 5.6,-1.8 7.8,0.2" transform="rotate(${deg})" fill="none" stroke="#3d1046" stroke-width="0.85" stroke-linecap="round" opacity="0.92"/>`
            )
            .join("");
          pushOrn(
            `<g transform="translate(${fmt(x)},${fmt(y)}) scale(${fmt(sc * 0.85)})">` +
              `<path d="M0,3.6 C0.3,1.6 0.4,-0.2 0,0" stroke="#3d1046" stroke-width="0.7" stroke-linecap="round" fill="none"/>` +
              fronds +
              `</g>`
          );
        }
      }

      if (season === "rain" && seededNoise(li, 619) > 0.5) {
        pushOrn(
          `<circle cx="${fmt(x + p.nx * 1.6)}" cy="${fmt(y + p.ny * 1.6)}" r="${fmt(0.85 + seededNoise(li, 621) * 0.5)}" fill="rgba(214,242,255,0.9)" stroke="rgba(255,255,255,0.85)" stroke-width="0.3"/>`
        );
      } else if (season === "leaves" && seededNoise(li, 623) > 0.62) {
        pushOrn(
          `<circle cx="${fmt(x + p.nx * 1.4)}" cy="${fmt(y + p.ny * 1.4)}" r="1.05" fill="#c4381f" stroke="#ffb08a" stroke-width="0.32"/>`
        );
      } else if (season === "blossom" && seededNoise(li, 625) > 0.58) {
        pushOrn(
          `<ellipse rx="1.7" ry="1.05" transform="translate(${fmt(x + p.nx * 1.8)},${fmt(y + p.ny * 1.8)}) rotate(${fmt(outAng + side * 24)})" fill="#ff9fc5" stroke="#a94f72" stroke-width="0.3"/>`
        );
      }
    }
  }

  let wetRim = "";
  if (season === "rain") {
    const wetId = `nuvoraosWetRim-${uid}`;
    const wetBlur = `nuvoraosWetBlur-${uid}`;
    const [wetStart, wetLen] = isNotch ? [spanStart, spanLen] : contourSpan(W, H, c, m);
    const wetCount = Math.max(40, Math.round(wetLen / 3));
    const wetPts: string[] = [];
    for (let i = 0; i <= wetCount; i++) {
      const p = samplePerimeter(wetStart + (i / wetCount) * wetLen, W, H, c, m);
      wetPts.push(`${fmt(p.x)},${fmt(p.y)}`);
    }
    const wetChunk = Math.max(4, Math.round(wetCount / 26));
    const wetChunks: string[] = [];
    const blurAttr = motionLite ? "" : ` filter="url(#${wetBlur})"`;
    for (let from = 0; from < wetPts.length - 1; from += wetChunk) {
      const to = Math.min(wetPts.length - 1, from + wetChunk);
      const op = isNotch ? fadeAt((from + to) / (2 * wetPts.length)) : 1;
      if (op <= 0.02) continue;
      const d = `M ${wetPts.slice(from, to + 1).join(" L ")}`;
      wetChunks.push(
        `<g opacity="${op.toFixed(3)}">` +
          `<path d="${d}" fill="none" stroke="url(#${wetId})" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round"${blurAttr}/>` +
          `<path d="${d}" fill="none" stroke="url(#${wetId})" stroke-width="0.85" stroke-linejoin="round" stroke-linecap="round" opacity="0.6"/>` +
          `</g>`
      );
    }
    const wetGrad = topFlush
      ? `<linearGradient id="${wetId}" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0%" stop-color="#cdeeff" stop-opacity="0"/>` +
        `<stop offset="58%" stop-color="#bfe7ff" stop-opacity="0.2"/>` +
        `<stop offset="100%" stop-color="#eaf8ff" stop-opacity="0.55"/>` +
        `</linearGradient>`
      : `<linearGradient id="${wetId}" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0%" stop-color="#eaf8ff" stop-opacity="0.5"/>` +
        `<stop offset="42%" stop-color="#bfe7ff" stop-opacity="0.18"/>` +
        `<stop offset="100%" stop-color="#cdeeff" stop-opacity="0"/>` +
        `</linearGradient>`;
    const wetFilterDef = motionLite
      ? ""
      : `<filter id="${wetBlur}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1.9"/></filter>`;
    wetRim = `<defs>${wetGrad}${wetFilterDef}</defs>` + wetChunks.join("");
  }

  return {
    staticSvg: `<g class="season-perim-vine">${wetRim}${stemsSvg}${ornaments.join("")}</g>`,
    dynamicSvg: "",
  };
}

/**
 * Icicles hanging from the ridge, generated as small CLUSTERS (2-3 neighbours a
 * few pixels apart) separated by long bare stretches. An even row of identical
 * teeth reads as a comb, which is exactly what this avoids. Lengths follow a
 * three-step hierarchy: one hero icicle per cluster, medium siblings, tiny tips.
 */
function buildIcicles(W: number, H: number, c: CornerRadii, ridgeEdge: "top" | "bottom"): IcicleSpec[] {
  if (W < 95) return [];
  const yAnchor = ridgeEdge === "bottom" ? H - 1.6 : 0.2;
  const shoulderStart = Math.max(14, Math.max(c.tl, c.tr) * 0.95);
  const usableW = W - 2 * shoulderStart;
  if (usableW < 30) return [];

  const maxLen = ridgeEdge === "bottom" ? 14 : 17;
  // A short pill needs more clusters than a wide dock ridge, otherwise only two
  // lonely groups appear and the crest looks unfinished.
  const clusterCount = clamp(Math.round(usableW / (ridgeEdge === "bottom" ? 62 : 118)), 2, 8);
  const specs: IcicleSpec[] = [];
  let id = 0;

  for (let ci = 0; ci < clusterCount; ci++) {
    // Cluster centres wander off the even grid so nothing lines up.
    const cu = (ci + 0.22 + seededNoise(ci, 307) * 0.56) / clusterCount;
    const cx = shoulderStart + cu * usableW;
    const size = 1 + Math.floor(seededNoise(ci, 311) * 3);
    const spread = 5.5 + seededNoise(ci, 313) * 6.5;

    for (let k = 0; k < size; k++) {
      const x = clamp(cx + (k - (size - 1) / 2) * spread, shoulderStart + 2, shoulderStart + usableW - 2);
      const rank = seededNoise(id, 317);
      const h =
        rank > 0.74
          ? maxLen * (0.82 + seededNoise(id, 331) * 0.22)
          : rank > 0.42
            ? maxLen * (0.4 + seededNoise(id, 337) * 0.26)
            : maxLen * (0.14 + seededNoise(id, 347) * 0.16);
      specs.push({
        id,
        x,
        y: yAnchor,
        w: 2.8 + seededNoise(id, 349) * 3.4,
        h: clamp(h, 2.6, maxLen),
        phase: seededNoise(id, 353) * Math.PI * 2,
      });
      id++;
    }
  }

  return specs.sort((a, b) => a.x - b.x);
}

/**
 * Snow drift that hugs the ridge it rests on.
 *
 * `ridgeEdge` is the edge the snow actually rests on:
 *  - `"top"`    ÔåÆ a ridge piled on the surface's top border (dock, bottom-right
 *                 notch): it grows OUTWARD, over the rim.
 *  - `"bottom"` ÔåÆ a snow bank settled on the surface's free bottom border (top
 *                 notch pill, whose top border is glued to the monitor bezel so
 *                 anything drawn above it is simply off-screen). It grows INWARD
 *                 so it never pokes through the rounded silhouette.
 *
 * Both cases follow the rounded corners of the contour instead of using a
 * straight chord, which used to leave white wedges sticking out past the corners.
 * Returns the closed fill and the open crest line (the fill's outline must never
 * be stroked, or the surface gets a bright "border" again).
 */
function buildSnowDriftPath(
  bins: Float32Array,
  profile: Float32Array,
  W: number,
  H: number,
  c: CornerRadii,
  ridgeEdge: "top" | "bottom"
): { fill: string; crest: string } {
  const n = bins.length;
  const empty = { fill: "", crest: "" };
  if (n < 4 || W < 24) return empty;

  const pts = ridgeSamples(W, H, c, ridgeEdge);
  if (pts.length < 4) return empty;

  const bottomRidge = ridgeEdge === "bottom";
  // `dir` = +1 grows outward from the border, -1 grows inward.
  const dir = bottomRidge ? -1 : 1;
  // Peak depth of a fully settled bank. The notch band grows inward, so it is
  // also capped by the surface height: a 44 px pill must not disappear under snow.
  const maxThickness = bottomRidge ? Math.min(15 * 1.45, H * 0.36) : 24;

  const thicknessAt = (x: number) => {
    const idx = clamp(Math.round((x / W) * (n - 1)), 0, n - 1);
    // Taper the very ends so the bank melts into the surface edges.
    const taper = clamp(Math.min(x, W - x) / 7, 0, 1);
    const smoothTaper = taper * taper * (3 - 2 * taper);
    // How much snow has settled here (0 = bare, 1 = full bank).
    const fill = clamp(bins[idx] / DRIFT_FULL, 0, 1);
    // Static dune silhouette, always applied: a full bank keeps its lobes and
    // dips instead of settling into a flat white bar.
    const shape = 0.42 + 0.58 * (profile[idx] ?? 0.6);
    // Starts as a light dusting and thickens as flakes land on the ridge.
    const grow = 0.35 + 0.65 * fill;
    return maxThickness * smoothTaper * shape * grow;
  };

  // On the corner arcs the outward normal points sideways, so offsetting the
  // crest along it pushed a white tongue into the empty air beside the panel
  // (the bank seemed to hang off the dock's rounded corner). Snow only piles
  // UP there: the horizontal part of the offset is nearly removed, the vertical
  // part is kept, and the thickness fades out as the normal turns sideways.
  const crest = pts.map((p) => {
    const side = Math.min(1, Math.abs(p.nx));
    const h = thicknessAt(p.x) * (1 - 0.82 * side * side);
    return { x: p.x + p.nx * h * dir * 0.14, y: p.y + p.ny * h * dir };
  });

  // Fluffy crest: quadratic segments through the midpoints of the samples.
  const f = (v: number) => v.toFixed(1);
  let crestD = `M ${f(crest[0].x)},${f(crest[0].y)}`;
  for (let i = 1; i < crest.length - 1; i++) {
    const mx = (crest[i].x + crest[i + 1].x) * 0.5;
    const my = (crest[i].y + crest[i + 1].y) * 0.5;
    crestD += ` Q ${f(crest[i].x)},${f(crest[i].y)} ${f(mx)},${f(my)}`;
  }
  const last = crest[crest.length - 1];
  crestD += ` L ${f(last.x)},${f(last.y)}`;

  // Close the fill along the border itself (reversed sample order).
  let fillD = crestD;
  for (let i = pts.length - 1; i >= 0; i--) {
    fillD += ` L ${f(pts[i].x)},${f(pts[i].y)}`;
  }
  fillD += " Z";

  return { fill: fillD, crest: crestD };
}

/**
 * Ice glints scattered in the snow bank: tiny four-point stars that twinkle on
 * their own CSS timeline. Purely decorative and static in position, so they cost
 * one painted node each and never re-render.
 */
interface SnowSparkle {
  id: number;
  x: number;
  y: number;
  r: number;
  delay: number;
  duration: number;
}

function buildSnowSparkles(W: number, H: number, ridgeEdge: "top" | "bottom"): SnowSparkle[] {
  if (W < 70) return [];
  const count = clamp(Math.round(W / 74), 2, 12);
  const out: SnowSparkle[] = [];
  for (let i = 0; i < count; i++) {
    // Deliberately uneven spacing, hugging the middle where the bank is thickest.
    const u = (i + 0.15 + seededNoise(i, 401) * 0.7) / count;
    const x = 12 + u * (W - 24);
    const inBand = clamp(Math.min(x, W - x) / 16, 0, 1);
    if (inBand < 0.35) continue;
    const inset = 2.2 + seededNoise(i, 403) * 1.9;
    out.push({
      id: i,
      x,
      y: ridgeEdge === "bottom" ? H - inset : -inset,
      r: 1.05 + seededNoise(i, 405) * 1.5,
      delay: seededNoise(i, 407) * 6.5,
      duration: 2.6 + seededNoise(i, 409) * 2.8,
    });
  }
  return out;
}

/**
 * Sample the contour along one free edge of the rounded rectangle, in
 * left-to-right order, each sample carrying its outward normal.
 */
function ridgeSamples(
  W: number,
  H: number,
  c: CornerRadii,
  edge: "top" | "bottom"
): Array<{ x: number; y: number; nx: number; ny: number }> {
  const pts: Array<{ x: number; y: number; nx: number; ny: number }> = [];
  const arcSteps = 8;
  const maxR = Math.min(W * 0.45, H * 0.95);

  if (edge === "bottom") {
    const br = clamp(c.br, 0, maxR);
    const bl = clamp(c.bl, 0, maxR);
    // Right corner arc: (W, H - br) ÔåÆ (W - br, H), walked right to left.
    for (let k = 0; k <= arcSteps; k++) {
      const a = (k / arcSteps) * (Math.PI / 2);
      pts.push({ x: W - br + br * Math.cos(a), y: H - br + br * Math.sin(a), nx: Math.cos(a), ny: Math.sin(a) });
    }
    const straight = Math.max(4, Math.round((W - br - bl) / 7));
    for (let k = 1; k < straight; k++) {
      pts.push({ x: W - br - (W - br - bl) * (k / straight), y: H, nx: 0, ny: 1 });
    }
    // Left corner arc: (bl, H) ÔåÆ (0, H - bl).
    for (let k = 0; k <= arcSteps; k++) {
      const a = Math.PI / 2 + (k / arcSteps) * (Math.PI / 2);
      pts.push({ x: bl + bl * Math.cos(a), y: H - bl + bl * Math.sin(a), nx: Math.cos(a), ny: Math.sin(a) });
    }
    return pts.reverse();
  }

  const tl = clamp(c.tl, 0, maxR);
  const tr = clamp(c.tr, 0, maxR);
  // Left corner arc: (0, tl) ÔåÆ (tl, 0), walked left to right.
  for (let k = 0; k <= arcSteps; k++) {
    const a = Math.PI + (k / arcSteps) * (Math.PI / 2);
    pts.push({ x: tl + tl * Math.cos(a), y: tl + tl * Math.sin(a), nx: Math.cos(a), ny: Math.sin(a) });
  }
  const straight = Math.max(4, Math.round((W - tl - tr) / 7));
  for (let k = 1; k < straight; k++) {
    pts.push({ x: tl + (W - tl - tr) * (k / straight), y: 0, nx: 0, ny: -1 });
  }
  // Right corner arc: (W - tr, 0) ÔåÆ (W, tr).
  for (let k = 0; k <= arcSteps; k++) {
    const a = -Math.PI / 2 + (k / arcSteps) * (Math.PI / 2);
    pts.push({ x: W - tr + tr * Math.cos(a), y: tr + tr * Math.sin(a), nx: Math.cos(a), ny: Math.sin(a) });
  }
  return pts;
}

export const SeasonLayer = memo(function SeasonLayer({
  density,
  pile,
  scatter = true,
  paused = false,
  className,
  radius = 18,
  edge = "top",
  openBottom = false,
  seasonOverride,
  petOverride,
  petScaleOverride,
  revision = 0,
}: Props) {
  const activeSeason = useSeason();
  const season = seasonOverride !== undefined ? seasonOverride : activeSeason;
  const frostSpreadEnabled = useFrostSpread();
  const audioReactiveSetting = useAudioReactive();
  const petSettings = usePetSettings();
  const petNameValueRef = useRef(petSettings.name);
  petNameValueRef.current = petSettings.name;
  const packVer = useInstalledPacks();

  const prevPackRef = useRef<string | null>(null);
  useEffect(() => {
    const prevPack = prevPackRef.current;
    prevPackRef.current = season;
    activatePackStyle(season, prevPack);
    invoke("set_season_pointer_wanted", {
      enabled: !!getLoadedPack(season)?.behavior?.lanternSelector,
    }).catch(() => {});
    return () => {
      activatePackStyle(null, season);
      prevPackRef.current = null;
      invoke("set_season_pointer_wanted", { enabled: false }).catch(() => {});
    };
  }, [season, packVer]);
  const entitlements = useEntitlements();
  const petPreview = usePetPreview();
  // Every pet is part of the "NuvoraOS Pets" pack (or the Lifetime bundle), except
  // the pet a premium theme comes with: buying Venom has to give you the spider
  // while Venom is painted, or the store would be selling something it never
  // delivers. A preview unlocks any pet for 30 seconds without the pack.
  const themeOwnsPet =
    isPremiumTheme(season) && entitlementHasTheme(entitlements, season);
  // A dev build holds no licence, so every pet would be invisible and could not
  // be checked on the real surface. Release builds drop this branch.
  const petUnlocked =
    DEV_UNLOCK || petPreview !== null || (petOverride ?? (entitlements.pets || themeOwnsPet));
  // The snowman is the paid pet of the free snow theme: rolling snow and
  // shaking a ball off the edge is free for everyone, but stacking the ball into
  // a snowman needs the pets pack (or the lifetime bundle). The store preview
  // counts as unlocked, which is what sells the pack.
  const snowmanUnlocked = petUnlocked;
  const petAllowedOnSurface =
    petUnlocked &&
    PET_SYSTEM_ENABLED &&
    // A preview is the shop showing what it sells, so it also runs for someone
    // who switched pets off; it still respects the surface choice and ends on
    // its own. The permanent setting is untouched.
    (petPreview !== null || petSettings.enabled) &&
    (petSettings.surface === "both" ||
      (openBottom ? petSettings.surface === "dock" : petSettings.surface === "notch"));
  const effectivePetSeason: SeasonEffect | null = season;
  const renderedPetSeason: SeasonEffect | null = petPreview ?? effectivePetSeason;
  const accessoryDress: PetDress = petSettings.accessory as PetDress;
  const petScaleMult =
    petScaleOverride ??
    (petSettings.scale === "small" ? 0.82 : 1);

  // ---- The pet's little brain -------------------------------------------------
  // Ambient signals are polled once every quarter minute, never per frame; the
  // animation loop only reads the resulting flags.
  const ambient = usePetAmbient(petAllowedOnSurface);
  const [happiness, setHappiness] = useState<number>(() => readHappiness());
  // The pet can leave the dock to sit on a window's title bar (a separate tiny
  // window does that). While it is out, the dock copy hides so there is only
  // ever one of it on screen. Only a ref is needed: the frame loop reads it.
  const perchedRef = useRef(false);
  const followingRef = useRef(false);
  const rapidClickRef = useRef({ count: 0, lastAt: 0 });
  const brainRef = useRef({
    cpu: 0,
    ram: 0,
    battery: null as number | null,
    charging: false,
    idleSecs: 0,
    game: false,
    night: false,
    morning: false,
    happiness: 70,
    accessory: "none" as PetDress,
    notifyAt: 0,
    notifyHandled: 0,
    lastSweatAt: 0,
    lastYawnAt: 0,
    lastHappyAt: 0,
  });

  useEffect(() => {
    const b = brainRef.current;
    b.cpu = ambient.cpu;
    b.ram = ambient.ram;
    b.battery = ambient.battery;
    b.charging = ambient.charging;
    b.idleSecs = ambient.idleSecs;
    b.game = ambient.game;
  }, [ambient]);

  useEffect(() => {
    const b = brainRef.current;
    b.night = isNight();
    b.morning = isMorning();
    b.accessory = accessoryDress;
    // Re-evaluated on a timer so the pet falls asleep / yawns when the clock
    // crosses a boundary without needing a reload. The check itself is trivial.
    const timer = window.setInterval(() => {
      b.night = isNight();
      b.morning = isMorning();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [accessoryDress]);

  useEffect(() => {
    brainRef.current.happiness = happiness;
  }, [happiness]);

  // Events from the rest of the app: a notification makes the pet jump, and the
  // perching window tells the dock copy to hide while it is out.
  useEffect(() => {
    let alive = true;
    let offPerch: (() => void) | undefined;
    let offFollow: (() => void) | undefined;
    let offNotify: (() => void) | undefined;
    let offSleepFn: (() => void) | undefined;
    let offSync: (() => void) | undefined;
    let offTreat: (() => void) | undefined;
    let offPlay: (() => void) | undefined;

    const triggerReaction = (kind: "treat" | "play") => {
      const sim = simRef.current;
      const cr = sim.crab;
      const pSeason = sim.petSeason;
      if (!sim.petAllowed || !pSeason || !cr.active) return;
      const pPack = getLoadedPack(pSeason);
      const tr = dateLocale().startsWith("tr");
      const petName = petNameValueRef.current;
      cr.sleeping = false;
      cr.awakeFor = 16;
      cr.pauseTimer = 0;
      cr.heartTimer = 1.6;
      cr.heartBurstTimer = 1.45;
      cr.pettedTimer = 1.1;
      cr.mood = "happy";
      cr.moodTimer = kind === "treat" ? 1.8 : 2.1;
      cr.hopVy = kind === "treat" ? -185 : -215;
      cr.hopY = -2;
      cr.scaleBoost = kind === "treat" ? 0.28 : 0.3;
      if (kind === "play") {
        cr.dir = cr.dir === 1 ? -1 : 1;
      }
      const quotes = kind === "treat"
        ? (tr
            ? [
                ...(petName ? [`${petName} bayıldı! ♥`] : []),
                "Çok sevindim! ♥",
                "En iyi arkadaşım! ✨",
                "Sıcacık hissettirdi ♥",
              ]
            : [
                ...(petName ? [`${petName} loved it! ♥`] : []),
                "So happy! ♥",
                "Best friend ever! ✨",
                "Warm & cozy ♥",
              ])
        : (tr
            ? [
                ...(petName ? [`${petName} zıplıyor!`] : []),
                "Yaşasın oyun! ✨",
                "Hadi oynayalım!",
                "Enerjim tavan! ♥",
              ]
            : [
                ...(petName ? [`${petName} has zoomies!`] : []),
                "Playtime! ✨",
                "Wheee! ♥",
                "Zoom zoom!",
              ]);
      cr.speechText = quotes[Math.floor(Math.random() * quotes.length)];
      cr.speechTimer = 2.6;
      const burstKind: ScatteredParticle["kind"] =
        pPack?.behavior?.scatteredKind ??
        (pSeason === "rain" ? "droplet"
        : pSeason === "leaves" ? "leaf"
        : pSeason === "blossom" ? "petal"
        : "spark");
      const burstY = sim.ridgeEdge === "bottom" ? sim.h : 0;
      const burstVy = sim.ridgeEdge === "bottom" ? 65 : -65;
      spawnScattered(sim, burstKind, cr.x, burstY, -cr.dir * 42, burstVy, kind === "play" ? 10 : 8);
    };

    try {
      listen<string>("nuvoraos-pet-perch", (event) => {
        if (!alive) return;
        const state = String(event.payload ?? "");
        const out = state === "perched" || state === "fall";
        perchedRef.current = out;
      }).then((fn) => {
        if (!alive) fn();
        else offPerch = fn;
      }).catch(() => {});

      listen<boolean>("nuvoraos-pet-follow-state", (event) => {
        if (!alive) return;
        const wasFollowing = followingRef.current;
        const next = !!event.payload;
        followingRef.current = next;
        if (wasFollowing && !next) {
          const cr = simRef.current.crab;
          if (cr.active) {
            cr.sleeping = false;
            cr.awakeFor = 10;
            cr.pauseTimer = 0;
            cr.hopVy = -110;
            cr.hopY = -2;
            cr.scaleBoost = 0.14;
            cr.heartTimer = 0;
            cr.heartBurstTimer = 0;
            cr.speechTimer = 0;
          }
        }
      }).then((fn) => {
        if (!alive) fn();
        else offFollow = fn;
      }).catch(() => {});

      listen<unknown>("nuvoraos-pet-notify", () => {
        if (!alive) return;
        brainRef.current.notifyAt = performance.now();
      }).then((fn) => {
        if (!alive) fn();
        else offNotify = fn;
      }).catch(() => {});

      listen<boolean>("nuvoraos-pet-sleep-now", (event) => {
        if (!alive) return;
        const cr = simRef.current.crab;
        if (event.payload) {
          cr.sleeping = true;
          cr.awakeFor = 0;
          cr.mood = "roam";
          cr.moodTimer = 0;
          cr.hopY = 0;
          cr.hopVy = 0;
        } else {
          cr.sleeping = false;
          cr.awakeFor = 12;
        }
      }).then((fn) => {
        if (!alive) fn();
        else offSleepFn = fn;
      }).catch(() => {});

      listen<PetSyncPayload>(PET_HAPPINESS_EVENT, (event) => {
        if (!alive || !event.payload) return;
        syncPetStateFromPayload(event.payload);
        if (typeof event.payload.happiness === "number") {
          setHappiness(event.payload.happiness);
        }
      }).then((fn) => {
        if (!alive) fn();
        else offSync = fn;
      }).catch(() => {});

      listen<unknown>(PET_TREAT_EVENT, () => {
        if (!alive) return;
        triggerReaction("treat");
      }).then((fn) => {
        if (!alive) fn();
        else offTreat = fn;
      }).catch(() => {});

      listen<unknown>(PET_PLAY_EVENT, () => {
        if (!alive) return;
        triggerReaction("play");
      }).then((fn) => {
        if (!alive) fn();
        else offPlay = fn;
      }).catch(() => {});
    } catch {
      /* no Tauri host (preview harness) */
    }
    return () => {
      alive = false;
      offPerch?.();
      offFollow?.();
      offNotify?.();
      offSleepFn?.();
      offSync?.();
      offTreat?.();
      offPlay?.();
    };
  }, []);

  // Only the dock owns the perching watcher: it is alive all day, and the notch
  // window lives at the top of the screen where windows do not have title bars.
  useEffect(() => {
    if (!openBottom) return;
    const enabled = petAllowedOnSurface && petSettings.perch && petPreview === null;
    invoke("set_pet_perch_enabled", { enabled }).catch(() => {});
    return () => {
      if (enabled) invoke("set_pet_perch_enabled", { enabled: false }).catch(() => {});
    };
  }, [openBottom, petAllowedOnSurface, petSettings.perch, petPreview]);
  const uid = useId().replace(/:/g, "");
  const snowGradId = `nuvoraosSnowFill-${uid}`;
  const iceGradId = `nuvoraosIceFill-${uid}`;
  const layerRef = useRef<HTMLDivElement>(null);
  const frostCanvasRef = useRef<HTMLCanvasElement>(null);
  const perimeterCanvasRef = useRef<HTMLCanvasElement>(null);
  const liveStaticSvgRef = useRef<SVGSVGElement>(null);
  const liveStaticGroupRef = useRef<SVGGElement>(null);
  const perimeterSvgRef = useRef<SVGSVGElement>(null);
  const rasterCacheRef = useRef<Map<string, RasterEntry>>(new Map());
  const rasterSeqRef = useRef(0);

  const clearRasterCache = () => {
    rasterSeqRef.current++;
    for (const entry of rasterCacheRef.current.values()) {
      if (entry.canvas) {
        entry.canvas.width = 0;
        entry.canvas.height = 0;
      }
    }
    rasterCacheRef.current.clear();
  };

  useEffect(() => {
    clearRasterCache();
    return () => {
      clearRasterCache();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [season, packVer]);
  const snowSvgRef = useRef<SVGSVGElement>(null);
  const icicleGroupRef = useRef<SVGGElement>(null);
  const sparkleGroupRef = useRef<SVGGElement>(null);
  const driftPathRef = useRef<SVGPathElement>(null);
  const driftShadowRef = useRef<SVGPathElement>(null);
  const driftShineRef = useRef<SVGPathElement>(null);

  // `open` tracks whether the host surface is currently a full panel (expanded)
  // or the collapsed pill. The perimeter must switch contour models with it.
  const [geom, setGeom] = useState<{ w: number; h: number; open: boolean; corners?: CornerRadii }>({
    w: 0,
    h: 0,
    open: false,
  });
  const [perfLite, setPerfLite] = useState<boolean>(() =>
    typeof document !== "undefined" && document.documentElement.classList.contains("perf-lite")
  );

  const icicleRefs = useRef<(SVGGElement | null)[]>([]);
  const fallingRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const scatteredRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const rippleRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const pileRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const clumpRef = useRef<HTMLSpanElement>(null);
  const clumpPartRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const snowmanRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const petRef = useRef<HTMLSpanElement | null>(null);
  const petHeartRef = useRef<HTMLSpanElement | null>(null);
  const petHeartBurstRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const petNameRef = useRef<HTMLSpanElement | null>(null);
  const petZzzRef = useRef<HTMLSpanElement | null>(null);
  const petSpeechRef = useRef<HTMLSpanElement | null>(null);
  const auraRef = useRef<HTMLDivElement | null>(null);
  const petNoteRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const beatRef = useRef({
    bass: 0,
    mid: 0,
    treble: 0,
    energy: 0,
    lastAt: 0,
    phase: 0,
    noteCooldown: 0,
    notes: Array.from({ length: 3 }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      age: 0,
      maxAge: 1.05,
      glyph: "♪",
    })),
  });
  const perimeterGroupRef = useRef<SVGGElement | null>(null);
  const popRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const tumbleweedRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const simRef = useRef<{
    bins: Float32Array;
    profile: Float32Array;
    storeKey: string;
    /** Theme the falling particles were seeded for; a change re-seeds them. */
    fallKey: string;
    icicles: IcicleSpec[];
    iceHealth: Float32Array;
    lanterns: { el: SVGGElement; x: number; y: number; angle: number; vel: number }[];
    tumbleweeds: TumbleweedSpec[];
    falling: FallingParticle[];
    scattered: ScatteredParticle[];
    ripples: RippleSpec[];
    pile: PileLeaf[];
    clump: ClumpSpec;
    snowmen: SnowmanSpec[];
    crab: CrabSpec;
    pop: PopPiece[];
    /** Leaves are only heaped on the dock, where the ridge is open air above. */
    heapable: boolean;
    lastPointerX: number;
    lastPointerY: number;
    /** `performance.now()` of the previous pointer event, for real speed. */
    lastPointerT: number;
    hasPointer: boolean;
    dirtyDrift: boolean;
    pileDirty: boolean;
    lastPerimKey: string;
    lastFrostKey: string;
    /** Box the markup currently on screen was generated for. */
    lastPaintW: number;
    lastPaintH: number;
    /** Theme/shape inputs of that markup, without the box size. */
    lastPerimShape: string;
    /** Last box the ResizeObserver reported, as a float. */
    liveW: number;
    liveH: number;
    /** Last box that reset the settle debounce timer. */
    lastMoveW: number;
    lastMoveH: number;
    /** Live motionLite SVG tracking during open/close resize. */
    motionW: number;
    motionH: number;
    motionCornersKey: string;
    lastMotionPaintAt: number;
    isMotionActive: boolean;
    /** Whether the current theme has an active dynamic SVG overlay. */
    hasDynamic: boolean;
    /** Generation of the garland markup, bumped on every rebuild. */
    perimGen: number;
    /** When the garland markup was last replaced (`performance.now()`). */
    perimPaintAt: number;
    /** Garland ambient animations currently being stepped by hand. */
    ornaments: Animation[];
    /** `perimGen` the captured `ornaments` belong to. */
    ornGen: number;
    /** Time of the last ambient step, in ms. */
    ornAt: number;
    layerRect: DOMRect | null;
    wakeRaf: (() => void) | null;
    w: number;
    h: number;
    settledH: number;
    radius: number;
    hostCorners?: CornerRadii;
    frostSpread: boolean;
    corners: CornerRadii;
    ridgeEdge: "top" | "bottom";
    season: SeasonEffect | null;
    petSeason: SeasonEffect | null;
    petAllowed: boolean;
    /** A store preview is running, so the static-surface pets may show too. */
    petPreview: boolean;
    petSurface: "both" | "dock" | "notch";
    petScale: number;
    /** Licence says the snowman can be stacked (see `snowmanUnlocked`). */
    snowmanUnlocked: boolean;
  }>({
    bins: new Float32Array(0),
    profile: new Float32Array(0),
    storeKey: "",
    fallKey: "",
    icicles: [],
    iceHealth: new Float32Array(0),
    lanterns: [],
    tumbleweeds: Array.from({ length: MAX_TUMBLEWEEDS }, (_, i) => ({
      active: false,
      x: 0,
      dir: i % 2 === 0 ? 1 : -1,
      speed: 50,
      rot: 0,
      hopY: 0,
      hopVy: 0,
      scale: 0.9,
      cooldown: i === 0 ? 0.6 : 2.8,
    })),
    falling: Array.from({ length: MAX_FALLING }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      rot: 0,
      vr: 0,
      scale: 1,
      swayPhase: 0,
      swayAmp: 0,
      variant: 0,
      alpha: 0,
    })),
    scattered: Array.from({ length: MAX_SCATTERED }, () => ({
      active: false,
      kind: "snow",
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      rot: 0,
      vr: 0,
      scale: 1,
      life: 0,
      maxLife: 1,
      variant: 0,
    })),
    ripples: Array.from({ length: MAX_RIPPLES }, () => ({
      active: false,
      x: 0,
      y: 0,
      age: 0,
      maxAge: 0.7,
      maxR: 12,
    })),
    pile: Array.from({ length: MAX_PILE }, () => ({
      active: false,
      x: 0,
      y: 0,
      rot: 0,
      scale: 1,
      variant: 0,
      age: 0,
    })),
    clump: {
      active: false,
      mass: 0,
      x: 0,
      tx: 0,
      y: 0,
      rot: 0,
      touchAt: 0,
      moveAt: 0,
      alpha: 0,
      cooldown: 0,
      pickup: 1 / 486,
    },
    snowmen: [
      { active: false, build: 0, alpha: 0, x: 0, y: 0 },
      { active: false, build: 0, alpha: 0, x: 0, y: 0 },
    ],
    crab: {
      active: false,
      x: 80,
      dir: 1,
      speed: 24,
      walkPhase: 0,
      pauseTimer: 0,
      hopY: 0,
      hopVy: 0,
      mood: "roam",
      moodTimer: 0,
      petCooldown: 0,
      roamTime: 0,
      transferOutTimer: 0,
      webDropY: 0,
      scaleBoost: 0,
      sleeping: false,
      awakeFor: 0,
      heartTimer: 0,
      heartBurstTimer: 0,
      pettedTimer: 0,
      petStreak: 0,
      lastPetAt: 0,
      speechText: "",
      speechTimer: 0,
    },
    pop: Array.from({ length: MAX_POP_PIECES }, () => ({
      active: false,
      kind: "ball" as const,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      rot: 0,
      vr: 0,
      size: 10,
      landed: false,
      bounces: 0,
      rest: 0,
      alpha: 0,
    })),
    heapable: false,
    lastPointerX: 0,
    lastPointerY: 0,
    lastPointerT: 0,
    hasPointer: false,
    dirtyDrift: true,
    pileDirty: true,
    lastPerimKey: "",
    lastFrostKey: "",
    lastPaintW: -1,
    lastPaintH: -1,
    lastPerimShape: "",
    liveW: 0,
    liveH: 0,
    lastMoveW: 0,
    lastMoveH: 0,
    motionW: -1,
    motionH: -1,
    motionCornersKey: "",
    lastMotionPaintAt: 0,
    isMotionActive: false,
    hasDynamic: false,
    perimGen: 0,
    perimPaintAt: 0,
    ornaments: [] as Animation[],
    ornGen: -1,
    ornAt: 0,
    layerRect: null as DOMRect | null,
    wakeRaf: null as (() => void) | null,
    w: 0,
    h: 0,
    settledH: 0,
    radius,
    hostCorners: undefined,
    frostSpread: true,
    corners: { tl: radius, tr: radius, br: radius, bl: radius },
    ridgeEdge: edge === "bottom" && !openBottom ? "bottom" : "top",
    season: null,
    petSeason: null,
    petAllowed: true,
    petPreview: false,
    petSurface: "both",
    petScale: 1,
    snowmanUnlocked: false,
  });

  useEffect(() => {
    const sim = simRef.current;
    // Follow the previewed pet while a store preview runs, otherwise the theme.
    sim.petSeason = renderedPetSeason;
    sim.petAllowed = petAllowedOnSurface;
    sim.petPreview = petPreview !== null;
    sim.petSurface = petSettings.surface;
    sim.petScale = petScaleMult;
    sim.snowmanUnlocked = snowmanUnlocked;
    if (!petAllowedOnSurface) {
      sim.crab.active = false;
      sim.crab.transferOutTimer = 0;
    }
  }, [renderedPetSeason, petAllowedOnSurface, petSettings.surface, petScaleMult, snowmanUnlocked, petPreview]);

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setPerfLite(root.classList.contains("perf-lite"));
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);

  const readHostCorners = (el: HTMLElement): CornerRadii | undefined => {
    const host = el.parentElement;
    if (!host) return undefined;
    const cs = getComputedStyle(host);
    const tl = parseFloat(cs.borderTopLeftRadius) || 0;
    const tr = parseFloat(cs.borderTopRightRadius) || 0;
    const br = parseFloat(cs.borderBottomRightRadius) || 0;
    const bl = parseFloat(cs.borderBottomLeftRadius) || 0;
    return tl > 0 || tr > 0 || br > 0 || bl > 0 ? { tl, tr, br, bl } : undefined;
  };

  const syncSnowBinsForWidth = (
    sim: typeof simRef.current,
    w: number,
    seasonVal: SeasonEffect | null,
    pileVal: number
  ) => {
    const binCount = clamp(Math.round(w / DRIFT_BIN_PX), 20, 320);
    const storeKey = seasonVal ?? "";
    if (sim.bins.length !== binCount || sim.storeKey !== storeKey) {
      const saved = isSnowSurface(seasonVal) ? driftStore.get(storeKey) : undefined;
      const next = new Float32Array(binCount);
      if (isSnowSurface(seasonVal)) {
        sim.profile = buildDriftProfile(binCount);
        if (saved && saved.length > 0) {
          next.set(resampleBins(saved, binCount));
        } else {
          const startDepth = clamp((pileVal ?? 14) / 14, 0.7, 1.3);
          for (let i = 0; i < binCount; i++) {
            next[i] = DRIFT_FULL * (0.16 + 0.1 * seededNoise(i, 311)) * startDepth;
          }
        }
      } else {
        sim.profile = new Float32Array(0);
      }
      sim.bins = next;
      sim.storeKey = storeKey;
      if (isSnowSurface(seasonVal)) driftStore.set(storeKey, sim.bins);
    }
  };

  const exitMotionMode = () => {
    const sim = simRef.current;
    sim.isMotionActive = false;
    sim.motionW = -1;
    sim.motionH = -1;
    sim.motionCornersKey = "";
    layerRef.current?.classList.remove("is-resizing");
    if (liveStaticGroupRef.current) {
      liveStaticGroupRef.current.innerHTML = "";
    }
    if (liveStaticSvgRef.current) {
      liveStaticSvgRef.current.style.display = "none";
      liveStaticSvgRef.current.style.transform = "";
    }
  };

  const paintMotionFrame = (w: number, h: number, activeSeason: SeasonEffect, forceRebuild = false) => {
    if (w < 24 || h < 18) return;
    const sim = simRef.current;
    const now = performance.now();
    rasterSeqRef.current++;

    if (!sim.isMotionActive) {
      sim.isMotionActive = true;
      layerRef.current?.classList.add("is-resizing");
      if (perimeterCanvasRef.current) perimeterCanvasRef.current.style.opacity = "0";
      if (perimeterSvgRef.current) perimeterSvgRef.current.style.display = "none";
    }

    const dw = Math.abs(w - sim.motionW);
    const dh = Math.abs(h - sim.motionH);
    const cornersKey = `${Math.round(sim.corners.tl)},${Math.round(sim.corners.tr)},${Math.round(sim.corners.br)},${Math.round(sim.corners.bl)}`;
    const scaleSkew =
      sim.motionW > 0 && sim.motionH > 0
        ? Math.max(Math.abs(w / sim.motionW - 1), Math.abs(h / sim.motionH - 1))
        : 1;
    const needRebuild =
      forceRebuild ||
      sim.motionW <= 0 ||
      sim.motionH <= 0 ||
      (now - sim.lastMotionPaintAt >= MOTION_PAINT_MS &&
        (dw >= 1.5 || dh >= 1.5 || cornersKey !== sim.motionCornersKey)) ||
      dw >= 18 ||
      dh >= 14 ||
      scaleSkew > 0.08;

    const liveSvg = liveStaticSvgRef.current;
    const liveGroup = liveStaticGroupRef.current;
    if (!liveSvg || !liveGroup) return;

    if (needRebuild) {
      const layers = buildPerimeterLayers(
        activeSeason,
        w,
        h,
        sim.corners,
        { closed: false, edge, openBottom },
        `${uid}m`,
        true
      );
      if (layers.staticSvg) {
        liveSvg.style.display = "";
        liveSvg.style.transform = "";
        liveSvg.setAttribute("viewBox", `${-PERIM_PAD} ${-PERIM_PAD} ${w + PERIM_PAD * 2} ${h + PERIM_PAD * 2}`);
        liveSvg.style.width = `${w + PERIM_PAD * 2}px`;
        liveSvg.style.height = `${h + PERIM_PAD * 2}px`;
        liveGroup.innerHTML = layers.staticSvg;
        sim.motionW = w;
        sim.motionH = h;
        sim.motionCornersKey = cornersKey;
        sim.lastMotionPaintAt = now;
      } else {
        liveGroup.innerHTML = "";
        liveSvg.style.display = "none";
      }
    } else if (sim.motionW > 0 && sim.motionH > 0) {
      const sx = w / sim.motionW;
      const sy = h / sim.motionH;
      liveSvg.style.transform = `scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
    }
  };

  const clearLivePerimeter = () => {
    const sim = simRef.current;
    exitMotionMode();
    const perimCanvas = perimeterCanvasRef.current;
    if (perimCanvas) {
      const ctx = perimCanvas.getContext("2d");
      if (ctx && perimCanvas.width > 0 && perimCanvas.height > 0) {
        ctx.clearRect(0, 0, perimCanvas.width, perimCanvas.height);
      }
      perimCanvas.style.opacity = "0";
      perimCanvas.style.transform = "";
    }
    const perimSvg = perimeterSvgRef.current;
    if (perimSvg) {
      perimSvg.style.transform = "";
      perimSvg.style.display = "none";
    }
    if (perimeterGroupRef.current) {
      perimeterGroupRef.current.innerHTML = "";
    }
    sim.hasDynamic = false;
    sim.lanterns = [];
    sim.ornaments = [];
    sim.lastPaintW = -1;
    sim.lastPaintH = -1;
    sim.lastPerimKey = "";
  };

  const applyPerimeterResult = (
    w: number,
    h: number,
    entry: RasterEntry,
    perimShape: string,
    perimKey: string,
    activeSeason: SeasonEffect
  ) => {
    const sim = simRef.current;
    const perimCanvas = perimeterCanvasRef.current;
    if (perimCanvas) {
      if (entry.canvas) {
        if (perimCanvas.width !== entry.canvas.width || perimCanvas.height !== entry.canvas.height) {
          perimCanvas.width = entry.canvas.width;
          perimCanvas.height = entry.canvas.height;
        }
        perimCanvas.style.width = `${entry.cssW}px`;
        perimCanvas.style.height = `${entry.cssH}px`;
        perimCanvas.style.transform = "";
        const ctx = perimCanvas.getContext("2d");
        if (ctx) {
          ctx.clearRect(0, 0, perimCanvas.width, perimCanvas.height);
          ctx.drawImage(entry.canvas, 0, 0);
        }
        perimCanvas.style.opacity = "1";
      } else {
        const ctx = perimCanvas.getContext("2d");
        if (ctx && perimCanvas.width > 0 && perimCanvas.height > 0) {
          ctx.clearRect(0, 0, perimCanvas.width, perimCanvas.height);
        }
        perimCanvas.style.opacity = "0";
        perimCanvas.style.transform = "";
      }
    }

    const perimSvg = perimeterSvgRef.current;
    const perimGroup = perimeterGroupRef.current;
    if (perimSvg && perimGroup) {
      perimSvg.style.transform = "";
      if (entry.dynamicSvg) {
        perimSvg.style.display = "";
        perimSvg.style.opacity = "1";
        perimSvg.setAttribute("viewBox", `${-PERIM_PAD} ${-PERIM_PAD} ${w + PERIM_PAD * 2} ${h + PERIM_PAD * 2}`);
        perimSvg.style.width = `${w + PERIM_PAD * 2}px`;
        perimSvg.style.height = `${h + PERIM_PAD * 2}px`;
        perimGroup.innerHTML = entry.dynamicSvg;
        sim.hasDynamic = true;
        sim.perimGen++;
        sim.perimPaintAt = performance.now();
        const lanSel = getLoadedPack(activeSeason)?.behavior?.lanternSelector;
        if (lanSel) {
          const nodes = Array.from(perimGroup.querySelectorAll<SVGGElement>(lanSel));
          sim.lanterns = nodes
            .map((node) => {
              const swing = node.querySelector<SVGGElement>(`${lanSel}-swing`);
              if (!swing) return null;
              return {
                el: swing,
                x: parseFloat(node.dataset.x || "0"),
                y: parseFloat(node.dataset.y || "0"),
                angle: 0,
                vel: 0,
              };
            })
            .filter((item): item is { el: SVGGElement; x: number; y: number; angle: number; vel: number } => item !== null);
        } else {
          sim.lanterns = [];
        }
      } else {
        perimGroup.innerHTML = "";
        perimSvg.style.display = "none";
        sim.hasDynamic = false;
        sim.lanterns = [];
        sim.ornaments = [];
      }
    }

    exitMotionMode();
    sim.lastPaintW = w;
    sim.lastPaintH = h;
    sim.lastPerimShape = perimShape;
    sim.lastPerimKey = perimKey;
  };

  // Repaint the ornaments for a box measured right now, synchronously, without
  // waiting for React. During Framer Motion open/close springs we paint a fast
  // synchronous `motionLite` SVG (~24ms throttle) so the contour unfolds live,
  // then swap atomically to the cached full-detail `<canvas>` once settled.
  const paintLive = (w: number, h: number, hostCorners?: CornerRadii, force = false) => {
    const sim = simRef.current;
    sim.w = w;
    sim.h = h;
    sim.hostCorners = hostCorners;
    sim.corners = resolveCorners(w, h, radius, hostCorners);
    sim.radius = radius;
    sim.ridgeEdge = edge === "bottom" && !openBottom ? "bottom" : "top";
    sim.heapable = openBottom;
    sim.pileDirty = true;

    const snowSvg = snowSvgRef.current;
    if (snowSvg && w > 0 && h > 0) {
      snowSvg.setAttribute("viewBox", `0 -24 ${w} ${h + 48}`);
      snowSvg.style.width = `${w}px`;
      snowSvg.style.height = `${h + 48}px`;
    }

    if (!season || w <= 0 || h <= 0) return;

    if (isSnowSurface(season)) {
      syncSnowBinsForWidth(sim, w, season, pile ?? 14);
      sim.dirtyDrift = true;
      if (sim.bins.length > 0 && sim.profile.length > 0) {
        const { fill, crest } = buildSnowDriftPath(sim.bins, sim.profile, w, h, sim.corners, sim.ridgeEdge);
        if (driftPathRef.current) driftPathRef.current.setAttribute("d", fill);
        if (driftShadowRef.current) driftShadowRef.current.setAttribute("d", fill);
        if (driftShineRef.current) driftShineRef.current.setAttribute("d", crest);
        sim.dirtyDrift = false;
      }
      if (frostSpreadEnabled) {
        const frostKey = `${Math.round(w)}|${Math.round(h)}|${sim.corners.tl},${sim.corners.tr},${sim.corners.br},${sim.corners.bl}|${sim.ridgeEdge}|${openBottom ? 1 : 0}`;
        if (frostKey !== sim.lastFrostKey) {
          sim.lastFrostKey = frostKey;
          drawFrostSpread(frostCanvasRef.current, w, h, sim.corners, sim.ridgeEdge, openBottom);
        }
      }
      if (sim.ridgeEdge === "bottom" && sim.settledH > 0) {
        const dy = (h - sim.settledH).toFixed(1);
        if (icicleGroupRef.current) icicleGroupRef.current.setAttribute("transform", `translate(0 ${dy})`);
        if (sparkleGroupRef.current) sparkleGroupRef.current.setAttribute("transform", `translate(0 ${dy})`);
      }
      return;
    }

    if (w < 24 || h < 18) {
      if (force) {
        clearLivePerimeter();
      } else if (sim.isMotionActive) {
        exitMotionMode();
      }
      return;
    }

    const perimShape = `${season}|${edge}|${openBottom ? 1 : 0}|${packVer}|${revision}|${Math.round(sim.corners.tl / 2)},${Math.round(sim.corners.tr / 2)},${Math.round(sim.corners.br / 2)},${Math.round(sim.corners.bl / 2)}`;

    if (!force) {
      const movedFromSettled =
        sim.lastPaintW < 0 ||
        Math.abs(w - sim.lastPaintW) >= 1.5 ||
        Math.abs(h - sim.lastPaintH) >= 1.5 ||
        perimShape !== sim.lastPerimShape;
      if (!sim.isMotionActive && !movedFromSettled) return;
      paintMotionFrame(w, h, season);
      return;
    }

    if (w < 36 || h < 20) {
      clearLivePerimeter();
      return;
    }
    if (paused) {
      exitMotionMode();
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const qW = Math.round(w);
    const qH = Math.round(h);
    const perimKey = `${season}|${qW}|${qH}|${Math.round(sim.corners.tl / 2)},${Math.round(sim.corners.tr / 2)},${Math.round(sim.corners.br / 2)},${Math.round(sim.corners.bl / 2)}|${edge}|${openBottom ? 1 : 0}|${packVer}|${dpr}`;

    if (perimKey === sim.lastPerimKey && !sim.isMotionActive && sim.lastPaintW > 0) {
      return;
    }

    const cached = rasterCacheRef.current.get(perimKey);
    if (cached) {
      rasterCacheRef.current.delete(perimKey);
      rasterCacheRef.current.set(perimKey, cached);
      applyPerimeterResult(cached.w, cached.h, cached, perimShape, perimKey, season);
      return;
    }

    const settledCornersKey = `${Math.round(sim.corners.tl)},${Math.round(sim.corners.tr)},${Math.round(sim.corners.br)},${Math.round(sim.corners.bl)}`;
    if (
      sim.lastPaintW < 0 ||
      (sim.isMotionActive &&
        (Math.abs(qW - sim.motionW) > 1.5 ||
          Math.abs(qH - sim.motionH) > 1.5 ||
          settledCornersKey !== sim.motionCornersKey))
    ) {
      paintMotionFrame(qW, qH, season, true);
    }

    const layers = buildPerimeterLayers(
      season,
      qW,
      qH,
      sim.corners,
      { closed: false, edge, openBottom },
      uid,
      false
    );
    if (!layers.staticSvg && !layers.dynamicSvg) {
      clearLivePerimeter();
      return;
    }

    const seq = ++rasterSeqRef.current;
    const targetSeason = season;
    const cssW = Math.ceil(qW + STATIC_PAD_X * 2);
    const cssH = Math.ceil(qH + STATIC_PAD_Y * 2);
    const filterCss = getVineFilter(targetSeason);

    void rasterizeStaticSvg(layers.staticSvg, qW, qH, filterCss, dpr).then((offCanvas) => {
      if (seq !== rasterSeqRef.current) {
        if (offCanvas) {
          offCanvas.width = 0;
          offCanvas.height = 0;
        }
        return;
      }
      if (layers.staticSvg && !offCanvas) return;
      const entry: RasterEntry = {
        canvas: offCanvas,
        w: qW,
        h: qH,
        cssW,
        cssH,
        dynamicSvg: layers.dynamicSvg,
      };
      const cache = rasterCacheRef.current;
      cache.set(perimKey, entry);
      while (cache.size > RASTER_CACHE_MAX) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey === undefined) break;
        const evicted = cache.get(oldestKey);
        cache.delete(oldestKey);
        if (evicted?.canvas) {
          evicted.canvas.width = 0;
          evicted.canvas.height = 0;
        }
      }
      applyPerimeterResult(qW, qH, entry, perimShape, perimKey, targetSeason);
    });
  };

  const paintLiveRef = useRef(paintLive);
  paintLiveRef.current = paintLive;

  // A layout effect so every resize tick paints synchronously BEFORE browser Paint
  // (keeping perimeter/snow frame-synced with Dock & Notch springs without tearing down on pause).
  useLayoutEffect(() => {
    simRef.current.lastPerimKey = "";
    simRef.current.lastFrostKey = "";
    simRef.current.lastPerimShape = "";
    simRef.current.lastPaintW = -1;
    simRef.current.lastPaintH = -1;
    simRef.current.liveW = 0;
    simRef.current.liveH = 0;
    simRef.current.lastMoveW = 0;
    simRef.current.lastMoveH = 0;
    exitMotionMode();
    const el = layerRef.current;
    if (!el) return;
    let settleTimer: number | undefined;
    let lastCommittedW = 0;

    const refreshRect = () => {
      simRef.current.layerRect = el.getBoundingClientRect();
    };

    const commitGeom = (measuredW?: number, measuredH?: number) => {
      settleTimer = undefined;
      const sim = simRef.current;
      const w = Math.round(measuredW ?? el.clientWidth);
      const h = Math.round(measuredH ?? el.clientHeight);
      sim.layerRect = el.getBoundingClientRect();
      if (w <= 0 || h <= 0) return;
      lastCommittedW = w;
      const hostCorners = readHostCorners(el);
      const isOpen = openBottom || h > 60;
      paintLiveRef.current(
        measuredW ?? (sim.liveW > 0 ? sim.liveW : w),
        measuredH ?? (sim.liveH > 0 ? sim.liveH : h),
        hostCorners,
        true
      );
      simRef.current.wakeRaf?.();
      setGeom((prev) => {
        const sameSize = prev.w === w && prev.h === h;
        const sameCorners =
          prev.corners?.tl === hostCorners?.tl &&
          prev.corners?.tr === hostCorners?.tr &&
          prev.corners?.br === hostCorners?.br &&
          prev.corners?.bl === hostCorners?.bl;
        if (sameSize && sameCorners && prev.open === isOpen) return prev;
        return { w, h, open: isOpen, corners: hostCorners };
      });
    };

    const sync = (entries?: ResizeObserverEntry[]) => {
      const box = entries?.[0]?.borderBoxSize?.[0];
      const liveW = box ? box.inlineSize : el.clientWidth;
      const liveH = box ? box.blockSize : el.clientHeight;
      if (liveW <= 0 || liveH <= 0) return;
      const sim = simRef.current;
      sim.liveW = liveW;
      sim.liveH = liveH;
      if (lastCommittedW === 0) {
        commitGeom(liveW, liveH);
        return;
      }
      const snowMode = isSnowSurface(season);
      if (snowMode) {
        sim.layerRect = el.getBoundingClientRect();
      }
      const hostCorners = readHostCorners(el);
      // Redraw/stretch immediately on every resize frame so vines/snow animate in sync with the container.
      paintLiveRef.current(liveW, liveH, hostCorners);
      sim.wakeRaf?.();
      if (
        settleTimer === undefined ||
        Math.abs(liveW - sim.lastMoveW) >= 0.9 ||
        Math.abs(liveH - sim.lastMoveH) >= 0.9
      ) {
        sim.lastMoveW = liveW;
        sim.lastMoveH = liveH;
        if (settleTimer !== undefined) window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => commitGeom(), 40);
      }
    };

    sync();
    const ro = new ResizeObserver((entries) => sync(entries));
    ro.observe(el);
    window.addEventListener("resize", refreshRect);
    window.addEventListener("scroll", refreshRect, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", refreshRect);
      window.removeEventListener("scroll", refreshRect, true);
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
    };
  }, [season, openBottom, edge, packVer]);

  const corners = useMemo(
    () => resolveCorners(geom.w, geom.h, radius, geom.corners),
    [geom.w, geom.h, radius, geom.corners]
  );

  // Where the snow ridge actually sits. The notch pill hangs from the top of the
  // screen, so its TOP border is against the bezel and cannot carry a ridge;
  // only its free bottom edge can. Everything else keeps the ridge on top.
  const ridgeEdge: "top" | "bottom" = edge === "bottom" && !openBottom ? "bottom" : "top";

  const icicles = useMemo(
    () => (isSnowSurface(season) && geom.w > 0 ? buildIcicles(geom.w, geom.h, corners, ridgeEdge) : []),
    [season, geom.w, geom.h, corners, ridgeEdge]
  );

  const sparkles = useMemo(
    () => (isSnowSurface(season) && geom.w > 0 ? buildSnowSparkles(geom.w, geom.h, ridgeEdge) : []),
    [season, geom.w, geom.h, ridgeEdge]
  );

  useLayoutEffect(() => {
    const el = layerRef.current;
    if (!season || isSnowSurface(season) || paused || !el) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (w < 36 || h < 20) {
      clearLivePerimeter();
      return;
    }
    if (!simRef.current.isMotionActive) {
      paintLiveRef.current(w, h, readHostCorners(el), true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [season, edge, openBottom, packVer, revision, paused]);

  useEffect(() => {
    const sim = simRef.current;
    // `step()` keeps `sim.w` / `sim.h` at the live pixel size every frame, so
    // do not overwrite them with the settled (quantised) `geom` here.
    sim.settledH = geom.h;
    sim.radius = radius;
    sim.hostCorners = geom.corners;
    sim.frostSpread = frostSpreadEnabled;
    sim.corners = corners;
    sim.ridgeEdge = ridgeEdge;
    sim.season = season;
    sim.icicles = icicles;
    sim.heapable = openBottom;

    if (icicleGroupRef.current) icicleGroupRef.current.removeAttribute("transform");
    if (sparkleGroupRef.current) sparkleGroupRef.current.removeAttribute("transform");

    if (!season || geom.w <= 0) return;

    if (isSnowSurface(season) && frostSpreadEnabled) {
      const frostKey = `${Math.round(geom.w)}|${Math.round(geom.h)}|${corners.tl},${corners.tr},${corners.br},${corners.bl}|${ridgeEdge}|${openBottom ? 1 : 0}`;
      if (frostKey !== sim.lastFrostKey) {
        sim.lastFrostKey = frostKey;
        drawFrostSpread(frostCanvasRef.current, geom.w, geom.h, corners, ridgeEdge, openBottom);
      }
    }

    syncSnowBinsForWidth(sim, geom.w, season, pile ?? 14);
    const storeKey = season ?? "";

    if (sim.iceHealth.length !== icicles.length) {
      const nextHealth = new Float32Array(icicles.length);
      nextHealth.fill(1);
      sim.iceHealth = nextHealth;
    }

    sim.dirtyDrift = true;

    // A theme change must restart the falling particles. They live in the same
    // sim across renders, and a particle only re-seeds itself when it goes
    // inactive: switching from rain (135-195 px/s) to snow kept the rain speed,
    // so every theme suddenly rained down fast until the window was reopened.
    if (sim.fallKey !== storeKey) {
      sim.fallKey = storeKey;
      for (let i = 0; i < MAX_FALLING; i++) sim.falling[i].active = false;
    }

    const count = clamp(density ?? 14, 6, MAX_FALLING);
    for (let i = 0; i < MAX_FALLING; i++) {
      const p = sim.falling[i];
      if (i < count) {
        if (!p.active) {
          p.active = true;
          p.x = Math.random() * geom.w;
          p.y = -15 - Math.random() * 65;
          p.vy = season === "rain" ? 135 + Math.random() * 60 : season === "snow" ? 14 + Math.random() * 14 : 20 + Math.random() * 20;
          p.vx = season === "rain" ? -16 : (Math.random() - 0.5) * 14;
          p.rot = Math.random() * 360;
          p.vr = (Math.random() - 0.5) * 90;
          p.scale = 0.72 + Math.random() * 0.48;
          p.swayPhase = Math.random() * Math.PI * 2;
          p.swayAmp = season === "rain" ? 0 : 12 + Math.random() * 14;
          p.variant = i % 4;
          p.alpha = season === "rain" ? 0.35 + Math.random() * 0.2 : 0.72 + Math.random() * 0.25;
        }
      } else {
        p.active = false;
      }
    }
  }, [season, geom.w, geom.h, corners, edge, ridgeEdge, icicles, density, pile, frostSpreadEnabled, openBottom, radius]);

  const effectivePaused = paused || perfLite;
  const audioReactiveActive =
    audioReactiveSetting && entitlementHasAudioReactive(entitlements) && !effectivePaused;
  const audioReactiveRef = useRef(false);
  audioReactiveRef.current = audioReactiveActive;
  const surfaceId = openBottom ? "dock" : "notch";

  useEffect(() => {
    const b = beatRef.current;
    if (!audioReactiveActive) {
      b.bass = 0;
      b.mid = 0;
      b.treble = 0;
      b.energy = 0;
      b.noteCooldown = 0;
      for (let i = 0; i < b.notes.length; i++) {
        b.notes[i].active = false;
        const el = petNoteRefs.current[i];
        if (el && el.style.opacity !== "0") el.style.opacity = "0";
      }
      if (auraRef.current) {
        auraRef.current.style.opacity = "0";
        auraRef.current.style.transform = "";
      }
      if (perimeterSvgRef.current && !simRef.current.isMotionActive) {
        perimeterSvgRef.current.style.transform = "";
      }
      return;
    }

    let alive = true;
    let unlistenViz: (() => void) | undefined;
    try {
      listen<{ frequencies?: number[] }>("audio-visualization", (event) => {
        if (!alive) return;
        const freqs = event.payload?.frequencies;
        if (!freqs || freqs.length === 0) return;
        const b0 = freqs[0] ?? 0;
        const b1 = freqs[1] ?? 0;
        const b2 = freqs[2] ?? 0;
        const b3 = freqs[3] ?? 0;
        const b4 = freqs[4] ?? 0;
        const rawBass = clamp(((b0 * 0.65 + b1 * 0.35) - 0.18) / 0.82, 0, 1);
        const rawMid = clamp(((b1 * 0.35 + b2 * 0.65) - 0.18) / 0.82, 0, 1);
        const rawTreble = clamp(((b3 * 0.6 + b4 * 0.4) - 0.18) / 0.82, 0, 1);
        const rawEnergy = clamp(rawBass * 0.52 + rawMid * 0.33 + rawTreble * 0.15, 0, 1);
        const cur = beatRef.current;
        cur.bass = rawBass > cur.bass ? cur.bass * 0.3 + rawBass * 0.7 : cur.bass * 0.82 + rawBass * 0.18;
        cur.mid = rawMid > cur.mid ? cur.mid * 0.35 + rawMid * 0.65 : cur.mid * 0.82 + rawMid * 0.18;
        cur.treble = rawTreble > cur.treble ? cur.treble * 0.35 + cur.treble * 0.65 : cur.treble * 0.82 + rawTreble * 0.18;
        cur.energy = rawEnergy > cur.energy ? cur.energy * 0.35 + rawEnergy * 0.65 : cur.energy * 0.82 + rawEnergy * 0.18;
        cur.lastAt = performance.now();
      })
        .then((fn) => {
          if (!alive) fn();
          else unlistenViz = fn;
        })
        .catch(() => {});
    } catch {
      /* preview harness */
    }
    return () => {
      alive = false;
      unlistenViz?.();
    };
  }, [audioReactiveActive]);

  useEffect(() => {
    const petDisabled = effectivePetSeason === "snow" || !!getLoadedPack(effectivePetSeason)?.behavior?.petDisabled;
    if (!petAllowedOnSurface || petSettings.surface !== "both" || !effectivePetSeason || petDisabled) return;
    let alive = true;
    let unlistenTransfer: (() => void) | undefined;
    let unlistenAck: (() => void) | undefined;

    listen<{ from: string; to: string; season: SeasonEffect; dir: 1 | -1 }>("nuvoraos-pet-transfer", (event) => {
      if (!alive) return;
      const payload = event.payload;
      if (payload.to !== surfaceId || payload.season !== effectivePetSeason) return;
      const sim = simRef.current;
      if (effectivePaused || sim.w <= 60) return;
      const cr = sim.crab;
      cr.active = true;
      cr.transferOutTimer = 0;
      cr.dir = payload.dir;
      cr.x = payload.dir > 0 ? 26 : Math.max(26, sim.w - 26);
      cr.hopVy = -135;
      cr.hopY = -2;
      cr.pauseTimer = 0;
      cr.roamTime = 0;
      cr.mood = "happy";
      cr.moodTimer = 1.4;
      cr.scaleBoost = 0.18;
      const burstY = sim.ridgeEdge === "bottom" ? sim.h : 0;
      const pPack = getLoadedPack(effectivePetSeason);
      const kind: ScatteredParticle["kind"] =
        pPack?.behavior?.scatteredKind ??
        (effectivePetSeason === "rain" ? "droplet"
        : effectivePetSeason === "leaves" ? "leaf"
        : effectivePetSeason === "blossom" ? "petal"
        : "spark");
      spawnScattered(sim, kind, cr.x, burstY, cr.dir * 24, sim.ridgeEdge === "bottom" ? 45 : -45, 5);
      emit("nuvoraos-pet-ack", { to: payload.from, season: effectivePetSeason }).catch(() => {});
    }).then((fn) => {
      if (!alive) fn();
      else unlistenTransfer = fn;
    }).catch(() => {});

    listen<{ to: string; season: SeasonEffect }>("nuvoraos-pet-ack", (event) => {
      if (!alive) return;
      if (event.payload.to === surfaceId && event.payload.season === effectivePetSeason) {
        // Transfer confirmed; keep pet hidden on this surface until it returns.
        simRef.current.crab.transferOutTimer = -1;
      }
    }).then((fn) => {
      if (!alive) fn();
      else unlistenAck = fn;
    }).catch(() => {});

    return () => {
      alive = false;
      unlistenTransfer?.();
      unlistenAck?.();
    };
  }, [petAllowedOnSurface, petSettings.surface, effectivePetSeason, surfaceId, effectivePaused, packVer]);

  useEffect(() => {
    if (!season || effectivePaused || !scatter) return;

    const emitScattered = (
      kind: ScatteredParticle["kind"],
      x: number,
      y: number,
      vxBias: number,
      vyBias: number,
      count: number
    ) => {
      spawnScattered(simRef.current, kind, x, y, vxBias, vyBias, count);
    };

    const emitRipple = (x: number, y: number) => {
      const sim = simRef.current;
      for (let i = 0; i < MAX_RIPPLES; i++) {
        const rp = sim.ripples[i];
        if (rp.active) continue;
        rp.active = true;
        rp.x = x;
        rp.y = y;
        rp.age = 0;
        rp.maxAge = 0.65;
        rp.maxR = 11 + Math.random() * 6;
        break;
      }
    };

    // One entry point for every cursor sample, from either source: a real
    // `pointermove` over the interactive part of the surface, or a
    // `season-pointer` event from the native hit test for the click-through part
    // the webview never sees. Theme ornaments hang there — you can put the
    // pointer straight on a Minecraft lantern and the page gets nothing — so
    // without that feed the lanterns looked dead.
    const applyPointer = (rx: number, ry: number, source: "move" | "down" | "native") => {
      const sim = simRef.current;
      if (sim.w <= 0) return;

      // A hand anywhere near the surface wakes a napping pet: the whole point of
      // the sleep state is that it ends the moment it is noticed.
      const sleepingPet = sim.crab;
      sleepingPet.awakeFor = 8;
      if (sleepingPet.sleeping) {
        sleepingPet.sleeping = false;
      }

      // Same band as before: the visible surface plus the small overhang the
      // ball and icicles occupy. The theme ornaments outside it are fed by the
      // native `season-pointer` path instead, which does not touch this code.
      if (rx < -22 || rx > sim.w + 22 || ry < -40 || ry > sim.h + 24) {
        sim.hasPointer = false;
        return;
      }

      // `performance.now()`, not the event's `timeStamp`: some WebView2 pointer
      // events carry 0 there, which made every ball look instantly abandoned.
      const nowMs = performance.now();
      const gap = sim.hasPointer ? nowMs - sim.lastPointerT : 0;
      // A jump after a pause is not a hand sweep. The window may have been
      // hidden, the cursor parked outside, or the native feed throttled; taken
      // at face value the delta reads as thousands of px/s and flings every
      // ornament at once.
      const fresh = !sim.hasPointer || gap > 160;
      const dx = fresh ? 0 : rx - sim.lastPointerX;
      const dy = fresh ? 0 : ry - sim.lastPointerY;
      // Real hand speed in px/s. A per-event distance was the bug: the same
      // sweep reads as a different speed on a 60 Hz and a 1000 Hz mouse, so
      // the ball only formed on some machines.
      const velocity = fresh ? 0 : pointerSpeed(dx, dy, gap);
      // Time since the previous pointer sample, for the amount of snow a sweep
      // takes with it. Clamped so a stall (window dragged, tab throttled) does
      // not carve a crater in one event.
      const stepSec = fresh ? 0 : clamp(gap / 1000, 0, 0.05);
      sim.lastPointerX = rx;
      sim.lastPointerY = ry;
      sim.lastPointerT = nowMs;
      sim.hasPointer = true;

      // Gate on real speed, not on the distance between two events: a 1000 Hz
      // mouse reports 0.5 px per event while moving fast, so a per-event
      // threshold made the ball impossible to start on those mice.
      const moving = velocity >= 30;
      if (!moving && source !== "down") return;

      const vxBias = clamp(dx * 16, -150, 150);
      const vyBias = clamp(dy * 16, -120, 120);

      const nearTop = Math.abs(ry) < 22;
      const nearBottom = Math.abs(ry - sim.h) < 18;
      const nearLeft = Math.abs(rx) < 18;
      const nearRight = Math.abs(rx - sim.w) < 18;
      const onRim = nearTop || (!openBottom && nearBottom) || nearLeft || nearRight;
      // Only the edge that is really on screen reacts; the other one is off-screen.
      const ridgeY = sim.ridgeEdge === "bottom" ? sim.h : 0;

      // Lanterns: a passing hand should nudge them, not fling them. The swing is
      // deliberately tiny (±6°) and only starts when the pointer is almost on the
      // lantern, so the decoration stays calm at a glance.
      if (sim.lanterns.length > 0 && getLoadedPack(sim.season)?.behavior?.lanternSelector) {
        for (let i = 0; i < sim.lanterns.length; i++) {
          const lan = sim.lanterns[i];
          // The anchor is the cord's hook; the glass body hangs ~16 px below it.
          // Measuring to the anchor made the body itself dead to the cursor.
          const bodyY = lan.y + 16;
          const dist = Math.hypot(rx - lan.x, (ry - bodyY) / 2.1);
          if (dist < 24) {
            const falloff = 1 - dist / 24;
            // Direction of travel when there is one, otherwise away from the
            // side the pointer came from: a still hover still gives a soft sway.
            const push = vxBias !== 0 ? vxBias * 0.18 : rx >= lan.x ? -14 : 14;
            lan.vel = clamp(lan.vel + push * falloff, -26, 26);
          }
        }
      }

      if (isSnowSurface(sim.season)) {
        for (let i = 0; i < sim.icicles.length; i++) {
          const ic = sim.icicles[i];
          if (sim.iceHealth[i] <= 0.25) continue;
          const dist = Math.hypot(rx - ic.x, ry - (ic.y + ic.h * 0.45));
          if (dist < 24) {
            sim.iceHealth[i] = 0;
            emitScattered("shard", ic.x, ic.y + ic.h * 0.5, vxBias * 0.4, 20, 4);
            emitScattered("snow", ic.x, ic.y + 2, vxBias * 0.5, -18, 2);
          }
        }

        // The bank has height, and on a top ridge it grows *upwards* out of the
        // surface. The hand reacts across the whole visible mound, not only on
        // the very edge.
        const carveTop = ridgeY === 0 ? ridgeY - 34 : ridgeY - 24;
        if (ry >= carveTop && ry <= ridgeY + 24 && rx >= 0 && rx <= sim.w && sim.bins.length > 0) {
          // Brushing the bank puffs a little snow about and takes a thin layer
          // with it. The first version carved far too hard (a few sweeps ate the
          // whole surface), so this is a slow, time-based shave: the bank keeps
          // most of its height, and the falling snow slowly fills it back in.
          if (moving) {
            emitScattered("snow", rx, ridgeY, vxBias * 0.6, vyBias * 0.5, clamp(Math.round(1 + velocity * 0.001), 1, 3));
            if (stepSec > 0) {
              const idxCenter = (rx / sim.w) * (sim.bins.length - 1);
              const carveRadiusBins = 7;
              let removed = 0;
              for (let k = -carveRadiusBins; k <= carveRadiusBins; k++) {
                const idx = Math.round(idxCenter + k);
                if (idx < 0 || idx >= sim.bins.length) continue;
                const falloff = 1 - Math.abs(k) / (carveRadiusBins + 1);
                const floor = DRIFT_FULL * 0.04;
                // Kar topu veya imleç geçerken zemindeki kar belirgin şekilde azalsın
                // (kardan adam/kartopu yerdeki karı gerçekten topluyor hissi verir).
                const rate = sim.clump.active ? 2.4 : 1.35;
                const drop = Math.max(0, sim.bins[idx] - floor) * rate * falloff * stepSec;
                if (drop > 0) {
                  sim.bins[idx] -= drop;
                  removed += drop;
                  sim.dirtyDrift = true;
                }
              }
              if (removed > 0.2) {
                emitScattered("snow", rx, ridgeY, vxBias * 0.7, vyBias * 0.6, clamp(Math.round(removed * 1.4), 1, 4));
              }
            }
          }

          // Snow is rolled into one ball on the ridge. Only a hand that is
          // really moving gathers: a slow hover leaves nothing behind, so the
          // ball can never be summoned by accident. It grows by the distance it
          // actually rolls (see `clumpSim`), which keeps its size independent of
          // the mouse's report rate. This works on both surfaces: the dock's top
          // edge and the notch's floor.
          if (sim.snowmen.filter((s) => s.active).length < SNOWMAN_MAX) {
            const c = sim.clump;
            if (c.cooldown <= 0) {
              touchClump(c, { x: rx, velocity, now: nowMs, width: sim.w });
            }
          }
        }
      } else if (onRim) {
        const rimPack = getLoadedPack(sim.season);
        if (rimPack?.behavior?.scatteredKind) {
          emitScattered(rimPack.behavior.scatteredKind, rx, ry, vxBias * 0.8, vyBias * 0.55, 2);
        } else if (sim.season === "rain") {
          emitScattered("droplet", rx, ry, vxBias, vyBias, 2);
          if (nearTop && Math.random() < 0.6) emitRipple(rx, 0);
        } else if (sim.season === "leaves") {
          emitScattered("leaf", rx, ry, vxBias, vyBias, 2);
        } else if (sim.season === "gilded" || sim.season === "eclipse" || sim.season === "helios" || sim.season === "aurora") {
          emitScattered("spark", rx, ry, vxBias * 0.7, vyBias * 0.5, 2);
        } else if (sim.season === "blossom") {
          emitScattered("petal", rx, ry, vxBias, vyBias, 2);
        }
      }

      // A hand dragged through a heap knocks leaves out of it: they tumble off
      // the edge and land again later, which is what walking through a pile of
      // leaves actually does. The heap itself is grown by the leaves falling on
      // it, never by the cursor, so sweeping can only take it apart.
      const sBeh = getLoadedPack(sim.season)?.behavior;
      if (
        (sim.season === "leaves" || sim.season === "blossom" || !!sBeh?.heapable) &&
        sim.heapable &&
        moving
      ) {
        const kind =
          sim.season === "leaves" ? "leaf" : sim.season === "blossom" ? "petal" : (sBeh?.scatteredKind ?? "dust");
        const knocked = knockLeaves(sim.pile, sim.ridgeEdge, sim.w, sim.h, rx, ry, 26, 4);
        for (const k of knocked) {
          emitScattered(kind, k.x, k.y, vxBias * 0.6, vyBias * 0.4, 1);
        }
      }

      // Interactive desert wind gust for live rolling tumbleweeds.
      if (sBeh?.tumbleweed && moving) {
        const twBaseY = sim.ridgeEdge === "bottom" ? sim.h : 0;
        for (const tw of sim.tumbleweeds) {
          if (!tw.active) continue;
          if (Math.hypot(rx - tw.x, ry - twBaseY) < 34) {
            tw.hopVy = Math.min(tw.hopVy, -112);
            if (Math.abs(dx) > 1.5) tw.dir = dx >= 0 ? 1 : -1;
            tw.speed = Math.min(95, tw.speed + 18);
            emitScattered("dust", tw.x, twBaseY, tw.dir * 26, sim.ridgeEdge === "bottom" ? 30 : -30, 2);
          }
        }
      }

      // Theme pet cursor interaction: gentle hover = petting (happy ♥);
      // fast swoop near pet = startled / playful theme reaction!
      if (sim.petAllowed && sim.crab.active && sim.petSeason && (sim.petPreview || sim.petSeason !== "snow") && !getLoadedPack(sim.petSeason)?.behavior?.petDisabled) {
        const cr = sim.crab;
        const pSeason = sim.petSeason;
        const pMode = getLoadedPack(pSeason)?.behavior?.petMode;
        const petBaseY = sim.ridgeEdge === "bottom" ? sim.h : 0;
        const pDist = Math.hypot(rx - cr.x, ry - petBaseY);
        if (pDist < 30 && velocity < 220 && cr.petCooldown <= 0) {
          cr.sleeping = false;
          cr.awakeFor = 12;
          cr.mood = "happy";
          cr.moodTimer = 1.45;
          cr.heartTimer = 1.45;
          cr.heartBurstTimer = 1.3;
          cr.pettedTimer = 1.1;
          cr.petCooldown = 1.65;
          cr.hopVy = -86;
          cr.hopY = -1;
          const nextH = addHappiness(3);
          const friendship = recordPetLove();
          setHappiness(nextH);
          broadcastPetState(nextH, friendship);
          cr.scaleBoost = 0.16;
          if (!cr.speechTimer || cr.speechTimer <= 0) {
            const tr = dateLocale().startsWith("tr");
            const rubLines = tr
              ? ["Mırrr ♥", "Çok rahatlatıcı ♥", "Okşama zamanı ♥", "Huzur ♥"]
              : ["Purrr ♥", "So soothing ♥", "Cozy pats ♥", "Bliss ♥"];
            cr.speechText = rubLines[Math.floor(Math.random() * rubLines.length)];
            cr.speechTimer = 1.6;
          }
        } else if (pDist < 54 && velocity >= 220 && cr.mood === "roam") {
          if (pSeason === "leaves") {
            cr.mood = "curled";
            cr.moodTimer = 1.5;
            cr.pauseTimer = 1.5;
          } else if (pMode === "webdrop") {
            cr.mood = "webdrop";
            cr.moodTimer = 1.4;
            cr.webDropY = 14;
          } else if (pSeason === "rain") {
            cr.hopVy = -135;
            cr.hopY = -1;
            cr.dir = rx > cr.x ? -1 : 1;
          } else if (pSeason === "blossom" || pSeason === "gilded" || pSeason === "helios" || pMode === "flyer") {
            cr.hopVy = -110;
            cr.hopY = -2;
            cr.mood = "happy";
            cr.moodTimer = 1.1;
          } else {
            cr.mood = "alert";
            cr.moodTimer = 1.1;
            cr.dir = rx > cr.x ? -1 : 1;
          }
        } else if (pDist < 75 && velocity < 140 && !cr.sleeping) {
          // Curious gaze: turns toward a gentle nearby cursor.
          cr.dir = rx >= cr.x ? 1 : -1;
        }
      }
    };

    const onMove = (e: PointerEvent) => {
      const el = layerRef.current;
      if (!el) return;
      const rect = simRef.current.layerRect ?? el.getBoundingClientRect();
      simRef.current.layerRect = rect;
      applyPointer(e.clientX - rect.left, e.clientY - rect.top, "move");
    };

    const onDown = (e: PointerEvent) => {
      const el = layerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      simRef.current.layerRect = rect;
      applyPointer(e.clientX - rect.left, e.clientY - rect.top, "down");
    };

    const handleNativePointer = (payload: { inside: boolean; x?: number; y?: number }) => {
      const sim = simRef.current;
      if (!payload.inside || !getLoadedPack(sim.season)?.behavior?.lanternSelector || sim.lanterns.length === 0) return;
      const el = layerRef.current;
      if (!el || typeof payload.x !== "number" || typeof payload.y !== "number") return;
      const rect = sim.layerRect ?? el.getBoundingClientRect();
      sim.layerRect = rect;
      const rx = payload.x - rect.left;
      const ry = payload.y - rect.top;
      for (let i = 0; i < sim.lanterns.length; i++) {
        const lan = sim.lanterns[i];
        // Same body-centred reach as the in-page path.
        const dist = Math.hypot(rx - lan.x, (ry - (lan.y + 16)) / 2.1);
        if (dist < 24) {
          const falloff = 1 - dist / 24;
          const push = rx >= lan.x ? -14 : 14;
          lan.vel = clamp(lan.vel + push * falloff, -26, 26);
        }
      }
    };

    // `listen` throws synchronously outside a Tauri host (the dev harness in a
    // plain browser), and a throw here would take the pointer listeners below
    // with it. The feed is an enhancement, so a missing IPC is not an error.
    let unlistenPointer: Promise<() => void> | null = null;
    try {
      unlistenPointer = listen<{ inside: boolean; x?: number; y?: number }>(
        "season-pointer",
        (event) => handleNativePointer(event.payload)
      );
    } catch {
      unlistenPointer = null;
    }

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      void unlistenPointer?.then((off) => off()).catch(() => {});
    };
  }, [season, effectivePaused, scatter, openBottom]);

  useEffect(() => {
    if (!season || effectivePaused) {
      if (effectivePaused && rasterCacheRef.current.size > 1) {
        const keepKey = simRef.current.lastPerimKey;
        for (const [k, entry] of rasterCacheRef.current.entries()) {
          if (k === keepKey) continue;
          if (entry.canvas) {
            entry.canvas.width = 0;
            entry.canvas.height = 0;
          }
          rasterCacheRef.current.delete(k);
        }
      }
      return;
    }

    // The surface may have been hidden and shown again (or the SVG remounted),
    // so repaint the bank from the stored accumulation on the first frame
    // instead of leaving the previous `d` on screen.
    simRef.current.dirtyDrift = true;
    simRef.current.pileDirty = true;

    let rafId = 0;
    let timeoutId = 0;
    let lastTs = performance.now();
    let petClassFlags = "";

    const cancelScheduled = () => {
      if (rafId !== 0) {
        seasonCancelRaf(rafId);
        rafId = 0;
      }
      if (timeoutId !== 0) {
        window.clearTimeout(timeoutId);
        timeoutId = 0;
      }
    };

    const scheduleNext = (delayMs = 0) => {
      if (rafId !== 0 || timeoutId !== 0) return;
      if (delayMs > 0) {
        timeoutId = window.setTimeout(() => {
          timeoutId = 0;
          if (!document.hidden && rafId === 0) {
            rafId = seasonRaf(step);
          }
        }, delayMs);
      } else {
        rafId = seasonRaf(step);
      }
    };

    const wakeRaf = () => {
      if (document.hidden || simRef.current.w <= 0 || simRef.current.h <= 0) return;
      if (rafId === 0) {
        lastTs = performance.now();
        scheduleNext();
      }
    };
    simRef.current.wakeRaf = wakeRaf;

    const onVisibilityChange = () => {
      if (document.hidden) {
        cancelScheduled();
      } else {
        // Time did not advance for the paused animations while hidden.
        simRef.current.ornAt = 0;
        wakeRaf();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    /**
     * Advances the garland's ambient CSS animations at AMBIENT_STEP_MS instead of
     * letting them invalidate the ornament SVG on every display frame. The pet is
     * a sibling element, not part of this SVG, so it keeps the compositor clock.
     */
    const stepAmbient = (now: number, idleFrozen: boolean) => {
      const sim = simRef.current;
      if (!sim.hasDynamic) return;
      const svg = perimeterSvgRef.current;
      if (!svg) return;
      if (sim.ornGen !== sim.perimGen) {
        // While the open/close spring is running the markup is replaced every
        // frame or two. Capturing the brand new animations there means walking
        // all ~1500 nodes per frame for loops nobody can see yet, so wait until
        // the box has been still for a moment.
        if (now - sim.perimPaintAt < AMBIENT_SETTLE_MS) return;
        const found = svg.getAnimations({ subtree: true });
        sim.ornaments = found;
        sim.ornGen = sim.perimGen;
        sim.ornAt = 0;
        for (const a of found) a.pause();
        return;
      }
      if (sim.ornAt === 0) {
        sim.ornAt = now;
        return;
      }
      const dt = now - sim.ornAt;
      const stepMs = idleFrozen ? AMBIENT_STEP_IDLE_MS : AMBIENT_STEP_MS;
      if (dt < stepMs) return;
      sim.ornAt = now;
      // A stale list means the markup was replaced under us; keep the objects and
      // let the gen check above re-capture on the next rebuild.
      for (let i = 0; i < sim.ornaments.length; i++) {
        const a = sim.ornaments[i];
        if (a.playState !== "paused") continue;
        const t = a.currentTime;
        if (typeof t === "number") a.currentTime = t + dt;
      }
    };

    const step = (now: number) => {
      rafId = 0;
      if (document.hidden) return;
      const idleFrozen = Boolean(
        (window as { __nuvoraosIdleState?: { frozen?: boolean } }).__nuvoraosIdleState?.frozen
      );
      if (idleFrozen && rasterCacheRef.current.size > 1) {
        const keepKey = simRef.current.lastPerimKey;
        for (const [k, entry] of rasterCacheRef.current.entries()) {
          if (k === keepKey) continue;
          if (entry.canvas) {
            entry.canvas.width = 0;
            entry.canvas.height = 0;
          }
          rasterCacheRef.current.delete(k);
        }
      }
      const sim = simRef.current;
      const beat = beatRef.current;
      const audioReactiveOn = audioReactiveRef.current;
      const activeInteraction =
        now - sim.lastPointerT < 1500 ||
        sim.clump.active ||
        sim.crab.hopY < 0 ||
        sim.crab.moodTimer > 0 ||
        (audioReactiveOn && beat.energy > 0.05);
      const frameBudget = idleFrozen
        ? 1000 / 12
        : activeInteraction
          ? AMBIENT_FRAME_MS
          : 1000 / 40;
      // Skip display frames faster than the simulation cap; when idle-frozen,
      // sleep via setTimeout instead of spinning rAF at 60–144 Hz.
      if (now - lastTs < frameBudget - 0.5) {
        scheduleNext(idleFrozen ? Math.max(16, Math.round(frameBudget - (now - lastTs))) : 0);
        return;
      }
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      // Pause rAF when hidden or unmeasured; ResizeObserver / visibilitychange wakes it immediately.
      if (sim.w <= 0 || sim.h <= 0) {
        return;
      }

      if (!isSnowSurface(sim.season)) stepAmbient(now, idleFrozen);
      if (beat.noteCooldown > 0) beat.noteCooldown = Math.max(0, beat.noteCooldown - dt);
      if (audioReactiveOn && beat.energy > 0.002 && now - beat.lastAt > 180) {
        const decay = Math.pow(0.03, dt);
        beat.bass *= decay;
        beat.mid *= decay;
        beat.treble *= decay;
        beat.energy *= decay;
      }
      const auraEl = auraRef.current;
      if (auraEl) {
        if (audioReactiveOn && beat.energy > 0.03 && !sim.isMotionActive) {
          const op = clamp(0.14 + beat.energy * 0.66, 0, 0.82);
          const scA = 1 + beat.bass * 0.016;
          auraEl.style.opacity = op.toFixed(3);
          auraEl.style.transform = `scale(${scA.toFixed(4)})`;
        } else if (auraEl.style.opacity !== "0") {
          auraEl.style.opacity = "0";
          auraEl.style.transform = "";
        }
      }
      const dynSvgEl = perimeterSvgRef.current;
      if (dynSvgEl && !sim.isMotionActive && sim.hasDynamic) {
        if (audioReactiveOn && beat.energy > 0.06) {
          const pScale = 1 + beat.treble * 0.012;
          dynSvgEl.style.transform = `scale(${pScale.toFixed(4)})`;
        } else if (dynSvgEl.style.transform !== "") {
          dynSvgEl.style.transform = "";
        }
      }

      const seasonPack = getLoadedPack(sim.season);
      const seasonBeh = seasonPack?.behavior;

      if (sim.lanterns.length > 0 && seasonBeh?.lanternSelector) {
        for (let i = 0; i < sim.lanterns.length; i++) {
          const lan = sim.lanterns[i];
          if (Math.abs(lan.angle) > 0.02 || Math.abs(lan.vel) > 0.1) {
            // A slow, heaviness-tuned spring: the lantern settles in about a
            // second and never swings past the small clamp below.
            const spring = -34 * lan.angle;
            lan.vel = (lan.vel + spring * dt) * Math.pow(0.2, dt);
            lan.angle = clamp(lan.angle + lan.vel * dt, -6, 6);
            lan.el.setAttribute("transform", `rotate(${lan.angle.toFixed(2)})`);
          } else if (lan.angle !== 0) {
            lan.angle = 0;
            lan.vel = 0;
            lan.el.setAttribute("transform", "rotate(0)");
          }
        }
      }

      if (isSnowSurface(sim.season) && sim.icicles.length > 0) {
        for (let i = 0; i < sim.icicles.length; i++) {
          let h = sim.iceHealth[i];
          if (h < 1) {
            h = Math.min(1, h + dt * 0.09);
            sim.iceHealth[i] = h;
          }
          const g = icicleRefs.current[i];
          if (g) {
            const sway = Math.sin(now * 0.0018 + sim.icicles[i].phase) * 1.3;
            const sy = h <= 0.02 ? 0 : h;
            const sx = 0.72 + 0.28 * h;
            g.style.opacity = h <= 0.02 ? "0" : String(0.25 + 0.75 * h);
            g.style.transform = `scale(${sx.toFixed(3)}, ${sy.toFixed(3)}) rotate(${sway.toFixed(2)}deg)`;
          }
        }
      }

      const resetBottom = sim.h + 44;

      for (let i = 0; i < MAX_FALLING; i++) {
        const p = sim.falling[i];
        const el = fallingRefs.current[i];
        if (!p.active || !el) {
          if (el && el.dataset.v !== "0") {
            el.dataset.v = "0";
            el.style.opacity = "0";
          }
          continue;
        }
        if (el.dataset.v !== "1") el.dataset.v = "1";

        p.swayPhase += dt * (sim.season === "leaves" ? 2.1 : 1.7);
        const swayX = p.swayAmp > 0 ? Math.sin(p.swayPhase) * p.swayAmp : 0;
        const prevY = p.y;
        p.x += (p.vx + swayX) * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;

        if (isSnowSurface(sim.season) && sim.bins.length > 0) {
          // Flakes only pile on the ridge that is actually on screen: the top
          // border for the dock, the free bottom border for the top notch.
          const ridgeY = sim.ridgeEdge === "bottom" ? sim.h : 0;
          const hitRidge = p.y >= ridgeY - 6 && p.y <= ridgeY + 5;
          const cornerMargin = Math.max(sim.corners.tl, sim.corners.tr) * 0.68;
          if (hitRidge && p.x > cornerMargin && p.x < sim.w - cornerMargin && Math.random() < 0.45) {
            const bIdx = clamp(Math.round((p.x / sim.w) * (sim.bins.length - 1)), 2, sim.bins.length - 3);
            // Slow accumulation: a dusting thickens into a full bank over a few
            // minutes, so the growth is something to watch instead of a burst.
            const cap = DRIFT_FULL * (0.92 + 0.08 * seededNoise(bIdx, 997));
            if (sim.bins[bIdx] < cap) {
              sim.bins[bIdx] = Math.min(cap, sim.bins[bIdx] + 0.4);
              sim.bins[bIdx - 1] = Math.min(cap, sim.bins[bIdx - 1] + 0.22);
              sim.bins[bIdx + 1] = Math.min(cap, sim.bins[bIdx + 1] + 0.22);
              sim.bins[bIdx - 2] = Math.min(cap, sim.bins[bIdx - 2] + 0.1);
              sim.bins[bIdx + 2] = Math.min(cap, sim.bins[bIdx + 2] + 0.1);
              sim.dirtyDrift = true;
            }
            // Recycle the flake above the surface so it keeps falling onto the ridge.
            p.y = ridgeY - 24 - Math.random() * 40;
            p.x = Math.random() * sim.w;
          }
        } else if (
          sim.season === "leaves" ||
          sim.season === "blossom" ||
          !!seasonBeh?.heapable
        ) {
          // A leaf that reaches the ridge tips over and stays. Most keep falling
          // past it, so the surface still looks exactly as it always did; the few
          // that settle gather at one of a handful of spots along the edge, which
          // is how real piles form — in heaps, never in an even band.
          const ridgeY = sim.ridgeEdge === "bottom" ? sim.h : 0;
          const crossed = prevY < ridgeY && p.y >= ridgeY - 1;
          if (crossed && sim.heapable && p.x > 10 && p.x < sim.w - 10 && Math.random() < 0.9) {
            // Leaves gather into several separate drifts, not one heap. The
            // edge is divided into lobes; each leaf is pulled toward its
            // segment's heart, which sits a little off-centre, and each lobe
            // has its own depth (some are shallow scuffs, some are tall piles
            // to jump into). Bare gaps between lobes keep it natural.
            const siteCount = clamp(Math.round(sim.w / 210), 3, 8);
            const step = sim.w / siteCount;
            const siteIdx = clamp(Math.floor(p.x / step), 0, siteCount - 1);
            const heart = (siteIdx + 0.5) * step + (seededNoise(siteIdx, 733) - 0.5) * step * 0.55;
            const siteX = heart + (Math.random() - 0.5) * 22;
            const fullness = 0.25 + 0.75 * seededNoise(siteIdx, 911);
            const cap = Math.round(5 + fullness * 10);
            let near = 0;
            for (let k = 0; k < sim.pile.length; k++) {
              const other = sim.pile[k];
              if (other.active && Math.abs(other.x - siteX) < 26) near++;
            }
            if (near < cap) {
              pileLeaf(
                sim.pile,
                sim.ridgeEdge,
                sim.w,
                sim.h,
                clamp(siteX, 6, sim.w - 6),
                2 + ((Math.random() * 3) | 0)
              );
            }
            p.y = sim.ridgeEdge === "bottom" ? ridgeY + 20 + Math.random() * 40 : -24 - Math.random() * 40;
            p.x = Math.random() * sim.w;
          }
        } else if (sim.season === "rain" && p.y >= 0 && p.y <= 3 && p.x >= 0 && p.x <= sim.w && Math.random() < 0.08) {
          for (let r = 0; r < MAX_RIPPLES; r++) {
            const rp = sim.ripples[r];
            if (!rp.active) {
              rp.active = true;
              rp.x = p.x;
              rp.y = 0;
              rp.age = 0;
              rp.maxAge = 0.55;
              rp.maxR = 9;
              break;
            }
          }
        }

        if (p.y > resetBottom || p.x < -36 || p.x > sim.w + 36) {
          p.x = Math.random() * sim.w;
          p.y = -20 - Math.random() * 55;
        } else if (
          PET_SYSTEM_ENABLED &&
          sim.crab.active &&
          sim.petSeason &&
          (sim.petPreview || sim.petSeason !== "snow") &&
          !getLoadedPack(sim.petSeason)?.behavior?.petDisabled &&
          sim.crab.mood === "roam"
        ) {
          const petY = sim.ridgeEdge === "bottom" ? sim.h : 0;
          if (Math.abs(p.x - sim.crab.x) < 13 && Math.abs(p.y - petY) < 11 && Math.random() < 0.22) {
            p.x = Math.random() * sim.w;
            p.y = -20 - Math.random() * 55;
            sim.crab.hopVy = -68;
            sim.crab.hopY = -1;
            sim.crab.scaleBoost = 0.12;
          }
        }

        const fadeY = p.y < -12 ? clamp((p.y + 50) / 38, 0, 1) : p.y > sim.h + 18 ? clamp((resetBottom - p.y) / 26, 0, 1) : 1;
        el.style.opacity = (p.alpha * fadeY).toFixed(2);
        el.style.transform =
          sim.season === "rain"
            ? `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0) rotate(9deg) scale(${p.scale.toFixed(2)})`
            : `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0) rotate(${p.rot.toFixed(0)}deg) scale(${p.scale.toFixed(2)})`;
      }

      if (isSnowSurface(sim.season) && sim.dirtyDrift) {
        sim.dirtyDrift = false;
        const { fill, crest } = buildSnowDriftPath(
          sim.bins,
          sim.profile,
          sim.w,
          sim.h,
          sim.corners,
          sim.ridgeEdge
        );
        if (driftPathRef.current) driftPathRef.current.setAttribute("d", fill);
        if (driftShadowRef.current) driftShadowRef.current.setAttribute("d", fill);
        if (driftShineRef.current) driftShineRef.current.setAttribute("d", crest);
      }

      for (let i = 0; i < MAX_SCATTERED; i++) {
        const sp = sim.scattered[i];
        const el = scatteredRefs.current[i];
        if (!sp.active || !el) {
          if (el && el.dataset.v !== "0") {
            el.dataset.v = "0";
            el.style.opacity = "0";
          }
          continue;
        }

        sp.life += dt;
        if (sp.life >= sp.maxLife) {
          sp.active = false;
          el.dataset.v = "0";
          el.style.opacity = "0";
          continue;
        }
        if (el.dataset.v !== "1") el.dataset.v = "1";

        const grav = sp.kind === "shard" ? 310 : sp.kind === "droplet" ? 270 : 155;
        sp.vy += grav * dt;
        sp.vx *= 1 - 0.9 * dt;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.rot += sp.vr * dt;

        const t = sp.life / sp.maxLife;
        const alpha = clamp(1 - t * t, 0, 1);
        const spVariant = String(sp.variant);
        if (el.dataset.kind !== sp.kind) el.dataset.kind = sp.kind;
        if (el.dataset.variant !== spVariant) el.dataset.variant = spVariant;
        el.style.opacity = alpha.toFixed(2);
        el.style.transform = `translate3d(${sp.x.toFixed(1)}px, ${sp.y.toFixed(1)}px, 0) rotate(${sp.rot.toFixed(0)}deg) scale(${(sp.scale * (1 - 0.25 * t)).toFixed(2)})`;
      }

      for (let i = 0; i < MAX_RIPPLES; i++) {
        const rp = sim.ripples[i];
        const el = rippleRefs.current[i];
        if (!rp.active || !el) {
          if (el && el.dataset.v !== "0") {
            el.dataset.v = "0";
            el.style.opacity = "0";
          }
          continue;
        }

        rp.age += dt;
        if (rp.age >= rp.maxAge) {
          rp.active = false;
          el.dataset.v = "0";
          el.style.opacity = "0";
          continue;
        }
        if (el.dataset.v !== "1") el.dataset.v = "1";

        const p = rp.age / rp.maxAge;
        const rad = rp.maxR * p;
        el.style.opacity = ((1 - p) * 0.55).toFixed(2);
        el.style.transform = `translate3d(${rp.x.toFixed(1)}px, ${rp.y.toFixed(1)}px, 0) scale(${(rad / 10).toFixed(2)}, ${(rad / 24).toFixed(2)})`;
      }

      // ---- The heap of leaves on the ridge --------------------------------
      const pileKind =
        seasonBeh?.pileKind ?? (sim.season === "blossom" ? "petal" : "leaf");
      const maxLift = PILE_HEIGHT * 1.45;
      for (let i = 0; i < MAX_PILE; i++) {
        const leaf = sim.pile[i];
        const el = pileRefs.current[i];
        if (!el) continue;
        if (!leaf.active) {
          if (el.dataset.v !== "0") {
            el.dataset.v = "0";
            el.style.opacity = "0";
          }
          continue;
        }
        const prevAge = leaf.age;
        leaf.age += dt;
        const variant = String(leaf.variant);
        if (el.dataset.kind !== pileKind) el.dataset.kind = pileKind;
        if (el.dataset.variant !== variant) el.dataset.variant = variant;
        // Skip DOM mutations once settled (age >= 0.25) unless layout changed.
        if (prevAge >= 0.25 && !sim.pileDirty && el.dataset.v === "1") {
          continue;
        }
        if (el.dataset.v !== "1") el.dataset.v = "1";
        const lift =
          sim.ridgeEdge === "bottom"
            ? clamp(leaf.y - sim.h, 0, maxLift)
            : clamp(-leaf.y, 0, maxLift);
        const drawY = sim.ridgeEdge === "bottom" ? sim.h + lift : -lift;
        const drawX = clamp(leaf.x, 4, Math.max(4, sim.w - 4));
        // A leaf fades in where it lands instead of popping into the heap.
        el.style.opacity = Math.min(1, leaf.age * 5).toFixed(2);
        el.style.transform =
          `translate3d(${drawX.toFixed(1)}px, ${drawY.toFixed(1)}px, 0) ` +
          `rotate(${leaf.rot.toFixed(0)}deg) scale(${leaf.scale.toFixed(2)})`;
      }
      sim.pileDirty = false;

      // ---- The snowball the pointer rolls ---------------------------------
      const c = sim.clump;
      const clumpEl = clumpRef.current;
      const ridgeY = sim.ridgeEdge === "bottom" ? sim.h : 0;
      // The bank always grows *upwards*: above the top border on the dock,
      // inside the band from its bottom border on the notch. The ball therefore
      // always rolls on top of the snow, never underneath the surface.
      const outward: 1 | -1 = -1;
      if (c.cooldown > 0) c.cooldown = Math.max(0, c.cooldown - dt);

      if (c.active && clumpEl) {
        // Roll, do not teleport: the ball chases the hand and spins by the
        // distance it actually covered, so a fast sweep reads as a ball rolling
        // along the edge instead of one blinking from spot to spot.
        const rolledBefore = c.x;
        const b = stepClump(c, now, dt, ridgeY, outward, SNOWMAN_MIN_MASS);
        const dist = b.dist;
        const rolled = c.x - rolledBefore;
        const rad = b.radius;

        if (c.mass > 0.25 && dist > 0.4 && Math.random() < 0.25) {
          // A crumb of snow left behind by the ball.
          spawnScattered(sim, "snow", c.x - Math.sign(rolled) * rad * 0.7, c.y, -rolled * 6, -4, 1);
        }

        // Kar topu yuvarlandıkça tam altındaki kar birikintisini toplasın
        if (dist > 0.3 && isSnowSurface(sim.season) && sim.bins.length > 0) {
          const idxCenter = (c.x / sim.w) * (sim.bins.length - 1);
          const rBins = clamp(Math.round(rad / DRIFT_BIN_PX), 3, 8);
          const floor = DRIFT_FULL * 0.03;
          for (let k = -rBins; k <= rBins; k++) {
            const idx = Math.round(idxCenter + k);
            if (idx < 0 || idx >= sim.bins.length) continue;
            const falloff = 1 - Math.abs(k) / (rBins + 1);
            const drop = Math.max(0, sim.bins[idx] - floor) * Math.min(0.65, dist * 0.08) * falloff;
            if (drop > 0) {
              sim.bins[idx] -= drop;
              sim.dirtyDrift = true;
            }
          }
        }

        // The ball is held while the hand is on the ridge and set down only
        // after the hand has been away (or still) for a moment — see
        // `clumpSim`. Vanishing under a parked cursor looked broken; so did a
        // ball that stayed stuck there forever.
        if (b.release) {
          // The first free pedestal on this surface. Two can stand side by side;
          // a third full ball simply melts away instead of pushing one out.
          const slot = sim.snowmen.find((s) => !s.active);
          const worthSnowman =
            SNOWMAN_ENABLED &&
            sim.snowmanUnlocked &&
            isSnowSurface(sim.season) &&
            !!slot &&
            // The notch band is short: there has to be room to stack three
            // balls standing up from its floor, otherwise the ball just goes
            // back into the bank.
            sim.h >= 34 &&
            c.mass >= SNOWMAN_MIN_MASS;
          if (worthSnowman && slot) {
            // A full ball is not thrown away: it is set down on the ridge and
            // the snowman is stacked out of it.
            slot.active = true;
            slot.build = 0;
            slot.alpha = 0;
            let sx = clamp(c.x, 26, Math.max(26, sim.w - 26));
            // Do not stack the second snowman on top of the first: if the ball
            // was released next to the one already standing, nudge it to the
            // free side so both are visible and clickable.
            for (const other of sim.snowmen) {
              if (other === slot || !other.active) continue;
              if (Math.abs(other.x - sx) < 32) {
                const right = other.x + 34;
                const left = other.x - 34;
                sx = right <= sim.w - 26 ? right : left;
              }
            }
            slot.x = clamp(sx, 26, Math.max(26, sim.w - 26));
            spawnScattered(sim, "snow", c.x, c.y, 0, -34, 3);
          } else {
            // A ball that never filled up just melts away where it was rolled.
            // Nothing is added back to the drift: the bank keeps exactly the
            // level it had, which is what makes a sweep feel free.
            const fullBall = isSnowSurface(sim.season) && c.mass >= SNOWMAN_MIN_MASS;
            if (fullBall && sim.ridgeEdge === "top") {
              // A full ball and no snowman licence: tip it over the front edge
              // and let it fall off the bar. Still fun, and it keeps the paid
              // part exactly at "the snowman gets built".
              for (let i = 0; i < sim.pop.length; i++) {
                const pc = sim.pop[i];
                if (pc.active) continue;
                pc.active = true;
                pc.kind = "ball";
                pc.x = c.x;
                pc.y = c.y;
                pc.vx = (Math.random() - 0.5) * 26;
                pc.vy = 40 + Math.random() * 30;
                pc.rot = Math.random() * 360;
                pc.vr = (Math.random() - 0.5) * 220;
                pc.size = clamp(c.mass * 10, 9, 16);
                pc.landed = false;
                pc.bounces = 0;
                pc.rest = 0;
                pc.alpha = 1;
                pc.dropOff = true;
                break;
              }
            } else if (c.mass > 0.1) {
              spawnScattered(sim, "snow", c.x, c.y, 0, -20, 1);
            }
          }
          c.active = false;
          c.mass = 0;
          c.alpha = 0;
          c.cooldown = CLUMP_COOLDOWN;
        }

        if (c.active) {
          // Its size already tells how much it has picked up, so the ball is
          // simply faded in: multiplying the fade by the mass made a fresh ball
          // flicker at a quarter opacity.
          c.alpha = Math.min(1, c.alpha + dt * 6);
          if (clumpEl.dataset.v !== "1") clumpEl.dataset.v = "1";
          clumpEl.style.opacity = c.alpha.toFixed(2);
          clumpEl.style.transform =
            `translate3d(${c.x.toFixed(1)}px, ${c.y.toFixed(1)}px, 0) ` +
            `rotate(${c.rot.toFixed(0)}deg) ` +
            `scale(${(rad / 10).toFixed(3)}, ${(rad / 10).toFixed(3)})`;
          clumpEl.style.setProperty("--clump-mass", c.mass.toFixed(3));
          for (let k = 0; k < MAX_CLUMP_PARTS; k++) {
            const part = clumpPartRefs.current[k];
            if (!part) continue;
            // Crumbs emerge one by one as the ball grows.
            part.style.opacity = c.mass > 0.16 + k * 0.095 ? "1" : "0";
          }
        } else if (clumpEl.dataset.v !== "0") {
          clumpEl.dataset.v = "0";
          clumpEl.style.opacity = "0";
        }
      } else if (clumpEl && clumpEl.dataset.v !== "0") {
        clumpEl.dataset.v = "0";
        clumpEl.style.opacity = "0";
      }

      // ---- The snowmen a full ball turns into ------------------------------
      // Built once and then they stay where they were built: no timer melts
      // them. Each surface can hold two.
      for (let si = 0; si < SNOWMAN_MAX; si++) {
        const sm = sim.snowmen[si];
        const snowmanEl = snowmanRefs.current[si];
        if (!snowmanEl) continue;
        // A season switch or a surface too small to hold it may have invalidated
        // it.
        if (sm.active && (!isSnowSurface(sim.season) || sim.w < 60 || sim.h < 34)) {
          sm.active = false;
          sm.alpha = 0;
        }
        if (!sm.active) {
          if (snowmanEl.dataset.live !== "0") {
            snowmanEl.style.opacity = "0";
            snowmanEl.style.pointerEvents = "none";
            snowmanEl.dataset.live = "0";
            window.dispatchEvent(new Event("nuvoraos-snowman-change"));
          }
          continue;
        }
        if (sm.build < 1) sm.build = Math.min(1, sm.build + dt / SNOWMAN_BUILD);
        sm.alpha = Math.min(1, sm.alpha + dt * 4);
        // Feet stay on the snow, recomputed every frame: the surface can
        // resize under it, and the snowman has to keep its footing. On a top
        // ridge (the dock and the bottom-right pill) it stands up in the open
        // air above the surface; on the notch's bottom ridge it stands inside
        // the band, on the bank along its floor. `.season-snowman` is anchored
        // by its feet, so a smaller scale keeps them planted.
        const topRidge = sim.ridgeEdge === "top";
        sm.y = topRidge ? 2 : sim.h - 2;
        sm.x = clamp(sm.x, 26, Math.max(26, sim.w - 26));
        // 46 px tall at full size: shrink it to the band it stands in, so the
        // hat never pokes out of a short notch.
        const fit = topRidge ? 1 : clamp((sim.h - 8) / 46, 0.42, 1);

        snowmanEl.style.opacity = clamp(sm.alpha, 0, 1).toFixed(2);
        // Only a finished snowman is clickable.
        const live = sm.build >= 0.98;
        snowmanEl.style.pointerEvents = live ? "auto" : "none";
        // The dock reads this to grow its clickable area over the snowman:
        // the window ignores the cursor everywhere above the bar otherwise.
        const liveAttr = live ? "1" : "0";
        if (snowmanEl.dataset.live !== liveAttr) {
          snowmanEl.dataset.live = liveAttr;
          window.dispatchEvent(new Event("nuvoraos-snowman-change"));
        }
        const sfit = fit * (0.86 + 0.14 * Math.min(1, sm.alpha));
        snowmanEl.style.transform =
          `translate3d(${sm.x.toFixed(1)}px, ${sm.y.toFixed(1)}px, 0) ` +
          `scale(${sfit.toFixed(3)})`;
        // Balls are stacked bottom-up: each one grows out of the one below.
        const p = sm.build;
        snowmanEl.style.setProperty("--p0", clamp(p / 0.34, 0, 1).toFixed(3));
        snowmanEl.style.setProperty("--p1", clamp((p - 0.22) / 0.34, 0, 1).toFixed(3));
        snowmanEl.style.setProperty("--p2", clamp((p - 0.5) / 0.5, 0, 1).toFixed(3));
      }

      // ---- Unified Theme Pet System (Dock + Notch, with cross-window travel) ---
      const petEl = petRef.current;
      const heartEl = petHeartRef.current;
      const nameEl = petNameRef.current;
      const zzzEl = petZzzRef.current;
      const speechEl = petSpeechRef.current;
      const pSeason = sim.petSeason;
      const pPack = getLoadedPack(pSeason);
      // Rolling western tumbleweed physics (active only for themes with `behavior.tumbleweed`).
      const hasTumbleweed = !!seasonBeh?.tumbleweed && sim.w >= 110;
      const twEdgeSign = sim.ridgeEdge === "bottom" ? -1 : 1;
      for (let ti = 0; ti < MAX_TUMBLEWEEDS; ti++) {
        const tw = sim.tumbleweeds[ti];
        const twEl = tumbleweedRefs.current[ti];
        if (!hasTumbleweed || (ti === 1 && sim.w < 320)) {
          tw.active = false;
          if (twEl && twEl.style.opacity !== "0") twEl.style.opacity = "0";
          continue;
        }
        if (!tw.active) {
          tw.cooldown -= dt;
          if (tw.cooldown <= 0) {
            tw.dir = Math.random() < 0.5 ? 1 : -1;
            tw.x = tw.dir === 1 ? -14 : sim.w + 14;
            tw.speed = 40 + Math.random() * 28;
            tw.rot = Math.random() * 360;
            tw.hopY = 0;
            tw.hopVy = -(52 + Math.random() * 44);
            tw.scale = 0.78 + Math.random() * 0.34;
            tw.active = true;
          } else if (twEl && twEl.style.opacity !== "0") {
            twEl.style.opacity = "0";
          }
          continue;
        }
        const gust = 1 + 0.25 * Math.sin(now * 0.0022 + ti * 2.1);
        const moveDx = tw.dir * tw.speed * gust * dt;
        tw.x += moveDx;
        tw.rot += (moveDx / 9.5) * (180 / Math.PI);
        tw.hopVy += 340 * dt;
        tw.hopY += tw.hopVy * dt;
        if (tw.hopY >= 0) {
          tw.hopY = 0;
          tw.hopVy = -(36 + Math.random() * 58);
          if (tw.x > 14 && tw.x < sim.w - 14 && Math.random() < 0.65) {
            spawnScattered(
              sim,
              "dust",
              tw.x - tw.dir * 4,
              sim.ridgeEdge === "bottom" ? sim.h : 0,
              -tw.dir * 22,
              sim.ridgeEdge === "bottom" ? 28 : -28,
              2
            );
          }
        }
        if ((tw.dir === 1 && tw.x > sim.w + 18) || (tw.dir === -1 && tw.x < -18)) {
          tw.active = false;
          tw.cooldown = 1.6 + Math.random() * 3.2;
          if (twEl) twEl.style.opacity = "0";
          continue;
        }
        if (twEl) {
          const edgeFade = clamp(Math.min((tw.x + 16) / 22, (sim.w + 16 - tw.x) / 22), 0, 1);
          const baseY = tw.hopY * twEdgeSign;
          twEl.style.opacity = (0.94 * edgeFade).toFixed(2);
          twEl.style.transform = `translate3d(${tw.x.toFixed(1)}px, ${baseY.toFixed(1)}px, 0) scale(${tw.scale.toFixed(2)}) rotate(${tw.rot.toFixed(0)}deg)`;
        }
      }

      const hasThemePet =
        sim.petAllowed &&
        pSeason !== null &&
        (sim.petPreview || (pSeason !== "snow" && !pPack?.behavior?.petDisabled)) &&
        sim.w > 120;
      if (hasThemePet && petEl) {
        const cr = sim.crab;
        const brain = brainRef.current;
        const nowSec = now / 1000;
        const isFlyer =
          pSeason === "blossom" || pSeason === "gilded" || pSeason === "helios" || pPack?.behavior?.petMode === "flyer";
        const isHopper = pSeason === "rain" || pPack?.behavior?.petMode === "hopper";
        const edgeSign = sim.ridgeEdge === "bottom" ? -1 : 1;

        // A notification arrives once and the pet jumps once: mark it as read so
        // the flag does not retrigger every frame.
        if (brain.notifyAt > 0 && brain.notifyAt !== brain.notifyHandled) {
          brain.notifyHandled = brain.notifyAt;
          if (!perchedRef.current && !followingRef.current && cr.active) {
            cr.hopVy = -180;
            cr.hopY = -2;
            cr.scaleBoost = 0.24;
            cr.mood = "alert";
            cr.moodTimer = 1.5;
            cr.pauseTimer = 0;
          }
        }

        // Sleep: a long stretch with no keyboard or mouse, or a late night with
        // only a short pause. Any pointer activity wakes it for a few seconds.
        if (cr.awakeFor > 0) cr.awakeFor = Math.max(0, cr.awakeFor - dt);
        if (cr.heartTimer > 0) cr.heartTimer = Math.max(0, cr.heartTimer - dt);
        if (cr.heartBurstTimer > 0) cr.heartBurstTimer = Math.max(0, cr.heartBurstTimer - dt);
        if (cr.pettedTimer > 0) cr.pettedTimer = Math.max(0, cr.pettedTimer - dt);
        if (cr.speechTimer > 0) cr.speechTimer = Math.max(0, cr.speechTimer - dt);
        const sleepyNow =
          !perchedRef.current &&
          !followingRef.current &&
          cr.awakeFor <= 0 &&
          (cr.sleeping || brain.idleSecs >= 20 || (brain.night && brain.idleSecs >= 15));
        if (sleepyNow && !cr.sleeping) {
          cr.sleeping = true;
          cr.mood = "roam";
          cr.moodTimer = 0;
          cr.hopY = 0;
          cr.hopVy = 0;
        } else if (!sleepyNow && cr.sleeping) {
          cr.sleeping = false;
        }

        const hot = brain.cpu >= 85 || brain.ram >= 92;
        const lowBattery = brain.battery !== null && brain.battery <= 20 && !brain.charging;
        const cheer = happinessLevel(brain.happiness);

        // Ambient moods only take over while the pet is simply roaming, so a
        // freshly petted or startled pet is never cut off mid-reaction.
        if (!cr.sleeping && cr.active && !perchedRef.current && !followingRef.current && cr.mood === "roam" && cr.moodTimer === 0) {
          if (hot && nowSec - brain.lastSweatAt > 42) {
            brain.lastSweatAt = nowSec;
            cr.mood = "sweat";
            cr.moodTimer = 2.2;
            cr.pauseTimer = Math.max(cr.pauseTimer, 0.7);
          } else if (lowBattery && nowSec - brain.lastYawnAt > 55) {
            brain.lastYawnAt = nowSec;
            cr.mood = "tired";
            cr.moodTimer = 2.4;
            cr.pauseTimer = Math.max(cr.pauseTimer, 1.1);
          } else if (brain.morning && nowSec - brain.lastYawnAt > 95) {
            brain.lastYawnAt = nowSec;
            cr.mood = "tired";
            cr.moodTimer = 1.6;
          } else if (cheer > 0.72 && nowSec - brain.lastHappyAt > 70) {
            brain.lastHappyAt = nowSec;
            cr.mood = "happy";
            cr.moodTimer = 1.3;
            cr.hopVy = -80;
            cr.hopY = -0.5;
            cr.scaleBoost = 0.1;
          }
        }

        if (cr.petCooldown > 0) cr.petCooldown = Math.max(0, cr.petCooldown - dt);
        if (cr.scaleBoost > 0) cr.scaleBoost = Math.max(0, cr.scaleBoost - dt * 0.9);
        if (cr.moodTimer > 0) {
          cr.moodTimer = Math.max(0, cr.moodTimer - dt);
          if (cr.moodTimer === 0) {
            cr.mood = "roam";
            cr.webDropY = 0;
          }
        }

        // If pet transferred out to the other window and no ack arrived, bring it back.
        if (!cr.active && cr.transferOutTimer > 0) {
          cr.transferOutTimer -= dt;
          if (cr.transferOutTimer <= 0) {
            cr.active = true;
            cr.transferOutTimer = 0;
            cr.roamTime = 0;
            cr.dir = cr.dir === 1 ? -1 : 1;
            cr.hopVy = -95;
            cr.hopY = -1;
          }
        } else if (!cr.active && cr.transferOutTimer === 0 && !(sim.petSurface === "both" && !openBottom)) {
          cr.active = true;
          cr.x = Math.max(24, Math.min(sim.w - 24, sim.w * (openBottom ? 0.35 : 0.5)));
          cr.dir = 1;
          cr.pauseTimer = 0;
          cr.hopY = 0;
          cr.hopVy = 0;
          cr.roamTime = 0;
        }

        if (cr.active) {
          cr.roamTime += dt;
          const tiredSlow = lowBattery ? 0.6 : 1;
          const moodTier = petMoodTier(brain.happiness);
          const moodSpeedMult = moodTier === "ecstatic" ? 1.12 : moodTier === "shy" ? 0.88 : 1;
          const speedMult = (cr.mood === "alert" ? 1.75 : cr.mood === "happy" ? 1.28 : cr.mood === "sweat" ? 0.85 : 1) * tiredSlow * moodSpeedMult;
          const baseSpeed = (pPack?.behavior?.petSpeed ?? (isFlyer ? 28 : isHopper ? 18 : 22)) * speedMult;

          if (cr.sleeping) {
            // Asleep: stays exactly where it stopped, breathing only.
            cr.x = clamp(cr.x, 22, Math.max(22, sim.w - 22));
          } else if (cr.mood === "curled") {
            // Curled hedgehog stays put until timer finishes
            cr.x = clamp(cr.x, 22, Math.max(22, sim.w - 22));
          } else if (cr.pauseTimer > 0) {
            cr.x = clamp(cr.x, 22, Math.max(22, sim.w - 22));
            cr.pauseTimer = Math.max(0, cr.pauseTimer - dt);
          } else {
            cr.x += cr.dir * baseSpeed * dt;
            cr.walkPhase += dt * (isFlyer ? 9 : 11) * speedMult;
            if (isHopper && cr.hopY === 0 && Math.random() < dt * 0.85) {
              cr.hopVy = -95;
              cr.hopY = -0.5;
            } else if (cr.hopY === 0 && Math.random() < dt * 0.14) {
              cr.hopVy = -110;
              cr.hopY = -0.5;
            }
            const minX = 22;
            const maxX = Math.max(minX + 10, sim.w - 22);
            if (cr.x <= minX || cr.x >= maxX) {
              const hitDir: 1 | -1 = cr.x <= minX ? -1 : 1;
              cr.x = cr.x <= minX ? minX : maxX;
              // After roaming ~26s, attempt to cross to the other surface (Dock <-> Notch) if both enabled
              if (cr.roamTime > 26 && sim.petSurface === "both") {
                cr.active = false;
                cr.transferOutTimer = 0.65;
                cr.roamTime = 0;
                emit("nuvoraos-pet-transfer", {
                  from: surfaceId,
                  to: openBottom ? "notch" : "dock",
                  season: pSeason,
                  dir: hitDir === -1 ? -1 : 1,
                }).catch(() => {});
              } else {
                cr.dir = hitDir === -1 ? 1 : -1;
                cr.pauseTimer = 0.6 + Math.random() * 1.1;
              }
            } else if (Math.random() < dt * 0.16) {
              cr.pauseTimer = 0.8 + Math.random() * 1.6;
              if (Math.random() < 0.45) cr.dir = cr.dir === 1 ? -1 : 1;
            }
          }

          if (cr.hopY < 0 || cr.hopVy !== 0) {
            cr.hopVy += 420 * dt;
            cr.hopY += cr.hopVy * dt;
            if (cr.hopY >= 0) {
              cr.hopY = 0;
              cr.hopVy = 0;
            }
          }

          if (cr.active) {
            const dancing = audioReactiveOn && beat.energy > 0.1 && !cr.sleeping;
            if (dancing) {
              beat.phase += dt * (7.2 + beat.energy * 6.8);
            }
            const beatBounceY = dancing ? -Math.pow(beat.bass, 1.25) * 5.2 : 0;
            const beatTiltDeg = dancing ? Math.sin(beat.phase) * (4.2 + beat.mid * 7.2) : 0;
            const beatScale = dancing ? 1 + beat.bass * 0.08 : 1;

            const resting = cr.sleeping || (cr.pauseTimer > 0 && cr.hopY === 0) || cr.mood === "curled";
            const tiltDeg = (resting ? 0 : Math.sin(cr.walkPhase) * (isFlyer ? 7 : 5)) + beatTiltDeg;
            const rawBobY = isFlyer
              ? -5 - Math.sin(cr.walkPhase * 0.8) * 3.2
              : resting
              ? 0
              : -Math.abs(Math.sin(cr.walkPhase)) * 1.6;
            const totalY = (cr.hopY + rawBobY + beatBounceY) * edgeSign + (cr.mood === "webdrop" ? cr.webDropY * edgeSign : 0);
            const faceFlip =
              pPack?.behavior?.petFlip !== undefined
                ? (pPack.behavior.petFlip ? cr.dir : 1)
                : pSeason === "leaves" ||
                  pSeason === "rain" ||
                  pSeason === "gilded" ||
                  pSeason === "helios" ||
                  pSeason === "blossom" ||
                  pSeason === "aurora"
                ? cr.dir
                : 1;
            const sc = (1 + cr.scaleBoost) * sim.petScale * beatScale;

            if (
              dancing &&
              beat.bass > 0.48 &&
              beat.noteCooldown <= 0 &&
              !perchedRef.current &&
              !followingRef.current
            ) {
              const slot = beat.notes.find((n) => !n.active);
              if (slot) {
                slot.active = true;
                slot.x = cr.x + (Math.random() - 0.5) * 10;
                slot.y = totalY - 8 * edgeSign;
                slot.vx = (Math.random() - 0.5) * 22;
                slot.vy = (-26 - Math.random() * 14) * edgeSign;
                slot.age = 0;
                slot.maxAge = 0.95 + Math.random() * 0.25;
                slot.glyph = Math.random() < 0.5 ? "♪" : "♫";
                beat.noteCooldown = 0.55;
              }
            }
            if (petEl.dataset.live !== "1") {
              petEl.dataset.live = "1";
              window.dispatchEvent(new Event("nuvoraos-snowman-change"));
            }
            const speaking = cr.speechTimer > 0 && !!cr.speechText;
            const sitting = !cr.sleeping && cr.pauseTimer > 0 && cr.hopY === 0 && cr.mood !== "curled";
            const moodTierNow = petMoodTier(brain.happiness);
            const pettedNow = cr.pettedTimer > 0;
            const nextFlags = `${cr.mood}|${cr.sleeping ? 1 : 0}|${speaking ? 1 : 0}|${sitting ? 1 : 0}|${pettedNow ? 1 : 0}|${moodTierNow}`;
            if (nextFlags !== petClassFlags) {
              petClassFlags = nextFlags;
              petEl.classList.toggle("is-happy", cr.mood === "happy");
              petEl.classList.toggle("is-alert", cr.mood === "alert");
              petEl.classList.toggle("is-curled", cr.mood === "curled");
              petEl.classList.toggle("is-tongue", cr.mood === "tongue");
              petEl.classList.toggle("is-webdrop", cr.mood === "webdrop");
              petEl.classList.toggle("is-sweat", cr.mood === "sweat");
              petEl.classList.toggle("is-tired", cr.mood === "tired");
              petEl.classList.toggle("is-sleep", cr.sleeping);
              petEl.classList.toggle("is-speaking", speaking);
              petEl.classList.toggle("is-sitting", sitting);
              petEl.classList.toggle("is-petted", pettedNow);
              petEl.classList.toggle("is-ecstatic", moodTierNow === "ecstatic");
              petEl.classList.toggle("is-shy", moodTierNow === "shy");
            }
            const nextOp = (perchedRef.current || followingRef.current) ? "0" : "1";
            const nextPe = (perchedRef.current || followingRef.current) ? "none" : "";
            if (petEl.style.opacity !== nextOp) petEl.style.opacity = nextOp;
            if (petEl.style.pointerEvents !== nextPe) petEl.style.pointerEvents = nextPe;
            const nextPetTx = `translate3d(${cr.x.toFixed(1)}px, ${totalY.toFixed(1)}px, 0) scale(${(faceFlip * sc).toFixed(3)}, ${sc.toFixed(3)}) rotate(${tiltDeg.toFixed(1)}deg)`;
            if (petEl.style.transform !== nextPetTx) petEl.style.transform = nextPetTx;
            if (heartEl) {
              if (cr.heartTimer > 0) {
                const prog = 1 - Math.min(1, cr.heartTimer / 1.45);
                heartEl.style.opacity = clamp(cr.heartTimer * 2.2, 0, 1).toFixed(2);
                heartEl.style.transform = `translate3d(-50%, ${(-prog * 16).toFixed(1)}px, 0) scaleX(${faceFlip})`;
              } else if (heartEl.style.opacity !== "0") {
                heartEl.style.opacity = "0";
              }
            }
            for (let bi = 0; bi < 3; bi++) {
              const bEl = petHeartBurstRefs.current[bi];
              if (!bEl) continue;
              if (cr.heartBurstTimer > 0) {
                const total = 1.3;
                const delay = bi * 0.12;
                const localT = clamp((total - cr.heartBurstTimer - delay) / (total - delay), 0, 1);
                const driftX = (bi - 1) * 11 + Math.sin(localT * 5 + bi) * 3;
                const liftY = -8 - localT * 20;
                const alpha = localT < 0.2 ? localT / 0.2 : Math.max(0, 1 - (localT - 0.2) / 0.8);
                const scB = 0.72 + Math.sin(localT * Math.PI) * 0.42;
                bEl.style.opacity = alpha.toFixed(2);
                bEl.style.transform = `translate3d(${driftX.toFixed(1)}px, ${liftY.toFixed(1)}px, 0) scale(${(scB * faceFlip).toFixed(2)}, ${scB.toFixed(2)})`;
              } else if (bEl.style.opacity !== "0") {
                bEl.style.opacity = "0";
              }
            }
            if (nameEl) {
              nameEl.style.transform = `translateX(-50%) scaleX(${faceFlip})`;
            }
            if (zzzEl) {
              zzzEl.style.transform = `scaleX(${faceFlip})`;
            }
            if (speechEl) {
              if (cr.speechTimer > 0 && cr.speechText) {
                if (speechEl.textContent !== cr.speechText) speechEl.textContent = cr.speechText;
                speechEl.style.opacity = clamp(cr.speechTimer * 2, 0, 1).toFixed(2);
                speechEl.style.transform = `translateX(-50%) scaleX(${faceFlip})`;
              } else if (speechEl.style.opacity !== "0") {
                speechEl.style.opacity = "0";
              }
            }
          } else {
            if (petEl.dataset.live !== "0") {
              petEl.dataset.live = "0";
              window.dispatchEvent(new Event("nuvoraos-snowman-change"));
            }
            petEl.style.opacity = "0";
          }
        } else {
          if (petEl.dataset.live !== "0") {
            petEl.dataset.live = "0";
            window.dispatchEvent(new Event("nuvoraos-snowman-change"));
          }
          petEl.style.opacity = "0";
        }
      } else if (petEl) {
        if (petEl.dataset.live !== "0") {
          petEl.dataset.live = "0";
          window.dispatchEvent(new Event("nuvoraos-snowman-change"));
        }
        petEl.style.opacity = "0";
      }

      for (let ni = 0; ni < beat.notes.length; ni++) {
        const note = beat.notes[ni];
        const noteEl = petNoteRefs.current[ni];
        if (!noteEl) continue;
        if (!note.active || !audioReactiveOn) {
          note.active = false;
          if (noteEl.style.opacity !== "0") noteEl.style.opacity = "0";
          continue;
        }
        note.age += dt;
        if (note.age >= note.maxAge) {
          note.active = false;
          noteEl.style.opacity = "0";
          continue;
        }
        note.x += note.vx * dt;
        note.y += note.vy * dt;
        const progress = note.age / note.maxAge;
        const alpha = progress < 0.2 ? progress / 0.2 : Math.max(0, 1 - (progress - 0.2) / 0.8);
        if (noteEl.textContent !== note.glyph) noteEl.textContent = note.glyph;
        noteEl.style.opacity = alpha.toFixed(2);
        noteEl.style.transform = `translate(${note.x.toFixed(1)}px, ${note.y.toFixed(1)}px) scale(${(0.85 + progress * 0.35).toFixed(2)})`;
      }

      for (let i = 0; i < MAX_POP_PIECES; i++) {
        const pc = sim.pop[i];
        const el = popRefs.current[i];
        if (!el) continue;
        if (!pc.active) {
          if (el.style.opacity !== "0") el.style.opacity = "0";
          continue;
        }
        if (!pc.landed) {
          pc.vy += POP_GRAVITY * dt;
          pc.x += pc.vx * dt;
          pc.y += pc.vy * dt;
          pc.rot += pc.vr * dt;
          // The ridge is the ground: above the bar on the dock, the band's floor
          // on the notch. The pieces fall onto it and sit there.
          const ground = (sim.ridgeEdge === "top" ? 0 : sim.h) - pc.size * 0.3;
          if (pc.dropOff) {
            // Snowball pushed off the bar: nothing catches it, it just keeps
            // falling out of the window while it fades.
            if (pc.y > sim.h + 26) {
              pc.alpha -= dt * 2.2;
              if (pc.alpha <= 0) {
                pc.active = false;
                el.style.opacity = "0";
                continue;
              }
            }
          } else if (pc.y >= ground && pc.vy > 0) {
            pc.y = ground;
            if (pc.bounces < 1 && pc.vy > 130) {
              pc.bounces++;
              pc.vy = -pc.vy * 0.32;
              pc.vx *= 0.55;
            } else {
              pc.landed = true;
              pc.vy = 0;
              pc.vx *= 0.4;
              pc.rest = pc.kind === "ball" ? POP_REST_BALL : POP_REST_CLOTH;
            }
          }
        } else {
          pc.x += pc.vx * dt;
          pc.vx *= 1 - Math.min(1, 3 * dt);
          pc.rest -= dt;
          if (pc.rest <= 0) pc.alpha -= dt * 2.4;
          if (pc.alpha <= 0) {
            pc.active = false;
            el.style.opacity = "0";
            continue;
          }
        }
        // Out of the frame on either side: let it go.
        if (pc.x < -40 || pc.x > sim.w + 40) {
          pc.active = false;
          el.style.opacity = "0";
          continue;
        }
        if (el.dataset.kind !== pc.kind) el.dataset.kind = pc.kind;
        el.style.opacity = clamp(pc.alpha, 0, 1).toFixed(2);
        el.style.transform =
          `translate(${pc.x.toFixed(1)}px, ${pc.y.toFixed(1)}px) ` +
          `rotate(${pc.rot.toFixed(0)}deg)`;
      }

      scheduleNext(idleFrozen ? 55 : 0);
    };

    wakeRaf();
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (simRef.current.wakeRaf === wakeRaf) simRef.current.wakeRaf = null;
      cancelScheduled();
    };
  }, [season, effectivePaused, edge, openBottom]);

  /**
   * Clicking a finished snowman bursts it apart. The three balls fly out and
   * come down as snow, the scarf and hat drop onto the bar and sit there for a
   * moment before they disappear, and the snow goes back into the bank instead
   * of vanishing with it.
   */
  /** Clicking any theme pet triggers a rich theme-specific reaction + streak combo + heart burst. */
  const pokePet = () => {
    const sim = simRef.current;
    const cr = sim.crab;
    const pSeason = sim.petSeason;
    const pokePack = getLoadedPack(pSeason);
    if (!sim.petAllowed || !pSeason || (pSeason === "snow" && !sim.petPreview) || pokePack?.behavior?.petDisabled || !cr.active) return;

    const nowMs = performance.now();
    const rapid = rapidClickRef.current;
    rapid.count = nowMs - rapid.lastAt <= 700 ? rapid.count + 1 : 1;
    rapid.lastAt = nowMs;

    cr.petStreak = nowMs - cr.lastPetAt <= 3500 ? Math.min(5, cr.petStreak + 1) : 1;
    cr.lastPetAt = nowMs;

    cr.sleeping = false;
    cr.awakeFor = 14;
    cr.heartTimer = 1.5;
    cr.heartBurstTimer = 1.35;
    cr.pettedTimer = 1.15;

    const happinessBonus = cr.petStreak >= 3 ? 6 : cr.petStreak === 2 ? 5 : 4;
    const nextHappiness = addHappiness(happinessBonus);
    const friendship = recordPetLove();
    const { loves } = friendship;
    setHappiness(nextHappiness);
    broadcastPetState(nextHappiness, friendship);

    const tr = dateLocale().startsWith("tr");
    const petName = petSettings.name;
    const moodTierNow = petMoodTier(nextHappiness);
    const isMilestone = loves === 10 || loves === 25 || (loves >= 50 && loves % 50 === 0);

    if (rapid.count >= 3) {
      rapid.count = 0;
      cr.hopVy = -180;
      cr.scaleBoost = 0.22;
      cr.heartTimer = 0;
      cr.heartBurstTimer = 0;
      cr.pettedTimer = 0;
      cr.speechTimer = 0;
      cr.mood = "alert";
      cr.moodTimer = 0.9;
      invoke("show_pet_follow", { durationMs: 180000 }).catch(() => {});
      return;
    } else if (isMilestone) {
      cr.hopVy = -205;
      cr.scaleBoost = 0.28;
      cr.speechText = tr
        ? `${petName ? `${petName}: ` : ""}${loves}. sevme! ♥ ✨`
        : `${petName ? `${petName}: ` : ""}${loves} pets! ♥ ✨`;
      cr.speechTimer = 2.9;
    } else if (cr.petStreak >= 3) {
      cr.hopVy = -190;
      cr.scaleBoost = 0.26;
      const comboLines = tr
        ? [
            ...(petName ? [`${petName} uçuyor! ♥ ✨`] : []),
            `x${cr.petStreak} sevgi kombosu! ♥`,
            "Bayıldım buna! ✨",
            "Çok mutluyum! ♥",
          ]
        : [
            ...(petName ? [`${petName} is thrilled! ♥ ✨`] : []),
            `x${cr.petStreak} love combo! ♥`,
            "So much love! ✨",
            "Over the moon! ♥",
          ];
      cr.speechText = comboLines[Math.floor(Math.random() * comboLines.length)];
      cr.speechTimer = 2.5;
    } else {
      cr.hopVy = cr.petStreak === 2 ? -170 : -155;
      cr.scaleBoost = cr.petStreak === 2 ? 0.24 : 0.22;
      const themeQuotesTr: Partial<Record<SeasonEffect, string[]>> = {
        aurora: ["Kuzey ışıkları! ✨", "Yıldız tozu ♥", "Buz gibi serin!"],
        rdr: ["Yeehaw! 🤠", "Dört nala! ♥", "Kanyon esintisi!"],
        arcane: ["Yıldız ışığı! ✨", "Altın küre! ♥", "Büyülü an!"],
        christmas: ["Ho ho! 🎄", "Sıcacık yılbaşı ♥", "Zil sesi!"],
        minecraft: ["Işıl ışıl! ✦", "Fener yandı!", "Blok dostu ♥"],
        venom: ["Zehirli ışıltı ♥", "Karanlık güç!", "Ağ örüldü ✦"],
        mosaic: ["Kart akışı! ✨", "Kalp geldi ♥", "Beyaz pano!"],
        onyx: ["Gece parıltısı ✦", "Oniks gibi ♥", "Siyah cam!"],
        blush: ["Pembe rüya! ♥", "Kalp yağmuru", "Pamuk gibi!"],
        lotus: ["Nilüfer açtı! ♥", "Karanlık suda ışık ✦", "Kuğu süzülüyor"],
        maple: ["Akçaağaç yağmuru 🍁", "Sıcacık sonbahar ♥", "Tilki geldi!"],
        sakura: ["Sakura açtı! 🌸", "Pembe rüzgâr ♥", "Kuş şarkı söylüyor"],
      };
      const themeQuotesEn: Partial<Record<SeasonEffect, string[]>> = {
        aurora: ["Northern glow! ✨", "Stardust ♥", "Crisp polar breeze!"],
        rdr: ["Yeehaw! 🤠", "Galloping! ♥", "Frontier breeze!"],
        arcane: ["Starlight! ✨", "Golden orb! ♥", "Pure magic!"],
        christmas: ["Festive cheer! 🎄", "Warm lights ♥", "Jingle bells!"],
        minecraft: ["Glowing! ✦", "Lantern lit!", "Block buddy ♥"],
        venom: ["Toxic glow ♥", "Dark energy!", "Web spun ✦"],
        mosaic: ["Card feed! ✨", "New reaction ♥", "Fresh white board!"],
        onyx: ["Midnight glint ✦", "Sharp as onyx ♥", "Black glass!"],
        blush: ["Pink dream! ♥", "Petal shower", "Soft as cotton!"],
        lotus: ["Lotus in bloom! ♥", "Light on dark water ✦", "Swan gliding by"],
        maple: ["Maple shower 🍁", "Warm autumn ♥", "Fox is here!"],
        sakura: ["Sakura in bloom! 🌸", "Pink breeze ♥", "A bird is singing"],
      };
      const lines = tr
        ? [
            ...(petName ? [`${petName} ♥`, `${petName} seni seviyor!`] : []),
            ...(themeQuotesTr[pSeason] ?? []),
            ...(moodTierNow === "ecstatic" ? ["Enerjim süper! ✨"] : moodTierNow === "shy" ? ["Beni unutmadın ♥"] : []),
            "Muck ♥",
            "Seni çok seviyorum ♥",
            "İyi ki varsın!",
            "Pat pat ♥",
            isMorning() ? "Günaydın!" : isNight() ? "İyi geceler..." : "Keyfim yerinde ♥",
          ]
        : [
            ...(petName ? [`${petName} ♥`, `${petName} loves you!`] : []),
            ...(themeQuotesEn[pSeason] ?? []),
            ...(moodTierNow === "ecstatic" ? ["Pure bliss! ✨"] : moodTierNow === "shy" ? ["Missed you ♥"] : []),
            "Muck ♥",
            "Love you ♥",
            "Best friends!",
            "Pat pat ♥",
            isMorning() ? "Good morning!" : isNight() ? "Good night..." : "Feeling cozy ♥",
          ];
      cr.speechText = lines[Math.floor(Math.random() * lines.length)];
      cr.speechTimer = 2.3;
    }

    cr.hopY = -1;
    cr.pauseTimer = 0;
    cr.dir = cr.dir === 1 ? -1 : 1;
    const pokeMode = pokePack?.behavior?.petMode;
    if (pSeason === "rain") {
      cr.mood = "tongue";
      cr.moodTimer = 0.65;
    } else if (pokeMode === "webdrop") {
      cr.mood = "webdrop";
      cr.moodTimer = 1.5;
      cr.webDropY = 16;
    } else if (pSeason === "leaves") {
      cr.mood = "curled";
      cr.moodTimer = 1.5;
      cr.pauseTimer = 1.5;
    } else if (pokePack?.behavior?.pokeMood === "alert") {
      cr.mood = "alert";
      cr.moodTimer = 1.1;
    } else {
      cr.mood = "happy";
      cr.moodTimer = 1.35;
    }
    const kind: ScatteredParticle["kind"] =
      pokePack?.behavior?.scatteredKind ??
      (pSeason === "rain" ? "droplet"
      : pSeason === "leaves" ? "leaf"
      : pSeason === "blossom" ? "petal"
      : "spark");
    const burstY = sim.ridgeEdge === "bottom" ? sim.h : 0;
    const burstVy = sim.ridgeEdge === "bottom" ? 55 : -55;
    const count = cr.petStreak >= 3 ? 11 : cr.petStreak === 2 ? 9 : 7;
    spawnScattered(sim, kind, cr.x, burstY, -cr.dir * 38, burstVy, count);
  };

  const burstSnowman = (index: number) => {
    const sim = simRef.current;
    const sm = sim.snowmen[index];
    if (!sm || !sm.active || sm.build < 0.98) return;

    const x = sm.x;
    const y = sm.y;
    const pieces: { kind: "ball" | "hat" | "scarf"; oy: number; size: number }[] = [
      { kind: "ball", oy: -10, size: 11 },
      { kind: "ball", oy: -23, size: 9 },
      { kind: "ball", oy: -33, size: 7 },
      { kind: "hat", oy: -40, size: 10 },
      { kind: "scarf", oy: -26, size: 10 },
    ];

    for (let i = 0; i < pieces.length; i++) {
      const pc = sim.pop[i];
      const spec = pieces[i];
      // Mirrored left/right, so the burst opens like a flower instead of all
      // five pieces leaving in the same direction.
      const dir = i % 2 === 0 ? 1 : -1;
      pc.active = true;
      pc.kind = spec.kind;
      pc.x = x;
      pc.y = y + spec.oy;
      pc.size = spec.size;
      pc.vx = dir * (46 + Math.random() * 64);
      pc.vy = -(120 + Math.random() * 110);
      pc.rot = Math.random() * 360;
      pc.vr = dir * (170 + Math.random() * 220);
      pc.landed = false;
      pc.bounces = 0;
      pc.rest = 0;
      pc.alpha = 1;
    }

    // A puff of snow where it stood. The bank itself is left exactly as it is:
    // the snow level on the bar must not change, however much is played with.
    spawnScattered(sim, "snow", x, y - 24, 0, -46, 6);
    spawnScattered(sim, "snow", x - 7, y - 12, -70, -18, 4);
    spawnScattered(sim, "snow", x + 7, y - 12, 70, -18, 4);

    sm.active = false;
    sm.build = 0;
    sm.alpha = 0;
  };

  if (!season) return null;

  return (
    <div
      ref={layerRef}
      className={`season-layer season-${season} ${edge === "bottom" ? "season-edge-bottom" : "season-edge-top"} ${paused ? "is-paused" : ""} ${className ?? ""}`}
      style={{ "--season-radius": `${radius}px` } as React.CSSProperties}
      aria-hidden="true"
    >
      {audioReactiveActive && (
        <div ref={auraRef} className="season-audio-aura" aria-hidden="true" />
      )}
      {isSnowSurface(season) && frostSpreadEnabled && geom.w > 0 && (
        <canvas ref={frostCanvasRef} className="season-frost-canvas" />
      )}
      {!isSnowSurface(season) && (
        <>
          <canvas
            ref={perimeterCanvasRef}
            className="season-perimeter-canvas"
            style={{
              left: -STATIC_PAD_X,
              top: -STATIC_PAD_Y,
              opacity: 0,
            }}
          />
          <svg
            ref={liveStaticSvgRef}
            className="season-perimeter season-perimeter-motion"
            style={{
              left: -PERIM_PAD,
              top: -PERIM_PAD,
              display: "none",
            }}
          >
            <g ref={liveStaticGroupRef} />
          </svg>
          <svg
            ref={perimeterSvgRef}
            className="season-perimeter season-perimeter-dynamic"
            style={{
              left: -PERIM_PAD,
              top: -PERIM_PAD,
            }}
          >
            <g ref={perimeterGroupRef} />
          </svg>
        </>
      )}

      {isSnowSurface(season) && (
        <svg
          ref={snowSvgRef}
          className="season-snow-svg"
          style={{
            top: -24,
            left: 0,
          }}
        >
          <defs>
            <linearGradient id={snowGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
              <stop offset="58%" stopColor="#f6fbff" stopOpacity="1" />
              <stop offset="100%" stopColor="#dcefff" stopOpacity="0.97" />
            </linearGradient>
            <linearGradient id={iceGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
              <stop offset="50%" stopColor="#e8f5ff" stopOpacity="0.88" />
              <stop offset="100%" stopColor="#a9d4f7" stopOpacity="0.6" />
            </linearGradient>
          </defs>

          {/* Soft shadow the bank casts on the glass, so the snow reads as a
              raised layer and not as a painted white shape. */}
          <path ref={driftShadowRef} className="season-drift-shadow" transform="translate(0 1.6)" />

          <path ref={driftPathRef} fill={`url(#${snowGradId})`} className="season-drift-path" />
          <path
            ref={driftShineRef}
            fill="none"
            stroke="rgba(255,255,255,0.92)"
            strokeWidth="1.2"
            className="season-drift-shine"
          />

          {/* Ice crystals twinkling inside the bank: the detail that makes snow
              read as snowy rather than as a plain white shape. */}
          <g ref={sparkleGroupRef} className="season-snow-sparkles">
            {sparkles.map((sp) => {
              const cx = sp.x.toFixed(1);
              const cy = sp.y.toFixed(1);
              const top = (sp.y - sp.r).toFixed(1);
              const bottom = (sp.y + sp.r).toFixed(1);
              const left = (sp.x - sp.r).toFixed(1);
              const right = (sp.x + sp.r).toFixed(1);
              return (
                <path
                  key={sp.id}
                  className="season-sparkle"
                  d={`M ${cx},${top} Q ${cx},${cy} ${right},${cy} Q ${cx},${cy} ${cx},${bottom} Q ${cx},${cy} ${left},${cy} Q ${cx},${cy} ${cx},${top} Z`}
                  style={{
                    animationDelay: `${sp.delay.toFixed(2)}s`,
                    animationDuration: `${sp.duration.toFixed(2)}s`,
                  }}
                />
              );
            })}
          </g>

          <g ref={icicleGroupRef} className="season-icicle-group">
            {icicles.map((ic, idx) => {
              const half = ic.w * 0.5;
              const x0 = ic.x;
              const y0 = ic.y;
              // Translucent tapered ice-droplet curve + crisp highlight glint (never flat harsh teeth).
              const icePath =
                `M ${(x0 - half).toFixed(1)},${y0.toFixed(1)} ` +
                `Q ${(x0 - half * 0.58).toFixed(1)},${(y0 + ic.h * 0.62).toFixed(1)} ${(x0 - 0.7).toFixed(1)},${(y0 + ic.h - 1.0).toFixed(1)} ` +
                `Q ${x0.toFixed(1)},${(y0 + ic.h + 0.5).toFixed(1)} ${(x0 + 0.7).toFixed(1)},${(y0 + ic.h - 1.0).toFixed(1)} ` +
                `Q ${(x0 + half * 0.58).toFixed(1)},${(y0 + ic.h * 0.62).toFixed(1)} ${(x0 + half).toFixed(1)},${y0.toFixed(1)} Z`;

              return (
                <g
                  key={ic.id}
                  ref={(el) => {
                    icicleRefs.current[idx] = el;
                  }}
                  className="season-icicle-node"
                  style={{ transformOrigin: `${x0.toFixed(1)}px ${y0.toFixed(1)}px` }}
                >
                  <path
                    d={icePath}
                    fill={`url(#${iceGradId})`}
                    stroke="rgba(255,255,255,0.45)"
                    strokeWidth="0.4"
                  />
                  <line
                    x1={(x0 - half * 0.25).toFixed(1)}
                    y1={(y0 + 1.2).toFixed(1)}
                    x2={(x0 - 0.2).toFixed(1)}
                    y2={(y0 + ic.h * 0.72).toFixed(1)}
                    stroke="rgba(255,255,255,0.78)"
                    strokeWidth="0.55"
                    strokeLinecap="round"
                  />
                </g>
              );
            })}
          </g>
        </svg>
      )}

      <div className="season-stage">
        {Array.from({ length: MAX_FALLING }, (_, i) => (
          <span
            key={i}
            ref={(el) => {
              fallingRefs.current[i] = el;
            }}
            className={`season-flake season-variant-${i % 4}`}
          />
        ))}

        {Array.from({ length: MAX_SCATTERED }, (_, i) => (
          <span
            key={`s-${i}`}
            ref={(el) => {
              scatteredRefs.current[i] = el;
            }}
            className="season-scattered"
          />
        ))}

        {season === "rain" &&
          Array.from({ length: MAX_RIPPLES }, (_, i) => (
            <span
              key={`r-${i}`}
              ref={(el) => {
                rippleRefs.current[i] = el;
              }}
              className="season-ripple"
            />
          ))}

        {/* The heap of leaves on the ridge: one element per leaf, using the
            same material as the falling ones. Only on the dock, where the ridge
            is open air: across the notch a heap would hang off the band. */}
        {(season === "leaves" || season === "blossom" || !!getLoadedPack(season)?.behavior?.heapable) &&
          openBottom &&
          Array.from({ length: MAX_PILE }, (_, i) => (
            <span
              key={`p-${i}`}
              ref={(el) => {
                pileRefs.current[i] = el;
              }}
              className="season-pile-leaf"
            />
          ))}

        {isSnowSurface(season) && geom.w > 40 && (
          <span
            ref={clumpRef}
            className="season-clump"
            style={{ "--clump-mass": "0" } as React.CSSProperties}
          >
            {Array.from({ length: MAX_CLUMP_PARTS }, (_, i) => (
              <span
                key={`c-${i}`}
                ref={(el) => {
                  clumpPartRefs.current[i] = el;
                }}
                className={`season-clump-part season-clump-part-${i}`}
                style={{ opacity: 0 }}
              />
            ))}
          </span>
        )}

        {/* Easter egg: the snowman a full snowball is stacked into. It stands on
            whichever ridge the snow rests on — above the bar on the dock, inside
            the band on the notch — and is scaled down when the surface is short.
            Always in the DOM here and hidden by opacity, so stacking never
            remounts nodes and the frame loop only writes custom properties. */}
        {snowmanUnlocked && petAllowedOnSurface && SNOWMAN_ENABLED && isSnowSurface(season) && geom.w > 40 &&
          Array.from({ length: SNOWMAN_MAX }, (_, si) => (
            <span
              key={`snowman-${si}`}
              ref={(el) => {
                snowmanRefs.current[si] = el;
              }}
              className="season-snowman"
              style={{ "--p0": "0", "--p1": "0", "--p2": "0" } as React.CSSProperties}
              onPointerDown={(e) => {
                e.stopPropagation();
                burstSnowman(si);
              }}
              // The click must not reach the surface under it: on the notch that
              // would open the quick settings panel instead of bursting the
              // snowman.
              onClick={(e) => e.stopPropagation()}
            >
              <span className="season-snowman-ball season-snowman-b0" />
              <span className="season-snowman-ball season-snowman-b1" />
              <span className="season-snowman-ball season-snowman-b2" />
              <span className="season-snowman-scarf" />
              <span className="season-snowman-hat" />
              <span className="season-snowman-eye season-snowman-eye-l" />
              <span className="season-snowman-eye season-snowman-eye-r" />
              <span className="season-snowman-nose" />
            </span>
          ))}

        {!!getLoadedPack(season)?.behavior?.tumbleweed && geom.w >= 110 &&
          Array.from({ length: MAX_TUMBLEWEEDS }, (_, ti) => (
            <span
              key={`tw-${ti}`}
              ref={(el) => {
                tumbleweedRefs.current[ti] = el;
              }}
              className={`season-tumbleweed${ridgeEdge === "bottom" ? " season-tumbleweed-bottom" : ""}`}
              style={{ opacity: 0 }}
              aria-hidden="true"
            >
              <svg viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="9.4" fill="rgba(168, 108, 48, 0.14)" stroke="#8c5422" strokeWidth="0.9" />
                <path
                  d="M4.6,9.2 Q12,2.6 19.6,9.4 M4.2,14.8 Q12,21.4 19.8,14.6 M7.2,4.8 Q15.4,12 7.6,19.2 M16.8,4.8 Q8.6,12 16.4,19.2"
                  stroke="#b67b3e"
                  strokeWidth="0.95"
                  strokeLinecap="round"
                />
                <path
                  d="M5.8,12 Q12,6.4 18.2,12 Q12,17.6 5.8,12 Z M8.5,7.2 Q16.2,9.2 15.2,16.8 M9.2,17.0 Q7.8,9.2 15.6,7.0"
                  stroke="#e3b778"
                  strokeWidth="0.65"
                  strokeLinecap="round"
                />
              </svg>
            </span>
          ))}

        {/* Unified Theme Pet: walks/hops/flutters on both Dock and Notch, and can cross between them. */}
        {audioReactiveActive &&
          [0, 1, 2].map((ni) => (
            <span
              key={`note-${ni}`}
              ref={(el) => {
                petNoteRefs.current[ni] = el;
              }}
              className={`season-pet-note${ridgeEdge === "bottom" ? " season-pet-note-bottom" : ""}`}
              aria-hidden="true"
              style={{ opacity: 0 }}
            >
              ♪
            </span>
          ))}
        {petAllowedOnSurface && renderedPetSeason && (petPreview || (renderedPetSeason !== "snow" && !getLoadedPack(renderedPetSeason)?.behavior?.petDisabled)) && geom.w > 60 && (
          <span
            ref={petRef}
            className={`season-crab${ridgeEdge === "bottom" ? " season-pet-bottom" : ""}`}
            data-live="0"
            onPointerDown={(e) => {
              e.stopPropagation();
              pokePet();
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {renderThemePetSvg(renderedPetSeason, uid)}
            {accessoryDress !== "none" && (
              <span
                className={`season-pet-accessory acc-${accessoryDress}`}
                aria-hidden="true"
              />
            )}
            <span ref={petHeartRef} className="season-pet-heart" aria-hidden="true">
              ♥
            </span>
            {["♥", "♡", "✦"].map((glyph, bi) => (
              <span
                key={`hb-${bi}`}
                ref={(el) => {
                  petHeartBurstRefs.current[bi] = el;
                }}
                className="season-pet-heart-burst"
                aria-hidden="true"
                style={{ opacity: 0 }}
              >
                {glyph}
              </span>
            ))}
            <span ref={petZzzRef} className="season-pet-zzz" aria-hidden="true">
              <span>z</span>
              <span>Z</span>
              <span>z</span>
            </span>
            <span ref={petSpeechRef} className="season-pet-speech" aria-hidden="true" style={{ opacity: 0 }} />
            {petSettings.name && (
              <span ref={petNameRef} className="season-pet-nametag" aria-hidden="true">
                {petSettings.name}
              </span>
            )}
          </span>
        )}

        {/* The pieces a clicked snowman throws, one per ball, hat and scarf. */}
        {SNOWMAN_ENABLED &&
          isSnowSurface(season) &&
          geom.w > 40 &&
          Array.from({ length: MAX_POP_PIECES }, (_, i) => (
            <span
              key={`pop-${i}`}
              ref={(el) => {
                popRefs.current[i] = el;
              }}
              className="season-snowman-debris"
            />
          ))}
      </div>
    </div>
  );
});
