import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useT } from "../i18n";
import { setVisibleInterval } from "../hooks/visibleInterval";

export interface LyricLine {
  time_ms: number;
  text: string;
}

export interface LyricsResult {
  synced: LyricLine[];
  plain: string | null;
  source: string;
}

interface SyncedLyricsProps {
  title: string;
  artist: string;
  positionMs?: number;
  positionUpdatedAt?: number;
  durationMs?: number;
  isPlaying: boolean;
}

interface SyncState {
  idx: number;
  anchorPosMs: number;
  epoch: number;
}

const ROW_HEIGHT = 20;
const LOOKAHEAD_MS = 220;
const SEEK_RESYNC_THRESHOLD_MS = 450;

function findActiveIdx(lines: LyricLine[], posMs: number): number {
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time_ms <= posMs + LOOKAHEAD_MS) {
      idx = i;
    } else {
      break;
    }
  }
  return idx;
}

const ActiveLyricContent = memo(function ActiveLyricContent({
  text,
  animKey,
  lineDurMs,
  delayMs,
  isPlaying,
}: {
  text: string;
  animKey: string;
  lineDurMs: number;
  delayMs: number;
  isPlaying: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [overflowPx, setOverflowPx] = useState(0);

  useLayoutEffect(() => {
    const measure = () => {
      if (!wrapRef.current || !textRef.current) return;
      const diff = textRef.current.scrollWidth - wrapRef.current.clientWidth;
      setOverflowPx(diff > 4 ? diff : 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [text]);

  const isOverflowing = overflowPx > 0;
  const style = {
    "--lyric-dur": `${lineDurMs}ms`,
    "--lyric-delay": `${delayMs}ms`,
    "--lyric-play": isPlaying ? "running" : "paused",
    "--lyric-scroll-x": isOverflowing ? `-${overflowPx + 8}px` : "0px",
  } as React.CSSProperties;

  return (
    <div
      ref={wrapRef}
      className={`nuvoraos-lyrics-line is-active${isOverflowing ? " is-overflowing" : ""}`}
    >
      <span ref={textRef} key={animKey} className="nuvoraos-lyrics-text" style={style}>
        {text}
      </span>
    </div>
  );
});

export function SyncedLyrics({
  title,
  artist,
  positionMs = 0,
  positionUpdatedAt,
  durationMs,
  isPlaying,
}: SyncedLyricsProps) {
  const t = useT();
  const [data, setData] = useState<LyricsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncState, setSyncState] = useState<SyncState>({
    idx: 0,
    anchorPosMs: positionMs,
    epoch: 0,
  });

  const lastClockRef = useRef<{ pos: number; at: number; songKey: string; playing: boolean }>({
    pos: positionMs,
    at: Date.now(),
    songKey: "",
    playing: isPlaying,
  });

  useEffect(() => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setData(null);
      return;
    }
    let alive = true;
    setLoading(true);
    const durationSecs = durationMs && durationMs > 0 ? durationMs / 1000 : undefined;
    invoke<LyricsResult>("get_synced_lyrics", {
      title: cleanTitle,
      artist: artist.trim(),
      durationSecs,
    })
      .then((res) => {
        if (alive) setData(res);
      })
      .catch(() => {
        if (alive) setData({ synced: [], plain: null, source: "error" });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [title, artist, durationMs]);

  const songKey = useMemo(
    () => `${artist.trim()}|${title.trim()}|${data?.synced.length ?? 0}`,
    [artist, title, data?.synced.length]
  );

  useEffect(() => {
    const lines = data?.synced;
    if (!lines || lines.length === 0) return;

    const baseAt = positionUpdatedAt || Date.now();
    const getCurrentPos = () => {
      const elapsed = isPlaying ? Math.max(0, Date.now() - baseAt) : 0;
      const raw = positionMs + elapsed;
      return durationMs && durationMs > 0 ? Math.min(raw, durationMs) : raw;
    };

    const now = Date.now();
    const currentPos = getCurrentPos();
    const nextIdx = findActiveIdx(lines, currentPos);

    const prevClock = lastClockRef.current;
    const prevElapsed = prevClock.playing ? Math.max(0, now - prevClock.at) : 0;
    const expectedPos = prevClock.pos + prevElapsed;
    const songChanged = prevClock.songKey !== songKey;
    const seeked = !songChanged && Math.abs(currentPos - expectedPos) > SEEK_RESYNC_THRESHOLD_MS;

    lastClockRef.current = { pos: currentPos, at: now, songKey, playing: isPlaying };

    setSyncState((prev) => {
      if (songChanged || seeked) {
        return { idx: nextIdx, anchorPosMs: currentPos, epoch: prev.epoch + 1 };
      }
      if (nextIdx !== prev.idx) {
        return { idx: nextIdx, anchorPosMs: currentPos, epoch: prev.epoch };
      }
      return prev;
    });

    if (!isPlaying) return;

    const id = setVisibleInterval(() => {
      const tickNow = Date.now();
      const pos = getCurrentPos();
      const idx = findActiveIdx(lines, pos);
      lastClockRef.current = { pos, at: tickNow, songKey, playing: true };
      setSyncState((prev) => {
        if (idx === prev.idx) return prev;
        return { idx, anchorPosMs: pos, epoch: prev.epoch };
      });
    }, 50);

    return () => clearInterval(id);
  }, [data, songKey, positionMs, positionUpdatedAt, durationMs, isPlaying]);

  if (loading) {
    return (
      <div className="nuvoraos-lyrics-box is-empty">
        <span className="nuvoraos-lyrics-status">{t("music.lyricsLoading")}</span>
      </div>
    );
  }

  if (data && data.synced.length > 0) {
    const lines = data.synced;
    const activeIdx = Math.max(0, Math.min(syncState.idx, lines.length - 1));
    const startMs = lines[activeIdx].time_ms;
    const nextMs = lines[activeIdx + 1]?.time_ms;
    const rawDur =
      nextMs != null
        ? nextMs - startMs
        : durationMs && durationMs > startMs
          ? Math.min(durationMs - startMs, 8000)
          : 4000;
    const lineDurMs = Math.max(900, Math.min(rawDur, 12000));
    const delayMs = Math.min(0, Math.round(startMs - syncState.anchorPosMs));
    const offsetY = ROW_HEIGHT - activeIdx * ROW_HEIGHT;

    return (
      <div
        className="nuvoraos-lyrics-box is-synced"
        onClick={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <div
          key={songKey}
          className="nuvoraos-lyrics-track"
          style={{ transform: `translate3d(0, ${offsetY}px, 0)` }}
        >
          {lines.map((line, idx) => {
            if (idx === activeIdx) {
              return (
                <ActiveLyricContent
                  key={`${idx}-${line.time_ms}`}
                  text={line.text}
                  animKey={`${activeIdx}-${syncState.epoch}`}
                  lineDurMs={lineDurMs}
                  delayMs={delayMs}
                  isPlaying={isPlaying}
                />
              );
            }
            const stateClass = idx < activeIdx ? "is-past" : "is-upcoming";
            return (
              <div
                key={`${idx}-${line.time_ms}`}
                className={`nuvoraos-lyrics-line ${stateClass}`}
              >
                <span className="nuvoraos-lyrics-text">{line.text || "\u00A0"}</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (data?.plain) {
    return (
      <div
        className="nuvoraos-lyrics-box is-plain"
        onClick={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <div className="nuvoraos-lyrics-plain">{data.plain}</div>
      </div>
    );
  }

  return (
    <div className="nuvoraos-lyrics-box is-empty">
      <span className="nuvoraos-lyrics-status">{t("music.lyricsEmpty")}</span>
    </div>
  );
}
