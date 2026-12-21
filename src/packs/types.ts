export interface PackBehaviorConfig {
  isVine?: boolean;
  heapable?: boolean;
  pileKind?: "leaf" | "petal" | "marble" | "dust";
  scatteredKind?: "snow" | "leaf" | "petal" | "spark" | "dust" | "ink" | "wine" | "droplet" | "shard" | "ember" | "glow";
  lanternSelector?: string;
  petMode?: "roam" | "flyer" | "hopper" | "crawler" | "webdrop";
  pokeMood?: "alert" | "happy" | "webdrop" | "curled";
  petSpeed?: number;
  petFlip?: boolean;
  petDisabled?: boolean;
  tumbleweed?: boolean;
}

export interface TentacleArmSpec {
  startFrac?: number;
  startOffset?: number;
  lenFrac: number;
  lenMax: number;
  dir: 1 | -1;
  baseW: number;
  curl: 1 | -1;
}

export interface TentaclePerimeterBlueprint {
  mode: "tentacleArms";
  notchArms: TentacleArmSpec[];
  dockArms: TentacleArmSpec[];
  taperPow: number;
  swellAmp: number;
  swellFreq: number;
  waveAmp: number;
  curlThreshold: number;
  curlHeight: number;
  gradientStops: Array<{ offset: string; color: string }>;
  bodyShadow: string;
  bodyStroke: string;
  ridgeStroke: string;
  spiralStroke: string;
  spiralHiStroke: string;
  suckerRx: number;
  suckerRy: number;
  suckerFill: string;
  suckerStroke: string;
  suckerInnerFill: string;
  suckerHiFill: string;
}

export interface StemSpec {
  primary: string;
  secondary: string;
  highlight: string;
  shadow: string;
  widthPrimary: number;
  widthSecondary: number;
  widthHighlight: number;
  widthShadow: number;
  highlightOpacity?: number;
  thirdStrand?: {
    freq: number;
    phase: number;
    offTopFlush: number;
    stroke: string;
    width: number;
    opacity: number;
    hiStroke: string;
    hiWidth: number;
    hiOpacity: number;
  };
}

export interface ClusterTemplateRule {
  kind: "template";
  seedOffset?: number;
  threshold?: number;
  pickZeroOnly?: boolean;
  pickZeroOrThreshold?: boolean;
  /** Optional modulo pick selector: runs when `idxSeed % mod === rem`. */
  pickCondition?: "always" | "pickZeroAndThreshold" | "pickZeroOrThreshold" | "fallback";
  template: string;
  templateAlt?: string;
  altThreshold?: number;
  altSeedOffset?: number;
  angMode: "outTilt" | "outPlusTiltMult" | "outFixed90" | "zero" | "outSideDir" | "outMinusTilt";
  tiltMult?: number;
  pushNormal?: number;
  scaleMult?: number;
  altScaleMult?: number;
  mirrorSign?: boolean;
  children?: Array<{
    template: string;
    offsetMode: "normal" | "tangent" | "same";
    normalPush?: number;
    tangentPush?: number;
    scaleMult: number;
    angMode: "zero" | "same" | "mirrorTilt" | "outTilt" | "outFixed";
    tiltMult?: number;
    mirrorOpp?: boolean;
    thresholdSeedOffset?: number;
    threshold?: number;
    delaySeedOffset?: number;
    delayMult?: number;
  }>;
}

export interface ClusterSprayRule {
  kind: "spray";
  seedOffset: number;
  threshold: number;
  minCount: number;
  countSpan: number;
  countSeedOffset: number;
  baseLen: number;
  stepLen: number;
  twigTemplate: string;
  leafTemplate: string;
  leafColors: string[];
  tipTemplate?: string;
}

export interface ClusterBridgeWebRule {
  kind: "bridgeWeb";
  spanBase: number;
  spanRand: number;
  inDepthBase: number;
  inDepthRand: number;
  widthBase: number;
  widthRand: number;
  mainTemplate: string;
  crossThreshold: number;
  crossTemplate: string;
  bubbleThreshold: number;
  bubbleTemplate: string;
}

export interface ClusterRosetteOrDripRule {
  kind: "rosetteOrDrip";
  rosetteSeedOffset: number;
  rosetteThreshold: number;
  cornerOrSideOnly: boolean;
  rosetteTemplate: string;
  dripTemplate: string;
}

export type ClusterRule =
  | ClusterTemplateRule
  | ClusterSprayRule
  | ClusterBridgeWebRule
  | ClusterRosetteOrDripRule;

