import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence, useAnimation } from 'framer-motion';
import { invoke } from '@tauri-apps/api/core';
import { Visualizer } from './App';
import { useT } from './i18n';
import { PlayIcon, PauseIcon, SkipBackIcon, SkipForwardIcon, SpeakerIcon, AudioOutputIcon, VolumeLowIcon, VolumeHighIcon } from './icons';
import { ChevronRight, Disc3, AlignLeft, Pin } from 'lucide-react';
import { MediaSourceButton, type MediaSession } from "./components/MediaSourceButton";
import { MediaArtworkSkin, type MediaSkin } from "./components/MediaArtworkSkin";
import { SyncedLyrics } from "./components/SyncedLyrics";
import { setVisibleInterval } from "./hooks/visibleInterval";

interface MediaInfo {
  title: string;
  artist: string;
  is_playing: boolean;
  has_media: boolean;
  artwork?: string[];
  position_ms?: number;
  duration_ms?: number;
  seek_enabled?: boolean;
  position_updated_at?: number;
}

interface CompactMediaPlayerProps {
  mediaInfo: MediaInfo;
  albumArtUrl: string | null;
  albumArtKey: number;
  isPlaying: boolean;
  volume: number;
  volumeExpanded: boolean;
  onVolumeExpandedChange: (expanded: boolean) => void;
  onTogglePlayPause: () => void;
  onVolumeChange: (vol: number) => void;
  prevFront: ReturnType<typeof useAnimation>;
  prevBack: ReturnType<typeof useAnimation>;
  nextFront: ReturnType<typeof useAnimation>;
  nextBack: ReturnType<typeof useAnimation>;
  onAnimatePrev: () => void;
  onAnimateNext: () => void;
  onLayoutChange: (layout: 'classic' | 'compact') => void;
  sessions: MediaSession[];
  onNextPanel: (e: React.MouseEvent) => void;
  mediaSkin: MediaSkin;
  onCycleSkin: (e: React.MouseEvent) => void;
  lyricsOpen: boolean;
  onToggleLyrics: (e: React.MouseEvent) => void;
  musicPinned: boolean;
  onTogglePin: (e: React.MouseEvent) => void;
}

const MARQUEE_SPEED = 30;
const MARQUEE_MIN_DURATION = 5;

