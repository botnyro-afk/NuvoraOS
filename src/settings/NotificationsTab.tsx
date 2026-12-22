import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { Bell, AppWindow, EyeOff, FlaskConical, Lock, Sparkles } from "lucide-react";
import { SettingRow } from "./SettingRow";
import { SettingSection } from "./SettingSection";
import { useT } from "../i18n";
import { DEV_UNLOCK, useEntitlements } from "../store/entitlements";

interface NotificationsTabProps {
  notchNotifications: boolean;
  toggleNotchNotifications: () => void;
  notchNotificationsPrivate: boolean;
  toggleNotchNotificationsPrivate: () => void;
  notifKnownApps: string[];
  notifMutedApps: string[];
  toggleNotifApp: (app: string) => void;
  enableAllNotifApps: () => void;
  testNotchNotification: () => void;
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  return (
    <label className="toggle-switch">
      <input type="checkbox" checked={checked} onChange={onChange} />
      <span className="slider"></span>
    </label>
  );
}

export function NotificationsTab({
  notchNotifications,
  toggleNotchNotifications,
  notchNotificationsPrivate,
  toggleNotchNotificationsPrivate,
  notifKnownApps,
  notifMutedApps,
  toggleNotifApp,
  enableAllNotifApps,
  testNotchNotification,
}: NotificationsTabProps) {
  const t = useT();
  const entitlements = useEntitlements();
  // DEV_UNLOCK mirrors the paid themes in development builds; release builds
  // fall back to the real licence state.
  const isPro = DEV_UNLOCK || entitlements.allAccess || entitlements.themes.length > 0 || entitlements.pets;
  const [listenerStatus, setListenerStatus] = useState("");
  const [appIcons, setAppIcons] = useState<Record<string, string>>({});

  useEffect(() => {
    invoke<string>("notifications_listener_status")
      .then(setListenerStatus)
      .catch(() => setListenerStatus("unsupported"));
  }, []);

  // Real app logos for the per-app list: match each notification source
  // against the installed apps the dock already knows how to draw, then ask
  // the icon cache for its picture. A miss keeps the generic window icon.
  useEffect(() => {
    if (!isPro || notifKnownApps.length === 0) return;
    let alive = true;
    void (async () => {
      const apps = await invoke<{ name: string; path: string }[]>("get_installed_apps").catch(
        () => [] as { name: string; path: string }[]
      );
      const next: Record<string, string> = {};
      for (const appName of notifKnownApps) {
        const wanted = appName.toLowerCase();
        const match =
          apps.find((app) => app.name.toLowerCase() === wanted) ??
          apps.find((app) => {
            const name = app.name.toLowerCase();
            return name.includes(wanted) || wanted.includes(name);
          });
        if (!match) continue;
        const icon = await invoke<string | null>("get_app_icon", { path: match.path }).catch(() => null);
        if (icon) next[appName] = icon;
      }
      if (alive) setAppIcons(next);
    })();
    return () => {
      alive = false;
    };
  }, [isPro, notifKnownApps]);

  const requestAccess = async () => {
    const result = await invoke<string>("request_notification_access").catch(() => "unsupported");
    setListenerStatus(result === "allowed" ? "winrt-allowed" : result);
    // Windows only prompts while the answer is still "unspecified"; a denied
    // answer can only be changed on the Settings page.
    if (result !== "allowed") {
      await invoke("open_notification_settings").catch(() => {});
    }
  };

  const statusText = (() => {
    if (listenerStatus === "winrt-allowed") return t("notif.status.allowed");
    if (listenerStatus === "winrt-denied") return t("notif.status.denied");
    if (listenerStatus === "uia-fallback") return t("notif.status.fallback");
    if (listenerStatus) return t("notif.status.unsupported");
    return "";
  })();

  if (!isPro) {
    return (
      <div className="pro-gate">
        <span className="pro-gate-badge">
          <Sparkles size={12} strokeWidth={2.2} aria-hidden /> PRO
        </span>
        <div className="pro-gate-icon">
          <Lock size={26} strokeWidth={1.8} />
        </div>
        <h3>{t("notif.pro.title")}</h3>
        <p>{t("notif.pro.desc")}</p>
        <button type="button" className="pro-gate-btn" onClick={() => void emit("settings-navigate", "store")}>
          {t("notif.pro.cta")}
        </button>
      </div>
    );
  }

  return (
    <>
      <SettingSection id="notif-general" title={t("notif.title")} defaultOpen>
        <SettingRow icon={Bell} label={t("notif.show")} desc={t("notif.show.desc")}>
          <Toggle checked={notchNotifications} onChange={toggleNotchNotifications} />
        </SettingRow>
        <SettingRow icon={EyeOff} label={t("notif.private")} desc={t("notif.private.desc")}>
          <Toggle checked={notchNotificationsPrivate} onChange={toggleNotchNotificationsPrivate} />
        </SettingRow>
        <SettingRow icon={FlaskConical} label={t("notif.test")} desc={t("notif.test.desc")} action onClick={testNotchNotification} />
        {statusText && (
          <div className="notif-status">
            <span>{statusText}</span>
            {(listenerStatus === "winrt-denied" || listenerStatus === "uia-fallback") && (
              <button
                type="button"
                className="notif-status-btn"
                onClick={() => void requestAccess()}
              >
                {t("notif.status.enable")}
              </button>
            )}
          </div>
        )}
      </SettingSection>

      <SettingSection id="notif-apps" title={t("notif.apps")} defaultOpen>
        <p className="notif-apps-desc">{t("notif.apps.desc")}</p>
        {notifKnownApps.length === 0 && (
          <p className="notif-apps-empty">{t("notif.apps.empty")}</p>
        )}
        {notifKnownApps.map((appName, index) => (
          <SettingRow
            key={appName}
            icon={() =>
              appIcons[appName] ? (
                <img className="notif-app-icon" src={appIcons[appName]} alt="" />
              ) : (
                <AppWindow size={14} strokeWidth={1.5} />
              )
            }
            label={appName}
            divider={index < notifKnownApps.length - 1 || notifMutedApps.length > 0}
          >
            <Toggle
              checked={!notifMutedApps.includes(appName)}
              onChange={() => toggleNotifApp(appName)}
            />
          </SettingRow>
        ))}
        {notifMutedApps.length > 0 && (
          <SettingRow icon={Bell} label={t("notif.apps.enableAll")} action divider={false} onClick={enableAllNotifApps} />
        )}
      </SettingSection>
    </>
  );
}
