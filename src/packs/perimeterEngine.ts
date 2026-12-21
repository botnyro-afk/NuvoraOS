import type {
  AnimatedPass,
  ClusterRule,
  PerimeterBlueprint,
  StemFoliageRule,
  TentaclePerimeterBlueprint,
  VineGarlandBlueprint,
} from "./types";

export interface EngineSample {
  x: number;
  y: number;
  nx: number;
  ny: number;
  tx: number;
  ty: number;
  zone: "top" | "bottom" | "left" | "right" | "corner";
}

export interface EngineCorners {
  tl: number;
  tr: number;
  br: number;
  bl: number;
}

export interface EngineContour {
  closed: boolean;
  edge: "top" | "bottom";
  openBottom: boolean;
}

export interface PerimeterHelpers {
  samplePerimeter: (dist: number, W: number, H: number, c: EngineCorners, m: EngineContour) => EngineSample;
  perimeterLength: (W: number, H: number, c: EngineCorners, m: EngineContour) => number;
  contourSpan: (W: number, H: number, c: EngineCorners, m: EngineContour) => [number, number];
  vineSpan: (W: number, H: number, c: EngineCorners, m: EngineContour) => [number, number];
  naturalVineSpan: (W: number, H: number, c: EngineCorners, m: EngineContour) => [number, number];
  seededNoise: (i: number, seed: number) => number;
  clamp: (v: number, lo: number, hi: number) => number;
}

export interface PerimeterRenderResult {
  defsSvg: string;
  staticSvg: string;
  dynamicSvg: string;
}

const DYNAMIC_MARKUP_RE = /animation-delay|-(?:twinkle|sway|hover|shimmer|bob)\b|mc-lantern/;
function isDynamicMarkup(markup: string | undefined): boolean {
  return !!markup && DYNAMIC_MARKUP_RE.test(markup);
}

const fmt = (n: number) => n.toFixed(1);

// Values substituted into a template always land inside an attribute (a colour,
// a number, a class or an id). Neutralising quotes and angle brackets keeps a
// hostile pack value from breaking out and adding attributes or elements, so
// the markup the engine emits stays as safe as the sanitized templates it is
// composed from.
const UNSAFE_VALUE = /["'<>]/g;

/** Escapes only when the value actually contains something to escape. */
function safeValue(v: string | number): string {
  const s = typeof v === "string" ? v : String(v);
  if (s.indexOf('"') < 0 && s.indexOf("'") < 0 && s.indexOf("<") < 0 && s.indexOf(">") < 0) {
    return s;
  }
  return s.replace(UNSAFE_VALUE, "");
}

/**
 * A template split once into literals and placeholders.
 *
 * The garland is rebuilt from the same handful of templates on every frame of
 * the open/close spring, so running a regex replace (allocating a match array
 * and a closure) per element per frame was a large part of the repaint cost.
 */
interface CompiledTemplate {
  lits: string[];
  keys: string[];
}

const TEMPLATE_CACHE = new Map<string, CompiledTemplate>();
const PLACEHOLDER = /\{\{(\w+)\}\}/g;

export function clearTemplateCache(): void {
  TEMPLATE_CACHE.clear();
}

function compileTemplate(tpl: string): CompiledTemplate {
  const lits: string[] = [];
  const keys: string[] = [];
  let last = 0;
  PLACEHOLDER.lastIndex = 0;
  let m = PLACEHOLDER.exec(tpl);
  while (m) {
    lits.push(tpl.slice(last, m.index));
    keys.push(m[1]);
    last = m.index + m[0].length;
    m = PLACEHOLDER.exec(tpl);
  }
  lits.push(tpl.slice(last));
  return { lits, keys };
}

function interpolate(tpl: string | undefined, vars: Record<string, string | number>): string {
  if (!tpl) return "";
  let compiled = TEMPLATE_CACHE.get(tpl);
  if (compiled === undefined) {
    if (TEMPLATE_CACHE.size > 160) {
      TEMPLATE_CACHE.clear();
    }
    compiled = compileTemplate(tpl);
    TEMPLATE_CACHE.set(tpl, compiled);
  }
  const { lits, keys } = compiled;
  let out = lits[0];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    out += (key in vars ? safeValue(vars[key]) : "") + lits[i + 1];
  }
  return out;
}

