import type { SeasonEffect } from "../season";

/** Where a buyer can see their keys and free an activation slot. */

/**
 * Optional Cloudflare Worker base URL for downloading `.nuvoraospack` bundles
 * and talking to the licence server. Leave empty or override via localStorage
 * (`nuvoraos-pack-server-url`) before publishing your Worker endpoint.
 */
export const DEFAULT_PACK_SERVER_URL = "https://nuvoraos-server.botnyro.workers.dev";

export function getPackServerUrl(): string {
  try {
    const override = localStorage.getItem("nuvoraos-pack-server-url")?.trim();
    if (override) return override;
  } catch {
    /* storage unavailable */
  }
  return DEFAULT_PACK_SERVER_URL;
}

/** Themes that are sold. Every other theme stays free for everyone. */
export const PREMIUM_THEMES: SeasonEffect[] = [
  "venom",
  "bordeaux",
  "tentacle",
  // Added in 1.10.11; each one got its own Polar product and licence in 1.10.12,
  // and all of them stay included in the Lifetime bundle.
  "wave",
  "marble",
  "rdr",
  "minecraft",
  "christmas",
  "arcane",
  // Every theme below has a live Polar product, licence benefit and checkout
  // link, and all of them are included in the Lifetime bundle.
  "mosaic",
  "onyx",
  "blush",
  "lotus",
  "maple",
  "sakura",
];

export function isPremiumTheme(season: string | null | undefined): season is SeasonEffect {
  return !!season && (PREMIUM_THEMES as string[]).includes(season);
}

export type StoreProductKind = "theme" | "pets" | "bundle";

export interface StoreProduct {
  /** Polar product id. */
  id: string;
  /** Polar licence-key benefit id; the validate response returns this. */
  benefitId: string;
  kind: StoreProductKind;
  nameKey: string;
  descKey: string;
  price: string;
  usd?: string;
  oldPrice?: string;
  doner?: string;
  /** Polar checkout link. Empty until the link exists. */
  checkoutUrl: string;
  themes: SeasonEffect[];
  allAccess: boolean;
  includesPets: boolean;
  includesAudioReactive?: boolean;
}

/**
 * One entry per Polar product. `benefitId` is what turns a validated key into
 * an entitlement, so it must match the licence-key benefit attached to that
 * product in the Polar dashboard.
 */
