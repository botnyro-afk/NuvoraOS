import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { startDrag } from "@crabnebula/tauri-plugin-drag";
import { AnimatePresence, Reorder } from "framer-motion";
import { Check, Clipboard, Download, FolderInput, Loader2, Pin, SlidersHorizontal, Trash2, X, Zap } from "lucide-react";
import { useT } from "../i18n";

export type ShelfItem = {
  id: string;
  /** "image" items are pictures dragged out of a browser (Pinterest etc.). */
  kind: "file" | "text" | "image";
  path?: string;
  name: string;
  text?: string;
  /** Data URI of a dragged-in picture. */
  src?: string;
  thumb?: string | null;
  preview?: string | null;
  tempConverted?: boolean;
  sourcePath?: string;
  convertMeta?: string;
  savedPath?: string;
};

export type ConvertSession = {
  paths: string[];
  names: string[];
  totalBytes: number;
  primaryExt: string;
  sourceItemId?: string;
};

export type ConvertOptions = {
  target: "pdf" | "jpg" | "png" | "webp" | "ico" | "compress";
  quality?: number;
  scalePct?: number;
  maxDim?: number;
  keepFormat?: boolean;
};

type ConvertedFile = {
  path: string;
  name: string;
  sourcePath: string;
  originalBytes: number;
  outputBytes: number;
  format: string;
};

type ShelfFileInfo = {
  totalBytes: number;
  count: number;
  primaryExt: string;
  hasAlpha: boolean;
};

const CONVERTIBLE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "bmp", "gif", "ico"]);

