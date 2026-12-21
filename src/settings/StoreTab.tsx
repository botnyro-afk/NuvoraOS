import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Boxes, Check, Crown, Diamond, Eye, Flower2, Gem, Heart, KeyRound, LayoutGrid, PawPrint, RefreshCw, Skull, Sparkles, Square, Sunset, Trash2, Wand2, Waves, Wine } from "lucide-react";
import { useT } from "../i18n";
import { hasLoadedPack, useInstalledPacks } from "../packs/packStore";
import {
  SEASON_PREVIEW_MAX_MS,
  SEASON_SETTING,
  readSeasonPreview,
  setSeasonTheme,
  startSeasonPreview,
  stopSeasonPreview,
  startPetPreview,
  stopPetPreview,
  readPetPreview,
  type SeasonEffect,
} from "../season";
import {
  CUSTOMER_PORTAL_URL,
  isPremiumTheme,
  productForBenefit,
  type StoreProduct,
} from "../store/catalog";
import { useStorePrices } from "../store/prices";
import {
  activateLicense,
  ensurePacksSynced,
  entitlementHasTheme,
  getEntitlements,
  getLicenses,
  licenseErrorCode,
  maskKey,
  refreshLicenses,
  removeLicense,
  useEntitlements,
  type StoredLicense,
} from "../store/entitlements";

const REFRESH_AFTER_MS = 12 * 60 * 60 * 1000;

function ThemeIcon({ theme }: { theme: SeasonEffect }) {
  if (theme === "venom") return <Skull size={19} strokeWidth={1.7} />;
  if (theme === "bordeaux") return <Wine size={19} strokeWidth={1.7} />;
  if (theme === "marble") return <Gem size={19} strokeWidth={1.7} />;
  if (theme === "rdr") return <Sunset size={19} strokeWidth={1.7} />;
  if (theme === "minecraft") return <Boxes size={19} strokeWidth={1.7} />;
  if (theme === "christmas") return <Sparkles size={19} strokeWidth={1.7} />;
  if (theme === "arcane") return <Wand2 size={19} strokeWidth={1.7} />;
  if (theme === "mosaic") return <LayoutGrid size={19} strokeWidth={1.7} />;
  if (theme === "onyx") return <Diamond size={19} strokeWidth={1.7} />;
  if (theme === "blush") return <Heart size={19} strokeWidth={1.7} />;
  if (theme === "lotus") return <Flower2 size={19} strokeWidth={1.7} />;
  if (theme === "maple") return <Sparkles size={19} strokeWidth={1.7} />;
  if (theme === "sakura") return <Flower2 size={19} strokeWidth={1.7} />;
  return <Waves size={19} strokeWidth={1.7} />;
}

