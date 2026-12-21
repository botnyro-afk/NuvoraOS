import type { ReactNode } from "react";
import { ChevronLeft, Minus, Pause, Play, Plus, RotateCcw, SkipForward, X } from "lucide-react";
import { useT } from "../i18n";
import { WaterTracker } from "./WaterTracker";
import {
  SESSIONS_BEFORE_LONG_BREAK,
  type PomodoroPhase,
  type PomodoroPreset,
  type PomodoroState,
} from "../hooks/usePomodoro";

export type WellbeingTab = "pomodoro" | "breath" | "water";

interface HubIconProps {
  active: boolean;
  running: boolean;
  phase: PomodoroPhase;
  progress: number;
}

export function WellbeingHubIcon({ active, running, phase, progress }: HubIconProps) {
  if (!active) {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 2.5h4" />
        <path d="M12 2.5v2.3" />
        <circle cx="12" cy="13" r="8" />
        <path d="M12 9.2v3.8l2.5 1.8" />
        <path d="M18.6 5.8l1.2-1.2" opacity="0.7" />
      </svg>
    );
  }

  const r = 8.5;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0.03, Math.min(1, progress));
  const dashOffset = c * (1 - clamped);
  const strokeColor =
    phase === "focus" ? "#ff6b4a" : phase === "longBreak" ? "#818cf8" : "#2dd4bf";

  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="pomo-btn-svg">
      <circle cx="12" cy="12" r={r} stroke="currentColor" strokeOpacity="0.22" strokeWidth="2.2" />
      <circle
        cx="12"
        cy="12"
        r={r}
        stroke={strokeColor}
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={dashOffset}
        transform="rotate(-90 12 12)"
        style={{ transition: "stroke-dashoffset 0.4s linear, stroke 0.25s ease" }}
      />
      {running ? (
        <circle cx="12" cy="12" r="2.6" fill={strokeColor} />
      ) : (
        <path d="M10.4 9.5v5l4.2-2.5-4.2-2.5z" fill={strokeColor} />
      )}
    </svg>
  );
}

interface PanelProps {
  tab: WellbeingTab;
  onTabChange: (tab: WellbeingTab) => void;
  pomo: PomodoroState;
  onClose: () => void;
  formatTime: (seconds: number) => string;
  breathContent: ReactNode;
}

const PRESET_LABELS: Array<{ id: PomodoroPreset; labelKey?: string; text?: string }> = [
  { id: "classic", text: "25/5" },
  { id: "deep", text: "50/10" },
  { id: "quick", text: "15/3" },
  { id: "custom", labelKey: "cc.pomo.custom" },
];

