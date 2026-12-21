import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import type { SeasonEffect } from "../season";
import {
  POLAR_ORG_ID,
  PREMIUM_THEMES,
  getPackServerUrl,
  isPremiumTheme,
  productForBenefit,
  type StoreProduct,
} from "./catalog";
import { hasLoadedPack, reloadInstalledPacks, syncPacksForKey } from "../packs/packStore";

/**
 * Where the build before licence activation kept its records. It is only read
 * once, to migrate real keys: a migrated record has no activation id, so it
 * still has to be confirmed by Polar before it grants anything.
 */
export const LEGACY_LICENSES_KEY = "nuvoraos-polar-licenses";

/** Prevents a double-click from burning two activation slots on Polar. */
let activationLock = false;

export interface StoredLicense {
  key: string;
  benefitId: string;
  productId: string;
  status: string;
  checkedAt: number;
  expiresAt: string | null;
  /** Polar activation id. A record without one never grants access. */
  activationId: string;
  /** Device label Polar shows in the customer portal. */
  label?: string;
}

export interface Entitlements {
  themes: SeasonEffect[];
  allAccess: boolean;
  pets: boolean;
  audioReactive: boolean;
  checkedAt: number;
}

export interface ActivationResult {
  product: StoreProduct;
  license: StoredLicense;
}

interface PolarActivation {
  id?: string;
  label?: string;
  license_key?: PolarLicenseKey;
  activation?: { id?: string; label?: string };
}

interface PolarLicenseKey {
  benefit_id?: string;
  status?: string;
  expires_at?: string | null;
}

const EMPTY: Entitlements = { themes: [], allAccess: false, pets: false, audioReactive: false, checkedAt: 0 };

function parseList(raw: string | null | undefined): StoredLicense[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is StoredLicense => {
      if (!item || typeof item !== "object") return false;
      const value = item as Partial<StoredLicense>;
      return typeof value.key === "string" && value.key.length > 0;
    });
  } catch {
    return [];
  }
}

function isGranted(status: unknown): boolean {
  const normalized = typeof status === "string" ? status.toLowerCase() : "";
  return !normalized || normalized === "granted" || normalized === "active" || normalized === "valid";
}

/** A record whose Polar `expires_at` has passed no longer unlocks anything. */
function isExpired(license: StoredLicense, now = Date.now()): boolean {
  if (!license.expiresAt) return false;
  const at = Date.parse(license.expiresAt);
  return Number.isFinite(at) && at <= now;
}

/**
 * Builds the entitlement set from the verified records. A record only counts
 * when it carries a Polar activation id, so writing a benefit id into local
 * storage (or into the licence file) can no longer unlock anything.
 */
function compute(list: StoredLicense[]): Entitlements {
  const themes = new Set<SeasonEffect>();
  let allAccess = false;
  let pets = false;
  let audioReactive = false;
  let checkedAt = 0;
  for (const license of list) {
    if (!license.activationId || !isGranted(license.status) || isExpired(license)) continue;
    const product = productForBenefit(license.benefitId);
    if (!product) continue;
    if (product.allAccess) {
      allAccess = true;
      audioReactive = true;
      for (const theme of product.themes) themes.add(theme);
    } else {
      for (const theme of product.themes) themes.add(theme);
    }
    if (product.includesPets) pets = true;
    if (product.includesAudioReactive) audioReactive = true;
    checkedAt = Math.max(checkedAt, license.checkedAt);
  }
  return { themes: Array.from(themes), allAccess, pets, audioReactive, checkedAt };
}

let rawLicenses: StoredLicense[] = [];
let snapshot: Entitlements = EMPTY;
let loadStarted = false;
let loaded = false;
const listeners = new Set<() => void>();

function notify() {
  snapshot = compute(rawLicenses);
  for (const listener of listeners) listener();
}