export function isConvertibleImagePath(path: string): boolean {
  const dot = path.lastIndexOf(".");
  if (dot < 0) return false;
  return CONVERTIBLE_EXTS.has(path.slice(dot + 1).toLowerCase());
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1).replace(/\.0$/, "")} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 1 : 2).replace(/\.0+$/, "")} MB`;
}

const STORAGE_KEY = "nuvoraos-shelf-items";
const MAX_ITEMS = 10;

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

function readSaved(): ShelfItem[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.map((i: ShelfItem) => ({ ...i, thumb: null, preview: null })) : [];
  } catch {
    return [];
  }
}

type ShelfCallbacks = {
  onDragEnter: () => void;
  onDragLeave: () => void;
  onDrop: () => void;
};

export function useShelf(windowLabel: string, enabled: boolean, persist: boolean, cb: ShelfCallbacks) {
  const [items, setItems] = useState<ShelfItem[]>(() => (persist ? readSaved() : []));
  const [dropActive, setDropActive] = useState(false);
  const [dropConvertible, setDropConvertible] = useState(false);
  const [dropZone, setDropZone] = useState<"shelf" | "convert">("shelf");
  const [convertSession, setConvertSession] = useState<ConvertSession | null>(null);
  const [converting, setConverting] = useState(false);
  const [convertError, setConvertError] = useState<string | null>(null);
  const [compressOpen, setCompressOpen] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const dropZoneRef = useRef<"shelf" | "convert">("shelf");
  const cbRef = useRef(cb);
  cbRef.current = cb;

  const resolveZone = useCallback((pos?: { x: number; y: number }): "shelf" | "convert" => {
    if (!pos) return dropZoneRef.current;
    const cssX = pos.x / (window.devicePixelRatio || 1);
    const rect = panelRef.current?.getBoundingClientRect();
    const midX = rect && rect.width > 0 ? rect.left + rect.width * 0.5 : window.innerWidth * 0.5;
    return cssX >= midX ? "convert" : "shelf";
  }, []);

  useEffect(() => {
    if (!persist) {
      try { localStorage.removeItem(STORAGE_KEY); } catch { /* storage unavailable */ }
      return;
    }
    try {
      // localStorage is only a few megabytes: a 10 MB picture would throw and
      // wipe every saved item. Large pictures stay in memory for this session
      // and come back as their link instead.
      const light = items.map((item) => {
        // `thumb` and `preview` are in-memory only: they are far too big for
        // localStorage (a single preview would blow the quota).
        const { thumb: _thumb, preview: _preview, ...rest } = item;
        if (rest.kind === "image" && (rest.src?.length ?? 0) > 300_000) {
          const { src: _src, ...noSrc } = rest;
          return noSrc;
        }
        return rest;
      });
      localStorage.setItem(STORAGE_KEY, JSON.stringify(light));
    } catch { /* storage unavailable */ }
  }, [items, persist]);

  useEffect(() => {
    if (!persist) return;
    const files = items.filter((i) => i.kind === "file" && i.path).map((i) => i.path as string);
    if (files.length === 0) return;
    invoke<string[]>("shelf_prune", { paths: files }).then((alive) => {
      const keep = new Set(alive);
      setItems((prev) => prev.filter((i) => i.kind !== "file" || keep.has(i.path as string)));
    }).catch(() => { });
  }, []);

  // Explorer has no cached thumbnail for a fresh file yet (videos especially), so ask again a few times
  const loadThumb = useCallback((id: string, path: string, attempt = 0) => {
    invoke<string | null>("shelf_thumbnail", { path }).then((thumb) => {
      if (thumb) {
        setItems((prev) => prev.map((i) => (i.id === id ? { ...i, thumb } : i)));
        return;
      }
      invoke<string | null>("shelf_text_preview", { path }).then((preview) => {
        if (preview) {
          setItems((prev) => prev.map((i) => (i.id === id ? { ...i, preview } : i)));
        } else if (attempt < 3) {
          setTimeout(() => loadThumb(id, path, attempt + 1), 600 * (attempt + 1));
        }
      }).catch(() => { });
    }).catch(() => { });
  }, []);

  useEffect(() => {
    items.forEach((i) => { if (i.kind === "file" && i.path && !i.thumb && !i.preview) loadThumb(i.id, i.path); });
  }, []);

  const add = useCallback((paths?: string[], text?: string, image?: string | null, name?: string) => {
    const fresh: ShelfItem[] = [];
    if (paths && paths.length) {
      for (const path of paths) {
        fresh.push({ id: `f-${Date.now()}-${fresh.length}-${path}`, kind: "file", path, name: baseName(path) });
      }
    } else if (image || text) {
      if (image) {
        // A real picture from the browser: show the thumbnail, keep the source
        // link so a click still copies something useful.
        fresh.push({
          id: `i-${Date.now()}`,
          kind: "image",
          name: (name && name.trim()) || text?.split("/").pop()?.slice(0, 40) || "Image",
          text,
          src: image,
        });
      } else if (text) {
        fresh.push({ id: `t-${Date.now()}`, kind: "text", name: text.trim().slice(0, 40), text });
      }
    }
    if (fresh.length === 0) return;
    setItems((prev) => {
      const taken = new Set(fresh.filter((i) => i.path).map((i) => i.path));
      const rest = prev.filter((i) => !(i.path && taken.has(i.path)));
      return [...fresh, ...rest].slice(0, MAX_ITEMS);
    });
    fresh.forEach((i) => { if (i.path) loadThumb(i.id, i.path); });
  }, [loadThumb]);

  const openConvertSession = useCallback((paths: string[], sourceItemId?: string) => {
    const imagePaths = paths.filter(isConvertibleImagePath);
    if (imagePaths.length === 0) return;
    const names = imagePaths.map(baseName);
    const firstExt = extOf(names[0] ?? "");
    setConvertError(null);
    setCompressOpen(false);
    setConvertSession({
      paths: imagePaths,
      names,
      totalBytes: 0,
      primaryExt: imagePaths.length === 1 ? (firstExt === "JPEG" ? "JPG" : firstExt) : "",
      sourceItemId,
    });
    invoke<ShelfFileInfo>("shelf_file_info", { paths: imagePaths })
      .then((info) => {
        setConvertSession((prev) =>
          prev && prev.paths.length === imagePaths.length && prev.paths[0] === imagePaths[0]
            ? { ...prev, totalBytes: info.totalBytes, primaryExt: info.primaryExt || prev.primaryExt }
            : prev
        );
      })
      .catch(() => { });
  }, []);

  const openConvertForItem = useCallback((item: ShelfItem) => {
    if (item.kind !== "file" || !item.path || !isConvertibleImagePath(item.path)) return;
    openConvertSession([item.path], item.id);
  }, [openConvertSession]);

  const cancelConvert = useCallback(() => {
    setConvertSession(null);
    setConvertError(null);
    setCompressOpen(false);
  }, []);

  const runConvert = useCallback(async (opts: ConvertOptions) => {
    if (!convertSession || converting) return;
    setConverting(true);
    setConvertError(null);
    try {
      const out = await invoke<ConvertedFile[]>("shelf_convert", {
        req: {
          paths: convertSession.paths,
          target: opts.target,
          quality: opts.quality,
          scalePct: opts.scalePct,
          maxDim: opts.maxDim,
          keepFormat: opts.keepFormat,
        },
      });
      if (out.length === 0) {
        setConvertError("No output produced");
        return;
      }
      const now = Date.now();
      const created: ShelfItem[] = out.map((file, idx) => {
        const pct = file.originalBytes > 0 ? Math.round((1 - file.outputBytes / file.originalBytes) * 100) : 0;
        const sizeStr = formatBytes(file.outputBytes);
        const convertMeta = pct >= 2 ? `${sizeStr} · -${pct}%` : `${file.format} · ${sizeStr}`;
        return {
          id: `c-${now}-${idx}-${file.path}`,
          kind: "file",
          path: file.path,
          name: file.name,
          tempConverted: true,
          sourcePath: file.sourcePath,
          convertMeta,
        };
      });
      setItems((prev) => [...created, ...prev].slice(0, MAX_ITEMS));
      created.forEach((i) => { if (i.path) loadThumb(i.id, i.path); });
      setConvertSession(null);
      setCompressOpen(false);
    } catch (err) {
      setConvertError(typeof err === "string" ? err : String(err));
    } finally {
      setConverting(false);
    }
  }, [convertSession, converting, loadThumb]);

  const saveItem = useCallback(async (id: string) => {
    const target = items.find((i) => i.id === id);
    if (!target || !target.path || !target.sourcePath || !target.tempConverted) return;
    const oldTempPath = target.path;
    try {
      const savedPath = await invoke<string>("shelf_save_converted", {
        tempPath: oldTempPath,
        sourcePath: target.sourcePath,
      });
      invoke("shelf_cleanup_temp", { paths: [oldTempPath] }).catch(() => { });
      setItems((prev) =>
        prev.map((i) =>
          i.id === id
            ? {
                ...i,
                path: savedPath,
                name: baseName(savedPath),
                savedPath,
                tempConverted: false,
              }
            : i
        )
      );
      loadThumb(id, savedPath);
    } catch (err) {
      setConvertError(typeof err === "string" ? err : String(err));
    }
  }, [items, loadThumb]);

  useEffect(() => {
    if (!enabled || !windowLabel) return;
    const isNotch = windowLabel === "main" || windowLabel.startsWith("main-");
    if (!isNotch) return;
    invoke("setup_shelf_drop").catch(() => { });

    const unlistens: Promise<() => void>[] = [
      listen<{ label: string; paths?: string[]; position?: { x: number; y: number } }>("shelf-drag-enter", (e) => {
        if (e.payload.label === windowLabel) {
          const hasConv = Boolean(e.payload.paths?.some(isConvertibleImagePath));
          const zone = hasConv ? resolveZone(e.payload.position) : "shelf";
          dropZoneRef.current = zone;
          setDropConvertible(hasConv);
          setDropZone(zone);
          setDropActive(true);
          cbRef.current.onDragEnter();
        }
      }),
      listen<{ label: string; position?: { x: number; y: number } }>("shelf-drag-over", (e) => {
        if (e.payload.label !== windowLabel) return;
        const next = resolveZone(e.payload.position);
        if (next !== dropZoneRef.current) {
          dropZoneRef.current = next;
          setDropZone(next);
        }
      }),
      listen<{ label: string }>("shelf-drag-leave", (e) => {
        if (e.payload.label === windowLabel) {
          setDropActive(false);
          setDropConvertible(false);
          dropZoneRef.current = "shelf";
          setDropZone("shelf");
          cbRef.current.onDragLeave();
        }
      }),
      listen<{
        label: string;
        paths?: string[];
        text?: string;
        image?: string | null;
        name?: string;
        position?: { x: number; y: number };
      }>("shelf-drag-drop", (e) => {
        // Every notch window receives the event; only the one under the cursor
        // may add the item, otherwise a multi-monitor setup stores duplicates.
        if (e.payload.label !== windowLabel) return;
        const zone = e.payload.position ? resolveZone(e.payload.position) : dropZoneRef.current;
        const convertiblePaths = e.payload.paths?.filter(isConvertibleImagePath) ?? [];
        if (zone === "convert" && convertiblePaths.length > 0) {
          openConvertSession(convertiblePaths);
        } else {
          setConvertSession(null);
          setConvertError(null);
          add(e.payload.paths, e.payload.text, e.payload.image, e.payload.name);
        }
        setDropActive(false);
        setDropConvertible(false);
        dropZoneRef.current = "shelf";
        setDropZone("shelf");
        cbRef.current.onDrop();
      }),
    ];
    return () => { unlistens.forEach((u) => u.then((fn) => fn())); };
  }, [enabled, windowLabel, add, openConvertSession, resolveZone]);

  const remove = useCallback((id: string) => {
    let cleanupPath: string | null = null;
    setItems((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target?.tempConverted && target.path) {
        cleanupPath = target.path;
      }
      return prev.filter((i) => i.id !== id);
    });
    if (cleanupPath) {
      invoke("shelf_cleanup_temp", { paths: [cleanupPath] }).catch(() => {});
    }
  }, []);

  const clear = useCallback(() => {
    let tempPaths: string[] = [];
    setItems((prev) => {
      tempPaths = prev.filter((i) => i.tempConverted && i.path).map((i) => i.path as string);
      return [];
    });
    if (tempPaths.length > 0) {
      invoke("shelf_cleanup_temp", { paths: tempPaths }).catch(() => {});
    }
  }, []);

  return {
    items,
    dropActive,
    dropConvertible,
    dropZone,
    convertSession,
    converting,
    convertError,
    compressOpen,
    setCompressOpen,
    panelRef,
    reorder: setItems,
    remove,
    clear,
    openConvertForItem,
    runConvert,
    cancelConvert,
    saveItem,
  };
}

type Props = {
  panelRef: RefObject<HTMLDivElement | null>;
  items: ShelfItem[];
  dropActive: boolean;
  dropConvertible: boolean;
  dropZone: "shelf" | "convert";
  convertSession: ConvertSession | null;
  converting: boolean;
  convertError: string | null;
  compressOpen: boolean;
  onCompressOpenChange: (open: boolean) => void;
  onConvert: (opts: ConvertOptions) => void;
  onCancelConvert: () => void;
  onOpenConvertForItem: (item: ShelfItem) => void;
  onSaveItem: (id: string) => Promise<void> | void;
  onReorder: (items: ShelfItem[]) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onDragOutStart: () => void;
  onDragOutEnd: () => void;
};

type ClipboardEntry = {
  id: number;
  text: string;
  preview: string;
  timestamp_ms: number;
  pinned: boolean;
};

const CARD_SPRING = { type: "spring", stiffness: 520, damping: 34 } as const;

const extOf = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 && name.length - dot <= 5 ? name.slice(dot + 1).toUpperCase() : "";
};

const FORMAT_CHIPS: { target: ConvertOptions["target"]; label: string }[] = [
  { target: "pdf", label: "PDF" },
  { target: "jpg", label: "JPG" },
  { target: "png", label: "PNG" },
  { target: "webp", label: "WebP" },
  { target: "ico", label: "ICO" },
];

export function NotchShelf({
  panelRef,
  items,
  dropActive,
  dropConvertible,
  dropZone,
  convertSession,
  converting,
  convertError,
  compressOpen,
  onCompressOpenChange,
  onConvert,
  onCancelConvert,
  onOpenConvertForItem,
  onSaveItem,
  onReorder,
  onRemove,
  onClear,
  onDragOutStart,
  onDragOutEnd,
}: Props) {
  const t = useT();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [scalePct, setScalePct] = useState<number | undefined>(undefined);
  const [keepFormat, setKeepFormat] = useState(false);
  const [shelfTab, setShelfTab] = useState<"shelf" | "clipboard">("shelf");
  const [clipItems, setClipItems] = useState<ClipboardEntry[]>([]);
  const [clipCopiedId, setClipCopiedId] = useState<number | null>(null);
  const dragState = useRef<{ out: boolean } | null>(null);
  const dragIcon = useRef<string | null>(null);

  useEffect(() => {
    if (dropActive || convertSession) setShelfTab("shelf");
  }, [dropActive, convertSession]);

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      invoke<ClipboardEntry[]>("clipboard_get_history")
        .then((list) => {
          if (alive && Array.isArray(list)) setClipItems(list);
        })
        .catch(() => {});
    };
    refresh();
    const unlisten = listen("clipboard-updated", refresh);
    return () => {
      alive = false;
      unlisten.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    invoke<string | null>("shelf_drag_icon").then((icon) => { dragIcon.current = icon; }).catch(() => { });
  }, []);

  useEffect(() => {
    if (!convertSession) {
      setScalePct(undefined);
      setKeepFormat(false);
    }
  }, [convertSession]);

  const beginDrag = async (item: ShelfItem) => {
    // A picture dragged in from a browser has no file on disk; exporting it
    // would mean writing a temp file for every drag, so it stays click-to-copy.
    if (item.kind === "image") return;
    const icon = item.thumb ?? dragIcon.current;
    if (!icon) return;
    let path: string | null = null;
    try {
      path = item.kind === "file" ? item.path ?? null : await invoke<string | null>("shelf_text_file", { text: item.text ?? "" });
    } catch {
      return;
    }
    if (!path) return;
    onDragOutStart();
    try {
      await startDrag({ item: [path], icon, mode: "copy" });
    } catch { /* drag was cancelled or refused */ }
    setResetKey((k) => k + 1);
    onDragOutEnd();
  };

  const activate = (item: ShelfItem) => {
    if (item.kind === "file" && item.path) {
      invoke("shelf_open", { path: item.path }).catch(() => { });
    } else if (item.text) {
      navigator.clipboard.writeText(item.text).then(() => {
        setCopiedId(item.id);
        setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 1200);
      }).catch(() => { });
    }
  };

  const previewText = (item: ShelfItem) => item.preview ?? (item.kind === "text" ? item.text?.slice(0, 160) : null);
  const showSplitOverlay = dropActive && dropConvertible;
  // Converted files live in a temp folder until the user saves them next to the
  // original. A row of tiny icons was too easy to miss, so unsaved results get a
  // labelled bar that saves everything in one click.
  const unsaved = items.filter((i) => i.tempConverted && i.path && i.sourcePath);
  const [saveBusy, setSaveBusy] = useState(false);
  const saveAll = async () => {
    if (saveBusy) return;
    setSaveBusy(true);
    try {
      for (const item of unsaved) {
        await onSaveItem(item.id);
      }
    } finally {
      setSaveBusy(false);
    }
  };

  const sessionTitle = convertSession
    ? convertSession.paths.length > 1
      ? t("shelf.filesCount").replace("{count}", String(convertSession.paths.length))
      : convertSession.names[0] ?? ""
    : "";

  return (
    <div
      ref={panelRef}
      className={`shelf-panel${dropActive && !showSplitOverlay ? " drop-active" : ""}`}
      onClick={(e) => e.stopPropagation()}
    >
      {!showSplitOverlay && !convertSession && (
        <div className="shelf-tabs-bar">
          <button
            type="button"
            className={`shelf-tab-btn${shelfTab === "shelf" ? " active" : ""}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setShelfTab("shelf")}
          >
            <FolderInput size={11} />
            <span>{t("shelf.tab.files")}</span>
            {items.length > 0 && <span className="shelf-tab-count">{items.length}</span>}
          </button>
          <button
            type="button"
            className={`shelf-tab-btn${shelfTab === "clipboard" ? " active" : ""}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setShelfTab("clipboard")}
          >
            <Clipboard size={11} />
            <span>{t("shelf.tab.clipboard")}</span>
            {clipItems.length > 0 && <span className="shelf-tab-count">{clipItems.length}</span>}
          </button>
          {shelfTab === "clipboard" && clipItems.length > 0 && (
            <button
              type="button"
              className="shelf-tab-clear"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => invoke("clipboard_clear").catch(() => {})}
            >
              {t("shelf.clear")}
            </button>
          )}
        </div>
      )}
      {showSplitOverlay ? (
        <div className="shelf-drop-split">
          <div className={`shelf-drop-zone${dropZone === "shelf" ? " active" : ""}`}>
            <FolderInput size={16} strokeWidth={2} />
            <span>{t("shelf.dropShelf")}</span>
          </div>
          <div className={`shelf-drop-zone convert${dropZone === "convert" ? " active" : ""}`}>
            <Zap size={16} strokeWidth={2} />
            <span>{t("shelf.dropConvert")}</span>
          </div>
        </div>
      ) : convertSession ? (
        <div className="shelf-convert-panel">
          <div className="shelf-convert-head">
            <div className="shelf-convert-title-wrap">
              <Zap size={12} className="shelf-convert-icon" />
              <span className="shelf-convert-name" title={sessionTitle}>{sessionTitle}</span>
              {convertSession.totalBytes > 0 && (
                <span className="shelf-convert-size">{formatBytes(convertSession.totalBytes)}</span>
              )}
            </div>
            <button
              className="shelf-convert-close"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={onCancelConvert}
              title={t("shelf.remove")}
            >
              <X size={13} />
            </button>
          </div>

          {converting ? (
            <div className="shelf-converting">
              <Loader2 size={14} className="shelf-spin" />
              <span>{t("shelf.converting")}</span>
            </div>
          ) : (
            <>
              <div className="shelf-convert-chips">
                {FORMAT_CHIPS.filter(
                  (c) => convertSession.paths.length > 1 || c.target.toUpperCase() !== convertSession.primaryExt
                ).map((chip) => {
                  const label =
                    chip.target === "pdf" && convertSession.paths.length > 1
                      ? t("shelf.singlePdf")
                      : chip.label;
                  return (
                    <button
                      key={chip.target}
                      className={`shelf-chip${chip.target === "pdf" ? " primary" : ""}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => onConvert({ target: chip.target, scalePct })}
                    >
                      {label}
                    </button>
                  );
                })}
                <button
                  className={`shelf-chip toggle${compressOpen ? " active" : ""}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => onCompressOpenChange(!compressOpen)}
                >
                  <SlidersHorizontal size={11} />
                  <span>{t("shelf.compress")}</span>
                </button>
              </div>

              {compressOpen && (
                <div className="shelf-compress-bar">
                  <div className="shelf-compress-row">
                    <button
                      className="shelf-chip subtle"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => onConvert({ target: "compress", quality: 82, maxDim: 2560, scalePct, keepFormat })}
                    >
                      {t("shelf.compressLight")}
                    </button>
                    <button
                      className="shelf-chip primary"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => onConvert({ target: "compress", quality: 68, maxDim: 1920, scalePct, keepFormat })}
                    >
                      {t("shelf.compressBalanced")}
                    </button>
                    <button
                      className="shelf-chip subtle"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => onConvert({ target: "compress", quality: 48, maxDim: 1280, scalePct, keepFormat })}
                    >
                      {t("shelf.compressMax")}
                    </button>
                  </div>
                  <div className="shelf-compress-row secondary">
                    {[undefined, 75, 50].map((pct) => (
                      <button
                        key={pct ?? "orig"}
                        className={`shelf-mini-pill${scalePct === pct ? " active" : ""}`}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => setScalePct(pct)}
                      >
                        {pct ? `${pct}%` : "100%"}
                      </button>
                    ))}
                    <button
                      className={`shelf-mini-pill${keepFormat ? " active" : ""}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => setKeepFormat((v) => !v)}
                    >
                      {t("shelf.keepFormat")}
                    </button>
                  </div>
                </div>
              )}

              {convertError && <div className="shelf-convert-error">{convertError}</div>}
            </>
          )}
        </div>
      ) : shelfTab === "clipboard" ? (
        clipItems.length === 0 ? (
          <div className="shelf-empty">{t("clipboard.empty")}</div>
        ) : (
          <div className="clipboard-list" onWheel={(e) => e.stopPropagation()}>
            {clipItems.map((entry) => (
              <div
                key={entry.id}
                className={`clipboard-row${clipCopiedId === entry.id ? " copied" : ""}`}
                title={entry.text}
                onClick={() => {
                  invoke("clipboard_copy_item", { id: entry.id })
                    .then(() => {
                      setClipCopiedId(entry.id);
                      setTimeout(() => setClipCopiedId((c) => (c === entry.id ? null : c)), 1100);
                    })
                    .catch(() => {});
                }}
              >
                <span className="clipboard-preview">
                  {clipCopiedId === entry.id ? t("shelf.copied") : entry.preview}
                </span>
                <div className="clipboard-actions">
                  <button
                    type="button"
                    className={`clipboard-act${entry.pinned ? " pinned" : ""}`}
                    title={t("clipboard.pin")}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      invoke("clipboard_toggle_pin", { id: entry.id }).catch(() => {});
                    }}
                  >
                    <Pin size={11} />
                  </button>
                  <button
                    type="button"
                    className="clipboard-act danger"
                    title={t("shelf.remove")}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      invoke("clipboard_delete_item", { id: entry.id }).catch(() => {});
                    }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : items.length === 0 ? (
        <div className="shelf-empty">{t("shelf.empty")}</div>
      ) : (
        <>
          <Reorder.Group key={resetKey} as="div" axis="x" values={items} onReorder={onReorder} className="shelf-row">
            <AnimatePresence initial={false}>
              {items.map((item) => {
                const text = item.thumb ? null : previewText(item);
                const ext = item.kind === "file" ? extOf(item.name) : "";
                const canConvert = item.kind === "file" && !!item.path && isConvertibleImagePath(item.path);
                return (
                  <Reorder.Item
                    key={item.id}
                    as="div"
                    value={item}
                    className={`shelf-item ${item.kind}`}
                    title={item.kind === "file" ? item.path : item.text}
                    initial={{ opacity: 0, scale: 0.5, y: -10 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.5, transition: { duration: 0.12 } }}
                    whileDrag={{ scale: 1.1, zIndex: 5 }}
                    transition={CARD_SPRING}
                    onDragStart={() => { dragState.current = { out: false }; }}
                    onDrag={(_, info) => {
                      const state = dragState.current;
                      const rect = panelRef.current?.getBoundingClientRect();
                      if (!state || state.out || !rect) return;
                      const { x, y } = info.point;
                      if (x < rect.left || x > rect.right || y > rect.bottom || y < rect.top - 20) {
                        state.out = true;
                        beginDrag(item);
                      }
                    }}
                    onDragEnd={() => { dragState.current = null; }}
                    onTap={() => activate(item)}
                  >
                    <div className="shelf-thumb">
                      {item.src ? (
                        <img src={item.src} alt="" draggable={false} />
                      ) : item.thumb ? (
                        <img src={item.thumb} alt="" draggable={false} />
                      ) : text ? (
                        <pre className={`shelf-preview${text.length < 24 ? " short" : ""}`}>{text}</pre>
                      ) : (
                        <span className="shelf-glyph">{item.kind === "text" ? "T" : item.kind === "image" ? "◫" : "▤"}</span>
                      )}
                      {ext && !item.thumb && <span className="shelf-ext">{ext}</span>}
                      {canConvert && (
                        <button
                          className="shelf-convert-btn"
                          title={t("shelf.convertCard")}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => { e.stopPropagation(); onOpenConvertForItem(item); }}
                        >
                          <Zap size={9} strokeWidth={2.5} />
                        </button>
                      )}
                    </div>
                    <span className="shelf-name">{copiedId === item.id ? t("shelf.copied") : item.name}</span>
                    {item.convertMeta && <span className="shelf-meta-badge">{item.convertMeta}</span>}
                    {item.tempConverted && item.path && item.sourcePath && (
                      <button
                        className="shelf-save"
                        title={t("shelf.saveNextTo")}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => { e.stopPropagation(); onSaveItem(item.id); }}
                      >
                        <Download size={12} strokeWidth={2.5} />
                      </button>
                    )}
                    {item.savedPath && !item.tempConverted && (
                      <span className="shelf-save saved" title={t("shelf.saved")}>
                        <Check size={12} strokeWidth={3} />
                      </span>
                    )}
                    <button
                      className="shelf-remove"
                      title={t("shelf.remove")}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => { e.stopPropagation(); onRemove(item.id); }}
                    >
                      ×
                    </button>
                  </Reorder.Item>
                );
              })}
            </AnimatePresence>
          </Reorder.Group>
          {unsaved.length > 0 && (
            <button className="shelf-save-bar" onPointerDown={(e) => e.stopPropagation()} onClick={saveAll}>
              <Download size={12} strokeWidth={2.5} />
              <span>{unsaved.length > 1 ? `${t("shelf.save")} (${unsaved.length})` : t("shelf.save")}</span>
              <span className="shelf-save-bar-hint">{t("shelf.saveNextTo")}</span>
            </button>
          )}
          <button className="shelf-clear" onClick={onClear}>{t("shelf.clear")}</button>
        </>
      )}
    </div>
  );
}
