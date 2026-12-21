import { useCallback, useEffect, useRef, useState } from "react";

export type PomodoroPreset = "classic" | "deep" | "quick" | "custom";
export type PomodoroPhase = "focus" | "break" | "longBreak";

export const SESSIONS_BEFORE_LONG_BREAK = 4;

export const POMODORO_PRESETS: Record<
  Exclude<PomodoroPreset, "custom">,
  { focusMin: number; breakMin: number; longBreakMin: number }
> = {
  classic: { focusMin: 25, breakMin: 5, longBreakMin: 15 },
  deep: { focusMin: 50, breakMin: 10, longBreakMin: 20 },
  quick: { focusMin: 15, breakMin: 3, longBreakMin: 10 },
};

const STORAGE_PRESET = "nuvoraos-pomo-preset";
const STORAGE_CUSTOM_FOCUS = "nuvoraos-pomo-custom-focus";
const STORAGE_CUSTOM_BREAK = "nuvoraos-pomo-custom-break";
const STORAGE_CUSTOM_LONG_BREAK = "nuvoraos-pomo-custom-long-break";
const STORAGE_AUTO_DND = "nuvoraos-pomo-auto-dnd";
const STORAGE_AUTO_START = "nuvoraos-pomo-auto-start";
const STORAGE_TASK = "nuvoraos-pomo-task";

