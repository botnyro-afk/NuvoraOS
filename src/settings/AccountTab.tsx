import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { LogOut, Sparkles, KeyRound, UserRound } from "lucide-react";
import { SettingRow } from "./SettingRow";
import { SettingSection } from "./SettingSection";
import { useT } from "../i18n";
import { useEntitlements, getLicenses, maskKey } from "../store/entitlements";
import { productForLicense } from "../store/catalog";
import { DiscordIcon } from "../icons/DiscordIcon";

interface DiscordProfile {
  id: string;
  username: string;
  global_name: string | null;
  avatar_url: string | null;
  banner_url: string | null;
  accent_color: string | null;
}

/**
 * The account page: the Discord identity used by the login card, the
 * membership chip and the licences activated on this device.
 */
export function AccountTab() {
  const t = useT();
  const entitlements = useEntitlements();
  const isPro = entitlements.allAccess || entitlements.themes.length > 0 || entitlements.pets;
  const [profile, setProfile] = useState<DiscordProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    invoke<DiscordProfile | null>("discord_profile")
      .then(setProfile)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const signIn = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setProfile(await invoke<DiscordProfile>("discord_login"));
    } catch (e) {
      const message = String(e);
      setError(
        message.includes("callback_port")
          ? t("account.portBusy")
          : message === "cancelled"
            ? t("account.cancelled")
            : t("account.failed")
      );
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    await invoke("discord_logout").catch(() => {});
    setProfile(null);
  };

  const displayName = profile ? profile.global_name || profile.username : "";
  const bannerStyle = profile?.banner_url
    ? { backgroundImage: `url(${profile.banner_url})` }
    : profile?.accent_color
      ? { background: `linear-gradient(135deg, ${profile.accent_color}, #1a1030)` }
      : undefined;
  const licenses = getLicenses();

  return (
    <>
      <SettingSection id="account-discord" title={t("account.section")} defaultOpen>
        <div className="account-settings-card">
          <div className="account-settings-banner" style={bannerStyle}>
            <span className="account-banner-shade" aria-hidden />
          </div>
          <div className="account-settings-body">
            <div className="account-avatar-wrap">
              {profile?.avatar_url ? (
                <img className="account-avatar" src={profile.avatar_url} alt="" draggable={false} />
              ) : (
                <span className="account-avatar account-avatar-fallback">
                  {profile ? displayName.slice(0, 1).toUpperCase() : <UserRound size={26} strokeWidth={1.8} />}
                </span>
              )}
              <span className="account-badge">
                <DiscordIcon size={12} />
              </span>
            </div>
            <div className="account-settings-copy">
              <strong>{profile ? displayName : loading ? t("account.loading") : t("account.guest")}</strong>
              <span>{profile ? `@${profile.username}` : t("account.guestDesc")}</span>
            </div>
            {profile ? (
              <button type="button" className="account-settings-btn ghost" onClick={signOut}>
                <LogOut size={12} strokeWidth={2} />
                {t("account.signOut")}
              </button>
            ) : (
              <button type="button" className="account-settings-btn" onClick={signIn} disabled={busy || loading}>
                <DiscordIcon size={13} />
                {busy ? t("account.waiting") : t("account.connect")}
              </button>
            )}
          </div>
          {error && <div className="account-settings-error">{error}</div>}
        </div>
      </SettingSection>

      <SettingSection id="account-membership" title={t("account.membership")} defaultOpen>
        <SettingRow icon={Sparkles} label={t("account.tier")} desc={t("account.tier.desc")}>
          <span className={`about-tier ${isPro ? "about-tier--pro" : ""}`}>
            {isPro ? "PRO" : t("about.free")}
          </span>
        </SettingRow>
        {licenses.length === 0 ? (
          <SettingRow
            icon={KeyRound}
            label={t("account.licenses")}
            desc={t("account.licenses.empty")}
            divider={false}
          />
        ) : (
          licenses.map((license, index) => {
            const product = productForLicense(license);
            return (
              <SettingRow
                key={license.key}
                icon={KeyRound}
                label={product ? t(product.nameKey) : t("store.licenses.unknown")}
                desc={`${maskKey(license.key)} · ${t("account.licenses.device")}`}
                divider={index < licenses.length - 1}
              />
            );
          })
        )}
      </SettingSection>
    </>
  );
}