function renderTentacleArms(
  bp: TentaclePerimeterBlueprint,
  W: number,
  H: number,
  c: EngineCorners,
  m: EngineContour,
  uid: string,
  spanStart: number,
  spanLen: number,
  isNotch: boolean,
  topFlush: boolean,
  helpers: PerimeterHelpers,
  motionLite = false
): string {
  const { samplePerimeter } = helpers;
  const specList = isNotch ? bp.notchArms : bp.dockArms;
  const armSvgs: string[] = [];
  const suckerSvgs: string[] = [];

  for (let ai = 0; ai < specList.length; ai++) {
    const spec = specList[ai];
    const start = spanStart + spanLen * (spec.startFrac ?? 0) + (spec.startOffset ?? 0);
    const len = Math.min(spanLen * spec.lenFrac, spec.lenMax);
    const segs = Math.max(motionLite ? 22 : 28, Math.round(len / (motionLite ? 5 : 4)));
    const leftEdge: string[] = [];
    const rightEdge: string[] = [];
    const ridgePts: string[] = [];
    let tipX = 0;
    let tipY = 0;
    let tipNx = 0;
    let tipNy = 1;
    let tipTx = spec.dir;
    let tipTy = 0;

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const d = start + spec.dir * u * len;
      const p = samplePerimeter(d, W, H, c, m);
      const taper = Math.pow(1 - u, bp.taperPow);
      const swell = 1 + bp.swellAmp * Math.sin(u * Math.PI * bp.swellFreq + ai);
      const halfW = Math.max(0.55, spec.baseW * taper * swell);
      const curlLift =
        u > bp.curlThreshold
          ? Math.pow((u - bp.curlThreshold) / (1 - bp.curlThreshold), 1.7) *
            bp.curlHeight *
            (topFlush && p.zone === "top" ? -1 : 1)
          : 0;
      const wave = Math.sin(u * Math.PI * 3 + ai * 1.4) * (bp.waveAmp * (1 - u * 0.5)) + curlLift;
      const cx = p.x + p.nx * wave;
      const cy = p.y + p.ny * wave;
      leftEdge.push(`${fmt(cx + p.nx * halfW)},${fmt(cy + p.ny * halfW)}`);
      rightEdge.unshift(`${fmt(cx - p.nx * halfW)},${fmt(cy - p.ny * halfW)}`);
      ridgePts.push(`${fmt(cx + p.nx * halfW * 0.48)},${fmt(cy + p.ny * halfW * 0.48)}`);

      if (i === segs) {
        tipX = cx;
        tipY = cy;
        tipNx = p.nx;
        tipNy = p.ny;
        tipTx = p.tx * spec.dir;
        tipTy = p.ty * spec.dir;
      }

      if (i >= 2 && i <= segs - 3 && i % 2 === 0) {
        const sScale = 0.32 + 0.78 * taper;
        const rowShift = (i % 4 === 0 ? 1 : -1) * halfW * 0.22;
        const sx = cx - p.nx * (halfW * 0.54) + p.tx * rowShift;
        const sy = cy - p.ny * (halfW * 0.54) + p.ty * rowShift;
        const outAng = (Math.atan2(p.ny, p.nx) * 180) / Math.PI + 180;
        suckerSvgs.push(
          `<g transform="translate(${fmt(sx)},${fmt(sy)}) rotate(${fmt(outAng)}) scale(${fmt(sScale)})">` +
            `<ellipse cx="0" cy="0" rx="${safeValue(bp.suckerRx)}" ry="${safeValue(bp.suckerRy)}" fill="${safeValue(bp.suckerFill)}" stroke="${safeValue(bp.suckerStroke)}" stroke-width="0.45"/>` +
            `<ellipse cx="0" cy="0.12" rx="${(bp.suckerRx * 0.405).toFixed(2)}" ry="${(bp.suckerRy * 0.386).toFixed(2)}" fill="${safeValue(bp.suckerInnerFill)}"/>` +
            `<ellipse cx="-0.55" cy="-0.4" rx="${(bp.suckerRx * 0.18).toFixed(2)}" ry="${(bp.suckerRy * 0.14).toFixed(2)}" fill="${safeValue(bp.suckerHiFill)}"/>` +
            `</g>`
        );
      }
    }

    const sp1x = tipX + tipTx * 7 + tipNx * 3.5 * spec.curl;
    const sp1y = tipY + tipTy * 7 + tipNy * 3.5 * spec.curl;
    const sp2x = tipX + tipTx * 11 - tipNx * 4.5 * spec.curl;
    const sp2y = tipY + tipTy * 11 - tipNy * 4.5 * spec.curl;
    const spEndx = tipX + tipTx * 6.5 - tipNx * 2.2 * spec.curl;
    const spEndy = tipY + tipTy * 6.5 - tipNy * 2.2 * spec.curl;
    const spiralD = `M ${fmt(tipX)},${fmt(tipY)} C ${fmt(sp1x)},${fmt(sp1y)} ${fmt(sp2x)},${fmt(sp2y)} ${fmt(spEndx)},${fmt(spEndy)}`;
    const bodyD = `M ${leftEdge.join(" L ")} L ${rightEdge.join(" L ")} Z`;
    const ridgeD = `M ${ridgePts.join(" L ")}`;

    armSvgs.push(
      `<g>` +
        `<path d="${bodyD}" fill="${safeValue(bp.bodyShadow)}" transform="translate(0,2)"/>` +
        `<path d="${bodyD}" fill="url(#tentGrad${uid})" stroke="${safeValue(bp.bodyStroke)}" stroke-width="0.6"/>` +
        `<path d="${ridgeD}" fill="none" stroke="${safeValue(bp.ridgeStroke)}" stroke-width="1.35" stroke-linecap="round"/>` +
        `<path d="${spiralD}" fill="none" stroke="${safeValue(bp.spiralStroke)}" stroke-width="1.9" stroke-linecap="round"/>` +
        `<path d="${spiralD}" fill="none" stroke="${safeValue(bp.spiralHiStroke)}" stroke-width="0.65" stroke-linecap="round"/>` +
        `</g>`
    );
  }

  const stops = bp.gradientStops
    .map((s) => `<stop offset="${safeValue(s.offset)}" stop-color="${safeValue(s.color)}"/>`)
    .join("");
  const tentDefs =
    `<defs><linearGradient id="tentGrad${uid}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${fmt(H)}">` +
    stops +
    `</linearGradient></defs>`;

  return `<g class="season-perim-vine">${tentDefs}${armSvgs.join("")}${suckerSvgs.join("")}</g>`;
}