function TitleMarquee({ title, className = 'cmp-title' }: { title: string; className?: string }) {
  const textRef = useRef<HTMLSpanElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [scrollDistance, setScrollDistance] = useState(0);
  const [scrollDuration, setScrollDuration] = useState(8);

  useEffect(() => {
    const check = () => {
      if (textRef.current && containerRef.current) {
        const textWidth = textRef.current.scrollWidth;
        const containerWidth = containerRef.current.clientWidth;
        const overflow = textWidth > containerWidth + 1;
        setIsOverflowing(overflow);
        if (overflow) {
          const distance = textWidth - containerWidth;
          setScrollDistance(distance);
          setScrollDuration(Math.max(distance / MARQUEE_SPEED, MARQUEE_MIN_DURATION));
        }
      }
    };
    check();
    const observer = new ResizeObserver(check);
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [title]);

  return (
    <div ref={containerRef} className={`cmp-marquee-wrap${isOverflowing ? ' is-overflowing' : ''}`}>
      <span
        ref={textRef}
        className={`${className} ${isOverflowing ? 'cmp-marquee' : ''}`}
        style={{
          '--scroll-distance': isOverflowing ? `-${scrollDistance}px` : undefined,
          '--scroll-duration': `${scrollDuration}s`,
        } as React.CSSProperties}
      >
        {title}
      </span>
    </div>
  );
}

function formatTime(ms: number): string {
  if (ms <= 0) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

function formatRemaining(elapsed: number, duration: number): string {
  const remaining = Math.max(0, duration - elapsed);
  const totalSeconds = Math.floor(remaining / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `-${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export function CompactMediaPlayer({
  mediaInfo,
  albumArtUrl,
  albumArtKey,
  isPlaying,
  volume,
  volumeExpanded,
  onVolumeExpandedChange,
  onTogglePlayPause,
  onVolumeChange,
  prevFront,
  prevBack,
  nextFront,
  nextBack,
  onAnimatePrev,
  onAnimateNext,
  onLayoutChange,
  sessions,
  onNextPanel,
  mediaSkin,
  onCycleSkin,
  lyricsOpen,
  onToggleLyrics,
  musicPinned,
  onTogglePin,
}: CompactMediaPlayerProps) {
  const t = useT();

  const scrollVolume = (e: React.WheelEvent) => {
    if (localStorage.getItem("nuvoraos-notch-scroll-volume") !== "true") return;
    e.stopPropagation();
    const change = e.deltaY < 0 ? 0.02 : -0.02;
    onVolumeChange(Math.min(1, Math.max(0, Math.round((volume + change) * 100) / 100)));
  };
  const seekRef = useRef<HTMLInputElement>(null);

  const positionMs = mediaInfo.position_ms ?? 0;
  const durationMs = mediaInfo.duration_ms ?? 0;
  const seekEnabled = mediaInfo.seek_enabled ?? false;
  const positionUpdatedAt = mediaInfo.position_updated_at ?? 0;

  // Single source of truth: last known backend position + when it was received
  const backendPosRef = useRef(positionMs);
  const backendTimeRef = useRef(positionUpdatedAt || Date.now());
  const isSeekingRef = useRef(false);

  // Update refs when backend sends new position (ignore during seek)
  useEffect(() => {
    if (!isSeekingRef.current) {
      backendPosRef.current = positionMs;
      backendTimeRef.current = positionUpdatedAt || Date.now();
      setDisplayPosition(Math.min(positionMs, durationMs || Infinity));
    }
  }, [positionMs, positionUpdatedAt, durationMs]);

  // displayPosition is the live, extrapolated position
  const [displayPosition, setDisplayPosition] = useState(() => {
    const elapsed = Date.now() - (positionUpdatedAt || Date.now());
    return Math.min(positionMs + (isPlaying ? elapsed : 0), durationMs || Infinity);
  });

  // Tick: extrapolate position every 250ms
  useEffect(() => {
    const tick = () => {
      if (isSeekingRef.current) return; // don't update during seek
      const elapsed = isPlaying ? Date.now() - backendTimeRef.current : 0;
      const pos = Math.min(backendPosRef.current + elapsed, durationMs || Infinity);
      setDisplayPosition(pos);
    };
    tick();
    if (!isPlaying) return;
    const interval = setVisibleInterval(tick, 250);
    return () => clearInterval(interval);
  }, [isPlaying, durationMs]);

  const displayPositionRef = useRef(displayPosition);
  displayPositionRef.current = displayPosition;
  const seekCleanupRef = useRef<(() => void) | null>(null);

  const handleSeekEnd = useCallback(() => {
    if (!isSeekingRef.current) return;
    if (seekCleanupRef.current) {
      seekCleanupRef.current();
      seekCleanupRef.current = null;
    }
    const seekPos = displayPositionRef.current;
    isSeekingRef.current = false;
    // Update backend refs to the seek position so extrapolation continues from there
    backendPosRef.current = seekPos;
    backendTimeRef.current = Date.now();
    invoke('media_seek', { positionMs: seekPos }).catch(() => {});
  }, []);

  // Seek handlers
  const handleSeekStart = useCallback(() => {
    isSeekingRef.current = true;
    if (seekCleanupRef.current) seekCleanupRef.current();
    const onRelease = () => handleSeekEnd();
    window.addEventListener('mouseup', onRelease);
    window.addEventListener('touchend', onRelease);
    window.addEventListener('touchcancel', onRelease);
    seekCleanupRef.current = () => {
      window.removeEventListener('mouseup', onRelease);
      window.removeEventListener('touchend', onRelease);
      window.removeEventListener('touchcancel', onRelease);
    };
  }, [handleSeekEnd]);

  useEffect(() => {
    return () => {
      if (seekCleanupRef.current) seekCleanupRef.current();
    };
  }, []);

  const handleSeekChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setDisplayPosition(Number(e.target.value));
  }, []);

  const progressPercent = durationMs > 0 ? (displayPosition / durationMs) * 100 : 0;

  return (
    <div className="cmp">
      {/* Row 1: Album art + Title/Artist + Visualizer */}
      <div className="cmp-row cmp-row-info">
        <div className="cmp-art" onClick={(e) => { e.stopPropagation(); onLayoutChange('classic'); }} style={{ cursor: 'pointer' }}>
          <MediaArtworkSkin
            skin={mediaSkin}
            albumArtUrl={albumArtUrl}
            albumArtKey={albumArtKey}
            isPlaying={isPlaying}
            size="compact"
            alt={t("media.art")}
          />
        </div>
        <div className="cmp-track">
          <TitleMarquee title={mediaInfo.title} />
          <TitleMarquee title={mediaInfo.artist} className="cmp-artist" />
        </div>
        <button
          className={`music-calendar-btn${mediaSkin !== 'cover' ? ' is-on' : ''}`}
          onClick={onCycleSkin}
          title={t("music.cycleSkin")}
          aria-label={t("music.cycleSkin")}
        >
          <Disc3 size={14} strokeWidth={1.85} />
        </button>
        <button
          className={`music-calendar-btn${lyricsOpen ? ' is-on' : ''}`}
          onClick={onToggleLyrics}
          title={t("music.lyricsToggle")}
          aria-label={t("music.lyricsToggle")}
        >
          <AlignLeft size={14} strokeWidth={1.85} />
        </button>
        <button
          className={`music-calendar-btn music-pin-btn${musicPinned ? ' is-on' : ''}`}
          onClick={onTogglePin}
          title={musicPinned ? t("music.unpin") : t("music.pin")}
          aria-label={musicPinned ? t("music.unpin") : t("music.pin")}
          aria-pressed={musicPinned}
        >
          <Pin size={12} strokeWidth={2} />
        </button>
        <MediaSourceButton sessions={sessions} />
        <button className="music-calendar-btn" onClick={onNextPanel} title={t("music.nextPanel")} aria-label={t("music.nextPanel")}>
          <ChevronRight size={16} strokeWidth={1.75} />
        </button>
        <div className="cmp-visualizer">
          <Visualizer isPlaying={isPlaying} bars={5} height={16} />
        </div>
      </div>

      {/* Row 2: Progress bar */}
      {durationMs > 0 && (
        <div className="cmp-row cmp-row-progress">
          <span className="cmp-time">{formatTime(displayPosition)}</span>
          <div className="cmp-track-bar">
            <div className="cmp-track-fill" style={{ width: `${progressPercent}%` }} />
            {seekEnabled && (
              <input
                ref={seekRef}
                type="range"
                className="cmp-seek"
                min={0}
                max={durationMs}
                step={100}
                value={displayPosition}
                onMouseDown={handleSeekStart}
                onTouchStart={handleSeekStart}
                onChange={handleSeekChange}
                onMouseUp={handleSeekEnd}
                onTouchEnd={handleSeekEnd}
                onClick={(e) => e.stopPropagation()}
              />
            )}
          </div>
          <span className="cmp-time">{formatRemaining(displayPosition, durationMs)}</span>
        </div>
      )}

      {/* Row 3: Controls */}
      <div className="cmp-row cmp-row-controls">
        <motion.button
          className="cmp-btn cmp-btn-side"
          onClick={(e) => { e.stopPropagation(); onVolumeExpandedChange(!volumeExpanded); }}
          onWheel={scrollVolume}
          whileTap={{ scale: 0.9 }}
          data-tooltip={t("cc.volume")}
        >
          <SpeakerIcon size={22} muted={volume === 0} />
        </motion.button>

        <div className="cmp-main-controls">
          <motion.button className="cmp-btn" onClick={(e) => { e.stopPropagation(); onAnimatePrev(); }} whileTap={{ scale: 0.9 }}>
            <div className="cmp-slide-wrap">
              <motion.div animate={prevBack} className="cmp-slide-layer"><SkipBackIcon size={30} /></motion.div>
              <motion.div animate={prevFront} className="cmp-slide-layer"><SkipBackIcon size={30} /></motion.div>
            </div>
          </motion.button>

          <motion.button className="cmp-btn cmp-play" onClick={(e) => { e.stopPropagation(); onTogglePlayPause(); }} whileTap={{ scale: 0.95 }}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={isPlaying ? "pause" : "play"}
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.7 }}
                transition={{ duration: 0.12 }}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                {isPlaying ? <PauseIcon size={26} /> : <PlayIcon size={26} />}
              </motion.div>
            </AnimatePresence>
          </motion.button>

          <motion.button className="cmp-btn" onClick={(e) => { e.stopPropagation(); onAnimateNext(); }} whileTap={{ scale: 0.9 }}>
            <div className="cmp-slide-wrap">
              <motion.div animate={nextBack} className="cmp-slide-layer"><SkipForwardIcon size={30} /></motion.div>
              <motion.div animate={nextFront} className="cmp-slide-layer"><SkipForwardIcon size={30} /></motion.div>
            </div>
          </motion.button>
        </div>

        <motion.button
          className="cmp-btn cmp-btn-side"
          onClick={(e) => {
            e.stopPropagation();
            invoke('open_sound_settings').catch(() => {});
          }}
          whileTap={{ scale: 0.9 }}
          data-tooltip={t("media.audioOutput")}
        >
          <AudioOutputIcon size={22} />
        </motion.button>
      </div>

      {/* Volume expansion */}
      <AnimatePresence>
        {volumeExpanded && (
          <motion.div
            className="cmp-expand"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 36, opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: "spring", stiffness: 500, damping: 30 }}
          >
            <div className="cmp-volume-row" onWheel={scrollVolume}>
              <VolumeLowIcon size={14} style={{ opacity: 0.65, flexShrink: 0 }} />
              <div className="cmp-volume-track">
                <div className="cmp-volume-fill" style={{ width: `${volume * 100}%` }} />
                <input
                  type="range"
                  className="cmp-volume-slider"
                  min={0} max={1} step={0.01} value={volume}
                  onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
                  onClick={(e) => e.stopPropagation()}
                />
              </div>
              <VolumeHighIcon size={16} style={{ opacity: 0.65, flexShrink: 0 }} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {lyricsOpen && (
        <SyncedLyrics
          title={mediaInfo.title}
          artist={mediaInfo.artist}
          positionMs={mediaInfo.position_ms}
          positionUpdatedAt={mediaInfo.position_updated_at}
          durationMs={mediaInfo.duration_ms}
          isPlaying={isPlaying}
        />
      )}

    </div>
  );
}