async function persist(list: StoredLicense[]) {
  rawLicenses = list;
  notify();
  try {
    await invoke("licenses_save", { data: JSON.stringify(list) });
  } catch {
    // Without a Tauri host (a plain `vite` preview) there is nowhere to save.
  }
  // The old store must not keep a usable copy around.
  try {
    localStorage.removeItem(LEGACY_LICENSES_KEY);
  } catch {
    /* storage may be unavailable */
  }
  void emit("nuvoraos-license-changed").catch(() => {});
}

/**
 * Loads the verified records from the OS keychain. The previous build kept
 * them in localStorage; those are picked up once and re-checked with Polar, so
 * a real key survives the upgrade and a hand-written one does not.
 */
export async function loadLicenses(): Promise<void> {
  if (loadStarted) return;
  loadStarted = true;
  let list: StoredLicense[] = [];
  try {
    try {
      list = parseList(await invoke<string | null>("licenses_load"));
    } catch {
      list = [];
    }
    if (list.length === 0) {
      try {
        const legacy = parseList(localStorage.getItem(LEGACY_LICENSES_KEY));
        if (legacy.length > 0) list = legacy;
      } catch {
        /* ignore */
      }
    }
    rawLicenses = list;
    notify();
    if (list.length > 0) void refreshLicenses();
  } finally {
    loaded = true;
  }
}

void loadLicenses();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Another NuvoraOS window (dock, notch, settings) may have activated a key.
listen("nuvoraos-license-changed", () => {
  void (async () => {
    try {
      const stored = parseList(await invoke<string | null>("licenses_load"));
      if (stored.length === 0 && rawLicenses.length === 0) return;
      rawLicenses = stored;
      notify();
      // A key activated in another window (or a reinstall that restored the
      // keychain) must also repair packs that are not on disk yet.
      void ensurePacksSynced();
    } catch {
      /* offline or no keychain: keep the current view */
    }
  })();
}).catch(() => {});

function getSnapshot() {
  return snapshot;
}