function renderVineGarland(
  bp: VineGarlandBlueprint,
  W: number,
  H: number,
  c: EngineCorners,
  m: EngineContour,
  uid: string,
  spanStart: number,
  spanLen: number,
  total: number,
  isNotch: boolean,
  topFlush: boolean,
  openBottom: boolean,
  helpers: PerimeterHelpers,
  motionLite = false
): PerimeterRenderResult {
  const { samplePerimeter, seededNoise, clamp } = helpers;

  const vineClosed = spanLen >= total - 0.5;
  const step = motionLite ? 3.5 : 2.5;
  const segCount = Math.max(motionLite ? 36 : 48, Math.round(spanLen / step));
  const aPts: { x: number; y: number; zone: string }[] = [];
  const bPts: { x: number; y: number }[] = [];
  const cPts: { x: number; y: number }[] = [];
  const third = bp.stem.thirdStrand;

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
    if (third) {
      const offC = topFlush && p.zone === "top" ? third.offTopFlush : 2.6 * Math.sin(d * third.freq + third.phase);
      cPts.push({ x: p.x + p.nx * offC, y: p.y + p.ny * offC });
    }
  }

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
    const dC = third ? pathOf(cPts, g, g.to === cPts.length - 1 ? stemClose : "") : "";
    const layers =
      `<path d="${dA}" fill="none" stroke="${safeValue(bp.stem.shadow)}" stroke-width="${safeValue(bp.stem.widthShadow)}" stroke-linejoin="round"/>` +
      `<path d="${dA}" fill="none" stroke="${safeValue(bp.stem.primary)}" stroke-width="${safeValue(bp.stem.widthPrimary)}" stroke-linejoin="round"/>` +
      `<path d="${dB}" fill="none" stroke="${safeValue(bp.stem.secondary)}" stroke-width="${safeValue(bp.stem.widthSecondary)}" stroke-linejoin="round" opacity="0.95"/>` +
      `<path d="${dB}" fill="none" stroke="${safeValue(bp.stem.highlight)}" stroke-width="${safeValue(bp.stem.widthHighlight)}" stroke-linejoin="round" opacity="${safeValue(bp.stem.highlightOpacity ?? 0.68)}"/>` +
      (third
        ? `<path d="${dC}" fill="none" stroke="${safeValue(third.stroke)}" stroke-width="${safeValue(third.width)}" stroke-linejoin="round" opacity="${safeValue(third.opacity)}"/>` +
          `<path d="${dC}" fill="none" stroke="${safeValue(third.hiStroke)}" stroke-width="${safeValue(third.hiWidth)}" stroke-linejoin="round" opacity="${safeValue(third.hiOpacity)}"/>`
        : "");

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

  const stemsSvg = (stemDefs.length ? `<defs>${stemDefs.join("")}</defs>` : "") + stemChunks.join("");
  const ornaments: string[] = [];
  const animatedOrnaments: string[] = [];
  let ornT = 0;

  const pushOrn = (html: string) => {
    const op = fadeAt(ornT);
    if (op < 0.72) return;
    ornaments.push(op >= 0.995 ? html : `<g opacity="${op.toFixed(3)}">${html}</g>`);
  };
  const pushLight = (html: string) => {
    const op = fadeAt(ornT);
    if (op < 0.72) return;
    animatedOrnaments.push(op >= 0.995 ? html : `<g opacity="${op.toFixed(3)}">${html}</g>`);
  };

  const leafShades = bp.leafPalette.length ? bp.leafPalette : ["#5f7358"];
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
        const base = (bp.spacing.lush ? 0.7 + 0.3 * swell : swell) * head * tail;
        return isCompactSpan ? Math.max((bp.spacing.lush ? 0.82 : 0.62) * head * tail, base) : base;
      }
    : null;

  const evalClusterRule = (
    rule: ClusterRule,
    pick: number,
    idxSeed: number,
    localD: number,
    p: EngineSample,
    outAng: number,
    swingSign: number,
    tilt: number,
    sizeRand: number,
    ornScale: number,
    ox: number,
    oy: number,
    isCornerOrSide: boolean
  ): boolean => {
    if (rule.kind === "bridgeWeb") {
      const spanOff = swingSign * (rule.spanBase + seededNoise(idxSeed, 71) * rule.spanRand);
      const bpos = samplePerimeter(clamp(localD + spanOff, spanStart, spanStart + spanLen), W, H, c, m);
      const inDepth = rule.inDepthBase + seededNoise(idxSeed, 73) * rule.inDepthRand;
      const midX = (p.x + bpos.x) * 0.5 - p.nx * inDepth;
      const midY = (p.y + bpos.y) * 0.5 - p.ny * inDepth;
      const webW = rule.widthBase + seededNoise(idxSeed, 75) * rule.widthRand;
      pushOrn(
        interpolate(bp.templates[rule.mainTemplate], {
          px: fmt(p.x),
          py: fmt(p.y),
          midX: fmt(midX),
          midY: fmt(midY),
          bpX: fmt(bpos.x),
          bpY: fmt(bpos.y),
          webW: fmt(webW + 0.8),
        })
      );
      if (seededNoise(idxSeed, 77) > rule.crossThreshold) {
        const subBp = samplePerimeter(clamp(localD - spanOff * 0.65, spanStart, spanStart + spanLen), W, H, c, m);
        const subMidX = (midX + subBp.x) * 0.5 - p.nx * 1.8;
        const subMidY = (midY + subBp.y) * 0.5 - p.ny * 1.8;
        pushOrn(
          interpolate(bp.templates[rule.crossTemplate], {
            midX: fmt(midX),
            midY: fmt(midY),
            subMidX: fmt(subMidX),
            subMidY: fmt(subMidY),
            subX: fmt(subBp.x),
            subY: fmt(subBp.y),
            midX04: fmt(midX - 0.4),
            midY04: fmt(midY - 0.4),
          })
        );
      }
      if (pick === 0 && seededNoise(idxSeed, 79) > rule.bubbleThreshold) {
        const bx = p.x - p.nx * 0.8;
        const by = p.y - p.ny * 0.8;
        pushOrn(
          interpolate(bp.templates[rule.bubbleTemplate], {
            bx: fmt(bx),
            by: fmt(by),
            ang90: fmt(outAng + 90),
          })
        );
      }
      return true;
    }

    if (rule.kind === "rosetteOrDrip") {
      const skipDrip = (openBottom && p.y >= H - 3) || (topFlush && p.zone === "top");
      if (skipDrip) return true;
      const onFreeEdge = p.zone === (topFlush ? "bottom" : "top");
      if (pick === 0 && (!rule.cornerOrSideOnly || isCornerOrSide) && seededNoise(idxSeed, rule.rosetteSeedOffset) > rule.rosetteThreshold) {
        pushOrn(
          interpolate(bp.templates[rule.rosetteTemplate], {
            x: fmt(ox),
            y: fmt(oy),
            ang: fmt(outAng),
            scale: fmt(sizeRand * 0.82),
            uid,
          })
        );
      } else {
        const dripLen = (4.4 + seededNoise(idxSeed, 87) * 7.6) * (onFreeEdge ? 1.0 : 0.7);
        const neckW = 0.52 + seededNoise(idxSeed, 89) * 0.3;
        const tipR = 1.55 + seededNoise(idxSeed, 91) * 0.95;
        pushOrn(
          interpolate(bp.templates[rule.dripTemplate], {
            x: fmt(ox),
            y: fmt(oy),
            uid,
            nwNeg: fmt(-neckW * 1.25),
            nwPos: fmt(neckW * 1.25),
            nwNeg04: fmt(-neckW * 0.4),
            nwPos04: fmt(neckW * 0.4),
            nwHi: fmt(neckW * 1.1),
            dl: fmt(dripLen),
            dl44: fmt(dripLen * 0.44),
            dl55: fmt(dripLen * 0.55),
            dlSub: fmt(dripLen - tipR * 0.78),
            dlSub9: fmt(dripLen - tipR * 0.9),
            dlAdd62: fmt(dripLen + tipR * 0.62),
            dlAdd02: fmt(dripLen + tipR * 0.02),
            trNeg1: fmt(-tipR),
            trPos1: fmt(tipR),
            trNeg94: fmt(-tipR * 0.94),
            trPos94: fmt(tipR * 0.94),
            trPos86: fmt(tipR * 0.86),
            trPos55: fmt(tipR * 0.55),
            trNeg3: fmt(-tipR * 0.3),
            trPos2: fmt(tipR * 0.2),
            trPos3: fmt(tipR * 0.3),
          })
        );
      }
      return true;
    }

    if (rule.kind === "spray") {
      if (seededNoise(idxSeed, rule.seedOffset) <= rule.threshold) return false;
      const count = rule.minCount + Math.floor(seededNoise(idxSeed, rule.countSeedOffset) * rule.countSpan);
      const len = rule.baseLen + count * rule.stepLen;
      const sc = ornScale * 1.08;
      const twigDeg = outAng + tilt * 0.55;
      let out = interpolate(bp.templates[rule.twigTemplate], {
        x: fmt(ox),
        y: fmt(oy),
        ang: fmt(twigDeg),
        scale: fmt(sc),
        halfLen: fmt(len * 0.5),
        len: fmt(len),
      });
      for (let i = 0; i < count; i++) {
        const t = (i + 1) / (count + 0.55);
        const lx = len * t;
        const ly = -0.75 * Math.sin(t * Math.PI);
        const ss = i % 2 ? 1 : -1;
        const lsc = 0.56 + (i === 0 ? 0.12 : 0);
        out += interpolate(bp.templates[rule.leafTemplate], {
          x: fmt(lx),
          y: fmt(ly - ss * 0.35),
          ang: fmt(ss * (56 + (i % 3) * 7)),
          scalex: fmt(lsc * ss),
          scale: fmt(lsc),
          fill: rule.leafColors[i % rule.leafColors.length] ?? leafShades[0],
        });
      }
      const tipTpl = rule.tipTemplate ? bp.templates[rule.tipTemplate] : undefined;
      if (tipTpl && isDynamicMarkup(tipTpl)) {
        out += `</g>`;
        pushOrn(out);
        const rad = (twigDeg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const localX = len * 0.99 * sc;
        const localY = 0.5 * sc;
        const tipX = ox + localX * cos - localY * sin;
        const tipY = oy + localX * sin + localY * cos;
        const tipR = 1.35 * sc;
        (motionLite ? pushOrn : pushLight)(
          interpolate(tipTpl, {
            x: fmt(tipX),
            y: fmt(tipY),
            scale: fmt(sc),
            scalex: fmt(sc),
            r: fmt(tipR),
            r17: fmt(tipR * 0.17),
            rNeg: fmt(-tipR),
            rNeg17: fmt(-tipR * 0.17),
            r24: fmt(tipR * 0.24),
            uid,
            delay: (seededNoise(idxSeed, 83) * 4).toFixed(2),
          })
        );
      } else {
        if (tipTpl) {
          out += interpolate(tipTpl, {
            x: fmt(len * 0.99),
            y: "0.5",
            r: "1.35",
            r17: "0.23",
            rNeg: "-1.35",
            rNeg17: "-0.23",
            r24: "0.32",
            uid,
            delay: "0",
          });
        }
        out += `</g>`;
        pushOrn(out);
      }
      return true;
    }

    // Standard "template" rule
    if (rule.pickZeroOnly && pick !== 0) return false;
    if (rule.seedOffset !== undefined && rule.threshold !== undefined) {
      const passNoise = seededNoise(idxSeed, rule.seedOffset) > rule.threshold;
      if (rule.pickZeroOrThreshold) {
        if (pick !== 0 && !passNoise) return false;
      } else if (!passNoise) {
        return false;
      }
    }

    const useAlt =
      !!rule.templateAlt &&
      seededNoise(idxSeed, rule.altSeedOffset ?? 61) > (rule.altThreshold ?? 0.5);
    const tplName = useAlt ? rule.templateAlt! : rule.template;
    const baseScale = ornScale * (useAlt && rule.altScaleMult ? rule.altScaleMult : rule.scaleMult ?? 1);
    const ang =
      rule.angMode === "zero"
        ? 0
        : rule.angMode === "outFixed90"
        ? outAng + 90
        : rule.angMode === "outPlusTiltMult"
        ? outAng + tilt * (rule.tiltMult ?? 0.5)
        : rule.angMode === "outMinusTilt"
        ? outAng - tilt * (rule.tiltMult ?? 0.78)
        : rule.angMode === "outSideDir"
        ? outAng + swingSign * (32 + seededNoise(idxSeed, 73) * 18)
        : outAng + tilt;

    const paletteCol = leafShades[idxSeed % leafShades.length];
    const vars: Record<string, string | number> = {
      x: fmt(ox + (rule.pushNormal ? p.nx * rule.pushNormal : 0)),
      y: fmt(oy + (rule.pushNormal ? p.ny * rule.pushNormal : 0)),
      px: fmt(p.x),
      py: fmt(p.y),
      ox: fmt(ox),
      oy: fmt(oy),
      ang: fmt(ang),
      scale: fmt(baseScale),
      scalex: fmt(rule.mirrorSign ? baseScale * swingSign : baseScale),
      fill: paletteCol,
      uid,
      seed: idxSeed,
      gid: `g${uid}-${idxSeed}`,
      delay: (seededNoise(idxSeed, 69) * 3).toFixed(2),
      delay4: (seededNoise(idxSeed, 81) * 4).toFixed(2),
    };
    const mainHtml = interpolate(bp.templates[tplName], vars);
    let staticHtml = "";
    if (motionLite || !isDynamicMarkup(mainHtml)) {
      staticHtml += mainHtml;
    } else {
      pushLight(mainHtml);
    }

    if (rule.children) {
      for (const ch of rule.children) {
        if (
          ch.threshold !== undefined &&
          ch.thresholdSeedOffset !== undefined &&
          seededNoise(idxSeed, ch.thresholdSeedOffset) <= ch.threshold
        ) {
          continue;
        }
        const cx =
          ox +
          (ch.normalPush ? p.nx * ch.normalPush : 0) +
          (ch.tangentPush ? p.tx * swingSign * ch.tangentPush : 0);
        const cy =
          oy +
          (ch.normalPush ? p.ny * ch.normalPush : 0) +
          (ch.tangentPush ? p.ty * swingSign * ch.tangentPush : 0);
        const chScale = ornScale * ch.scaleMult;
        const chAng =
          ch.angMode === "zero"
            ? 0
            : ch.angMode === "mirrorTilt"
            ? outAng - tilt * (ch.tiltMult ?? 0.78)
            : ch.angMode === "outFixed"
            ? outAng + (ch.tiltMult ?? 0)
            : ang;
        const chDelay = (seededNoise(idxSeed, ch.delaySeedOffset ?? 81) * (ch.delayMult ?? 4)).toFixed(2);
        const starR = 1.5 + sizeRand * 0.9;
        const childHtml = interpolate(bp.templates[ch.template], {
          x: fmt(cx),
          y: fmt(cy),
          ang: fmt(chAng),
          scale: fmt(chScale),
          scalex: fmt(chScale * (ch.mirrorOpp ? -swingSign : swingSign)),
          fill: leafShades[(idxSeed + 2) % leafShades.length],
          fillAlt: leafShades[(idxSeed + 3) % leafShades.length],
          uid,
          delay: chDelay,
          r: fmt(starR),
          r17: fmt(starR * 0.17),
          rNeg: fmt(-starR),
          rNeg17: fmt(-starR * 0.17),
          r24: fmt(starR * 0.24),
        });
        if (!motionLite && isDynamicMarkup(childHtml)) {
          pushLight(childHtml);
        } else {
          staticHtml += childHtml;
        }
      }
    }

    if (staticHtml) pushOrn(staticHtml);
    return true;
  };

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

    const clusterSize =
      (bp.spacing.lush ? 2 : 1) + Math.floor(seededNoise(clusterIdx, 13) * 3);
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
      const ornamentKeep = onFreeEdge
        ? bp.ornamentKeep.free
        : onCorner
        ? bp.ornamentKeep.corner
        : bp.ornamentKeep.side;
      if (seededNoise(idxSeed, 71) > ornamentKeep) continue;

      const isCornerOrSide = onCorner || p.zone === "left" || p.zone === "right";
      const outAng = (Math.atan2(p.ny, p.nx) * 180) / Math.PI;
      const swingSign = seededNoise(idxSeed, 19) > 0.5 ? 1 : -1;
      const tilt = swingSign * (18 + seededNoise(idxSeed, 23) * 44);
      const zoneScale = onFreeEdge ? 1 : onCorner ? 0.82 : 0.58;
      const sizeRand = (0.68 + seededNoise(idxSeed, 29) * 0.62) * zoneScale;
      const ornScale = sizeRand * (bp.ornScaleMult ?? 1);
      const pushOut =
        topFlush && p.zone === "top"
          ? 0.45
          : (1.2 + seededNoise(idxSeed, 31) * 2.2) * (onFreeEdge ? 1 : 0.75);
      const ox = p.x + p.nx * pushOut;
      const oy = p.y + p.ny * pushOut;

      for (const rule of bp.clusterRules) {
        if (
          evalClusterRule(
            rule,
            pick,
            idxSeed,
            localD,
            p,
            outAng,
            swingSign,
            tilt,
            sizeRand,
            ornScale,
            ox,
            oy,
            isCornerOrSide
          )
        ) {
          break;
        }
      }
    }

    const step =
      clusterSize * (Number(bp.spacing.clusterWidth) || 0) +
      (Number(bp.spacing.baseGap) || 0) +
      seededNoise(clusterIdx, 61) * Math.max(0, Number(bp.spacing.randGap) || 0);
    cursorD += Number.isFinite(step) ? Math.max(4, step) : 12;
    clusterIdx++;
  }

  // Stem foliage pass
  {
    const safeLeafStep = Math.max(4, Number(bp.spacing.leafStep) || 12);
    const leafCount = Math.min(200, Math.max(3, Math.round(spanLen / safeLeafStep)));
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

      for (const fRule of bp.stemFoliageRules) {
        renderStemFoliage(fRule, li, p, x, y, outAng, side, shade, sc, topFlush, leafShades, uid, pushOrn, helpers);
      }
    }
  }

  // Optional animated / secondary ornament passes (lights, baubles, runners, swags)
  if (bp.animatedPasses) {
    const freeZone = topFlush ? "bottom" : "top";
    for (const pass of bp.animatedPasses) {
      runAnimatedPass(
        pass,
        bp,
        W,
        H,
        c,
        m,
        uid,
        spanStart,
        spanLen,
        isNotch,
        topFlush,
        freeZone,
        (v) => {
          ornT = v;
        },
        pushOrn,
        motionLite ? pushOrn : pushLight,
        helpers
      );
    }
  }

  const defsSvg = bp.defs ? `<defs>${interpolate(bp.defs, { uid, W, H })}</defs>` : "";
  const staticSvg = `<g class="season-perim-vine">${defsSvg}${stemsSvg}${ornaments.join("")}</g>`;
  const safeLightsClass =
    bp.lightsClass && /^[a-zA-Z0-9 _-]+$/.test(bp.lightsClass)
      ? bp.lightsClass
      : "season-perim-dynamic";
  const dynamicSvg = animatedOrnaments.length
    ? `${defsSvg}<g class="${safeLightsClass}">${animatedOrnaments.join("")}</g>`
    : "";

  return { defsSvg, staticSvg, dynamicSvg };
}