function formatChecked(ms: number): string {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function StoreTab() {
  const t = useT();
  const isTurkish = (navigator.language || "en").toLowerCase().startsWith("tr");
  const entitlements = useEntitlements();
  useInstalledPacks();
  const formatPrice = (product: { price: string; usd?: string }) => {
    // Polar charges in the buyer's local currency, so the TL figure is only the
    // Turkish shelf price. The parenthesis names the other region's price next
    // to it instead of pretending one number covers everyone.
    if (isTurkish) {
      return {
        primary: product.price,
        secondary: product.usd ? `${t("store.price.regional")} ${product.usd}` : undefined,
      };
    }
    return {
      primary: product.usd || product.price,
      secondary: `${t("store.price.regional")} ${product.price}`,
    };
  };
  // Shelf prices can be changed from the site (`docs/prices.json`) without a
  // release, so the tab renders whatever the price file says and falls back to
  // the compiled catalog when it cannot be read.
  const { lifetime: LIFETIME_PRODUCT, pets: PETS_PRODUCT, products: STORE_PRODUCTS } = useStorePrices();
  const [keyInput, setKeyInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [licenses, setLicenses] = useState<StoredLicense[]>(() => getLicenses());
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [preview, setPreview] = useState(() => readSeasonPreview());
  const [petPreview, setPetPreview] = useState(() => readPetPreview());
  const [tick, setTick] = useState(() => Date.now());

  // A live preview runs on the real dock and notch, so this panel only counts it
  // down and offers a way out. The theme itself reverts on its own (see
  // `readSeasonPreview`), even if Settings is closed.
  useEffect(() => {
    if (!preview) return;
    const id = window.setInterval(() => {
      const live = readSeasonPreview();
      setTick(Date.now());
      if (!live) {
        setPreview(null);
        window.clearInterval(id);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [preview]);

  useEffect(() => {
    if (!petPreview) return;
    const id = window.setInterval(() => {
      const live = readPetPreview();
      setTick(Date.now());
      if (!live) {
        setPetPreview(null);
        window.clearInterval(id);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [petPreview]);

  const previewSecondsLeft = preview
    ? Math.max(0, Math.ceil((preview.until - tick) / 1000))
    : 0;

  const petPreviewSecondsLeft = petPreview
    ? Math.max(0, Math.ceil((petPreview.until - tick) / 1000))
    : 0;

  const handlePreview = (theme: SeasonEffect) => {
    startSeasonPreview(theme, SEASON_PREVIEW_MAX_MS);
    const started = readSeasonPreview();
    setTick(Date.now());
    setPreview(started);
  };

  // Preview the snowman: the most recognisable pet, and the one the pets pack
  // exists for. Building it from a full snowball needs that pack.
  const handlePetPreview = () => {
    startPetPreview("snow", SEASON_PREVIEW_MAX_MS);
    const started = readPetPreview();
    setTick(Date.now());
    setPetPreview(started);
  };

  const handleStopPetPreview = () => {
    stopPetPreview();
    setPetPreview(null);
  };

  const handleStopPreview = () => {
    stopSeasonPreview();
    setPreview(null);
  };

  const syncLicenses = () => setLicenses(getLicenses());

  // The verified records load from the OS keychain asynchronously, so the list
  // has to be refreshed once they arrive (and after another window changes it).
  useEffect(() => {
    syncLicenses();
  }, [entitlements]);

  const resetThemeIfLocked = () => {
    const active = (localStorage.getItem(SEASON_SETTING) ?? "auto").toLowerCase();
    if (isPremiumTheme(active) && !entitlementHasTheme(getEntitlements(), active)) {
      setSeasonTheme("auto");
      void invoke("save_setting", { key: SEASON_SETTING, value: "auto" }).catch(() => {});
    }
  };

  const doRefresh = async (manual: boolean) => {
    setRefreshing(true);
    try {
      const result = await refreshLicenses();
      syncLicenses();
      if (result.dropped > 0) resetThemeIfLocked();
      const packsOk = await ensurePacksSynced();
      if (result.offline) {
        setMessage({ kind: "err", text: t("store.licenses.offline") });
      } else if (!packsOk) {
        if (manual) setMessage({ kind: "err", text: t("store.licenses.packFailed") });
      } else if (manual) {
        setMessage({ kind: "ok", text: t("store.licenses.refreshed") });
      }
    } catch {
      setMessage({ kind: "err", text: t("store.licenses.offline") });
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    if (Date.now() - (entitlements.checkedAt || 0) < REFRESH_AFTER_MS) return;
    void doRefresh(false);
    // Only on mount: a manual refresh has its own button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleBuy = (product: StoreProduct) => {
    if (!product.checkoutUrl) {
      setMessage({ kind: "err", text: t("store.checkout.missing") });
      return;
    }
    setMessage(null);
    void openUrl(product.checkoutUrl).catch(() => {
      setMessage({ kind: "err", text: t("store.checkout.error") });
    });
  };

  const handleActivate = async () => {
    if (!keyInput.trim() || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const { product } = await activateLicense(keyInput);
      setKeyInput("");
      syncLicenses();
      setMessage({
        kind: "ok",
        text: t("store.key.ok", { name: t(product.nameKey) }),
      });
    } catch (error) {
      const code = licenseErrorCode(error);
      const text =
        code === "network"
          ? t("store.key.network")
          : code === "not-found"
            ? t("store.key.invalid")
            : code === "usage-limit"
              ? t("store.key.limit")
              : code === "unknown-product"
                ? t("store.key.unknown")
                : code === "empty"
                  ? t("store.key.empty")
                  : code === "activation-missing" || code === "activation-invalid"
                    ? t("store.key.activation")
                    : t("store.key.error");
      setMessage({ kind: "err", text });
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = (key: string) => {
    void removeLicense(key).then(({ slotFreed }) => {
      syncLicenses();
      resetThemeIfLocked();
      setMessage(
        slotFreed
          ? null
          : { kind: "err", text: t("store.key.removeSlot") },
      );
    });
  };

  const lifetimeOwned = entitlements.allAccess;
  const petsOwned = entitlements.pets;

  return (
    <div className="store-page">
      {preview && (
        <div className={`store-preview-bar store-tone-${preview.theme}`}>
          <span className="store-preview-live" aria-hidden="true" />
          <div className="store-preview-copy">
            <strong>
              {t("store.preview.running", {
                name: t(`appearance.season.${preview.theme}`),
              })}
            </strong>
            <span>{t("store.preview.hint")}</span>
          </div>
          <span className="store-preview-timer">
            {`${String(Math.floor(previewSecondsLeft / 60)).padStart(1, "0")}:${String(
              previewSecondsLeft % 60
            ).padStart(2, "0")}`}
          </span>
          <button type="button" className="store-btn ghost" onClick={handleStopPreview}>
            <Square size={12} />
            {t("store.preview.stop")}
          </button>
        </div>
      )}

      <div className={`store-hero ${lifetimeOwned ? "is-owned" : ""}`}>
        <div className="store-hero-glow" aria-hidden="true" />
        <div className="store-hero-copy">
          <span className="store-eyebrow">
            <Crown size={13} strokeWidth={1.9} /> {t("store.hero.eyebrow")}
          </span>
          <h2>{t(LIFETIME_PRODUCT.nameKey)}</h2>
          <p>{t(LIFETIME_PRODUCT.descKey)}</p>
          <div className="store-hero-perks">
            <span><Check size={13} /> {t("store.hero.perk1")}</span>
            <span><Check size={13} /> {t("store.hero.perk2")}</span>
            <span><Check size={13} /> {t("store.hero.perk3")}</span>
            <span><Check size={13} /> {t("store.hero.perk4")}</span>
            <span><Check size={13} /> {t("store.hero.perk5")}</span>
          </div>
        </div>
        <div className="store-hero-buy">
          <span className="store-price">
            {formatPrice(LIFETIME_PRODUCT).primary}
            {formatPrice(LIFETIME_PRODUCT).secondary && (
              <span className="store-usd store-usd--hero">{formatPrice(LIFETIME_PRODUCT).secondary}</span>
            )}
            {LIFETIME_PRODUCT.doner && <span className="store-doner store-doner--hero">{LIFETIME_PRODUCT.doner}</span>}
          </span>
          <button
            type="button"
            className={`store-btn primary ${lifetimeOwned ? "is-owned" : ""}`}
            disabled={lifetimeOwned || !LIFETIME_PRODUCT.checkoutUrl}
            onClick={() => handleBuy(LIFETIME_PRODUCT)}
          >
            {lifetimeOwned
              ? t("store.owned")
              : LIFETIME_PRODUCT.checkoutUrl
                ? t("store.hero.buy")
                : t("store.soon")}
          </button>
          <span className="store-hero-note">{t("store.hero.note")}</span>
        </div>
      </div>

      <section className="store-section">
        <div className="store-section-head">
          <h3>{t("store.pets.title")}</h3>
          <p>{t("store.pets.desc")}</p>
        </div>
        <article className={`store-card store-card-wide ${petsOwned ? "is-owned" : ""}`}>
          <span className="store-card-icon store-tone-pets">
            <PawPrint size={19} strokeWidth={1.7} />
          </span>
          <div className="store-card-copy">
            <h4>{t(PETS_PRODUCT.nameKey)}</h4>
            <p>{t(PETS_PRODUCT.descKey)}</p>
            <span className="store-card-pets">{t("store.pets.every")}</span>
          </div>
          <div className="store-card-foot">
            <span className="store-card-price">
              {formatPrice(PETS_PRODUCT).primary}
              {formatPrice(PETS_PRODUCT).secondary && (
                <span className="store-usd">{formatPrice(PETS_PRODUCT).secondary}</span>
              )}
              {PETS_PRODUCT.doner && <span className="store-doner">{PETS_PRODUCT.doner}</span>}
            </span>
            <span>
              {!petsOwned && hasLoadedPack("pets") && (
                <button
                  type="button"
                  className="store-btn ghost"
                  onClick={petPreview ? handleStopPetPreview : handlePetPreview}
                >
                  {petPreview
                    ? t("store.preview.stop")
                    : t("store.preview.button")}
                </button>
              )}
            </span>
            <button
              type="button"
              className="store-btn"
              disabled={petsOwned}
              onClick={() => handleBuy(PETS_PRODUCT)}
            >
              {petsOwned
                ? t("store.owned")
                : PETS_PRODUCT.checkoutUrl
                  ? t("store.buy")
                  : t("store.soon")}
            </button>
          </div>
          {petPreview && (
            <p className="store-preview-hint">
              {t("store.preview.running", { name: t("store.product.pets") })} · {petPreviewSecondsLeft}s
            </p>
          )}
        </article>
      </section>

      <section className="store-section">
        <div className="store-section-head">
          <h3>{t("store.premium")}</h3>
          <p>{t("store.premium.desc")}</p>
        </div>
        <div className="store-grid">
          {STORE_PRODUCTS.map((product) => {
            const theme = product.themes.find((th) => !entitlementHasTheme(entitlements, th)) ?? product.themes[0];
            // A pack is only "owned" once every theme in it is unlocked; a single
            // theme card flips as soon as that theme is unlocked.
            const owned = product.themes.every((th) => entitlementHasTheme(entitlements, th));
            return (
              <article key={product.nameKey} className={`store-card ${owned ? "is-owned" : ""}`}>
                <span className={`store-card-icon store-tone-${theme}`}>
                  <ThemeIcon theme={theme} />
                </span>
                <div className="store-card-copy">
                  <h4>{t(product.nameKey)}</h4>
                  <p>{t(product.descKey)}</p>
                </div>
                <div className="store-card-foot">
                  <span className="store-card-price">
                    {formatPrice(product).primary}
                    {formatPrice(product).secondary && (
                      <span className="store-usd">{formatPrice(product).secondary}</span>
                    )}
                    {product.doner && <span className="store-doner">{product.doner}</span>}
                  </span>
                  {!owned && hasLoadedPack(theme) && (
                    <button
                      type="button"
                      className="store-btn ghost"
                      onClick={() => handlePreview(theme)}
                      title={t("store.preview.button")}
                    >
                      <Eye size={13} />
                      {t("store.preview.button")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="store-btn"
                    disabled={owned}
                    onClick={() => handleBuy(product)}
                  >
                    {owned
                      ? t("store.owned")
                      : product.checkoutUrl
                        ? t("store.buy")
                        : t("store.soon")}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="store-section store-key-section">
        <div className="store-section-head">
          <h3>{t("store.key.title")}</h3>
          <p>{t("store.key.desc")}</p>
        </div>
        <div className="store-key-row">
          <label className="store-key-input">
            <KeyRound size={15} strokeWidth={1.8} />
            <input
              type="text"
              spellCheck={false}
              autoComplete="off"
              value={keyInput}
              placeholder={t("store.key.placeholder")}
              onChange={(event) => setKeyInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void handleActivate();
              }}
            />
          </label>
          <button
            type="button"
            className="store-btn primary"
            disabled={busy || !keyInput.trim()}
            onClick={() => void handleActivate()}
          >
            {busy ? t("store.key.activating") : t("store.key.activate")}
          </button>
        </div>
        {message && <p className={`store-msg ${message.kind}`}>{message.text}</p>}
        <p className="store-key-manage">
          <span>{t("store.key.manageHint")}</span>
          <button
            type="button"
            className="store-legal-link"
            onClick={() => void openUrl(CUSTOMER_PORTAL_URL).catch(() => {})}
          >
            {t("store.key.manage")}
          </button>
        </p>
      </section>

      {licenses.length > 0 && (
        <section className="store-section">
          <div className="store-section-head store-section-head-row">
            <div>
              <h3>{t("store.licenses")}</h3>
              <p>{t("store.licenses.desc")}</p>
            </div>
            <button
              type="button"
              className="store-btn ghost"
              disabled={refreshing}
              onClick={() => void doRefresh(true)}
            >
              <RefreshCw size={13} className={refreshing ? "store-spin" : ""} />
              {t("store.licenses.refresh")}
            </button>
          </div>
          <div className="store-license-list">
            {licenses.map((license) => {
              const product = productForBenefit(license.benefitId);
              return (
                <div className="store-license-row" key={license.key}>
                  <span className="store-license-icon">
                    <KeyRound size={14} strokeWidth={1.8} />
                  </span>
                  <div className="store-license-copy">
                    <strong>{product ? t(product.nameKey) : t("store.licenses.unknown")}</strong>
                    <span>
                      {maskKey(license.key)}
                      {license.checkedAt ? ` · ${formatChecked(license.checkedAt)}` : ""}
                      {license.label ? ` · ${license.label}` : ""}
                    </span>
                  </div>
                  <span className="store-status">{t("store.licenses.active")}</span>
                  <button
                    type="button"
                    className="store-icon-btn"
                    title={t("store.licenses.remove")}
                    aria-label={t("store.licenses.remove")}
                    onClick={() => handleRemove(license.key)}
                  >
                    <Trash2 size={14} strokeWidth={1.8} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <p className="store-footnote">
        <span>{t("store.footnote")}</span>
        <span className="store-legal-links">
          <button
            type="button"
            className="store-legal-link"
            onClick={() =>
              void openUrl("https://github.com/botnyro-afk/NuvoraOS/blob/main/TERMS.md").catch(() => {})
            }
          >
            {t("store.legal.terms")}
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            className="store-legal-link"
            onClick={() =>
              void openUrl("https://github.com/botnyro-afk/NuvoraOS/blob/main/PRIVACY.md").catch(() => {})
            }
          >
            {t("store.legal.privacy")}
          </button>
        </span>
      </p>
    </div>
  );
}
