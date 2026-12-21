import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Bell, Droplet, Flame, Minus, Plus } from "lucide-react";
import { useT } from "../i18n";

const WATER_SYNC_KEY = "nuvoraos-water-sync";

const GOAL_KEY = "nuvoraos-water-goal";
const CUP_ML_KEY = "nuvoraos-water-cup-ml";
const REMINDER_KEY = "nuvoraos-water-reminder-min";
const LAST_AT_KEY = "nuvoraos-water-last-at";
const STREAK_KEY = "nuvoraos-water-streak";
const STREAK_DAY_KEY = "nuvoraos-water-streak-day";

const CUP_SIZES = [200, 250, 330, 500] as const;
const REMINDER_OPTS = [0, 45, 60, 90] as const;

const dayKey = (offsetDays = 0) => {
  const d = new Date();
  if (offsetDays !== 0) d.setDate(d.getDate() + offsetDays);
  return `nuvoraos-water-${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

const mlDayKey = () => `${dayKey()}-ml`;

function readInt(key: string, fallback: number): number {
  try {
    const n = parseInt(localStorage.getItem(key) ?? "", 10);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  } catch {
    return fallback;
  }
}

function formatLiters(ml: number): string {
  if (ml >= 1000) return `${(ml / 1000).toFixed(ml % 100 === 0 ? 1 : 2)}L`;
  return `${ml}ml`;
}

export function bumpWaterIntake(addMl?: number) {
  const cupMl = Math.max(100, readInt(CUP_ML_KEY, 250));
  const goal = Math.max(1, readInt(GOAL_KEY, 8));
  const amount = addMl ?? cupMl;
  const gKey = dayKey();
  const mKey = mlDayKey();
  const curGlasses = readInt(gKey, 0);
  const curMl = readInt(mKey, curGlasses * cupMl);
  const nextMl = Math.max(0, Math.min(10000, curMl + amount));
  const nextGlasses = Math.round(nextMl / cupMl);
  let nextStreak = readInt(STREAK_KEY, 0);
  try {
    localStorage.setItem(mKey, String(nextMl));
    localStorage.setItem(gKey, String(nextGlasses));
    if (nextMl > curMl) localStorage.setItem(LAST_AT_KEY, String(Date.now()));
    if (nextMl >= goal * cupMl && localStorage.getItem(STREAK_DAY_KEY) !== gKey) {
      const prevDay = localStorage.getItem(STREAK_DAY_KEY);
      nextStreak = prevDay === dayKey(-1) ? nextStreak + 1 : 1;
      localStorage.setItem(STREAK_KEY, String(nextStreak));
      localStorage.setItem(STREAK_DAY_KEY, gKey);
    }
    const syncPayload = {
      day: gKey,
      ml: nextMl,
      goal,
      cupMl,
      streak: nextStreak,
    };
    localStorage.setItem(WATER_SYNC_KEY, JSON.stringify(syncPayload));
    invoke("save_setting", { key: WATER_SYNC_KEY, value: JSON.stringify(syncPayload) }).catch(() => {});
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event("nuvoraos-water-updated"));
}

/** Daily water intake: volume (ml / L), glass pips, streak & optional reminder. */
export function WaterTracker() {
  const t = useT();
  const [key, setKey] = useState(dayKey);
  const [cupMl, setCupMl] = useState(() => {
    const v = readInt(CUP_ML_KEY, 250);
    return (CUP_SIZES as readonly number[]).includes(v) ? v : 250;
  });
  const [goal, setGoal] = useState(() => Math.max(1, readInt(GOAL_KEY, 8)));
  const [ml, setMl] = useState(() => {
    const glasses = readInt(dayKey(), 0);
    return readInt(mlDayKey(), glasses * readInt(CUP_ML_KEY, 250));
  });
  const [reminderMin, setReminderMin] = useState(() => {
    const v = readInt(REMINDER_KEY, 0);
    return (REMINDER_OPTS as readonly number[]).includes(v) ? v : 0;
  });
  const [streak, setStreak] = useState(() => readInt(STREAK_KEY, 0));

  const syncFromStorage = useCallback(() => {
    const k = dayKey();
    const curCup = Math.max(100, readInt(CUP_ML_KEY, 250));
    setKey(k);
    const glasses = readInt(k, 0);
    setMl(readInt(`${k}-ml`, glasses * curCup));
    setStreak(readInt(STREAK_KEY, 0));
  }, []);

  useEffect(() => {
    window.addEventListener("nuvoraos-water-updated", syncFromStorage);
    const unlisten = listen<{ key: string; value: unknown }>("settings-changed", (e) => {
      if (e.payload.key !== WATER_SYNC_KEY || !e.payload.value) return;
      try {
        const parsed = (typeof e.payload.value === "string"
          ? JSON.parse(e.payload.value)
          : e.payload.value) as { day?: string; ml?: number; goal?: number; cupMl?: number; streak?: number };
        const k = dayKey();
        if (parsed.day !== k) return;
        const curCup = typeof parsed.cupMl === "number" && parsed.cupMl >= 100 ? parsed.cupMl : Math.max(100, readInt(CUP_ML_KEY, 250));
        const curGoal = typeof parsed.goal === "number" && parsed.goal > 0 ? parsed.goal : Math.max(1, readInt(GOAL_KEY, 8));
        if (typeof parsed.cupMl === "number" && parsed.cupMl >= 100) {
          setCupMl(curCup);
          localStorage.setItem(CUP_ML_KEY, String(curCup));
        }
        if (typeof parsed.goal === "number" && parsed.goal > 0) {
          setGoal(curGoal);
          localStorage.setItem(GOAL_KEY, String(curGoal));
        }
        if (typeof parsed.ml === "number") {
          setMl(parsed.ml);
          localStorage.setItem(`${k}-ml`, String(parsed.ml));
          localStorage.setItem(k, String(Math.round(parsed.ml / curCup)));
          if (parsed.ml >= curGoal * curCup) {
            localStorage.setItem(STREAK_DAY_KEY, k);
          }
        }
        if (typeof parsed.streak === "number") {
          setStreak(parsed.streak);
          localStorage.setItem(STREAK_KEY, String(parsed.streak));
        }
      } catch {
        /* ignore */
      }
    });
    const id = window.setInterval(() => {
      if (dayKey() !== key) syncFromStorage();
    }, 60_000);
    return () => {
      window.removeEventListener("nuvoraos-water-updated", syncFromStorage);
      unlisten.then((f) => f());
      window.clearInterval(id);
    };
  }, [key, syncFromStorage]);

  const goalMl = goal * cupMl;
  const glasses = Math.round((ml / cupMl) * 10) / 10;
  const pct = Math.min(100, goalMl > 0 ? (ml / goalMl) * 100 : 0);
  const done = ml >= goalMl;

  const commitMl = useCallback(
    (nextMlRaw: number, targetGoalMl = goalMl, curCup = cupMl) => {
      const today = dayKey();
      const nextMl = Math.max(0, Math.min(10000, nextMlRaw));
      const nextGlasses = Math.round(nextMl / curCup);
      setKey(today);
      setMl(nextMl);
      try {
        localStorage.setItem(`${today}-ml`, String(nextMl));
        localStorage.setItem(today, String(nextGlasses));
        if (nextMl > ml) localStorage.setItem(LAST_AT_KEY, String(Date.now()));
        if (nextMl >= targetGoalMl && localStorage.getItem(STREAK_DAY_KEY) !== today) {
          const prevDay = localStorage.getItem(STREAK_DAY_KEY);
          const nextStreak = prevDay === dayKey(-1) ? readInt(STREAK_KEY, 0) + 1 : 1;
          localStorage.setItem(STREAK_KEY, String(nextStreak));
          localStorage.setItem(STREAK_DAY_KEY, today);
          setStreak(nextStreak);
          const syncPayload = { day: today, ml: nextMl, goal: Math.round(targetGoalMl / curCup), cupMl: curCup, streak: nextStreak };
          localStorage.setItem(WATER_SYNC_KEY, JSON.stringify(syncPayload));
          invoke("save_setting", { key: WATER_SYNC_KEY, value: JSON.stringify(syncPayload) }).catch(() => {});
        } else {
          const syncPayload = { day: today, ml: nextMl, goal: Math.round(targetGoalMl / curCup), cupMl: curCup, streak };
          localStorage.setItem(WATER_SYNC_KEY, JSON.stringify(syncPayload));
          invoke("save_setting", { key: WATER_SYNC_KEY, value: JSON.stringify(syncPayload) }).catch(() => {});
        }
      } catch {
        /* ignore */
      }
      window.dispatchEvent(new Event("nuvoraos-water-updated"));
    },
    [cupMl, goalMl, ml, streak]
  );

  const changeGoal = (n: number) => {
    const next = Math.max(1, Math.min(20, n));
    setGoal(next);
    try {
      localStorage.setItem(GOAL_KEY, String(next));
    } catch {
      /* ignore */
    }
  };

  const selectCupSize = (size: number) => {
    setCupMl(size);
    try {
      localStorage.setItem(CUP_ML_KEY, String(size));
    } catch {
      /* ignore */
    }
  };

  const selectReminder = (mins: number) => {
    setReminderMin(mins);
    try {
      localStorage.setItem(REMINDER_KEY, String(mins));
      if (mins > 0) localStorage.setItem(LAST_AT_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
  };

  const pipCount = Math.min(10, goal);
  const filledPips = Math.min(pipCount, Math.floor((ml / goalMl) * pipCount + 0.01));

  return (
    <div className="cc-pomo-card cc-water-card">
      <div className="cc-water-row">
        <div className="cc-water-stat">
          <Droplet size={16} className={`cc-water-drop${done ? " done" : ""}`} />
          <div className="cc-water-nums">
            <span className="cc-water-volume">
              {formatLiters(ml)} <span className="cc-water-goal-txt">/ {formatLiters(goalMl)}</span>
            </span>
            <span className="cc-water-sub">
              {glasses}/{goal} {t("cc.water.glassesUnit")}
              {streak > 0 && (
                <span className="cc-water-streak" title={t("cc.water.streak")}>
                  <Flame size={10} /> {streak}
                </span>
              )}
            </span>
          </div>
        </div>
        <div className="cc-pomo-controls">
          <button
            type="button"
            className="cc-pomo-icon-btn"
            onClick={() => commitMl(ml - cupMl)}
            disabled={ml === 0}
            aria-label="-1"
          >
            <Minus size={12} />
          </button>
          <button type="button" className="cc-water-add-btn" onClick={() => commitMl(ml + cupMl)}>
            <Plus size={11} />
            <span>{cupMl}ml</span>
          </button>
          <button
            type="button"
            className="cc-water-add-btn ghost"
            onClick={() => commitMl(ml + 500)}
            title={t("cc.water.bottle")}
          >
            +500
          </button>
        </div>
      </div>

      <div className="cc-water-bar-track">
        <div className={`cc-water-bar-fill${done ? " done" : ""}`} style={{ width: `${pct}%` }} />
      </div>

      <div className="cc-water-pips" aria-hidden="true">
        {Array.from({ length: pipCount }, (_, i) => (
          <span key={i} className={`cc-water-pip${i < filledPips ? " filled" : ""}`} />
        ))}
      </div>

      <div className="cc-water-meta-row">
        <div className="cc-water-chips">
          {CUP_SIZES.map((sz) => (
            <button
              key={sz}
              type="button"
              className={`cc-water-chip${cupMl === sz ? " active" : ""}`}
              onClick={() => selectCupSize(sz)}
            >
              {sz}
            </button>
          ))}
        </div>
        <div className="cc-pomo-stepper">
          <span className="cc-pomo-stepper-label">{done ? t("cc.water.done") : t("cc.water.goal")}</span>
          <button type="button" className="cc-pomo-step-btn" onClick={() => changeGoal(goal - 1)} aria-label="-1">
            <Minus size={10} />
          </button>
          <span className="cc-pomo-step-val">{goal}</span>
          <button type="button" className="cc-pomo-step-btn" onClick={() => changeGoal(goal + 1)} aria-label="+1">
            <Plus size={10} />
          </button>
        </div>
      </div>

      <div className="cc-water-reminder-row">
        <span className="cc-water-rem-label">
          <Bell size={11} />
          {t("cc.water.reminder")}
        </span>
        <div className="cc-water-chips">
          {REMINDER_OPTS.map((m) => (
            <button
              key={m}
              type="button"
              className={`cc-water-chip${reminderMin === m ? " active" : ""}`}
              onClick={() => selectReminder(m)}
            >
              {m === 0 ? t("cc.water.reminderOff") : `${m}m`}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