export function WellbeingHubPanel({
  tab,
  onTabChange,
  pomo,
  onClose,
  formatTime,
  breathContent,
}: PanelProps) {
  const t = useT();
  const progressPct = pomo.totalSec > 0
    ? Math.max(0, Math.min(100, ((pomo.totalSec - pomo.remainingSec) / pomo.totalSec) * 100))
    : 0;

  const primaryLabel = pomo.running
    ? t("cc.pomo.pause")
    : pomo.hasStarted
    ? t("cc.pomo.resume")
    : t("cc.pomo.start");

  const phaseLabel =
    pomo.phase === "focus"
      ? t("cc.pomo.phaseFocus")
      : pomo.phase === "longBreak"
      ? t("cc.pomo.phaseLongBreak")
      : t("cc.pomo.phaseBreak");

  return (
    <div className={`cc-focus-panel is-${pomo.phase}`} onClick={(e) => e.stopPropagation()}>
      <div className="cc-focus-header">
        <button type="button" className="cc-focus-back" onClick={onClose} title={t("ai.setup.back")}>
          <ChevronLeft size={14} strokeWidth={2.2} />
        </button>

        <div className="cc-wellbeing-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "pomodoro"}
            className={`cc-wellbeing-tab ${tab === "pomodoro" ? "active" : ""}`}
            onClick={() => onTabChange("pomodoro")}
          >
            {t("cc.wellbeing.tabPomodoro")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "breath"}
            className={`cc-wellbeing-tab ${tab === "breath" ? "active" : ""}`}
            onClick={() => onTabChange("breath")}
          >
            {t("cc.wellbeing.tabBreath")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "water"}
            className={`cc-wellbeing-tab ${tab === "water" ? "active" : ""}`}
            onClick={() => onTabChange("water")}
          >
            {t("cc.wellbeing.tabWater")}
          </button>
        </div>

        {tab === "pomodoro" && pomo.completedSessions > 0 && (
          <span
            className="cc-focus-sessions"
            title={t("cc.pomo.sessions", { count: pomo.completedSessions })}
          >
            {pomo.completedSessions} · {pomo.completedFocusMinutes}m
          </span>
        )}
      </div>

      {tab === "pomodoro" ? (
        <div className="cc-pomo-card">
          <div className="cc-pomo-top">
            <div className="cc-pomo-phase-group">
              <span className={`cc-pomo-phase-pill is-${pomo.phase}`}>
                <span className={`cc-pomo-phase-dot${pomo.running ? " pulsing" : ""}`} />
                {phaseLabel}
              </span>
              <span
                className="cc-pomo-cycles"
                title={t("cc.pomo.cycleHint", { count: pomo.cycleIndex, total: SESSIONS_BEFORE_LONG_BREAK })}
                aria-hidden="true"
              >
                {Array.from({ length: SESSIONS_BEFORE_LONG_BREAK }, (_, i) => (
                  <span
                    key={i}
                    className={`cc-pomo-cycle-dot${i < pomo.cycleIndex ? " done" : ""}${i === pomo.cycleIndex && pomo.phase === "focus" && pomo.running ? " live" : ""}`}
                  />
                ))}
              </span>
            </div>
            <div className="cc-pomo-presets">
              {PRESET_LABELS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`cc-pomo-preset-btn ${pomo.preset === item.id ? "active" : ""}`}
                  onClick={() => pomo.selectPreset(item.id)}
                >
                  {item.labelKey ? t(item.labelKey) : item.text}
                </button>
              ))}
            </div>
          </div>

          <div className="cc-pomo-task-row">
            <input
              type="text"
              className="cc-pomo-task-input"
              value={pomo.task}
              onChange={(e) => pomo.setTask(e.target.value)}
              placeholder={t("cc.pomo.taskPlaceholder")}
              maxLength={80}
            />
            {pomo.task && (
              <button
                type="button"
                className="cc-pomo-task-clear"
                onClick={() => pomo.setTask("")}
                aria-label={t("ai.close")}
              >
                <X size={11} />
              </button>
            )}
          </div>

          {pomo.preset === "custom" && (
            <div className="cc-pomo-custom-row">
              <div className="cc-pomo-stepper">
                <span className="cc-pomo-stepper-label">{t("cc.pomo.focusMin")}</span>
                <button type="button" className="cc-pomo-step-btn" onClick={() => pomo.setCustomFocusMin(pomo.customFocusMin - 1)} aria-label="-1">
                  <Minus size={10} />
                </button>
                <span className="cc-pomo-step-val">{pomo.customFocusMin}m</span>
                <button type="button" className="cc-pomo-step-btn" onClick={() => pomo.setCustomFocusMin(pomo.customFocusMin + 1)} aria-label="+1">
                  <Plus size={10} />
                </button>
              </div>
              <div className="cc-pomo-stepper">
                <span className="cc-pomo-stepper-label">{t("cc.pomo.breakMin")}</span>
                <button type="button" className="cc-pomo-step-btn" onClick={() => pomo.setCustomBreakMin(pomo.customBreakMin - 1)} aria-label="-1">
                  <Minus size={10} />
                </button>
                <span className="cc-pomo-step-val">{pomo.customBreakMin}m</span>
                <button type="button" className="cc-pomo-step-btn" onClick={() => pomo.setCustomBreakMin(pomo.customBreakMin + 1)} aria-label="+1">
                  <Plus size={10} />
                </button>
              </div>
              <div className="cc-pomo-stepper">
                <span className="cc-pomo-stepper-label">{t("cc.pomo.longMin")}</span>
                <button type="button" className="cc-pomo-step-btn" onClick={() => pomo.setCustomLongBreakMin(pomo.customLongBreakMin - 5)} aria-label="-5">
                  <Minus size={10} />
                </button>
                <span className="cc-pomo-step-val">{pomo.customLongBreakMin}m</span>
                <button type="button" className="cc-pomo-step-btn" onClick={() => pomo.setCustomLongBreakMin(pomo.customLongBreakMin + 5)} aria-label="+5">
                  <Plus size={10} />
                </button>
              </div>
            </div>
          )}

          <div className="cc-pomo-timer-row">
            <span className="cc-pomo-clock">{formatTime(pomo.remainingSec)}</span>
            <div className="cc-pomo-controls">
              {pomo.hasStarted && (
                <button
                  type="button"
                  className="cc-pomo-extend-btn"
                  onClick={() => pomo.extendCurrent(5)}
                  title={t("cc.pomo.alert.plus5")}
                >
                  +5m
                </button>
              )}
              <button type="button" className="cc-pomo-primary-btn" onClick={pomo.startOrPause}>
                {pomo.running ? <Pause size={12} /> : <Play size={12} />}
                <span>{primaryLabel}</span>
              </button>
              <button
                type="button"
                className="cc-pomo-icon-btn"
                title={t("cc.pomo.skip")}
                onClick={pomo.skipPhase}
              >
                <SkipForward size={13} />
              </button>
              <button
                type="button"
                className="cc-pomo-icon-btn"
                title={t("cc.pomo.reset")}
                onClick={pomo.reset}
                disabled={!pomo.hasStarted}
              >
                <RotateCcw size={13} />
              </button>
            </div>
          </div>

          <div className="cc-pomo-bar-track">
            <div className={`cc-pomo-bar-fill is-${pomo.phase}`} style={{ width: `${progressPct}%` }} />
          </div>

          <div className="cc-pomo-toggles">
            <button
              type="button"
              className={`cc-focus-auto-row ${pomo.autoDnd ? "active" : ""}`}
              onClick={() => pomo.setAutoDnd(!pomo.autoDnd)}
            >
              <span className="cc-focus-auto-check" aria-hidden="true">{pomo.autoDnd ? "✓" : ""}</span>
              <span className="cc-focus-auto-label">{t("cc.pomo.autoDndShort")}</span>
            </button>
            <button
              type="button"
              className={`cc-focus-auto-row ${pomo.autoStartNext ? "active" : ""}`}
              onClick={() => pomo.setAutoStartNext(!pomo.autoStartNext)}
            >
              <span className="cc-focus-auto-check" aria-hidden="true">{pomo.autoStartNext ? "✓" : ""}</span>
              <span className="cc-focus-auto-label">{t("cc.pomo.autoStart")}</span>
            </button>
          </div>
        </div>
      ) : tab === "water" ? (
        <WaterTracker />
      ) : (
        breathContent
      )}
    </div>
  );
}
