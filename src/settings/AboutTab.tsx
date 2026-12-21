import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { Compass, Download, FlaskConical, RefreshCw, FileDown, Upload, RotateCcw, Trash2, ClipboardCopy, FolderOpen, Crosshair, Image as ImageIcon, Coffee, HeartHandshake, Scale, ShieldCheck, FileCode2, Users } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { SettingRow } from "./SettingRow";
import { useT } from "../i18n";
import { useNuvoraOSLogo } from "../nuvoraosLogo";
import { CONTRIBUTORS } from "../contributors";

interface AboutTabProps {
  appVersion: string;
  autoUpdate: boolean;
  toggleAutoUpdate: () => void;
  prereleaseChannel: boolean;
  togglePrereleaseChannel: () => void;
  updateStatus: string;
  updateVersion: string;
  checkForUpdates: () => void;
  installUpdate: () => void;
  exportStatus: string;
  importStatus: string;
  handleExportSettings: () => void;
  handleImportSettings: () => void;
  resetStatus: string;
  handleResetSettings: () => void;
  uninstallStatus: string;
  uninstallError?: string;
  handleUninstallNuvoraOS: () => void;
}

export function AboutTab({
  appVersion,
  autoUpdate,
  toggleAutoUpdate,
  prereleaseChannel,
  togglePrereleaseChannel,
  updateStatus,
  updateVersion,
  checkForUpdates,
  installUpdate,
  exportStatus,
  importStatus,
  handleExportSettings,
  handleImportSettings,
  resetStatus,
  handleResetSettings,
  uninstallStatus,
  uninstallError,
  handleUninstallNuvoraOS,
}: AboutTabProps) {
  const t = useT();
  const nuvoraosLogo = useNuvoraOSLogo();
  const [diagStatus, setDiagStatus] = useState<"idle" | "working" | "copied" | "error">("idle");
  const [hitboxLogging, setHitboxLogging] = useState(false);
  const [iconStatus, setIconStatus] = useState<"idle" | "working" | "done" | "error">("idle");

  useEffect(() => {
    invoke<boolean>("get_hitbox_logging").then(setHitboxLogging).catch(() => {});
  }, []);

  const copyDiagnostics = async () => {
    setDiagStatus("working");
    try {
      const report = await invoke<string>("get_diagnostics");
      await navigator.clipboard.writeText(report);
      setDiagStatus("copied");
    } catch {
      setDiagStatus("error");
    }
    setTimeout(() => setDiagStatus("idle"), 2500);
  };

  const refreshIconCache = async () => {
    setIconStatus("working");
    try {
      await invoke("clear_icon_cache");
      setIconStatus("done");
    } catch {
      setIconStatus("error");
    }
    setTimeout(() => setIconStatus("idle"), 2500);
  };

  const getIconCacheLabel = () => {
    if (iconStatus === "working") return t("about.icons.working");
    if (iconStatus === "done") return t("about.icons.done");
    if (iconStatus === "error") return t("about.icons.error");
    return t("about.icons");
  };

  const toggleHitboxLogging = () => {
    const next = !hitboxLogging;
    setHitboxLogging(next);
    invoke("set_hitbox_logging", { enabled: next }).catch(() => setHitboxLogging(!next));
  };

  const getDiagLabel = () => {
    if (diagStatus === "working") return t("about.diagnostics.working");
    if (diagStatus === "copied") return t("about.diagnostics.copied");
    if (diagStatus === "error") return t("about.diagnostics.error");
    return t("about.diagnostics.copy");
  };

  const getUpdateLabel = () => {
    switch (updateStatus) {
      case "checking":
        return t("about.update.checking");
      case "available":
        return t("about.update.available", { version: updateVersion });
      case "uptodate":
        return t("about.update.uptodate");
      case "downloading":
        return t("about.update.downloading");
      case "installing":
        return t("about.update.installing");
      case "error":
        return t("about.update.error");
      default:
        return t("about.update.check");
    }
  };

  const getUpdateDesc = () =>
    updateStatus === "available" ? t("about.update.available.desc") : t("about.update.current", { version: appVersion });

  const getPillLabel = () => {
    switch (updateStatus) {
      case "checking":
        return t("about.update.checking");
      case "available":
        return t("about.pill.update", { version: updateVersion });
      case "uptodate":
        return t("about.pill.uptodate");
      case "downloading":
        return t("about.pill.downloading");
      case "installing":
        return t("about.update.installing");
      case "error":
        return t("about.pill.error");
      default:
        return t("about.pill.check");
    }
  };

  const pillBusy = ["checking", "downloading", "installing"].includes(updateStatus);

  const getExportLabel = () => {
    if (exportStatus === "exporting") return t("about.export.working");
    if (exportStatus === "success") return t("about.export.done");
    if (exportStatus === "error") return t("about.pill.error");
    return t("about.export");
  };

  const getImportLabel = () => {
    if (importStatus === "importing") return t("about.import.working");
    if (importStatus === "success") return t("about.import.done");
    if (importStatus === "error") return t("about.pill.error");
    return t("about.import");
  };

  const getResetLabel = () => {
    if (resetStatus === "resetting") return t("about.reset.working");
    if (resetStatus === "confirm") return t("about.confirmAgain");
    return t("about.reset");
  };

  const getResetDesc = () =>
    resetStatus === "confirm" ? t("about.reset.confirm.desc") : t("about.reset.desc");

  const getUninstallLabel = () => {
    if (uninstallStatus === "uninstalling") return t("about.uninstall.working");
    if (uninstallStatus === "confirm") return t("about.confirmAgain");
    if (uninstallStatus === "error") return t("about.uninstall.error");
    return t("about.uninstall");
  };

  const getUninstallDesc = () => {
    if (uninstallStatus === "confirm") return t("about.uninstall.confirm.desc");
    if (uninstallStatus === "error") return uninstallError || t("about.uninstall.error.desc");
    return t("about.uninstall.desc");
  };


  return (
    <div className="about-tab-container">
      <div className="about-header">
        <div className="about-logo-wrap">
          <img src={nuvoraosLogo} className="about-logo" alt="NuvoraOS Logo" />
          <span className="about-flag" title="Türkiye" aria-label="Türkiye">
            <svg viewBox="0 0 60 60" role="img" aria-hidden="true">
              <circle cx="30" cy="30" r="30" fill="#E30A17" />
              <circle cx="26" cy="30" r="11.5" fill="#fff" />
              <circle cx="31.5" cy="30" r="9.2" fill="#E30A17" />
              <polygon
                fill="#fff"
                points="38,25 39.12,28.46 42.76,28.46 39.81,30.59 40.94,34.05 38,31.9 35.06,34.05 36.19,30.59 33.24,28.46 36.88,28.46"
              />
            </svg>
          </span>
        </div>
        <h1 className="about-title">NuvoraOS</h1>
        <p className="about-version">{t("about.version", { version: appVersion || "—" })}</p>
        <button
          className={`update-pill update-pill--${updateStatus || "idle"}`}
          disabled={pillBusy}
          onClick={() => (updateStatus === "available" ? installUpdate() : checkForUpdates())}
        >
          {getPillLabel()}
        </button>
      </div>

      <div className="about-support">
        <span className="about-support-icon" aria-hidden>
          <Coffee size={16} strokeWidth={2.1} />
        </span>
        <div className="about-support-text">
          <p className="about-support-title">{t("about.support.title")}</p>
          <p className="about-support-desc">{t("about.support.desc")}</p>
        </div>
        <div className="about-support-actions">
          <button
            className="about-support-btn about-support-btn--sponsor"
            onClick={() => void openUrl("https://github.com/sponsors/fruyorsan").catch(() => {})}
          >
            <HeartHandshake size={13} aria-hidden />
            {t("about.support.sponsorCta")}
          </button>
          <button
            className="about-support-btn"
            onClick={() => void openUrl("https://buymeacoffee.com/fruyorsan").catch(() => {})}
          >
            <Coffee size={13} aria-hidden />
            {t("about.support.cta")}
          </button>
        </div>
      </div>

      <div className="setting-group-label">{t("about.legal.group")}</div>
      <div className="setting-group">
        <SettingRow
          icon={Scale}
          label={t("about.legal.terms")}
          desc={t("about.legal.terms.desc")}
          action
          onClick={() =>
            void openUrl("https://github.com/botnyro-afk/NuvoraOS/blob/main/TERMS.md").catch(() => {})
          }
        />
        <SettingRow
          icon={ShieldCheck}
          label={t("about.legal.privacy")}
          desc={t("about.legal.privacy.desc")}
          action
          onClick={() =>
            void openUrl("https://github.com/botnyro-afk/NuvoraOS/blob/main/PRIVACY.md").catch(() => {})
          }
        />
        <SettingRow
          icon={FileCode2}
          label={t("about.legal.source")}
          desc={t("about.legal.source.desc")}
          action
          onClick={() =>
            void openUrl("https://github.com/botnyro-afk/NuvoraOS").catch(() => {})
          }
        />
      </div>

      <div className="setting-group-label">{t("about.updates.group")}</div>
      <div className="setting-group">
        <SettingRow icon={Download} label={t("about.autoUpdate")} desc={t("about.autoUpdate.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={autoUpdate} onChange={toggleAutoUpdate} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow icon={FlaskConical} label={t("about.prerelease")} desc={t("about.prerelease.desc")}>
          <label className="toggle-switch">
            <input type="checkbox" checked={prereleaseChannel} onChange={togglePrereleaseChannel} />
            <span className="slider"></span>
          </label>
        </SettingRow>

        <SettingRow
          icon={RefreshCw}
          label={getUpdateLabel()}
          desc={getUpdateDesc()}
          action
          divider={false}
          onClick={pillBusy ? undefined : () => (updateStatus === "available" ? installUpdate() : checkForUpdates())}
        />
      </div>

      <div className="setting-group-label setting-group-label--spaced">
        {t("about.data.group")}
      </div>
      <div className="setting-group">
        <SettingRow icon={Compass} label={t("about.tour")} desc={t("about.tour.desc")} action onClick={() => emit("start-tour")} />
        <SettingRow icon={FileDown} label={getExportLabel()} desc={t("about.export.desc")} action onClick={handleExportSettings} />
        <SettingRow icon={Upload} label={getImportLabel()} desc={t("about.import.desc")} action onClick={handleImportSettings} />
        <SettingRow
          icon={ImageIcon}
          label={getIconCacheLabel()}
          desc={t("about.icons.desc")}
          action
          onClick={refreshIconCache}
        />
        <SettingRow
          icon={RotateCcw}
          label={getResetLabel()}
          desc={getResetDesc()}
          action
          divider={false}
          danger={resetStatus === "confirm"}
          onClick={handleResetSettings}
        />
      </div>

      <div className="setting-group-label setting-group-label--spaced">
        {t("about.diagnostics.group")}
      </div>
      <div className="setting-group">
        <SettingRow
          icon={ClipboardCopy}
          label={getDiagLabel()}
          desc={t("about.diagnostics.desc")}
          action
          onClick={copyDiagnostics}
        />
        <SettingRow icon={FolderOpen} label={t("about.logs")} desc={t("about.logs.desc")} action onClick={() => invoke("open_log_folder").catch(() => {})} />
        <SettingRow
          icon={Crosshair}
          label={t("about.hitbox")}
          desc={t("about.hitbox.desc")}
          divider={false}
        >
          <label className="toggle-switch">
            <input type="checkbox" checked={hitboxLogging} onChange={toggleHitboxLogging} />
            <span className="slider"></span>
          </label>
        </SettingRow>
      </div>

      <div className="setting-group-label setting-group-label--spaced">{t("about.credits.group")}</div>
      <div className="setting-group">
        {CONTRIBUTORS.map((person, index) => (
          <SettingRow
            key={person.github}
            icon={Users}
            label={person.name}
            desc={t(person.roleKey)}
            action
            divider={index < CONTRIBUTORS.length - 1}
            onClick={() => void openUrl(person.github).catch(() => {})}
          />
        ))}
      </div>

      <div className="setting-group-label setting-group-label--spaced">
        {t("about.danger.group")}
      </div>
      <div className="setting-group">
        <SettingRow
          icon={Trash2}
          label={getUninstallLabel()}
          desc={getUninstallDesc()}
          action
          divider={false}
          danger={uninstallStatus === "confirm" || uninstallStatus === "error"}
          onClick={handleUninstallNuvoraOS}
        />
      </div>

      <div className="about-footer">
        <p>{t("about.footer")}</p>
      </div>
    </div>
  );
}
