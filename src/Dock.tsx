import { Suspense, lazy, useState, useEffect, useLayoutEffect, useMemo, useRef, memo, type MouseEvent as ReactMouseEvent } from 'react';
import { motion, AnimatePresence, Reorder } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import './Dock.css';
import './surfaces.css';
import { SurfaceShape } from "./components/SurfaceShape";
import { initTheme } from './theme';
import { hydrateStorageFromSettings } from './storage';
import { openSettingsAt } from './settingsNav';
import { useSettingsSync } from './hooks/useSettingsSync';
import { useT } from './i18n';
import { PlayIcon, PauseIcon, SkipBackIcon, SkipForwardIcon } from './icons';
import { setVisibleInterval, setRegionInterval } from "./hooks/visibleInterval";
import { appAttention } from "./attention";
import { DockSearch, loadInstalledApps, normalizeSearchText } from "./components/DockSearch";
import { useNuvoraOSLogo } from "./nuvoraosLogo";
// Deferred like the notch copy: the season layer does not delay the dock's
// first frame, and the local chunk is evaluated right after mount.
const SeasonLayer = lazy(() =>
  import("./components/SeasonLayer").then((m) => ({ default: m.SeasonLayer })),
);
import { ViceCoast } from "./components/NeonCoastLayer";
import { Zap, Plus, CalendarDays, Settings as SettingsIcon, ListChecks, RotateCcw, Trash2, Power, Copy, Pin, PinOff, Image as ImageIcon, X, AppWindow, SlidersHorizontal } from "lucide-react";
interface AppInfo {
  name: string;
  path: string;
  icon: string | null;
  is_running: boolean;
  is_pinned?: boolean;
  hwnd?: number;
  executable?: string;
  all_hwnds?: [number, string][];
  args?: string;
}

// Browser hosts (Edge/Chrome/Brave/ApplicationFrameHost) run every PWA/UWP window, so the
// title is part of the identity or two PWAs would merge into one item.
const HOST_PROCESSES = ['msedge.exe', 'chrome.exe', 'brave.exe', 'applicationframehost.exe'];
export function isBrowserHost(path: string) {
  const p = path.toLowerCase();
  return HOST_PROCESSES.some(host => p.includes(host));
}

// Stable identity for a dock item.
export function appIdentity(p: string, executable?: string, name?: string) {
  if (!p) return "";
  const normalized = p.toLowerCase().replace(/\\/g, '/');
  // Shell application ids (AUMIDs) and bare names are unique on their own.
  if (!normalized.includes('/')) return normalized;
  if (name && isBrowserHost(normalized)) {
    return `${normalized}:${name.toLowerCase()}`;
  }
  if (executable) return `${normalized}:${executable.toLowerCase()}`;
  return normalized;
}

const itemKey = (app: AppInfo) => appIdentity(app.path, app.executable, app.name);

// Fuzzy identity: a running window and its installed or pinned entry can have different
// paths (exe, .lnk, AUMID), so exact keys miss.
export function isSameApp(a: AppInfo, b: AppInfo): boolean {
  if (!a.path || !b.path) return false;
  if (itemKey(a) === itemKey(b)) return true;
  // Browser hosts run many apps under one exe, only the full identity can match those.
  if (isBrowserHost(a.path) || isBrowserHost(b.path)) return false;
  const aId = isIdentifier(a.path);
  const bId = isIdentifier(b.path);
  // Two opaque shell ids match only exactly (checked above).
  if (aId && bId) return false;
  if (aId !== bId) {
    // One side is an AUMID, the other a file path. AUMIDs contain the product name, so match
    // on overlapping display names plus the exe stem inside the id.
    const fileSide = aId ? b : a;
    const idLower = (aId ? a : b).path.toLowerCase();
    const na = a.name.toLowerCase();
    const nb = b.name.toLowerCase();
    if (na !== nb && !na.includes(nb) && !nb.includes(na)) return false;
    const stem = (fileSide.executable?.toLowerCase() || fileOf(fileSide.path)).replace(
      /\.(exe|lnk)$/,
      ""
    );
    return stem.length >= 3 && idLower.includes(stem);
  }
  if (appIdentity(a.path) === appIdentity(b.path)) return true;
  const normExe = (s: string) => (s.endsWith(".exe") ? s : `${s}.exe`);
  const aExe = a.executable?.toLowerCase() || fileOf(a.path);
  const bExe = b.executable?.toLowerCase() || fileOf(b.path);
  if (!aExe || !bExe) return false;
  return normExe(aExe) === normExe(bExe);
}

const fileOf = (p: string) =>
  (p.split("/").pop()?.split("\\").pop()?.toLowerCase() || "").replace(/\.lnk$/, "");

// AUMIDs identify one app. Two PWAs in the same browser must never match on the shared exe name.
const isIdentifier = (p: string) => !p.includes('/') && !p.includes('\\');

// NuvoraOS's own windows (and the pinned launcher) use the bundled mascot instead
// of the icon extracted from the exe, so a stale Windows icon cache can never
// bring the old NuvoraOS/letter mark back into the dock.
const isNuvoraOSWindow = (app: { name: string; path: string }) => {
  const path = app.path.toLowerCase();
  const name = app.name.toLowerCase();
  return path.includes('nuvoraos.exe') || name === 'nuvoraos';
};

function parseDrives(val: string | null): string[] {
  try {
    const parsed = JSON.parse(val ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((d): d is string => typeof d === "string") : [];
  } catch {
    return [];
  }
}

type DockMenuShortcut = { id: string; label: string; path: string };

function parseMenuShortcuts(val: string | null): DockMenuShortcut[] {
  try {
    const parsed = JSON.parse(val ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (d): d is DockMenuShortcut =>
        d && typeof d.id === "string" && typeof d.label === "string" && typeof d.path === "string"
    );
  } catch {
    return [];
  }
}

const solidIconCache = new Map<string, boolean>();

function hasOpaqueCorners(img: HTMLImageElement): boolean {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 16;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;
    return [[0, 0], [15, 0], [0, 15], [15, 15]].every(([x, y]) => data[(y * 16 + x) * 4 + 3] > 235);
  } catch {
    return false;
  }
}

function DockAppIcon({ src, alt, nuvoraos }: { src: string | undefined; alt: string; nuvoraos: boolean }) {
  const [solid, setSolid] = useState(() => (src ? solidIconCache.get(src) ?? false : false));
  return (
    <img
      src={src}
      alt={alt}
      className={nuvoraos ? 'nuvoraos-icon-img' : solid ? 'solid-icon' : ''}
      draggable={false}
      onLoad={(e) => {
        if (nuvoraos || !src) return;
        if (!solidIconCache.has(src)) solidIconCache.set(src, hasOpaqueCorners(e.currentTarget));
        setSolid(solidIconCache.get(src) ?? false);
      }}
    />
  );
}

// Start button icon: a public asset, or the data URI of an uploaded icon ("custom:" prefix).
// "default" follows the user's custom NuvoraOS logo.
function resolveStartIcon(startIcon: string, nuvoraosLogo: string): string {
  if (startIcon === "windows") return "/windows.svg";
  if (startIcon.startsWith("custom:")) return startIcon.slice("custom:".length);
  return nuvoraosLogo;
}

// Stable module-level constants so object references never change between renders,
// preventing Framer Motion from re-triggering animations on every re-render.
const ITEM_ENTRY_TRANSITION = {
  opacity: { duration: 0.15, delay: 0.15 },
  scale: { type: 'spring' as const, stiffness: 400, damping: 25, delay: 0.15 }
};
// Critically damped but tighter than before: a reveal now settles in ~150 ms
// instead of ~230 ms, which reads as "instant" without adding overshoot.
const DOCK_SPRING = { type: "spring", stiffness: 420, damping: 32, mass: 0.6 } as const;
const ITEM_INITIAL = { opacity: 0, scale: 0 };
const ITEM_ANIMATE = { opacity: 1, scale: 1 };
const ITEM_EXIT = { opacity: 0, scale: 0 };
// Without an explicit transition framer-motion's default spring makes the hover lift bounce.
// Icons do not grow on hover or while dragging: the plate is already the icon's
// frame, and scaling it made ordinary apps look like they were popping out.
// A short lift plus a brightness change is enough feedback and costs no layout.
const ICON_SPRING = { type: "spring", stiffness: 500, damping: 38 } as const;
const ICON_VARIANTS = {
  idle: { y: 0, scale: 1, filter: "brightness(1)", transition: ICON_SPRING },
  hover: { y: -3, scale: 1, filter: "brightness(1.12)", transition: ICON_SPRING },
  drag: { y: -3, scale: 1, opacity: 0.75, transition: ICON_SPRING },
  tap: { scale: 0.96, transition: ICON_SPRING }
};

function SearchIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="7" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4.5" width="18" height="16" rx="3" />
      <line x1="3" y1="10" x2="21" y2="10" />
      <line x1="8" y1="2.5" x2="8" y2="6.5" />
      <line x1="16" y1="2.5" x2="16" y2="6.5" />
    </svg>
  );
}

function ChevronUpIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="6 15 12 9 18 15" />
    </svg>
  );
}

function NotepadIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 3.5h9l3.5 3.5v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-15.5a1 1 0 0 1 1-1z" />
      <path d="M14.5 3.5V7.5h4" />
      <path d="M8.5 12h7M8.5 15.5h7" />
    </svg>
  );
}

function TaskViewIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="14" height="11" rx="2.5" />
      <path d="M7 19.5h12a2.5 2.5 0 0 0 2.5-2.5V9.5" />
    </svg>
  );
}

function RecycleIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7h16" />
      <path d="M9 7V4.5h6V7" />
      <path d="M6 7l1 13h10l1-13" />
      <line x1="10" y1="11" x2="10" y2="16" />
      <line x1="14" y1="11" x2="14" y2="16" />
    </svg>
  );
}

function DriveIcon({ letter }: { letter: string }) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2.5" y="7" width="19" height="10" rx="3" />
      <text x="12" y="14.6" textAnchor="middle" fontSize="7.5" fontWeight="700" fill="currentColor" stroke="none">{letter}</text>
    </svg>
  );
}

// One dot per open window, capped at three.
interface AppMediaSession {
  app_id: string;
  title: string;
  artist: string;
  is_playing: boolean;
}

function sessionForApp(app: AppInfo, sessions: AppMediaSession[]): AppMediaSession | undefined {
  const exe = (app.executable || app.path.split(/[\\/]/).pop() || "").toLowerCase().replace(/\.exe$/, "");
  if (!exe) return undefined;
  return sessions.find((s) => s.app_id.toLowerCase().replace(/\.exe$/, "").includes(exe));
}

// Window titles of an item, joined; unread counts live in them.
const windowTitles = (app: AppInfo) => app.all_hwnds?.map(([, title]) => title).join("\n") ?? "";

// Shown on apps that want attention, with the unread count when the app gives one.
function AttentionBadge({ count }: { count: number }) {
  return (
    <span className={`attention-badge${count > 0 ? " has-count" : ""}`}>
      {count > 99 ? "99+" : count > 0 ? count : null}
    </span>
  );
}

function WindowDots({ count }: { count: number }) {
  return (
    <div className={`window-dots${count > 1 ? " multi" : ""}`}>
      <div className="active-indicator" />
    </div>
  );
}

// Taskbar clock. The notch has the full time block, but once the dock spans the
// bottom of the screen it needs its own time too, otherwise the right end is an
// empty strip. Twelve-hour format follows the same user setting as the notch.
function DockClock() {
  const [now, setNow] = useState(() => new Date());
  const [use24h, setUse24h] = useState(() => localStorage.getItem("nuvoraos-time-format-24h") !== "false");

  useEffect(() => {
    // The clock only changes once a minute, but this used to re-render the
    // whole dock every second (`setNow(new Date())` always produced a new
    // object, so React could not bail out). Align the first tick with the next
    // minute and re-arm; a hidden window that comes back (game boost) also
    // refreshes immediately so it never shows a stale minute.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      timer = setTimeout(() => {
        setNow(new Date());
        schedule();
      }, 60_000 - (Date.now() % 60_000) + 50);
    };
    schedule();
    const onVisibility = () => {
      if (!document.hidden) setNow(new Date());
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    const onStorage = () => setUse24h(localStorage.getItem("nuvoraos-time-format-24h") !== "false");
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // The `storage` event does not fire reliably between WebView2 windows, so a
  // format switch in Settings left this clock on the old format until restart.
  useSettingsSync({
    "nuvoraos-time-format-24h": (v) => setUse24h(v !== false && v !== "false"),
  });

  const time = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: !use24h });
  const date = now.toLocaleDateString([], { day: "2-digit", month: "2-digit" });

  return (
    <div
      className="dock-clock"
      onClick={(e) => { e.stopPropagation(); invoke("open_calendar_window").catch(() => {}); }}
    >
      <span className="dock-clock-date">{date}</span>
      <span className="dock-clock-time">{time}</span>
    </div>
  );
}