export function useEntitlements(): Entitlements {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function getEntitlements(): Entitlements {
  return snapshot;
}

function packIdsForProduct(product: StoreProduct): string[] {
  if (product.allAccess) return [...PREMIUM_THEMES, "pets"];
  const ids: string[] = [...product.themes];
  if (product.includesPets) ids.push("pets");
  return ids;
}

const packSyncJobs = new Map<string, Promise<boolean>>();
/** Backoff for pack downloads after a failure (network down at login, 5xx, ...). */
const PACK_SYNC_RETRY_MS = [5_000, 15_000, 45_000, 120_000, 300_000];
let packRetryTimer: ReturnType<typeof setTimeout> | null = null;
let packRetryAttempt = 0;

function resetPackRetry() {
  if (packRetryTimer !== null) {
    clearTimeout(packRetryTimer);
    packRetryTimer = null;
  }
  packRetryAttempt = 0;
}

function schedulePackRetry() {
  if (typeof window === "undefined" || packRetryTimer !== null) return;
  if (packRetryAttempt >= PACK_SYNC_RETRY_MS.length) return;
  const delay = PACK_SYNC_RETRY_MS[packRetryAttempt];
  packRetryAttempt += 1;
  packRetryTimer = setTimeout(() => {
    packRetryTimer = null;
    void ensurePacksSynced();
  }, delay);
}

function requestPackSync(serverUrl: string, license: StoredLicense, packIds: string[]): Promise<boolean> {
  const ids = Array.from(new Set(packIds)).sort();
  const jobKey = `${license.activationId}:${ids.join(",")}`;
  const running = packSyncJobs.get(jobKey);
  if (running) return running;
  const job = syncPacksForKey(serverUrl, license.key, license.activationId, ids)
    .catch(() => false)
    .finally(() => {
      if (packSyncJobs.get(jobKey) === job) packSyncJobs.delete(jobKey);
    });
  packSyncJobs.set(jobKey, job);
  return job;
}

export interface PackSyncOptions {
  /** Re-download every pack even when it is already loaded. */
  force?: boolean;
  /** Restrict the repair to these pack ids (for example the theme just picked). */
  ids?: string[];
  /** Clear the backoff counter, used by explicit Retry buttons. */
  immediate?: boolean;
}

/**
 * Downloads every entitled pack that is missing on disk and retries failures
 * with a backoff. Packs used to be synced fire-and-forget only from
 * `refreshLicenses`: a start made before the network was ready (or any
 * transient error) left a licensed premium theme with no .nuvoraospack, so
 * `SeasonLayer` painted nothing and no error was ever shown.
 */
export async function ensurePacksSynced(options: PackSyncOptions = {}): Promise<boolean> {
  if (options.immediate) resetPackRetry();
  const serverUrl = getPackServerUrl();
  if (!serverUrl) return false;
  try {
    await reloadInstalledPacks();
  } catch {
    /* browser preview: no pack backend */
  }
  const eligible = rawLicenses.filter(
    (license) => !!license.activationId && isGranted(license.status) && !isExpired(license)
  );
  if (eligible.length === 0) {
    resetPackRetry();
    return true;
  }
  const jobs: Promise<boolean>[] = [];
  for (const license of eligible) {
    const product = productForBenefit(license.benefitId);
    if (!product) continue;
    let ids = packIdsForProduct(product);
    if (options.ids) ids = ids.filter((id) => options.ids!.includes(id));
    const target = options.force ? ids : ids.filter((id) => !hasLoadedPack(id));
    if (target.length === 0) continue;
    jobs.push(requestPackSync(serverUrl, license, target));
  }
  if (jobs.length === 0) {
    resetPackRetry();
    return true;
  }
  const results = await Promise.all(jobs);
  // The backend returns Ok when at least one pack of a batch downloaded, so a
  // boolean result alone is not enough: check whether any entitled pack is
  // still missing and keep retrying until the set is complete.
  const stillMissing = eligible.some((license) => {
    const product = productForBenefit(license.benefitId);
    return !!product && packIdsForProduct(product).some((id) => !hasLoadedPack(id));
  });
  const ok = results.every(Boolean) && !stillMissing;
  if (ok) resetPackRetry();
  else schedulePackRetry();
  return ok;
}

/** Re-check missing packs right away; used by the "retry download" buttons. */
export function retryPacksNow(): Promise<boolean> {
  return ensurePacksSynced({ immediate: true });
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    void ensurePacksSynced({ immediate: true });
  });
}

export function areLicensesLoaded(): boolean {
  return loaded;
}

/**
 * A dev build has no licence (the keychain on a build machine is empty), which
 * would lock every paid theme out of the picker and make theme work impossible
 * to check on the real surface. Release builds never see this: Vite replaces
 * `import.meta.env.DEV` with `false`, so the branch is dropped at build time.
 */
export const DEV_UNLOCK = import.meta.env.DEV;

export function entitlementHasTheme(
  entitlements: Entitlements,
  season: string | null | undefined,
): boolean {
  if (!season || season === "auto" || season === "off") return true;
  if (!isPremiumTheme(season)) return true;
  if (DEV_UNLOCK) return true;
  return entitlements.allAccess || entitlements.themes.includes(season);
}

export function entitlementHasAudioReactive(entitlements: Entitlements): boolean {
  if (DEV_UNLOCK) return true;
  return entitlements.allAccess || entitlements.audioReactive;
}

function unwrapLicenseKey(result: PolarActivation | PolarLicenseKey): PolarLicenseKey {
  const wrapped = result as PolarActivation;
  if (wrapped.license_key) return wrapped.license_key;
  return result as PolarLicenseKey;
}

function licenseFromPolar(
  key: string,
  result: PolarActivation,
  activationId: string,
): StoredLicense | null {
  const licenseKey = unwrapLicenseKey(result);
  const benefitId = licenseKey.benefit_id ?? "";
  const product = productForBenefit(benefitId);
  if (!product || !isGranted(licenseKey.status)) return null;
  return {
    key,
    benefitId,
    productId: product.id,
    status: licenseKey.status ?? "granted",
    checkedAt: Date.now(),
    expiresAt: licenseKey.expires_at ?? null,
    activationId,
    label: result.label ?? result.activation?.label,
  };
}

