import { useState, type FormEvent } from "react";
import { emit } from "@tauri-apps/api/event";
import { Compass, Crown, Download, FlaskConical, KeyRound, RefreshCw, FileDown, Upload, RotateCcw, Trash2 } from "lucide-react";
import { SettingRow } from "./SettingRow";
import { ProBadge } from "./ProBadge";
import type { LicenseStatus } from "../license";
import { useT } from "../i18n";

interface AboutTabProps {
  appVersion: string;
  license: LicenseStatus;
  onActivateLicense: (key: string) => Promise<LicenseStatus>;
  onDeactivateLicense: () => Promise<LicenseStatus>;
  autoUpdate: boolean;
  toggleAutoUpdate: () => void;
  prereleaseChannel: boolean;
  togglePrereleaseChannel: () => void;
  updateStatus: string;
  updateVersion: string;
  updateProgress?: number | null;
  updateError?: string;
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
  handleUninstallNectar: () => void;
}

export function AboutTab({
  appVersion,
  license,
  onActivateLicense,
  onDeactivateLicense,
  autoUpdate,
  toggleAutoUpdate,
  prereleaseChannel,
  togglePrereleaseChannel,
  updateStatus,
  updateVersion,
  updateProgress,
  updateError,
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
  handleUninstallNectar,
}: AboutTabProps) {
  const t = useT();
  const [licenseInput, setLicenseInput] = useState("");
  const [licenseError, setLicenseError] = useState("");
  const [licenseMessage, setLicenseMessage] = useState("");
  const [licenseBusy, setLicenseBusy] = useState(false);

  const handleActivateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = licenseInput.trim();
    if (!trimmed) {
      setLicenseError(t("pro.error.empty"));
      return;
    }
    setLicenseBusy(true);
    setLicenseError("");
    setLicenseMessage("");
    try {
      await onActivateLicense(trimmed);
      setLicenseInput("");
      setLicenseMessage(t("pro.activated"));
    } catch (err) {
      setLicenseError(typeof err === "string" ? err : (err as Error)?.message || t("pro.error.invalid"));
    } finally {
      setLicenseBusy(false);
    }
  };

  const handleDeactivate = async () => {
    setLicenseBusy(true);
    setLicenseError("");
    setLicenseMessage("");
    try {
      await onDeactivateLicense();
    } catch (err) {
      setLicenseError(typeof err === "string" ? err : (err as Error)?.message || "");
    } finally {
      setLicenseBusy(false);
    }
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
        return typeof updateProgress === "number"
          ? `${t("about.update.downloading")} (${updateProgress}%)`
          : t("about.update.downloading");
      case "installing":
        return t("about.update.installing");
      case "error":
        return t("about.update.error");
      default:
        return t("about.update.check");
    }
  };

  const getUpdateDesc = () => {
    if (updateStatus === "available") return t("about.update.available.desc");
    if (updateStatus === "error" && updateError) return updateError;
    return t("about.update.current", { version: appVersion });
  };

  const getPillLabel = () => {
    switch (updateStatus) {
      case "checking":
        return t("about.update.checking");
      case "available":
        return t("about.pill.update", { version: updateVersion });
      case "uptodate":
        return t("about.pill.uptodate");
      case "downloading":
        return typeof updateProgress === "number"
          ? `${t("about.pill.downloading")} (${updateProgress}%)`
          : t("about.pill.downloading");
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
    return t("about.export");
  };

  const getImportLabel = () => {
    if (importStatus === "importing") return t("about.import.working");
    if (importStatus === "success") return t("about.import.done");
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
        <img src="/nectar.png" className="about-logo" alt="NuvoraOS Logo" />
        <h1 className="about-title" style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
          NuvoraOS
          {license.isPro && <ProBadge />}
        </h1>
        <p className="about-version">{t("about.version", { version: appVersion || "—" })}</p>
        <button
          className={`update-pill update-pill--${updateStatus || "idle"}`}
          disabled={pillBusy}
          onClick={() => (updateStatus === "available" ? installUpdate() : checkForUpdates())}
        >
          {getPillLabel()}
        </button>
      </div>

      <div className="setting-group-label" style={{ display: "flex", alignItems: "center", gap: "6px" }}>
        <span>{t("pro.section.title")}</span>
        <ProBadge small />
      </div>
      <div className="setting-group" style={{ marginBottom: "18px" }}>
        <div className="setting-item" style={{ flexDirection: "column", alignItems: "stretch", gap: "10px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <div className="setting-icon-bg">
                <Crown size={14} strokeWidth={1.5} />
              </div>
              <div className="setting-info">
                <span className="setting-label">
                  {license.isPro ? t("pro.status.active") : t("pro.status.free")}
                </span>
                <span className="setting-desc">
                  {license.isPro
                    ? `${t("pro.licenseKey")}: ${license.maskedKey ?? "NUVORA-PRO"}`
                    : t("pro.status.freeDesc")}
                </span>
              </div>
            </div>
            {license.isPro && (
              <button
                type="button"
                className="pro-btn pro-btn-secondary"
                disabled={licenseBusy}
                onClick={handleDeactivate}
              >
                {t("pro.deactivate")}
              </button>
            )}
          </div>

          {!license.isPro && (
            <form onSubmit={handleActivateSubmit} className="pro-inline-form">
              <div className="pro-key-input-wrap" style={{ flex: 1 }}>
                <KeyRound size={14} strokeWidth={1.75} className="pro-key-icon" />
                <input
                  type="text"
                  className="pro-key-input"
                  placeholder="NUVORA-XXXX-XXXX-XXXX-XXXX-XXXX"
                  value={licenseInput}
                  onChange={(e) => {
                    setLicenseInput(e.target.value);
                    if (licenseError) setLicenseError("");
                  }}
                  spellCheck={false}
                />
              </div>
              <button type="submit" className="pro-btn pro-btn-primary" disabled={licenseBusy}>
                {licenseBusy ? t("pro.activating") : t("pro.activate")}
              </button>
            </form>
          )}

          {licenseError && <p className="pro-error-text" style={{ margin: 0 }}>{licenseError}</p>}
          {licenseMessage && <p className="pro-success-text" style={{ margin: 0 }}>{licenseMessage}</p>}
        </div>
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
          onClick={() => {
            if (pillBusy) return;
            if (updateStatus === "available") installUpdate();
            else checkForUpdates();
          }}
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
          onClick={handleUninstallNectar}
        />
      </div>

      <div className="about-footer">
        <p>{t("about.footer")}</p>
      </div>
    </div>
  );
}
