import { StrictMode, useState, useEffect, useRef, useCallback, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { motion, AnimatePresence } from "framer-motion";
import { listen, emit } from "@tauri-apps/api/event";
import { hydrateStorageFromSettings } from "./storage";
import { invoke } from "@tauri-apps/api/core";
import { useSettingsSync } from "./hooks/useSettingsSync";
import { useTrailingThrottle } from "./hooks/useTrailingThrottle";
import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Check, ChevronRight } from "lucide-react";
import { AudioOutputIcon, MixerIcon, SpeakerIcon } from "./icons";
import { useT } from "./i18n";
import "./Overlay.css";
import "./surfaces.css";
import { SurfaceShape } from "./components/SurfaceShape";
import { initTheme } from "./theme";
import { setVisibleInterval } from "./hooks/visibleInterval";
import { initPerfMode, isGameCompatActive } from "./perfMode";
import { useNuvoraOSLogo } from "./nuvoraosLogo";

// â”€â”€â”€ App Volume Mixer â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

interface AudioSession {
  pid: number;
  name: string;
  process_path: string | null;
  volume: number;
  is_muted: boolean;
}

interface OutputDevice {
  id: string;
  name: string;
  is_default: boolean;
}

function MixerTile({
  session,
  onVolumeChange,
  onMuteToggle,
  draggingRef
}: {
  session: AudioSession;
  onVolumeChange: (pid: number, volume: number) => void;
  onMuteToggle: (pid: number) => void;
  draggingRef: { current: number | null };
}) {
  const t = useT();
  const [icon, setIcon] = useState<string | null>(null);
  const [showPercentage, setShowPercentage] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const percentageTimeoutRef = useRef<any>(null);
  const lastPercentageRef = useRef<number | null>(null);

  useEffect(() => {
    if (!session.process_path) return;
    let alive = true;
    invoke<string | null>("get_app_icon", {
      path: session.process_path,
      name: session.name,
      hwnd: null
    })
      .then((data) => {
        if (alive) setIcon(data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [session.process_path, session.name]);

  const percentage = Math.round((session.is_muted ? 0 : session.volume) * 100);

  // Show the percentage instead of the logo while the volume changes.
  useEffect(() => {
    const previous = lastPercentageRef.current;
    lastPercentageRef.current = percentage;
    if (previous === null || previous === percentage) return;
    setShowPercentage(true);
    if (percentageTimeoutRef.current) clearTimeout(percentageTimeoutRef.current);
    percentageTimeoutRef.current = setTimeout(() => setShowPercentage(false), 1200);
    return () => {
      if (percentageTimeoutRef.current) clearTimeout(percentageTimeoutRef.current);
    };
  }, [percentage]);

  const dragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
  }, []);

  const volumeFromY = (clientY: number) => {
    if (!barRef.current) return;
    const rect = barRef.current.getBoundingClientRect();
    if (rect.height <= 0) return;
    const relativeY = rect.bottom - clientY;
    onVolumeChange(session.pid, Math.max(0, Math.min(1, relativeY / rect.height)));
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    dragCleanupRef.current?.();
    draggingRef.current = session.pid;
    volumeFromY(e.clientY);
    const handleMouseMove = (moveE: MouseEvent) => volumeFromY(moveE.clientY);
    const handleMouseUp = () => {
      draggingRef.current = null;
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = handleMouseUp;
    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  };

  return (
    <div className="volume-mixer-tile">
      <div
        ref={barRef}
        className="volume-mixer-bar"
        onMouseDown={handleMouseDown}
        onTouchStart={(e) => volumeFromY(e.touches[0].clientY)}
        onWheel={(e) => {
          if (localStorage.getItem("nuvoraos-notch-scroll-volume") !== "true") return;
          e.stopPropagation();
          const change = e.deltaY < 0 ? 0.02 : -0.02;
          const newVol = Math.max(0, Math.min(1, Math.round((session.volume + change) * 100) / 100));
          onVolumeChange(session.pid, newVol);
        }}
        title={`${session.name} — ${percentage}%`}
        style={{ cursor: "pointer" }}
      >
        <motion.div
          className="volume-mixer-fill"
          initial={false}
          animate={{ height: `${percentage}%` }}
          transition={{ type: "spring", stiffness: 300, damping: 35 }}
        />
      </div>
      <button
        className={`volume-mixer-action ${session.is_muted ? "muted" : ""} ${
          showPercentage ? "showing-percent" : ""
        }`}
        onClick={() => onMuteToggle(session.pid)}
        title={session.is_muted ? t("overlay.unmute") : t("overlay.mute")}
      >
        {icon ? (
          <img src={icon} alt="" draggable={false} />
        ) : (
          <span className="volume-mixer-action-fallback">
            {session.name.charAt(0).toUpperCase()}
          </span>
        )}
        <span className="volume-mixer-action-pct">{percentage}%</span>
      </button>
    </div>
  );
}

// â”€â”€â”€ Volume Notch â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

// Mixer panel size. The card grows with the app count (one column each) up to a max.
// MIXER_PANEL_PADDING must match the padding on .volume-mixer-list.
const MIXER_COLUMN_WIDTH = 44;
const MIXER_COLUMN_GAP = 4;
const MIXER_PANEL_PADDING = 8;
const MIXER_MAX_COLUMNS = 4;
const MIXER_EMPTY_COLUMNS = 2;
// The output picker always opens at the widest mixer size so device names have room.
const DEVICES_PANEL_WIDTH =
  MIXER_PANEL_PADDING * 2 +
  MIXER_MAX_COLUMNS * MIXER_COLUMN_WIDTH +
  (MIXER_MAX_COLUMNS - 1) * MIXER_COLUMN_GAP;

type PanelView = "mixer" | "devices";

// Last session list, so reopening renders at the right width.
let lastKnownSessions: AudioSession[] = [];
let lastKnownDevices: OutputDevice[] = [];

type Side = "left" | "right";
const asSide = (value: string | null, fallback: Side): Side => (value === "left" || value === "right" ? value : fallback);

function VolumeNotch({
  volume,
  isMuted,
  onVolumeChange,
  mixerExpanded,
  onMixerExpandedChange,
  side
}: {
  volume: number;
  isMuted: boolean;
  onVolumeChange: (vol: number) => void;
  mixerExpanded: boolean;
  onMixerExpandedChange: (expanded: boolean) => void;
  side: Side;
}) {
  const t = useT();
  const dir = side === "right" ? -1 : 1;
  const percentage = Math.round(volume * 100);
  const barRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef<number | null>(null);

  const [sessions, setSessions] = useState<AudioSession[]>(lastKnownSessions);
  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [sessionsError, setSessionsError] = useState(false);
  const [showPercentage, setShowPercentage] = useState(false);
  const percentageTimeoutRef = useRef<any>(null);

  const [view, setView] = useState<PanelView>("mixer");
  const [devices, setDevices] = useState<OutputDevice[]>(lastKnownDevices);
  const [devicesLoaded, setDevicesLoaded] = useState(false);
  const [devicesError, setDevicesError] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  // Panel width follows the app count (empty state keeps room for the message).
  const mixerColumns =
    sessions.length === 0 ? MIXER_EMPTY_COLUMNS : Math.min(sessions.length, MIXER_MAX_COLUMNS);
  const mixerPanelWidth =
    MIXER_PANEL_PADDING * 2 +
    mixerColumns * MIXER_COLUMN_WIDTH +
    (mixerColumns - 1) * MIXER_COLUMN_GAP;
  const panelWidth = view === "devices" ? DEVICES_PANEL_WIDTH : mixerPanelWidth;
  const currentDevice = devices.find((d) => d.is_default);

  // The same buttons open the panel on their view, or close it when it's already showing.
  const togglePanel = (target: PanelView) => {
    if (mixerExpanded && view === target) {
      onMixerExpandedChange(false);
      return;
    }
    setView(target);
    if (!mixerExpanded) onMixerExpandedChange(true);
  };

  // Show the percentage instead of the icon when the volume changes.
  useEffect(() => {
    setShowPercentage(true);
    if (percentageTimeoutRef.current) clearTimeout(percentageTimeoutRef.current);
    percentageTimeoutRef.current = setTimeout(() => setShowPercentage(false), 1200);
    return () => {
      if (percentageTimeoutRef.current) clearTimeout(percentageTimeoutRef.current);
    };
  }, [volume]);

  // A drag can end outside the panel, clear the marker globally so polling stops keeping the local value.
  useEffect(() => {
    const clearDrag = () => {
      draggingRef.current = null;
    };
    window.addEventListener("pointerup", clearDrag);
    window.addEventListener("pointercancel", clearDrag);
    return () => {
      window.removeEventListener("pointerup", clearDrag);
      window.removeEventListener("pointercancel", clearDrag);
    };
  }, []);

  const refreshSessions = useCallback(() => {
    invoke<AudioSession[]>("get_audio_sessions")
      .then((list) => {
        lastKnownSessions = list;
        setSessions((prev) => {
          const prevByPid = new Map(prev.map((s) => [s.pid, s]));
          const next = list.map((session) => {
            if (draggingRef.current === session.pid) {
              const local = prevByPid.get(session.pid);
              if (local) {
                return { ...session, volume: local.volume, is_muted: local.is_muted };
              }
            }
            return session;
          });
          // The list is polled every 2s; keeping the same array when nothing changed
          // stops the whole mixer re-rendering while it sits idle.
          const same = prev.length === next.length && prev.every((s, i) => {
            const n = next[i];
            return s.pid === n.pid && s.volume === n.volume && s.is_muted === n.is_muted && s.name === n.name;
          });
          return same ? prev : next;
        });
        setSessionsLoaded(true);
        setSessionsError(false);
      })
      .catch(() => {
        setSessionsLoaded(true);
        setSessionsError(true);
      });
  }, []);

  useEffect(() => {
    if (!mixerExpanded) return;
    refreshSessions();
    const interval = setVisibleInterval(refreshSessions, 2000);
    return () => clearInterval(interval);
  }, [mixerExpanded, refreshSessions]);

  const refreshDevices = useCallback(() => {
    invoke<OutputDevice[]>("get_audio_devices")
      .then((list) => {
        lastKnownDevices = list;
        setDevices(list);
        setDevicesLoaded(true);
        setDevicesError(false);
      })
      .catch(() => {
        setDevicesLoaded(true);
        setDevicesError(true);
      });
  }, []);

  // The header shows the current output in both views, so load the list whenever the panel opens.
  useEffect(() => {
    if (!mixerExpanded) return;
    refreshDevices();
  }, [mixerExpanded, view, refreshDevices]);

  const handleSelectDevice = useCallback(
    (device: OutputDevice) => {
      if (device.is_default || switchingId) return;
      setSwitchingId(device.id);
      setDevices((prev) => prev.map((d) => ({ ...d, is_default: d.id === device.id })));
      // The volume worker picks up the new endpoint on its own and emits volume-change.
      invoke("set_default_audio_device", { id: device.id })
        .catch(() => {})
        .finally(() => {
          setSwitchingId(null);
          refreshDevices();
        });
    },
    [switchingId, refreshDevices]
  );

  // Report the card bounds (notch + panel) so the mouse hook keeps it clickable and closes it when the cursor leaves.
  const expandedRef = useRef(mixerExpanded);
  useEffect(() => {
    expandedRef.current = mixerExpanded;
  }, [mixerExpanded]);

  const reportPanelBounds = useCallback(() => {
    if (!expandedRef.current) return;
    const el = shellRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    invoke("set_volume_mixer_rect", {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height
    }).catch(() => {});
  }, []);

  useLayoutEffect(() => {
    if (!mixerExpanded) return;
    reportPanelBounds();
    const el = shellRef.current;
    const observer = el ? new ResizeObserver(reportPanelBounds) : null;
    if (el && observer) observer.observe(el);
    return () => {
      observer?.disconnect();
      invoke("clear_volume_mixer_rect").catch(() => {});
    };
  }, [mixerExpanded, reportPanelBounds]);

  // Drags fire constantly. Batch to one backend call per ~60ms and always flush the last value.
  const pendingAppVolumes = useRef<Map<number, number>>(new Map());
  const appVolumeFlushRef = useRef<any>(null);

  const flushAppVolumes = useCallback(() => {
    appVolumeFlushRef.current = null;
    const pending = pendingAppVolumes.current;
    pendingAppVolumes.current = new Map();
    pending.forEach((volume, pid) => {
      invoke("set_app_volume", { pid, volume }).catch(() => {});
    });
  }, []);

  const handleAppVolumeChange = useCallback(
    (pid: number, newVol: number) => {
      setSessions((prev) =>
        prev.map((s) =>
          s.pid === pid ? { ...s, volume: newVol, is_muted: newVol === 0 ? s.is_muted : false } : s
        )
      );
      pendingAppVolumes.current.set(pid, newVol);
      if (appVolumeFlushRef.current === null) {
        appVolumeFlushRef.current = setTimeout(flushAppVolumes, 60);
      }
    },
    [flushAppVolumes]
  );

  // Send anything still queued when the panel goes away.
  useEffect(
    () => () => {
      if (appVolumeFlushRef.current !== null) {
        clearTimeout(appVolumeFlushRef.current);
        flushAppVolumes();
      }
    },
    [flushAppVolumes]
  );

  const handleAppMuteToggle = useCallback(
    (pid: number) => {
      const session = sessions.find((s) => s.pid === pid);
      const muted = !(session?.is_muted ?? false);
      setSessions((prev) => prev.map((s) => (s.pid === pid ? { ...s, is_muted: muted } : s)));
      invoke("set_app_mute", { pid, muted }).catch(() => {});
    },
    [sessions]
  );

  const dragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
  }, []);

  const handleBarInteraction = (e: React.MouseEvent | React.TouchEvent) => {
    if (!barRef.current) return;
    const rect = barRef.current.getBoundingClientRect();
    if (rect.height <= 0) return;
    const clientY = "touches" in e ? e.touches[0].clientY : e.clientY;
    const relativeY = rect.bottom - clientY;
    const newVolume = Math.max(0, Math.min(1, relativeY / rect.height));
    onVolumeChange(newVolume);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    dragCleanupRef.current?.();
    handleBarInteraction(e);
    const handleMouseMove = (moveE: MouseEvent) => {
      if (!barRef.current) return;
      const rect = barRef.current.getBoundingClientRect();
      if (rect.height <= 0) return;
      const relativeY = rect.bottom - moveE.clientY;
      const newVolume = Math.max(0, Math.min(1, relativeY / rect.height));
      onVolumeChange(newVolume);
    };
    const handleMouseUp = () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = handleMouseUp;
    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  };

  return (
    <motion.div
      className={`volume-notch-wrapper${side === "right" ? " side-right" : ""}`}
      style={{ transformOrigin: `${side} center` }}
      initial={{ scaleX: 0, scaleY: 0.5, opacity: 0, y: "-50%" }}
      animate={{ scaleX: 1, scaleY: 1, opacity: 1, y: "-50%" }}
      exit={
        mixerExpanded
          ? {
              // Retract as one piece, scaling X would squash the app list into the edge.
              x: -64 * dir,
              opacity: 0,
              y: "-50%",
              transition: { duration: 0.22, ease: [0.32, 0.72, 0, 1] }
            }
          : {
              scaleX: 0,
              scaleY: 0.8,
              opacity: 0,
              y: "-50%",
              transition: { duration: 0.2, ease: [0.32, 0.72, 0, 1] }
            }
      }
      transition={{ type: "spring", stiffness: 450, damping: 30, mass: 0.7 }}
    >
      <div className="volume-notch-flares" />
      <SurfaceShape edge={side} flare={13} radius={18} />
      <motion.div
        ref={shellRef}
        className="volume-notch"
        animate={{ width: mixerExpanded ? 42 + panelWidth : 42 }}
        transition={{ type: "spring", bounce: 0, duration: 0.35 }}
        onAnimationComplete={reportPanelBounds}
      >
        <motion.div
          className="volume-notch-content-group"
          onWheel={(e) => {
            if (localStorage.getItem("nuvoraos-notch-scroll-volume") !== "true") return;
            onVolumeChange(Math.min(1, Math.max(0, Math.round((volume + (e.deltaY < 0 ? 0.02 : -0.02)) * 100) / 100)));
          }}
          initial={{ opacity: 0, x: -10 * dir }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -5 * dir, transition: { duration: 0.15 } }}
          transition={{ delay: 0.05, duration: 0.2, ease: "easeOut" }}
        >
          <button
            className={`volume-notch-device ${mixerExpanded && view === "devices" ? "active" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              togglePanel("devices");
            }}
            title={currentDevice ? `${t("overlay.output")}: ${currentDevice.name}` : t("overlay.output")}
          >
            <AudioOutputIcon size={14} />
          </button>
          <div
            ref={barRef}
            className="volume-notch-bar"
            onMouseDown={handleMouseDown}
            onTouchStart={handleBarInteraction}
            style={{ cursor: "pointer" }}
          >
            <motion.div
              className="volume-notch-fill"
              initial={false}
              animate={{ height: isMuted ? "0%" : `${percentage}%` }}
              transition={{ type: "spring", stiffness: 300, damping: 35 }}
            />
          </div>
          <button
            className={`volume-notch-action ${mixerExpanded && view === "mixer" ? "active" : ""} ${
              showPercentage ? "showing-percent" : ""
            }`}
            onClick={(e) => {
              e.stopPropagation();
              togglePanel("mixer");
            }}
            title={t("overlay.mixer")}
          >
            <span className="volume-notch-action-icon">
              <SpeakerIcon size={16} muted={isMuted} />
            </span>
            <span className="volume-notch-action-mixer">
              <MixerIcon size={16} />
            </span>
            <span className="volume-notch-action-percent">{isMuted ? "0%" : `${percentage}%`}</span>
          </button>
        </motion.div>

        <AnimatePresence>
          {mixerExpanded && (
            <motion.div
              className="volume-mixer-panel"
              style={{ width: panelWidth }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{
                opacity: 0,
                x: -18 * dir,
                transition: {
                  x: { duration: 0.28, ease: [0.32, 0.72, 0, 1] },
                  opacity: { duration: 0.18, delay: 0.1 }
                }
              }}
            >
              {/* Sits level with the output button so the sliders below stay aligned with the main bar. */}
              {view === "mixer" ? (
                <button
                  className="volume-panel-header clickable"
                  onClick={() => setView("devices")}
                  title={t("overlay.output")}
                >
                  <span className="volume-panel-header-text">
                    {currentDevice?.name ?? t("overlay.output")}
                  </span>
                  <ChevronRight size={12} />
                </button>
              ) : (
                <div className="volume-panel-header">
                  <span className="volume-panel-header-text">{t("overlay.output")}</span>
                </div>
              )}
              {view === "devices" ? (
                <div className="volume-device-list">
                  {devices.length === 0 ? (
                    <div className="volume-mixer-empty">
                      {!devicesLoaded
                        ? t("common.loading")
                        : devicesError
                          ? t("overlay.output.error")
                          : t("overlay.output.empty")}
                    </div>
                  ) : (
                    devices.map((device) => (
                      <button
                        key={device.id}
                        className={`volume-device-row ${device.is_default ? "selected" : ""} ${
                          switchingId === device.id ? "busy" : ""
                        }`}
                        onClick={() => handleSelectDevice(device)}
                        title={device.name}
                      >
                        <span className="volume-device-name">{device.name}</span>
                        {device.is_default && <Check size={12} />}
                      </button>
                    ))
                  )}
                </div>
              ) : (
                <div
                  className="volume-mixer-list"
                  style={{ gridTemplateColumns: `repeat(${mixerColumns}, 1fr)` }}
                >
                  {sessions.length === 0 ? (
                    <div className="volume-mixer-empty">
                      {!sessionsLoaded
                        ? t("common.loading")
                        : sessionsError
                          ? t("overlay.mixer.error")
                          : t("overlay.mixer.empty")}
                    </div>
                  ) : (
                    sessions.map((session) => (
                      <MixerTile
                        key={session.pid}
                        session={session}
                        onVolumeChange={handleAppVolumeChange}
                        onMuteToggle={handleAppMuteToggle}
                        draggingRef={draggingRef}
                      />
                    ))
                  )}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </motion.div>
  );
}

// â”€â”€â”€ Brightness Notch â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const SunIcon = ({ brightness }: { brightness: number }) => (
  <motion.div
    className="brightness-icon-container"
    animate={{ rotate: (brightness / 100) * 180 }}
    transition={{ type: "spring", stiffness: 200, damping: 25 }}
  >
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="12" cy="12" r="5" stroke="currentColor" strokeWidth="2.5" />
      <path d="M12 2V4M12 20V22M4.93 4.93L6.34 6.34M17.66 17.66L19.07 19.07M2 12H4M20 12H22M4.93 19.07L6.34 17.66M17.66 6.34L19.07 4.93" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  </motion.div>
);

function BrightnessNotch({
  brightness,
  onBrightnessChange,
  side,
}: {
  brightness: number;
  onBrightnessChange: (val: number) => void;
  side: Side;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
  }, []);

  const handleBarInteraction = (e: React.MouseEvent | React.TouchEvent) => {
    if (!barRef.current) return;
    const rect = barRef.current.getBoundingClientRect();
    if (rect.height <= 0) return;
    const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
    const relativeY = rect.bottom - clientY;
    const newBrightness = Math.max(0, Math.min(100, (relativeY / rect.height) * 100));
    onBrightnessChange(newBrightness);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    dragCleanupRef.current?.();
    handleBarInteraction(e);
    const handleMouseMove = (moveE: MouseEvent) => {
      if (!barRef.current) return;
      const rect = barRef.current.getBoundingClientRect();
      if (rect.height <= 0) return;
      const relativeY = rect.bottom - moveE.clientY;
      const newBrightness = Math.max(0, Math.min(100, (relativeY / rect.height) * 100));
      onBrightnessChange(newBrightness);
    };
    const handleMouseUp = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      dragCleanupRef.current = null;
    };
    dragCleanupRef.current = handleMouseUp;
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };

  return (
    <motion.div
      className={`brightness-notch-wrapper${side === "left" ? " side-left" : ""}`}
      style={{ transformOrigin: `${side} center` }}
      initial={{ scaleX: 0, scaleY: 0.5, opacity: 0, y: "-50%" }}
      animate={{ scaleX: 1, scaleY: 1, opacity: 1, y: "-50%" }}
      exit={{ scaleX: 0, scaleY: 0.8, opacity: 0, y: "-50%", transition: { duration: 0.2, ease: [0.32, 0.72, 0, 1] } }}
      transition={{ type: "spring", stiffness: 450, damping: 30, mass: 0.7 }}
    >
      <SurfaceShape edge={side} flare={13} radius={18} />
      <div className="brightness-notch">
        <motion.div
          className="brightness-notch-content-group"
          onWheel={(e) => {
            if (localStorage.getItem("nuvoraos-notch-scroll-volume") !== "true") return;
            onBrightnessChange(Math.min(100, Math.max(0, Math.round(brightness + (e.deltaY < 0 ? 2 : -2)))));
          }}
          initial={{ opacity: 0, x: side === "right" ? 10 : -10 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: side === "right" ? 5 : -5, transition: { duration: 0.15 } }}
          transition={{ delay: 0.05, duration: 0.2, ease: "easeOut" }}
        >
          <div ref={barRef} className="brightness-notch-bar" onMouseDown={handleMouseDown} onTouchStart={handleBarInteraction} style={{ cursor: 'pointer' }}>
            <motion.div
              className="brightness-notch-fill"
              initial={false}
              animate={{ height: `${brightness}%` }}
              transition={{ type: "spring", stiffness: 300, damping: 35 }}
            />
          </div>
          <div className="brightness-notch-icon">
            <SunIcon brightness={brightness} />
          </div>
        </motion.div>
      </div>
    </motion.div>
  );
}

// â”€â”€â”€ Main Overlay Component â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const PERF_NOTICE_SEEN_KEY = "nuvoraos-perf-notice-seen-at";
const PERF_NOTICE_COOLDOWN_MS = 30 * 60 * 1000;

function shouldShowPerfNotice() {
  try {
    const last = Number(localStorage.getItem(PERF_NOTICE_SEEN_KEY));
    return !Number.isFinite(last) || last <= 0 || Date.now() - last > PERF_NOTICE_COOLDOWN_MS;
  } catch {
    return true;
  }
}

function markPerfNoticeShown() {
  try {
    localStorage.setItem(PERF_NOTICE_SEEN_KEY, String(Date.now()));
  } catch {}
}

function OverlayApp() {
  const t = useT();
  // Splash and update screens use the same picture as the dock, so a custom
  // logo never flashes the bundled one first.
  const nuvoraosLogo = useNuvoraOSLogo();
  useEffect(() => {
    return initTheme();
  }, []);

  type Mode = 'idle' | 'volume' | 'brightness' | 'splash' | 'updating';
  const [mode, setMode] = useState<Mode>('idle');
  // Game boost notice: a fullscreen game just took over, so the notch/dock are
  // hidden at the OS level and this full-screen overlay is the only surface a
  // player can still see. It is drawn without backdrop blur on purpose: a
  // blurred layer would re-read the game frame every tick.
  const [perfNotice, setPerfNotice] = useState(false);
  const perfNoticeTimerRef = useRef<any>(null);
  // A game that is alt-tabbed out of and back into re-engages performance mode
  // every time, so this banner used to flash on every single alt-tab. It is
  // informational, not an alert: once per app run (with a persisted cooldown
  // for quick restarts) is plenty.
  const perfNoticeShownRef = useRef(false);
  // True only while this banner is the reason the overlay window is up.
  const perfWindowShownRef = useRef(false);
  // The banner is drawn inside this window, and this window sits hidden while
  // nothing is on screen. A game boost notice therefore has to bring the window
  // up by itself and take it away again when the banner is done — otherwise it
  // renders into an invisible window and the player never sees it.
  const modeRef = useRef<Mode>('idle');
  modeRef.current = mode;
  const hidePerfWindowRef = useRef<any>(null);
  // Read inside the window-visibility effect without re-running it.
  const perfNoticeRef = useRef(false);
  perfNoticeRef.current = perfNotice;
  const [updateStatus, setUpdateStatus] = useState<string>('checking');
  const [updateProgress, setUpdateProgress] = useState(0);

  // Volume state
  const [volume, setVolume] = useState(0.5);
  const [isMuted, setIsMuted] = useState(false);
  const [mixerExpanded, setMixerExpanded] = useState(false);
  const [volumeOverlayEnabled, setVolumeOverlayEnabled] = useState(() => localStorage.getItem("nuvoraos-volume-overlay-enabled") !== "false");
  const [volumeEdgeEnabled, setVolumeEdgeEnabled] = useState(() => localStorage.getItem("nuvoraos-volume-edge-enabled") !== "false");

  // Brightness state
  const [brightness, setBrightness] = useState(50);
  const [volumeSide, setVolumeSide] = useState<Side>(() => asSide(localStorage.getItem("nuvoraos-volume-side"), "left"));
  const [brightnessSide, setBrightnessSide] = useState<Side>(() => asSide(localStorage.getItem("nuvoraos-brightness-side"), "right"));
  const [brightnessOverlayEnabled, setBrightnessOverlayEnabled] = useState(() => localStorage.getItem("nuvoraos-brightness-overlay-enabled") !== "false");
  const [brightnessEdgeEnabled, setBrightnessEdgeEnabled] = useState(() => localStorage.getItem("nuvoraos-brightness-edge-enabled") !== "false");

  // Shared state
  const [scale, setScale] = useState(() => {
    const n = parseFloat(localStorage.getItem("nuvoraos-scale") || "1.0");
    return Number.isFinite(n) && n > 0 ? n : 1.0;
  });
  const timeoutRef = useRef<any>(null);
  const hideWindowTimeoutRef = useRef<any>(null);
  const splashActiveRef = useRef(false);
  const mixerExpandedRef = useRef(false);
  const splashDoneRef = useRef(false);
  const splashPlayingRef = useRef(false);
  const updatingRef = useRef(false);
  const pendingUpdateRef = useRef<{ status: string; progress?: number } | null>(null);
  const applyUpdateStatusRef = useRef<(p: { status: string; progress?: number }) => void>(() => {});
  const onSplashCompleteRef = useRef<() => void>(() => {});

  const resetHideTimeout = useCallback(() => {
    // Stay pinned while the mixer is open, it closes on mouse leave via the edge-hover timeout.
    if (mixerExpandedRef.current) return;
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => {
      if (!splashActiveRef.current) setMode('idle');
    }, 2000);
  }, []);

  // Load scale from settings
  useEffect(() => {
    invoke("load_settings").then((settings: any) => {
      hydrateStorageFromSettings(settings);
      if (settings && settings["nuvoraos-notch-scroll-volume"] !== undefined) {
        localStorage.setItem("nuvoraos-notch-scroll-volume", String(settings["nuvoraos-notch-scroll-volume"]));
      }
      if (settings && settings["nuvoraos-scale"] !== undefined) {
        // parseFloat("") is NaN and an empty field would blank the overlay.
        const parsedScale = parseFloat(String(settings["nuvoraos-scale"]));
        if (Number.isFinite(parsedScale) && parsedScale > 0) setScale(parsedScale);
      }
      if (settings && settings["nuvoraos-brightness-overlay-enabled"] !== undefined) {
        // settings.json may store a boolean (imported profile, older build);
        // `=== "true"` turned a real `true` into "off".
        setBrightnessOverlayEnabled(settings["nuvoraos-brightness-overlay-enabled"] !== false && settings["nuvoraos-brightness-overlay-enabled"] !== "false");
      }
      if (settings && settings["nuvoraos-volume-side"] !== undefined) setVolumeSide(asSide(String(settings["nuvoraos-volume-side"]), "left"));
      if (settings && settings["nuvoraos-brightness-side"] !== undefined) setBrightnessSide(asSide(String(settings["nuvoraos-brightness-side"]), "right"));
      if (settings && settings["nuvoraos-volume-overlay-enabled"] !== undefined) {
        setVolumeOverlayEnabled(settings["nuvoraos-volume-overlay-enabled"] !== false && settings["nuvoraos-volume-overlay-enabled"] !== "false");
      }
    }).catch(console.error);
  }, []);

  useEffect(() => {
    invoke<number>("get_brightness").then((value) => setBrightness(value)).catch(() => {});
  }, []);

  // Game boost banner. `perf-mode` only fires when the automatic performance
  // mode engages, which is gated on a real game going fullscreen (video and
  // browsers never trigger it), so the banner cannot appear while watching a
  // movie or browsing. It shows once on engage and disappears after a moment.
  useEffect(() => {
    let alive = true;

    // Show/hide this window around the banner. `sync_overlay_position` first, or
    // the window can pop up at a stale spot on a multi-monitor setup.
    const showPerfWindow = async () => {
      try {
        // Never draw over a fullscreen game: anti-cheat systems treat
        // always-on-top overlay windows over a game as suspicious.
        if (isGameCompatActive()) return;
        if (hidePerfWindowRef.current) {
          clearTimeout(hidePerfWindowRef.current);
          hidePerfWindowRef.current = null;
        }
        const appWindow = getCurrentWebviewWindow();
        await invoke('sync_overlay_position');
        if (!alive || !perfNoticeRef.current || isGameCompatActive()) return;
        await appWindow.show();
      } catch (e) {
        console.error("Perf notice window error:", e);
      }
    };

    const hidePerfWindow = () => {
      if (hidePerfWindowRef.current) clearTimeout(hidePerfWindowRef.current);
      hidePerfWindowRef.current = setTimeout(() => {
        // The volume/brightness card may have taken the window over meanwhile.
        if (modeRef.current !== 'idle') return;
        getCurrentWebviewWindow().hide().catch(() => {});
      }, 600);
    };

    const unlisten = listen<boolean>("perf-mode", (event) => {
      if (!alive) return;
      // The game-boost banner stays hidden while the game is running; showing
      // it would put our overlay window on top of the game.
      if (event.payload && isGameCompatActive()) return;
      if (!event.payload) {
        setPerfNotice(false);
        if (perfNoticeTimerRef.current) clearTimeout(perfNoticeTimerRef.current);
        // Only take the window down if this banner was what brought it up;
        // otherwise a perf-mode toggle could hide a window we never showed.
        if (perfWindowShownRef.current) {
          perfWindowShownRef.current = false;
          hidePerfWindow();
        }
        return;
      }
      // Already on screen, or already shown recently: don't re-announce it.
      if (perfNoticeRef.current || perfNoticeShownRef.current) return;
      if (!shouldShowPerfNotice()) return;
      perfNoticeShownRef.current = true;
      perfWindowShownRef.current = true;
      markPerfNoticeShown();
      setPerfNotice(true);
      void showPerfWindow();
      if (perfNoticeTimerRef.current) clearTimeout(perfNoticeTimerRef.current);
      perfNoticeTimerRef.current = setTimeout(() => {
        setPerfNotice(false);
        perfWindowShownRef.current = false;
        hidePerfWindow();
      }, 5200);
    });
    return () => {
      alive = false;
      unlisten.then((off) => off()).catch(() => {});
      if (perfNoticeTimerRef.current) clearTimeout(perfNoticeTimerRef.current);
      if (hidePerfWindowRef.current) clearTimeout(hidePerfWindowRef.current);
    };
  }, []);

  // Seed the HUD with the live volume, the worker's first event fires before we can listen.
  useEffect(() => {
    invoke<{ volume: number; is_muted: boolean }>("get_volume_state")
      .then((state) => {
        setVolume(state.volume);
        setIsMuted(state.is_muted);
      })
      .catch(() => {});
  }, []);

  // â”€â”€ Splash Detection â”€â”€
  useEffect(() => {
    const showSplash = async () => {
      splashActiveRef.current = true;
      splashPlayingRef.current = true;
      try { await invoke('set_splash_fullscreen', { fullscreen: true }); } catch { /* keep going */ }
      for (let i = 0; i < 30 && document.visibilityState !== 'visible'; i++) {
        await new Promise((r) => setTimeout(r, 50));
      }
      await new Promise((r) => setTimeout(r, 200));
      setMode('splash');
    };
    setTimeout(() => onSplashCompleteRef.current(), 5500);

    showSplash();
    getVersion().then((v) => localStorage.setItem("nuvoraos-app-version", v)).catch(() => {});
  }, []);

  const onSplashComplete = useCallback(() => {
    if (splashDoneRef.current) return;
    splashDoneRef.current = true;
    localStorage.setItem("nuvoraos-first-run", "done");
    setTimeout(() => {
      splashActiveRef.current = false;
      splashPlayingRef.current = false;
      setMode('idle');
      invoke('set_splash_fullscreen', { fullscreen: false });
      const pending = pendingUpdateRef.current;
      pendingUpdateRef.current = null;
      if (pending && pending.status !== 'done') applyUpdateStatusRef.current(pending);
    }, 300);
    emit('splash-done');
    [800, 2000, 4000].forEach((ms) => setTimeout(() => emit('splash-done'), ms));
  }, []);
  onSplashCompleteRef.current = onSplashComplete;

  // â”€â”€ Event Listeners â”€â”€
  useEffect(() => {
    const preventContext = (e: MouseEvent) => e.preventDefault();
    document.addEventListener('contextmenu', preventContext);

    const volPromise = listen("volume-change", (event: any) => {
      if (splashActiveRef.current || !volumeOverlayEnabled || isGameCompatActive()) return;
      invoke("hide_native_osd");
      const { volume: newVolume, is_muted } = event.payload;
      setVolume(newVolume);
      setIsMuted(is_muted);
      setMode('volume');
      resetHideTimeout();
    });

    const volEdgePromise = listen<boolean>("volume-edge-hover", (event) => {
      if (splashActiveRef.current || !volumeOverlayEnabled || !volumeEdgeEnabled || isGameCompatActive()) return;
      if (event.payload) {
        setMode('volume');
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
      } else {
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        timeoutRef.current = setTimeout(() => setMode('idle'), mixerExpandedRef.current ? 700 : 900);
      }
    });

    const brightPromise = listen("brightness-change", (event: any) => {
      if (splashActiveRef.current || !brightnessOverlayEnabled || isGameCompatActive()) return;
      invoke("hide_native_osd");
      const { brightness: newBrightness } = event.payload;
      setBrightness(newBrightness);
      setMode('brightness');
      resetHideTimeout();
    });

    const brightEdgePromise = listen<boolean>("brightness-edge-hover", (event) => {
      if (splashActiveRef.current || !brightnessOverlayEnabled || !brightnessEdgeEnabled || isGameCompatActive()) return;
      if (event.payload) {
        invoke<number>("get_brightness").then((value) => setBrightness(value)).catch(() => {});
        setMode('brightness');
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
      } else {
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        timeoutRef.current = setTimeout(() => setMode('idle'), 900);
      }
    });

    const applyUpdateStatus = ({ status, progress }: { status: string; progress?: number }) => {
      setUpdateStatus(status);
      if (progress !== undefined) setUpdateProgress(progress);

      if (status === 'checking' || status === 'downloading' || status === 'installing') {
        if (!updatingRef.current) {
          updatingRef.current = true;
          splashActiveRef.current = true;
          setMode('updating');
          invoke('set_splash_fullscreen', { fullscreen: true });
        }
      } else if (status === 'done') {
        updatingRef.current = false;
        splashActiveRef.current = false;
        setMode('idle');
        invoke('set_splash_fullscreen', { fullscreen: false });
      }
    };
    applyUpdateStatusRef.current = applyUpdateStatus;

    const autoUpdatePromise = listen<{ status: string; progress?: number }>("auto-update-status", (event) => {
      if (splashPlayingRef.current) {
        pendingUpdateRef.current = event.payload;
        return;
      }
      applyUpdateStatus(event.payload);
    });

    const settingsResetPromise = listen("settings-reset", () => {
      localStorage.clear();
      window.location.reload();
    });

    return () => {
      volPromise.then(fn => fn());
      volEdgePromise.then(fn => fn());
      brightPromise.then(fn => fn());
      brightEdgePromise.then(fn => fn());
      autoUpdatePromise.then(fn => fn());
      settingsResetPromise.then(fn => fn());
      document.removeEventListener('contextmenu', preventContext);
    };
  }, [volumeOverlayEnabled, volumeEdgeEnabled, brightnessOverlayEnabled, brightnessEdgeEnabled, resetHideTimeout]);

  useSettingsSync(
    {
      "nuvoraos-volume-overlay-enabled": setVolumeOverlayEnabled,
      "nuvoraos-volume-edge-enabled": setVolumeEdgeEnabled,
      "nuvoraos-brightness-overlay-enabled": setBrightnessOverlayEnabled,
      "nuvoraos-brightness-edge-enabled": setBrightnessEdgeEnabled,
      "nuvoraos-volume-side": (v: string) => setVolumeSide(asSide(v, "left")),
      "nuvoraos-brightness-side": (v: string) => setBrightnessSide(asSide(v, "right")),
      "nuvoraos-scale": (v) => {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0) setScale(n);
      },
    }
  );

  // Side effects: reset overlay mode to idle when overlay is disabled
  useEffect(() => {
    if (splashActiveRef.current) return;
    if (!volumeOverlayEnabled && mode === 'volume') setMode('idle');
  }, [volumeOverlayEnabled, mode]);

  useEffect(() => {
    if (splashActiveRef.current) return;
    if (!brightnessOverlayEnabled && mode === 'brightness') setMode('idle');
  }, [brightnessOverlayEnabled, mode]);

  // ── Window Visibility Management ──
  useEffect(() => {
    let cancelled = false;
    const syncWindow = async () => {
      try {
        const appWindow = getCurrentWebviewWindow();
        if (hideWindowTimeoutRef.current) {
          clearTimeout(hideWindowTimeoutRef.current);
          hideWindowTimeoutRef.current = null;
        }

        if (mode === 'idle') {
          // Wait for exit animation to finish before hiding
          hideWindowTimeoutRef.current = setTimeout(async () => {
            // A game boost banner is drawn in this same window: hiding it here
            // would swallow the notice the player is supposed to see.
            if (cancelled || perfNoticeRef.current) return;
            await appWindow.hide();
          }, 400);
        } else {
          // Position the window first, then show
          await invoke('sync_overlay_position');
          if (cancelled) return;
          await appWindow.show();
        }
      } catch (e) {
        console.error("Window management error:", e);
      }
    };

    // Don't manage window visibility during splash — Rust handles it
    if (mode !== 'splash' && !splashActiveRef.current) {
      syncWindow();
    }

    return () => {
      cancelled = true;
      if (hideWindowTimeoutRef.current) clearTimeout(hideWindowTimeoutRef.current);
    };
  }, [mode]);

  // â”€â”€ Volume Controls â”€â”€
  const sendVolume = useTrailingThrottle((newVol: number) => {
    invoke("set_volume", { volume: newVol }).catch(() => {});
  }, 50);
  const handleVolumeChange = useCallback((newVol: number) => {
    setVolume(newVol);
    setIsMuted(newVol === 0);
    setMode('volume');
    resetHideTimeout();
    sendVolume(newVol);
  }, [resetHideTimeout, sendVolume]);

  const handleMixerExpandedChange = useCallback((expanded: boolean) => {
    mixerExpandedRef.current = expanded;
    setMixerExpanded(expanded);
    if (expanded) {
      // Cancel a pending hide so opening the mixer can't close it mid-click.
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    } else {
      resetHideTimeout();
    }
  }, [resetHideTimeout]);

  // Collapse after the notch's exit animation (onExitComplete) so the panel retracts as one piece.
  // Splash/update unmount without an exit, so reset there.
  const collapseMixer = useCallback(() => {
    mixerExpandedRef.current = false;
    setMixerExpanded(false);
  }, []);

  useEffect(() => {
    if ((mode === 'splash' || mode === 'updating') && mixerExpanded) {
      collapseMixer();
    }
  }, [mode, mixerExpanded, collapseMixer]);

  // â”€â”€ Brightness Controls â”€â”€
  const sendBrightness = useTrailingThrottle((newBrightness: number) => {
    invoke("set_brightness", { brightness: Math.round(newBrightness) }).catch(() => {});
  }, 50);
  const handleBrightnessChange = useCallback((newBrightness: number) => {
    setBrightness(newBrightness);
    setMode('brightness');
    resetHideTimeout();
    sendBrightness(newBrightness);
  }, [resetHideTimeout, sendBrightness]);

  const isLeft = mode === 'volume';

  return (
    <div className="overlay-container">
      {/* Game boost banner â€” no backdrop-filter on purpose: it would force a
          blur pass over the game frame every tick. */}
      <AnimatePresence>
        {perfNotice && mode !== 'updating' && (
          <motion.div
            className="perf-notice-wrap"
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="perf-notice">
              <div className="perf-notice-glow" />
              <div className="perf-notice-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M13 2 4.5 13.2h5.3L9.6 22 19 10.4h-5.6L13 2Z" />
                </svg>
              </div>
              <div className="perf-notice-copy">
                <span className="perf-notice-title">{t("perf.notice.title")}</span>
                <span className="perf-notice-sub">{t("perf.notice.sub")}</span>
              </div>
              <span className="perf-notice-live" />
              {/* Times out in step with the 5.2 s hide timer in the listener. */}
              <span className="perf-notice-progress" aria-hidden="true" />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Splash Screen */}
      <AnimatePresence>
        {mode === 'splash' && (
          <motion.div
            className="splash-screen"
            initial={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
          >
            <motion.img
              src={nuvoraosLogo}
              className="splash-logo"
              draggable={false}
              initial={{ scale: 0, opacity: 0, rotate: 0 }}
              animate={{
                scale: [0, 1.1, 1, 1.2, 1, 1, 0.2],
                opacity: [0, 1, 1, 1, 1, 1, 0],
                rotate: [0, 0, 0, 0, 0, 540, 1080],
              }}
              transition={{
                duration: 3.2,
                times: [0, 0.17, 0.3, 0.43, 0.56, 0.78, 1],
                ease: ["easeOut", "easeInOut", "easeInOut", "easeInOut", "linear", "linear"],
              }}
              onAnimationComplete={onSplashComplete}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Auto-Update Splash */}
      <AnimatePresence>
        {mode === 'updating' && (
          <motion.div
            className="update-splash"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
          >
            <div className="update-splash-card">
              <img src={nuvoraosLogo} className="update-splash-logo" alt="NuvoraOS" />
              <p className="update-splash-text">
                {updateStatus === 'checking' && t("overlay.update.checking")}
                {updateStatus === 'downloading' && t("overlay.update.downloading", { percent: updateProgress })}
                {updateStatus === 'installing' && t("overlay.update.installing")}
              </p>
              {updateStatus === 'downloading' && (
                <div className="update-progress-bar">
                  <div
                    className="update-progress-fill"
                    style={{ width: `${updateProgress}%` }}
                  />
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Volume / Brightness Overlay */}
      {mode !== 'splash' && mode !== 'updating' && (
        <div style={{ zoom: scale, height: '100%', display: 'flex', alignItems: 'center', justifyContent: isLeft ? 'flex-start' : 'flex-end', width: '100%' }}>
          <AnimatePresence
            mode="wait"
            onExitComplete={() => {
              if (mixerExpandedRef.current) collapseMixer();
            }}
          >
            {mode === 'volume' && (
              <VolumeNotch
                volume={volume}
                isMuted={isMuted}
                onVolumeChange={handleVolumeChange}
                mixerExpanded={mixerExpanded}
                onMixerExpandedChange={handleMixerExpandedChange}
                side={volumeSide}
                key="volume-island"
              />
            )}
            {mode === 'brightness' && (
              <BrightnessNotch
                brightness={brightness}
                onBrightnessChange={handleBrightnessChange}
                side={brightnessSide}
                key="brightness-island"
              />
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

initPerfMode(false);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <OverlayApp />
  </StrictMode>
);