const pomoDayKey = () => {
  const d = new Date();
  return `nuvoraos-pomo-day-${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function readStoredPreset(): PomodoroPreset {
  try {
    const raw = localStorage.getItem(STORAGE_PRESET);
    if (raw === "classic" || raw === "deep" || raw === "quick" || raw === "custom") return raw;
  } catch {
    /* ignore */
  }
  return "classic";
}

function readStoredMinutes(key: string, fallback: number, min: number, max: number): number {
  try {
    const raw = Number(localStorage.getItem(key));
    if (Number.isFinite(raw) && raw >= min) return clampInt(raw, min, max);
  } catch {
    /* ignore */
  }
  return fallback;
}

function readStoredBool(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    /* ignore */
  }
  return fallback;
}

function readStoredTask(): string {
  try {
    return localStorage.getItem(STORAGE_TASK) ?? "";
  } catch {
    return "";
  }
}

function readTodayStats(): { sessions: number; focusMinutes: number } {
  try {
    const raw = JSON.parse(localStorage.getItem(pomoDayKey()) || "null");
    if (raw && typeof raw === "object") {
      return {
        sessions: Math.max(0, Number(raw.sessions) || 0),
        focusMinutes: Math.max(0, Number(raw.focusMinutes) || 0),
      };
    }
  } catch {
    /* ignore */
  }
  return { sessions: 0, focusMinutes: 0 };
}

function writeTodayStats(sessions: number, focusMinutes: number) {
  try {
    localStorage.setItem(pomoDayKey(), JSON.stringify({ sessions, focusMinutes }));
  } catch {
    /* ignore */
  }
}

export function getDurationsSec(
  preset: PomodoroPreset,
  customFocusMin: number,
  customBreakMin: number,
  customLongBreakMin: number
): { focusSec: number; breakSec: number; longBreakSec: number } {
  if (preset === "custom") {
    return {
      focusSec: clampInt(customFocusMin, 1, 120) * 60,
      breakSec: clampInt(customBreakMin, 1, 60) * 60,
      longBreakSec: clampInt(customLongBreakMin, 5, 60) * 60,
    };
  }
  const p = POMODORO_PRESETS[preset];
  return {
    focusSec: p.focusMin * 60,
    breakSec: p.breakMin * 60,
    longBreakSec: p.longBreakMin * 60,
  };
}

export interface UsePomodoroOptions {
  dndActive: boolean;
  setDnd: (enabled: boolean) => Promise<void>;
  onPhaseComplete?: (
    finishedPhase: PomodoroPhase,
    nextPhase: PomodoroPhase,
    nextDurationSec: number
  ) => void;
}

export interface PomodoroState {
  preset: PomodoroPreset;
  phase: PomodoroPhase;
  running: boolean;
  remainingSec: number;
  totalSec: number;
  customFocusMin: number;
  customBreakMin: number;
  customLongBreakMin: number;
  autoDnd: boolean;
  autoStartNext: boolean;
  task: string;
  hasStarted: boolean;
  completedSessions: number;
  completedFocusMinutes: number;
  cycleIndex: number; // 0..3
  startOrPause: () => void;
  reset: () => void;
  skipPhase: () => void;
  extendCurrent: (minutes: number) => void;
  extendPhase: (targetPhase: PomodoroPhase, minutes: number) => void;
  selectPreset: (preset: PomodoroPreset) => void;
  setCustomFocusMin: (minutes: number) => void;
  setCustomBreakMin: (minutes: number) => void;
  setCustomLongBreakMin: (minutes: number) => void;
  setAutoDnd: (enabled: boolean) => void;
  setAutoStartNext: (enabled: boolean) => void;
  setTask: (text: string) => void;
  notifyManualDndToggle: () => void;
}

export function usePomodoro({ dndActive, setDnd, onPhaseComplete }: UsePomodoroOptions): PomodoroState {
  const [preset, setPreset] = useState<PomodoroPreset>(readStoredPreset);
  const [customFocusMin, setCustomFocusMinState] = useState<number>(() =>
    readStoredMinutes(STORAGE_CUSTOM_FOCUS, 25, 1, 120)
  );
  const [customBreakMin, setCustomBreakMinState] = useState<number>(() =>
    readStoredMinutes(STORAGE_CUSTOM_BREAK, 5, 1, 60)
  );
  const [customLongBreakMin, setCustomLongBreakMinState] = useState<number>(() =>
    readStoredMinutes(STORAGE_CUSTOM_LONG_BREAK, 15, 5, 60)
  );
  const [autoDnd, setAutoDndState] = useState<boolean>(() => readStoredBool(STORAGE_AUTO_DND, true));
  const [autoStartNext, setAutoStartNextState] = useState<boolean>(() =>
    readStoredBool(STORAGE_AUTO_START, true)
  );
  const [task, setTaskState] = useState<string>(readStoredTask);

  const initialDurations = getDurationsSec(
    preset,
    customFocusMin,
    customBreakMin,
    customLongBreakMin
  );
  const [phase, setPhase] = useState<PomodoroPhase>("focus");
  const [running, setRunning] = useState(false);
  const [totalSec, setTotalSec] = useState<number>(initialDurations.focusSec);
  const [remainingSec, setRemainingSec] = useState<number>(initialDurations.focusSec);
  const [todayStats, setTodayStats] = useState(readTodayStats);
  const [dayToken, setDayToken] = useState(pomoDayKey);

  const endAtRef = useRef<number | null>(null);
  const remainingSecRef = useRef<number>(remainingSec);
  remainingSecRef.current = remainingSec;
  const totalSecRef = useRef<number>(totalSec);
  totalSecRef.current = totalSec;
  const pomoEnabledDndRef = useRef(false);
  const dndActiveRef = useRef(dndActive);
  dndActiveRef.current = dndActive;
  const setDndRef = useRef(setDnd);
  setDndRef.current = setDnd;
  const onPhaseCompleteRef = useRef(onPhaseComplete);
  onPhaseCompleteRef.current = onPhaseComplete;
  const autoDndRef = useRef(autoDnd);
  autoDndRef.current = autoDnd;
  const autoStartNextRef = useRef(autoStartNext);
  autoStartNextRef.current = autoStartNext;
  const todayStatsRef = useRef(todayStats);
  todayStatsRef.current = todayStats;

  // Roll daily stats over at midnight.
  useEffect(() => {
    const id = window.setInterval(() => {
      const k = pomoDayKey();
      if (k !== dayToken) {
        setDayToken(k);
        setTodayStats(readTodayStats());
      }
    }, 60_000);
    return () => window.clearInterval(id);
  }, [dayToken]);

  const enableDndIfNeeded = useCallback(() => {
    if (!autoDndRef.current) return;
    if (!dndActiveRef.current) {
      pomoEnabledDndRef.current = true;
      void setDndRef.current(true);
    }
  }, []);

  const releaseAutoDnd = useCallback(() => {
    if (pomoEnabledDndRef.current) {
      pomoEnabledDndRef.current = false;
      void setDndRef.current(false);
    }
  }, []);

  const notifyManualDndToggle = useCallback(() => {
    pomoEnabledDndRef.current = false;
  }, []);

  const setAutoDnd = useCallback(
    (enabled: boolean) => {
      setAutoDndState(enabled);
      autoDndRef.current = enabled;
      try {
        localStorage.setItem(STORAGE_AUTO_DND, String(enabled));
      } catch {
        /* ignore */
      }
      if (!enabled) {
        releaseAutoDnd();
      } else if (running && phase === "focus") {
        enableDndIfNeeded();
      }
    },
    [enableDndIfNeeded, phase, releaseAutoDnd, running]
  );

  const setAutoStartNext = useCallback((enabled: boolean) => {
    setAutoStartNextState(enabled);
    autoStartNextRef.current = enabled;
    try {
      localStorage.setItem(STORAGE_AUTO_START, String(enabled));
    } catch {
      /* ignore */
    }
  }, []);

  const setTask = useCallback((text: string) => {
    const clipped = text.slice(0, 80);
    setTaskState(clipped);
    try {
      localStorage.setItem(STORAGE_TASK, clipped);
    } catch {
      /* ignore */
    }
  }, []);

  const finishCurrentPhase = useCallback(
    (finishedPhase: PomodoroPhase) => {
      const { focusSec, breakSec, longBreakSec } = getDurationsSec(
        preset,
        customFocusMin,
        customBreakMin,
        customLongBreakMin
      );
      if (finishedPhase === "focus") {
        const today = pomoDayKey();
        const baseStats = today === dayToken ? todayStatsRef.current : readTodayStats();
        if (today !== dayToken) {
          setDayToken(today);
        }
        const nextSessions = baseStats.sessions + 1;
        const loggedSec = Math.max(focusSec, totalSecRef.current);
        const nextMins = baseStats.focusMinutes + Math.max(1, Math.round(loggedSec / 60));
        todayStatsRef.current = { sessions: nextSessions, focusMinutes: nextMins };
        setTodayStats({ sessions: nextSessions, focusMinutes: nextMins });
        writeTodayStats(nextSessions, nextMins);

        const isLong = nextSessions % SESSIONS_BEFORE_LONG_BREAK === 0;
        const nextPhase: PomodoroPhase = isLong ? "longBreak" : "break";
        const nextDur = isLong ? longBreakSec : breakSec;
        onPhaseCompleteRef.current?.("focus", nextPhase, nextDur);
        releaseAutoDnd();
        setPhase(nextPhase);
        setTotalSec(nextDur);
        setRemainingSec(nextDur);
        if (autoStartNextRef.current) {
          endAtRef.current = Date.now() + nextDur * 1000;
          setRunning(true);
        } else {
          endAtRef.current = null;
          setRunning(false);
        }
      } else {
        onPhaseCompleteRef.current?.(finishedPhase, "focus", focusSec);
        setPhase("focus");
        setTotalSec(focusSec);
        setRemainingSec(focusSec);
        if (autoStartNextRef.current) {
          endAtRef.current = Date.now() + focusSec * 1000;
          setRunning(true);
          enableDndIfNeeded();
        } else {
          endAtRef.current = null;
          setRunning(false);
        }
      }
    },
    [customBreakMin, customFocusMin, customLongBreakMin, enableDndIfNeeded, preset, releaseAutoDnd]
  );

  useEffect(() => {
    if (!running) return;
    if (endAtRef.current === null) {
      endAtRef.current = Date.now() + remainingSecRef.current * 1000;
    }
    const id = window.setInterval(() => {
      const endAt = endAtRef.current;
      if (endAt === null) return;
      const left = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      if (left <= 0) {
        window.clearInterval(id);
        finishCurrentPhase(phase);
      } else {
        setRemainingSec((prev) => (prev === left ? prev : left));
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [finishCurrentPhase, phase, running]);

  const startOrPause = useCallback(() => {
    if (running) {
      const endAt = endAtRef.current;
      if (endAt !== null) {
        setRemainingSec(Math.max(1, Math.ceil((endAt - Date.now()) / 1000)));
      }
      endAtRef.current = null;
      setRunning(false);
      return;
    }
    const { focusSec, breakSec, longBreakSec } = getDurationsSec(
      preset,
      customFocusMin,
      customBreakMin,
      customLongBreakMin
    );
    const defaultForPhase =
      phase === "focus" ? focusSec : phase === "longBreak" ? longBreakSec : breakSec;
    const activeSec = remainingSec > 0 ? remainingSec : defaultForPhase;
    if (remainingSec <= 0) {
      setTotalSec(defaultForPhase);
      setRemainingSec(defaultForPhase);
    }
    endAtRef.current = Date.now() + activeSec * 1000;
    setRunning(true);
    if (phase === "focus") {
      enableDndIfNeeded();
    }
  }, [customBreakMin, customFocusMin, customLongBreakMin, enableDndIfNeeded, phase, preset, remainingSec, running]);

  const reset = useCallback(() => {
    endAtRef.current = null;
    setRunning(false);
    releaseAutoDnd();
    const { focusSec } = getDurationsSec(
      preset,
      customFocusMin,
      customBreakMin,
      customLongBreakMin
    );
    setPhase("focus");
    setTotalSec(focusSec);
    setRemainingSec(focusSec);
  }, [customBreakMin, customFocusMin, customLongBreakMin, preset, releaseAutoDnd]);

  const skipPhase = useCallback(() => {
    const { focusSec, breakSec, longBreakSec } = getDurationsSec(
      preset,
      customFocusMin,
      customBreakMin,
      customLongBreakMin
    );
    if (phase === "focus") {
      releaseAutoDnd();
      const isLong = (todayStatsRef.current.sessions + 1) % SESSIONS_BEFORE_LONG_BREAK === 0;
      const nextDur = isLong ? longBreakSec : breakSec;
      setPhase(isLong ? "longBreak" : "break");
      setTotalSec(nextDur);
      setRemainingSec(nextDur);
      endAtRef.current = running ? Date.now() + nextDur * 1000 : null;
    } else {
      setPhase("focus");
      setTotalSec(focusSec);
      setRemainingSec(focusSec);
      endAtRef.current = running ? Date.now() + focusSec * 1000 : null;
      if (running) {
        enableDndIfNeeded();
      }
    }
  }, [customBreakMin, customFocusMin, customLongBreakMin, enableDndIfNeeded, phase, preset, releaseAutoDnd, running]);

  const extendCurrent = useCallback((minutes: number) => {
    const addSec = clampInt(minutes, 1, 60) * 60;
    setTotalSec((prev) => prev + addSec);
    setRemainingSec((prev) => prev + addSec);
    if (endAtRef.current !== null) {
      endAtRef.current += addSec * 1000;
    }
  }, []);

  const extendPhase = useCallback(
    (targetPhase: PomodoroPhase, minutes: number) => {
      const sec = clampInt(minutes, 1, 120) * 60;
      setPhase(targetPhase);
      setTotalSec(sec);
      setRemainingSec(sec);
      endAtRef.current = Date.now() + sec * 1000;
      setRunning(true);
      if (targetPhase === "focus") {
        enableDndIfNeeded();
      } else {
        releaseAutoDnd();
      }
    },
    [enableDndIfNeeded, releaseAutoDnd]
  );

  const selectPreset = useCallback(
    (nextPreset: PomodoroPreset) => {
      setPreset(nextPreset);
      try {
        localStorage.setItem(STORAGE_PRESET, nextPreset);
      } catch {
        /* ignore */
      }
      endAtRef.current = null;
      setRunning(false);
      releaseAutoDnd();
      const { focusSec } = getDurationsSec(
        nextPreset,
        customFocusMin,
        customBreakMin,
        customLongBreakMin
      );
      setPhase("focus");
      setTotalSec(focusSec);
      setRemainingSec(focusSec);
    },
    [customBreakMin, customFocusMin, customLongBreakMin, releaseAutoDnd]
  );

  const setCustomFocusMin = useCallback(
    (minutes: number) => {
      const next = clampInt(minutes, 1, 120);
      setCustomFocusMinState(next);
      try {
        localStorage.setItem(STORAGE_CUSTOM_FOCUS, String(next));
      } catch {
        /* ignore */
      }
      if (preset === "custom" && phase === "focus" && !running && remainingSec === totalSec) {
        const sec = next * 60;
        setTotalSec(sec);
        setRemainingSec(sec);
      }
    },
    [phase, preset, remainingSec, running, totalSec]
  );

  const setCustomBreakMin = useCallback(
    (minutes: number) => {
      const next = clampInt(minutes, 1, 60);
      setCustomBreakMinState(next);
      try {
        localStorage.setItem(STORAGE_CUSTOM_BREAK, String(next));
      } catch {
        /* ignore */
      }
      if (preset === "custom" && phase === "break" && !running && remainingSec === totalSec) {
        const sec = next * 60;
        setTotalSec(sec);
        setRemainingSec(sec);
      }
    },
    [phase, preset, remainingSec, running, totalSec]
  );

  const setCustomLongBreakMin = useCallback(
    (minutes: number) => {
      const next = clampInt(minutes, 5, 60);
      setCustomLongBreakMinState(next);
      try {
        localStorage.setItem(STORAGE_CUSTOM_LONG_BREAK, String(next));
      } catch {
        /* ignore */
      }
      if (preset === "custom" && phase === "longBreak" && !running && remainingSec === totalSec) {
        const sec = next * 60;
        setTotalSec(sec);
        setRemainingSec(sec);
      }
    },
    [phase, preset, remainingSec, running, totalSec]
  );

  const hasStarted = running || remainingSec < totalSec || phase !== "focus";
  const cycleIndex = todayStats.sessions % SESSIONS_BEFORE_LONG_BREAK;

  return {
    preset,
    phase,
    running,
    remainingSec,
    totalSec,
    customFocusMin,
    customBreakMin,
    customLongBreakMin,
    autoDnd,
    autoStartNext,
    task,
    hasStarted,
    completedSessions: todayStats.sessions,
    completedFocusMinutes: todayStats.focusMinutes,
    cycleIndex,
    startOrPause,
    reset,
    skipPhase,
    extendCurrent,
    extendPhase,
    selectPreset,
    setCustomFocusMin,
    setCustomBreakMin,
    setCustomLongBreakMin,
    setAutoDnd,
    setAutoStartNext,
    setTask,
    notifyManualDndToggle,
  };
}