export const STORE_PRODUCTS: StoreProduct[] = [
  {
    id: "41675fac-8c8a-47d0-9418-847a9153d28a",
    benefitId: "c788d0fc-1f25-4697-91a7-123f387ff57f",
    kind: "theme",
    nameKey: "store.product.venom",
    descKey: "store.product.venom.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_jrQZcTSAiyWwqm7vN4jNQHrzBYdQqO745flVG0t7UWd",
    themes: ["venom"],
    allAccess: false,
    // The theme's own pet (the spider) comes with the theme: it only exists
    // while that theme is painted. The snowman is the one pet sold on its own,
    // and it ships with the Lifetime bundle.
    includesPets: false,
  },
  {
    id: "90eda4ed-e0c2-4e1c-8f21-6225fa5dbbfb",
    benefitId: "e21b0db1-3083-4311-b0f1-1599d22b21ef",
    kind: "theme",
    nameKey: "store.product.bordeaux",
    descKey: "store.product.bordeaux.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_repMYFb9CiaIKoPm3ZlXub4cBJKWY8P5y0U2D10XJH8",
    themes: ["bordeaux"],
    allAccess: false,
    includesPets: false,
  },
  {
    id: "6962caf6-9d1e-4a06-99e6-22356856f912",
    benefitId: "1d931c42-896e-425f-b53c-9e01a1b416e7",
    kind: "theme",
    nameKey: "store.product.tentacle",
    descKey: "store.product.tentacle.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_HYAeA7LaQt7wkljysb4qKbAL4Gm4VQwcROeVi27I0fP",
    themes: ["tentacle"],
    allAccess: false,
    includesPets: false,
  },
  {
    id: "05ab07ff-61a2-4d94-b50b-bba7baebb0dc",
    benefitId: "fcdf4cf8-1fec-4489-aa26-991742defab0",
    kind: "theme",
    nameKey: "store.product.wave",
    descKey: "store.product.wave.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_hcN59EO6jxjDCjZlo77ia4812oZiJORrix35j1XW6EB",
    themes: ["wave"],
    allAccess: false,
    includesPets: false,
  },
  {
    id: "dfe63cb6-20c5-4257-883f-ce9bcfcdda10",
    benefitId: "6104691d-31ef-4f09-92d9-e0daf73634a4",
    kind: "theme",
    nameKey: "store.product.marble",
    descKey: "store.product.marble.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_FaV9XzFRH1gGHB8U8j3kNSZIhNb4KSHuM2Nwn4Mv382",
    themes: ["marble"],
    allAccess: false,
    includesPets: false,
  },
  {
    id: "73c4904d-41a4-47ec-a791-70bcbe4e476e",
    benefitId: "6b089a33-51b9-4470-999b-617e95e7ec5a",
    kind: "theme",
    nameKey: "store.product.rdr",
    descKey: "store.product.rdr.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_keDtxugM9W6pcQ76oaK80PQ1LkYTZiaxZpCv80xLgUV",
    themes: ["rdr"],
    allAccess: false,
    includesPets: false,
  },
  {
    id: "97b37ff3-7ef1-4404-8d9c-6da2c78d9406",
    benefitId: "e338ccb7-fb5e-45eb-9c36-6cd346ca8f7d",
    kind: "theme",
    nameKey: "store.product.minecraft",
    descKey: "store.product.minecraft.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_sxlnxDAySx901e282GjKpuX7Z4j6kNZ5J9DiY27TPTY",
    themes: ["minecraft"],
    allAccess: false,
    includesPets: false,
  },
  {
    id: "0fb18cbb-3054-4147-a02d-a1c9b0a027af",
    benefitId: "13571e22-2bae-44ad-a237-3c2f321e0aee",
    kind: "theme",
    nameKey: "store.product.christmas",
    descKey: "store.product.christmas.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_eGQVhTCh61VBRsS4Fj4B2t0xURZttsli4KYPR0woVTz",
    themes: ["christmas"],
    allAccess: false,
    includesPets: false,
  },
  {
    id: "f27e1837-e6ce-4c80-bc21-0ec775229752",
    benefitId: "0747db33-ef10-46b1-9f8f-b4fe96c7a22f",
    kind: "theme",
    nameKey: "store.product.arcane",
    descKey: "store.product.arcane.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_kuFFobZyTXwd9KYETNs5pjDYdmsDbGLozIAAM0gVRjD",
    themes: ["arcane"],
    allAccess: false,
    includesPets: false,
  },
  {
    id: "535f5d48-5a15-47aa-b6eb-af2c2ed6f99c",
    benefitId: "6baa6a7a-a703-427f-82d1-f410c3226b17",
    kind: "theme",
    nameKey: "store.product.mosaic",
    descKey: "store.product.mosaic.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_24yXJAQngRZz1SRDdZrOyRhoNkhW3mGhUL6jD2m1KWZ",
    themes: ["mosaic"],
    allAccess: false,
    includesPets: false,
  },
  {
    id: "a6933966-ba52-482e-9284-098386f4e40b",
    benefitId: "2d8868ef-2671-4b5e-a2b0-7cac357e43a7",
    kind: "theme",
    nameKey: "store.product.onyx",
    descKey: "store.product.onyx.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_D6dFcBeklAnUcGzBSvFNwzMo0MaBIpV5HiNMl0MWxm0",
    themes: ["onyx"],
    allAccess: false,
    includesPets: false,
  },
  {
    id: "0e1f4999-c0a7-417c-bab9-8a08c41a4648",
    benefitId: "1c4e71b9-1351-4192-aadb-674a724761a3",
    kind: "theme",
    nameKey: "store.product.blush",
    descKey: "store.product.blush.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_IvCdfFzbFMG8W4GyplfaW4xziMa3yVFLNBBIh3H7kzq",
    themes: ["blush"],
    allAccess: false,
    includesPets: false,
  },
  {
    id: "60a65570-5285-43e9-9627-a63390b4536f",
    benefitId: "83649f2b-802a-4df9-afe4-1e77d8a3bff8",
    kind: "theme",
    nameKey: "store.product.lotus",
    descKey: "store.product.lotus.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_gp38bX1y1NWHY2H0Of9Q13RNeMnlOP9hyUijs4C4sfH",
    themes: ["lotus"],
    allAccess: false,
    includesPets: false,
  },
  {
    id: "458ba383-db23-4855-b39c-22cabc3edebc",
    benefitId: "67a04df2-7e93-45c2-97c8-a83db40fd75c",
    kind: "theme",
    nameKey: "store.product.maple",
    descKey: "store.product.maple.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_TYSbB0cWNinATt6GuKj2bMJnOgkTz8zmVJvjI2bmfif",
    themes: ["maple"],
    allAccess: false,
    includesPets: false,
  },
  {
    id: "0f22f08c-e99d-4e4d-afd5-6d5f0a381148",
    benefitId: "adb053a7-4b18-47e6-8d8e-8cf87b55dc12",
    kind: "theme",
    nameKey: "store.product.sakura",
    descKey: "store.product.sakura.desc",
    price: "₺99",
    usd: "~$2.99",
    doner: "≈ 1 döner 🥙",
    checkoutUrl: "https://buy.polar.sh/polar_cl_V1eid84VFgkJvZWUXglD4z3HEpXFgMLbwYU9j0F7HpE",
    themes: ["sakura"],
    allAccess: false,
    includesPets: false,
  },
];