export interface StemFoliageLeafSpec {
  template: string;
  sideMode: "side" | "negSide" | "inwardNegSide" | "outwardSide";
  angOffsetBase: number;
  angOffsetRand: number;
  angOffsetSeed: number;
  scaleBase: number;
  scaleAdd: number;
  shadeOffset: number;
  threshold?: number;
  thresholdSeed?: number;
  skipTopFlush?: boolean;
  inwardDepthBase?: number;
  inwardDepthRand?: number;
  outwardNormal?: number;
  modulo?: number;
}

export type StemFoliageRule =
  | {
      kind: "dot";
      threshold: number;
      seedOffset: number;
      template: string;
      radiusBase: number;
      radiusScaleMult: number;
    }
  | {
      kind: "fiber";
      threshold: number;
      seedOffset: number;
      spanBase: number;
      spanRand: number;
      depthBase: number;
      depthRand: number;
      widthBase: number;
      widthScaleMult: number;
      template: string;
    }
  | {
      kind: "scaledTemplate";
      threshold: number;
      seedOffset: number;
      template: string;
      scaleMult: number;
      angOffsetBase: number;
      angOffsetRand: number;
    }
  | {
      kind: "layeredLeaves";
      baseTemplate?: string;
      baseThreshold?: number;
      baseScaleMult?: number;
      leaves: StemFoliageLeafSpec[];
    };

export type AnimatedPass =
  | {
      kind: "scatterLights";
      inLightsGroup: boolean;
      countDiv: number;
      minCount: number;
      maxCount: number;
      dropBase: number;
      dropRand: number;
      dropJitterY?: number;
      scaleBase: number;
      scaleRand: number;
      altThreshold?: number;
      altSeedOffset?: number;
      delayMult: number;
      seedBase: number;
      template: string;
      templateAlt?: string;
    }
  | {
      kind: "hangingBaubles";
      inLightsGroup: boolean;
      countDiv: number;
      minCount: number;
      maxCount: number;
      dropBase: number;
      dropTopFlushMax: number;
      dropRatio: number;
      dropMin: number;
      scaleBase: number;
      scaleRand: number;
      goldThreshold: number;
      delayMult: number;
      seedBase: number;
      template: string;
      templateAlt?: string;
    }
  | {
      kind: "runners";
      positions: number[];
      lenRatio: number;
      lenMin: number;
      lenMax: number;
      lenRand: number;
      stemTemplate: string;
      hookTemplate: string;
      leafTemplate: string;
      leafStops: number[];
      leafColorA: string;
      leafColorB: string;
      tipTemplate: string;
      tipScale: number;
    }
  | {
      kind: "swags";
      spansCompact: [number, number][];
      spansNotch: [number, number][];
      spansDock: [number, number][];
      dropTopFlushRatio: number;
      dropTopFlushMin: number;
      dropTopFlushMax: number;
      dropDockRatio: number;
      dropDockMin: number;
      dropDockMax: number;
      stemTemplate: string;
      leafStepDiv: number;
      leafMin: number;
      leafMax: number;
      leafTemplate: string;
      leafAlternatingMode: "singleSide" | "doubleSide";
      leafColors: string[];
      innerLeafScale?: number;
      innerLeafColor?: string;
      endAccentTemplate?: string;
      endClusterTemplate?: string;
      lowPointTemplate: string;
      lowPointInLightsGroup: boolean;
    };

export interface VineGarlandBlueprint {
  mode: "vineGarland";
  defs?: string;
  lightsClass?: string;
  stem: StemSpec;
  leafPalette: string[];
  leafEdge: string;
  leafVein: string;
  spacing: {
    baseGap: number;
    randGap: number;
    clusterWidth: number;
    leafStep: number;
    lush?: boolean;
  };
  ornamentKeep: {
    free: number;
    corner: number;
    side: number;
  };
  ornScaleMult?: number;
  templates: Record<string, string>;
  clusterRules: ClusterRule[];
  stemFoliageRules: StemFoliageRule[];
  animatedPasses?: AnimatedPass[];
}

export type PerimeterBlueprint = TentaclePerimeterBlueprint | VineGarlandBlueprint;

export interface NuvoraOSPackV1 {
  format: "nuvoraospack-v1";
  id: string;
  version: number;
  kind: "theme" | "pets";
  css?: string;
  petSvg?: string;
  pets?: Record<string, string>;
  behavior?: PackBehaviorConfig;
  perimeter?: PerimeterBlueprint;
}
