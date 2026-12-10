import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  Download,
  ExternalLink,
  Activity,
} from "lucide-react";
import { NotificationAppBadge } from "../components/NotificationIcons";
import { useT } from "../i18n";

interface AppNotificationStatus {
  app: string;
  appName: string;
  registeredInWindows: boolean;
  windowsEnabled: boolean;
  windowOpen: boolean;
  unreadBadge: number;
}

interface NotificationHealth {
  watcherRunning: boolean;
  windowsToastEnabled: boolean;
  windowsSoundEnabled: boolean;
  dbFound: boolean;
  dbReadable: boolean;
  totalSystemToasts: number;
  lastToastApp: string | null;
  lastToastSender: string | null;
  lastToastAgeSecs: number | null;
  capturedSessionCount: number;
  apps: AppNotificationStatus[];
}

function formatAge(secs: number | null, t: (k: string, vars?: Record<string, string | number>) => string): string {
  if (secs === null || secs === undefined) return "";
  if (secs < 60) return t("notch.health.justNow");
  const mins = Math.floor(secs / 60);
  if (mins < 60) return t("notch.health.minsAgo", { count: mins });
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return t("notch.health.hrsAgo", { count: hrs });
  return t("notch.health.daysAgo", { count: Math.floor(hrs / 24) });
}

export function NotificationHealthPanel() {
  const t = useT();
  const [health, setHealth] = useState<NotificationHealth | null>(null);
  const [checking, setChecking] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  const refresh = useCallback(async (showSpinner = false) => {
    if (showSpinner) setChecking(true);
    try {
      const res = await invoke<NotificationHealth>("check_notification_health");
      setHealth(res);
    } catch {
      // ignore on unsupported platforms
    } finally {
      if (showSpinner) setTimeout(() => setChecking(false), 260);
    }
  }, []);

  useEffect(() => {
    void refresh(false);
    const id = window.setInterval(() => void refresh(false), 6000);
    return () => window.clearInterval(id);
  }, [refresh]);

  const handleSyncRecent = async () => {
    setSyncing(true);
    setSyncFeedback(null);
    try {
      const count = await invoke<number>("sync_recent_notifications");
      setSyncFeedback(
        count > 0
          ? t("notch.health.syncedCount", { count })
          : t("notch.health.syncedEmpty")
      );
      await refresh(false);
    } catch {
      setSyncFeedback(t("notch.health.syncedEmpty"));
    } finally {
      setSyncing(false);
      window.setTimeout(() => setSyncFeedback(null), 4000);
    }
  };

  if (!health) return null;

  const systemAllGood = health.windowsToastEnabled && health.dbReadable && health.watcherRunning;

  return (
    <div className="notif-health-card">
      <div className="notif-health-header">
        <div className="notif-health-title-wrap">
          <span className={`notif-health-dot ${systemAllGood ? "ok" : "warn"}`} />
          <div>
            <div className="notif-health-title">{t("notch.health.title")}</div>
            <div className="notif-health-subtitle">
              {systemAllGood ? t("notch.health.statusOk") : t("notch.health.statusWarn")}
            </div>
          </div>
        </div>
        <div className="notif-health-actions">
          <button
            type="button"
            className="notif-health-btn"
            onClick={() => void refresh(true)}
            title={t("notch.health.btnCheck")}
          >
            <RefreshCw size={12} className={checking ? "spin" : ""} />
            <span>{t("notch.health.btnCheck")}</span>
          </button>
          <button
            type="button"
            className="notif-health-btn accent"
            onClick={() => void handleSyncRecent()}
            disabled={syncing}
            title={t("notch.health.btnSyncTip")}
          >
            <Download size={12} />
            <span>{t("notch.health.btnSync")}</span>
          </button>
          <button
            type="button"
            className="notif-health-btn"
            onClick={() => invoke("open_windows_notification_settings").catch(() => {})}
            title={t("notch.health.btnWinSettings")}
          >
            <ExternalLink size={12} />
            <span>{t("notch.health.btnWinSettings")}</span>
          </button>
        </div>
      </div>

      {syncFeedback && <div className="notif-health-feedback">{syncFeedback}</div>}

      <div className="notif-health-grid">
        <div className="notif-health-metric">
          <div className="notif-health-metric-top">
            {health.windowsToastEnabled ? (
              <CheckCircle2 size={13} className="nh-icon ok" />
            ) : (
              <XCircle size={13} className="nh-icon err" />
            )}
            <span className="notif-health-metric-label">{t("notch.health.winToasts")}</span>
          </div>
          <span className={`notif-health-pill ${health.windowsToastEnabled ? "ok" : "err"}`}>
            {health.windowsToastEnabled ? t("notch.health.on") : t("notch.health.off")}
          </span>
        </div>

        <div className="notif-health-metric">
          <div className="notif-health-metric-top">
            {health.dbReadable && health.watcherRunning ? (
              <CheckCircle2 size={13} className="nh-icon ok" />
            ) : (
              <AlertTriangle size={13} className="nh-icon warn" />
            )}
            <span className="notif-health-metric-label">{t("notch.health.dbStream")}</span>
          </div>
          <span className={`notif-health-pill ${health.dbReadable ? "ok" : "warn"}`}>
            {health.dbReadable
              ? t("notch.health.dbActive", { count: health.totalSystemToasts })
              : t("notch.health.dbFallback")}
          </span>
        </div>

        <div className="notif-health-metric wide">
          <div className="notif-health-metric-top">
            <Activity size={13} className="nh-icon info" />
            <span className="notif-health-metric-label">{t("notch.health.lastSystem")}</span>
          </div>
          <span className="notif-health-last-val">
            {health.lastToastApp ? (
              <>
                <strong>{health.lastToastApp}</strong>
                {health.lastToastSender ? ` · ${health.lastToastSender}` : ""}
                {health.lastToastAgeSecs !== null ? (
                  <em className="notif-health-age"> ({formatAge(health.lastToastAgeSecs, t)})</em>
                ) : null}
              </>
            ) : (
              t("notch.health.noRecentToast")
            )}
          </span>
        </div>
      </div>

      <div className="notif-health-apps">
        {health.apps.map((item) => {
          const isOk = (item.registeredInWindows && item.windowsEnabled) || item.windowOpen;
          const isDisabledInWin = item.registeredInWindows && !item.windowsEnabled;
          const stateText = isDisabledInWin
            ? t("notch.health.appBlocked")
            : item.registeredInWindows && item.windowsEnabled
            ? item.windowOpen
              ? t("notch.health.appSystemAndWin")
              : t("notch.health.appSystemReady")
            : item.windowOpen
            ? t("notch.health.appWindowActive")
            : t("notch.health.appIdle");

          return (
            <div key={item.app} className="notif-health-app-chip">
              <NotificationAppBadge app={item.app} size={22} iconSize={13} />
              <div className="notif-health-app-info">
                <div className="notif-health-app-name">
                  <span>{item.appName}</span>
                  {item.unreadBadge > 0 && (
                    <span className="notif-health-unread">{item.unreadBadge}</span>
                  )}
                </div>
                <span
                  className={`notif-health-app-state ${
                    isDisabledInWin ? "err" : isOk ? "ok" : "muted"
                  }`}
                >
                  {stateText}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
