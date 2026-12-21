import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronLeft, Lock, X, Bluetooth, Check, Speaker, Volume2, VolumeX } from "lucide-react";
import { useT } from "../i18n";
import { setVisibleInterval } from "../hooks/visibleInterval";

interface WifiNetwork {
  ssid: string;
  signal: number;
  secured: boolean;
  connected: boolean;
  known: boolean;
}

interface BluetoothDeviceInfo {
  id: string;
  name: string;
  connected: boolean;
}

interface OutputDevice {
  id: string;
  name: string;
  is_default: boolean;
}

interface AudioAppSession {
  pid: number;
  name: string;
  process_path?: string | null;
  volume: number;
  is_muted: boolean;
}

interface Props {
  kind: "wifi" | "bluetooth" | "audio";
  onBack: () => void;
  onOpenWindowsSettings: () => void;
}

const REFRESH_MS = 6000;

function SignalBars({ signal }: { signal: number }) {
  const t = useT();
  const level = signal >= 75 ? 4 : signal >= 50 ? 3 : signal >= 25 ? 2 : 1;
  return (
    <span className="cv-signal" aria-label={t("connections.signal", { percent: signal })}>
      {[1, 2, 3, 4].map((bar) => (
        <i key={bar} className={bar <= level ? "on" : ""} style={{ height: 3 + bar * 2.5 }} />
      ))}
    </span>
  );
}

