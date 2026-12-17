import { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { motion, AnimatePresence } from "framer-motion";
import {
  AppWindow,
  Gamepad2,
  Image,
  FileText,
  Film,
  Archive,
  Package,
  Code2,
  Folder,
  RefreshCw,
  RotateCcw,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Sparkles,
} from "lucide-react";
import { SettingSection } from "./SettingSection";
import { SettingRow } from "./SettingRow";
import { RobotIcon, RobotSortingMachineSvg, type RobotState } from "../components/RobotSvg";
import { useT } from "../i18n";

export interface DesktopFileItem {
  name: string;
  ext: string;
  isShortcut: boolean;
  sizeBytes: number;
}

export interface DesktopCategoryGroup {
  id: string;
  folderName: string;
  count: number;
  items: DesktopFileItem[];
}

export interface DesktopScanResult {
  desktopPath: string;
  totalItems: number;
  existingFolders: number;
  categories: DesktopCategoryGroup[];
  canUndo: boolean;
  lastOrganizedAt?: number | null;
}

export interface DesktopCleanReport {
  movedCount: number;
  foldersCreated: number;
  canUndo: boolean;
  categoriesMoved: DesktopCategoryGroup[];
}

const CATEGORY_META: Record<string, { icon: typeof AppWindow; color: string; bg: string }> = {
  applications: { icon: AppWindow, color: "#60A5FA", bg: "rgba(96, 165, 250, 0.16)" },
  games: { icon: Gamepad2, color: "#A78BFA", bg: "rgba(167, 139, 250, 0.16)" },
  images: { icon: Image, color: "#34D399", bg: "rgba(52, 211, 153, 0.16)" },
  documents: { icon: FileText, color: "#FBBF24", bg: "rgba(251, 191, 36, 0.16)" },
  media: { icon: Film, color: "#F472B6", bg: "rgba(244, 114, 182, 0.16)" },
  archives: { icon: Archive, color: "#FB923C", bg: "rgba(251, 146, 60, 0.16)" },
  installers: { icon: Package, color: "#38BDF8", bg: "rgba(56, 189, 248, 0.16)" },
  code: { icon: Code2, color: "#4ADE80", bg: "rgba(74, 222, 128, 0.16)" },
  other: { icon: Folder, color: "#9CA3AF", bg: "rgba(156, 163, 175, 0.16)" },
};

export function CleanerTab() {
  const t = useT();
  const [includeShortcuts, setIncludeShortcuts] = useState(
    () => localStorage.getItem("nectar-cleaner-shortcuts") !== "false"
  );
  const [separateGames, setSeparateGames] = useState(
    () => localStorage.getItem("nectar-cleaner-games") !== "false"
  );
  const [scan, setScan] = useState<DesktopScanResult | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expandedCat, setExpandedCat] = useState<string | null>(null);
  const [robotState, setRobotState] = useState<RobotState>("idle");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const lang = localStorage.getItem("nectar-language") || navigator.language || "tr";

  const runScan = useCallback(async (shortcutsVal = includeShortcuts, gamesVal = separateGames) => {
    setErrorMsg(null);
    setRobotState("scanning");
    try {
      const res = await invoke<DesktopScanResult>("scan_desktop", {
        includeShortcuts: shortcutsVal,
        separateGames: gamesVal,
        lang,
      });
      setScan(res);
      setSelected(new Set(res.categories.map((c) => c.id)));
      setTimeout(() => setRobotState("idle"), 350);
    } catch (e) {
      setErrorMsg(String(e));
      setRobotState("idle");
    }
  }, [includeShortcuts, separateGames, lang]);

  useEffect(() => {
    runScan();
  }, [runScan]);

  const toggleCategory = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleOrganize = async () => {
    if (!scan || selected.size === 0 || robotState === "sorting") return;
    setErrorMsg(null);
    setStatusMessage(null);
    setRobotState("sorting");
    try {
      // Allow the animated robot sorting sequence to play smoothly for at least 950ms
      const [report] = await Promise.all([
        invoke<DesktopCleanReport>("organize_desktop", {
          includeShortcuts,
          separateGames,
          selectedCategories: Array.from(selected),
          lang,
        }),
        new Promise((r) => setTimeout(r, 950)),
      ]);
      setRobotState("done");
      setStatusMessage(
        t("cleaner.status.organized", {
          count: report.movedCount,
          folders: report.foldersCreated,
        })
      );
      const updated = await invoke<DesktopScanResult>("scan_desktop", {
        includeShortcuts,
        separateGames,
        lang,
      });
      setScan(updated);
      setSelected(new Set(updated.categories.map((c) => c.id)));
      setTimeout(() => setRobotState("idle"), 2600);
    } catch (e) {
      setErrorMsg(String(e));
      setRobotState("idle");
    }
  };

  const handleUndo = async () => {
    if (robotState === "sorting") return;
    setErrorMsg(null);
    setStatusMessage(null);
    setRobotState("sorting");
    try {
      const [restored] = await Promise.all([
        invoke<number>("undo_desktop_organize"),
        new Promise((r) => setTimeout(r, 700)),
      ]);
      setRobotState("done");
      setStatusMessage(t("cleaner.status.undone", { count: restored }));
      const updated = await invoke<DesktopScanResult>("scan_desktop", {
        includeShortcuts,
        separateGames,
        lang,
      });
      setScan(updated);
      setSelected(new Set(updated.categories.map((c) => c.id)));
      setTimeout(() => setRobotState("idle"), 2200);
    } catch (e) {
      setErrorMsg(String(e));
      setRobotState("idle");
    }
  };

  const selectedCount = (scan?.categories ?? [])
    .filter((c) => selected.has(c.id))
    .reduce((sum, c) => sum + c.count, 0);

  return (
    <>
      <div className="cleaner-hero">
        <RobotSortingMachineSvg state={robotState} />
        <div className="cleaner-hero-info">
          <div className="cleaner-hero-badge">
            <RobotIcon size={13} />
            <span>{t("cleaner.badge")}</span>
          </div>
          <h3 className="cleaner-hero-title">{t("cleaner.title")}</h3>
          <p className="cleaner-hero-desc">{t("cleaner.desc")}</p>
          {scan && (
            <div className="cleaner-stats-row">
              <span className="cleaner-stat-chip">
                <b>{scan.totalItems}</b> {t("cleaner.stats.items")}
              </span>
              <span className="cleaner-stat-chip">
                <b>{scan.categories.length}</b> {t("cleaner.stats.categories")}
              </span>
              <span className="cleaner-stat-chip muted">
                <b>{scan.existingFolders}</b> {t("cleaner.stats.foldersKept")}
              </span>
            </div>
          )}
          <div className="cleaner-actions-row">
            <button
              type="button"
              className="cleaner-btn cleaner-btn-primary"
              disabled={!scan || selectedCount === 0 || robotState === "sorting"}
              onClick={handleOrganize}
            >
              <Sparkles size={14} />
              <span>
                {robotState === "sorting"
                  ? t("cleaner.btn.sorting")
                  : t("cleaner.btn.organize", { count: selectedCount })}
              </span>
            </button>
            <button
              type="button"
              className="cleaner-btn cleaner-btn-secondary"
              disabled={robotState === "sorting"}
              onClick={() => runScan()}
            >
              <RefreshCw size={13} className={robotState === "scanning" ? "spin" : ""} />
              <span>{t("cleaner.btn.scan")}</span>
            </button>
            {scan?.canUndo && (
              <button
                type="button"
                className="cleaner-btn cleaner-btn-undo"
                disabled={robotState === "sorting"}
                onClick={handleUndo}
              >
                <RotateCcw size={13} />
                <span>{t("cleaner.btn.undo")}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <AnimatePresence>
        {statusMessage && (
          <motion.div
            className="cleaner-banner success"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
          >
            <CheckCircle2 size={15} />
            <span>{statusMessage}</span>
          </motion.div>
        )}
        {errorMsg && (
          <motion.div
            className="cleaner-banner error"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
          >
            <span>{errorMsg}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <SettingSection id="cleaner-options" title={t("cleaner.section.options")} defaultOpen>
        <SettingRow icon={AppWindow} label={t("cleaner.includeShortcuts")} desc={t("cleaner.includeShortcuts.desc")}>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={includeShortcuts}
              onChange={() => {
                const next = !includeShortcuts;
                setIncludeShortcuts(next);
                localStorage.setItem("nectar-cleaner-shortcuts", String(next));
                runScan(next, separateGames);
              }}
            />
            <span className="slider"></span>
          </label>
        </SettingRow>
        <SettingRow icon={Gamepad2} label={t("cleaner.separateGames")} desc={t("cleaner.separateGames.desc")} divider={false}>
          <label className="toggle-switch">
            <input
              type="checkbox"
              checked={separateGames}
              disabled={!includeShortcuts}
              onChange={() => {
                const next = !separateGames;
                setSeparateGames(next);
                localStorage.setItem("nectar-cleaner-games", String(next));
                runScan(includeShortcuts, next);
              }}
            />
            <span className="slider"></span>
          </label>
        </SettingRow>
      </SettingSection>

      <SettingSection id="cleaner-categories" title={t("cleaner.section.preview")} defaultOpen>
        {!scan || scan.categories.length === 0 ? (
          <div className="cleaner-empty-state">
            <CheckCircle2 size={20} />
            <span>{t("cleaner.empty")}</span>
          </div>
        ) : (
          <div className="cleaner-cat-list">
            {scan.categories.map((cat) => {
              const meta = CATEGORY_META[cat.id] ?? CATEGORY_META.other;
              const Icon = meta.icon;
              const isChecked = selected.has(cat.id);
              const isOpen = expandedCat === cat.id;

              return (
                <div key={cat.id} className={`cleaner-cat-card ${isChecked ? "selected" : ""}`}>
                  <div className="cleaner-cat-head" onClick={() => setExpandedCat(isOpen ? null : cat.id)}>
                    <label className="cleaner-cat-check" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleCategory(cat.id)}
                      />
                    </label>
                    <div className="cleaner-cat-icon" style={{ color: meta.color, background: meta.bg }}>
                      <Icon size={15} />
                    </div>
                    <div className="cleaner-cat-text">
                      <span className="cleaner-cat-name">{cat.folderName}</span>
                      <span className="cleaner-cat-sub">
                        {cat.items.slice(0, 3).map((i) => i.name).join(", ")}
                        {cat.items.length > 3 ? ` +${cat.items.length - 3}` : ""}
                      </span>
                    </div>
                    <span className="cleaner-cat-count" style={{ color: meta.color, background: meta.bg }}>
                      {cat.count}
                    </span>
                    <span className="cleaner-cat-chevron">
                      {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    </span>
                  </div>

                  <AnimatePresence>
                    {isOpen && (
                      <motion.div
                        className="cleaner-cat-items"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.16 }}
                      >
                        {cat.items.map((item) => (
                          <span key={item.name} className="cleaner-file-chip">
                            {item.name}
                          </span>
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        )}
      </SettingSection>
    </>
  );
}
