import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { X, LogOut } from "lucide-react";
import { DiscordIcon } from "./icons/DiscordIcon";
import { useT } from "./i18n";

interface DiscordProfile {
  id: string;
  username: string;
  global_name: string | null;
  avatar_url: string | null;
  banner_url: string | null;
  accent_color: string | null;
}

const close = () => {
  void getCurrentWindow().close().catch(() => {});
};

/**
 * The account card shown when NuvoraOS starts without a Discord session.
 * Netflix-style: one profile card on a dark stage, banner on top, avatar and
 * name overlapping it.
 */
export function Login() {
  const t = useT();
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
      setError(message === "cancelled" ? t("account.cancelled") : t("account.failed"));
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

  return (
    <div className="login-window">
      <div className="login-glow login-glow-a" aria-hidden />
      <div className="login-glow login-glow-b" aria-hidden />

      <header className="login-topbar" data-tauri-drag-region>
        <span className="login-brand">NUVORAOS</span>
        <button type="button" className="login-close" onClick={close} aria-label={t("account.close")}>
          <X size={14} strokeWidth={2} />
        </button>
      </header>

      <main className="login-stage">
        <img className="login-mark" src="/nuvoraos.png" alt="" draggable={false} />
        <h1 className="login-title">{profile ? t("account.who") : t("account.title")}</h1>
        <p className="login-sub">{profile ? t("account.whoDesc") : t("account.sub")}</p>

        <div className={`account-card ${loading ? "is-loading" : ""}`}>
          <div className="account-banner" style={bannerStyle}>
            <span className="account-banner-shade" aria-hidden />
          </div>
          <div className="account-body">
            <div className="account-avatar-wrap">
              {profile?.avatar_url ? (
                <img className="account-avatar" src={profile.avatar_url} alt="" draggable={false} />
              ) : (
                <span className="account-avatar account-avatar-fallback">
                  {profile ? displayName.slice(0, 1).toUpperCase() : "?"}
                </span>
              )}
              <span className="account-badge">
                <DiscordIcon size={12} />
              </span>
            </div>

            {profile ? (
              <>
                <div className="account-name">{displayName}</div>
                <div className="account-handle">@{profile.username}</div>
                <button type="button" className="account-btn primary" onClick={close}>
                  {t("account.continue")}
                </button>
                <button type="button" className="account-link" onClick={signOut}>
                  <LogOut size={11} strokeWidth={2} />
                  {t("account.switch")}
                </button>
              </>
            ) : (
              <>
                <div className="account-name">{loading ? t("account.loading") : t("account.guest")}</div>
                <div className="account-handle">{t("account.guestDesc")}</div>
                <button type="button" className="account-btn discord" onClick={signIn} disabled={busy || loading}>
                  <DiscordIcon size={15} />
                  {busy ? t("account.waiting") : t("account.signIn")}
                </button>
                {error && <div className="account-error">{error}</div>}
              </>
            )}
          </div>
        </div>
      </main>

      <footer className="login-footer">{t("account.footer")}</footer>
    </div>
  );
}
