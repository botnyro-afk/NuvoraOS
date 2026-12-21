import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import { Minus, Pause, Pin, Play, Plus, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { useT } from "../i18n";
import { PET_PLAY_EVENT } from "../petBehaviour";

export type BreathPhaseKey = "inhale" | "hold" | "exhale" | "rest";
export type BreathPresetKey = "calm" | "box" | "relax" | "energy" | "custom";

type BreathStep = { key: BreathPhaseKey; secs: number };
type CustomPattern = Record<BreathPhaseKey, number>;

const STORAGE_PRESET = "nuvoraos-breath-preset";
const STORAGE_SOUND = "nuvoraos-breath-sound";
const STORAGE_GOAL = "nuvoraos-breath-goal-min";
const STORAGE_CUSTOM = "nuvoraos-breath-custom";

const dayKey = () => {
  const d = new Date();
  return `nuvoraos-breath-stats-${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

const FIXED_PRESETS: Record<Exclude<BreathPresetKey, "custom">, BreathStep[]> = {
  calm: [
    { key: "inhale", secs: 4 },
    { key: "hold", secs: 4 },
    { key: "exhale", secs: 4 },
  ],
  box: [
    { key: "inhale", secs: 4 },
    { key: "hold", secs: 4 },
    { key: "exhale", secs: 4 },
    { key: "rest", secs: 4 },
  ],
  relax: [
    { key: "inhale", secs: 4 },
    { key: "hold", secs: 7 },
    { key: "exhale", secs: 8 },
  ],
  energy: [
    { key: "inhale", secs: 2 },
    { key: "exhale", secs: 2 },
  ],
};

const DEFAULT_CUSTOM: CustomPattern = { inhale: 4, hold: 2, exhale: 6, rest: 0 };

function readCustomPattern(): CustomPattern {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_CUSTOM) || "null");
    if (raw && typeof raw === "object") {
      const clamp = (v: unknown, min: number, max: number, fb: number) => {
        const n = Number(v);
        return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fb;
      };
      return {
        inhale: clamp(raw.inhale, 1, 15, 4),
        hold: clamp(raw.hold, 0, 15, 2),
        exhale: clamp(raw.exhale, 1, 15, 6),
        rest: clamp(raw.rest, 0, 15, 0),
      };
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_CUSTOM;
}

function readTodayStats(): { sessions: number; seconds: number } {
  try {
    const raw = JSON.parse(localStorage.getItem(dayKey()) || "null");
    if (raw && typeof raw === "object") {
      return {
        sessions: Number.isFinite(Number(raw.sessions)) ? Math.max(0, Number(raw.sessions)) : 0,
        seconds: Number.isFinite(Number(raw.seconds)) ? Math.max(0, Number(raw.seconds)) : 0,
      };
    }
  } catch {
    /* ignore */
  }
  return { sessions: 0, seconds: 0 };
}

function saveTodayStats(sessions: number, seconds: number) {
  try {
    localStorage.setItem(dayKey(), JSON.stringify({ sessions, seconds }));
  } catch {
    /* ignore */
  }
}

let audioCtx: AudioContext | null = null;
function getAudioCtx(): AudioContext | null {
  try {
    if (!audioCtx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

function playBowlTone(freq: number, delay = 0, dur = 0.9, peak = 0.036) {
  const ctx = getAudioCtx();
  if (!ctx) return;
  const start = ctx.currentTime + delay + 0.01;
  const osc = ctx.createOscillator();
  const harm = ctx.createOscillator();
  const gain = ctx.createGain();
  const harmGain = ctx.createGain();
  osc.type = "sine";
  harm.type = "sine";
  osc.frequency.setValueAtTime(freq, start);
  harm.frequency.setValueAtTime(freq * 1.498, start); // gentle fifth overtone
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.045);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  harmGain.gain.setValueAtTime(0.0001, start);
  harmGain.gain.exponentialRampToValueAtTime(peak * 0.28, start + 0.03);
  harmGain.gain.exponentialRampToValueAtTime(0.0001, start + dur * 0.65);
  osc.connect(gain);
  harm.connect(harmGain);
  gain.connect(ctx.destination);
  harmGain.connect(ctx.destination);
  osc.start(start);
  harm.start(start);
  osc.stop(start + dur + 0.05);
  harm.stop(start + dur + 0.05);
}

function playBreathCue(phase: BreathPhaseKey) {
  const freqMap: Record<BreathPhaseKey, number> = {
    inhale: 432,
    hold: 528,
    exhale: 342,
    rest: 288,
  };
  playBowlTone(freqMap[phase], 0, 0.85, 0.032);
}

function playCompletionChord() {
  playBowlTone(396, 0, 1.4, 0.034);
  playBowlTone(528, 0.14, 1.5, 0.028);
  playBowlTone(660, 0.28, 1.7, 0.022);
}

const GOAL_OPTIONS = [1, 3, 5, 0] as const; // 0 = infinite
const RING_R = 34;
const RING_C = 2 * Math.PI * RING_R;

interface BreathPanelProps {
  pinned: boolean;
  onTogglePin: () => void;
  onClose: () => void;
}

export const BreathPanel = memo(function BreathPanel({
  pinned,
  onTogglePin,
  onClose,
}: BreathPanelProps) {
  const t = useT();
  const [preset, setPreset] = useState<BreathPresetKey>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_PRESET);
      if (saved === "box" || saved === "relax" || saved === "energy" || saved === "custom") {
        return saved;
      }
    } catch {
      /* ignore */
    }
    return "calm";
  });
  const [custom, setCustom] = useState<CustomPattern>(readCustomPattern);
  const [goalMin, setGoalMin] = useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem(STORAGE_GOAL));
      if (raw === 0 || raw === 1 || raw === 3 || raw === 5) return raw;
    } catch {
      /* ignore */
    }
    return 3;
  });
  const [sound, setSound] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_SOUND) === "true";
    } catch {
      return false;
    }
  });
  const [paused, setPaused] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [stats, setStats] = useState(readTodayStats);
  const statsDayRef = useRef<string>(
    (() => {
      const d = new Date();
      return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    })()
  );

  // Coarse UI state updated only when second/phase/cycle changes (avoids 10-60Hz React renders)
  const [display, setDisplay] = useState({
    phaseIdx: 0,
    phaseKey: "inhale" as BreathPhaseKey,
    left: 4,
    cycles: 0,
    elapsedSecs: 0,
  });

  const phases = useMemo<BreathStep[]>(() => {
    if (preset === "custom") {
      const list: BreathStep[] = [
        { key: "inhale", secs: Math.max(1, custom.inhale) },
        ...(custom.hold > 0 ? [{ key: "hold" as const, secs: custom.hold }] : []),
        { key: "exhale", secs: Math.max(1, custom.exhale) },
        ...(custom.rest > 0 ? [{ key: "rest" as const, secs: custom.rest }] : []),
      ];
      return list;
    }
    return FIXED_PRESETS[preset];
  }, [preset, custom]);

  const totalMs = useMemo(
    () => Math.max(1000, phases.reduce((acc, p) => acc + p.secs * 1000, 0)),
    [phases]
  );

  // Refs for smooth 30fps direct DOM animation without React reconciliation
  const ringRef = useRef<SVGCircleElement | null>(null);
  const orbRef = useRef<HTMLDivElement | null>(null);
  const auraRef = useRef<HTMLDivElement | null>(null);
  const elapsedMsRef = useRef(0);
  const lastFrameRef = useRef(0);
  const lastPaintRef = useRef(0);
  const lastPhaseKeyRef = useRef<string>("");
  const lastDisplayKeyRef = useRef<string>("");
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const phasesRef = useRef(phases);
  phasesRef.current = phases;
  const totalMsRef = useRef(totalMs);
  totalMsRef.current = totalMs;
  const goalMinRef = useRef(goalMin);
  goalMinRef.current = goalMin;

  const paintVisuals = useCallback((ms: number) => {
    const steps = phasesRef.current;
    const cycleTotal = totalMsRef.current;
    const posMs = ms % cycleTotal;
    let cursor = 0;
    let phaseIdx = 0;
    let phasePosMs = 0;
    for (let i = 0; i < steps.length; i++) {
      const dur = steps[i].secs * 1000;
      if (posMs < cursor + dur) {
        phaseIdx = i;
        phasePosMs = posMs - cursor;
        break;
      }
      cursor += dur;
    }
    const step = steps[phaseIdx];
    const stepDurMs = step.secs * 1000;
    const prog = Math.min(1, Math.max(0, phasePosMs / stepDurMs));
    const dashOffset = RING_C * (1 - prog);
    const orbScale =
      step.key === "inhale"
        ? 0.82 + 0.3 * prog
        : step.key === "hold"
        ? 1.12
        : step.key === "exhale"
        ? 1.12 - 0.3 * prog
        : 0.82;

    if (ringRef.current) {
      ringRef.current.style.strokeDashoffset = dashOffset.toFixed(2);
    }
    if (orbRef.current) {
      orbRef.current.style.transform = `scale(${orbScale.toFixed(3)})`;
    }
    if (auraRef.current) {
      auraRef.current.style.transform = `scale(${(orbScale * 1.1).toFixed(3)})`;
    }

    const left = Math.max(1, Math.ceil((stepDurMs - phasePosMs) / 1000));
    const cycles = Math.floor(ms / cycleTotal);
    const elapsedSecs = Math.floor(ms / 1000);
    const phaseId = `${cycles}-${phaseIdx}-${step.key}`;
    if (soundRef.current && lastPhaseKeyRef.current !== phaseId) {
      lastPhaseKeyRef.current = phaseId;
      playBreathCue(step.key);
    } else if (!soundRef.current) {
      lastPhaseKeyRef.current = phaseId;
    }

    const dKey = `${phaseIdx}|${step.key}|${left}|${cycles}|${elapsedSecs}`;
    if (dKey !== lastDisplayKeyRef.current) {
      lastDisplayKeyRef.current = dKey;
      setDisplay({ phaseIdx, phaseKey: step.key, left, cycles, elapsedSecs });
    }
  }, []);

  const resetSession = useCallback(
    (resume = true) => {
      elapsedMsRef.current = 0;
      lastPhaseKeyRef.current = "";
      lastDisplayKeyRef.current = "";
      lastFrameRef.current = performance.now();
      setCompleted(false);
      setPaused(!resume);
      paintVisuals(0);
    },
    [paintVisuals]
  );

  // Local rAF loop capped at ~30fps for direct DOM updates; pauses cleanly when idle/paused/done.
  useEffect(() => {
    paintVisuals(elapsedMsRef.current);
    if (paused || completed) return;

    let raf = 0;
    lastFrameRef.current = performance.now();
    lastPaintRef.current = 0;

    const tick = (now: number) => {
      const dt = Math.min(250, Math.max(0, now - lastFrameRef.current));
      lastFrameRef.current = now;
      elapsedMsRef.current += dt;

      const targetMs = goalMinRef.current > 0 ? goalMinRef.current * 60_000 : 0;
      if (targetMs > 0 && elapsedMsRef.current >= targetMs) {
        elapsedMsRef.current = targetMs;
        paintVisuals(targetMs);
        const addSecs = Math.round(targetMs / 1000);
        const d = new Date();
        const todayKey = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
        const base = statsDayRef.current === todayKey ? stats : readTodayStats();
        statsDayRef.current = todayKey;
        const next = { sessions: base.sessions + 1, seconds: base.seconds + addSecs };
        setStats(next);
        saveTodayStats(next.sessions, next.seconds);
        setCompleted(true);
        if (soundRef.current) playCompletionChord();
        try {
          if (localStorage.getItem("nuvoraos-pet-enabled") !== "false") {
            emit(PET_PLAY_EVENT).catch(() => {});
          }
        } catch {
          /* ignore */
        }
        return;
      }

      if (now - lastPaintRef.current >= 32) {
        lastPaintRef.current = now;
        paintVisuals(elapsedMsRef.current);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [paused, completed, paintVisuals]);

  const selectPreset = (next: BreathPresetKey) => {
    setPreset(next);
    try {
      localStorage.setItem(STORAGE_PRESET, next);
    } catch {
      /* ignore */
    }
    setTimeout(() => resetSession(true), 0);
  };

  const selectGoal = (mins: number) => {
    setGoalMin(mins);
    try {
      localStorage.setItem(STORAGE_GOAL, String(mins));
    } catch {
      /* ignore */
    }
    if (completed) resetSession(true);
  };

  const toggleSound = () => {
    setSound((prev) => {
      const next = !prev;
      if (next) getAudioCtx();
      try {
        localStorage.setItem(STORAGE_SOUND, String(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const updateCustom = (key: BreathPhaseKey, delta: number) => {
    setCustom((prev) => {
      const min = key === "inhale" || key === "exhale" ? 1 : 0;
      const next = { ...prev, [key]: Math.max(min, Math.min(15, prev[key] + delta)) };
      try {
        localStorage.setItem(STORAGE_CUSTOM, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
    elapsedMsRef.current = 0;
    lastPhaseKeyRef.current = "";
    lastDisplayKeyRef.current = "";
    paintVisuals(0);
  };

  const mm = String(Math.floor(display.elapsedSecs / 60)).padStart(2, "0");
  const ss = String(display.elapsedSecs % 60).padStart(2, "0");
  const todayMin = Math.floor(stats.seconds / 60);
  const goalPct =
    goalMin > 0 ? Math.min(100, (display.elapsedSecs / (goalMin * 60)) * 100) : 0;

  return (
    <div
      className={`cc-breath-card is-${completed ? "hold" : display.phaseKey}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="cc-breath-header">
        <div className="cc-breath-presets">
          {(["calm", "box", "relax", "energy", "custom"] as BreathPresetKey[]).map((key) => (
            <button
              key={key}
              type="button"
              className={`cc-breath-preset-btn ${preset === key ? "active" : ""}`}
              onClick={() => selectPreset(key)}
            >
              {t(`cc.breath.preset.${key}`)}
            </button>
          ))}
        </div>
        <div className="cc-breath-actions">
          <button
            type="button"
            className={`cc-breath-icon-btn icon-only ${pinned ? "active" : ""}`}
            title={pinned ? t("cc.breath.unpin") : t("cc.breath.pin")}
            onClick={onTogglePin}
            aria-label={pinned ? t("cc.breath.unpin") : t("cc.breath.pin")}
          >
            <Pin size={11} />
          </button>
          <button
            type="button"
            className={`cc-breath-icon-btn icon-only ${sound ? "active" : ""}`}
            title={t("cc.breath.sound")}
            onClick={toggleSound}
            aria-label={t("cc.breath.sound")}
          >
            {sound ? <Volume2 size={11} /> : <VolumeX size={11} />}
          </button>
        </div>
      </div>

      {preset === "custom" && !completed && (
        <div className="cc-breath-custom-row">
          {(["inhale", "hold", "exhale", "rest"] as BreathPhaseKey[]).map((k) => (
            <div className="cc-breath-custom-item" key={k}>
              <span className="cc-breath-custom-lbl">{t(`cc.breath.short.${k}`)}</span>
              <div className="cc-breath-custom-ctrl">
                <button type="button" onClick={() => updateCustom(k, -1)} aria-label="-1">
                  <Minus size={9} />
                </button>
                <span>{custom[k]}s</span>
                <button type="button" onClick={() => updateCustom(k, 1)} aria-label="+1">
                  <Plus size={9} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {completed ? (
        <div className="cc-breath-complete">
          <div className="cc-breath-complete-badge">✦</div>
          <div className="cc-breath-complete-title">
            {t("cc.breath.completeTitle", { min: goalMin })}
          </div>
          <div className="cc-breath-complete-sub">
            {t("cc.breath.todayStats", { sessions: stats.sessions, min: Math.max(todayMin, goalMin) })}
          </div>
          <div className="cc-breath-complete-actions">
            <button type="button" className="cc-breath-ctrl-btn primary" onClick={() => resetSession(true)}>
              <RotateCcw size={11} />
              <span>{t("cc.breath.again")}</span>
            </button>
            <button type="button" className="cc-breath-ctrl-btn" onClick={onClose}>
              {t("cc.breathClose")}
            </button>
          </div>
        </div>
      ) : (
        <div className="cc-breath-body">
          <div className="cc-breath-ring-wrap">
            <div
              ref={auraRef}
              className={`cc-breath-aura is-${display.phaseKey}`}
            />
            <svg className="cc-breath-ring-svg" viewBox="0 0 80 80" aria-hidden="true">
              <circle className="cc-breath-ring-track" cx="40" cy="40" r={RING_R} />
              <circle
                ref={ringRef}
                className={`cc-breath-ring-prog is-${display.phaseKey}`}
                cx="40"
                cy="40"
                r={RING_R}
                strokeDasharray={RING_C}
                strokeDashoffset={RING_C}
              />
            </svg>
            <div
              ref={orbRef}
              className={`cc-breath-orb is-${display.phaseKey}`}
            >
              <span className="cc-breath-count">{display.left}</span>
            </div>
          </div>

          <div className="cc-breath-meta">
            <span className="cc-breath-phase">{t(`cc.breath.${display.phaseKey}`)}</span>
            <div className="cc-breath-steps">
              {phases.map((st, idx) => (
                <span
                  key={`${st.key}-${idx}`}
                  className={`cc-breath-step-pill ${idx === display.phaseIdx ? "active" : idx < display.phaseIdx ? "done" : ""}`}
                >
                  {st.secs}s
                </span>
              ))}
            </div>
            <span className="cc-breath-cycles">
              {t("cc.breathCycles", { count: display.cycles })} · {mm}:{ss}
              {stats.seconds >= 60 ? ` · ${t("cc.breath.todayMin", { min: todayMin })}` : ""}
            </span>
            <span className="cc-breath-tip">
              {display.cycles >= 2 ? t("cc.breath.great") : t("cc.breath.tip")}
            </span>
          </div>
        </div>
      )}

      {!completed && (
        <div className="cc-breath-footer">
          <div className="cc-breath-goals">
            {GOAL_OPTIONS.map((m) => (
              <button
                key={m}
                type="button"
                className={`cc-breath-goal-btn ${goalMin === m ? "active" : ""}`}
                onClick={() => selectGoal(m)}
              >
                {m === 0 ? "∞" : `${m}m`}
              </button>
            ))}
          </div>
          <div className="cc-breath-footer-btns">
            <button
              type="button"
              className="cc-breath-ctrl-btn"
              onClick={() => {
                if (paused) getAudioCtx();
                setPaused((p) => !p);
              }}
            >
              {paused ? <Play size={10} /> : <Pause size={10} />}
              <span>{paused ? t("cc.breath.resume") : t("cc.breath.pause")}</span>
            </button>
            <button
              type="button"
              className="cc-breath-ctrl-btn"
              onClick={() => resetSession(true)}
            >
              <RotateCcw size={10} />
              <span>{t("cc.breath.reset")}</span>
            </button>
          </div>
        </div>
      )}

      {goalMin > 0 && !completed && (
        <div className="cc-breath-goal-track">
          <div className={`cc-breath-goal-fill is-${display.phaseKey}`} style={{ width: `${goalPct}%` }} />
        </div>
      )}
    </div>
  );
});