type VerifyOutcome =
  | { kind: "keep"; license: StoredLicense; reactivated?: boolean }
  | { kind: "drop" }
  | { kind: "offline" };

/** Activates a key without asking the user; used for migration and recovery. */
async function tryActivate(key: string): Promise<VerifyOutcome> {
  try {
    const result = await invoke<PolarActivation>("polar_activate_license", {
      key,
      organizationId: POLAR_ORG_ID,
    });
    const activationId = result.id ?? result.activation?.id ?? "";
    if (!activationId) return { kind: "drop" };
    const license = licenseFromPolar(key, result, activationId);
    return license ? { kind: "keep", license, reactivated: true } : { kind: "drop" };
  } catch (error) {
    const code = licenseErrorCode(error);
    if (code === "network") return { kind: "offline" };
    return { kind: "drop" };
  }
}

async function verify(license: StoredLicense): Promise<VerifyOutcome> {
  if (!license.activationId) {
    // A record from the pre-activation build (or a hand-written one): it only
    // keeps working if Polar itself hands out an activation for the key.
    return tryActivate(license.key);
  }
  try {
    const result = await invoke<PolarActivation>("polar_validate_license", {
      key: license.key,
      organizationId: POLAR_ORG_ID,
      activationId: license.activationId,
    });
    const licenseKey = unwrapLicenseKey(result);
    if (!isGranted(licenseKey.status)) return { kind: "drop" };
    const product = productForBenefit(licenseKey.benefit_id ?? "");
    if (!product) return { kind: "drop" };
    const expiresAt = licenseKey.expires_at ?? null;
    if (expiresAt && isExpired({ ...license, expiresAt })) return { kind: "drop" };
    return {
      kind: "keep",
      license: {
        ...license,
        benefitId: licenseKey.benefit_id ?? license.benefitId,
        productId: product.id,
        status: licenseKey.status ?? "granted",
        checkedAt: Date.now(),
        expiresAt: licenseKey.expires_at ?? null,
      },
    };
  } catch (error) {
    const code = licenseErrorCode(error);
    if (code === "network") return { kind: "offline" };
    if (code === "not-found" || code === "activation-invalid") {
      // The key is unknown or the activation that went with it is gone (removed
      // in the portal, or this machine changed). Try one fresh activation before
      // throwing the record away, so a valid purchase is not lost to a stale
      // activation id.
      return tryActivate(license.key);
    }
    if (code === "usage-limit") return { kind: "drop" };
    return { kind: "offline" };
  }
}

export async function activateLicense(rawKey: string): Promise<ActivationResult> {
  if (activationLock) throw new Error("busy");
  activationLock = true;
  try {
    const key = rawKey.trim();
    if (!key) throw new Error("empty");

    const result = await invoke<PolarActivation>("polar_activate_license", {
      key,
      organizationId: POLAR_ORG_ID,
    });
    const licenseKey = unwrapLicenseKey(result);
    const product = productForBenefit(licenseKey.benefit_id ?? "");
    if (!product) throw new Error("unknown-product");
    const activationId = result.id ?? result.activation?.id ?? "";
    if (!activationId) throw new Error("activation-missing");
    const license = licenseFromPolar(key, result, activationId);
    if (!license) throw new Error("not-found");

    const list = rawLicenses.filter((item) => item.key !== key);
    list.push(license);
    await persist(list);
    void ensurePacksSynced({ ids: packIdsForProduct(product) });
    return { product, license };
  } finally {
    activationLock = false;
  }
}

async function pruneUnentitledPacks(ent: Entitlements): Promise<void> {
  if (DEV_UNLOCK || ent.allAccess) return;
  try {
    const installed = await invoke<string[]>("pack_list_installed");
    for (const id of installed) {
      if (id === "pets") {
        if (!ent.pets) {
          await invoke("pack_remove", { id }).catch(() => {});
        }
      } else if ((PREMIUM_THEMES as string[]).includes(id) && !ent.themes.includes(id as SeasonEffect)) {
        await invoke("pack_remove", { id }).catch(() => {});
      }
    }
  } catch {
    /* ignore in browser preview */
  }
}