function renderStemFoliage(
  rule: StemFoliageRule,
  li: number,
  p: EngineSample,
  x: number,
  y: number,
  outAng: number,
  side: number,
  shade: string,
  sc: number,
  topFlush: boolean,
  leafShades: string[],
  uid: string,
  pushOrn: (h: string) => void,
  helpers: PerimeterHelpers
) {
  const { seededNoise } = helpers;

  if (rule.kind === "dot") {
    if (seededNoise(li, rule.seedOffset) <= rule.threshold) return;
    const r = rule.radiusBase + sc * rule.radiusScaleMult;
    pushOrn(
      interpolate(bpTemplateSafe(rule.template), {
        x: fmt(x),
        y: fmt(y),
        r: fmt(r),
        rx028: fmt(x - r * 0.28),
        ry028: fmt(y - r * 0.28),
        r025: fmt(r * 0.25),
        uid,
      })
    );
    return;
  }

  if (rule.kind === "fiber") {
    if (seededNoise(li, rule.seedOffset) <= rule.threshold) return;
    const span = rule.spanBase + seededNoise(li, 617) * rule.spanRand;
    const depth = rule.depthBase + seededNoise(li, 619) * rule.depthRand;
    const ex = p.x + p.tx * side * span;
    const ey = p.y + p.ty * side * span;
    const mx = (p.x + ex) * 0.5 - p.nx * depth;
    const my = (p.y + ey) * 0.5 - p.ny * depth;
    const d = `M ${fmt(p.x)},${fmt(p.y)} Q ${fmt(mx)},${fmt(my)} ${fmt(ex)},${fmt(ey)}`;
    pushOrn(
      interpolate(rule.template, {
        d,
        w: fmt(rule.widthBase + sc * rule.widthScaleMult),
      })
    );
    return;
  }

  if (rule.kind === "scaledTemplate") {
    if (seededNoise(li, rule.seedOffset) <= rule.threshold) return;
    pushOrn(
      interpolate(rule.template, {
        x: fmt(x),
        y: fmt(y),
        ang: fmt(outAng + side * (rule.angOffsetBase + seededNoise(li, 611) * rule.angOffsetRand)),
        scale: fmt(sc * rule.scaleMult),
        scalex: fmt(sc * rule.scaleMult),
        fill: shade,
        uid,
      })
    );
    return;
  }

  // layeredLeaves
  const lsc = rule.baseScaleMult !== undefined ? rule.baseScaleMult : sc;
  const fsc = rule.baseScaleMult !== undefined ? rule.baseScaleMult * 0.8 + sc * 0.8 : 0.95 + sc * 0.78;
  const activeScale = rule.baseTemplate ? 0.72 + sc * 0.8 : fsc;
  let out = "";
  if (rule.baseTemplate && seededNoise(li, 613) > (rule.baseThreshold ?? 0.55)) {
    const bsc = activeScale * 0.8;
    out += interpolate(rule.baseTemplate, {
      x: fmt(x),
      y: fmt(y),
      ang: fmt(outAng + side * 18),
      scale: fmt(bsc),
      scalex: fmt(bsc * side),
      fill: shade,
      uid,
    });
  }
  for (const lf of rule.leaves) {
    if (lf.skipTopFlush && topFlush && p.zone === "top") continue;
    if (lf.modulo && li % lf.modulo !== 0) continue;
    if (
      lf.threshold !== undefined &&
      lf.thresholdSeed !== undefined &&
      seededNoise(li, lf.thresholdSeed) <= lf.threshold
    ) {
      continue;
    }
    const useSc = (rule.baseTemplate ? activeScale : lsc) * lf.scaleBase + sc * lf.scaleAdd;
    let lx = x;
    let ly = y;
    let lsx = useSc * side;
    let ang = outAng + side * (lf.angOffsetBase + seededNoise(li, lf.angOffsetSeed) * lf.angOffsetRand);
    if (lf.sideMode === "negSide") {
      lsx = -useSc * side;
      ang = outAng - side * (lf.angOffsetBase + seededNoise(li, lf.angOffsetSeed) * lf.angOffsetRand);
    } else if (lf.sideMode === "inwardNegSide") {
      const depth = (lf.inwardDepthBase ?? 1.6) + seededNoise(li, 633) * (lf.inwardDepthRand ?? 1.6);
      lx = p.x - p.nx * depth;
      ly = p.y - p.ny * depth;
      lsx = -useSc * side;
      ang = outAng + 180 + side * (lf.angOffsetBase + seededNoise(li, lf.angOffsetSeed) * lf.angOffsetRand);
    } else if (lf.sideMode === "outwardSide") {
      lx = x + p.nx * (lf.outwardNormal ?? 4.2);
      ly = y + p.ny * (lf.outwardNormal ?? 4.2);
    }
    out += interpolate(lf.template, {
      x: fmt(lx),
      y: fmt(ly),
      ang: fmt(ang),
      scale: fmt(useSc),
      scalex: fmt(lsx),
      fill: leafShades[(li + lf.shadeOffset) % leafShades.length],
      uid,
    });
  }
  if (out) pushOrn(out);
}

