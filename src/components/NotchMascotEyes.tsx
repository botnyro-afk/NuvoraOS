import { useId } from "react";

export type MascotEyeVariant = "curious" | "wink" | "happy" | "blink";

export const MASCOT_EYE_VARIANTS: readonly MascotEyeVariant[] = [
  "curious",
  "wink",
  "happy",
  "blink",
] as const;

export const NOTCH_EYE_COLOR_KEY = "nuvoraos-notch-eye-color";
export const DEFAULT_NOTCH_EYE_COLOR = "#ffffff";

export interface NotchEyeColorPreset {
  id: string;
  hex: string;
  labelKey: string;
}

export const NOTCH_EYE_COLOR_PRESETS: readonly NotchEyeColorPreset[] = [
  { id: "white", hex: "#ffffff", labelKey: "appearance.mascotEyes.color.white" },
  { id: "ice", hex: "#7dd3fc", labelKey: "appearance.mascotEyes.color.ice" },
  { id: "silver", hex: "#94a3b8", labelKey: "appearance.mascotEyes.color.silver" },
  { id: "emerald", hex: "#34d399", labelKey: "appearance.mascotEyes.color.emerald" },
  { id: "rose", hex: "#f472b6", labelKey: "appearance.mascotEyes.color.rose" },
  { id: "amber", hex: "#fbbf24", labelKey: "appearance.mascotEyes.color.amber" },
  { id: "violet", hex: "#a78bfa", labelKey: "appearance.mascotEyes.color.violet" },
] as const;

export function normalizeNotchEyeColor(raw: string | null | undefined): string {
  if (!raw) return DEFAULT_NOTCH_EYE_COLOR;
  const trimmed = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return DEFAULT_NOTCH_EYE_COLOR;
}

function parseHexRgb(hex: string): [number, number, number] {
  const n = normalizeNotchEyeColor(hex).slice(1);
  return [
    parseInt(n.slice(0, 2), 16),
    parseInt(n.slice(2, 4), 16),
    parseInt(n.slice(4, 6), 16),
  ];
}