export async function removeLicense(key: string): Promise<{ slotFreed: boolean }> {
  const license = rawLicenses.find((item) => item.key === key);
  await persist(rawLicenses.filter((item) => item.key !== key));
  void pruneUnentitledPacks(getEntitlements());
  // Free the device slot so the key can be moved to another machine. This is
  // not fire-and-forget: the row is already gone, so this result is the only
  // chance to tell the user the slot is still taken and needs a retry.
  if (!license?.activationId) return { slotFreed: true };
  try {
    await invoke("polar_deactivate_license", {
      key: license.key,
      organizationId: POLAR_ORG_ID,
      activationId: license.activationId,
    });
    return { slotFreed: true };
  } catch {
    return { slotFreed: false };
  }
}

export function getLicenses(): StoredLicense[] {
  return rawLicenses;
}

export interface RefreshResult {
  offline: boolean;
  dropped: number;
  reactivated: number;
}

/**
 * Re-checks every stored key. A revoked key is dropped, a record that only has
 * a legacy key is activated, and a network failure leaves the cached
 * entitlement in place so the app keeps working offline.
 */
export async function refreshLicenses(): Promise<RefreshResult> {
  if (rawLicenses.length === 0) return { offline: false, dropped: 0, reactivated: 0 };
  const snapshot = [...rawLicenses];
  const results = new Map<string, { outcome: Awaited<ReturnType<typeof verify>>; orig: StoredLicense }>();
  let offline = false;
  let dropped = 0;
  let reactivated = 0;
  for (const license of snapshot) {
    const outcome = await verify(license);
    results.set(license.key, { outcome, orig: license });
    if (outcome.kind === "keep" && outcome.reactivated) reactivated += 1;
    else if (outcome.kind === "offline") offline = true;
    else if (outcome.kind !== "keep") dropped += 1;
  }
  // Merge back into the latest `rawLicenses` so activations/removals made
  // while verification was in flight are never overwritten.
  const next: StoredLicense[] = [];
  for (const current of rawLicenses) {
    const entry = results.get(current.key);
    if (!entry) {
      next.push(current);
      continue;
    }
    if (entry.outcome.kind === "keep") {
      next.push(entry.outcome.license);
    } else if (entry.outcome.kind === "offline") {
      next.push(entry.orig);
    }
  }
  if (dropped > 0 || reactivated > 0 || next.length !== rawLicenses.length) {
    await persist(next);
    if (dropped > 0) {
      void pruneUnentitledPacks(getEntitlements());
    }
  } else {
    rawLicenses = next;
    notify();
  }
  // Sync regardless of the Polar result: the pack worker may still be
  // reachable (or every pack already on disk, which makes this a no-op), and a
  // missing pack gets retried with backoff instead of waiting for next launch.
  void ensurePacksSynced();
  return { offline, dropped, reactivated };
}

export type LicenseErrorCode =
  | "empty"
  | "network"
  | "not-found"
  | "usage-limit"
  | "activation-invalid"
  | "activation-missing"
  | "unknown-product"
  | "generic";

export function licenseErrorCode(error: unknown): LicenseErrorCode {
  const text = error instanceof Error ? error.message : String(error ?? "");
  if (text.includes("network")) return "network";
  if (text.includes("not_found")) return "not-found";
  if (text.includes("activation_invalid")) return "activation-invalid";
  if (text.includes("activation-missing")) return "activation-missing";
  if (text.includes("usage_limit")) return "usage-limit";
  if (text.includes("unknown-product")) return "unknown-product";
  if (text.includes("empty")) return "empty";
  return "generic";
}

export function maskKey(key: string): string {
  const compact = key.replace(/\s+/g, "");
  if (compact.length <= 8) return compact;
  return `${compact.slice(0, 4)}…${compact.slice(-4)}`;
}

export const NO_ENTITLEMENTS = EMPTY;
