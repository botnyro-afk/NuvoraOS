import { StrictMode, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  Cpu,
  Droplet,
  Flame,
  HardDrive,
  Landmark,
  Lock,
  MemoryStick,
  Minus,
  Moon,
  Music,
  Pause,
  Pin,
  PinOff,
  Play,
  Plus,
  RotateCcw,
  SkipBack,
  SkipForward,
  StickyNote,
  Sun,
  Timer,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import { initTheme } from "./theme";
import { initUiFont } from "./uiFont";
import { dateLocale, useT, weekHeader, weekStartsOn } from "./i18n";
import { useWeather } from "./hooks/useWeather";
import { usePrayerTimes } from "./hooks/usePrayerTimes";
import { PRAYER_KEYS } from "./prayerTimes";
import {
  isDesktopWidgetId,
  type DesktopWidgetId,
  type DesktopWidgetsState,
  type WaterSyncPayload,
} from "./desktopWidgets";
import "./widget.css";

interface SystemMetrics {
  cpu: number;
  ram: number;
  disk_free_gb: number;
  net_up: number;
  net_down: number;
  uptime_secs: number;
}

interface MediaInfo {
  title: string;
  artist: string;
  is_playing: boolean;
  has_media: boolean;
  artwork?: string[];
}

const STICKY_NOTE_KEY = "nuvoraos-widget-sticky-note";
const WATER_SYNC_KEY = "nuvoraos-water-sync";
const WATER_GOAL_KEY = "nuvoraos-water-goal";
const WATER_CUP_ML_KEY = "nuvoraos-water-cup-ml";
const WATER_STREAK_KEY = "nuvoraos-water-streak";
const WATER_STREAK_DAY_KEY = "nuvoraos-water-streak-day";

const todayWaterKey = (offsetDays = 0) => {
  const d = new Date();
  if (offsetDays !== 0) d.setDate(d.getDate() + offsetDays);
  return `nuvoraos-water-${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};

function readInt(key: string, fallback: number): number {
  try {
    const n = parseInt(localStorage.getItem(key) ?? "", 10);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  } catch {
    return fallback;
  }
}

function formatBytesSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps < 1024) return `${Math.max(0, Math.round(bps || 0))} B/s`;
  const kb = bps / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB/s`;
  return `${(kb / 1024).toFixed(1)} MB/s`;
}

function formatLiters(ml: number): string {
  if (ml >= 1000) return `${(ml / 1000).toFixed(ml % 100 === 0 ? 1 : 2)}L`;
  return `${ml}ml`;
}

function formatMMSS(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function ClockWidget() {
  const [now, setNow] = useState(() => new Date());
  const [time24h, setTime24h] = useState(
    () => localStorage.getItem("nuvoraos-time-format-24h") !== "false"
  );

  useEffect(() => {
    invoke<Record<string, unknown>>("load_settings")
      .then((s) => {
        if ("nuvoraos-time-format-24h" in s) {
          setTime24h(String(s["nuvoraos-time-format-24h"]) !== "false");
        }
      })
      .catch(() => {});
    const unlisten = listen<{ key: string; value: unknown }>("settings-changed", (e) => {
      if (e.payload.key === "nuvoraos-time-format-24h") {
        setTime24h(String(e.payload.value) !== "false");
      }
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const hours24 = now.getHours();
  const isDay = hours24 >= 6 && hours24 < 19;
  const displayHour = time24h ? hours24 : hours24 % 12 || 12;
  const hh = String(displayHour).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  const ampm = hours24 >= 12 ? "PM" : "AM";
  const dateText = now.toLocaleDateString(dateLocale(), {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const dayPct = Math.min(100, Math.round(((hours24 * 60 + now.getMinutes()) / 1440) * 100));

  return (
    <div className="dw-content">
      <div className="dw-kicker">
        {isDay ? <Sun size={11} /> : <Moon size={11} />}
        <span>{now.toLocaleDateString(dateLocale(), { weekday: "short" })}</span>
      </div>
      <div className="dw-clock-time">
        <span>
          {hh}
          <span className="dw-clock-colon">:</span>
          {mm}
        </span>
        <span className="dw-clock-sec">{ss}</span>
        {!time24h && <span className="dw-clock-ampm">{ampm}</span>}
      </div>
      <div className="dw-clock-foot">
        <div className="dw-clock-date">{dateText}</div>
        <div className="dw-bar-track" style={{ height: 3 }}>
          <div className="dw-bar-fill is-day" style={{ width: `${dayPct}%` }} />
        </div>
      </div>
    </div>
  );
}

function WeatherWidget() {
  const t = useT();
  const { temperature, weatherCondition, weatherIcon: WeatherIcon, cityName, tempUnit } =
    useWeather(true);
  const unit = tempUnit === "fahrenheit" ? "°F" : "°C";

  return (
    <>
      <div className="dw-weather-orb" aria-hidden="true" />
      <div className="dw-content">
        <div className="dw-kicker">
          <span>{t("widget.weather")}</span>
        </div>
        <div className="dw-weather-main">
          <div className="dw-weather-temp">{temperature !== null ? `${temperature}${unit}` : "—"}</div>
          <div className="dw-weather-icon-box">
            <WeatherIcon size={22} strokeWidth={1.8} />
          </div>
        </div>
        <div className="dw-weather-foot">
          <span className="dw-weather-city">{cityName || "—"}</span>
          <span className="dw-weather-cond">{weatherCondition || ""}</span>
        </div>
      </div>
    </>
  );
}

function SystemWidget() {
  const t = useT();
  const [m, setM] = useState<SystemMetrics>({
    cpu: 0,
    ram: 0,
    disk_free_gb: 0,
    net_up: 0,
    net_down: 0,
    uptime_secs: 0,
  });

  useEffect(() => {
    let alive = true;
    const poll = () => {
      if (document.hidden) return;
      invoke<SystemMetrics>("get_system_metrics")
        .then((res) => {
          if (alive) setM(res);
        })
        .catch(() => {});
    };
    poll();
    const id = window.setInterval(poll, 3000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  const cpuPct = Math.max(0, Math.min(100, Math.round(m.cpu)));
  const ramPct = Math.max(0, Math.min(100, Math.round(m.ram)));

  return (
    <div className="dw-content">
      <div className="dw-kicker">
        <Cpu size={11} />
        <span>{t("widget.system")}</span>
      </div>
      <div className="dw-sys-bars">
        <div className="dw-sys-row">
          <div className="dw-sys-row-head">
            <span className="dw-sys-label">
              <Cpu size={11} /> CPU
            </span>
            <span>{cpuPct}%</span>
          </div>
          <div className="dw-bar-track">
            <div className="dw-bar-fill" style={{ width: `${cpuPct}%` }} />
          </div>
        </div>
        <div className="dw-sys-row">
          <div className="dw-sys-row-head">
            <span className="dw-sys-label">
              <MemoryStick size={11} /> RAM
            </span>
            <span>{ramPct}%</span>
          </div>
          <div className="dw-bar-track">
            <div className="dw-bar-fill is-ram" style={{ width: `${ramPct}%` }} />
          </div>
        </div>
      </div>
      <div className="dw-sys-foot">
        <span className="dw-sys-chip">
          <HardDrive size={11} /> {m.disk_free_gb} GB
        </span>
        <span className="dw-sys-chip">
          <ArrowDown size={10} /> {formatBytesSpeed(m.net_down)}
        </span>
        <span className="dw-sys-chip">
          <ArrowUp size={10} /> {formatBytesSpeed(m.net_up)}
        </span>
      </div>
    </div>
  );
}

function MediaWidget() {
  const t = useT();
  const [info, setInfo] = useState<MediaInfo>({
    title: "",
    artist: "",
    is_playing: false,
    has_media: false,
  });

  useEffect(() => {
    const apply = (next: MediaInfo | null) => {
      if (!next) return;
      setInfo((prev) => ({
        ...next,
        artwork:
          next.artwork && next.artwork.length > 0
            ? next.artwork
            : prev.title === next.title
              ? prev.artwork
              : [],
      }));
    };
    invoke<MediaInfo | null>("get_media_info").then(apply).catch(() => {});
    const unlisten = listen<MediaInfo>("media-update", (e) => apply(e.payload));
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  const art = info.artwork?.[0];

  return (
    <>
      {art && (
        <div
          className="dw-media-ambient"
          style={{ backgroundImage: `url(${art})` }}
          aria-hidden="true"
        />
      )}
      <div className="dw-content">
        <div className="dw-media-wrap">
          <div className="dw-media-art">
            {art ? <img src={art} alt="" draggable={false} /> : <Music size={22} strokeWidth={1.7} />}
          </div>
          <div className="dw-media-body">
            <div className="dw-media-meta">
              <div className="dw-media-title">
                {info.has_media && info.title ? info.title : t("widget.noMedia")}
              </div>
              <div className="dw-media-artist">{info.has_media ? info.artist : "—"}</div>
            </div>
            <div className="dw-media-controls" data-no-drag>
              <button
                type="button"
                className="dw-media-btn"
                aria-label={t("media.previous")}
                onClick={() => invoke("media_previous").catch(() => {})}
              >
                <SkipBack size={13} />
              </button>
              <button
                type="button"
                className="dw-media-btn primary"
                aria-label={info.is_playing ? t("media.pause") : t("media.play")}
                onClick={() => {
                  setInfo((prev) => ({ ...prev, is_playing: !prev.is_playing }));
                  invoke("media_play_pause").catch(() => {});
                }}
              >
                {info.is_playing ? <Pause size={14} /> : <Play size={14} />}
              </button>
              <button
                type="button"
                className="dw-media-btn"
                aria-label={t("media.next")}
                onClick={() => invoke("media_next").catch(() => {})}
              >
                <SkipForward size={13} />
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function NoteWidget() {
  const t = useT();
  const [text, setText] = useState(() => localStorage.getItem(STICKY_NOTE_KEY) || "");
  const [savedLabel, setSavedLabel] = useState("");
  const saveTimer = useRef<number | undefined>(undefined);
  const flashTimer = useRef<number | undefined>(undefined);

  const pendingLocalRef = useRef(false);
  const latestTextRef = useRef(text);
  latestTextRef.current = text;

  useEffect(() => {
    invoke<Record<string, unknown>>("load_settings")
      .then((s) => {
        const remote = s[STICKY_NOTE_KEY];
        if (!pendingLocalRef.current && typeof remote === "string") {
          setText(remote);
          latestTextRef.current = remote;
          try {
            localStorage.setItem(STICKY_NOTE_KEY, remote);
          } catch {}
        }
      })
      .catch(() => {});
    const unlisten = listen<{ key: string; value: unknown }>("settings-changed", (e) => {
      if (e.payload.key === STICKY_NOTE_KEY && typeof e.payload.value === "string") {
        // Ignore stale echoes while the user has newer unsaved text locally.
        if (pendingLocalRef.current && e.payload.value !== latestTextRef.current) return;
        setText(e.payload.value);
        latestTextRef.current = e.payload.value;
      }
    });
    return () => {
      unlisten.then((f) => f());
      window.clearTimeout(saveTimer.current);
      window.clearTimeout(flashTimer.current);
    };
  }, []);

  const persist = (val: string) => {
    setText(val);
    latestTextRef.current = val;
    pendingLocalRef.current = true;
    try {
      localStorage.setItem(STICKY_NOTE_KEY, val);
    } catch {}
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      invoke("save_setting", { key: STICKY_NOTE_KEY, value: val })
        .then(() => {
          if (latestTextRef.current === val) pendingLocalRef.current = false;
          setSavedLabel(t("notepad.saved"));
          window.clearTimeout(flashTimer.current);
          flashTimer.current = window.setTimeout(() => setSavedLabel(""), 1400);
        })
        .catch(() => {
          if (latestTextRef.current === val) pendingLocalRef.current = false;
        });
    }, 400);
  };

  return (
    <div className="dw-content">
      <div className="dw-kicker">
        <StickyNote size={11} />
        <span>{t("widget.note")}</span>
      </div>
      <textarea
        data-no-drag
        className="dw-note-textarea"
        placeholder={t("widget.notePlaceholder")}
        value={text}
        onChange={(e) => persist(e.target.value)}
      />
      <div className="dw-note-foot" data-no-drag>
        <span>{savedLabel || `${text.length}`}</span>
        <div className="dw-note-foot-right">
          {text && (
            <button
              type="button"
              className="dw-icon-btn danger"
              style={{ width: 18, height: 18 }}
              title={t("shelf.clear")}
              onClick={() => persist("")}
            >
              <Trash2 size={10} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function WaterWidget() {
  const t = useT();
  const [state, setState] = useState<WaterSyncPayload>(() => {
    const day = todayWaterKey();
    const cupMl = Math.max(100, readInt(WATER_CUP_ML_KEY, 250));
    const goal = Math.max(1, readInt(WATER_GOAL_KEY, 8));
    const ml = readInt(`${day}-ml`, readInt(day, 0) * cupMl);
    const streak = readInt(WATER_STREAK_KEY, 0);
    return { day, ml, goal, cupMl, streak };
  });

  const applySync = useCallback((raw: unknown) => {
    if (!raw) return;
    try {
      const parsed = (typeof raw === "string" ? JSON.parse(raw) : raw) as Partial<WaterSyncPayload>;
      const day = todayWaterKey();
      if (parsed.day !== day) return;
      setState((prev) => ({
        day,
        ml: typeof parsed.ml === "number" ? parsed.ml : prev.ml,
        goal: typeof parsed.goal === "number" && parsed.goal > 0 ? parsed.goal : prev.goal,
        cupMl: typeof parsed.cupMl === "number" && parsed.cupMl >= 100 ? parsed.cupMl : prev.cupMl,
        streak: typeof parsed.streak === "number" ? parsed.streak : prev.streak,
      }));
    } catch {}
  }, []);

  useEffect(() => {
    invoke<Record<string, unknown>>("load_settings")
      .then((s) => applySync(s[WATER_SYNC_KEY]))
      .catch(() => {});
    const unlisten = listen<{ key: string; value: unknown }>("settings-changed", (e) => {
      if (e.payload.key === WATER_SYNC_KEY) applySync(e.payload.value);
    });
    const rollover = window.setInterval(() => {
      const today = todayWaterKey();
      setState((prev) => (prev.day === today ? prev : { ...prev, day: today, ml: 0 }));
    }, 60_000);
    return () => {
      unlisten.then((f) => f());
      window.clearInterval(rollover);
    };
  }, [applySync]);

  const changeMl = (delta: number) => {
    const day = todayWaterKey();
    const curMl = state.day === day ? state.ml : 0;
    const goalMl = state.goal * state.cupMl;
    const nextMl = Math.max(0, Math.min(10000, curMl + delta));
    let nextStreak = state.streak;
    if (nextMl >= goalMl && localStorage.getItem(WATER_STREAK_DAY_KEY) !== day) {
      const prevDay = localStorage.getItem(WATER_STREAK_DAY_KEY);
      nextStreak = prevDay === todayWaterKey(-1) ? nextStreak + 1 : 1;
      try {
        localStorage.setItem(WATER_STREAK_DAY_KEY, day);
        localStorage.setItem(WATER_STREAK_KEY, String(nextStreak));
      } catch {}
    }
    const payload: WaterSyncPayload = {
      day,
      ml: nextMl,
      goal: state.goal,
      cupMl: state.cupMl,
      streak: nextStreak,
    };
    setState(payload);
    try {
      localStorage.setItem(`${day}-ml`, String(nextMl));
      localStorage.setItem(day, String(Math.round(nextMl / state.cupMl)));
      if (nextMl > curMl) localStorage.setItem("nuvoraos-water-last-at", String(Date.now()));
      localStorage.setItem(WATER_SYNC_KEY, JSON.stringify(payload));
    } catch {}
    invoke("save_setting", { key: WATER_SYNC_KEY, value: JSON.stringify(payload) }).catch(() => {});
  };

  const goalMl = state.goal * state.cupMl;
  const pct = Math.min(100, goalMl > 0 ? (state.ml / goalMl) * 100 : 0);

  return (
    <div className="dw-content">
      <div className="dw-kicker">
        <Droplet size={11} style={{ color: "#38bdf8" }} />
        <span>{t("widget.water")}</span>
      </div>
      <div className="dw-water-main">
        <div className="dw-water-val">
          {formatLiters(state.ml)} <span className="dw-water-goal">/ {formatLiters(goalMl)}</span>
        </div>
        {state.streak > 0 && (
          <span className="dw-water-streak">
            <Flame size={11} /> {state.streak}
          </span>
        )}
      </div>
      <div className="dw-bar-track">
        <div className="dw-bar-fill is-water" style={{ width: `${pct}%` }} />
      </div>
      <div className="dw-water-actions" data-no-drag>
        <button
          type="button"
          className="dw-water-btn"
          disabled={state.ml <= 0}
          onClick={() => changeMl(-state.cupMl)}
          aria-label="-"
        >
          <Minus size={11} />
        </button>
        <button
          type="button"
          className="dw-water-btn primary"
          onClick={() => changeMl(state.cupMl)}
        >
          <Plus size={11} /> {state.cupMl}ml
        </button>
      </div>
    </div>
  );
}

function CalendarWidget() {
  const [today, setToday] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => {
      const n = new Date();
      setToday((prev) => (prev.getDate() === n.getDate() ? prev : n));
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const headers = weekHeader("narrow");
  const cells = useMemo(() => {
    const year = today.getFullYear();
    const month = today.getMonth();
    const first = new Date(year, month, 1);
    const startOffset = (first.getDay() - weekStartsOn() + 7) % 7;
    const gridStart = new Date(year, month, 1 - startOffset);
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      return {
        num: d.getDate(),
        inMonth: d.getMonth() === month,
        isToday:
          d.getDate() === today.getDate() &&
          d.getMonth() === today.getMonth() &&
          d.getFullYear() === today.getFullYear(),
      };
    });
  }, [today]);

  const monthTitle = today.toLocaleDateString(dateLocale(), { month: "long", year: "numeric" });

  return (
    <div className="dw-content">
      <div className="dw-cal-head">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <CalendarDays size={12} style={{ color: "var(--nuvoraos-highlight, #60a5fa)" }} />
          {monthTitle}
        </span>
      </div>
      <div className="dw-cal-grid">
        {headers.map((h, i) => (
          <span key={i} className="dw-cal-wd">
            {h}
          </span>
        ))}
        {cells.map((c, i) => (
          <span
            key={i}
            className={`dw-cal-day${c.inMonth ? "" : " is-dim"}${c.isToday ? " is-today" : ""}`}
          >
            {c.num}
          </span>
        ))}
      </div>
    </div>
  );
}

const POMO_MODES = [
  { id: "focus", labelKey: "widget.pomoFocus", secs: 25 * 60 },
  { id: "break", labelKey: "widget.pomoBreak", secs: 5 * 60 },
  { id: "long", labelKey: "widget.pomoLong", secs: 15 * 60 },
] as const;

function PomodoroWidget() {
  const t = useT();
  const [modeIdx, setModeIdx] = useState(0);
  const [remaining, setRemaining] = useState(POMO_MODES[0].secs);
  const [running, setRunning] = useState(false);
  const [doneCount, setDoneCount] = useState(0);

  const cur = POMO_MODES[modeIdx];
  const progress = Math.max(0, Math.min(1, 1 - remaining / cur.secs));
  const r = 27;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - progress);

  const endAtRef = useRef<number | null>(null);
  const completedRef = useRef(false);

  useEffect(() => {
    if (!running) {
      endAtRef.current = null;
      return;
    }
    completedRef.current = false;
    endAtRef.current = Date.now() + remaining * 1000;
    const id = window.setInterval(() => {
      if (endAtRef.current === null) return;
      const left = Math.max(0, Math.ceil((endAtRef.current - Date.now()) / 1000));
      setRemaining(left);
      if (left <= 0 && !completedRef.current) {
        completedRef.current = true;
        endAtRef.current = null;
        setRunning(false);
        if (modeIdx === 0) setDoneCount((c) => Math.min(4, c + 1));
      }
    }, 250);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, modeIdx]);

  const selectMode = (idx: number) => {
    setModeIdx(idx);
    setRunning(false);
    setRemaining(POMO_MODES[idx].secs);
  };

  return (
    <div className="dw-content">
      <div className="dw-kicker">
        <Timer size={11} style={{ color: "var(--nuvoraos-highlight, #60a5fa)" }} />
        <span>{t("widget.pomodoro")}</span>
      </div>
      <div className="dw-pomo-body">
        <div className="dw-pomo-ring">
          <svg width="66" height="66" viewBox="0 0 66 66">
            <circle
              cx="33"
              cy="33"
              r={r}
              fill="none"
              stroke="color-mix(in srgb, var(--nuvoraos-text, #fff) 12%, transparent)"
              strokeWidth="4.5"
            />
            <circle
              cx="33"
              cy="33"
              r={r}
              fill="none"
              stroke={modeIdx === 0 ? "var(--nuvoraos-highlight, #60a5fa)" : "#34d399"}
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeDasharray={circ}
              strokeDashoffset={dashOffset}
              style={{ transition: "stroke-dashoffset 0.35s linear" }}
            />
          </svg>
          <span className="dw-pomo-ring-text">{formatMMSS(remaining)}</span>
        </div>
        <div className="dw-pomo-side" data-no-drag>
          <div className="dw-pomo-modes">
            {POMO_MODES.map((m, i) => (
              <button
                key={m.id}
                type="button"
                className={`dw-chip-btn${modeIdx === i ? " active" : ""}`}
                onClick={() => selectMode(i)}
              >
                {t(m.labelKey)}
              </button>
            ))}
          </div>
          <div className="dw-pomo-actions">
            <button
              type="button"
              className="dw-media-btn primary"
              style={{ flex: 1, height: 26, borderRadius: 8 }}
              onClick={() => {
                if (remaining === 0) setRemaining(cur.secs);
                setRunning((v) => !v);
              }}
            >
              {running ? <Pause size={12} /> : <Play size={12} />}
            </button>
            <button
              type="button"
              className="dw-media-btn"
              style={{ width: 26, height: 26, borderRadius: 8 }}
              onClick={() => {
                setRunning(false);
                setRemaining(cur.secs);
              }}
            >
              <RotateCcw size={12} />
            </button>
          </div>
          <div className="dw-pomo-pips">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={`dw-pomo-pip${i < doneCount ? " done" : ""}`} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function PrayerWidget() {
  const t = useT();
  const prayer = usePrayerTimes(true);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const fmtTime = (d: Date) =>
    `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

  const countdown = useMemo(() => {
    if (!prayer.next) return "—";
    const diffMin = Math.max(0, Math.round((prayer.next.at.getTime() - nowMs) / 60_000));
    const h = Math.floor(diffMin / 60);
    const m = diffMin % 60;
    return h > 0 ? `${h}s ${m}d` : `${m}d`;
  }, [prayer.next, nowMs]);

  return (
    <div className="dw-content">
      <div className="dw-kicker">
        <Landmark size={11} style={{ color: "var(--nuvoraos-highlight, #60a5fa)" }} />
        <span>{t("widget.prayer")}</span>
      </div>
      {prayer.next && prayer.times ? (
        <>
          <div className="dw-prayer-next">
            <span className="dw-prayer-next-name">{t(`prayer.${prayer.next.key}`)}</span>
            <span className="dw-prayer-countdown">{countdown}</span>
          </div>
          <div className="dw-prayer-grid">
            {PRAYER_KEYS.map((k) => {
              const isNext = prayer.next?.key === k;
              return (
                <div key={k} className={`dw-prayer-cell${isNext ? " is-next" : ""}`}>
                  <span className="dw-prayer-cell-name">{t(`prayer.${k}`)}</span>
                  <span className="dw-prayer-cell-time">{fmtTime(prayer.times![k])}</span>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div style={{ fontSize: 11.5, opacity: 0.65 }}>{t("widget.prayerLoading")}</div>
      )}
    </div>
  );
}

function WidgetWindow() {
  const t = useT();
  const rawId = new URLSearchParams(window.location.search).get("id");
  const widgetId: DesktopWidgetId = isDesktopWidgetId(rawId) ? rawId : "clock";
  const [pinned, setPinned] = useState(false);
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    const cleanTheme = initTheme();
    initUiFont();
    return () => {
      if (typeof cleanTheme === "function") cleanTheme();
    };
  }, []);

  useEffect(() => {
    invoke<DesktopWidgetsState>("desktop_widgets_list")
      .then((s) => {
        setPinned(!!s.positions?.[widgetId]?.pinned);
        setLocked(!!s.positions?.[widgetId]?.locked);
      })
      .catch(() => {});
    const unlisten = listen<DesktopWidgetsState>("desktop-widgets-changed", (e) => {
      setPinned(!!e.payload.positions?.[widgetId]?.pinned);
      setLocked(!!e.payload.positions?.[widgetId]?.locked);
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, [widgetId]);

  const handleDragStart = (e: MouseEvent<HTMLDivElement>) => {
    if (locked || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, textarea, input, select, [data-no-drag]")) return;
    getCurrentWindow().startDragging().catch(() => {});
  };

  const togglePin = () => {
    const next = !pinned;
    setPinned(next);
    invoke("desktop_widget_set_pinned", { id: widgetId, pinned: next }).catch(() => {});
  };

  const toggleLock = () => {
    const next = !locked;
    setLocked(next);
    invoke("desktop_widget_set_locked", { id: widgetId, locked: next }).catch(() => {});
  };

  const closeSelf = () => {
    invoke("desktop_widget_toggle", { id: widgetId }).catch(() => {});
  };

  return (
    <div className="dw-root">
      <div
        className={`dw-card${pinned ? " is-pinned" : ""}${locked ? " is-locked" : ""}`}
        onMouseDown={handleDragStart}
      >
        <div
          className={`dw-actions${pinned || locked ? " always-visible" : ""}`}
          data-no-drag
        >
          <button
            type="button"
            className={`dw-icon-btn${locked ? " is-lock-on" : ""}`}
            title={locked ? t("widget.unlock") : t("widget.lock")}
            onClick={toggleLock}
          >
            {locked ? <Lock size={10.5} /> : <Unlock size={10.5} />}
          </button>
          <button
            type="button"
            className={`dw-icon-btn${pinned ? " active" : ""}`}
            title={pinned ? t("widget.pinDesktop") : t("widget.pinTop")}
            onClick={togglePin}
          >
            {pinned ? <PinOff size={10.5} /> : <Pin size={10.5} />}
          </button>
          <button
            type="button"
            className="dw-icon-btn danger"
            title={t("widget.close")}
            onClick={closeSelf}
          >
            <X size={10.5} />
          </button>
        </div>

        {widgetId === "clock" && <ClockWidget />}
        {widgetId === "weather" && <WeatherWidget />}
        {widgetId === "system" && <SystemWidget />}
        {widgetId === "media" && <MediaWidget />}
        {widgetId === "note" && <NoteWidget />}
        {widgetId === "water" && <WaterWidget />}
        {widgetId === "calendar" && <CalendarWidget />}
        {widgetId === "pomodoro" && <PomodoroWidget />}
        {widgetId === "prayer" && <PrayerWidget />}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <WidgetWindow />
  </StrictMode>
);
