import { useEffect, useState } from "react";
import {
  LIFETIME_PRODUCT,
  PETS_PRODUCT,
  STORE_PRODUCTS,
  type StoreProduct,
} from "./catalog";

/**
 * Shelf prices come from a small JSON file on the project site, not only from
 * the compiled catalog.
 *
 * Why: the price lives in three places - Polar (what is actually charged), the
 * app's store tab (the label) and the README/site. Changing Polar needs no
 * release, but the label used to, which meant a price change could not ship
 * without a new build and the two could disagree for days. The catalog keeps a
 * fallback value for the very first launch and offline use; this file overrides
 * it as soon as it has been read once.
 *
 * To change a price from now on: edit `docs/prices.json`, push to `main`, and
 * every installed copy picks it up within a day (immediately for a fresh
 * store-tab visit after the cache expires). No release required.
 *
 * The file is public and is fetched from GitHub Pages. No user data is sent;
 * it is a plain GET for a static JSON document.
 */
export const PRICES_URL = "https://botnyro-afk.github.io/NuvoraOS/prices.json";

const CACHE_KEY = "nuvoraos-store-prices-v2";
const REFRESH_MS = 24 * 60 * 60 * 1000;

/**
 * A price change that ships in the app must not be undone by a cached or
 * still-old copy of the remote file. Anything stamped before this date is
 * ignored, so the compiled catalog is what the user sees until the site has
 * been updated. Bump it together with the price change.
 */
const MIN_FILE_DATE = "2026-12-17";

export interface PriceOverride {
  price?: string;
  usd?: string;
  doner?: string;
}

export interface PriceFile {
  /** ISO date, for humans; not used for freshness decisions. */
  updated?: string;
  /** Keyed by Polar product id. */
  products?: Record<string, PriceOverride>;
}

export interface StorePrices {
  lifetime: StoreProduct;
  pets: StoreProduct;
  products: StoreProduct[];
}

interface Cache {
  at: number;
  file: PriceFile;
}

function readCache(): Cache | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Cache;
    if (!parsed || typeof parsed.at !== "number" || !parsed.file) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(file: PriceFile) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), file }));
  } catch {
    // A full or disabled storage is not worth breaking the store over; the
    // values still apply for this session.
  }
}

function withPrice(product: StoreProduct, override?: PriceOverride): StoreProduct {
  if (!override) return product;
  const price = override.price?.trim();
  const usd = override.usd?.trim();
  const doner = override.doner?.trim();
  // An empty string in the file is a deliberate "hide this", so only fall back
  // when the key is absent.
  return {
    ...product,
    price: price ?? product.price,
    usd: usd === undefined ? product.usd : usd || undefined,
    doner: doner === undefined ? product.doner : doner || undefined,
  };
}

/**
 * Replaces the catalog's shelf prices with whatever the price file says. Fields
 * the file omits keep the compiled value, so a partial file cannot blank a
 * price (which would leave a "buy" button with no number next to it).
 */
export function applyPriceFile(file: PriceFile | null): StorePrices {
  // Ignore a file that predates this build's prices: a stale site copy (or a
  // cache written by the previous version) would otherwise put the old label
  // back after a price change shipped inside the app.
  if (file?.updated && file.updated < MIN_FILE_DATE) file = null;
  const overrides = file?.products ?? {};
  const product = (p: StoreProduct) => withPrice(p, overrides[p.id]);
  return {
    lifetime: product(LIFETIME_PRODUCT),
    pets: product(PETS_PRODUCT),
    products: STORE_PRODUCTS.map(product),
  };
}

function pricesFromCache(): StorePrices {
  return applyPriceFile(readCache()?.file ?? null);
}

/**
 * The store's prices, refreshed at most once a day.
 *
 * The first render is synchronous (cached file, or the compiled catalog) so the
 * tab never flashes a stale price before the network replies.
 */
export function useStorePrices(): StorePrices {
  const [prices, setPrices] = useState<StorePrices>(pricesFromCache);

  useEffect(() => {
    let cancelled = false;
    const cached = readCache();
    if (cached && Date.now() - cached.at < REFRESH_MS) return;

    const load = async () => {
      try {
        // `no-store`: GitHub Pages sets a long-ish cache lifetime on assets, and
        // a price change should not wait for an HTTP cache to expire as well.
        const res = await fetch(PRICES_URL, { cache: "no-store" });
        if (!res.ok) return;
        const file = (await res.json()) as PriceFile;
        if (cancelled || !file || typeof file !== "object") return;
        writeCache(file);
        setPrices(applyPriceFile(file));
      } catch {
        // Offline, blocked, or the file is temporarily missing: the cached or
        // compiled prices stay on screen, which is the safe direction.
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return prices;
}