function mixHex(a: string, b: string, ratioA: number): string {
  const [ar, ag, ab] = parseHexRgb(a);
  const [br, bg, bb] = parseHexRgb(b);
  const r = Math.round(ar * ratioA + br * (1 - ratioA));
  const g = Math.round(ag * ratioA + bg * (1 - ratioA));
  const bl = Math.round(ab * ratioA + bb * (1 - ratioA));
  const toHex = (v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(bl)}`;
}

interface EyePalette {
  stopA: string;
  stopB: string;
  stopC: string;
  irisA: string;
  irisB: string;
  irisC: string;
  lens: string;
  shadow: string;
  shadowOpacity: number;
}

function resolveEyePalette(hex: string, lightSurface: boolean): EyePalette {
  const normalized = normalizeNotchEyeColor(hex);

  if (normalized === "#ffffff") {
    if (lightSurface) {
      return {
        stopA: "#1e293b",
        stopB: "#334155",
        stopC: "#475569",
        irisA: "#f8fafc",
        irisB: "#64748b",
        irisC: "#64748b",
        lens: "rgba(255, 255, 255, 0.16)",
        shadow: "#0f172a",
        shadowOpacity: 0.25,
      };
    }
    return {
      stopA: "#ffffff",
      stopB: "#f1f5f9",
      stopC: "#cbd5e1",
      irisA: "#ffffff",
      irisB: "#e2e8f0",
      irisC: "#e2e8f0",
      lens: "rgba(10, 14, 24, 0.28)",
      shadow: "#ffffff",
      shadowOpacity: 0.42,
    };
  }

  if (normalized === "#94a3b8") {
    return {
      stopA: "#e2e8f0",
      stopB: "#94a3b8",
      stopC: "#64748b",
      irisA: "#f8fafc",
      irisB: "#94a3b8",
      irisC: "#94a3b8",
      lens: lightSurface ? "rgba(255, 255, 255, 0.16)" : "rgba(10, 14, 24, 0.34)",
      shadow: "#94a3b8",
      shadowOpacity: lightSurface ? 0.28 : 0.4,
    };
  }

  return {
    stopA: mixHex("#ffffff", normalized, 0.72),
    stopB: mixHex("#ffffff", normalized, 0.3),
    stopC: normalized,
    irisA: "#ffffff",
    irisB: normalized,
    irisC: normalized,
    lens: lightSurface ? "rgba(255, 255, 255, 0.14)" : "rgba(10, 14, 24, 0.34)",
    shadow: normalized,
    shadowOpacity: lightSurface ? 0.32 : 0.55,
  };
}

interface NotchMascotEyesProps {
  variant?: MascotEyeVariant;
  color?: string;
  width?: number;
  height?: number;
  forceDarkSurface?: boolean;
}

/**
 * "Astro Glass" animated squircle eyes for NuvoraOS's collapsed notch pill.
 * Luminous glass shell, inner frosted lens, floating iris glow, twin specular
 * catchlights, and asymmetric Pixar-style expressions.
 */
export function NotchMascotEyes({
  variant = "curious",
  color = DEFAULT_NOTCH_EYE_COLOR,
  width = 82,
  height = 26,
  forceDarkSurface = false,
}: NotchMascotEyesProps) {
  const uid = useId().replace(/:/g, "");
  const shellGrad = `nuvoraosAstroShell-${uid}`;
  const irisGrad = `nuvoraosAstroIris-${uid}`;
  const glowId = `nuvoraosAstroGlow-${uid}`;

  const lightSurface =
    !forceDarkSurface &&
    typeof document !== "undefined" &&
    (document.documentElement.classList.contains("light-mode") ||
      document.documentElement.getAttribute("data-theme") === "light");

  const palette = resolveEyePalette(color, lightSurface);

  return (
    <div className={`mascot-eyes mascot-eyes--${variant}`} aria-hidden="true">
      <svg
        viewBox="0 0 112 36"
        width={width}
        height={height}
        className="mascot-eyes-svg"
        fill="none"
      >
        <defs>
          <linearGradient id={shellGrad} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={palette.stopA} stopOpacity={0.96} />
            <stop offset="55%" stopColor={palette.stopB} stopOpacity={0.92} />
            <stop offset="100%" stopColor={palette.stopC} stopOpacity={0.88} />
          </linearGradient>
          <radialGradient id={irisGrad} cx="50%" cy="42%" r="58%">
            <stop offset="0%" stopColor={palette.irisA} stopOpacity={0.95} />
            <stop offset="65%" stopColor={palette.irisB} stopOpacity={0.38} />
            <stop offset="100%" stopColor={palette.irisC} stopOpacity={0} />
          </radialGradient>
          <filter id={glowId} x="-45%" y="-45%" width="190%" height="190%">
            <feDropShadow
              dx="0"
              dy="0"
              stdDeviation="2.8"
              floodColor={palette.shadow}
              floodOpacity={palette.shadowOpacity}
            />
          </filter>
        </defs>

        <g className="ag-face">
          {/* Soft rosy cheeks (shown in wink / happy) */}
          <ellipse className="mascot-cheek" cx="16" cy="27.5" rx="6" ry="3" fill="#ff8eb0" />
          <ellipse className="mascot-cheek" cx="96" cy="27.5" rx="6" ry="3" fill="#ff8eb0" />

          {/* Left Astro Glass Eye */}
          <g className="mascot-eye mascot-eye-l" filter={`url(#${glowId})`}>
            <g className="mascot-eye-open">
              <rect x="26" y="6" width="19" height="24" rx="9" fill={`url(#${shellGrad})`} />
              <rect x="28.2" y="8.2" width="14.6" height="19.6" rx="7" fill={palette.lens} />
              <g className="ag-core">
                <ellipse cx="35.5" cy="17.5" rx="6.5" ry="7.8" fill={`url(#${irisGrad})`} />
                <circle cx="38.2" cy="13.2" r="2.6" fill="#ffffff" />
                <circle cx="32.4" cy="22.1" r="1.2" fill="#ffffff" opacity="0.9" />
              </g>
            </g>
            <path
              className="mascot-eye-arc"
              d="M25 22 C29.5 9.5, 43.5 9.5, 48 22"
              stroke={`url(#${shellGrad})`}
              strokeWidth="4.2"
              strokeLinecap="round"
            />
          </g>

          {/* Right Astro Glass Eye */}
          <g className="mascot-eye mascot-eye-r" filter={`url(#${glowId})`}>
            <g className="mascot-eye-open mascot-eye-open-r">
              <rect x="67" y="6" width="19" height="24" rx="9" fill={`url(#${shellGrad})`} />
              <rect x="69.2" y="8.2" width="14.6" height="19.6" rx="7" fill={palette.lens} />
              <g className="ag-core">
                <ellipse cx="76.5" cy="17.5" rx="6.5" ry="7.8" fill={`url(#${irisGrad})`} />
                <circle cx="79.2" cy="13.2" r="2.6" fill="#ffffff" />
                <circle cx="73.4" cy="22.1" r="1.2" fill="#ffffff" opacity="0.9" />
              </g>
            </g>
            <path
              className="mascot-eye-arc mascot-eye-arc-r"
              d="M66 22 C70.5 9.5, 84.5 9.5, 89 22"
              stroke={`url(#${shellGrad})`}
              strokeWidth="4.2"
              strokeLinecap="round"
            />
          </g>
        </g>
      </svg>
    </div>
  );
}
