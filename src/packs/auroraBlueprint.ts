import type { VineGarlandBlueprint } from "./types";

/**
 * Rich polar northern-lights blueprint for the free "aurora" theme, matching
 * the multi-layered craft of Christmas & Arcane (luminous multi-strand ribbon
 * stem, crystalline frost fronds, 6-point ice crystals, twinkling polar stars,
 * swaying faceted prisms, tendrils and draped light swags).
 */
export const AURORA_BLUEPRINT: VineGarlandBlueprint = {
  mode: "vineGarland",
  defs:
    `<linearGradient id="auRibbon{{uid}}" x1="0%" y1="0%" x2="100%" y2="100%">` +
      `<stop offset="0%" stop-color="#a7f3d0"/>` +
      `<stop offset="48%" stop-color="#38bdf8"/>` +
      `<stop offset="100%" stop-color="#a78bfa"/>` +
    `</linearGradient>` +
    `<linearGradient id="auCrystal{{uid}}" x1="20%" y1="0%" x2="80%" y2="100%">` +
      `<stop offset="0%" stop-color="#ffffff"/>` +
      `<stop offset="42%" stop-color="#a7f3d0"/>` +
      `<stop offset="100%" stop-color="#38bdf8"/>` +
    `</linearGradient>` +
    `<radialGradient id="auMintGlow{{uid}}" cx="50%" cy="50%" r="50%">` +
      `<stop offset="0%" stop-color="#ccfbf1" stop-opacity="0.56"/>` +
      `<stop offset="46%" stop-color="#2ee6a6" stop-opacity="0.22"/>` +
      `<stop offset="100%" stop-color="#0ea5e9" stop-opacity="0"/>` +
    `</radialGradient>` +
    `<radialGradient id="auVioletGlow{{uid}}" cx="50%" cy="50%" r="50%">` +
      `<stop offset="0%" stop-color="#f5f3ff" stop-opacity="0.52"/>` +
      `<stop offset="46%" stop-color="#a78bfa" stop-opacity="0.22"/>` +
      `<stop offset="100%" stop-color="#6366f1" stop-opacity="0"/>` +
    `</radialGradient>` +
    `<radialGradient id="auStarCore{{uid}}" cx="36%" cy="30%" r="78%">` +
      `<stop offset="0%" stop-color="#ffffff"/>` +
      `<stop offset="48%" stop-color="#bae6fd"/>` +
      `<stop offset="100%" stop-color="#38bdf8"/>` +
    `</radialGradient>`,
  lightsClass: "aurora-lights",
  stem: {
    primary: "#0a3642",
    secondary: "#1fd1b5",
    highlight: "#c6fff4",
    shadow: "rgba(4,14,28,0.62)",
    widthPrimary: 2.2,
    widthSecondary: 1.5,
    widthHighlight: 0.65,
    widthShadow: 5.0,
    highlightOpacity: 0.78,
    thirdStrand: {
      freq: 0.085,
      phase: 1.4,
      offTopFlush: 0.4,
      stroke: "#818cf8",
      width: 0.85,
      opacity: 0.86,
      hiStroke: "#e9d5ff",
      hiWidth: 0.3,
      hiOpacity: 0.56,
    },
  },
  leafPalette: ["#2ee6a6", "#38bdf8", "#818cf8", "#5eead4", "#a78bfa"],
  leafEdge: "rgba(12,48,68,0.6)",
  leafVein: "rgba(224,252,255,0.75)",
  spacing: {
    baseGap: 11,
    randGap: 14,
    clusterWidth: 6.5,
    leafStep: 11,
    lush: true,
  },
  ornamentKeep: {
    free: 1,
    corner: 0.88,
    side: 0.68,
  },
  templates: {
    frostFrond:
      `<g transform="translate({{x}},{{y}}) rotate({{ang}}) scale({{scalex}},{{scale}})">` +
        `<path d="M0,0 C2.0,-2.0 5.8,-1.8 9.0,0 C5.8,1.8 2.0,2.0 0,0 Z" fill="{{fill}}" fill-opacity="0.78" stroke="rgba(167,243,208,0.62)" stroke-width="0.36" stroke-linejoin="round"/>` +
        `<path d="M0.6,0 L8.2,0 M2.4,0 L4.2,-1.05 M2.4,0 L4.2,1.05 M4.9,0 L6.4,-0.72 M4.9,0 L6.4,0.72" stroke="rgba(236,254,255,0.78)" stroke-width="0.3" fill="none" stroke-linecap="round"/>` +
        `<path d="M1.1,-0.65 C3.4,-1.35 5.9,-1.15 7.9,-0.25" stroke="rgba(255,255,255,0.48)" stroke-width="0.32" fill="none" stroke-linecap="round"/>` +
      `</g>`,
    auroraWisp:
      `<g transform="translate({{x}},{{y}}) rotate({{ang}}) scale({{scalex}},{{scale}})">` +
        `<path d="M-1.5,0 C1.8,-4.2 6.6,-4.4 10.6,-1.1 C7.4,1.1 3.0,0.8 -1.5,0 Z" fill="url(#auRibbon{{uid}})" opacity="0.42"/>` +
        `<path d="M0,0 C2.6,-2.7 6.4,-2.8 9.2,-0.7" fill="none" stroke="#e0f2fe" stroke-width="0.6" stroke-linecap="round" opacity="0.82"/>` +
        `<circle cx="6.4" cy="-1.9" r="0.75" fill="#ffffff" opacity="0.92"/>` +
      `</g>`,
    iceCrystal:
      `<g transform="translate({{x}},{{y}}) scale({{scale}})">` +
        `<path d="M0,-4.4 L0.85,-1.2 L3.8,-2.2 L1.45,0 L3.8,2.2 L0.85,1.2 L0,4.4 L-0.85,1.2 L-3.8,2.2 L-1.45,0 L-3.8,-2.2 L-0.85,-1.2 Z" fill="url(#auCrystal{{uid}})" stroke="rgba(255,255,255,0.86)" stroke-width="0.3" stroke-linejoin="round"/>` +
        `<circle cx="0" cy="0" r="1.0" fill="#ffffff" opacity="0.95"/>` +
      `</g>`,
    polarStar:
      `<g class="aurora-twinkle" style="animation-delay:-{{delay}}s" transform="translate({{x}},{{y}})">` +
        `<path d="M0,{{rNeg}} Q {{r17}},{{rNeg17}} {{r}},0 Q {{r17}},{{r17}} 0,{{r}} Q {{rNeg17}},{{r17}} {{rNeg}},0 Q {{rNeg17}},{{rNeg17}} 0,{{rNeg}} Z" fill="#e0fbfc"/>` +
        `<circle cx="0" cy="0" r="{{r24}}" fill="#ffffff"/>` +
      `</g>`,
    starStatic:
      `<g transform="translate({{x}},{{y}})">` +
        `<path d="M0,{{rNeg}} Q {{r17}},{{rNeg17}} {{r}},0 Q {{r17}},{{r17}} 0,{{r}} Q {{rNeg17}},{{r17}} {{rNeg}},0 Q {{rNeg17}},{{rNeg17}} 0,{{rNeg}} Z" fill="#ccfbf1"/>` +
        `<circle cx="0" cy="0" r="{{r24}}" fill="#ffffff"/>` +
      `</g>`,
    twigOpen:
      `<g transform="translate({{x}},{{y}}) rotate({{ang}}) scale({{scale}})">` +
        `<path d="M0,0 Q {{halfLen}},-0.9 {{len}},0.5" fill="none" stroke="#38bdf8" stroke-width="0.48" stroke-linecap="round" opacity="0.82"/>`,
    auroraOrbMint:
      `<g transform="translate({{x}},{{y}}) scale({{scale}})">` +
        `<circle class="aurora-twinkle" style="animation-delay:-{{delay}}s" cx="0" cy="0" r="8.2" fill="url(#auMintGlow{{uid}})"/>` +
        `<circle cx="0" cy="0" r="1.2" fill="url(#auStarCore{{uid}})" stroke="#ccfbf1" stroke-width="0.28"/>` +
        `<circle cx="-0.3" cy="-0.35" r="0.38" fill="#ffffff"/>` +
      `</g>`,
    auroraOrbViolet:
      `<g transform="translate({{x}},{{y}}) scale({{scale}})">` +
        `<circle class="aurora-twinkle" style="animation-delay:-{{delay}}s" cx="0" cy="0" r="8.2" fill="url(#auVioletGlow{{uid}})"/>` +
        `<circle cx="0" cy="0" r="1.15" fill="#ddd6fe" stroke="#f5f3ff" stroke-width="0.28"/>` +
        `<circle cx="-0.3" cy="-0.35" r="0.35" fill="#ffffff"/>` +
      `</g>`,
    prismDropMint:
      `<g transform="translate({{x}},{{y}})">` +
        `<path d="M0,0 L0,{{drop}}" stroke="rgba(167,243,208,0.6)" stroke-width="0.42"/>` +
        `<g transform="translate(0,{{drop}})">` +
          `<g class="aurora-sway" style="animation-delay:-{{delay}}s">` +
            `<g transform="scale({{scale}})">` +
              `<circle cx="0" cy="1.2" r="9.0" fill="url(#auMintGlow{{uid}})"/>` +
              `<polygon points="0,-3.8 2.5,0 0,4.5 -2.5,0" fill="url(#auCrystal{{uid}})" stroke="rgba(255,255,255,0.85)" stroke-width="0.3" stroke-linejoin="round"/>` +
              `<path d="M0,-3.6 L0,4.2 M-2.2,0 L2.2,0" stroke="rgba(255,255,255,0.58)" stroke-width="0.26"/>` +
            `</g>` +
          `</g>` +
        `</g>` +
      `</g>`,
    prismDropViolet:
      `<g transform="translate({{x}},{{y}})">` +
        `<path d="M0,0 L0,{{drop}}" stroke="rgba(196,181,253,0.6)" stroke-width="0.42"/>` +
        `<g transform="translate(0,{{drop}})">` +
          `<g class="aurora-sway" style="animation-delay:-{{delay}}s">` +
            `<g transform="scale({{scale}})">` +
              `<circle cx="0" cy="1.2" r="9.0" fill="url(#auVioletGlow{{uid}})"/>` +
              `<polygon points="0,-3.8 2.5,0 0,4.5 -2.5,0" fill="url(#auRibbon{{uid}})" stroke="rgba(245,243,255,0.85)" stroke-width="0.3" stroke-linejoin="round"/>` +
              `<path d="M0,-3.6 L0,4.2 M-2.2,0 L2.2,0" stroke="rgba(255,255,255,0.55)" stroke-width="0.26"/>` +
            `</g>` +
          `</g>` +
        `</g>` +
      `</g>`,
    runnerStem:
      `<path d="{{d}}" fill="none" stroke="#0f766e" stroke-width="1.05" stroke-linecap="round"/>` +
      `<path d="{{d}}" fill="none" stroke="#99f6e4" stroke-width="0.36" stroke-linecap="round" opacity="0.65"/>`,
    runnerHook:
      `<path d="{{d}}" fill="none" stroke="#818cf8" stroke-width="0.62" stroke-linecap="round"/>`,
    swagStem:
      `<path d="{{d}}" fill="none" stroke="#14b8a6" stroke-width="0.95" stroke-linecap="round" opacity="0.9"/>` +
      `<path d="{{d}}" fill="none" stroke="#e0f2fe" stroke-width="0.34" stroke-linecap="round" opacity="0.62"/>`,
  },
  clusterRules: [
    {
      kind: "template",
      pickZeroOnly: true,
      seedOffset: 67,
      threshold: 0.68,
      template: "iceCrystal",
      angMode: "zero",
      scaleMult: 0.9,
      children: [
        {
          template: "frostFrond",
          offsetMode: "same",
          scaleMult: 0.82,
          angMode: "outTilt",
          tiltMult: 1.12,
        },
        {
          template: "polarStar",
          offsetMode: "normal",
          normalPush: 4.6,
          scaleMult: 0.95,
          angMode: "zero",
          delaySeedOffset: 81,
          delayMult: 4,
        },
      ],
    },
    {
      kind: "spray",
      seedOffset: 73,
      threshold: 0.56,
      minCount: 3,
      countSpan: 3,
      countSeedOffset: 77,
      baseLen: 5.3,
      stepLen: 1.5,
      twigTemplate: "twigOpen",
      leafTemplate: "frostFrond",
      leafColors: ["#2ee6a6", "#38bdf8", "#818cf8", "#5eead4"],
      tipTemplate: "starStatic",
    },
    {
      kind: "template",
      seedOffset: 61,
      threshold: 0.48,
      template: "auroraWisp",
      angMode: "outPlusTiltMult",
      tiltMult: 0.35,
      scaleMult: 0.96,
      mirrorSign: true,
      children: [
        {
          template: "polarStar",
          offsetMode: "normal",
          normalPush: 4.5,
          scaleMult: 0.9,
          angMode: "zero",
          delaySeedOffset: 81,
          delayMult: 4,
        },
      ],
    },
    {
      kind: "template",
      template: "frostFrond",
      angMode: "outTilt",
      scaleMult: 1.0,
      mirrorSign: true,
      children: [
        {
          template: "frostFrond",
          offsetMode: "same",
          scaleMult: 0.78,
          angMode: "mirrorTilt",
          tiltMult: 0.76,
          mirrorOpp: true,
        },
        {
          template: "polarStar",
          offsetMode: "normal",
          normalPush: 5.0,
          scaleMult: 0.95,
          angMode: "zero",
          delaySeedOffset: 81,
          delayMult: 4,
        },
      ],
    },
  ],
  stemFoliageRules: [
    {
      kind: "layeredLeaves",
      baseTemplate:
        `<g transform="translate({{x}},{{y}}) rotate({{ang}}) scale({{scalex}},{{scale}})">` +
          `<path d="M-1.5,0 C1.8,-4.2 6.6,-4.4 10.6,-1.1 C7.4,1.1 3.0,0.8 -1.5,0 Z" fill="url(#auRibbon{{uid}})" opacity="0.38"/>` +
          `<path d="M0,0 C2.6,-2.7 6.4,-2.8 9.2,-0.7" fill="none" stroke="#e0f2fe" stroke-width="0.55" stroke-linecap="round" opacity="0.78"/>` +
        `</g>`,
      baseThreshold: 0.54,
      leaves: [
        {
          template:
            `<g transform="translate({{x}},{{y}}) rotate({{ang}}) scale({{scalex}},{{scale}})">` +
              `<path d="M0,0 C2.0,-2.0 5.8,-1.8 9.0,0 C5.8,1.8 2.0,2.0 0,0 Z" fill="{{fill}}" fill-opacity="0.78" stroke="rgba(167,243,208,0.62)" stroke-width="0.36" stroke-linejoin="round"/>` +
              `<path d="M0.6,0 L8.2,0 M2.4,0 L4.2,-1.05 M2.4,0 L4.2,1.05 M4.9,0 L6.4,-0.72 M4.9,0 L6.4,0.72" stroke="rgba(236,254,255,0.78)" stroke-width="0.3" fill="none" stroke-linecap="round"/>` +
            `</g>`,
          sideMode: "side",
          angOffsetBase: 40,
          angOffsetRand: 22,
          angOffsetSeed: 611,
          scaleBase: 0.94,
          scaleAdd: 0,
          shadeOffset: 0,
        },
        {
          template:
            `<g transform="translate({{x}},{{y}}) rotate({{ang}}) scale({{scalex}},{{scale}})">` +
              `<path d="M0,0 C2.0,-2.0 5.8,-1.8 9.0,0 C5.8,1.8 2.0,2.0 0,0 Z" fill="{{fill}}" fill-opacity="0.78" stroke="rgba(167,243,208,0.62)" stroke-width="0.36" stroke-linejoin="round"/>` +
              `<path d="M0.6,0 L8.2,0 M2.4,0 L4.2,-1.05 M2.4,0 L4.2,1.05" stroke="rgba(236,254,255,0.75)" stroke-width="0.28" fill="none" stroke-linecap="round"/>` +
            `</g>`,
          sideMode: "negSide",
          angOffsetBase: 30,
          angOffsetRand: 18,
          angOffsetSeed: 617,
          scaleBase: 0.76,
          scaleAdd: 0,
          shadeOffset: 2,
          threshold: 0.4,
          thresholdSeed: 619,
        },
        {
          template:
            `<g transform="translate({{x}},{{y}}) rotate({{ang}}) scale({{scalex}},{{scale}})">` +
              `<path d="M0,0 C2.0,-2.0 5.8,-1.8 9.0,0 C5.8,1.8 2.0,2.0 0,0 Z" fill="{{fill}}" fill-opacity="0.72" stroke="rgba(196,181,253,0.58)" stroke-width="0.36" stroke-linejoin="round"/>` +
              `<path d="M0.6,0 L8.0,0" stroke="rgba(245,243,255,0.72)" stroke-width="0.28" fill="none" stroke-linecap="round"/>` +
            `</g>`,
          sideMode: "inwardNegSide",
          angOffsetBase: 18,
          angOffsetRand: 22,
          angOffsetSeed: 637,
          scaleBase: 0.74,
          scaleAdd: 0,
          shadeOffset: 3,
          threshold: 0.36,
          thresholdSeed: 631,
          skipTopFlush: true,
          inwardDepthBase: 2.0,
          inwardDepthRand: 1.6,
        },
      ],
    },
  ],
  animatedPasses: [
    {
      kind: "scatterLights",
      inLightsGroup: true,
      countDiv: 40,
      minCount: 5,
      maxCount: 34,
      dropBase: 1.5,
      dropRand: 2.8,
      scaleBase: 0.68,
      scaleRand: 0.45,
      altThreshold: 0.52,
      altSeedOffset: 703,
      delayMult: 4.5,
      seedBase: 701,
      template: "auroraOrbMint",
      templateAlt: "auroraOrbViolet",
    },
    {
      kind: "hangingBaubles",
      inLightsGroup: true,
      countDiv: 180,
      minCount: 1,
      maxCount: 7,
      dropBase: 4,
      dropTopFlushMax: 22,
      dropRatio: 0.3,
      dropMin: 9,
      scaleBase: 0.7,
      scaleRand: 0.3,
      goldThreshold: 0.52,
      delayMult: 5,
      seedBase: 721,
      template: "prismDropMint",
      templateAlt: "prismDropViolet",
    },
    {
      kind: "runners",
      positions: [0.045, 0.955],
      lenRatio: 0.26,
      lenMin: 8,
      lenMax: 20,
      lenRand: 4,
      stemTemplate: "runnerStem",
      hookTemplate: "runnerHook",
      leafTemplate: "frostFrond",
      leafStops: [0.16, 0.34, 0.52, 0.7, 0.87],
      leafColorA: "#2ee6a6",
      leafColorB: "#818cf8",
      tipTemplate: "iceCrystal",
      tipScale: 0.6,
    },
    {
      kind: "swags",
      spansCompact: [[0.3, 0.66]],
      spansNotch: [[0.13, 0.42], [0.58, 0.87]],
      spansDock: [[0.04, 0.2], [0.8, 0.96]],
      dropTopFlushRatio: 0.42,
      dropTopFlushMin: 14,
      dropTopFlushMax: 28,
      dropDockRatio: 0.24,
      dropDockMin: 8,
      dropDockMax: 15,
      stemTemplate: "swagStem",
      leafStepDiv: 8,
      leafMin: 8,
      leafMax: 18,
      leafTemplate: "frostFrond",
      leafAlternatingMode: "doubleSide",
      leafColors: ["#2ee6a6", "#38bdf8", "#5eead4"],
      innerLeafScale: 0.76,
      innerLeafColor: "#818cf8",
      endAccentTemplate: "auroraWisp",
      endClusterTemplate: "iceCrystal",
      lowPointTemplate: "prismDropMint",
      lowPointInLightsGroup: true,
    },
  ],
};
