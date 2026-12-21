import { AnimatePresence, motion } from "framer-motion";
import { MusicNoteIcon } from "../icons";

export type MediaSkin = "cover" | "vinyl" | "cassette";

export function nextMediaSkin(current: MediaSkin): MediaSkin {
  if (current === "cover") return "vinyl";
  if (current === "vinyl") return "cassette";
  return "cover";
}

interface MediaArtworkSkinProps {
  skin: MediaSkin;
  albumArtUrl: string | null;
  albumArtKey: number;
  isPlaying: boolean;
  size: "compact" | "classic";
  alt: string;
}

export function MediaArtworkSkin({
  skin,
  albumArtUrl,
  albumArtKey,
  isPlaying,
  size,
  alt,
}: MediaArtworkSkinProps) {
  const noteSize = size === "compact" ? 20 : 28;
  const imgClass = size === "compact" ? "media-skin-art-img" : "media-skin-art-img";

  if (skin === "vinyl") {
    return (
      <div className={`media-skin-vinyl ${isPlaying ? "is-spinning" : "is-paused"}`}>
        <div className="media-vinyl-grooves" />
        <div className="media-vinyl-label">
          {albumArtUrl ? (
            <img src={albumArtUrl} alt={alt} draggable={false} className={imgClass} />
          ) : (
            <MusicNoteIcon size={noteSize * 0.72} />
          )}
        </div>
        <div className="media-vinyl-spindle" />
      </div>
    );
  }

  if (skin === "cassette") {
    return (
      <div className={`media-skin-cassette ${isPlaying ? "is-spinning" : "is-paused"}`}>
        <div className="cassette-label">
          {albumArtUrl && (
            <img src={albumArtUrl} alt={alt} draggable={false} className="cassette-label-bg" />
          )}
          <div className="cassette-window">
            <div className="cassette-reel" />
            <div className="cassette-tape-bridge" />
            <div className="cassette-reel" />
          </div>
        </div>
        <div className="cassette-trap" />
      </div>
    );
  }

  return (
    <AnimatePresence mode="wait" initial={false}>
      {albumArtUrl ? (
        <motion.img
          key={`art-${albumArtKey}`}
          src={albumArtUrl}
          alt={alt}
          draggable={false}
          initial={{ rotateY: 90, opacity: 0 }}
          animate={{ rotateY: 0, opacity: 1 }}
          exit={{ rotateY: -90, opacity: 0 }}
          transition={{ duration: 0.3, ease: "easeInOut" }}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      ) : (
        <motion.div
          key="placeholder"
          className={size === "compact" ? "cmp-art-placeholder" : "art-placeholder-mini"}
          initial={{ rotateY: 90, opacity: 0 }}
          animate={{ rotateY: 0, opacity: 1 }}
          exit={{ rotateY: -90, opacity: 0 }}
          transition={{ duration: 0.3, ease: "easeInOut" }}
        >
          <MusicNoteIcon size={size === "compact" ? 22 : 32} className="music-placeholder-svg" />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
