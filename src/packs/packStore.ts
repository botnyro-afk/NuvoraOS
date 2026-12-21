import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { sanitizePackCss, sanitizeSvgMarkup } from "./sanitize";
import type {
  AnimatedPass,
  ClusterRule,
  NuvoraOSPackV1,
  StemFoliageRule,
  VineGarlandBlueprint,
} from "./types";

const packs = new Map<string, NuvoraOSPackV1>();
const installedIds = new Set<string>();
const inFlight = new Map<string, Promise<void>>();
const vineFilterCache = new Map<string, string>();
const listeners = new Set<() => void>();
let snapshotVersion = 0;
let initialized = false;
let packsLoaded = false;
let activeStylePackId: string | null = null;
let petsRequested = false;
let lastSyncError: string | null = null;

const SAFE_DROP_SHADOW_RE = /^(?:drop-shadow\([0-9a-zA-Z.,%\s#()-]+\)\s*)+$/;

function extractVineFilter(css: string | undefined): string {
  if (!css) return "";
  const m = css.match(/\.season-perim-vine\s*\{[^}]*filter\s*:\s*([^;}"']+)/i);
  const raw = m?.[1]?.trim() ?? "";
  return raw && SAFE_DROP_SHADOW_RE.test(raw) ? raw : "";
}

export function getPackVineFilter(id: string | null | undefined): string {
  if (!id) return "";
  const cached = vineFilterCache.get(id);
  if (cached !== undefined) return cached;
  const pack = packs.get(id);
  if (!pack) return "";
  const extracted = extractVineFilter(pack.css);
  vineFilterCache.set(id, extracted);
  return extracted;
}

function notify() {
  snapshotVersion += 1;
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* ignore unmounted subscribers */
    }
  }
}

function syncStyleElement(id: string, css: string | undefined) {
  if (typeof document === "undefined") return;
  const selector = `style[data-nuvoraos-pack="${id}"]`;
  const existing = document.head.querySelector<HTMLStyleElement>(selector);
  const safeCss = sanitizePackCss(css ?? "").trim();
  if (!safeCss) {
    existing?.remove();
    return;
  }
  const el = existing ?? document.createElement("style");
  el.setAttribute("data-nuvoraos-pack", id);
  if (el.textContent !== safeCss) {
    el.textContent = safeCss;
  }
  if (!existing) {
    document.head.appendChild(el);
  }
}

function removeInactiveStyles(keepId: string | null) {
  if (typeof document === "undefined") return;
  const nodes = document.head.querySelectorAll<HTMLStyleElement>("style[data-nuvoraos-pack]");
  for (const node of Array.from(nodes)) {
    const pid = node.getAttribute("data-nuvoraos-pack");
    if (!pid || pid !== keepId) {
      node.remove();
    }
  }
}

const activePackRefCounts = new Map<string, number>();

/**
 * Mounts the active/previewed pack stylesheet into `<head>`, ref-counted per
 * packId so unmounting one SeasonLayer does not strip styles from another.
 */
export function activatePackStyle(packId: string | null | undefined, prevPackId?: string | null): void {
  if (prevPackId && prevPackId !== packId) {
    const prevCount = activePackRefCounts.get(prevPackId) ?? 0;
    if (prevCount <= 1) activePackRefCounts.delete(prevPackId);
    else activePackRefCounts.set(prevPackId, prevCount - 1);
  }
  if (packId) {
    activePackRefCounts.set(packId, (activePackRefCounts.get(packId) ?? 0) + 1);
  }
  activeStylePackId = packId ?? null;
  if (packId) {
    if (installedIds.has(packId) && !packs.has(packId)) {
      void ensurePackLoaded(packId);
    }
  }
  if (activeStylePackId) {
    const nextId = packs.has(activeStylePackId) ? activeStylePackId : null;
    removeInactiveStyles(nextId);
    if (nextId) {
      const pack = packs.get(nextId);
      if (pack?.css) {
        syncStyleElement(nextId, pack.css);
      } else {
        removeInactiveStyles(null);
      }
    }
  } else if (activePackRefCounts.size === 0) {
    removeInactiveStyles(null);
  }
}

function sanitizeStemFoliageRules(rules: StemFoliageRule[]): StemFoliageRule[] {
  return rules.map((rule) => {
    if (rule.kind === "layeredLeaves") {
      return {
        ...rule,
        baseTemplate: rule.baseTemplate ? sanitizeSvgMarkup(rule.baseTemplate) : undefined,
        leaves: rule.leaves.map((leaf) => ({
          ...leaf,
          template: sanitizeSvgMarkup(leaf.template),
        })),
      };
    }
    return {
      ...rule,
      template: sanitizeSvgMarkup(rule.template),
    };
  });
}

function sanitizeClusterRule(rule: ClusterRule): ClusterRule {
  if (rule.kind === "template") {
    return {
      ...rule,
      template: sanitizeSvgMarkup(rule.template),
      templateAlt: rule.templateAlt ? sanitizeSvgMarkup(rule.templateAlt) : undefined,
      children: rule.children?.map((child) => ({
        ...child,
        template: sanitizeSvgMarkup(child.template),
      })),
    };
  }
  if (rule.kind === "spray") {
    return {
      ...rule,
      twigTemplate: sanitizeSvgMarkup(rule.twigTemplate),
      leafTemplate: sanitizeSvgMarkup(rule.leafTemplate),
      tipTemplate: rule.tipTemplate ? sanitizeSvgMarkup(rule.tipTemplate) : undefined,
    };
  }
  if (rule.kind === "bridgeWeb") {
    return {
      ...rule,
      mainTemplate: sanitizeSvgMarkup(rule.mainTemplate),
      crossTemplate: sanitizeSvgMarkup(rule.crossTemplate),
      bubbleTemplate: sanitizeSvgMarkup(rule.bubbleTemplate),
    };
  }
  return {
    ...rule,
    rosetteTemplate: sanitizeSvgMarkup(rule.rosetteTemplate),
    dripTemplate: sanitizeSvgMarkup(rule.dripTemplate),
  };
}

function sanitizeAnimatedPasses(passes: AnimatedPass[] | undefined): AnimatedPass[] | undefined {
  if (!passes) return undefined;
  return passes.map((pass) => {
    if (pass.kind === "runners") {
      return {
        ...pass,
        stemTemplate: sanitizeSvgMarkup(pass.stemTemplate),
        hookTemplate: sanitizeSvgMarkup(pass.hookTemplate),
        leafTemplate: sanitizeSvgMarkup(pass.leafTemplate),
        tipTemplate: sanitizeSvgMarkup(pass.tipTemplate),
      };
    }
    if (pass.kind === "swags") {
      return {
        ...pass,
        stemTemplate: sanitizeSvgMarkup(pass.stemTemplate),
        leafTemplate: sanitizeSvgMarkup(pass.leafTemplate),
        endAccentTemplate: pass.endAccentTemplate ? sanitizeSvgMarkup(pass.endAccentTemplate) : undefined,
        endClusterTemplate: pass.endClusterTemplate ? sanitizeSvgMarkup(pass.endClusterTemplate) : undefined,
        lowPointTemplate: sanitizeSvgMarkup(pass.lowPointTemplate),
      };
    }
    return {
      ...pass,
      template: sanitizeSvgMarkup(pass.template),
      templateAlt: pass.templateAlt ? sanitizeSvgMarkup(pass.templateAlt) : undefined,
    };
  });
}

function sanitizePack(raw: NuvoraOSPackV1): NuvoraOSPackV1 {
  const clean: NuvoraOSPackV1 = {
    ...raw,
    css: raw.css ? sanitizePackCss(raw.css) : undefined,
    petSvg: raw.petSvg ? sanitizeSvgMarkup(raw.petSvg) : undefined,
  };
  if (raw.pets) {
    const cleanPets: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw.pets)) {
      cleanPets[k] = sanitizeSvgMarkup(v);
    }
    clean.pets = cleanPets;
  }
  if (raw.perimeter && raw.perimeter.mode === "vineGarland") {
    const bp: VineGarlandBlueprint = raw.perimeter;
    const templates: Record<string, string> = {};
    for (const [k, v] of Object.entries(bp.templates)) {
      templates[k] = sanitizeSvgMarkup(v);
    }
    clean.perimeter = {
      ...bp,
      defs: bp.defs ? sanitizeSvgMarkup(bp.defs) : undefined,
      lightsClass: bp.lightsClass && /^[a-zA-Z0-9 _-]+$/.test(bp.lightsClass) ? bp.lightsClass : "season-perim-dynamic",
      templates,
      stemFoliageRules: sanitizeStemFoliageRules(bp.stemFoliageRules),
      clusterRules: bp.clusterRules.map(sanitizeClusterRule),
      animatedPasses: sanitizeAnimatedPasses(bp.animatedPasses),
    };
  } else if (raw.perimeter && raw.perimeter.mode === "tentacleArms") {
    const cleanToken = (v: unknown) =>
      typeof v === "string" ? v.replace(/["'<>\\]/g, "") : "";
    const bp = raw.perimeter;
    clean.perimeter = {
      ...bp,
      bodyShadow: cleanToken(bp.bodyShadow),
      bodyStroke: cleanToken(bp.bodyStroke),
      ridgeStroke: cleanToken(bp.ridgeStroke),
      spiralStroke: cleanToken(bp.spiralStroke),
      spiralHiStroke: cleanToken(bp.spiralHiStroke),
      suckerFill: cleanToken(bp.suckerFill),
      suckerStroke: cleanToken(bp.suckerStroke),
      suckerInnerFill: cleanToken(bp.suckerInnerFill),
      suckerHiFill: cleanToken(bp.suckerHiFill),
      gradientStops: Array.isArray(bp.gradientStops)
        ? bp.gradientStops.map((s) => ({
            offset: cleanToken(s.offset),
            color: cleanToken(s.color),
          }))
        : [],
    };
  }
  return clean;
}

let reloadChain: Promise<void> = Promise.resolve();

async function readAndStorePack(id: string): Promise<boolean> {
  try {
    const text = await invoke<string>("pack_read", { id });
    const parsed = JSON.parse(text) as NuvoraOSPackV1;
    if (!parsed || parsed.format !== "nuvoraospack-v1" || parsed.id !== id) return false;
    const clean = sanitizePack(parsed);
    packs.set(id, clean);
    vineFilterCache.set(id, extractVineFilter(clean.css));
    return true;
  } catch {
    return false;
  }
}

export function ensurePackLoaded(id: string | null | undefined): Promise<void> {
  if (!id || packs.has(id) || !installedIds.has(id)) return Promise.resolve();
  const existing = inFlight.get(id);
  if (existing) return existing;
  const p = readAndStorePack(id)
    .then((ok) => {
      if (!ok) return;
      if (activeStylePackId === id) {
        activatePackStyle(activeStylePackId);
      }
      notify();
    })
    .finally(() => {
      inFlight.delete(id);
    });
  inFlight.set(id, p);
  return p;
}

async function reloadInstalledPacksOnce(): Promise<void> {
  try {
    const ids = await invoke<string[]>("pack_list_installed");
    installedIds.clear();
    for (const id of ids) {
      installedIds.add(id);
    }

    for (const existingId of Array.from(packs.keys())) {
      if (!installedIds.has(existingId)) {
        packs.delete(existingId);
        vineFilterCache.delete(existingId);
      }
    }

    const needed: string[] = [];
    if (activeStylePackId && installedIds.has(activeStylePackId)) {
      needed.push(activeStylePackId);
    }
    if (petsRequested && installedIds.has("pets") && !needed.includes("pets")) {
      needed.push("pets");
    }
    if (needed.length > 0) {
      await Promise.all(needed.map((id) => readAndStorePack(id)));
    }

    activatePackStyle(activeStylePackId);
    packsLoaded = true;
    notify();
  } catch {
    /* non-Tauri browser preview harness: no packs backend */
    packsLoaded = true;
    notify();
  }
}

/**
 * Reloads are serialized: an older, empty read racing a just-finished pack
 * download must not resolve last and wipe the packs that were just installed.
 */
export function reloadInstalledPacks(): Promise<void> {
  const next = reloadChain.then(reloadInstalledPacksOnce, reloadInstalledPacksOnce);
  reloadChain = next.catch(() => {});
  return next;
}

export function initPackStore(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  void reloadInstalledPacks();
  listen("packs-updated", () => {
    void reloadInstalledPacks();
  }).catch(() => {});
}

initPackStore();

export function arePacksLoaded(): boolean {
  return packsLoaded;
}

export function useInstalledPacks(): number {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => snapshotVersion,
    () => snapshotVersion
  );
}

export function getLoadedPack(id: string | null | undefined): NuvoraOSPackV1 | undefined {
  if (!id) return undefined;
  if (id === "pets") petsRequested = true;
  const cached = packs.get(id);
  if (cached) return cached;
  if (installedIds.has(id)) {
    void ensurePackLoaded(id);
  }
  return undefined;
}

export function hasLoadedPack(id: string | null | undefined): boolean {
  return !!id && (installedIds.has(id) || packs.has(id));
}

export function listLoadedPackIds(): string[] {
  return Array.from(new Set([...installedIds, ...packs.keys()])).sort();
}

/** Last pack download error, so the UI can explain why a theme is blank. */
export function getPackSyncError(): string | null {
  return lastSyncError;
}

function setPackSyncError(error: string | null) {
  if (lastSyncError === error) return;
  lastSyncError = error;
  notify();
}

export async function syncPacksForKey(
  serverUrl: string,
  key: string,
  activationId: string,
  packIds: string[]
): Promise<boolean> {
  if (!serverUrl || !key || packIds.length === 0) return false;
  try {
    await invoke<string[]>("pack_sync_from_server", {
      serverUrl,
      key,
      activationId,
      packIds,
    });
    setPackSyncError(null);
    await reloadInstalledPacks();
    return true;
  } catch (error) {
    const message = typeof error === "string" ? error : String((error as Error)?.message ?? error ?? "pack_sync_failed");
    console.warn("[nuvoraos] pack sync failed:", message);
    setPackSyncError(message);
    return false;
  }
}
