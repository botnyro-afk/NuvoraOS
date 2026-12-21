/**
 * Dev-only harness for the season layer, opened at `/season-preview.html`.
 *
 * It is not part of the app bundle (Vite only builds `index.html`), but it is
 * the fastest way to see a theme with a real mouse over it: the notch window
 * itself is small and click-through in places, so hovering a lantern there is
 * awkward.
 */
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { SeasonLayer } from "./components/SeasonLayer";
import { SEASON_EFFECTS, type SeasonEffect } from "./season";

const THEMES: SeasonEffect[] = SEASON_EFFECTS.filter(
  (s) => (s as string) !== "off" && (s as string) !== "auto"
);

function Preview() {
  const [season, setSeason] = useState<SeasonEffect>(
    ((new URLSearchParams(location.search).get("t") as SeasonEffect | null) ?? "minecraft")
  );

  return (
    <div style={{ fontFamily: "system-ui", color: "#cbd5e1", padding: 16 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
        {THEMES.map((theme) => (
          <button
            key={theme}
            onClick={() => setSeason(theme)}
            style={{
              padding: "4px 10px",
              borderRadius: 999,
              border: "1px solid rgba(255,255,255,0.18)",
              background: theme === season ? "#2563eb" : "rgba(255,255,255,0.06)",
              color: "#e2e8f0",
              cursor: "pointer",
              fontSize: 12,
            }}
          >
            {theme}
          </button>
        ))}
      </div>
      <p style={{ fontSize: 12, opacity: 0.65, margin: "0 0 12px" }}>
        Hover and move the mouse along the rim. Lanterns should swing, leaves should
        pile up, the ball should roll.
      </p>

      <div style={{ display: "grid", gap: 14 }}>
        <div
          style={{
            position: "relative",
            width: 640,
            height: 64,
            borderRadius: 22,
            background: "#0b0f16",
          }}
        >
          <SeasonLayer
            key={`notch-${season}`}
            edge="bottom"
            radius={22}
            seasonOverride={season}
            petOverride
          />
        </div>
        <div
          style={{
            position: "relative",
            width: 520,
            height: 82,
            borderRadius: 26,
            background: "#0b0f16",
          }}
        >
          <SeasonLayer
            key={`dock-${season}`}
            edge="top"
            openBottom
            radius={26}
            seasonOverride={season}
            petOverride
          />
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Preview />);