export const PETS_PRODUCT: StoreProduct = {
  id: "6c94d978-b74a-44d9-97c4-22953b5b071a",
  benefitId: "a1d4e880-2f32-4dbb-9b38-0eeef640be91",
  kind: "pets",
  nameKey: "store.product.pets",
  descKey: "store.product.pets.desc",
  price: "₺149",
  usd: "~$4.49",
  doner: "≈ 1½ döner 🥙",
  checkoutUrl: "https://buy.polar.sh/polar_cl_ZST4Ai37S0giE8ZmHReJZlHWohVaptHNqsiV51i0OYw",
  themes: [],
  allAccess: false,
  includesPets: true,
};

export const LIFETIME_PRODUCT: StoreProduct = {
  id: "fb370747-6e44-4de6-807e-46ec5fdbedfc",
  benefitId: "3e006fb8-069a-4fe4-b11d-d31c95e39620",
  kind: "bundle",
  nameKey: "store.product.lifetime",
  descKey: "store.product.lifetime.desc",
  price: "₺215",
  usd: "~$6.99",
  doner: "≈ 1 zurna 🌯",
  checkoutUrl: "https://buy.polar.sh/polar_cl_qHZCqyazjtSRRg3WBf0TW1gYZqC9G97Dy934f4c9x9W",
  themes: PREMIUM_THEMES,
  allAccess: true,
  includesPets: true,
  includesAudioReactive: true,
};

export function productForBenefit(benefitId: string): StoreProduct | undefined {
  if (!benefitId) return undefined;
  if (LIFETIME_PRODUCT.benefitId === benefitId) return LIFETIME_PRODUCT;
  if (PETS_PRODUCT.benefitId === benefitId) return PETS_PRODUCT;
  return STORE_PRODUCTS.find((product) => product.benefitId === benefitId);
}

/**
 * Maps the product slug our licence server stores ("lifetime", "pets" or a
 * theme id) to the store product it unlocks. This is the only source of truth
 * for entitlements now; the Polar benefit ids are kept for legacy records.
 */
export function productForSlug(slug: string): StoreProduct | undefined {
  const value = slug.trim().toLowerCase();
  if (!value) return undefined;
  if (value === "lifetime" || value === "all") return LIFETIME_PRODUCT;
  if (value === "pets") return PETS_PRODUCT;
  const theme = STORE_PRODUCTS.find((product) => product.themes.includes(value as SeasonEffect));
  return theme;
}

/**
 * The product a stored licence unlocks. New records carry the server's product
 * slug; legacy records only have a Polar benefit id.
 */
export function productForLicense(license: { productSlug?: string; benefitId: string }): StoreProduct | undefined {
  return productForSlug(license.productSlug ?? "") ?? productForBenefit(license.benefitId);
}

export function productForId(id: string): StoreProduct | undefined {
  if (!id) return undefined;
  if (id === LIFETIME_PRODUCT.id) return LIFETIME_PRODUCT;
  if (id === PETS_PRODUCT.id) return PETS_PRODUCT;
  return STORE_PRODUCTS.find((product) => product.id === id);
}