function bpTemplateSafe(t: string): string {
  return t;
}

function runAnimatedPass(
  pass: AnimatedPass,
  bp: VineGarlandBlueprint,
  W: number,
  H: number,
  c: EngineCorners,
  m: EngineContour,
  uid: string,
  spanStart: number,
  spanLen: number,
  isNotch: boolean,
  topFlush: boolean,
  freeZone: string,
  setOrnT: (v: number) => void,
  pushOrn: (h: string) => void,
  pushLight: (h: string) => void,
  helpers: PerimeterHelpers
) {
  const { samplePerimeter, seededNoise, clamp } = helpers;
  const emit = pass.kind === "scatterLights" || pass.kind === "hangingBaubles"
    ? pass.inLightsGroup || isDynamicMarkup(bp.templates[pass.template]) || (pass.templateAlt ? isDynamicMarkup(bp.templates[pass.templateAlt]) : false)
      ? pushLight
      : pushOrn
    : pushOrn;

  if (pass.kind === "scatterLights") {
    const count = clamp(Math.round(spanLen / pass.countDiv), pass.minCount, pass.maxCount);
    for (let i = 0; i < count; i++) {
      const t = (i + 0.1 + seededNoise(i, pass.seedBase) * 0.8) / count;
      setOrnT(t);
      const p = samplePerimeter(spanStart + t * spanLen, W, H, c, m);
      if (p.zone !== freeZone && (p.zone !== "corner" || pass.template === "blossomHover")) continue;
      const rawOff = pass.dropBase + seededNoise(i, pass.seedBase + 2) * pass.dropRand;
      const off = pass.template === "blossomHover" ? Math.min(rawOff, 1.5) : rawOff;
      const sc = pass.scaleBase + seededNoise(i, pass.seedBase + 6) * pass.scaleRand;
      const dy = pass.dropJitterY ? (seededNoise(i, pass.seedBase + 10) - 0.5) * pass.dropJitterY : 0;
      const alt =
        !!pass.templateAlt &&
        pass.altThreshold !== undefined &&
        seededNoise(i, pass.altSeedOffset ?? pass.seedBase + 3) > pass.altThreshold;
      const tplKey = alt ? pass.templateAlt! : pass.template;
      emit(
        interpolate(bp.templates[tplKey], {
          x: fmt(p.x + p.nx * off),
          y: fmt(p.y + p.ny * off + dy),
          scale: fmt(sc),
          scalex: fmt(sc),
          r: fmt(sc),
          r17: fmt(sc * 0.17),
          rNeg: fmt(-sc),
          rNeg17: fmt(-sc * 0.17),
          r24: fmt(sc * 0.24),
          uid,
          delay: (seededNoise(i, pass.seedBase + 10) * pass.delayMult).toFixed(2),
        })
      );
    }
    return;
  }

  if (pass.kind === "hangingBaubles") {
    const count = clamp(Math.round(spanLen / pass.countDiv), pass.minCount, pass.maxCount);
    const maxDrop = topFlush ? pass.dropTopFlushMax : Math.max(pass.dropMin, H * pass.dropRatio);
    for (let i = 0; i < count; i++) {
      const t = (i + 0.35 + seededNoise(i, pass.seedBase) * 0.3) / count;
      setOrnT(t);
      const p = samplePerimeter(spanStart + t * spanLen, W, H, c, m);
      if (p.zone !== freeZone) continue;
      const drop = pass.dropBase + seededNoise(i, pass.seedBase + 2) * maxDrop;
      const sc = pass.scaleBase + seededNoise(i, pass.seedBase + 6) * pass.scaleRand;
      const gold = !!pass.templateAlt && seededNoise(i, pass.seedBase + 8) > pass.goldThreshold;
      emit(
        interpolate(bp.templates[gold ? pass.templateAlt! : pass.template], {
          x: fmt(p.x + p.nx * 1.3),
          y: fmt(p.y + p.ny * 1.3),
          drop: fmt(drop),
          scale: fmt(sc),
          uid,
          delay: (seededNoise(i, pass.seedBase + 10) * pass.delayMult).toFixed(2),
        })
      );
    }
    return;
  }

  if (pass.kind === "runners") {
    for (let i = 0; i < pass.positions.length; i++) {
      const t = pass.positions[i];
      setOrnT(t);
      const s = samplePerimeter(spanStart + t * spanLen, W, H, c, m);
      if (s.zone !== freeZone && s.zone !== "corner") continue;
      const len = clamp(H * pass.lenRatio, pass.lenMin, pass.lenMax) + seededNoise(i, 747) * pass.lenRand;
      const side = i === 0 ? 1 : -1;
      const sx = -s.nx;
      const sy = -s.ny;
      const ax = s.x + s.nx * 1.1;
      const ay = s.y + s.ny * 1.1;
      const ex = ax + sx * len + s.tx * side * len * 0.62;
      const ey = ay + sy * len + s.ty * side * len * 0.62;
      const cx = ax + sx * len * 0.42 + s.tx * side * len * 0.06;
      const cy = ay + sy * len * 0.42 + s.ty * side * len * 0.06;
      const d = `M ${fmt(ax)},${fmt(ay)} Q ${fmt(cx)},${fmt(cy)} ${fmt(ex)},${fmt(ey)}`;
      const at = (u: number) => {
        const mv = 1 - u;
        return {
          x: mv * mv * ax + 2 * mv * u * cx + u * u * ex,
          y: mv * mv * ay + 2 * mv * u * cy + u * u * ey,
          dx: 2 * mv * (cx - ax) + 2 * u * (ex - cx),
          dy: 2 * mv * (cy - ay) + 2 * u * (ey - cy),
        };
      };
      let out = interpolate(bp.templates[pass.stemTemplate], { d });
      for (let j = 0; j < pass.leafStops.length; j++) {
        const q = at(pass.leafStops[j]);
        const ang = (Math.atan2(q.dy, q.dx) * 180) / Math.PI + (j % 2 ? 26 : -24);
        const lsc = 0.82 - j * 0.06;
        const mirror = j % 2 ? -1 : 1;
        out += interpolate(bp.templates[pass.leafTemplate], {
          x: fmt(q.x),
          y: fmt(q.y),
          ang: fmt(ang),
          scale: fmt(lsc),
          scalex: fmt(lsc * mirror),
          fill: j === 1 || j === 3 ? pass.leafColorA : pass.leafColorB,
          uid,
        });
      }
      const tip = at(1);
      const tl = Math.hypot(tip.dx, tip.dy) || 1;
      const ux = tip.dx / tl;
      const uy = tip.dy / tl;
      const hx = tip.x + ux * 4 + -uy * 2.4 * side;
      const hy = tip.y + uy * 4 + ux * 2.4 * side;
      const hd = `M ${fmt(tip.x)},${fmt(tip.y)} Q ${fmt(hx)},${fmt(hy)} ${fmt(tip.x + ux * 5.6 - uy * 0.9 * side)},${fmt(tip.y + uy * 5.6 + ux * 0.9 * side)}`;
      out += interpolate(bp.templates[pass.hookTemplate], { d: hd });
      out += interpolate(bp.templates[pass.tipTemplate], {
        x: fmt(tip.x + ux * 2.2),
        y: fmt(tip.y + uy * 2.2),
        scale: fmt(pass.tipScale),
        uid,
      });
      pushOrn(out);
    }
    return;
  }

  if (pass.kind === "swags") {
    const spans =
      spanLen < 260 ? pass.spansCompact : isNotch ? pass.spansNotch : pass.spansDock;
    for (const [t1, t2] of spans) {
      setOrnT((t1 + t2) / 2);
      const a = samplePerimeter(spanStart + t1 * spanLen, W, H, c, m);
      const b = samplePerimeter(spanStart + t2 * spanLen, W, H, c, m);
      const midZone = samplePerimeter(spanStart + ((t1 + t2) / 2) * spanLen, W, H, c, m).zone;
      if (midZone !== freeZone) continue;

      const drop = topFlush
        ? clamp(H * pass.dropTopFlushRatio, pass.dropTopFlushMin, pass.dropTopFlushMax)
        : clamp(H * pass.dropDockRatio, pass.dropDockMin, pass.dropDockMax);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const nx = (a.nx + b.nx) / 2;
      const ny = (a.ny + b.ny) / 2;
      const cx = mx + nx * drop * 2;
      const cy = my + ny * drop * 2;
      const d = `M ${fmt(a.x)},${fmt(a.y)} Q ${fmt(cx)},${fmt(cy)} ${fmt(b.x)},${fmt(b.y)}`;
      const at = (u: number) => {
        const mv = 1 - u;
        return {
          x: mv * mv * a.x + 2 * mv * u * cx + u * u * b.x,
          y: mv * mv * a.y + 2 * mv * u * cy + u * u * b.y,
          dx: 2 * mv * (cx - a.x) + 2 * u * (b.x - cx),
          dy: 2 * mv * (cy - a.y) + 2 * u * (b.y - cy),
        };
      };

      let out = interpolate(bp.templates[pass.stemTemplate], { d });
      const chord = Math.hypot(b.x - a.x, b.y - a.y);
      const stepDiv = pass.leafStepDiv;
      const leafN = Math.max(pass.leafMin, Math.min(pass.leafMax, Math.round(chord / stepDiv)));
      const outSign = Math.sign(a.ny + b.ny) || 1;

      for (let i = 0; i < leafN; i++) {
        const u = (i + 0.5) / leafN;
        const q = at(u);
        const sideSign = i % 2 ? 1 : -1;
        if (pass.leafAlternatingMode === "singleSide") {
          const ang = (Math.atan2(q.dy, q.dx) * 180) / Math.PI + sideSign * (56 + (i % 3) * 9);
          const lsc = 0.52 + (i % 4) * 0.05;
          out += interpolate(bp.templates[pass.leafTemplate], {
            x: fmt(q.x),
            y: fmt(q.y),
            ang: fmt(ang),
            scale: fmt(lsc),
            scalex: fmt(lsc * sideSign),
            fill: pass.leafColors[i % pass.leafColors.length] ?? "#1f6334",
            uid,
          });
        } else {
          const dl = Math.hypot(q.dx, q.dy) || 1;
          let nx2 = -q.dy / dl;
          let ny2 = q.dx / dl;
          if (Math.sign(ny2) !== outSign && Math.abs(ny2) > 0.2) {
            nx2 = -nx2;
            ny2 = -ny2;
          }
          const baseAng = (Math.atan2(ny2, nx2) * 180) / Math.PI;
          const lsc = 1.02 + (i % 3) * 0.06;
          out += interpolate(bp.templates[pass.leafTemplate], {
            x: fmt(q.x + nx2 * 1.7),
            y: fmt(q.y + ny2 * 1.7),
            ang: fmt(baseAng + sideSign * 34),
            scale: fmt(lsc),
            scalex: fmt(lsc * sideSign),
            fill: pass.leafColors[i % pass.leafColors.length] ?? "#5f7358",
            uid,
          });
          const isc = pass.innerLeafScale ?? 0.8;
          out += interpolate(bp.templates[pass.leafTemplate], {
            x: fmt(q.x - nx2 * 1.2),
            y: fmt(q.y - ny2 * 1.2),
            ang: fmt(baseAng + 180 + sideSign * 30),
            scale: fmt(isc),
            scalex: fmt(isc * -sideSign),
            fill: pass.innerLeafColor ?? "#4f6349",
            uid,
          });
        }
      }

      if (pass.endAccentTemplate) {
        const na = (Math.atan2(ny, nx) * 180) / Math.PI;
        out += interpolate(bp.templates[pass.endAccentTemplate], {
          x: fmt(a.x),
          y: fmt(a.y),
          ang: fmt(na - 40),
          scale: "0.8",
          scalex: "0.8",
          uid,
        });
        out += interpolate(bp.templates[pass.endAccentTemplate], {
          x: fmt(b.x),
          y: fmt(b.y),
          ang: fmt(na + 40),
          scale: "0.8",
          scalex: "-0.8",
          uid,
        });
      }
      if (pass.endClusterTemplate) {
        out += interpolate(bp.templates[pass.endClusterTemplate], {
          x: fmt(a.x),
          y: fmt(a.y + 2.4),
          scale: "0.62",
          uid,
        });
        out += interpolate(bp.templates[pass.endClusterTemplate], {
          x: fmt(b.x),
          y: fmt(b.y + 2.4),
          scale: "0.55",
          uid,
        });
      }

      const low = at(0.5);
      const lowHtml = interpolate(bp.templates[pass.lowPointTemplate], {
        x: fmt(low.x),
        y: fmt(low.y + (pass.lowPointInLightsGroup ? 0 : outSign * 6)),
        drop: "2.6",
        scale: "0.82",
        uid,
        delay: "1.60",
        r: "2.4",
        r17: "0.41",
        rNeg: "-2.4",
        rNeg17: "-0.41",
        r24: "0.58",
      });
      if (pass.lowPointInLightsGroup) {
        pushOrn(out);
        pushLight(lowHtml);
      } else {
        out += lowHtml;
        pushOrn(out);
      }
    }
  }
}

