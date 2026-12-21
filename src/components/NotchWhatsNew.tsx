import { X, Sparkles, Check } from "lucide-react";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { currentLanguage, useT } from "../i18n";
import { RELEASE_NOTES } from "../releaseNotes";

/**
 * The card is written from the release notes of the build the user just got, so
 * it describes that release instead of a list frozen into the binary. The note
 * text comes from the same `latest.json` the updater installs from (fetched in
 * Rust: the webview CSP does not allow talking to GitHub directly).
 *
 * If the notes cannot be read (offline, first run, an old manifest), a short
 * local line stands in so the card is never empty.
 */

interface Note {
  text: string;
  /** Set for the first four bullets, which get the check icon. */
  key: string;
}

/** Turns the release notes into at most `max` short bullets. */
function parseNotes(notes: string, max = 4): Note[] {
  const lines = notes
    .replace(/\r\n?/g, "\n")
    .split("\n")
    // Keep bullets from both markdown (`- `, `* `) and plain "• " lists.
    .map((line) => line.trim())
    .map((line) => line.replace(/^([-*•]|\d+\.)\s+/, ""))
    // Drop headings, separators and bare markdown emphasis.
    .filter((line) => line.length > 0 && !line.startsWith("#") && !/^[-=_]{3,}$/.test(line))
    .map((line) =>
      line
        // Link syntax → drop the URL, keep the label.
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        // Bold / italic / inline code markers.
        .replace(/[*_`]/g, "")
        .trim()
    )
    .filter((line) => line.length > 0);

  return lines.slice(0, max).map((text, index) => ({ text, key: `note-${index}` }));
}

interface Props {
  version: string;
  onClose: () => void;
}

export function NotchWhatsNew({ version, onClose }: Props) {
  const t = useT();
  const [notes, setNotes] = useState<Note[] | null>(null);

  useEffect(() => {
    let cancelled = false;

    // Notes written in the repo win: they follow the interface language, which
    // the published release body (English, written by CI) cannot.
    const bundled = RELEASE_NOTES[version];
    if (bundled) {
      const list = bundled[currentLanguage()] ?? bundled.en;
      if (list && list.length > 0) {
        setNotes(parseNotes(list.join("\n")));
        return () => {
          cancelled = true;
        };
      }
    }

    invoke<string>("release_notes")
      .then((text) => {
        if (cancelled) return;
        setNotes(parseNotes(text ?? ""));
      })
      .catch(() => {
        if (!cancelled) setNotes([]);
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  // Nothing yet from the network: show the local bullets rather than an empty
  // card. The fallback is a `\n`-separated list so it uses the same layout.
  const fallback = parseNotes(t("whatsnew.fallback"));
  const items: Note[] =
    notes && notes.length > 0
      ? notes
      : fallback.length > 0
        ? fallback
        : [{ text: t("whatsnew.fallback"), key: "fallback" }];

  return (
    <div className="whatsnew-content" onClick={(e) => e.stopPropagation()}>
      <div className="whatsnew-head">
        <span className="whatsnew-icon" aria-hidden>
          <Sparkles size={16} />
        </span>
        <div className="whatsnew-heading">
          <span className="whatsnew-title">{t("whatsnew.title")}</span>
          <span className="whatsnew-sub">{t("whatsnew.sub", { version })}</span>
        </div>
        <button className="whatsnew-close" onClick={onClose} aria-label={t("whatsnew.close")}>
          <X size={14} />
        </button>
      </div>

      <ul className="whatsnew-list">
        {items.map((item) => (
          <li key={item.key}>
            <span className="whatsnew-dot" aria-hidden>
              <Check size={14} />
            </span>
            <span>{item.text}</span>
          </li>
        ))}
      </ul>

      <div className="whatsnew-foot">
        <span className="whatsnew-hint">{t("whatsnew.hint")}</span>
        <button className="whatsnew-btn" onClick={onClose}>
          {t("whatsnew.done")}
        </button>
      </div>
    </div>
  );
}