const Dock = memo(function Dock() {
  const t = useT();
  useEffect(() => {
    return initTheme({ backdrop: true });
  }, []);

  const [pinnedApps, setPinnedApps] = useState<AppInfo[]>([]);
  const [activeApps, setActiveApps] = useState<AppInfo[]>([]);
  const iconsRef = useRef<Record<string, string>>({});
  const [, setIconsTick] = useState(0); 
  const [dockMode, setDockMode] = useState(() => {
    const raw = localStorage.getItem("nuvoraos-dock-mode") || "smart";
    if (raw === "auto-hide") return "smart";
    return raw;
  });
  const [dockPreviewEnabled, setDockPreviewEnabled] = useState(() => localStorage.getItem("nuvoraos-dock-preview-enabled") !== "false");
  const [previewDelay, setPreviewDelay] = useState(() => { const v = localStorage.getItem("nuvoraos-dock-preview-delay"); return v === null ? 300 : Number(v) || 0; });
  const [hideDelay, setHideDelay] = useState(() => Number(localStorage.getItem("nuvoraos-dock-hide-delay")) || 800);
  const [dockAttentionEnabled, setDockAttentionEnabled] = useState(() => localStorage.getItem("nuvoraos-dock-attention-enabled") !== "false");
  const [attentionWindows, setAttentionWindows] = useState<Set<number>>(() => new Set());
  const [dockSearchEnabled, setDockSearchEnabled] = useState(() => localStorage.getItem("nuvoraos-dock-search-enabled") !== "false");
  // NuvoraOS's own launcher instead of handing the click to Windows Search.
  const [dockSearchNative, setDockSearchNative] = useState(() => localStorage.getItem("nuvoraos-dock-search-native") !== "false");
  const [dockCalendarEnabled, setDockCalendarEnabled] = useState(() => localStorage.getItem("nuvoraos-dock-calendar-enabled") !== "false");
  const [legacyMode, setLegacyMode] = useState(() => localStorage.getItem("nuvoraos-legacy-mode") === "true");
  const [dockTray, setDockTray] = useState(() => localStorage.getItem("nuvoraos-dock-tray-enabled") !== "false");
  const [dockNotepad, setDockNotepad] = useState(() => localStorage.getItem("nuvoraos-dock-notepad-enabled") !== "false");
  const [dockTaskView, setDockTaskView] = useState(() => localStorage.getItem("nuvoraos-dock-taskview-enabled") === "true");
  const [dockShowDesktop, setDockShowDesktop] = useState(() => localStorage.getItem("nuvoraos-dock-show-desktop-corner") === "true");
  // Showing the desktop hides every window, including the one this button sits
  // in. If the dock then auto-hides there is no way to press the same button a
  // second time, so the user is stuck on the desktop ("I click and can't get
  // out"). Keep the dock pinned open for a few seconds after the toggle so the
  // second click can bring the windows back.
  const [desktopTogglePinned, setDesktopTogglePinned] = useState(false);
  const desktopToggleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toggleDesktop = (e: ReactMouseEvent) => {
    e.stopPropagation();
    setDesktopTogglePinned(true);
    if (desktopToggleTimer.current) clearTimeout(desktopToggleTimer.current);
    desktopToggleTimer.current = setTimeout(() => setDesktopTogglePinned(false), 6000);
    invoke('show_desktop').catch(() => {});
  };
  useEffect(() => () => {
    if (desktopToggleTimer.current) clearTimeout(desktopToggleTimer.current);
  }, []);
  const [dockRecycle, setDockRecycle] = useState(() => localStorage.getItem("nuvoraos-dock-recycle-enabled") === "true");
  const [dockDrives, setDockDrives] = useState<string[]>(() => parseDrives(localStorage.getItem("nuvoraos-dock-drives")));
  const [dockMenuHidden, setDockMenuHidden] = useState<string[]>(() => parseDrives(localStorage.getItem("nuvoraos-dock-menu-hidden")));
  const [dockMenuShortcuts, setDockMenuShortcuts] = useState<DockMenuShortcut[]>(() => parseMenuShortcuts(localStorage.getItem("nuvoraos-dock-menu-shortcuts")));
  // Off by default: NuvoraOS's own menu. On: the app's Windows menu.
  const [dockMenuNative, setDockMenuNative] = useState(() => localStorage.getItem("nuvoraos-dock-menu-native") === "true");
  const [fpsThrottled, setFpsThrottled] = useState(() => localStorage.getItem("nuvoraos-fps-boost-throttled") === "true");
  useSettingsSync({
    "nuvoraos-fps-boost-throttled": (val) => setFpsThrottled(val === true || val === "true"),
  });
  const toggleFpsBoost = () => {
    const next = !fpsThrottled;
    setFpsThrottled(next);
    localStorage.setItem("nuvoraos-fps-boost-throttled", String(next));
    invoke("save_setting", { key: "nuvoraos-fps-boost-throttled", value: String(next) }).catch(console.error);
    invoke("set_manual_perf", { enabled: next }).catch(console.error);
  };
  const [dockIconOnly, setDockIconOnly] = useState(() => localStorage.getItem("nuvoraos-dock-icon-only") === "true");
  const [dockAdaptive, setDockAdaptive] = useState(() => localStorage.getItem("nuvoraos-dock-adaptive") === "true");
  // Keep the dock visible on the desktop. On by default: a taskbar replacement
  // should not disappear just because you closed every window.
  const [dockDesktopPersist, setDockDesktopPersist] = useState(() => localStorage.getItem("nuvoraos-dock-desktop-persist") !== "false");
  const [notchAtBottom, setNotchAtBottom] = useState(() => localStorage.getItem("nuvoraos-notch-position") === "bottom-right");
  const [startIcon, setStartIcon] = useState(() => localStorage.getItem("nuvoraos-start-icon") || "default");
  // The user's own picture, shared by the notch, dock and settings. Falls back
  // to the bundled mark when they have not picked one.
  const nuvoraosLogo = useNuvoraOSLogo();
  const [dockMixedReorder, setDockMixedReorder] = useState(() => localStorage.getItem("nuvoraos-dock-mixed-reorder") === "true");
  const [mixedOrder, setMixedOrder] = useState<string[]>([]);
  const [previewData, setPreviewData] = useState<{ id: string, previews: { hwnd: number, title: string, image: string }[] } | null>(null);
  // Path of the dock app under a file being dragged from Explorer, if any.
  const [fileDragTarget, setFileDragTarget] = useState<string | null>(null);
  const [isDockHovered, setIsDockHovered] = useState(false);
  const [isEdgeHovered, setIsEdgeHovered] = useState(false);
  const [isOverlapped, setIsOverlapped] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isShellSurfaceFocused, setIsShellSurfaceFocused] = useState(false);
  const [showAddPopup, setShowAddPopup] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number, y: number, app: AppInfo | null } | null>(null);
  const [contextMenuHeight, setContextMenuHeight] = useState(0);
  const [contextMenuWidth, setContextMenuWidth] = useState(0);
  const [activeOrder, setActiveOrder] = useState<string[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  // The app poll reads this instead of closing over the state, so starting or
  // ending a drag no longer tears down and re-registers the whole poll effect
  // (settings reload + listeners + IPC warm-up on every drag).
  const isDraggingRef = useRef(isDragging);
  isDraggingRef.current = isDragging;
  const [hoveredApp, setHoveredApp] = useState<string | null>(null);
  const [pressedApp, setPressedApp] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [isImpacted, setIsImpacted] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [startupAnimating, setStartupAnimating] = useState(false);
  const [customIcons, setCustomIcons] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<string | null>(null);
  const iconPickerTargetRef = useRef<string | null>(null);
  const toastTimerRef = useRef<any>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const [popupBottom, setPopupBottom] = useState(56);
  const [scale, setScale] = useState(() => {
    const n = parseFloat(localStorage.getItem("nuvoraos-scale") || "1.0");
    return Number.isFinite(n) && n > 0 ? n : 1.0;
  });
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const pinnedItemsRef = useRef<AppInfo[]>([]);
  const handleAppClickRef = useRef<(app: AppInfo) => void>(() => {});
  const initialDataReadyRef = useRef<{ done: boolean; resolvers: Array<() => void> }>({ done: false, resolvers: [] });
  const initialPinnedLoadedRef = useRef(false);
  const initialActiveLoadedRef = useRef(false);
  const markInitialDataPart = (part: "pinned" | "active") => {
    if (part === "pinned") initialPinnedLoadedRef.current = true;
    if (part === "active") initialActiveLoadedRef.current = true;
    if (initialPinnedLoadedRef.current && initialActiveLoadedRef.current && !initialDataReadyRef.current.done) {
      initialDataReadyRef.current.done = true;
      initialDataReadyRef.current.resolvers.splice(0).forEach((fn) => fn());
    }
  };
  const waitInitialData = (maxWaitMs = 450) =>
    initialDataReadyRef.current.done
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            resolve();
          };
          initialDataReadyRef.current.resolvers.push(finish);
          window.setTimeout(finish, maxWaitMs);
        });

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);



  // Measure the dock pill when the popup opens. The card tucks ~14px behind it,
  // so the seam stays fused even if the measurement is slightly off.
  useEffect(() => {
    if (showAddPopup || showSearch) {
      const h = dockRef.current?.getBoundingClientRect().height ?? 0;
      if (h > 0) setPopupBottom(h / (scale || 1) - 14);
    }
  }, [showAddPopup, showSearch, scale]);

  const isCurrentlyHovered = isDockHovered || isEdgeHovered;
  const [interactionState, setInteractionState] = useState<'active' | 'grace' | 'none'>('none');
  const isAnyInteraction = isCurrentlyHovered || !!contextMenu || showAddPopup || showSearch;
  
  const previewTimerRef = useRef<any>(null);
  const isPreviewHoveredRef = useRef(false);
  const [mediaSessions, setMediaSessions] = useState<AppMediaSession[]>([]);
  const hoveredAppRef = useRef<string | null>(null);

  useEffect(() => {
    if (isAnyInteraction) {
      setInteractionState('active');
    } else if (interactionState !== 'none') {
      setInteractionState('grace');
      const timer = setTimeout(() => setInteractionState('none'), hideDelay);
      return () => clearTimeout(timer);
    }
  }, [isAnyInteraction, hideDelay]);

  // The dock used to hide whenever the desktop was focused. A taskbar
  // replacement should stay put while you work on the desktop, so that case is
  // now opt-out (Settings > Dock > "Keep the dock on the desktop"). The same
  // switch also stops peek mode from hiding the dock on an empty desktop; with
  // a window on screen peek still gets out of the way.
  const isHidden = !desktopTogglePinned && (((dockMode === 'smart' || dockMode === 'peek') && (isFullscreen || (isShellSurfaceFocused && !dockDesktopPersist))) ||
    (!startupAnimating && (
      (dockMode === 'smart' && isOverlapped && interactionState === 'none') ||
      (dockMode === 'peek' && interactionState === 'none' && (!dockDesktopPersist || isOverlapped))
    )));

  // Adaptive mode (fixed dock): stretch to a full-width taskbar while a window
  // is maximized. It stays off by default so the dock keeps its compact pill.
  const isAdaptive = dockAdaptive && dockMode === 'fixed' && isExpanded && !isHidden;
  // Nearly full width, 24px margin per side. Width is pre-scale, so (viewport - 48*scale) / scale.
  const adaptiveWidth = (viewportWidth - 48 * scale) / scale;

  useEffect(() => {
    let cleared = false;
    let disposed = false;
    let started = false;
    const startupTimers: ReturnType<typeof setTimeout>[] = [];
    let unlistenPositioned: (() => void) | undefined;

    const triggerStartup = () => {
      if (started || disposed) return;
      started = true;
      cleared = true;
      clearInterval(interval);
      setStartupAnimating(true);
      setIsReady(true);
      const t0 = performance.now();
      startupTimers.push(
        setTimeout(() => setIsImpacted(true), 240),
        setTimeout(() => {
          waitInitialData(380).then(() => {
            if (disposed) return;
            const elapsed = performance.now() - t0;
            const remain = Math.max(0, 320 - elapsed);
            startupTimers.push(
              setTimeout(() => {
                if (disposed) return;
                setIsExpanded(true);
                startupTimers.push(
                  setTimeout(() => {
                    if (!disposed) setStartupAnimating(false);
                  }, 950)
                );
              }, remain)
            );
          });
        }, 0),
      );
    };

    const checkVisibility = async (): Promise<boolean> => {
      try {
        const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
        const visible = await getCurrentWebviewWindow().isVisible();
        if (visible && !disposed) {
          triggerStartup();
          return true;
        }
      } catch {}
      return false;
    };

    getCurrentWebviewWindow()
      .listen<boolean>("dock-positioned", () => {
        triggerStartup();
      })
      .then((fn) => {
        if (disposed) fn();
        else unlistenPositioned = fn;
      })
      .catch(() => {});

    // Poll until visible. There is no hard cap because the dock can be turned
    // on later, but the cadence backs off hard: one IPC check every 5s after
    // the first few seconds instead of an uncapped 1s wakeup for the session.
    let attempts = 0;
    const interval = setVisibleInterval(async () => {
      if (cleared || disposed) return;
      attempts++;
      if (attempts > 25 && attempts % 25 !== 0) return;
      if (await checkVisibility()) {
        clearInterval(interval);
        cleared = true;
      }
    }, 200);

    // Also attempt immediately
    checkVisibility().then(ok => { if (ok) { clearInterval(interval); cleared = true; } });

    return () => {
      disposed = true;
      clearInterval(interval);
      unlistenPositioned?.();
      startupTimers.forEach(clearTimeout);
      cleared = true;
    };
  }, []);

  useEffect(() => {
    let lastSent = "";
    const updateRect = () => {
      if (dockRef.current) {
        const rect = dockRef.current.getBoundingClientRect();
        const hasPreview = !!previewData;
        const snowmen = Array.from(
          dockRef.current.querySelectorAll<HTMLElement>('.season-snowman[data-live="1"], .season-crab[data-live="1"]')
        );
        const lift = snowmen.length
          ? Math.max(...snowmen.map((s) => s.offsetHeight)) + 4
          : 0;
        const next = {
          x: Math.round(rect.x) - (hasPreview ? 500 : 0),
          y: Math.round(rect.y) - (hasPreview ? 320 : 0) - lift,
          width: Math.round(rect.width) + (hasPreview ? 1000 : 0),
          height: Math.round(rect.height) + (hasPreview ? 320 : 0) + lift
        };
        const key = `${next.x},${next.y},${next.width},${next.height}`;
        if (key === lastSent) return;
        lastSent = key;
        invoke('update_dock_rect', { rect: next }).catch(() => { lastSent = ""; });
      }
    };

    updateRect();
    window.addEventListener('resize', updateRect);
    window.addEventListener('nuvoraos-snowman-change', updateRect);
    const observer = new ResizeObserver(updateRect);
    if (dockRef.current) observer.observe(dockRef.current);

    // Track slide animations with a bounded 600ms window on transition instead
    // of waking at 8.3 Hz forever while the dock is completely idle.
    let transitionTimer: ReturnType<typeof setInterval> | undefined;
    let ticks = 0;
    transitionTimer = setRegionInterval(() => {
      updateRect();
      ticks += 1;
      if (ticks >= 5 && transitionTimer !== undefined) {
        clearInterval(transitionTimer);
        transitionTimer = undefined;
      }
    }, 120);

    return () => {
      window.removeEventListener('resize', updateRect);
      window.removeEventListener('nuvoraos-snowman-change', updateRect);
      observer.disconnect();
      if (transitionTimer !== undefined) clearInterval(transitionTimer);
    };
  }, [isHidden, previewData, scale, isAdaptive, pinnedApps.length, activeApps.length]);

  const refreshDockMode = () => {
    invoke<string>('get_dock_mode_for_window').then(setDockMode).catch(() => {});
  };

  useEffect(() => {
    let warmTimer: ReturnType<typeof setTimeout> | undefined;
    const init = async () => {
      const settings: any = await invoke('load_settings').catch(() => ({}));
      hydrateStorageFromSettings(settings);
      const getVal = (key: string, fallback: string | null = null) => {
        const val = settings[key];
        if (val !== undefined && val !== null) return String(val);
        const local = localStorage.getItem(key);
        if (local !== null) return local;
        return fallback;
      };

      refreshDockMode();

      setHideDelay(Number(getVal("nuvoraos-dock-hide-delay", "800")) || 800);
      setPreviewDelay(Number(getVal("nuvoraos-dock-preview-delay", "300")) || 0);

      const preview = getVal("nuvoraos-dock-preview-enabled", "true");
      setDockPreviewEnabled(preview === "true");
      setDockAttentionEnabled(getVal("nuvoraos-dock-attention-enabled", "true") !== "false");

      const searchEnabled = getVal("nuvoraos-dock-search-enabled", "true");
      setDockSearchEnabled(searchEnabled === "true");
      setDockSearchNative(getVal("nuvoraos-dock-search-native", "true") !== "false");

      // Warm the launcher's app list while the user is still doing something
      // else, so the first magnifier click is instant.
      warmTimer = setTimeout(() => { loadInstalledApps().ready.catch(() => {}); }, 2500);

      const calendarEnabled = getVal("nuvoraos-dock-calendar-enabled", "true");
      setDockCalendarEnabled(calendarEnabled === "true");

      setLegacyMode(getVal("nuvoraos-legacy-mode", "false") === "true");
      setDockTray(getVal("nuvoraos-dock-tray-enabled", "true") !== "false");
      setDockNotepad(getVal("nuvoraos-dock-notepad-enabled", "true") !== "false");
      setDockTaskView(getVal("nuvoraos-dock-taskview-enabled", "false") === "true");
      setDockShowDesktop(getVal("nuvoraos-dock-show-desktop-corner", "false") === "true");
      // Keep the dock parked on the desktop unless the user explicitly turned
      // this off, including when the value comes from an older settings file.
      setDockDesktopPersist(getVal("nuvoraos-dock-desktop-persist", "true") !== "false");
      setDockRecycle(getVal("nuvoraos-dock-recycle-enabled", "false") === "true");
      setDockDrives(parseDrives(getVal("nuvoraos-dock-drives", "[]")));
      setDockMenuHidden(parseDrives(getVal("nuvoraos-dock-menu-hidden", "[]")));
      setDockMenuShortcuts(parseMenuShortcuts(getVal("nuvoraos-dock-menu-shortcuts", "[]")));
      setDockMenuNative(getVal("nuvoraos-dock-menu-native", "false") === "true");

      const iconOnly = getVal("nuvoraos-dock-icon-only", "false");
      setDockIconOnly(iconOnly === "true");

      const adaptive = getVal("nuvoraos-dock-adaptive", "false");
      setDockAdaptive(adaptive === "true");

      const startIconVal = getVal("nuvoraos-start-icon", "default") || "default";
      setStartIcon(startIconVal);

      const mixedReorder = getVal("nuvoraos-dock-mixed-reorder", "false");
      setDockMixedReorder(mixedReorder === "true");

      const scaleVal = getVal("nuvoraos-scale");
      // Keep a blank/corrupt value from becoming NaN: `zoom: NaN` is invalid
      // CSS and makes the dock disappear.
      if (scaleVal !== null) {
        const parsedScale = parseFloat(scaleVal);
        if (Number.isFinite(parsedScale)) setScale(parsedScale);
      }

      // With the notch parked at the bottom it already shows date + time, so the
      // dock must not draw a second clock right next to it.
      setNotchAtBottom((getVal("nuvoraos-notch-position", "top") || "top").startsWith("bottom"));

      const pinned = await invoke<AppInfo[]>('load_pinned_apps');
      setPinnedApps(pinned.map(a => ({ ...a, is_pinned: true })));
      markInitialDataPart("pinned");
      pinned.forEach(app => fetchIcon(app.path));


      // Load custom icons
      try {
        const icons = await invoke<Record<string, string>>('get_custom_icons');
        setCustomIcons(icons);
      } catch {}
    };
    init();

    // Sent to one dock by label, a global listen() would get them for every dock.
    const thisWindow = getCurrentWebviewWindow();

    const unlistenOverlap = thisWindow.listen<boolean>("dock-overlap", (event) => {
      setIsOverlapped(event.payload);
    });

    const unlistenEdgeHover = thisWindow.listen<boolean>("dock-edge-hover", (event) => {
      setIsEdgeHovered(event.payload);
    });

    const unlistenFullscreen = thisWindow.listen<boolean>("dock-fullscreen", (event) => {
      setIsFullscreen(event.payload);
      if (event.payload) {
        setIsEdgeHovered(false);
        setIsDockHovered(false);
      }
    });

    const unlistenShellSurface = thisWindow.listen<boolean>("dock-shell-surface", (event) => {
      setIsShellSurfaceFocused(event.payload);
      if (event.payload) {
        setIsEdgeHovered(false);
        setIsDockHovered(false);
      }
    });

    const unlistenMonitors = listen("monitors-changed", refreshDockMode);

    return () => {
      clearTimeout(warmTimer);
      unlistenOverlap.then(f => f());
      unlistenEdgeHover.then(f => f());
      unlistenFullscreen.then(f => f());
      unlistenShellSurface.then(f => f());
      unlistenMonitors.then(f => f());
    };
  }, []);

  useSettingsSync(
    {
      "nuvoraos-dock-mode": refreshDockMode,
      "nuvoraos-dock-mode-by-monitor": refreshDockMode,
      "nuvoraos-dock-monitor-mode": refreshDockMode,
      "nuvoraos-dock-monitor-id": refreshDockMode,
      "nuvoraos-dock-hide-delay": (v) => setHideDelay(Number(v) || 800),
      "nuvoraos-dock-preview-delay": (v) => setPreviewDelay(Number(v) || 0),
      "nuvoraos-dock-preview-enabled": setDockPreviewEnabled,
      "nuvoraos-dock-attention-enabled": (v) => setDockAttentionEnabled(v !== false && v !== "false"),
      "nuvoraos-dock-search-enabled": setDockSearchEnabled,
      "nuvoraos-dock-search-native": (v) => setDockSearchNative(v !== false && v !== "false"),
      "nuvoraos-dock-calendar-enabled": setDockCalendarEnabled,
      "nuvoraos-legacy-mode": setLegacyMode,
      "nuvoraos-dock-tray-enabled": (v) => setDockTray(v !== false && v !== "false"),
      "nuvoraos-dock-notepad-enabled": (v) => setDockNotepad(v !== false && v !== "false"),
      "nuvoraos-dock-taskview-enabled": setDockTaskView,
      "nuvoraos-dock-show-desktop-corner": setDockShowDesktop,
      "nuvoraos-dock-recycle-enabled": setDockRecycle,
      "nuvoraos-dock-drives": (v) => setDockDrives(parseDrives(v)),
      "nuvoraos-dock-menu-hidden": (v) => setDockMenuHidden(parseDrives(v)),
      "nuvoraos-dock-menu-shortcuts": (v) => setDockMenuShortcuts(parseMenuShortcuts(v)),
      "nuvoraos-dock-menu-native": (v) => setDockMenuNative(v === true || v === "true"),
      "nuvoraos-dock-icon-only": setDockIconOnly,
      "nuvoraos-dock-adaptive": setDockAdaptive,
      "nuvoraos-dock-desktop-persist": (v) => setDockDesktopPersist(v !== false && v !== "false"),
      "nuvoraos-start-icon": setStartIcon,
      "nuvoraos-dock-mixed-reorder": setDockMixedReorder,
      "nuvoraos-scale": (v) => {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0) setScale(n);
      },
      "nuvoraos-notch-position": (v) => setNotchAtBottom(String(v).startsWith("bottom")),
    }
  );

  useEffect(() => {
    let pollSeq = 0;

    const poll = async () => {
      if (isDraggingRef.current) return;
      const seq = ++pollSeq;
      const running = await invoke<AppInfo[]>('get_active_windows');
      // Drop out-of-order responses, an old poll must not bring back closed apps.
      if (seq !== pollSeq) return;
      setActiveApps(prev => {
        const same = prev.length === running.length && prev.every((p, i) => {
          const r = running[i];
          return p.path === r.path && p.name === r.name && p.hwnd === r.hwnd && p.is_running === r.is_running && windowTitles(p) === windowTitles(r);
        });
        return same ? prev : running;
      });

      setActiveOrder(prev => {
        const newPaths = running.map(r => appIdentity(r.path, r.executable, r.name));
        const existingPaths = prev.filter(p => newPaths.includes(p));
        const addedPaths = newPaths.filter(p => !prev.includes(p));
        // Returning a fresh array here re-rendered every dock tile on each 10s poll
        // even when the window list had not changed at all.
        const next = [...existingPaths, ...addedPaths];
        const same = next.length === prev.length && next.every((p, i) => p === prev[i]);
        return same ? prev : next;
      });

      running.forEach(app => fetchIcon(app.path, app.name, app.hwnd));
      markInitialDataPart("active");
    };

    poll();

    const unlistenWindowChange = listen("windows-changed", () => {
      poll();
    });

    const unlistenSettingsReset = listen("settings-reset", () => {
      localStorage.clear();
      window.location.reload();
    });

    const unlistenIconCache = listen("icon-cache-cleared", () => {
      window.location.reload();
    });

    // Safety net: even if a window event is missed, converge on the real state
    const interval = setVisibleInterval(poll, 10000);

    // Windows that flashed for attention; the backend drops them once they're activated or closed
    invoke<number[]>('get_attention_windows').then(list => setAttentionWindows(new Set(list))).catch(() => {});
    const unlistenAttention = listen<number[]>("app-attention", (event) => {
      setAttentionWindows(new Set(event.payload));
    });

    return () => {
      clearInterval(interval);
      unlistenAttention.then(f => f());
      unlistenWindowChange.then(f => f());
      unlistenSettingsReset.then(f => f());
      unlistenIconCache.then(f => f());
    };
  }, []);

  const iconFlushRafRef = useRef<number>(0);
  const iconRetryTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const iconInflightRef = useRef<Set<string>>(new Set());
  const dockAliveRef = useRef(true);

  useEffect(() => {
    dockAliveRef.current = true;
    const retryTimers = iconRetryTimersRef.current;
    const inflight = iconInflightRef.current;
    return () => {
      dockAliveRef.current = false;
      if (iconFlushRafRef.current) cancelAnimationFrame(iconFlushRafRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      for (const timer of retryTimers) clearTimeout(timer);
      retryTimers.clear();
      inflight.clear();
    };
  }, []);

  const scheduleIconsTick = () => {
    if (iconFlushRafRef.current) return;
    iconFlushRafRef.current = requestAnimationFrame(() => {
      iconFlushRafRef.current = 0;
      if (dockAliveRef.current) setIconsTick(t => t + 1);
    });
  };

  const fetchIcon = async (path: string, name?: string, hwnd?: number, retryCount = 0) => {
    const isHost = isBrowserHost(path);
    const cacheKey = isHost && name ? `${path}:${name.toLowerCase()}` : (hwnd ? `${path}-${hwnd}` : path);

    if (iconsRef.current[cacheKey] || !dockAliveRef.current) return;
    // The dock polls running windows every 10s; without this a slow resolve
    // would be started again and again for the same tile.
    if (iconInflightRef.current.has(cacheKey)) return;
    iconInflightRef.current.add(cacheKey);

    // A window that has just appeared may not answer yet, and a browser PWA's
    // logo is read from its profile. Keep the handle in the retry: retrying
    // without it lost the only link to the running window.
    const scheduleRetry = () => {
      if (retryCount >= 3 || !dockAliveRef.current) return;
      const timer = setTimeout(() => {
        iconRetryTimersRef.current.delete(timer);
        if (dockAliveRef.current) void fetchIcon(path, name, hwnd, retryCount + 1);
      }, 1500 * (retryCount + 1));
      iconRetryTimersRef.current.add(timer);
    };

    try {
      const icon = await invoke<string | null>('get_app_icon', { path, name: name || null, hwnd: hwnd || null });
      if (!dockAliveRef.current) return;
      if (icon) {
        iconsRef.current[cacheKey] = icon;
        if (!isHost) iconsRef.current[path] = icon;
        scheduleIconsTick();
      } else {
        scheduleRetry();
      }
    } catch (e) {
      console.error(`Failed to fetch icon for ${path}:`, e);
      scheduleRetry();
    } finally {
      iconInflightRef.current.delete(cacheKey);
    }
  };

  const handleClearIconCache = async () => {
    try {
      await invoke('clear_icon_cache');
      iconsRef.current = {};
      setIconsTick(t => t + 1);
      pinnedApps.forEach(app => fetchIcon(app.path));
    } catch (e) {
      console.error("Failed to clear icon cache:", e);
    }
  };

  const handleIconFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = iconPickerTargetRef.current;
    if (!file || !target) return;

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUri = reader.result as string;
      try {
        const newIcon = await invoke<string>('set_custom_icon', {
          cacheKey: target,
          iconData: dataUri
        });
        setCustomIcons(prev => ({ ...prev, [target]: newIcon }));
      } catch (err) {
        const msg = typeof err === 'string' ? err : t('dockmenu.iconError');
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        setToast(msg);
        toastTimerRef.current = setTimeout(() => setToast(null), 4000);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleRemoveCustomIcon = async (app: AppInfo) => {
    try {
      await invoke('remove_custom_icon', { path: app.path, name: app.name || null });
      const isHost = isBrowserHost(app.path);
      const ck = isHost && app.name ? `${app.path}:${app.name.toLowerCase()}` : (app.hwnd ? `${app.path}-${app.hwnd}` : app.path);
      setCustomIcons(prev => {
        const next = { ...prev };
        delete next[ck];
        delete next[app.path];
        return next;
      });
      // Invalidate only this app's cached icon and re-fetch only this app
      delete iconsRef.current[ck];
      delete iconsRef.current[app.path];
      if (app.hwnd) delete iconsRef.current[`${app.path}-${app.hwnd}`];
      setIconsTick(t => t + 1);
      fetchIcon(app.path, app.name, app.hwnd);
    } catch (err) {
      console.error("Failed to remove custom icon:", err);
    }
  };

  const handleClosePreview = async (e: React.MouseEvent, hwnd: number) => {
    e.stopPropagation();
    try {
      await invoke('close_window', { hwnd });
      setPreviewData(prev => {
        if (!prev) return null;
        const remaining = prev.previews.filter(p => p.hwnd !== hwnd);
        if (remaining.length === 0) {
          setHoveredApp(null);
          return null;
        }
        return { ...prev, previews: remaining };
      });
    } catch (err) {
      console.error("Failed to close window:", err);
    }
  };

  const handleAppClick = async (app: AppInfo) => {
    try {
      if (app.path === 'start') {
        await invoke('open_app', { appName: 'start' });
      } else if (app.all_hwnds && app.all_hwnds.length > 1) {
        // Several windows: bring the most recent forward, then cycle.
        await invoke('focus_app_windows', { hwnds: app.all_hwnds.map(([hwnd]) => hwnd) });
      } else {
        // Let the backend decide: a live window is focused, a stale handle
        // (Chrome's background processes) falls back to launching by path.
        // Previously a dead handle made the icon look like it did nothing.
        await invoke('activate_app', {
          app: {
            name: app.name,
            path: app.path,
            icon: null,
            is_running: !!app.is_running,
            hwnd: app.hwnd ?? null,
            executable: app.executable ?? null,
            all_hwnds: app.all_hwnds ?? null,
            args: app.args ?? null,
          },
        });
      }
    } catch (e) {
      console.error(`Failed to interact with ${app.name}:`, e);
      const message = typeof e === 'string' ? e : t('dockmenu.openError', { name: app.name });
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setToast(message);
      toastTimerRef.current = setTimeout(() => setToast(null), 4000);
    }
  };

  const handleNewInstance = async (app: AppInfo) => {
    if (!app || app.path === 'start') return;
    try {
      await invoke('launch_new_instance', { appPath: app.path, appName: app.name, args: app.args ?? null });
    } catch (e) {
      console.error(`Failed to launch a new instance of ${app.name}:`, e);
    }
  };

  // Middle-click opens a new instance like the taskbar. The mousedown preventDefault
  // stops the autoscroll cursor.
  const handleMiddleClick = (e: React.MouseEvent, app: AppInfo) => {
    if (e.button !== 1) return;
    e.preventDefault();
    e.stopPropagation();
    handleNewInstance(app);
  };

  const togglePin = async (app: AppInfo) => {
    // The Start button is painted by the dock itself, it is not a stored pin.
    // Without this guard its menu entry "Unpin from Dock" was a dead click that
    // could never remove the icon.
    if (app.path === 'start') return;
    let newPinned;
    if (app.is_pinned) {
      // itemKey is exact: a pin stored as a .lnk/AUMID and a running window
      // pointing at the .exe have different keys. Remove every matching pin
      // entry, and leave the app visible on the dock if it is still running.
      newPinned = pinnedApps.filter(a => itemKey(a) !== itemKey(app) && !isSameApp(a, app));
    } else {
      // Same app pinned under another entry shape (running window vs shortcut) must not duplicate.
      if (pinnedApps.some(a => isSameApp(a, app))) return;
      newPinned = [...pinnedApps, { ...app, is_pinned: true, is_running: false, hwnd: undefined }];
      fetchIcon(app.path, app.name); 
    }
    setPinnedApps(newPinned);
    await invoke('save_pinned_apps', { apps: newPinned });
    closeMenu();
  };

  const menuRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLDivElement>(null);

  const handleContextMenu = (e: React.MouseEvent, app: AppInfo | null) => {
    e.stopPropagation();
    e.preventDefault();
    setHoveredApp(null);
    setPreviewData(null);
    setShowAddPopup(false);
    setShowSearch(false);
    setContextMenuHeight(0);
    setContextMenuWidth(0);

    // The app's own Windows menu, when the user asked for it. Anything that
    // isn't a real app (NuvoraOS's own entries, the Start button) keeps NuvoraOS's menu.
    const isNuvoraOSEntry = !app || app.path.startsWith("nuvoraos-") || app.path === "start";
    if (dockMenuNative && app && !isNuvoraOSEntry) {
      // currentTarget is only valid while the event is dispatched, and the
      // menu call waits for the menu to close, so read the box now.
      const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const clickY = e.clientY;
      void (async () => {
        // The menu owns the screen for as long as it's open; keep the dock
        // alive and interactive until it closes. The flag self-heals after 20s,
        // so re-confirm it while the promise is pending.
        const keepOpen = () => invoke('set_menu_open', { open: true, rect: null }).catch(() => {});
        nativeMenuOpenRef.current = true;
        await keepOpen();
        const beat = setInterval(keepOpen, 4000);
        try {
          await invoke('show_native_app_menu', { path: app.path, name: app.name || null });
        } catch (err) {
          console.error('Native app menu failed, showing the NuvoraOS menu:', err);
          // Fall back to NuvoraOS's menu at the same spot.
          const dockRect = dockRef.current?.getBoundingClientRect();
          setContextMenu({
            x: box.left + box.width / 2,
            y: dockRect ? dockRect.top : clickY,
            app,
          });
        } finally {
          clearInterval(beat);
          nativeMenuOpenRef.current = false;
          // Force the effect above to report the closed state again, even when
          // its dependencies have not changed since the menu opened.
          lastMenuSentKeyRef.current = "";
          invoke('set_menu_open', { open: false, rect: null }).catch(() => {});
        }
      })();
      return;
    }

    const dockRect = dockRef.current?.getBoundingClientRect();
    const target = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setContextMenu({
      x: app ? target.left + target.width / 2 : (dockRect ? dockRect.left + dockRect.width / 2 : e.clientX),
      y: dockRect ? dockRect.top : e.clientY,
      app,
    });
  };

  const closeMenu = () => {
    setContextMenu(null);
    invoke('set_menu_open', { open: false, rect: null }).catch(() => {});
  };

  const closePopup = () => {
    setShowAddPopup(false);
    invoke('set_menu_open', { open: false, rect: null }).catch(() => {});
  };

  useLayoutEffect(() => {
    if (contextMenu && menuRef.current) {
      // getBoundingClientRect, not offsetHeight: the menu is scaled with the
      // dock (`zoom: scale`), and the position below is in screen pixels.
      const measured = menuRef.current.getBoundingClientRect().height;
      if (measured > 0 && Math.abs(measured - contextMenuHeight) > 0.5) {
        setContextMenuHeight(measured);
      }
      const measuredWidth = menuRef.current.getBoundingClientRect().width;
      if (measuredWidth > 0 && Math.abs(measuredWidth - contextMenuWidth) > 0.5) {
        setContextMenuWidth(measuredWidth);
      }
    } else if (!contextMenu && (contextMenuHeight !== 0 || contextMenuWidth !== 0)) {
      setContextMenuHeight(0);
      setContextMenuWidth(0);
    }
  }, [contextMenu, contextMenuHeight, contextMenuWidth]);

  const menuStateRef = useRef<{ open: boolean; rect: { x: number; y: number; width: number; height: number } | null }>({ open: false, rect: null });
  const lastMenuSentKeyRef = useRef<string>("false:");
  // The app's own Windows menu draws over the screen instead of in the dock, so
  // it is invisible to `contextMenu`. Without this the effect below (it reruns
  // when the running-app list polls) would tell the backend that no menu is
  // open while one is, and the dock would hide out from under it.
  const nativeMenuOpenRef = useRef(false);
  const anyMenuOpen = Boolean(contextMenu || showAddPopup || showSearch);

  useEffect(() => {
    let open = false;
    let rect = null;

    if (contextMenu && menuRef.current) {
      const r = menuRef.current.getBoundingClientRect();
      rect = {
        x: Math.round(r.x),
        y: Math.round(r.y),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
      open = true;
    } else if (showAddPopup && popupRef.current) {
      const r = popupRef.current.getBoundingClientRect();
      rect = {
        x: Math.round(r.x),
        y: Math.round(r.y),
        width: Math.round(r.width),
        height: Math.round(r.height)
      };
      open = true;
    } else if (showSearch && searchRef.current) {
      const r = searchRef.current.getBoundingClientRect();
      rect = {
        x: Math.round(r.x),
        y: Math.round(r.y),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
      open = true;
    }

    // A native menu is up: report it as open with no rect, so the dock stays
    // awake while it is on screen and the backend keeps clicks for it.
    if (nativeMenuOpenRef.current) {
      open = true;
      rect = null;
    }

    menuStateRef.current = { open, rect };
    const key = rect ? `${open}:${rect.x},${rect.y},${rect.width},${rect.height}` : `${open}:`;
    if (key === lastMenuSentKeyRef.current) return;
    lastMenuSentKeyRef.current = key;
    invoke('set_menu_open', { open, rect }).catch(() => { lastMenuSentKeyRef.current = ""; });

  }, [contextMenu, showAddPopup, showSearch, pinnedApps, activeApps, scale]);
  // Confirm menu rect every 4s ONLY while a menu/popup/search panel is open.
  useEffect(() => {
    if (!anyMenuOpen) return;
    const id = setInterval(() => {
      if (menuStateRef.current.open) {
        invoke('set_menu_open', menuStateRef.current).catch(() => {});
      }
    }, 4000);
    return () => clearInterval(id);
  }, [anyMenuOpen]);

  const menuWidth = contextMenuWidth || 160 * scale;
  const menuLeft = contextMenu
    ? Math.min(
        Math.max(8, contextMenu.x - menuWidth / 2),
        Math.max(8, window.innerWidth - menuWidth - 8),
      )
    : 0;

  const menuVisible = (id: string) => !dockMenuHidden.includes(id);

  const openDockMenuSettings = () => {
    closeMenu();
    void openSettingsAt('dock-menu');
  };

  const dockItems = useMemo(() => {
    const runningMap = new Map();
    activeApps.forEach(a => {
      const id = appIdentity(a.path, a.executable, a.name);
      if (!runningMap.has(id)) runningMap.set(id, a);
    });
    
    const matchedRunningKeys = new Set<string>();

    // A packaged (MSIX) app's running entry carries its AUMID as the path
    // ("Claude_pzs8sxrjxfjjc!Claude") while a pin stores the exe path, so the
    // exe-name fallbacks below have to be allowed to see those entries. Only
    // accept them when the package family itself names the exe: browser PWAs also
    // run under opaque ids and must keep matching exactly.
    const packagedExeMatch = (run: AppInfo, exe: string) => {
      if (!isIdentifier(run.path) || !run.path.includes("!")) return false;
      const family = run.path.toLowerCase().split("!")[0];
      const stem = exe.replace(/\.exe$/, "").toLowerCase();
      if (stem.length < 3) return false;
      return family.includes(stem) && run.executable?.toLowerCase() === exe;
    };

    const findRunningApp = (p: AppInfo) => {
      // 1. Try exact match by identity
      const id = appIdentity(p.path, p.executable, p.name);
      let running = runningMap.get(id);
      if (running) {
        matchedRunningKeys.add(appIdentity(running.path, running.executable, running.name));
        return running;
      }

      // 2. Try match by path (without executable)
      const pathId = appIdentity(p.path);
      running = runningMap.get(pathId);
      if (running) {
        matchedRunningKeys.add(appIdentity(running.path, running.executable, running.name));
        return running;
      }

      // 3. Try fallback match by executable name if defined
      if (p.executable) {
        const targetExe = p.executable.toLowerCase();
        const found = activeApps.find(
          a =>
            (a.executable?.toLowerCase() === targetExe && !isIdentifier(a.path)) ||
            packagedExeMatch(a, targetExe)
        );
        if (found) {
          matchedRunningKeys.add(appIdentity(found.path, found.executable, found.name));
          return found;
        }
      }

      // 4. Try fallback match by path's file name (e.g., if path is "msedge" and running app's executable is "msedge.exe")
      const pinFilename = p.path.split('/').pop()?.split('\\').pop()?.toLowerCase() || "";
      if (pinFilename) {
        const found = activeApps.find(a => {
          if (isIdentifier(a.path)) return packagedExeMatch(a, pinFilename);
          const runExe = a.executable?.toLowerCase() || a.path.split('/').pop()?.split('\\').pop()?.toLowerCase() || "";
          return runExe === pinFilename || runExe === `${pinFilename}.exe` || `${runExe}.exe` === pinFilename;
        });
        if (found) {
          matchedRunningKeys.add(appIdentity(found.path, found.executable, found.name));
          return found;
        }
      }

      return undefined;
    };

    const pinned: AppInfo[] = [
      { name: 'Start', path: 'start', icon: null, is_running: false, is_pinned: true, hwnd: undefined, all_hwnds: undefined, executable: undefined },
      ...pinnedApps.map(p => {
        const running = findRunningApp(p);
        return { ...p, is_running: !!running, hwnd: running?.hwnd, all_hwnds: running?.all_hwnds };
      })
    ];

    // NuvoraOS never lists itself: the start button already is NuvoraOS, so a running
    // NuvoraOS window used to paint a second identical mascot at the end of the
    // dock. Settings, Calendar and Notepad are reached from the menu instead.
    //
    // A pinned app also must never appear again as a "running" tile: the pin and
    // the live window can disagree on path (.lnk/AUMID vs .exe), and that second
    // tile was the icon users watched survive "Unpin from Dock".
    const unpinned = activeOrder
      .map(id => activeApps.find(a => appIdentity(a.path, a.executable, a.name) === id))
      .filter((a): a is AppInfo =>
        !!a
        && !isNuvoraOSWindow(a)
        && !matchedRunningKeys.has(appIdentity(a.path, a.executable, a.name))
        // Pinned under any shape: the pin itself already paints this app.
        && !pinnedApps.some(p => isSameApp(p, a))
      );

    return [...pinned, ...unpinned];
  }, [pinnedApps, activeApps, activeOrder]);

  const startItem = useMemo(() => dockItems.find(i => i.path === 'start') as AppInfo, [dockItems]);

  const attentionBadge = (app: AppInfo) => {
    if (!dockAttentionEnabled || legacyMode || !app.is_running) return null;
    const { flashing, count } = appAttention(app, attentionWindows);
    return flashing || count > 0 ? <AttentionBadge count={count} /> : null;
  };
  const pinnedItems = useMemo(() => dockItems.filter(i => i.path !== 'start' && i.is_pinned), [dockItems]);
  const unpinnedItems = useMemo(() => dockItems.filter(i => !i.is_pinned), [dockItems]);

  // Latest state for the Win+Number listener, which subscribes only once.
  useEffect(() => {
    handleAppClickRef.current = handleAppClick;
  });

  // Which launcher the search icon couldn't open (it fell back to Windows Search), shown for a few seconds
  const [searchNote, setSearchNote] = useState<string | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unlisten = getCurrentWebviewWindow().listen<string>("dock-search-note", (event) => {
      setSearchNote(event.payload);
      clearTimeout(timer);
      timer = setTimeout(() => setSearchNote(null), 4500);
    });
    return () => {
      clearTimeout(timer);
      unlisten.then(f => f());
    };
  }, []);

  useEffect(() => {
    // Backend claims Win+1-9 while the taskbar is hidden and tells us the slot, same as clicking that icon.
    const unlisten = getCurrentWebviewWindow().listen<number>("dock-win-number", (event) => {
      const app = pinnedItemsRef.current[event.payload];
      if (app) handleAppClickRef.current(app);
    });
    return () => { unlisten.then(f => f()); };
  }, []);

  const combinableItems = useMemo(() => dockItems.filter(i => i.path !== 'start'), [dockItems]);
  const mixedItems = useMemo(() => {
    if (!dockMixedReorder) return combinableItems;
    const known = combinableItems.filter(i => mixedOrder.includes(itemKey(i)));
    const unknown = combinableItems.filter(i => !mixedOrder.includes(itemKey(i)));
    known.sort((a, b) => mixedOrder.indexOf(itemKey(a)) - mixedOrder.indexOf(itemKey(b)));
    return [...known, ...unknown];
  }, [combinableItems, dockMixedReorder, mixedOrder]);

  // Win+Number must follow what is actually on screen. In mixed reorder mode
  // the first tile is whatever the user dragged there, which is not the first
  // pinned app, so the shortcut has to read the rendered order.
  useEffect(() => {
    pinnedItemsRef.current = dockMixedReorder ? mixedItems : pinnedItems;
  });

  // Keyed by identity, not path: web apps in one browser share an exe path.
  const handleReorder = (newKeys: string[]) => {
    const oldKeys = pinnedApps.map(itemKey);
    if (JSON.stringify(newKeys) !== JSON.stringify(oldKeys)) {
      const reordered = newKeys
        .map(key => pinnedApps.find(p => itemKey(p) === key))
        .filter((p): p is AppInfo => !!p);
      setPinnedApps(reordered);
    }
  };

  const handleDragEnd = () => {
    setIsDragging(false);
    setPressedApp(null);
    invoke('save_pinned_apps', { apps: pinnedApps }).catch(console.error);
  };

  const handleUnpinnedReorder = (newPaths: string[]) => {
    setActiveOrder(newPaths);
  };

  const handleUnpinnedDragEnd = () => {
    setIsDragging(false);
    setPressedApp(null);
  };

  const handleMixedReorder = (newKeys: string[]) => {
    setMixedOrder(newKeys);
    const pinnedKeys = new Set(pinnedApps.map(itemKey));
    const newPinnedOrder = newKeys.filter(k => pinnedKeys.has(k));
    const oldPinnedOrder = pinnedApps.map(itemKey);
    if (JSON.stringify(newPinnedOrder) !== JSON.stringify(oldPinnedOrder)) {
      const reordered = newPinnedOrder
        .map(key => pinnedApps.find(p => itemKey(p) === key))
        .filter((p): p is AppInfo => !!p);
      setPinnedApps(reordered);
    }
  };

  const handleMixedDragEnd = (app: AppInfo) => {
    setIsDragging(false);
    setPressedApp(null);
    if (app.is_pinned) {
      invoke('save_pinned_apps', { apps: pinnedApps }).catch(console.error);
    }
  };

  useEffect(() => {
    // Only report true dock-window hover, not the edge-hover from Rust,
    // to avoid a feedback loop that keeps the dock open.
    invoke('set_dock_hovered', { hovered: isDockHovered }).catch(() => {});
  }, [isDockHovered]);

  useEffect(() => {
    invoke('set_dock_dragging', { dragging: isDragging }).catch(() => {});
  }, [isDragging]);

  useEffect(() => {
    if (!isDragging) return;
    const resetDrag = () => {
      setIsDragging(false);
      setPressedApp(null);
    };
    window.addEventListener('blur', resetDrag);
    window.addEventListener('pointerup', resetDrag);
    return () => {
      window.removeEventListener('blur', resetDrag);
      window.removeEventListener('pointerup', resetDrag);
    };
  }, [isDragging]);

  useEffect(() => {
    let blurTimer = 0;
    const handleBlur = () => {
      window.clearTimeout(blurTimer);
      // Taking the keyboard for the launcher (set_window_keyboard_focus) moves
      // focus onto the dock and fires a transient blur. Closing on that killed
      // the panel a few milliseconds after it opened: it stayed on screen but
      // the native hitbox was already reported closed, so every click fell
      // through to the window behind. Only close when focus really left us.
      blurTimer = window.setTimeout(() => {
        if (document.hasFocus()) return;
        closeMenu();
        closePopup();
        setShowSearch(false);
        // Never leave the keyboard borrowed by an always-on-top surface on blur/Alt-Tab.
        invoke('set_window_keyboard_focus', { enabled: false, restorePrevious: false }).catch(() => {});
      }, 350);
    };
    const handleFocus = () => window.clearTimeout(blurTimer);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    const unlistenDismiss = listen('dock-dismiss-menu', () => {
      closeMenu();
      closePopup();
      setShowSearch(false);
    });
    return () => {
      window.clearTimeout(blurTimer);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      unlistenDismiss.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    isPreviewHoveredRef.current = false;
    hoveredAppRef.current = hoveredApp;

    if (!hoveredApp) {
      const timer = setTimeout(() => setPreviewData(null), 100);
      return () => clearTimeout(timer);
    }

    if (hoveredApp && !isDragging && !contextMenu) {
      const app = dockItems.find(a => itemKey(a) === hoveredApp);
      if (app && app.is_running) {
        const hwndsToCapture = app.all_hwnds || (app.hwnd ? [[app.hwnd, app.name]] : []);

        previewTimerRef.current = setTimeout(async () => {
          try {
            const results = await Promise.all(
              hwndsToCapture.map(async ([hwnd, title]) => {
                try {
                  const res = await invoke<[string, number] | null>("capture_window_thumbnail", { hwnd, maxWidth: 480, maxHeight: 300 });
                  if (res) {
                    const [image, lastFocused] = res;
                    return { hwnd, title, image, lastFocused };
                  }
                } catch {}
                return { hwnd, title, image: "", lastFocused: 0 };
              })
            );

            const captured = results
              .filter((r): r is { hwnd: number, title: string, image: string, lastFocused: number } => r !== null)
              .sort((a, b) => b.lastFocused - a.lastFocused)
              .map(({ hwnd, title, image }) => ({ hwnd, title, image }));

            const currentHovered = hoveredAppRef.current;
            if (captured.length > 0 && currentHovered === itemKey(app)) {
              setPreviewData({ id: itemKey(app), previews: captured });
            } else if (currentHovered === itemKey(app)) {
              setPreviewData(null);
            }
          } catch (e) {
            console.error("Failed to capture thumbnails:", e);
            setPreviewData(null);
          }
        }, previewDelay);
      } else {
        setPreviewData(null);
      }
    }

    return () => {
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    };
  }, [hoveredApp, isDragging, dockItems, contextMenu, previewDelay]);

  // Files dragged from Explorer onto an app icon open with that app. While a
  // file is in flight the hover preview stays closed: it covered the icon and
  // swallowed the drop, so the drag looked like it had nowhere to go.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;

    const targetAt = (position: { x: number; y: number }) => {
      const ratio = window.devicePixelRatio || 1;
      const element = document.elementFromPoint(position.x / ratio, position.y / ratio);
      return element?.closest('[data-dock-path]')?.getAttribute('data-dock-path') ?? null;
    };

    getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload as any;
        if (payload.type === 'leave') {
          setFileDragTarget(null);
          return;
        }

        if (payload.type === 'drop') {
          const target = targetAt(payload.position);
          setFileDragTarget(null);
          if (!target) return;
          for (const file of (payload.paths ?? []) as string[]) {
            invoke('open_file_with', { appPath: target, filePath: file })
              .catch((err) => console.error('Failed to open dropped file:', err));
          }
          return;
        }

        // Enter/over: kill the preview before it can pop up under the cursor.
        if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
        isPreviewHoveredRef.current = false;
        setPreviewData(null);
        setHoveredApp(null);
        setFileDragTarget(targetAt(payload.position));
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const previewAppId = dockPreviewEnabled ? previewData?.id : undefined;
  useEffect(() => {
    if (!previewAppId) {
      setMediaSessions([]);
      return;
    }
    const refresh = () => invoke<AppMediaSession[]>('get_app_media_sessions').then(setMediaSessions).catch(() => {});
    refresh();
    const timer = setVisibleInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [previewAppId]);

  const controlMedia = (e: React.MouseEvent, session: AppMediaSession, action: 'previous' | 'play_pause' | 'next') => {
    e.stopPropagation();
    invoke('app_media_control', { appId: session.app_id, action })
      .then(() => setTimeout(() => invoke<AppMediaSession[]>('get_app_media_sessions').then(setMediaSessions).catch(() => {}), 300))
      .catch(() => {});
  };

  const renderPreviewMedia = (app: AppInfo) => {
    const session = sessionForApp(app, mediaSessions);
    if (!session || !session.title) return null;
    return (
      <div className="preview-media" onClick={(e) => e.stopPropagation()}>
        <div className="preview-media-info">
          <span className="preview-media-title">{session.title}</span>
          {session.artist && <span className="preview-media-artist">{session.artist}</span>}
        </div>
        <div className="preview-media-controls">
          <button aria-label={t("media.previous")} onClick={(e) => controlMedia(e, session, 'previous')}><SkipBackIcon size={14} /></button>
          <button
            aria-label={session.is_playing ? t("media.pause") : t("media.play")}
            onClick={(e) => controlMedia(e, session, 'play_pause')}
          >
            {session.is_playing ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
          </button>
          <button aria-label={t("media.next")} onClick={(e) => controlMedia(e, session, 'next')}><SkipForwardIcon size={14} /></button>
        </div>
      </div>
    );
  };

  const renderShortcut = (id: string, label: string, delay: number, onClick: (rect: DOMRect, e: React.MouseEvent) => void, icon: React.ReactNode) => (
    <motion.div
      key={id}
      initial={{ opacity: 0, scale: 0 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ opacity: { duration: 0.15, delay }, scale: { type: "spring", stiffness: 400, damping: 25, delay } }}
      className="dock-icon-wrapper"
      onMouseEnter={() => setHoveredApp(id)}
      onMouseLeave={() => { setHoveredApp(null); setPressedApp(null); }}
    >
      {(!dockPreviewEnabled || hoveredApp === id) && <div className="tooltip">{label}</div>}
      <motion.div
        className="dock-icon"
        variants={ICON_VARIANTS}
        animate={pressedApp === id ? "tap" : (hoveredApp === id ? "hover" : "idle")}
        onPointerDown={() => setPressedApp(id)}
        onPointerUp={() => setPressedApp(null)}
        onPointerCancel={() => setPressedApp(null)}
        onClick={(e) => { e.stopPropagation(); onClick(e.currentTarget.getBoundingClientRect(), e); }}
      >
        {icon}
      </motion.div>
    </motion.div>
  );

  return (
    <div className={`dock-container ${isDragging ? 'dragging' : ''}`} onClick={closeMenu}>
      <div style={{ width: '100%', height: '100%', display: 'flex', justifyContent: 'center', alignItems: 'flex-end' }}>
        <motion.div
          ref={dockRef}
          className={`dock ${isExpanded && !isHidden ? 'dock-expanded' : ''} ${isImpacted && !isExpanded && !isHidden ? 'dock-impacted' : ''} ${dockIconOnly ? 'dock-icon-only' : ''} ${isAdaptive ? 'dock-adaptive' : ''} ${isAdaptive && !notchAtBottom ? 'has-clock' : ''} ${isAdaptive && notchAtBottom ? 'notch-bottom' : ''} ${previewData ? 'has-preview' : ''}`}
          onMouseEnter={() => setIsDockHovered(true)}
          onMouseLeave={() => { setIsDockHovered(false); setHoveredApp(null); setPressedApp(null); }}
        initial={{ y: -800, opacity: 1, width: 34, height: 34, borderTopLeftRadius: 17, borderTopRightRadius: 17, borderBottomLeftRadius: 17, borderBottomRightRadius: 17 }}
        animate={{
          y: !isReady ? -800 : (isHidden ? 100 : 0),
          width: isExpanded && !isHidden ? (isAdaptive ? adaptiveWidth : 'auto') : 34,
          height: isExpanded && !isHidden ? 'auto' : 34,
          borderTopLeftRadius: (isImpacted || isExpanded) && !isHidden ? 18 : 17,
          borderTopRightRadius: (isImpacted || isExpanded) && !isHidden ? 18 : 17,
          borderBottomLeftRadius: (isImpacted || isExpanded) && !isHidden ? 0 : 17,
          borderBottomRightRadius: (isImpacted || isExpanded) && !isHidden ? 0 : 17,
          opacity: 1,
          scale: scale,
        }}
        transition={{
          y: { type: "spring", stiffness: 600, damping: 32, mass: 0.5 },
          // Critically damped so the dock grows and settles without wobbling
          width: DOCK_SPRING,
          height: DOCK_SPRING,
          borderTopLeftRadius: DOCK_SPRING,
          borderTopRightRadius: DOCK_SPRING,
          borderBottomLeftRadius: DOCK_SPRING,
          borderBottomRightRadius: DOCK_SPRING,
          opacity: { type: "tween", duration: 0.2 },
          scale: { duration: 0 },
        }}
        style={{ originX: 0.5, originY: 1, minWidth: 34 }}
        onContextMenu={(e) => handleContextMenu(e, null)}
      >
        <SurfaceShape
          edge="bottom"
          flare={isExpanded && !isHidden ? 13 : 0}
          radius={(isImpacted || isExpanded) && !isHidden ? 18 : 17}
          edgeRadius={(isImpacted || isExpanded) && !isHidden ? 0 : 17}
        />
        <Suspense fallback={null}>
        <SeasonLayer
          density={12}
          pile={14}
          paused={isHidden || !isExpanded}
          openBottom
          revision={dockItems.length}
          radius={(isImpacted || isExpanded) && !isHidden ? 18 : 17}
        />
        <ViceCoast
          edge="top"
          openBottom
          paused={isHidden || !isExpanded}
          radius={(isImpacted || isExpanded) && !isHidden ? 18 : 17}
        />
        </Suspense>
        <AnimatePresence>
          {isExpanded && (
            <motion.div
              key="dock-content"
              initial={{ opacity: 0 }}
              animate={{ opacity: isHidden ? 0 : 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: isHidden ? 0.11 : 0.16 }}
              className="dock-reorder-container"
            >
              {startItem && (
                <motion.div
                  initial={{ opacity: 0, scale: 0 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ opacity: { duration: 0.15, delay: 0.15 }, scale: { type: "spring", stiffness: 400, damping: 25, delay: 0.15 } }}
                  className="dock-icon-wrapper"
                  onContextMenu={(e) => handleContextMenu(e, startItem)}
                  onMouseEnter={() => setHoveredApp(itemKey(startItem))}
                  onMouseLeave={() => { setHoveredApp(null); setPressedApp(null); }}
                >
                  {(!dockPreviewEnabled || (dockPreviewEnabled && hoveredApp === itemKey(startItem))) && (
                    <div className="tooltip">{t("dockmenu.start")}</div>
                  )}
                  <motion.div 
                    className="dock-icon"
                    variants={ICON_VARIANTS}
                    animate={pressedApp === itemKey(startItem) ? "tap" : (hoveredApp === itemKey(startItem) ? "hover" : "idle")}
                    onPointerDown={() => setPressedApp(itemKey(startItem))}
                    onPointerUp={() => setPressedApp(null)}
                    onPointerCancel={() => setPressedApp(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleAppClick(startItem);
                    }}
                  >
                    <img src={resolveStartIcon(startIcon, nuvoraosLogo)} alt="Start" className={startIcon === "default" ? "nuvoraos-icon-img" : "nuvoraos-icon-img start-img"} style={startIcon.startsWith("custom:") ? { borderRadius: "8px" } : undefined} draggable={false} />
                  </motion.div>
                </motion.div>
              )}
              
              {dockSearchEnabled && (
                <motion.div
                  initial={{ opacity: 0, scale: 0 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ opacity: { duration: 0.15, delay: 0.18 }, scale: { type: "spring", stiffness: 400, damping: 25, delay: 0.18 } }}
                  className="dock-icon-wrapper"
                  onMouseEnter={() => setHoveredApp('search')}
                  onMouseLeave={() => { setHoveredApp(null); setPressedApp(null); }}
                >
                  {searchNote ? (
                    <div className="tooltip tooltip-note">{t(`dock.searchNote.${searchNote}`)}</div>
                  ) : (!dockPreviewEnabled || (dockPreviewEnabled && hoveredApp === 'search')) && (
                    <div className="tooltip">{t("dockmenu.search")}</div>
                  )}
                  <motion.div
                    className="dock-icon"
                    data-dock-search-trigger
                    variants={ICON_VARIANTS}
                    animate={pressedApp === 'search' ? "tap" : (hoveredApp === 'search' ? "hover" : "idle")}
                    onPointerDown={() => setPressedApp('search')}
                    onPointerUp={() => setPressedApp(null)}
                    onPointerCancel={() => setPressedApp(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (dockSearchNative) {
                        // Instant in-dock launcher. Windows Search stays available
                        // as an option in Settings > Dock > Search.
                        setShowSearch((open) => !open);
                        return;
                      }
                      invoke('open_app', { appName: 'search' }).catch((err) => console.error('Failed to open search:', err));
                    }}
                  >
                    <SearchIcon />
                  </motion.div>
                </motion.div>
              )}

              {dockCalendarEnabled && (
                <motion.div
                  initial={{ opacity: 0, scale: 0 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ opacity: { duration: 0.15, delay: 0.2 }, scale: { type: "spring", stiffness: 400, damping: 25, delay: 0.2 } }}
                  className="dock-icon-wrapper"
                  onMouseEnter={() => setHoveredApp('calendar')}
                  onMouseLeave={() => { setHoveredApp(null); setPressedApp(null); }}
                >
                  {(!dockPreviewEnabled || (dockPreviewEnabled && hoveredApp === 'calendar')) && (
                    <div className="tooltip">{t("dockmenu.calendar")}</div>
                  )}
                  <motion.div
                    className="dock-icon"
                    variants={ICON_VARIANTS}
                    animate={pressedApp === 'calendar' ? "tap" : (hoveredApp === 'calendar' ? "hover" : "idle")}
                    onPointerDown={() => setPressedApp('calendar')}
                    onPointerUp={() => setPressedApp(null)}
                    onPointerCancel={() => setPressedApp(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      invoke('open_calendar_window').catch((err) => console.error('Failed to open calendar:', err));
                    }}
                  >
                    <CalendarIcon />
                  </motion.div>
                </motion.div>
              )}

              {!legacyMode && dockTray && renderShortcut(
                'tray', t('dockmenu.hiddenIcons'), 0.21,
                (rect, e) => invoke('open_tray_from_button', {
                  dx: (rect.left + rect.width / 2 - e.clientX) * window.devicePixelRatio,
                  dy: (rect.top - e.clientY) * window.devicePixelRatio,
                }).catch((err) => console.error('Failed to open tray:', err)),
                <ChevronUpIcon />
              )}

              {!legacyMode && dockNotepad && renderShortcut(
                'notepad', t('dockmenu.notepad'), 0.215,
                () => invoke('open_notepad_window').catch((err) => console.error('Failed to open notepad:', err)),
                <NotepadIcon />
              )}

              {!legacyMode && dockTaskView && renderShortcut(
                'taskview', t('dockmenu.taskView'), 0.22,
                () => invoke('open_app', { appName: 'taskview' }).catch((err) => console.error('Failed to open Task View:', err)),
                <TaskViewIcon />
              )}

              {!legacyMode && dockDrives.map((letter, i) => renderShortcut(
                `drive-${letter}`, t('dock.drive', { letter }), 0.24 + i * 0.02,
                () => invoke('open_dock_extra', { target: letter }).catch((err) => console.error('Failed to open drive:', err)),
                <DriveIcon letter={letter} />
              ))}

              {!legacyMode && dockRecycle && renderShortcut(
                'recycle', t('dockmenu.recycleBin'), 0.26 + dockDrives.length * 0.02,
                () => invoke('open_dock_extra', { target: 'recycle' }).catch((err) => console.error('Failed to open Recycle Bin:', err)),
                <RecycleIcon />
              )}

              {!dockMixedReorder ? (
              <>
              <Reorder.Group
                as="div"
                axis="x"
                values={pinnedItems.map(itemKey)}
                onReorder={handleReorder}
                className="dock-reorder-group"
              >
                {pinnedItems.map((app) => (
                  <Reorder.Item
                    as="div"
                    key={itemKey(app)}
                    value={itemKey(app)}
                    data-dock-path={app.path}
                    data-drop-target={fileDragTarget === app.path ? "1" : undefined}
                    style={{ position: 'relative' }}
                    onDragStart={() => { setIsDragging(true); setHoveredApp(null); setPressedApp(null); }}
                    onDragEnd={handleDragEnd}
                    onContextMenu={(e) => handleContextMenu(e, app)}
                    onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
                    onAuxClick={(e) => handleMiddleClick(e, app)}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!isDragging) handleAppClick(app);
                    }}
                  >
                    <motion.div
                      className="dock-icon-wrapper"
                      initial={ITEM_INITIAL}
                      animate={ITEM_ANIMATE}
                      exit={ITEM_EXIT}
                      transition={ITEM_ENTRY_TRANSITION}
                      onMouseEnter={() => setHoveredApp(itemKey(app))}
                      onMouseLeave={() => { if (!isPreviewHoveredRef.current) { setHoveredApp(null); setPressedApp(null); } }}
                    >
                <AnimatePresence>
                  {dockPreviewEnabled && previewData && previewData.id === itemKey(app) && hoveredApp === itemKey(app) && (
                    <motion.div 
                      className={`preview-tooltip ${previewData.previews.length > 1 ? 'multi' : ''}`} 
                      initial={{opacity: 0, y: 10, scale: 0.95}} 
                      animate={{opacity: 1, y: 0, scale: 1}} 
                      exit={{opacity: 0, scale: 0.95}} 
                      transition={{duration: 0.15}}
                      onMouseEnter={() => { isPreviewHoveredRef.current = true; }}
                      onMouseLeave={() => { isPreviewHoveredRef.current = false; setHoveredApp(null); setPressedApp(null); }}
                    >
                      <div className="preview-items">
                        {previewData.previews.map((prev, idx) => (
                          <div key={prev.hwnd} className="preview-item" onClick={() => invoke('focus_window', { hwnd: prev.hwnd })}>
                            {prev.image ? <img src={prev.image} alt={`Preview ${idx}`} /> : <div className="preview-fallback">{app.icon ? <img src={app.icon} alt="" /> : <svg className="preview-fallback-glyph" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/></svg>}</div>}
                            <div className="preview-label">{app.icon && <img src={app.icon} alt="" />}<span>{prev.title || app.name}</span></div>
                            <button
                              className="preview-close-btn"
                              onClick={(e) => handleClosePreview(e, prev.hwnd)}
                              data-tooltip={t("dockmenu.closeWindow")}
                            >
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                                <line x1="18" y1="6" x2="6" y2="18"></line>
                                <line x1="6" y1="6" x2="18" y2="18"></line>
                              </svg>
                            </button>
                          </div>
                        ))}
                      </div>
                      {renderPreviewMedia(app)}
                    </motion.div>
                  )}
                </AnimatePresence>
                
                {/* Fallback to text tooltip if previews are disabled, app isn't running, or preview failed to load */}
                {(!dockPreviewEnabled || (dockPreviewEnabled && hoveredApp === itemKey(app) && !previewData)) && (
                  <div className="tooltip">{app.name}</div>
                )}
                <motion.div 
                  className="dock-icon"
                  variants={ICON_VARIANTS}
                  animate={pressedApp === itemKey(app) ? "tap" : (isDragging && !app.is_pinned ? "idle" : (hoveredApp === itemKey(app) && !isDragging ? "hover" : "idle"))}
                  whileDrag="drag"
                  onPointerDown={() => setPressedApp(itemKey(app))}
                  onPointerUp={() => setPressedApp(null)}
                  onPointerCancel={() => setPressedApp(null)}
                >
                  {(() => {
                    const isHost = isBrowserHost(app.path);
                    const cacheKey = isHost ? `${app.path}:${app.name.toLowerCase()}` : (app.hwnd ? `${app.path}-${app.hwnd}` : app.path);
                    // Running host items skip the shared path fallback, or the browser's icon leaks onto its PWAs.
                    const allowPathFallback = !isHost || !app.is_running;
                    const icon = customIcons[cacheKey] || (allowPathFallback && customIcons[app.path]) || iconsRef.current[cacheKey] || (allowPathFallback && iconsRef.current[app.path]) || app.icon;
                    
                    const isNuvoraOSOrSettings = isNuvoraOSWindow(app);
                    
                    return (icon || isNuvoraOSOrSettings) ? (
                      <DockAppIcon src={isNuvoraOSOrSettings ? nuvoraosLogo : (icon ?? undefined)} alt={app.name} nuvoraos={isNuvoraOSOrSettings} />
                    ) : (
                      <div className="fallback-icon">{app.name[0]}</div>
                    );
                  })()}
                  {attentionBadge(app)}
                </motion.div>
                  {app.is_running && <WindowDots count={app.all_hwnds?.length ?? 1} />}
                    </motion.div>
                  </Reorder.Item>
                ))}
              </Reorder.Group>

              {pinnedItems.length > 0 && unpinnedItems.length > 0 && (
                <div className="dock-group-divider" />
              )}

              <Reorder.Group
                as="div"
                axis="x"
                values={unpinnedItems.map(itemKey)}
                onReorder={handleUnpinnedReorder}
                className="dock-reorder-group"
              >
                {unpinnedItems.map((app) => (
                  <Reorder.Item
                    as="div"
                    key={itemKey(app)}
                    value={itemKey(app)}
                    data-dock-path={app.path}
                    data-drop-target={fileDragTarget === app.path ? "1" : undefined}
                    style={{ position: 'relative' }}
                    onDragStart={() => { setIsDragging(true); setHoveredApp(null); setPressedApp(null); }}
                    onDragEnd={handleUnpinnedDragEnd}
                    onContextMenu={(e) => handleContextMenu(e, app)}
                    onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
                    onAuxClick={(e) => handleMiddleClick(e, app)}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!isDragging) handleAppClick(app);
                    }}
                  >
                    <motion.div
                      className="dock-icon-wrapper"
                      initial={{ opacity: 0, scale: 0 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0, transition: { duration: 0.12 } }}
                      transition={ITEM_ENTRY_TRANSITION}
                      onMouseEnter={() => setHoveredApp(itemKey(app))}
                      onMouseLeave={() => { if (!isPreviewHoveredRef.current) { setHoveredApp(null); setPressedApp(null); } }}
                    >
                      <AnimatePresence>
                        {dockPreviewEnabled && previewData && previewData.id === itemKey(app) && hoveredApp === itemKey(app) && (
                          <motion.div
                            className={`preview-tooltip ${previewData.previews.length > 1 ? 'multi' : ''}`}
                            initial={{opacity: 0, y: 10, scale: 0.95}}
                            animate={{opacity: 1, y: 0, scale: 1}}
                            exit={{opacity: 0, scale: 0.95}}
                            transition={{duration: 0.15}}
                            onMouseEnter={() => { isPreviewHoveredRef.current = true; }}
                            onMouseLeave={() => { isPreviewHoveredRef.current = false; setHoveredApp(null); setPressedApp(null); }}
                          >
                            <div className="preview-items">
                              {previewData.previews.map((prev, idx) => (
                                <div key={prev.hwnd} className="preview-item" onClick={() => invoke('focus_window', { hwnd: prev.hwnd })}>
                                  {prev.image ? <img src={prev.image} alt={`Preview ${idx}`} /> : <div className="preview-fallback">{app.icon ? <img src={app.icon} alt="" /> : <svg className="preview-fallback-glyph" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/></svg>}</div>}
                                  <div className="preview-label">{app.icon && <img src={app.icon} alt="" />}<span>{prev.title || app.name}</span></div>
                                  <button
                                    className="preview-close-btn"
                                    onClick={(e) => handleClosePreview(e, prev.hwnd)}
                                    data-tooltip={t("dockmenu.closeWindow")}
                                  >
                                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                                      <line x1="18" y1="6" x2="6" y2="18"></line>
                                      <line x1="6" y1="6" x2="18" y2="18"></line>
                                    </svg>
                                  </button>
                                </div>
                              ))}
                            </div>
                            {renderPreviewMedia(app)}
                          </motion.div>
                        )}
                      </AnimatePresence>
                      {(!dockPreviewEnabled || (dockPreviewEnabled && hoveredApp === itemKey(app) && !previewData)) && (
                        <div className="tooltip">{app.name}</div>
                      )}
                      <motion.div
                        className="dock-icon"
                        variants={ICON_VARIANTS}
                        animate={pressedApp === itemKey(app) ? "tap" : (isDragging && app.is_pinned ? "idle" : (hoveredApp === itemKey(app) && !isDragging ? "hover" : "idle"))}
                        whileDrag="drag"
                        onPointerDown={() => setPressedApp(itemKey(app))}
                        onPointerUp={() => setPressedApp(null)}
                        onPointerCancel={() => setPressedApp(null)}
                      >
                        {(() => {
                          const isHost = isBrowserHost(app.path);
                          const cacheKey = isHost ? `${app.path}:${app.name.toLowerCase()}` : (app.hwnd ? `${app.path}-${app.hwnd}` : app.path);
                        // Running host items skip the shared path fallback, or the browser's icon leaks onto its PWAs.
                    const allowPathFallback = !isHost || !app.is_running;
                    const icon = customIcons[cacheKey] || (allowPathFallback && customIcons[app.path]) || iconsRef.current[cacheKey] || (allowPathFallback && iconsRef.current[app.path]) || app.icon;
                          const isNuvoraOSOrSettings = isNuvoraOSWindow(app);
                          return (icon || isNuvoraOSOrSettings) ? (
                            <DockAppIcon src={isNuvoraOSOrSettings ? nuvoraosLogo : (icon ?? undefined)} alt={app.name} nuvoraos={isNuvoraOSOrSettings} />
                          ) : (
                            <div className="fallback-icon">{app.name[0]}</div>
                          );
                        })()}
                        {attentionBadge(app)}
                      </motion.div>
                      {app.is_running && <WindowDots count={app.all_hwnds?.length ?? 1} />}
                    </motion.div>
                  </Reorder.Item>
                ))}
              </Reorder.Group>
              </>
              ) : (
              <Reorder.Group
                as="div"
                axis="x"
                values={mixedItems.map(itemKey)}
                onReorder={handleMixedReorder}
                className="dock-reorder-group"
              >
                {mixedItems.map((app) => (
                  <Reorder.Item
                    as="div"
                    key={itemKey(app)}
                    value={itemKey(app)}
                    data-dock-path={app.path}
                    data-drop-target={fileDragTarget === app.path ? "1" : undefined}
                    style={{ position: 'relative' }}
                    onDragStart={() => { setIsDragging(true); setHoveredApp(null); setPressedApp(null); }}
                    onDragEnd={() => handleMixedDragEnd(app)}
                    onContextMenu={(e) => handleContextMenu(e, app)}
                    onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
                    onAuxClick={(e) => handleMiddleClick(e, app)}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!isDragging) handleAppClick(app);
                    }}
                  >
                    <motion.div
                      className="dock-icon-wrapper"
                      initial={ITEM_INITIAL}
                      animate={ITEM_ANIMATE}
                      exit={ITEM_EXIT}
                      transition={ITEM_ENTRY_TRANSITION}
                      onMouseEnter={() => setHoveredApp(itemKey(app))}
                      onMouseLeave={() => { if (!isPreviewHoveredRef.current) { setHoveredApp(null); setPressedApp(null); } }}
                    >
                      <AnimatePresence>
                        {dockPreviewEnabled && previewData && previewData.id === itemKey(app) && hoveredApp === itemKey(app) && (
                          <motion.div
                            className={`preview-tooltip ${previewData.previews.length > 1 ? 'multi' : ''}`}
                            initial={{opacity: 0, y: 10, scale: 0.95}}
                            animate={{opacity: 1, y: 0, scale: 1}}
                            exit={{opacity: 0, scale: 0.95}}
                            transition={{duration: 0.15}}
                            onMouseEnter={() => { isPreviewHoveredRef.current = true; }}
                            onMouseLeave={() => { isPreviewHoveredRef.current = false; setHoveredApp(null); setPressedApp(null); }}
                          >
                            <div className="preview-items">
                              {previewData.previews.map((prev, idx) => (
                                <div key={prev.hwnd} className="preview-item" onClick={() => invoke('focus_window', { hwnd: prev.hwnd })}>
                                  {prev.image ? <img src={prev.image} alt={`Preview ${idx}`} /> : <div className="preview-fallback">{app.icon ? <img src={app.icon} alt="" /> : <svg className="preview-fallback-glyph" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/></svg>}</div>}
                                  <div className="preview-label">{app.icon && <img src={app.icon} alt="" />}<span>{prev.title || app.name}</span></div>
                                  <button
                                    className="preview-close-btn"
                                    onClick={(e) => handleClosePreview(e, prev.hwnd)}
                                    data-tooltip={t("dockmenu.closeWindow")}
                                  >
                                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                                      <line x1="18" y1="6" x2="6" y2="18"></line>
                                      <line x1="6" y1="6" x2="18" y2="18"></line>
                                    </svg>
                                  </button>
                                </div>
                              ))}
                            </div>
                            {renderPreviewMedia(app)}
                          </motion.div>
                        )}
                      </AnimatePresence>

                      {(!dockPreviewEnabled || (dockPreviewEnabled && hoveredApp === itemKey(app) && !previewData)) && (
                        <div className="tooltip">{app.name}</div>
                      )}
                      <motion.div
                        className="dock-icon"
                        variants={ICON_VARIANTS}
                        animate={pressedApp === itemKey(app) ? "tap" : (hoveredApp === itemKey(app) && !isDragging ? "hover" : "idle")}
                        whileDrag="drag"
                        onPointerDown={() => setPressedApp(itemKey(app))}
                        onPointerUp={() => setPressedApp(null)}
                        onPointerCancel={() => setPressedApp(null)}
                      >
                        {(() => {
                          const isHost = isBrowserHost(app.path);
                          const cacheKey = isHost ? `${app.path}:${app.name.toLowerCase()}` : (app.hwnd ? `${app.path}-${app.hwnd}` : app.path);
                          // Running host items skip the shared path fallback, or the browser's icon leaks onto its PWAs.
                    const allowPathFallback = !isHost || !app.is_running;
                    const icon = customIcons[cacheKey] || (allowPathFallback && customIcons[app.path]) || iconsRef.current[cacheKey] || (allowPathFallback && iconsRef.current[app.path]) || app.icon;
                          const isNuvoraOSOrSettings = isNuvoraOSWindow(app);
                          return (icon || isNuvoraOSOrSettings) ? (
                            <DockAppIcon src={isNuvoraOSOrSettings ? nuvoraosLogo : (icon ?? undefined)} alt={app.name} nuvoraos={isNuvoraOSOrSettings} />
                          ) : (
                            <div className="fallback-icon">{app.name[0]}</div>
                          );
                        })()}
                        {attentionBadge(app)}
                      </motion.div>
                      {app.is_running && <WindowDots count={app.all_hwnds?.length ?? 1} />}
                    </motion.div>
                  </Reorder.Item>
                ))}
              </Reorder.Group>
              )}

              {dockShowDesktop && (
                <div
                  className="dock-show-desktop"
                  title={t('dockmenu.showDesktop')}
                  role="button"
                  aria-label={t('dockmenu.showDesktop')}
                  onClick={toggleDesktop}
                >
                  {/* The control is the thin divider bar it always was. The box
                      around it is only a hit target, so the bar stays easy to
                      click without turning into a second row of icons. */}
                  <span className="dock-show-desktop-bar" aria-hidden="true" />
                </div>
              )}

              {isAdaptive && !notchAtBottom && <DockClock />}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>

      {contextMenu && (
        <div
          style={{
            position: 'fixed',
            left: menuLeft,
            top: Math.max(8, contextMenu.y - 10 - (contextMenuHeight || (contextMenu.app ? 300 : 280) * scale)),
            zIndex: 9999,
          }}
        >
        <div
          ref={menuRef}
          className="context-menu"
          style={{
            position: 'static',
            zoom: scale
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.app ? (
            <>
              {contextMenu.app.is_running && contextMenu.app.path !== 'start' && (
                <>
                  <div className="menu-item" onClick={() => { handleNewInstance(contextMenu.app!); closeMenu(); }}>
                    <Copy size={14} strokeWidth={1.9} className="menu-icon" />
                    {t("dockmenu.newInstance")}
                  </div>
                  <div className="menu-divider" />
                </>
              )}
              {contextMenu.app.path !== 'start' && (
                <div className="menu-item" onClick={() => togglePin(contextMenu.app!)}>
                  {contextMenu.app.is_pinned ? (
                    <PinOff size={14} strokeWidth={1.9} className="menu-icon" />
                  ) : (
                    <Pin size={14} strokeWidth={1.9} className="menu-icon" />
                  )}
                  {contextMenu.app.is_pinned ? t("dockmenu.unpin") : t("dockmenu.pin")}
                </div>
              )}
              {contextMenu.app.is_pinned && contextMenu.app.path !== 'start' && (
                <>
                  <div className="menu-divider" />
                  <div className="menu-item" onClick={() => {
                    const isHost = isBrowserHost(contextMenu.app!.path);
                    const ck = isHost ? `${contextMenu.app!.path}:${contextMenu.app!.name.toLowerCase()}` : contextMenu.app!.path;
                    iconPickerTargetRef.current = ck;
                    closeMenu();
                    setTimeout(() => {
                      document.getElementById('icon-file-input')?.click();
                    }, 50);
                  }}>
                    <ImageIcon size={14} strokeWidth={1.9} className="menu-icon" />
                    {t("dockmenu.changeIcon")}
                  </div>
                  {(() => {
                    const isHost = isBrowserHost(contextMenu.app!.path);
                    const ck = isHost ? `${contextMenu.app!.path}:${contextMenu.app!.name.toLowerCase()}` : contextMenu.app!.path;
                    return customIcons[ck] ? (
                      <div className="menu-item" onClick={() => {
                        handleRemoveCustomIcon(contextMenu.app!);
                        closeMenu();
                      }}>
                        <RotateCcw size={14} strokeWidth={1.9} className="menu-icon" />
                        {t("dockmenu.resetIcon")}
                      </div>
                    ) : null;
                  })()}
                </>
              )}
              {contextMenu.app.is_running && (
                <>
                  <div className="menu-divider" />
                  <div className="menu-item quit" onClick={async () => {
                    if (contextMenu.app?.hwnd) {
                      await invoke('end_task', {
                        hwnd: contextMenu.app.hwnd,
                        allHwnds: contextMenu.app.all_hwnds?.map(([h]) => h) ?? null,
                      });
                      closeMenu();
                    }
                  }}>
                    <X size={14} strokeWidth={1.9} className="menu-icon" />
                    {t("dockmenu.quitApp", { name: contextMenu.app.name })}
                  </div>
                </>
              )}
              <div className="menu-divider" />
              {menuVisible("addApp") && (
                <div className="menu-item" onClick={() => { setShowAddPopup(true); closeMenu(); }}>
                  <Plus size={14} strokeWidth={1.9} className="menu-icon" />
                  {t("dockmenu.addApp")}
                </div>
              )}
              {dockMenuShortcuts.map((shortcut) => (
                <div
                  key={shortcut.id}
                  className="menu-item"
                  onClick={() => {
                    invoke('open_app', { appName: shortcut.path }).catch(() => {});
                    closeMenu();
                  }}
                >
                  <AppWindow size={14} strokeWidth={1.9} className="menu-icon" />
                  {shortcut.label}
                </div>
              ))}
              <div className="menu-divider" />
              {menuVisible("calendar") && (
                <div className="menu-item" onClick={() => { invoke('open_calendar_window'); closeMenu(); }}>
                  <CalendarDays size={14} strokeWidth={1.9} className="menu-icon" />
                  {t("dockmenu.openCalendar")}
                </div>
              )}
              {menuVisible("settings") && (
                <div className="menu-item" onClick={() => { invoke('open_settings_window'); closeMenu(); }}>
                  <SettingsIcon size={14} strokeWidth={1.9} className="menu-icon" />
                  {t("dockmenu.openSettings")}
                </div>
              )}
              {menuVisible("fpsBoost") && (
                <div
                  className="menu-item"
                  onClick={() => {
                    toggleFpsBoost();
                    closeMenu();
                  }}
                >
                  <Zap size={14} strokeWidth={1.9} className="menu-icon" style={{ color: fpsThrottled ? "#10b981" : undefined }} />
                  {fpsThrottled ? t("dockmenu.fpsBoostActive") : t("dockmenu.fpsBoostInactive")}
                </div>
              )}
              {menuVisible("taskManager") && (
                <div className="menu-item" onClick={() => { invoke('open_app', { appName: 'taskmgr' }); closeMenu(); }}>
                  <ListChecks size={14} strokeWidth={1.9} className="menu-icon" />
                  {t("dockmenu.taskManager")}
                </div>
              )}
              {menuVisible("restart") && (
                <div className="menu-item" onClick={() => invoke('restart_nuvoraos')}>
                  <RotateCcw size={14} strokeWidth={1.9} className="menu-icon" />
                  {t("general.restart")}
                </div>
              )}
              {menuVisible("clearIcons") && (
                <div className="menu-item" onClick={() => { handleClearIconCache(); closeMenu(); }}>
                  <Trash2 size={14} strokeWidth={1.9} className="menu-icon" />
                  {t("dockmenu.clearIconCache")}
                </div>
              )}
              <div className="menu-item" onClick={openDockMenuSettings}>
                <SlidersHorizontal size={14} strokeWidth={1.9} className="menu-icon" />
                {t("dockmenu.customize")}
              </div>
              <div className="menu-divider" />
              {menuVisible("quit") && (
                <div className="menu-item quit" onClick={() => invoke('quit_nuvoraos')}>
                  <Power size={14} strokeWidth={1.9} className="menu-icon" />
                  {t("general.quit")}
                </div>
              )}
            </>
          ) : (
            <>
              {menuVisible("addApp") && (
                <div className="menu-item" onClick={() => { setShowAddPopup(true); closeMenu(); }}>
                  <Plus size={14} strokeWidth={1.9} className="menu-icon" />
                  {t("dockmenu.addApp")}
                </div>
              )}
              {dockMenuShortcuts.map((shortcut) => (
                <div
                  key={shortcut.id}
                  className="menu-item"
                  onClick={() => {
                    invoke('open_app', { appName: shortcut.path }).catch(() => {});
                    closeMenu();
                  }}
                >
                  <AppWindow size={14} strokeWidth={1.9} className="menu-icon" />
                  {shortcut.label}
                </div>
              ))}
              <div className="menu-divider" />
              {menuVisible("calendar") && (
                <div className="menu-item" onClick={() => { invoke('open_calendar_window'); closeMenu(); }}>
                  <CalendarDays size={14} strokeWidth={1.9} className="menu-icon" />
                  {t("dockmenu.openCalendar")}
                </div>
              )}
              {menuVisible("settings") && (
                <div className="menu-item" onClick={() => { invoke('open_settings_window'); closeMenu(); }}>
                  <SettingsIcon size={14} strokeWidth={1.9} className="menu-icon" />
                  {t("dockmenu.openSettings")}
                </div>
              )}
              {menuVisible("fpsBoost") && (
                <div
                  className="menu-item"
                  onClick={() => {
                    toggleFpsBoost();
                    closeMenu();
                  }}
                >
                  <Zap size={14} strokeWidth={1.9} className="menu-icon" style={{ color: fpsThrottled ? "#10b981" : undefined }} />
                  {fpsThrottled ? t("dockmenu.fpsBoostActive") : t("dockmenu.fpsBoostInactive")}
                </div>
              )}
              {menuVisible("taskManager") && (
                <div className="menu-item" onClick={() => { invoke('open_app', { appName: 'taskmgr' }); closeMenu(); }}>
                  <ListChecks size={14} strokeWidth={1.9} className="menu-icon" />
                  {t("dockmenu.taskManager")}
                </div>
              )}
              {menuVisible("restart") && (
                <div className="menu-item" onClick={() => invoke('restart_nuvoraos')}>
                  <RotateCcw size={14} strokeWidth={1.9} className="menu-icon" />
                  {t("general.restart")}
                </div>
              )}
              {menuVisible("clearIcons") && (
                <div className="menu-item" onClick={() => { handleClearIconCache(); closeMenu(); }}>
                  <Trash2 size={14} strokeWidth={1.9} className="menu-icon" />
                  {t("dockmenu.clearIconCache")}
                </div>
              )}
              <div className="menu-item" onClick={openDockMenuSettings}>
                <SlidersHorizontal size={14} strokeWidth={1.9} className="menu-icon" />
                {t("dockmenu.customize")}
              </div>
              <div className="menu-divider" />
              {menuVisible("quit") && (
                <div className="menu-item quit" onClick={() => invoke('quit_nuvoraos')}>
                  <Power size={14} strokeWidth={1.9} className="menu-icon" />
                  {t("general.quit")}
                </div>
              )}
            </>
          )}
        </div>
        </div>
      )}

      <input
        id="icon-file-input"
        type="file"
        accept=".png,.ico,.jpg,.jpeg,.svg,.bmp"
        style={{ display: 'none' }}
        onChange={handleIconFileSelect}
      />

      <AnimatePresence>
        {showAddPopup && (
          <AddAppPopup 
            containerRef={popupRef}
            onClose={closePopup} 
            onAdd={(app: AppInfo) => { togglePin(app); closePopup(); }}
            scale={scale}
            runningApps={activeApps}
            pinned={pinnedApps}
            bottom={popupBottom}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showSearch && (
          <DockSearch
            containerRef={searchRef}
            scale={scale}
            bottom={popupBottom}
            pinned={pinnedApps}
            running={activeApps}
            onClose={() => setShowSearch(false)}
            onLaunch={handleAppClick}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.div
            className="dock-toast"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 10 }}
            transition={{ duration: 0.2 }}
            style={{ zoom: scale }}
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

function AddAppPopup({
  onClose,
  onAdd,
  containerRef,
  scale,
  runningApps,
  pinned,
  bottom
}: {
  onClose: () => void;
  onAdd: (app: AppInfo) => void;
  containerRef: React.RefObject<HTMLDivElement | null>;
  scale: number;
  runningApps: AppInfo[];
  pinned: AppInfo[];
  bottom: number;
}) {
  const t = useT();
  const [apps, setApps] = useState<AppInfo[]>([]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [listIcons, setListIcons] = useState<Record<string, string>>({});
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 150);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    invoke('set_window_keyboard_focus', { enabled: true })
      .catch(() => {})
      .finally(() => inputRef.current?.focus());
    return () => {
      invoke('set_window_keyboard_focus', { enabled: false, restorePrevious: false }).catch(() => {});
    };
  }, []);

  // Reset selection when search changes
  useEffect(() => {
    setSelectedIndex(0);
  }, [debouncedSearch]);

  // Running apps that aren't pinned: already in memory, so the default view is instant.
  // Matching is fuzzy, a pinned .lnk and its running .exe are the same app.
  const runningSuggestions = useMemo(
    () => runningApps.filter((a) => a.path !== "start" && !pinned.some((p) => isSameApp(p, a))),
    [runningApps, pinned]
  );

  const sections = useMemo(() => {
    const s = normalizeSearchText(debouncedSearch.trim());
    // No query: running apps, then everything installed, minus what's pinned.
    // The backend already drops helper entries.
    if (!s) {
      const runningIds = new Set(runningSuggestions.map((a) => itemKey(a)));
      const rest = apps
        .filter(
          (a) =>
            a.path !== "start" &&
            !pinned.some((p) => isSameApp(p, a)) &&
            !runningIds.has(itemKey(a))
        )
        .slice(0, 60);
      const out: { title: string | null; items: AppInfo[] }[] = [];
      if (runningSuggestions.length > 0)
        out.push({ title: t("dockmenu.running"), items: runningSuggestions });
      if (rest.length > 0) out.push({ title: t("dockmenu.allApps"), items: rest });
      return out;
    }
    const starts: AppInfo[] = [];
    const contains: AppInfo[] = [];
    for (const a of apps) {
      // Search covers pinned apps too.
      if (a.path === "start") continue;
      const n = normalizeSearchText(a.name);
      if (n.startsWith(s)) starts.push(a);
      else if (n.includes(s)) contains.push(a);
    }
    const byName = (x: AppInfo, y: AppInfo) => x.name.localeCompare(y.name);
    starts.sort(byName);
    contains.sort(byName);
    return [{ title: null, items: [...starts, ...contains].slice(0, 50) }];
  }, [apps, debouncedSearch, pinned, runningSuggestions]);

  // Flat selectable list; section headers are not selectable.
  const flat = useMemo(() => sections.flatMap((s) => s.items), [sections]);
  const flatIndex = useMemo(() => new Map(flat.map((a, i) => [a, i])), [flat]);

  // Keep selection in range as results narrow.
  useEffect(() => {
    setSelectedIndex((i) => Math.min(i, Math.max(0, flat.length - 1)));
  }, [flat.length]);

  // Scroll on keyboard nav only, doing it on mount yanks the list.
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    if (!listRef.current) return;
    const row = listRef.current.querySelector(
      `[data-idx="${selectedIndex}"]`
    ) as HTMLElement | null;
    if (row) row.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await invoke<AppInfo[]>("get_installed_apps");
        if (alive) setApps(res.sort((a, b) => a.name.localeCompare(b.name)));
      } catch {
        // ignore load failure
      } finally {
        if (alive) setLoading(false);
      }
    };
    load();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let blurTimer = 0;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((i) => Math.min(i + 1, flat.length - 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) => Math.max(i - 1, 0));
      } else if (e.key === "Enter") {
        e.preventDefault();
        const target = flat[selectedIndex];
        if (!target) return;
        // Already on the dock: just dismiss, never pin twice.
        if (pinned.some((p) => isSameApp(p, target))) onClose();
        else onAdd(target);
      }
    };
    const handleMouseDown = (e: MouseEvent) => {
      const popup = containerRef.current;
      if (popup && !popup.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleBlur = () => {
      // Same transient blur as the launcher: borrowing the keyboard moves focus
      // to the dock, so only dismiss when the focus actually stayed elsewhere.
      blurTimer = window.setTimeout(() => {
        if (!document.hasFocus()) onClose();
      }, 350);
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("blur", handleBlur);
    document.addEventListener("mousedown", handleMouseDown, true);
    return () => {
      // The popup can close well inside those 350 ms (a click on a row, Enter,
      // Escape). A timer left behind would then close whatever opened next.
      window.clearTimeout(blurTimer);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("blur", handleBlur);
      document.removeEventListener("mousedown", handleMouseDown, true);
    };
  }, [onClose, containerRef, flat, selectedIndex, onAdd, pinned]);

  // Fetch icons in parallel and apply them as one batch, one at a time looked like the list
  // shifting. Boxes are fixed size and images fade in.
  const attemptedIconsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    let active = true;
    const targets = flat.slice(0, 25).filter((a) => !listIcons[a.path] && !attemptedIconsRef.current.has(a.path));
    if (targets.length === 0) return;
    for (const app of targets) attemptedIconsRef.current.add(app.path);
    Promise.all(
      targets.map(async (app) => {
        try {
          const icon = await invoke<string | null>("get_app_icon", { path: app.path });
          return [app.path, icon] as const;
        } catch (err) {
          console.error(err);
          return [app.path, null] as const;
        }
      })
    ).then((pairs) => {
      if (!active) return;
      const batch: Record<string, string> = {};
      for (const [path, icon] of pairs) if (icon) batch[path] = icon;
      if (Object.keys(batch).length > 0) setListIcons((prev) => ({ ...prev, ...batch }));
    });
    return () => {
      active = false;
    };
  }, [flat, listIcons]);

  return (
    <div className="add-popup-anchor" style={{ zoom: scale, bottom }}>
      <motion.div
        ref={containerRef}
        className="add-app-popup"
        style={{ transformOrigin: "bottom center" }}
        initial={{ opacity: 0, scaleY: 0 }}
        animate={{ opacity: 1, scaleY: 1 }}
        exit={{ opacity: 0, scaleY: 0, transition: { duration: 0.16, ease: "easeIn" } }}
        transition={{
          opacity: { duration: 0.15 },
          scaleY: { type: "spring", stiffness: 300, damping: 28, mass: 0.9 }
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="popup-search-row">
          <svg
            className="popup-search-icon"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            className="popup-search-input"
            placeholder={t("dockmenu.searchApps")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="popup-apps-scroll" ref={listRef}>
          {loading ? (
            <div aria-hidden>
              {Array.from({ length: 8 }, (_, i) => (
                <div className="popup-app-row popup-skeleton-row" key={i}>
                  <div className="popup-app-icon popup-skeleton-box" />
                  <div className="popup-skeleton-line" />
                </div>
              ))}
            </div>
          ) : flat.length > 0 ? (
            sections.map((sec) => (
              <div key={sec.title ?? "all"}>
                {sec.title && <div className="popup-section-label">{sec.title}</div>}
                {sec.items.map((app) => {
                  const gi = flatIndex.get(app) ?? 0;
                  const icon = listIcons[app.path];
                  const alreadyPinned = pinned.some((p) => isSameApp(p, app));
                  return (
                    <div
                      key={`${app.path}::${app.name}`}
                      data-idx={gi}
                      className={`popup-app-row${gi === selectedIndex ? " selected" : ""}${alreadyPinned ? " is-pinned" : ""}`}
                      onClick={() => (alreadyPinned ? onClose() : onAdd(app))}
                      onMouseEnter={() => setSelectedIndex(gi)}
                    >
                      <div className="popup-app-icon">
                        {icon ? (
                          <img
                            key={icon}
                            src={icon}
                            alt=""
                            draggable={false}
                            style={{ opacity: 0 }}
                            onLoad={(e) => {
                              e.currentTarget.style.opacity = "1";
                            }}
                          />
                        ) : (
                          <span className="popup-app-initial">{app.name[0]}</span>
                        )}
                      </div>
                      <span className="popup-app-name">{app.name}</span>
                      <span className="popup-app-pin">{alreadyPinned ? "✓" : "+"}</span>
                    </div>
                  );
                })}
              </div>
            ))
          ) : (
            <div className="popup-empty">
              {debouncedSearch.trim()
                ? t("dockmenu.noResults")
                : t("dockmenu.emptyHint")}
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}

export default Dock;