export function renderPerimeterLayersFromBlueprint(
  bp: PerimeterBlueprint,
  W: number,
  H: number,
  c: EngineCorners,
  m: EngineContour,
  uid: string,
  helpers: PerimeterHelpers,
  motionLite = false
): PerimeterRenderResult {
  if (W < 24 || H < 18) return { defsSvg: "", staticSvg: "", dynamicSvg: "" };
  const total = helpers.perimeterLength(W, H, c, m);
  if (total < 40) return { defsSvg: "", staticSvg: "", dynamicSvg: "" };

  const { closed, edge, openBottom } = m;
  const topFlush = edge === "bottom" && !closed;
  const isNotch = !closed && !openBottom;
  const [spanStart, spanLen] = isNotch
    ? helpers.naturalVineSpan(W, H, c, m)
    : helpers.vineSpan(W, H, c, m);

  if (bp.mode === "tentacleArms") {
    return {
      defsSvg: "",
      staticSvg: renderTentacleArms(bp, W, H, c, m, uid, spanStart, spanLen, isNotch, topFlush, helpers, motionLite),
      dynamicSvg: "",
    };
  }
  return renderVineGarland(bp, W, H, c, m, uid, spanStart, spanLen, total, isNotch, topFlush, openBottom, helpers, motionLite);
}

export function renderPerimeterFromBlueprint(
  bp: PerimeterBlueprint,
  W: number,
  H: number,
  c: EngineCorners,
  m: EngineContour,
  uid: string,
  helpers: PerimeterHelpers
): string {
  const res = renderPerimeterLayersFromBlueprint(bp, W, H, c, m, uid, helpers);
  if (!res.dynamicSvg) return res.staticSvg;
  const dynNoDefs = res.defsSvg ? res.dynamicSvg.replace(res.defsSvg, "") : res.dynamicSvg;
  return `${res.staticSvg}${dynNoDefs}`;
}