export function ConnectionsView({ kind, onBack, onOpenWindowsSettings }: Props) {
  const [networks, setNetworks] = useState<WifiNetwork[] | null>(null);
  const [devices, setDevices] = useState<BluetoothDeviceInfo[] | null>(null);
  const [outputs, setOutputs] = useState<OutputDevice[] | null>(null);
  const [sessions, setSessions] = useState<AudioAppSession[] | null>(null);
  const [audioTab, setAudioTab] = useState<"mixer" | "devices">("mixer");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [passwordFor, setPasswordFor] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const refreshTimeoutRef = useRef<number | null>(null);
  const draggingAppRef = useRef<number | null>(null);

  useEffect(() => {
    const clearDrag = () => {
      draggingAppRef.current = null;
    };
    window.addEventListener("pointerup", clearDrag);
    window.addEventListener("pointercancel", clearDrag);
    return () => {
      window.removeEventListener("pointerup", clearDrag);
      window.removeEventListener("pointercancel", clearDrag);
    };
  }, []);

  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const aliveRef = useRef(true);
  const seqRef = useRef(0);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (refreshTimeoutRef.current !== null) {
        window.clearTimeout(refreshTimeoutRef.current);
        refreshTimeoutRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (passwordFor === null) return;
    let active = true;
    invoke("set_window_keyboard_focus", { enabled: true })
      .catch(() => {})
      .finally(() => {
        if (active) passwordInputRef.current?.focus();
      });
    return () => {
      active = false;
      invoke("set_window_keyboard_focus", { enabled: false }).catch(() => {});
    };
  }, [passwordFor]);

  const refresh = useCallback(async () => {
    const seq = ++seqRef.current;
    try {
      if (kind === "wifi") {
        const res = await invoke<WifiNetwork[]>("wifi_scan");
        if (!aliveRef.current || seq !== seqRef.current) return;
        setNetworks(res);
      } else if (kind === "audio") {
        if (audioTab === "mixer") {
          const fresh = await invoke<AudioAppSession[]>("get_audio_sessions");
          if (!aliveRef.current || seq !== seqRef.current) return;
          setSessions((prev) => {
            if (!draggingAppRef.current || !prev) return fresh;
            const dragged = prev.find((p) => p.pid === draggingAppRef.current);
            if (!dragged) return fresh;
            return fresh.map((item) => (item.pid === dragged.pid ? dragged : item));
          });
        } else {
          const res = await invoke<OutputDevice[]>("get_audio_devices");
          if (!aliveRef.current || seq !== seqRef.current) return;
          setOutputs(res);
        }
      } else {
        const res = await invoke<BluetoothDeviceInfo[]>("bluetooth_devices");
        if (!aliveRef.current || seq !== seqRef.current) return;
        setDevices(res);
      }
      if (aliveRef.current && seq === seqRef.current) setError("");
    } catch (e) {
      if (!aliveRef.current || seq !== seqRef.current) return;
      setError(String(e));
      if (kind === "wifi") setNetworks((prev) => prev ?? []);
      else if (kind === "audio") {
        if (audioTab === "mixer") setSessions((prev) => prev ?? []);
        else setOutputs((prev) => prev ?? []);
      } else setDevices((prev) => prev ?? []);
    }
  }, [kind, audioTab]);

  useEffect(() => {
    void refresh();
    const intervalMs = kind === "audio" && audioTab === "mixer" ? 2500 : REFRESH_MS;
    const timer = setVisibleInterval(() => void refresh(), intervalMs);
    return () => {
      clearInterval(timer);
      if (refreshTimeoutRef.current !== null) {
        window.clearTimeout(refreshTimeoutRef.current);
        refreshTimeoutRef.current = null;
      }
    };
  }, [refresh, kind, audioTab]);

  const t = useT();
  const run = async (label: string, action: () => Promise<unknown>) => {
    setBusy(label);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      if (aliveRef.current) {
        setBusy("");
        if (refreshTimeoutRef.current !== null) {
          window.clearTimeout(refreshTimeoutRef.current);
        }
        refreshTimeoutRef.current = window.setTimeout(() => {
          if (aliveRef.current) void refresh();
        }, 1200);
      }
    }
  };

  const joinNetwork = (network: WifiNetwork) => {
    if (network.connected) return;
    if (network.secured && !network.known) {
      setPasswordFor(network.ssid);
      setPassword("");
      return;
    }
    void run(network.ssid, () => invoke("wifi_connect", { ssid: network.ssid, password: null }));
  };

  const submitPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordFor || !password) return;
    const ssid = passwordFor;
    const key = password;
    setPasswordFor(null);
    setPassword("");
    void run(ssid, () => invoke("wifi_connect", { ssid, password: key }));
  };

  const handleAppVolume = (pid: number, vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    setSessions((prev) =>
      prev
        ? prev.map((s) =>
            s.pid === pid
              ? { ...s, volume: clamped, is_muted: clamped > 0 ? false : s.is_muted }
              : s
          )
        : prev
    );
    invoke("set_app_volume", { pid, volume: clamped }).catch(() => {});
  };

  const handleAppMute = (pid: number, nextMuted: boolean) => {
    setSessions((prev) =>
      prev ? prev.map((s) => (s.pid === pid ? { ...s, is_muted: nextMuted } : s)) : prev
    );
    invoke("set_app_mute", { pid, muted: nextMuted }).catch(() => {});
  };

  const list =
    kind === "wifi"
      ? networks
      : kind === "audio"
      ? (audioTab === "mixer" ? sessions : outputs)
      : devices;
  const loading = list === null;
  const empty = list?.length === 0;
  const title = t(kind === "wifi" ? "connections.wifi.title" : kind === "audio" ? (audioTab === "mixer" ? "connections.audio.mixer" : "connections.audio.title") : "connections.bluetooth.title");
  const emptyText = t(kind === "wifi" ? "connections.wifi.empty" : kind === "audio" ? (audioTab === "mixer" ? "connections.audio.mixerEmpty" : "connections.audio.empty") : "connections.bluetooth.empty");

  return (
    <div className="cv-root" onClick={(e) => e.stopPropagation()}>
      <div className="cv-header">
        <button className="cv-back" onClick={onBack} aria-label={t("common.back")}>
          <ChevronLeft size={16} />
        </button>
        <span className="cv-title">{title}</span>
        {kind === "audio" && (
          <div className="cv-tabs" role="tablist">
            <button
              type="button"
              className={`cv-tab${audioTab === "mixer" ? " active" : ""}`}
              onClick={() => setAudioTab("mixer")}
            >
              {t("connections.audio.mixer")}
            </button>
            <button
              type="button"
              className={`cv-tab${audioTab === "devices" ? " active" : ""}`}
              onClick={() => setAudioTab("devices")}
            >
              {t("connections.audio.devices")}
            </button>
          </div>
        )}
        <button className="cv-link" onClick={onOpenWindowsSettings}>{t("connections.windowsSettings")}</button>
      </div>

      <div className="cv-list">
        {loading && <div className="cv-hint">{kind === "wifi" ? t("connections.scanning") : t("connections.loading")}</div>}
        {!loading && empty && !error && <div className="cv-hint">{emptyText}</div>}

        {kind === "audio" && audioTab === "mixer" && sessions?.map((s) => {
          const shownVol = s.is_muted ? 0 : s.volume;
          return (
            <div key={s.pid} className={`cv-mixer-row${s.is_muted ? " is-muted" : ""}`}>
              <div className="cv-mixer-top">
                <button
                  type="button"
                  className={`cv-mixer-mute${s.is_muted ? " is-muted" : ""}`}
                  title={s.is_muted ? t("connections.audio.unmute") : t("connections.audio.mute")}
                  onClick={() => handleAppMute(s.pid, !s.is_muted)}
                >
                  {s.is_muted || s.volume <= 0.005 ? <VolumeX size={13} /> : <Volume2 size={13} />}
                </button>
                <span className="cv-mixer-name">{s.name}</span>
                <span className="cv-mixer-pct">{Math.round(shownVol * 100)}%</span>
              </div>
              <div className="cv-mixer-slider-wrap">
                <div className="cv-mixer-track">
                  <div className="cv-mixer-fill" style={{ width: `${shownVol * 100}%` }} />
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.01"
                    value={s.volume}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      draggingAppRef.current = s.pid;
                    }}
                    onPointerUp={() => {
                      draggingAppRef.current = null;
                    }}
                    onPointerCancel={() => {
                      draggingAppRef.current = null;
                    }}
                    onChange={(e) => handleAppVolume(s.pid, parseFloat(e.target.value))}
                    className="cv-mixer-input"
                  />
                </div>
              </div>
            </div>
          );
        })}

        {kind === "audio" && audioTab === "devices" && outputs?.map((o) => (
          <div
            key={o.id}
            className={`cv-row${o.is_default ? " connected" : ""}${busy === o.id ? " busy" : ""}`}
            onClick={() => { if (!o.is_default) void run(o.id, () => invoke("set_default_audio_device", { id: o.id })); }}
          >
            <Speaker size={13} className="cv-bt-icon" />
            <span className="cv-name">{o.name}</span>
            {o.is_default ? <Check size={14} /> : <span className="cv-status">{busy === o.id ? t("connections.switching") : ""}</span>}
          </div>
        ))}

        {kind === "wifi" && networks?.map((n) => (
          <div key={n.ssid}>
            <div
              className={`cv-row${n.connected ? " connected" : ""}${busy === n.ssid ? " busy" : ""}`}
              onClick={() => joinNetwork(n)}
            >
              <SignalBars signal={n.signal} />
              <span className="cv-name">{n.ssid}</span>
              {n.secured && <Lock size={11} className="cv-lock" />}
              <span className="cv-status">{busy === n.ssid ? t("connections.connecting") : n.connected ? t("connections.connected") : n.known ? t("connections.saved") : ""}</span>
              {n.connected && (
                <button className="cv-action" onClick={(e) => { e.stopPropagation(); void run(n.ssid, () => invoke("wifi_disconnect")); }}>
                  {t("connections.disconnect")}
                </button>
              )}
              {n.known && !n.connected && (
                <button
                  className="cv-icon-btn"
                  title={t("connections.forget")}
                  onClick={(e) => { e.stopPropagation(); void run(n.ssid, () => invoke("wifi_forget", { ssid: n.ssid })); }}
                >
                  <X size={12} />
                </button>
              )}
            </div>
            {passwordFor === n.ssid && (
              <form className="cv-password" onSubmit={submitPassword}>
                <input
                  ref={passwordInputRef}
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t("connections.password")}
                  spellCheck={false}
                />
                <button type="submit" disabled={!password}>{t("connections.join")}</button>
              </form>
            )}
          </div>
        ))}

        {kind === "bluetooth" && devices?.map((d) => (
          <div key={d.id} className={`cv-row${d.connected ? " connected" : ""}`}>
            <Bluetooth size={13} className="cv-bt-icon" />
            <span className="cv-name">{d.name}</span>
            <span className="cv-status">{d.connected ? t("connections.connected") : t("connections.paired")}</span>
            {confirmRemove === d.id ? (
              <button
                className="cv-action danger"
                onClick={() => { setConfirmRemove(null); void run(d.id, () => invoke("bluetooth_unpair", { id: d.id })); }}
              >
                {t("connections.removeConfirm")}
              </button>
            ) : (
              <button className="cv-icon-btn" title={t("connections.removeDevice")} onClick={() => setConfirmRemove(d.id)}>
                <X size={12} />
              </button>
            )}
          </div>
        ))}
      </div>

      {error && <div className="cv-error">{error}</div>}
    </div>
  );
}

